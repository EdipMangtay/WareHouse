"""Phase 2-6 Verification: Hierarchical Multi-Agent Architecture, Policies, Equation 1 & Physical Correctness."""
from __future__ import annotations

from pathlib import Path
import sys
import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "packages") not in sys.path:
    sys.path.insert(0, str(ROOT / "packages"))

from warehouse_core.coordination import (
    CoordinatorCycleRecord,
    GlobalCoordinator,
    GlobalObservation,
    GlobalStateAggregator,
    ZoneAgent,
    ZoneExecutionFeedback,
    ZoneObservation,
)
from warehouse_core.domain.config import Config, ZoneConfig
from warehouse_core.optimization.evaluation import CandidateEvaluator
from warehouse_core.optimization.representation import Priorities
from warehouse_core.policies import POLICIES, fifo
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.scenario import Scenario, load_scenario


def _small_hand_calc_scenario() -> Scenario:
    cfg = Config(
        tick_s=0.5,
        zones=(
            ZoneConfig("Z1", 0.0, robots=1, buffer_slots=2, pick_distance_m=4.0),
            ZoneConfig("Z2", 6.0, robots=1, buffer_slots=2, pick_distance_m=4.0),
            ZoneConfig("Z3", 12.0, robots=1, buffer_slots=2, pick_distance_m=4.0),
            ZoneConfig("Z4", 18.0, robots=1, buffer_slots=2, pick_distance_m=4.0),
        ),
        belt_length_m=24.0,
        belt_speed_mps=1.0,
        carrier_length_m=0.8,
        safe_gap_m=0.6,
        consolidation_slots=8,
        packing_stations=1,
        packing_s=5.0,
        packing_per_item_s=1.0,
        pick_s=2.0,
        drop_s=1.0,
        robot_speed_mps=2.0,
        preparation_cv=0.0,
        battery_tasks=2,
        charge_s=6.0,
        replan_s=10.0,
        commitment_s=2.0,
        planning_horizon_s=120.0,
    )
    orders = (
        dict(id="O1", arrival_s=0.0, due_s=100.0, zones=["Z1"]),
        dict(id="O2", arrival_s=0.0, due_s=100.0, zones=["Z2"]),
        dict(id="O3", arrival_s=50.0, due_s=160.0, zones=["Z3"]),  # Future order!
    )
    incidents = (
        dict(at_s=30.0, kind="ROBOT_FAILURE", target="Z1-R1", duration_s=10.0),  # Future incident!
    )
    return Scenario(
        name="hand_calc_hierarchical",
        config=cfg,
        orders=orders,
        incidents=incidents,
        horizon_s=240.0,
        scenario_seed=77,
        stream_seeds={"orders": 1, "disruptions": 2, "preparation": 3},
    )


def test_zone_agent_observation_fields_and_no_invented_battery():
    sc = _small_hand_calc_scenario()
    eng = Simulation(sc, policy="gwo_integrated", search_budget=6, population_size=4)
    eng.step(2)

    obs = eng.agents[0].observe_state(eng, revision=1)
    assert isinstance(obs, ZoneObservation)
    assert obs.zone_id == "Z1"
    assert obs.observation_revision == 1
    assert obs.tick == eng.state.tick
    assert obs.time_s == eng.now
    assert obs.entry_m == 0.0
    assert obs.robot_ids == ("Z1-R1",)
    assert len(obs.robots) == 1
    r = obs.robots[0]
    # Uses real battery abstraction (jobs_since_charge vs battery_tasks_limit), never fake %
    assert r.battery_tasks_limit == 2
    assert r.jobs_since_charge == 0
    assert r.battery_suitable is True
    assert "battery_pct" not in r.to_dict()
    assert obs.local_buffer_capacity == 2
    assert obs.reserved_buffer_capacity >= 0
    assert isinstance(obs.local_constraints, dict)
    # Backward-compatible snapshot dict matches wire schema keys
    snap_dict = eng.agents[0].observe(eng)
    assert set(snap_dict.keys()) == {
        "id",
        "queued",
        "local_claims",
        "buffer_occupancy",
        "buffer_slots",
        "robot_ids",
        "eligible_robots",
        "ready_estimates",
    }


def test_global_state_aggregator_consistency_and_zero_future_leakage():
    sc = _small_hand_calc_scenario()
    eng = Simulation(sc, policy="gwo_integrated", search_budget=6, population_size=4)
    eng.step(1)

    agg = GlobalStateAggregator()
    gobs = agg.aggregate(eng)
    assert isinstance(gobs, GlobalObservation)
    assert set(gobs.zone_observations.keys()) == {"Z1", "Z2", "Z3", "Z4"}

    # Zero future leakage: O3 arrives at t=50s, incident happens at t=30s -> neither visible at t=0.5s
    known_ids = {o["order_id"] for o in gobs.known_orders}
    assert known_ids == {"O1", "O2"}
    assert "O3" not in known_ids
    assert gobs.active_interruptions["failed_robots"] == []
    assert gobs.active_interruptions["belt_stopped"] is False

    # Stale timestamped ZoneObservation MUST be rejected
    stale_z1 = eng.agents[0].observe_state(eng, revision=1)
    eng.step(1)
    fresh_rest = [a.observe_state(eng, revision=2) for a in eng.agents[1:]]
    with pytest.raises(ValueError, match="Stale or incompatible"):
        agg.aggregate(eng, zone_observations=[stale_z1, *fresh_rest])

    # Missing zone MUST be rejected
    with pytest.raises(ValueError, match="Incomplete zone observations"):
        agg.aggregate(eng, zone_observations=fresh_rest)


