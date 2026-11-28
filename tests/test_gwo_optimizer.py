from __future__ import annotations
from contextlib import asynccontextmanager
from copy import deepcopy
import csv
import json
import math
from pathlib import Path
import random
import statistics
from time import perf_counter, sleep

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.research.routes import create_router
from app.research.sessions import SessionRegistry
from apps.runner.main import main as runner_main
from warehouse_core.optimization import (
    CandidateEvaluator,
    Evaluation,
    EvaluationTracker,
    GreyWolfOptimizer,
    IntegratedLocalSearchOptimizer,
    OPTIMIZERS,
    OptimizationContext,
    Optimizer,
    Priorities,
    SearchResult,
    Wolf,
    combine_keys,
    decode,
    decode_sequence,
    encode,
    encode_sequence,
    exploration_coefficient,
    get_optimizer,
    register_optimizer,
    resolve_population_size,
    search,
    select_leaders,
    split_keys,
    update_wolf_position,
)
from warehouse_core.planning.schedule_builder import ScheduleBuilder
from warehouse_core.policies import fifo, order_aware
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.invariants import assert_invariants
from warehouse_core.simulation.scenario import load_scenario

ROOT = Path(__file__).resolve().parents[1]


def _scenario(orders: list[dict], config: dict | None = None, horizon_s: float = 400.0):
    return load_scenario(
        dict(name="gwo_unit_test", horizon_s=horizon_s, config=config or {}, orders=orders)
    )


# ---------------------------------------------------------------------------
# 1. Deterministic Mathematical Tests: Encoding, Decoding & Separate Vectors
# ---------------------------------------------------------------------------


def test_random_key_encoding_decoding_stability_and_validation():
    ids = ["T:O2:I1", "T:O1:I2", "T:O1:I1", "T:O2:I2"]
    prep = ("T:O1:I1", "T:O2:I2", "T:O1:I2", "T:O2:I1")
    belt = ("T:O2:I1", "T:O1:I1", "T:O2:I2", "T:O1:I2")
    plan = Priorities(prep, belt)

    # Separate random-key vectors combine and split identically.
    prep_keys = encode_sequence(prep, ids)
    belt_keys = encode_sequence(belt, ids)
    assert all(0.0 < k < 1.0 for k in prep_keys)
    assert all(0.0 < k < 1.0 for k in belt_keys)
    combined = combine_keys(prep_keys, belt_keys)
    assert combined == encode(plan, ids, conveyor_only=False)
    split_prep, split_belt = split_keys(combined, len(ids), conveyor_only=False)
    assert split_prep == prep_keys
    assert split_belt == belt_keys
    assert decode(combined, ids) == plan

    # Conveyor-only representation keeps preparation fixed and encodes only conveyor vector.
    b3_keys = encode(plan, ids, conveyor_only=True)
    assert b3_keys == belt_keys
    b3_prep, b3_belt = split_keys(b3_keys, len(ids), conveyor_only=True)
    assert b3_prep is None and b3_belt == belt_keys
    assert decode(b3_keys, ids, fixed_preparation=tuple(ids)) == Priorities(tuple(ids), belt)

    # Stable deterministic tie-breaking on equal continuous keys: sorts strictly by task_id.
    tied = [0.5, 0.5, 0.5, 0.5]
    assert decode_sequence(tied, ids) == tuple(sorted(ids))
    assert decode_sequence(tied, list(reversed(ids))) == tuple(sorted(ids))

    # Empty and single-element edge cases.
    assert encode(Priorities((), ()), []) == []
    assert decode([], []) == Priorities((), ())
    assert encode(Priorities(("T:O1:I1",), ("T:O1:I1",)), ["T:O1:I1"]) == [0.5, 0.5]
    assert decode([0.2, 0.9], ["T:O1:I1"]) == Priorities(("T:O1:I1",), ("T:O1:I1",))

    # Strict validation against non-finite values, bools, wrong length, and duplicate IDs.
    for bad_keys in ([float("nan"), 0.1], [float("inf"), 0.1], [True, 0.2]):
        with pytest.raises(ValueError):
            decode_sequence(bad_keys, ["A", "B"])
    with pytest.raises(ValueError, match="unique"):
        decode_sequence([0.1, 0.2], ["A", "A"])
    with pytest.raises(ValueError, match="expected"):
        decode([0.1, 0.2, 0.3], ["A", "B"])
    with pytest.raises(ValueError, match="permutation"):
        decode([0.1, 0.2], ["A", "B"], fixed_preparation=("A", "C"))


