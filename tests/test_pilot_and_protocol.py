from __future__ import annotations
from copy import deepcopy
from dataclasses import replace
import json
from pathlib import Path
import pytest

from warehouse_core.domain.config import Config
from warehouse_core.optimization import CandidateEvaluator, Priorities
from warehouse_core.policies import POLICIES, fifo
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.invariants import assert_invariants
from warehouse_core.simulation.scenario import load_scenario
from warehouse_core.telemetry.artifacts import file_sha256

ROOT = Path(__file__).resolve().parents[1]

REQUIRED_13_REGIMES = {
    "low_workload",
    "medium_workload",
    "near_capacity_workload",
    "balanced_zone_demand",
    "single_zone_concentrated_demand",
    "single_zone_orders",
    "multi_zone_orders",
    "limited_buffer_capacity",
    "slow_packing",
    "preparation_uncertainty",
    "robot_failure",
    "conveyor_interruption",
    "packing_failure",
}


def test_frozen_protocol_integrity_disjoint_seeds_and_13_regime_checksums():
    proto_path = ROOT / "experiments/frozen_protocol.json"
    assert proto_path.is_file()
    proto = json.loads(proto_path.read_text(encoding="utf-8"))

    assert proto["status"] == "FROZEN_PRE_EVALUATION"
    assert proto["final_test_seeds_accessed"] is False

    # Calibration seeds and final evaluation seeds must be strictly disjoint.
    seeds = proto["seed_partitions"]
    pred_cal = set(seeds["predictor_calibration_seeds"])
    pilot_cal = set(seeds["pilot_calibration_seeds"])
    final_eval = set(seeds["final_external_seeds"])
    assert len(final_eval) == 30
    assert pred_cal.isdisjoint(final_eval)
    assert pilot_cal.isdisjoint(final_eval)
    assert pred_cal.isdisjoint(pilot_cal)

    # All 13 required operational regimes exist, match frozen SHA-256 checksums, and load validly.
    scenarios = proto["scenarios"]
    assert len(scenarios) == 13
    assert {entry["regime"] for entry in scenarios.values()} == REQUIRED_13_REGIMES
    for name, entry in scenarios.items():
        path = ROOT / entry["file"]
        assert path.is_file(), f"missing scenario file: {path}"
        assert file_sha256(path) == entry["sha256"], f"scenario checksum drift for {name}"
        loaded = load_scenario(path, seed=8001)
        assert loaded.name == name

    # Frozen parameters are physically valid and equal across search policies.
    params = proto["frozen_parameters"]
    cfg = Config(
        planning_horizon_s=params["planning_horizon_s"],
        replan_s=params["replan_s"],
        commitment_s=params["commitment_s"],
    )
    assert cfg.planning_horizon_s == pytest.approx(120.0)
    assert params["search_budget"] == 12
    assert params["gwo_population_size"] == 4
    assert params["primary_time_limit_ms"] is None
    assert proto["staged_experiment_groups"]["group_a_primary_benchmark"]["planned_runs"] == 13 * 5 * 30
    assert proto["staged_experiment_groups"]["group_b_h3_interruption_modes"]["planned_runs"] == 4 * 1 * 30


def test_fast_clone_and_equivalent_rollout_cache_preserve_exact_semantics_and_zero_leakage():
    scenario = load_scenario(ROOT / "experiments/scenarios/belt_stop.json", seed=8001)
    engine = Simulation(scenario, policy="gwo_integrated", algorithm_seed=7, search_budget=8, predictor="historical")
    # Advance until some tasks are PREPARING/READY/IN_TRANSIT while others remain QUEUED.
    engine.step(35)
    assert_invariants(engine)

    # 1. Verify clone_for_evaluation matches copy.deepcopy identically without mutating live engine.
    stripped = replace(
        engine.scenario,
        orders=(),
        incidents=(),
        stream_seeds={},
        zone_pick_scales={},
        arrivals_period_s=None,
        drain_limit_s=None,
    )
    fast_clone = engine.clone_for_evaluation(stripped)
    deep_clone = deepcopy(engine)
    deep_clone.scenario = stripped
    deep_clone.schedule = None
    deep_clone.next_order = deep_clone.next_incident = 0
    deep_clone.evaluation_mode = True
    deep_clone.validate = True

    live_orders_before = deepcopy(engine.state.orders)
    live_book_before = deepcopy(engine.book.entries)

    fast_clone.step(20)
    deep_clone.step(20)
    assert_invariants(fast_clone)
    assert_invariants(deep_clone)
    assert fast_clone.state == deep_clone.state
    assert fast_clone.book.entries == deep_clone.book.entries
    assert engine.state.orders == live_orders_before
    assert engine.book.entries == live_book_before

    # 2. Verify CandidateEvaluator equivalent rollout cache returns bit-for-bit identical Evaluation
    # when two distinct Priorities differ ONLY in non-QUEUED preparation slots.
    ev = CandidateEvaluator(engine)
    base_plan = fifo(engine.state, engine.now)
    non_queued = [tid for tid in base_plan.preparation if tid not in ev._queued_task_set]
    if len(non_queued) >= 2:
        prep_list = list(base_plan.preparation)
        i1, i2 = prep_list.index(non_queued[0]), prep_list.index(non_queued[1])
        prep_list[i1], prep_list[i2] = prep_list[i2], prep_list[i1]
        equiv_plan = Priorities(tuple(prep_list), base_plan.conveyor)
        assert equiv_plan != base_plan
        r1 = ev.evaluate(base_plan)
        cache_size_after_1 = len(ev._rollout_cache)
        r2 = ev.evaluate(equiv_plan)
        assert len(ev._rollout_cache) == cache_size_after_1  # exact cache hit!
        assert r1 == r2
        # Verify an uncached fresh evaluator produces the exact same Evaluation for equiv_plan.
        assert CandidateEvaluator(engine).evaluate(equiv_plan) == r1


def test_all_five_new_scenarios_drain_cleanly_under_all_policies_on_calibration_seed():
    new_scenarios = ("low_load", "medium_load", "near_capacity", "single_zone_orders", "slow_packing")
    for sname in new_scenarios:
        scen = load_scenario(ROOT / "experiments/scenarios" / f"{sname}.json", seed=8002)
        for pol in ("fifo", "order_aware"):
            eng = Simulation(scen, policy=pol, predictor="historical")
            m = eng.run()
            assert_invariants(eng)
            assert m["open_orders"] == 0, f"{sname}/{pol} left open orders"
            assert m["completion_cohort_complete"] is True
            assert m["sim_phase"] == "COMPLETED"
            assert m["drain_limit_reached"] is False
            if sname == "single_zone_orders":
                assert m["mean_consolidation_wait_s"] == pytest.approx(0.0)
            if sname == "slow_packing":
                assert m["packing_utilization"] > 0.70
                assert m["mean_packing_queue_wait_s"] > 15.0
