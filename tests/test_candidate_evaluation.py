from __future__ import annotations
from copy import deepcopy
import math
from pathlib import Path
from time import perf_counter
import pytest

from warehouse_core.domain.config import Config
from warehouse_core.optimization import (
    CandidateEvaluator,
    Priorities,
    VALID_EVALUATION_CLASSIFICATIONS,
    search,
)
from warehouse_core.policies import fifo, order_aware
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.invariants import assert_invariants
from warehouse_core.simulation.scenario import load_scenario

ROOT = Path(__file__).resolve().parents[1]


def _scenario(orders: list[dict], config: dict | None = None, incidents: list[dict] | None = None, horizon_s: float = 500.0):
    return load_scenario(
        dict(
            name="eq1_eval_test",
            horizon_s=horizon_s,
            config=config or {},
            orders=orders,
            incidents=incidents or [],
        )
    )


# ---------------------------------------------------------------------------
# 1. Manual Validation Against Equation 1 (Proposal Section 4.3)
# ---------------------------------------------------------------------------


def test_manual_equation_1_single_multi_zone_order_in_horizon():
    """Hand-derived Equation 1 validation (Example 1):
    O1 arrives at r=0.0 with items in Z1 (entry_m=0) and Z4 (entry_m=36).
    - Prep duration: assign(0.5) + move(6/1.5=4.0) + pick(3.0) + carry(4.0) + drop(1.0) = 12.5 s
    - Z4 arrives at consolidation at 12.5 + 12.0 = 24.5 s; Z1 arrives at 12.5 + 48.0 = 60.5 s
    - Packing starts at max(24.5, 60.5) = 60.5 s; duration = 8.0 + 2*1.0 = 10.0 s
    - Predicted finish C_hat_O1 = 70.5 s -> J(X, 0) = (70.5 - 0.0) / 1 = 70.5 s
    """
    engine = Simulation(_scenario([dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"])]))
    evaluator = CandidateEvaluator(engine, planning_horizon_s=120.0)
    plan = fifo(engine.state, engine.now)
    result = evaluator.evaluate(plan)

    assert result.classification == "RESOLVED_IN_HORIZON"
    assert result.feasible is True and result.resolved is True
    assert result.has_incomplete_penalty is False
    assert result.order_ids == ("O1",)
    assert result.predicted_completion_s == {"O1": pytest.approx(70.5)}
    assert result.completion_source == {"O1": "planning_horizon"}
    assert result.completed_in_horizon == 1 and result.completed_by_completion_rule == 0
    assert result.predicted_objective_s == pytest.approx(70.5)
    assert result.score == pytest.approx(70.5)


def test_manual_equation_1_split_across_planning_horizon_and_completion_rule():
    """Hand-derived Equation 1 validation (Example 2):
    planning_horizon_s = 40.0 s, packing_stations = 1:
    - O1 (r=0, Z4): ready 12.5, belt 12.0 -> consolidation 24.5, pack 9.0 -> C_hat_O1 = 33.5 s (in horizon)
    - O2 (r=0, Z1): ready 12.5, belt 48.0 -> consolidation 60.5, pack 9.0 -> C_hat_O2 = 69.5 s (completion rule)
    Exact Eq. 1 over BOTH orders: J = (33.5 + 69.5) / 2 = 51.5 s (NOT early-only average 33.5 s!).
    """
    scenario = _scenario(
        [
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z4"]),
            dict(id="O2", arrival_s=0.0, due_s=120.0, zones=["Z1"]),
        ],
        config={"packing_stations": 1, "planning_horizon_s": 40.0},
    )
    engine = Simulation(scenario)
    evaluator = CandidateEvaluator(engine)
    assert evaluator.planning_horizon_s == pytest.approx(40.0)

    result = evaluator.evaluate(fifo(engine.state, engine.now))
    assert result.classification == "RESOLVED_BY_COMPLETION_RULE"
    assert result.feasible is True and result.resolved is True
    assert result.has_incomplete_penalty is False
    assert result.open_orders == 0
    assert result.completed_in_horizon == 1
    assert result.completed_by_completion_rule == 1
    assert result.completion_source == {"O1": "planning_horizon", "O2": "completion_rule"}
    assert result.predicted_completion_s == {"O1": pytest.approx(33.5), "O2": pytest.approx(69.5)}
    assert result.predicted_objective_s == pytest.approx(51.5)
    assert result.score == pytest.approx(51.5)
    assert result.predicted_objective_s != pytest.approx(33.5)


def test_manual_equation_1_nonzero_arrivals_preserves_started_ops_and_excludes_already_completed():
    """Hand-derived Equation 1 validation (Example 3):
    - O0 arrives at 0.0 (Z4) -> completes at 33.5 s (already completed before t=40.0 -> excluded from O_40!)
    - O1 arrives at 35.0 (Z4) -> at t=40.0 robot Z4-R1 is already PICKING (started at 35.0); finishes at 35.0+33.5=68.5 s
    - O2 arrives at 40.0 (Z4) -> Z4-R2 starts at 40.0; finishes at 40.0+33.5=73.5 s
    Exact Eq. 1 at t=40.0 over O_40 = {O1, O2}:
        J(X, 40.0) = ((68.5 - 35.0) + (73.5 - 40.0)) / 2 = (33.5 + 33.5) / 2 = 33.5 s.
    """
    scenario = _scenario(
        [
            dict(id="O0", arrival_s=0.0, due_s=120.0, zones=["Z4"]),
            dict(id="O1", arrival_s=35.0, due_s=150.0, zones=["Z4"]),
            dict(id="O2", arrival_s=40.0, due_s=160.0, zones=["Z4"]),
        ],
        config={"planning_horizon_s": 100.0},
    )
    engine = Simulation(scenario)
    engine.step(80)  # advance to t = 40.0 s
    engine._arrivals()
    assert engine.state.orders["O0"].completed_s == pytest.approx(33.5)
    assert engine.state.tasks["T:O1:I1"].status == "PREPARING"  # already started!
    assert engine.state.orders["O2"].status == "WAITING_ADMISSION"

    evaluator = CandidateEvaluator(engine)
    assert evaluator.order_ids == ("O1", "O2")  # O0 excluded because already completed
    result = evaluator.evaluate(fifo(engine.state, engine.now))
    assert result.classification == "RESOLVED_IN_HORIZON"
    assert result.predicted_completion_s == {"O1": pytest.approx(68.5), "O2": pytest.approx(73.5)}
    assert result.predicted_objective_s == pytest.approx(33.5)
    assert result.score == pytest.approx(33.5)


# ---------------------------------------------------------------------------
# 2. Zero Information Leakage & Strict Candidate Isolation
# ---------------------------------------------------------------------------


def test_zero_information_leakage_future_orders_incidents_hidden_picks_and_seeds():
    scenario = _scenario(
        orders=[
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"]),
            dict(id="FUTURE_O", arrival_s=12.0, due_s=100.0, zones=["Z2"]),
        ],
        incidents=[
            dict(kind="BELT_STOP", at_s=15.0, duration_s=500.0),
            dict(kind="ROBOT_FAILURE", target="Z1-R1", at_s=20.0, duration_s=500.0),
        ],
        config={"preparation_cv": 0.75},
    )
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=17)
    # Step until at least one robot is actively PICKING with a hidden stochastic remaining_s.
    while not any(r.state == "PICKING" for r in engine.state.robots.values()):
        engine.step(1)

    evaluator_ref = CandidateEvaluator(engine)
    assert evaluator_ref.base.scenario.orders == ()
    assert evaluator_ref.base.scenario.incidents == ()
    assert evaluator_ref.base.scenario.stream_seeds == {}
    assert evaluator_ref.order_ids == ("O1",)
    assert "FUTURE_O" not in evaluator_ref.order_ids

    plan = fifo(engine.state, engine.now)
    pred_samples_before = deepcopy(engine.predictor.samples)
    res_ref = evaluator_ref.evaluate(plan)
    assert engine.predictor.samples == pred_samples_before  # simulated picks never pollute live predictor
    assert res_ref.classification == "RESOLVED_IN_HORIZON"
    assert res_ref.predicted_objective_s is not None

    # Perturb hidden realized remaining_s on all PICKING robots (and a FAILED-while-PICKING robot).
    for robot in engine.state.robots.values():
        if robot.state == "PICKING":
            robot.remaining_s = 9999.0
    res_perturbed = CandidateEvaluator(engine).evaluate(plan)
    assert res_perturbed == res_ref

    # Also verify FAILED robot interrupted during PICKING scrubs hidden remaining_s.
    picking_robot = next(r for r in engine.state.robots.values() if r.state == "PICKING")
    engine.inject("ROBOT_FAILURE", picking_robot.id, 10.0)
    picking_robot.remaining_s = 1.0
    res_fail_a = CandidateEvaluator(engine).evaluate(plan)
    picking_robot.remaining_s = 8888.0
    res_fail_b = CandidateEvaluator(engine).evaluate(plan)
    assert res_fail_a == res_fail_b


def test_candidate_isolation_never_mutates_live_simulation():
    scenario = load_scenario(ROOT / "experiments/scenarios/multi_zone.json", 19)
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=11, search_budget=8)
    engine.step(20)

    snap_before = (
        deepcopy(engine.state),
        deepcopy(engine.book.dump()),
        deepcopy(engine.telemetry.events),
        deepcopy(engine.telemetry.decisions),
        deepcopy(engine.predictor.samples),
        deepcopy(engine.plan),
        deepcopy(engine.schedule),
        engine.search_rng.getstate(),
        engine.next_order,
        engine.next_incident,
    )

    evaluator = CandidateEvaluator(engine)
    base = order_aware(engine.state, engine.now)
    rev = Priorities(tuple(reversed(base.preparation)), tuple(reversed(base.conveyor)))
    evaluator.evaluate(base)
    evaluator.evaluate(rev)
    evaluator.evaluate(Priorities(("UNKNOWN",), ("UNKNOWN",)))  # invalid plan
    evaluator.evaluate(base, deadline_perf=perf_counter() - 1.0)  # timed-out eval

    snap_after = (
        engine.state,
        engine.book.dump(),
        engine.telemetry.events,
        engine.telemetry.decisions,
        engine.predictor.samples,
        engine.plan,
        engine.schedule,
        engine.search_rng.getstate(),
        engine.next_order,
        engine.next_incident,
    )
    assert snap_after == snap_before


# ---------------------------------------------------------------------------
# 3. Identical Cohort, Common Completion Rule & Deterministic Objective Values
# ---------------------------------------------------------------------------


def test_identical_frozen_cohort_and_deterministic_objective_across_candidates():
    scenario = _scenario(
        [
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z2"]),
            dict(id="O2", arrival_s=0.0, due_s=110.0, zones=["Z2", "Z3"]),
            dict(id="O3", arrival_s=0.0, due_s=130.0, zones=["Z3", "Z4"]),
            dict(id="O_FUTURE", arrival_s=10.0, due_s=140.0, zones=["Z1"]),
        ],
        config={"planning_horizon_s": 25.0},
    )
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=5, search_budget=8, population_size=4)
    base = order_aware(engine.state, engine.now)
    alt = fifo(engine.state, engine.now)

    evaluator = CandidateEvaluator(engine)
    r1a = evaluator.evaluate(base)
    r1b = evaluator.evaluate(base)
    r2 = evaluator.evaluate(alt)

    # Bit-for-bit deterministic evaluation on the same plan.
    assert r1a == r1b
    # Identical frozen cohort across all candidates; future order excluded.
    assert r1a.order_ids == r2.order_ids == ("O1", "O2", "O3")
    # Short 25s planning horizon triggers Phase 2 common completion rule cleanly for both candidates.
    assert r1a.classification == "RESOLVED_BY_COMPLETION_RULE"
    assert r2.classification == "RESOLVED_BY_COMPLETION_RULE"
    assert r1a.completed_by_completion_rule > 0 and r2.completed_by_completion_rule > 0
    assert r1a.completion_rule == r2.completion_rule == "fifo"
    assert r1a.has_incomplete_penalty is False and r2.has_incomplete_penalty is False

    # Verify search() scores every candidate over the exact same frozen cohort.
    sres = search(engine, base, secondary_seed=alt)
    assert sres.cohort == ["O1", "O2", "O3"]
    assert sres.objective_classification == "RESOLVED_BY_COMPLETION_RULE"
    assert sres.predicted_objective_s == pytest.approx(sres.score)