# ---------------------------------------------------------------------------
# 2. Deterministic Mathematical Tests: Leader Selection, a(t) & Position Update
# ---------------------------------------------------------------------------


def test_select_leaders_alpha_beta_delta_exact_ranking_and_edge_cases():
    p_a = Priorities(("A", "B"), ("A", "B"))
    p_b = Priorities(("B", "A"), ("A", "B"))
    p_c = Priorities(("A", "B"), ("B", "A"))
    p_d = Priorities(("B", "A"), ("B", "A"))

    wolves = [
        Wolf(keys=(0.9, 0.1), plan=p_d, score=30.0, feasible=True, index=0),
        Wolf(keys=(0.1, 0.2), plan=p_a, score=10.0, feasible=True, index=1),
        Wolf(keys=(0.11, 0.21), plan=p_a, score=10.0, feasible=True, index=2),  # duplicate plan A
        Wolf(keys=(0.4, 0.5), plan=p_b, score=12.0, feasible=True, index=3),
        Wolf(keys=(0.6, 0.7), plan=p_c, score=15.0, feasible=True, index=4),
        Wolf(keys=(0.0, 0.0), plan=p_d, score=1.0, feasible=False, index=5),  # infeasible must be ignored!
        Wolf(keys=(0.2, 0.3), plan=p_c, score=float("inf"), feasible=True, index=6),
        Wolf(keys=(0.3, 0.4), plan=p_b, score=float("nan"), feasible=True, index=7),
    ]
    alpha, beta, delta = select_leaders(wolves)
    assert alpha is not None and beta is not None and delta is not None
    assert (alpha.plan, alpha.score) == (p_a, 10.0)
    assert (beta.plan, beta.score) == (p_b, 12.0)
    assert (delta.plan, delta.score) == (p_c, 15.0)
    assert alpha.score <= beta.score <= delta.score

    # Deterministic regardless of input order.
    alpha_r, beta_r, delta_r = select_leaders(list(reversed(wolves)))
    assert (alpha_r.plan, beta_r.plan, delta_r.plan) == (alpha.plan, beta.plan, delta.plan)

    # Fewer than 3 distinct plans falls back to distinct continuous keys among feasible wolves.
    two_plans = [
        Wolf(keys=(0.1, 0.2), plan=p_a, score=10.0, feasible=True, index=0),
        Wolf(keys=(0.15, 0.25), plan=p_a, score=11.0, feasible=True, index=1),
        Wolf(keys=(0.5, 0.6), plan=p_b, score=12.0, feasible=True, index=2),
    ]
    a2, b2, d2 = select_leaders(two_plans)
    assert (a2.plan, b2.plan, d2.plan) == (p_a, p_b, p_a)
    assert d2.keys == (0.15, 0.25)

    # Sparse feasibility edge cases: 2, 1, and 0 feasible wolves.
    assert select_leaders(two_plans[:2])[2] is None
    only_one = select_leaders([two_plans[0]])
    assert only_one[0] == two_plans[0] and only_one[1] is None and only_one[2] is None
    assert select_leaders([wolves[5], wolves[6], wolves[7]]) == (None, None, None)


def test_exploration_coefficient_schedule_properties():
    # Standard linear schedule: a(t) = 2 * (1 - t / T_max)
    assert exploration_coefficient(0, 1) == pytest.approx(2.0)

    for max_gen in (2, 3, 5, 10):
        values = [exploration_coefficient(g, max_gen) for g in range(max_gen)]
        assert values[0] == pytest.approx(2.0)
        assert all(values[i] > values[i + 1] for i in range(max_gen - 1))
        assert 0.0 < values[-1] <= 1.0
        assert values[-1] == pytest.approx(2.0 / max_gen)

    with pytest.raises(ValueError):
        exploration_coefficient(0, 0)
    with pytest.raises(ValueError):
        exploration_coefficient(-1, 4)
    with pytest.raises(ValueError):
        exploration_coefficient(4, 4)


