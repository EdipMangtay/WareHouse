"""Deterministic, lifecycle, feasibility, and anti-starvation tests for integrated ScheduleBuilder."""
from __future__ import annotations
import json
from pathlib import Path
import pytest

from warehouse_core.domain.models import Carrier
from warehouse_core.optimization.representation import Priorities
from warehouse_core.planning.schedule_builder import ScheduleBuilder
from warehouse_core.planning.reservations import VALID_DECISION_STATES
from warehouse_core.policies import POLICIES
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.invariants import assert_invariants
from warehouse_core.simulation.scenario import load_scenario
from warehouse_core.telemetry.artifacts import save_run, version_info

ROOT = Path(__file__).resolve().parents[1]


def test_delayed_preparation_start_avoids_occupying_limited_buffer_during_belt_stop():
    """When belt is stopped until 25.0s, ScheduleBuilder delays prep start to 12.5s instead of clogging Z1 buffer."""
    scenario = load_scenario(dict(
        config=dict(
            zones=[dict(id="Z1", entry_m=0.0, robots=1, buffer_slots=1)],
            consolidation_slots=4,
            packing_stations=1,
        ),
        orders=[dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1"])],
        incidents=[dict(kind="BELT_STOP", at_s=0.0, duration_s=25.0)],
    ))
    engine = Simulation(scenario, policy="fifo")
    # Advance to t = 10.0s (well before jit_start = 12.5s): robot must stay IDLE and local buffer 0/1!
    engine.step(20)
    assert engine.now == 10.0
    assert engine.state.tasks["T:O1:I1"].status == "QUEUED"
    assert engine.state.local_buffers["Z1"] == []
    assert engine.schedule is not None
    pitem = engine.schedule.tasks["T:O1:I1"]
    assert pitem.delayed_start is True
    assert pitem.planned_start_s == 12.5
    assert pitem.planned_entry_s == 25.0
    assert pitem.reason == "delayed_for_conveyor_window"

    # Run to completion: task starts at 12.5, finishes prep at 25.0, enters belt immediately at 25.0 (0s idle buffer wait).
    metrics = engine.run()
    assert metrics["completed_orders"] == 1 and metrics["open_orders"] == 0
    assert metrics["delayed_preparations"] == 1
    assert engine.state.tasks["T:O1:I1"].started_s == 12.5
    assert engine.state.tasks["T:O1:I1"].ready_s == 25.0
    assert engine.state.carriers["C:O1:I1"].entered_s == 25.0
    assert engine.state.carriers["C:O1:I1"].arrived_s == 73.0


def test_future_conveyor_opportunity_changes_preparation_order_with_limited_buffer():
    """Even when prep priority puts O1 first, an open conveyor gap before an upstream wave advances O2 and delays O1."""
    clean_scenario = load_scenario(dict(
        config=dict(
            zones=[
                dict(id="Z1", entry_m=0.0, robots=4, buffer_slots=4),
                dict(id="Z2", entry_m=24.0, robots=2, buffer_slots=1),
            ],
            belt_length_m=60.0,
            consolidation_slots=16,
            packing_stations=2,
        ),
        orders=[
            dict(id="O1", arrival_s=0.0, due_s=150.0, zones=["Z2"]),
            dict(id="O2", arrival_s=0.0, due_s=150.0, zones=["Z2"]),
        ],
    ))
    sim = Simulation(clean_scenario, policy="fifo")
    # Place 7 physically ON_BELT upstream carriers at x = 10.0, 8.5, 7.0, 5.5, 4.0, 2.5, 1.0 (spacing = 1.5m >= 1.4m).
    # Moving at 1.0 m/s toward Z2 (entry_m = 24.0), they cross M24 at 14.0, 15.5, 17.0, 18.5, 20.0, 21.5, 23.0,
    # leaving t = 12.5 OPEN right before the wave (14.0 - 12.5 = 1.5 >= 1.4) and t = 24.5 OPEN right after!
    for k in range(7):
        oid = f"UP{k}"
        sim.add_order(dict(id=oid, arrival_s=0.0, due_s=200.0, zones=["Z1"]))
        sim.state.consolidation[oid] = 1
        sim.state.orders[oid].status = "PREPARING"
        sim.state.orders[oid].admitted_s = 0.0
        iid = f"{oid}:I1"
        tid = f"T:{iid}"
        cid = f"C:{iid}"
        sim.state.tasks[tid].status = "IN_TRANSIT"
        sim.state.tasks[tid].started_s = 0.0
        sim.state.tasks[tid].ready_s = 0.5
        sim.state.tasks[tid].completed_s = 0.5
        sim.state.items[iid].location = cid
        pos_m = 10.0 - 1.5 * k
        sim.state.carriers[cid] = Carrier(cid, iid, oid, "Z1", tid, "ON_BELT", pos_m, 0.0, None)

    # Admit O1 and O2 at t=0. Prep priority requests O1 BEFORE O2, while conveyor priority gives O2 the 12.5 gap!
    for oid in ("O1", "O2"):
        sim.state.consolidation[oid] = 1
        sim.state.orders[oid].status = "PREPARING"
        sim.state.orders[oid].admitted_s = 0.0
    assert_invariants(sim)

    up_ids = tuple(f"T:UP{k}:I1" for k in range(7))
    priorities = Priorities(
        preparation=up_ids + ("T:O1:I1", "T:O2:I1"),
        conveyor=up_ids + ("T:O2:I1", "T:O1:I1"),
    )
    schedule = ScheduleBuilder.build(sim, priorities)
    assert schedule.feasible
    p_o1 = schedule.tasks["T:O1:I1"]
    p_o2 = schedule.tasks["T:O2:I1"]

    # O2 captured the open 12.5 gap BEFORE the upstream wave (14.0..23.0); because O2 holds Z2's 1-slot buffer
    # during [0.0, 12.5), ScheduleBuilder delays O1 to start at 12.5 and enter at 25.0 AFTER the wave!
    assert p_o2.planned_entry_s == 12.5
    assert p_o2.planned_start_s == 0.0
    assert p_o2.advanced_for_conveyor is True
    assert p_o1.planned_entry_s == 25.0
    assert p_o1.planned_start_s == 12.5
    assert p_o1.delayed_start is True
    # Realized scheduled preparation order put O2 AHEAD of O1 because of the future conveyor opportunity!
    assert schedule.preparation_order.index("T:O2:I1") < schedule.preparation_order.index("T:O1:I1")


def test_integrated_policy_changes_preparation_schedule_vs_fifo_for_multizone_order():
    """Proposal §1.1 example: O1:[Z1,Z4] (slow Z1) vs O2:[Z4] (fast single-zone) with Z4 single robot & buffer."""
    scenario = load_scenario(dict(
        config=dict(
            zones=[
                dict(id="Z1", entry_m=0.0, robots=1, buffer_slots=1),
                dict(id="Z4", entry_m=36.0, robots=1, buffer_slots=1),
            ],
            belt_length_m=48.0,
            consolidation_slots=8,
            packing_stations=1,
        ),
        orders=[
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"]),
            dict(id="O2", arrival_s=0.0, due_s=120.0, zones=["Z4"]),
        ],
    ))
    fifo_eng = Simulation(scenario, policy="fifo")
    fifo_metrics = fifo_eng.run()

    int_eng = Simulation(scenario, policy="gwo_integrated", algorithm_seed=7, search_budget=12)
    int_metrics = int_eng.run()

    # FIFO starts O1:I2 in Z4 first (0.0 -> 12.5), so O2:I1 starts at 13.0 after Z4's 1-slot buffer frees at 12.5.
    assert fifo_eng.state.tasks["T:O1:I2"].started_s == 0.0
    assert fifo_eng.state.tasks["T:O2:I1"].started_s == 13.0
    # Integrated search advances O2:I1 in Z4 to 0.0 -> 12.5 while O1 still finishes at 70.5!
    assert int_eng.state.tasks["T:O2:I1"].started_s == 0.0
    assert int_eng.state.tasks["T:O1:I2"].started_s == 13.0
    assert int_eng.state.orders["O1"].completed_s == fifo_eng.state.orders["O1"].completed_s == 70.5
    assert int_eng.state.orders["O2"].completed_s < fifo_eng.state.orders["O2"].completed_s
    assert int_metrics["open_orders"] == 0 and fifo_metrics["open_orders"] == 0


def test_explicit_six_decision_states_timelines_and_artifacts(tmp_path):
    """Verify PLANNED, COMMITTED, EXECUTING, COMPLETED, INVALIDATED, and REVISED states and saved artifacts."""
    scenario = load_scenario(dict(
        config=dict(preparation_cv=0.8),
        demand=dict(count=8, interval_s=2.0, min_items=1, max_items=3),
        incidents=[dict(kind="BELT_STOP", at_s=20.0, duration_s=12.0)],
        horizon_s=900.0,
    ), seed=42)
    engine = Simulation(scenario, policy="gwo_integrated", algorithm_seed=7, search_budget=6)
    metrics = engine.run()
    assert metrics["completed_orders"] == 8 and metrics["open_orders"] == 0

    statuses = {entry["status"] for entry in engine.telemetry.reservation_timeline}
    assert statuses <= VALID_DECISION_STATES
    assert {"PLANNED", "COMMITTED", "EXECUTING", "COMPLETED", "INVALIDATED", "REVISED"} <= statuses
    assert len(engine.telemetry.plan_timeline) > 0

    # Candidate feasibility records are present in search decisions.
    search_decisions = [d for d in engine.telemetry.decisions if d["evaluations"] > 0]
    assert search_decisions
    for d in search_decisions:
        assert "plan_version" in d and "algorithm_seed" in d and "scheduled_preparation" in d
        for cand in d["candidates"]:
            assert {"feasible", "schedule_feasible", "rollout_feasible", "infeasibility_reason",
                    "delayed_tasks", "advanced_tasks", "unscheduled_tasks",
                    "estimated_mean_completion_s", "open_orders"} <= set(cand)

    # Save artifacts and verify new JSONL timelines and long-waiting order fields.
    run_dir = tmp_path / "run"
    save_run(engine, run_dir, version_info(ROOT))
    assert (run_dir / "plan_timeline.jsonl").is_file()
    assert (run_dir / "reservation_timeline.jsonl").is_file()
    saved_metrics = json.loads((run_dir / "metrics.json").read_text())
    assert saved_metrics["max_order_wait_s"] > 0
    assert len(saved_metrics["long_waiting_orders"]) == 5
    saved_orders = json.loads((run_dir / "orders.json").read_text())
    assert all({"wait_s", "admission_wait_s", "deferral_count"} <= set(o) for o in saved_orders)
    snap = engine.snapshot()
    assert snap["schedule"] is not None
    assert len(snap["plan_timeline"]) > 0
    assert len(snap["reservation_timeline"]) > 0


def test_valid_commitment_preserved_across_replan_unless_physically_invalid():
    """Near-term valid reservations inside commitment_s stay intact across replans; physical failure overrides them."""
    scenario = load_scenario(dict(
        config=dict(commitment_s=5.0),
        orders=[
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1"]),
            dict(id="O2", arrival_s=10.0, due_s=120.0, zones=["Z1"]),
        ],
    ))
    engine = Simulation(scenario, policy="order_aware")
    # Advance to t = 9.5s: O1's reservation entry_s = 12.5 is within commitment_s (9.5 + 5.0 = 14.5).
    engine.step(19)
    assert engine.now == 9.5
    committed_entry = engine.book.entries["T:O1:I1"].entry_s
    assert committed_entry == 12.5
    # At t = 10.0, O2 arrives and triggers replan; O1's committed reservation must be preserved!
    engine.step(1)
    assert engine.book.entries["T:O1:I1"].entry_s == committed_entry
    assert engine.book.entries["T:O1:I1"].committed is True
    # Now inject ROBOT_FAILURE on Z1-R1 -> physical invalidity overrides commitment immediately!
    engine.inject("ROBOT_FAILURE", "Z1-R1", duration_s=15.0)
    assert "T:O1:I1" not in engine.book.entries
    assert any(
        r["task_id"] == "T:O1:I1" and r["status"] == "INVALIDATED" and r["reason"] == "robot_failure"
        for r in engine.telemetry.reservation_timeline
    )
    engine.run()
    assert engine.finished


def test_long_waiting_and_deferred_orders_recorded_transparently_without_deadlock():
    """When smaller orders bypass a large order under limited consolidation, deferrals & waits are recorded truthfully."""
    s2 = load_scenario(dict(
        config=dict(consolidation_slots=4, packing_stations=1),
        orders=[
            dict(id="FIRST3", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z2", "Z3"]),
            dict(id="BIG4_OLD", arrival_s=1.0, due_s=120.0, zones=["Z1", "Z2", "Z3", "Z4"]),
            dict(id="SMALL1_NEW", arrival_s=2.0, due_s=120.0, zones=["Z4"]),
        ],
    ))
    eng = Simulation(s2, policy="fifo")
    metrics = eng.run()
    assert metrics["completed_orders"] == 3 and metrics["open_orders"] == 0
    # At t=2.0, FIRST3 holds 3/4 slots so BIG4_OLD (needs 4) cannot fit, while SMALL1_NEW (needs 1) is admitted ahead!
    assert eng.state.orders["SMALL1_NEW"].admitted_s == 2.0
    assert eng.state.orders["BIG4_OLD"].admitted_s > 2.0
    assert eng.telemetry.order_deferrals["BIG4_OLD"] >= 1
    assert metrics["max_deferral_count"] >= 1
    assert any(row["order_id"] == "BIG4_OLD" and row["deferral_count"] >= 1 for row in metrics["long_waiting_orders"])
    assert_invariants(eng)


@pytest.mark.parametrize("policy", POLICIES)
def test_all_five_policies_use_same_schedule_builder_with_valid_timelines(policy):
    scenario = load_scenario(ROOT / "experiments/scenarios/multi_zone.json", seed=19)
    engine = Simulation(scenario, policy=policy, algorithm_seed=7, search_budget=4)
    metrics = engine.run()
    assert metrics["completed_orders"] == len(scenario.orders) and metrics["open_orders"] == 0
    assert engine.schedule is not None and engine.schedule.feasible
    assert len(engine.telemetry.plan_timeline) >= len(engine.telemetry.decisions)
    assert len(engine.telemetry.reservation_timeline) > 0
    assert all(r["status"] in VALID_DECISION_STATES for r in engine.telemetry.reservation_timeline)
    assert metrics["max_consolidation_reserved"] <= scenario.config.consolidation_slots
    assert_invariants(engine)