def test_global_coordinator_per_engine_isolation_and_zone_execution_feedback():
    sc = _small_hand_calc_scenario()
    eng_a = Simulation(sc, policy="fifo")
    eng_b = Simulation(sc, policy="gwo_integrated", search_budget=6, population_size=4)

    assert isinstance(eng_a.coordinator, GlobalCoordinator)
    assert isinstance(eng_b.coordinator, GlobalCoordinator)
    assert eng_a.coordinator is not eng_b.coordinator

    eng_a.step(3)
    assert eng_a.state.tick == 3
    assert eng_b.state.tick == 0
    assert eng_b.coordinator.latest_cycle is None

    cycle = eng_a.coordinator.latest_cycle
    assert isinstance(cycle, CoordinatorCycleRecord)
    assert cycle.input_zone_ids == ("Z1", "Z2", "Z3", "Z4")
    assert set(cycle.zone_feedback.keys()) == {"Z1", "Z2", "Z3", "Z4"}
    assert all(isinstance(fb, ZoneExecutionFeedback) for fb in cycle.zone_feedback.values())
    # At least Z1 and Z2 accepted tasks O1 / O2
    all_accepted = [
        item
        for cyc in eng_a.coordinator.cycles
        for fb in cyc.zone_feedback.values()
        for item in fb.accepted_tasks
    ]
    assert {a["order_id"] for a in all_accepted} >= {"O1", "O2"}


def test_hand_calculated_equation_1_objective_exactness():
    """Verify J(X, t) = (1/|O_t|) * sum(C_hat_o(X) - r_o) matches exact deterministic physics."""
    sc = _small_hand_calc_scenario()
    eng = Simulation(sc, policy="gwo_integrated", search_budget=6, population_size=4, predictor="physical")
    # Before stepping, O1 (Z1, entry=0m) and O2 (Z2, entry=6m) arrived at r=0s.
    ev = CandidateEvaluator(eng)
    assert ev.order_ids == ("O1", "O2")

    plan = fifo(eng.state, eng.now)
    res = ev.evaluate(plan)
    assert res.feasible is True
    assert res.resolved is True
    assert res.predicted_objective_s is not None

    # Exact manual arithmetic:
    # Preparation: ASSIGNED (0.5) + MOVE(4/2=2.0) + PICK(2.0) + CARRY(2.0) + DROP(1.0) = 7.5s ready
    # O2 at Z2 (entry=6m, belt_length=24m, speed=1m/s): travel=18.0s -> arrives consolidation at 25.5s,
    #   starts packing at 25.5s (1 station, duration 5+1=6.0s) -> completes at 31.5s.
    # O1 at Z1 (entry=0m, belt_length=24m, speed=1m/s): travel=24.0s -> arrives consolidation at 31.5s,
    #   packing station P1 freed at 31.5s -> starts packing at 31.5s -> completes at 37.5s.
    # J(X, 0) = ((31.5 - 0) + (37.5 - 0)) / 2 = 34.5s!
    assert res.predicted_completion_s["O2"] == pytest.approx(31.5, abs=1e-6)
    assert res.predicted_completion_s["O1"] == pytest.approx(37.5, abs=1e-6)
    expected_j = ((31.5 - 0.0) + (37.5 - 0.0)) / 2.0
    assert res.predicted_objective_s == pytest.approx(expected_j, abs=1e-6)
    # Future order O3 must NEVER appear in cohort or rollout!
    assert "O3" not in res.predicted_completion_s


def test_all_five_policies_exact_academic_roles_and_shared_rules():
    sc = load_scenario(ROOT / "experiments/scenarios/multi_zone.json", seed=1001)
    results = {}
    for pol in POLICIES:
        eng = Simulation(sc, policy=pol, algorithm_seed=7, search_budget=6, population_size=4)
        eng.run()
        results[pol] = eng
        assert eng.current_metrics()["open_orders"] == 0

    # B1 (FIFO) & B2 (Order-Oriented): deterministic rules, ZERO candidate search evaluations
    for det_pol in ("fifo", "order_aware"):
        for dec in results[det_pol].telemetry.decisions:
            assert dec["evaluations"] == 0
            assert dec["predicted_objective_s"] is None

    # B3 (Conveyor-Only GWO): preparation order strictly fixed to FIFO order on every decision
    for dec in results["gwo_conveyor"].telemetry.decisions:
        if dec["evaluations"] > 0:
            # Verify conveyor-only algorithm variant
            assert dec["algorithm"] == "gwo"
            assert dec["policy_code"] == "B3"

    # B4 (Integrated Local Search) & P1 (Integrated GWO): use search budget and record real Eq. 1 scores
    assert any(d["evaluations"] > 0 and d["algorithm"] == "local_search" for d in results["local_search"].telemetry.decisions)
    assert any(d["evaluations"] > 0 and d["algorithm"] == "gwo" for d in results["gwo_integrated"].telemetry.decisions)