def test_gwo_position_update_exact_hand_computed_math_and_clamping():
    current = [0.25, 0.75]
    leaders = [
        [0.10, 0.90],  # alpha
        [0.40, 0.60],  # beta
        [0.80, 0.20],  # delta
    ]
    a = 1.5
    rng_actual = random.Random(2026)
    rng_ref = random.Random(2026)

    expected = []
    for j in range(len(current)):
        terms = []
        for leader in leaders:
            r1 = rng_ref.random()
            r2 = rng_ref.random()
            A = 2.0 * a * r1 - a
            C = 2.0 * r2
            D = abs(C * leader[j] - current[j])
            terms.append(leader[j] - A * D)
        expected.append(min(1.0, max(0.0, sum(terms) / len(leaders))))

    actual = update_wolf_position(current, leaders, a, rng_actual)
    assert actual == pytest.approx(expected, rel=1e-12, abs=1e-12)
    assert all(0.0 <= x <= 1.0 for x in actual)

    # Verify clamping to [0, 1] under extreme leader displacement.
    class ExtremeRng:
        def __init__(self, vals):
            self._it = iter(vals)
        def random(self):
            return next(self._it)

    # r1 = 1.0 -> A = +a = 2.0, r2 = 1.0 -> C = 2.0, L=0.0, cur=1.0 -> X = 0 - 2*|0 - 1| = -2 -> clipped to 0.0
    assert update_wolf_position([1.0], [[0.0]], 2.0, ExtremeRng([1.0, 1.0])) == [0.0]
    # r1 = 0.0 -> A = -2.0, r2 = 1.0 -> C = 2.0, L=1.0, cur=0.0 -> X = 1 - (-2)*|2 - 0| = 5 -> clipped to 1.0
    assert update_wolf_position([0.0], [[1.0]], 2.0, ExtremeRng([0.0, 1.0])) == [1.0]

    with pytest.raises(ValueError, match="leader"):
        update_wolf_position([0.5], [], 1.0, random.Random(1))


# ---------------------------------------------------------------------------
# 3. Standard Synchronous Population-Based GWO Semantics & Population Size
# ---------------------------------------------------------------------------


def test_standard_synchronous_gwo_generations_and_configurable_population_size(monkeypatch):
    scenario = _scenario(
        [
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z2"]),
            dict(id="O2", arrival_s=0.0, due_s=150.0, zones=["Z3", "Z4"]),
        ]
    )
    # Explicit population_size = 5, budget = 15 -> init(5) + gen1(5, a=2.0) + gen2(5, a=1.0)
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=17, search_budget=15, population_size=5)
    base = order_aware(engine.state, engine.now)
    sec = fifo(engine.state, engine.now)

    # Deterministic synthetic objective purely as a function of plan (so duplicate caching is exact).
    def synthetic_evaluate(self, plan: Priorities, deadline_perf=None) -> Evaluation:
        score = sum(
            (idx + 1) * (1.0 if tid.endswith("I1") else 2.5)
            for idx, tid in enumerate(plan.preparation)
        ) + 0.5 * sum(
            (idx + 1) * (2.0 if tid.startswith("T:O2") else 1.0)
            for idx, tid in enumerate(plan.conveyor)
        )
        return Evaluation(
            score=score,
            open_orders=0,
            feasible=True,
            order_ids=self.order_ids,
            predicted_completion_s={},
        )

    monkeypatch.setattr(CandidateEvaluator, "evaluate", synthetic_evaluate)
    result = search(engine, base, secondary_seed=sec)

    assert result.algorithm == "gwo"
    assert result.algorithm_variant == "standard_synchronous_elitist_gwo"
    assert result.population_size == 5
    assert result.configured_population_size == 5
    assert result.generations == 2
    assert result.evaluations == 15
    assert not result.fallback

    # Convergence has 3 entries: generation 0 (init), generation 1 (a=2.0), generation 2 (a=1.0).
    assert len(result.convergence) == 3
    assert [c["generation"] for c in result.convergence] == [0, 1, 2]
    assert [c["phase"] for c in result.convergence] == ["init", "generation", "generation"]
    assert [c["evaluated_in_generation"] for c in result.convergence] == [5, 5, 5]
    assert result.convergence[0]["a"] is None
    assert result.convergence[1]["a"] == pytest.approx(2.0)
    assert result.convergence[2]["a"] == pytest.approx(1.0)

    # Monotonic non-worsening alpha incumbent across generations.
    alphas = [c["alpha_score"] for c in result.convergence]
    assert all(alphas[i] >= alphas[i + 1] for i in range(len(alphas) - 1))
    assert alphas[-1] == result.score

    # Verify candidate generation tags match exact synchronous packs of 5 wolves.
    gen0 = [c for c in result.candidates if c["generation"] == 0]
    gen1 = [c for c in result.candidates if c["generation"] == 1]
    gen2 = [c for c in result.candidates if c["generation"] == 2]
    assert len(gen0) == 5 and len(gen1) == 5 and len(gen2) == 5
    assert [c["wolf_index"] for c in gen1] == [0, 1, 2, 3, 4]
    assert [c["wolf_index"] for c in gen2] == [0, 1, 2, 3, 4]

    # Invalid population_size rejected strictly.
    with pytest.raises(ValueError, match="population_size"):
        Simulation(scenario, "gwo_integrated", population_size=2)
    with pytest.raises(ValueError, match="population_size"):
        resolve_population_size(2, 12)