# ---------------------------------------------------------------------------
# 4. Unresolvable Jobs, Invalid/Infeasible Plans, Timeouts & Empty Cohorts
# ---------------------------------------------------------------------------


def test_unresolvable_jobs_classified_explicitly_and_never_equated_to_equation_1():
    scenario = _scenario(
        [
            dict(id="BLOCKED", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"]),
            dict(id="COMPLETABLE", arrival_s=0.0, due_s=120.0, zones=["Z4"]),
        ],
        config={"planning_horizon_s": 50.0},
    )
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=7, search_budget=4)
    engine.inject("ROBOT_FAILURE", "Z1-R1", 10000.0)
    engine.inject("ROBOT_FAILURE", "Z1-R2", 10000.0)

    evaluator = CandidateEvaluator(engine)
    plan = fifo(engine.state, engine.now)
    result = evaluator.evaluate(plan)

    assert result.classification == "UNRESOLVABLE"
    assert result.feasible is True  # physically valid rollout, zero safety violations
    assert result.resolved is False
    assert result.open_orders == 1
    # BLOCKED:I2 enters Z4 at 12.5 s; COMPLETABLE:I1 safely waits 1.5 s headway -> enters at 14.0 s,
    # reaches consolidation at 26.0 s, and finishes 9.0 s packing at 35.0 s.
    assert result.predicted_completion_s["COMPLETABLE"] == pytest.approx(35.0)
    assert result.predicted_completion_s["BLOCKED"] is None
    assert result.completion_source == {"BLOCKED": "unresolved", "COMPLETABLE": "planning_horizon"}
    # Crucially: predicted_objective_s is None — NEVER averaged over early-completing order alone,
    # and NEVER conflated with the penalized ranking score!
    assert result.predicted_objective_s is None
    assert result.has_incomplete_penalty is True
    assert result.score > evaluator.total_horizon_s

    # SearchResult also preserves the separation between penalized ranking score and Equation 1.
    sres = search(engine, plan)
    assert sres.objective_classification == "UNRESOLVABLE"
    assert sres.predicted_objective_s is None
    assert sres.stats is not None
    assert sres.stats.unresolvable_candidates == sres.evaluations
    assert sres.stats.best_predicted_objective_s is None