def test_initialization_warm_start_and_reproducible_internal_seeds():
    scenario = load_scenario(ROOT / "experiments/scenarios/multi_zone.json", 7)

    # Identical algorithm_seed produces bit-for-bit identical search traces & convergence.
    sim_a = Simulation(scenario, "gwo_integrated", algorithm_seed=41, search_budget=10, population_size=4)
    sim_b = Simulation(scenario, "gwo_integrated", algorithm_seed=41, search_budget=10, population_size=4)
    sim_c = Simulation(scenario, "gwo_integrated", algorithm_seed=99, search_budget=10, population_size=4)
    for sim in (sim_a, sim_b, sim_c):
        sim.run(until_s=60.0)
        assert_invariants(sim)

    def strip_timing(decisions):
        return [{k: v for k, v in d.items() if k != "compute_ms"} for d in decisions]

    assert strip_timing(sim_a.telemetry.decisions) == strip_timing(sim_b.telemetry.decisions)

    # Different algorithm_seed explores different random wolves on the first multi-task search decision.
    search_a = [d for d in sim_a.telemetry.decisions if d["evaluations"] >= 4]
    search_c = [d for d in sim_c.telemetry.decisions if d["evaluations"] >= 4]
    assert search_a and search_c
    assert any(
        d1["candidates"] != d2["candidates"]
        for d1, d2 in zip(search_a, search_c)
    )

    # Verify rolling-horizon warm start carries prior decision's incumbent into next decision's seed:previous.
    assert len(search_a) >= 2
    for prev_d, next_d in zip(search_a, search_a[1:]):
        next_ids = set(next_d["preparation"])
        carried_prep = [tid for tid in prev_d["preparation"] if tid in next_ids]
        seed0 = next_d["candidates"][0]
        assert seed0["operator"] == "seed:previous"
        assert seed0["preparation"][: len(carried_prep)] == carried_prep