def test_invalid_plans_and_physical_violations_rejected_with_inf_not_finite_penalty(monkeypatch):
    scenario = _scenario([dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"])])
    engine = Simulation(scenario)
    evaluator = CandidateEvaluator(engine)
    valid_plan = fifo(engine.state, engine.now)

    invalid_plans = [
        "not_a_priorities_object",
        Priorities(("T:O1:I1",), ("T:O1:I1", "T:O1:I2")),  # missing task
        Priorities(("T:O1:I1", "T:O1:I1"), ("T:O1:I1", "T:O1:I2")),  # duplicate task
        Priorities(("T:O1:I1", "T:FAKE:I1"), ("T:O1:I1", "T:O1:I2")),  # unknown task
    ]
    for bad in invalid_plans:
        res = evaluator.evaluate(bad)
        assert res.classification == "INFEASIBLE"
        assert res.feasible is False and res.resolved is False
        assert math.isinf(res.score) and res.score > 0
        assert res.predicted_objective_s is None
        assert res.infeasibility_reason and "invalid_candidate_plan" in res.infeasibility_reason

    # Physical safety invariant failure inside rollout must reject with +inf, never a finite safety penalty.
    import warehouse_core.optimization.evaluation as eval_mod

    def fail_safety(_sim):
        raise AssertionError("unsafe carrier separation")

    monkeypatch.setattr(eval_mod, "assert_invariants", fail_safety)
    unsafe_res = evaluator.evaluate(valid_plan)
    assert unsafe_res.classification == "INFEASIBLE"
    assert unsafe_res.feasible is False and unsafe_res.resolved is False
    assert math.isinf(unsafe_res.score) and unsafe_res.score > 0
    assert unsafe_res.predicted_objective_s is None
    assert "unsafe carrier separation" in (unsafe_res.infeasibility_reason or "")


def test_timeout_and_empty_cohort_classifications():
    # Empty cohort before any order arrives.
    future_only = _scenario([dict(id="LATER", arrival_s=50.0, due_s=150.0, zones=["Z1"])])
    empty_engine = Simulation(future_only)
    empty_eval = CandidateEvaluator(empty_engine)
    assert empty_eval.order_ids == ()
    empty_res = empty_eval.evaluate(Priorities((), ()))
    assert empty_res.classification == "EMPTY_COHORT"
    assert empty_res.feasible is True and empty_res.resolved is True
    assert empty_res.open_orders == 0
    assert empty_res.predicted_objective_s is None
    assert empty_res.score == 0.0
    assert empty_res.has_incomplete_penalty is False

    # Technical evaluation timeout explicitly classified as TIMEOUT with score = +inf.
    active_engine = Simulation(_scenario([dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"])]))
    active_eval = CandidateEvaluator(active_engine)
    timeout_res = active_eval.evaluate(fifo(active_engine.state, active_engine.now), deadline_perf=perf_counter() - 1.0)
    assert timeout_res.classification == "TIMEOUT"
    assert timeout_res.timed_out is True
    assert timeout_res.feasible is False and timeout_res.resolved is False
    assert math.isinf(timeout_res.score)
    assert timeout_res.predicted_objective_s is None
    assert timeout_res.classification in VALID_EVALUATION_CLASSIFICATIONS


# ---------------------------------------------------------------------------
# 5. Separation of Predicted Objective Values from Realized Simulation KPIs
# ---------------------------------------------------------------------------


def test_predicted_objectives_reported_separately_from_realized_simulation_kpis():
    scenario = load_scenario(ROOT / "experiments/scenarios/preparation_uncertainty.json", 13)
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=7, search_budget=6, population_size=4)
    metrics = engine.run()
    assert_invariants(engine)

    # Realized KPIs exist separately from predicted Equation 1 objectives.
    assert metrics["completed_orders"] > 0
    assert metrics["mean_completion_s"] is not None
    assert "predicted_objectives" in metrics
    pred_block = metrics["predicted_objectives"]
    assert pred_block["resolved_decisions"] > 0
    assert pred_block["mean_predicted_objective_s"] == metrics["mean_predicted_objective_s"]
    assert pred_block["initial_predicted_objective_s"] is not None
    assert pred_block["final_predicted_objective_s"] is not None
    assert "strictly separate" in pred_block["note"]

    # Every search decision explicitly records predicted_objective_s, classification, planning_horizon_s, completion_rule.
    search_decisions = [d for d in engine.telemetry.decisions if d["evaluations"] > 0]
    assert search_decisions
    for d in search_decisions:
        assert d["planning_horizon_s"] == engine.config.planning_horizon_s
        assert d["completion_rule"] == "fifo"
        assert d["objective_classification"] in {
            "RESOLVED_IN_HORIZON",
            "RESOLVED_BY_COMPLETION_RULE",
            "UNRESOLVABLE",
            "FALLBACK",
            "TIMEOUT",
            "EMPTY_COHORT",
        }
        if d["objective_classification"] in {"RESOLVED_IN_HORIZON", "RESOLVED_BY_COMPLETION_RULE"}:
            assert d["predicted_objective_s"] == pytest.approx(d["score"])

    # Config validates planning_horizon_s strictly.
    with pytest.raises(ValueError, match="planning_horizon_s"):
        Config.from_dict({"planning_horizon_s": 0})