# ---------------------------------------------------------------------------
# 4. Budget, Duplicate Detection, Convergence & Objective Evaluation Statistics
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("policy", ["gwo_conveyor", "local_search", "gwo_integrated"])
def test_budget_duplicate_detection_and_objective_statistics(policy):
    # 2-task cohort with budget=10 guarantees duplicate decoded candidates are detected and cached.
    scenario = _scenario([dict(id="A", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"])])
    engine = Simulation(scenario, policy, algorithm_seed=11, search_budget=10, population_size=4)
    base = fifo(engine.state, engine.now)
    previous = Priorities(tuple(reversed(base.preparation)), tuple(reversed(base.conveyor)))
    engine.plan = previous

    result = search(engine, base)
    assert result.evaluations == 10
    assert result.compute_ms >= 0.0
    assert result.stats is not None
    stats = result.stats

    assert stats.evaluations == 10
    assert stats.unique_candidates + stats.duplicate_candidates == stats.evaluations
    assert stats.rollout_evaluations == stats.unique_candidates
    assert stats.duplicate_candidates > 0
    assert any(c["duplicate"] for c in result.candidates)
    assert stats.feasible_candidates + stats.infeasible_candidates == stats.evaluations
    assert stats.feasible_ratio == pytest.approx(stats.feasible_candidates / stats.evaluations)

    feasible_scores = [c["score"] for c in result.candidates if c["feasible"]]
    assert stats.best_score == pytest.approx(min(feasible_scores))
    assert stats.worst_feasible_score == pytest.approx(max(feasible_scores))
    assert stats.mean_feasible_score == pytest.approx(sum(feasible_scores) / len(feasible_scores))
    assert stats.median_feasible_score == pytest.approx(statistics.median(feasible_scores))
    assert stats.std_feasible_score == pytest.approx(statistics.pstdev(feasible_scores))
    assert result.score == pytest.approx(stats.best_score)


# ---------------------------------------------------------------------------
# 5. Deadline-Aware Evaluation, Safe Timeout & Independent Fallback Validation
# ---------------------------------------------------------------------------


def test_deadline_aware_evaluation_and_safe_timeout_preserves_incumbent_or_falls_back(monkeypatch):
    scenario = _scenario(
        [
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z2"]),
            dict(id="O2", arrival_s=0.0, due_s=140.0, zones=["Z3", "Z4"]),
        ]
    )
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=7, search_budget=12, population_size=4)
    base = order_aware(engine.state, engine.now)
    before = deepcopy(engine.state)

    # 1. Direct expired deadline inside CandidateEvaluator aborts cleanly without mutating live state.
    evaluator = CandidateEvaluator(engine)
    aborted = evaluator.evaluate(base, deadline_perf=perf_counter() - 0.01)
    assert aborted.timed_out is True
    assert aborted.feasible is False
    assert aborted.infeasibility_reason == "time_limit_exceeded"
    assert engine.state == before

    # 2. Mid-search timeout after eval 1 preserves eval 1's valid feasible incumbent.
    orig_eval = CandidateEvaluator.evaluate
    calls = 0

    def slow_after_first(self, plan, deadline_perf=None):
        nonlocal calls
        calls += 1
        if calls == 1:
            return Evaluation(score=42.5, open_orders=0, feasible=True, order_ids=self.order_ids, predicted_completion_s={})
        sleep(0.015)
        return orig_eval(self, plan, deadline_perf=deadline_perf)

    monkeypatch.setattr(CandidateEvaluator, "evaluate", slow_after_first)
    engine.time_limit_ms = 5.0
    partial = search(engine, base)
    assert partial.timed_out is True
    assert partial.evaluations < 12
    assert partial.fallback is False
    assert partial.score == pytest.approx(42.5)
    assert partial.stats is not None and partial.stats.timed_out is True
    assert engine.state == before

    # 3. Timeout before ANY feasible candidate completes falls back safely to independently validated baseline.
    def always_timeout(self, plan, deadline_perf=None):
        return Evaluation(
            score=float("inf"),
            open_orders=len(self.order_ids),
            feasible=False,
            order_ids=self.order_ids,
            predicted_completion_s={},
            schedule_feasible=False,
            rollout_feasible=False,
            infeasibility_reason="time_limit_exceeded",
            timed_out=True,
        )

    monkeypatch.setattr(CandidateEvaluator, "evaluate", always_timeout)
    engine.time_limit_ms = 50.0
    timed_out = search(engine, base)
    assert timed_out.timed_out is True
    assert timed_out.fallback is True
    assert timed_out.fallback_reason == "time_limit_exceeded"
    assert timed_out.plan == base
    assert ScheduleBuilder.build(engine, timed_out.plan).feasible is True


def test_sparse_feasibility_empty_single_task_and_independent_fallback_validation(monkeypatch):
    # 1. Zero eligible tasks handled safely.
    empty_scenario = _scenario([dict(id="LATER", arrival_s=50.0, due_s=150.0, zones=["Z1"])])
    empty_engine = Simulation(empty_scenario, "gwo_integrated", algorithm_seed=7, search_budget=8)
    empty_res = search(empty_engine, Priorities((), ()))
    assert empty_res.plan == Priorities((), ())
    assert empty_res.evaluations == 0
    assert empty_res.fallback is False
    assert empty_res.stats is not None and empty_res.stats.feasible_ratio is None

    # 2. Single eligible task evaluates cleanly once without wasting random generations.
    single_scenario = _scenario([dict(id="SOLO", arrival_s=0.0, due_s=120.0, zones=["Z1"])])
    single_engine = Simulation(single_scenario, "gwo_integrated", algorithm_seed=7, search_budget=8)
    single_base = order_aware(single_engine.state, single_engine.now)
    single_res = search(single_engine, single_base)
    assert single_res.plan == single_base
    assert single_res.evaluations == 1
    assert single_res.fallback is False
    assert single_res.score is not None

    # 3. Sparse feasibility: 0 feasible -> safe validated fallback; 1 or 2 feasible -> retains incumbent cleanly.
    scenario = _scenario(
        [
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z2"]),
            dict(id="O2", arrival_s=0.0, due_s=150.0, zones=["Z3", "Z4"]),
        ]
    )
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=13, search_budget=8, population_size=4)
    base = order_aware(engine.state, engine.now)

    def all_infeasible(self, plan, deadline_perf=None):
        return Evaluation(
            score=float("inf"),
            open_orders=len(self.order_ids),
            feasible=False,
            order_ids=self.order_ids,
            predicted_completion_s={},
            schedule_feasible=False,
            rollout_feasible=False,
            infeasibility_reason="forced_infeasible",
        )

    monkeypatch.setattr(CandidateEvaluator, "evaluate", all_infeasible)
    res0 = search(engine, base)
    assert res0.fallback is True
    assert res0.fallback_reason == "no_feasible_candidate"
    assert res0.score is None
    assert res0.stats is not None and res0.stats.feasible_ratio == pytest.approx(0.0)
    assert ScheduleBuilder.build(engine, res0.plan).feasible is True

    # Only 1 feasible wolf (on eval 1) -> GWO completes safely with 1 leader.
    seen_one = 0

    def only_first_feasible(self, plan, deadline_perf=None):
        nonlocal seen_one
        seen_one += 1
        if seen_one == 1:
            return Evaluation(score=33.0, open_orders=0, feasible=True, order_ids=self.order_ids, predicted_completion_s={})
        return all_infeasible(self, plan, deadline_perf)

    monkeypatch.setattr(CandidateEvaluator, "evaluate", only_first_feasible)
    res1 = search(engine, base)
    assert res1.fallback is False
    assert res1.score == pytest.approx(33.0)
    assert res1.stats is not None and res1.stats.feasible_candidates >= 1

    # 4. Independent ScheduleBuilder safety check catches an incumbent that fails live schedule validation.
    bad_incumbent = Priorities(tuple(reversed(base.preparation)), tuple(reversed(base.conveyor)))
    engine.plan = bad_incumbent
    orig_build = ScheduleBuilder.build

    def score_bad_incumbent_best(self, plan, deadline_perf=None):
        return Evaluation(
            score=5.0 if plan == bad_incumbent else 25.0,
            open_orders=0,
            feasible=True,
            order_ids=self.order_ids,
            predicted_completion_s={},
        )

    def reject_bad_incumbent_live(cls, eng, priorities, plan_version=None):
        built = orig_build(eng, priorities, plan_version=plan_version)
        if priorities == bad_incumbent:
            built.feasible = False
            built.infeasibility_reason = "injected_live_schedule_rejection"
        return built

    monkeypatch.setattr(CandidateEvaluator, "evaluate", score_bad_incumbent_best)
    monkeypatch.setattr(ScheduleBuilder, "build", classmethod(reject_bad_incumbent_live))
    res_fallback = search(engine, base)
    assert res_fallback.fallback is True
    assert res_fallback.fallback_reason == "incumbent_schedule_infeasible"
    assert res_fallback.plan == base


# ---------------------------------------------------------------------------
# 6. Modularity (Pluggable Optimizer) & API / CLI population_size Integration
# ---------------------------------------------------------------------------


def test_modular_optimizer_plugin_without_modifying_physical_simulation():
    class ReversePriorityOptimizer(Optimizer):
        name = "reverse_test"
        variant = "deterministic_reverse"

        def optimize(self, ctx: OptimizationContext) -> SearchResult:
            tracker = EvaluationTracker(ctx)
            if tracker.available():
                tracker.evaluate(ctx.baseline, "reverse:baseline", generation=0)
            if tracker.available():
                rev = Priorities(tuple(reversed(ctx.baseline.preparation)), tuple(reversed(ctx.baseline.conveyor)))
                tracker.evaluate(tracker.project(rev), "reverse:flipped", generation=1)
            return tracker.finalize(
                algorithm=self.name,
                algorithm_variant=self.variant,
                population_size=None,
                configured_population_size=None,
                generations=1,
            )

    scenario = _scenario([dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"])])
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=7, search_budget=6)
    base = order_aware(engine.state, engine.now)

    # Plug in via explicit optimizer argument and via registry without touching simulation physics.
    custom = ReversePriorityOptimizer()
    direct = search(engine, base, optimizer=custom)
    assert direct.algorithm == "reverse_test"
    assert direct.evaluations == 2
    assert direct.stats is not None and direct.stats.unique_candidates == 2

    original = get_optimizer("gwo_integrated")
    try:
        register_optimizer("gwo_integrated", custom)
        via_registry = search(engine, base)
        assert via_registry.algorithm == "reverse_test"
        assert via_registry.evaluations == 2
    finally:
        OPTIMIZERS["gwo_integrated"] = original

    # Fair side-by-side comparison schema between B4 (local_search) and P1 (gwo_integrated)
    # without assuming either algorithm is superior.
    b4 = Simulation(scenario, "local_search", algorithm_seed=7, search_budget=6)
    p1 = Simulation(scenario, "gwo_integrated", algorithm_seed=7, search_budget=6, population_size=3)
    m_b4 = b4.run()
    m_p1 = p1.run()
    assert_invariants(b4)
    assert_invariants(p1)
    assert m_b4["feasible_candidate_ratio"] == pytest.approx(1.0)
    assert m_p1["feasible_candidate_ratio"] == pytest.approx(1.0)
    assert b4.telemetry.decisions[0]["algorithm"] == "local_search"
    assert p1.telemetry.decisions[0]["algorithm"] == "gwo"
    assert p1.telemetry.decisions[0]["algorithm_variant"] == "standard_synchronous_elitist_gwo"


def test_api_and_cli_support_configurable_population_size(tmp_path, capsys):
    registry = SessionRegistry(tmp_path / "live")

    @asynccontextmanager
    async def lifespan(app):
        yield
        await registry.close()

    app = FastAPI(lifespan=lifespan)
    app.include_router(create_router(registry))
    with TestClient(app) as client:
        bad = client.post(
            "/api/research/sessions",
            json=dict(scenario="balanced", policy="gwo_integrated", population_size=2),
        )
        assert bad.status_code == 422

        ok = client.post(
            "/api/research/sessions",
            json=dict(
                scenario="balanced",
                policy="gwo_integrated",
                search_budget=10,
                population_size=5,
            ),
        )
        assert ok.status_code == 201
        sid = ok.json()["session_id"]
        stepped = client.post(
            f"/api/research/sessions/{sid}/commands",
            json=dict(command_id="step-pop", action="STEP", ticks=2),
        )
        assert stepped.status_code == 200
        decisions = stepped.json()["state"]["decisions"]
        assert decisions
        assert decisions[0]["configured_population_size"] == 5

    runner_main([
        "run",
        "--scenario", "balanced",
        "--policy", "gwo_integrated",
        "--seed", "42",
        "--budget", "10",
        "--population-size", "5",
        "--output", str(tmp_path / "cli"),
    ])
    out_lines = capsys.readouterr().out.strip().splitlines()
    summary_path = Path(out_lines[-1].split("Summary: ", 1)[1])
    rows = list(csv.DictReader(summary_path.open()))
    assert len(rows) == 1
    assert rows[0]["population_size"] == "5"
    run_json = json.loads((summary_path.parent / "balanced-42-gwo_integrated/run.json").read_text())
    assert run_json["population_size"] == 5
