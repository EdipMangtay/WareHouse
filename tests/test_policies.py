from __future__ import annotations
from contextlib import asynccontextmanager
import csv
import json
from pathlib import Path
import random
from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.research.routes import create_router
from app.research.sessions import SessionRegistry
from apps.runner.main import main as runner_main
from experiments.analyze import analyze
from warehouse_core.domain.models import is_item_arrived
from warehouse_core.optimization.evaluation import CandidateEvaluator, Evaluation
from warehouse_core.optimization.representation import (
    Priorities,
    apply_neighborhood,
    decode,
    encode,
    insert_sequence,
    relocate_sequence,
    swap_sequence,
)
from warehouse_core.optimization.search import search
from warehouse_core.policies import (
    POLICIES,
    POLICY_BY_CODE,
    POLICY_BY_ID,
    POLICY_CODES,
    POLICY_SPECS,
    fifo,
    get_policy_spec,
    order_aware,
)
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.invariants import assert_invariants
from warehouse_core.simulation.scenario import load_scenario

ROOT = Path(__file__).resolve().parents[1]


def _multi_order_scenario(orders: list[dict], config: dict | None = None, horizon_s: float = 400.0):
    return load_scenario(
        dict(
            name="policy_test",
            horizon_s=horizon_s,
            config=config or {},
            orders=orders,
        )
    )


# ---------------------------------------------------------------------------
# 1. B1 (FIFO) and B2 (Order-Oriented Heuristic) exact Proposal Table 3 rules
# ---------------------------------------------------------------------------


def test_b1_fifo_orders_by_arrival_then_stable_order_and_task_id():
    scenario = _multi_order_scenario(
        [
            dict(id="O10", arrival_s=0.0, due_s=90.0, zones=["Z2", "Z1"]),
            dict(id="O1", arrival_s=0.0, due_s=200.0, zones=["Z1"]),
            dict(id="O2", arrival_s=0.0, due_s=50.0, zones=["Z3"]),
        ]
    )
    engine = Simulation(scenario, "fifo")
    # Inject a later order at t=5.0 by stepping to t=5.0 first or checking initial arrival_s=0 order.
    plan = fifo(engine.state, engine.now)
    # All arrive at t=0.0 -> stable order by (arrival_s, order_id, task_id): O1, O10, O2.
    assert plan.preparation == ("T:O1:I1", "T:O10:I1", "T:O10:I2", "T:O2:I1")
    assert plan.conveyor == plan.preparation

    # Add a later-arriving order with an earlier due_s: FIFO still places it last.
    engine.state.tick = 10  # now = 5.0
    engine.add_order(dict(id="O0", arrival_s=5.0, due_s=30.0, zones=["Z1"]))
    plan2 = fifo(engine.state, engine.now)
    assert plan2.preparation[-1] == "T:O0:I1"
    assert plan2.conveyor == plan2.preparation

    # Delivered tasks are omitted from FIFO priorities.
    engine.state.tasks["T:O1:I1"].status = "DELIVERED"
    plan3 = fifo(engine.state, engine.now)
    assert "T:O1:I1" not in plan3.preparation
    assert "T:O1:I1" not in plan3.conveyor


def test_b2_order_aware_prioritizes_last_missing_then_due_time_then_arrival_then_id():
    """Verify exact Table 3 hierarchy:
    1. Last missing component (missing == 1)
    2. Target completion time (due_s ascending) — NOT order age
    3. Arrival order (arrival_s ascending)
    4. Stable ID (order_id, task_id)
    """
    scenario = _multi_order_scenario(
        [
            # Older order with 2 missing items and LATE due_s=240 (would wrongly win under age-based rule).
            dict(id="O_OLD_LATE_DUE", arrival_s=0.0, due_s=240.0, zones=["Z1", "Z2"]),
            # Newer order with 3 missing items and EARLIEST due_s=80 (must beat O_OLD_LATE_DUE despite more missing & newer).
            dict(id="O_NEW_EARLY_DUE", arrival_s=0.0, due_s=80.0, zones=["Z1", "Z2", "Z3"]),
            # Tied due_s=120 with two arrival times: earlier arrival must win.
            dict(id="O_TIE_B", arrival_s=0.0, due_s=120.0, zones=["Z2", "Z3"]),
            dict(id="O_TIE_A", arrival_s=0.0, due_s=120.0, zones=["Z2", "Z3"]),
            # Multi-item order where 1 item already reached CONSOLIDATION -> last missing component!
            dict(id="O_LAST_LATE_DUE", arrival_s=0.0, due_s=300.0, zones=["Z1", "Z4"]),
            # Single-item order -> also missing == 1, with earlier due_s=150 so it beats O_LAST_LATE_DUE.
            dict(id="O_SINGLE_MID_DUE", arrival_s=0.0, due_s=150.0, zones=["Z3"]),
        ]
    )
    engine = Simulation(scenario, "order_aware")
    # Adjust arrival_s directly to test distinct arrival times at the same decision instant t=20s.
    engine.state.tick = 40  # now = 20.0
    engine.state.orders["O_OLD_LATE_DUE"].arrival_s = 0.0
    engine.state.orders["O_NEW_EARLY_DUE"].arrival_s = 15.0
    engine.state.orders["O_TIE_B"].arrival_s = 5.0
    engine.state.orders["O_TIE_A"].arrival_s = 5.0
    engine.state.orders["O_LAST_LATE_DUE"].arrival_s = 18.0
    engine.state.orders["O_SINGLE_MID_DUE"].arrival_s = 19.0

    # Mark one of O_LAST_LATE_DUE's two items as already arrived in CONSOLIDATION.
    engine.state.items["O_LAST_LATE_DUE:I1"].location = "CONSOLIDATION"
    engine.state.tasks["T:O_LAST_LATE_DUE:I1"].status = "DELIVERED"
    assert is_item_arrived(engine.state.items["O_LAST_LATE_DUE:I1"].location)

    plan = order_aware(engine.state, engine.now)
    assert plan.preparation == plan.conveyor

    expected_order = (
        # Group 1: last missing component (missing == 1), ordered by due_s (150 < 300)
        "T:O_SINGLE_MID_DUE:I1",
        "T:O_LAST_LATE_DUE:I2",
        # Group 2: missing > 1, ordered by due_s (80 < 120 < 240), then arrival_s, then stable ID
        "T:O_NEW_EARLY_DUE:I1",
        "T:O_NEW_EARLY_DUE:I2",
        "T:O_NEW_EARLY_DUE:I3",
        "T:O_TIE_A:I1",
        "T:O_TIE_A:I2",
        "T:O_TIE_B:I1",
        "T:O_TIE_B:I2",
        "T:O_OLD_LATE_DUE:I1",
        "T:O_OLD_LATE_DUE:I2",
    )
    assert plan.preparation == expected_order

    # Now break the O_TIE_A vs O_TIE_B tie using arrival_s (make O_TIE_B arrive earlier).
    engine.state.orders["O_TIE_B"].arrival_s = 2.0
    engine.state.orders["O_TIE_A"].arrival_s = 8.0
    plan_arrival = order_aware(engine.state, engine.now)
    idx_b = plan_arrival.preparation.index("T:O_TIE_B:I1")
    idx_a = plan_arrival.preparation.index("T:O_TIE_A:I1")
    assert idx_b < idx_a


# ---------------------------------------------------------------------------
# 2. Common Representation & Relocation / Insertion / Swap Neighborhoods
# ---------------------------------------------------------------------------


def test_random_key_encode_decode_roundtrip_and_interior_keys():
    ids = ["T:O1:I1", "T:O1:I2", "T:O2:I1", "T:O2:I2"]
    plan = Priorities(
        preparation=("T:O2:I1", "T:O1:I2", "T:O2:I2", "T:O1:I1"),
        conveyor=("T:O1:I2", "T:O2:I2", "T:O1:I1", "T:O2:I1"),
    )
    joint_keys = encode(plan, ids, conveyor_only=False)
    assert len(joint_keys) == 2 * len(ids)
    assert all(0.0 < k < 1.0 for k in joint_keys)
    assert decode(joint_keys, ids) == plan

    belt_keys = encode(plan, ids, conveyor_only=True)
    assert len(belt_keys) == len(ids)
    assert all(0.0 < k < 1.0 for k in belt_keys)
    fixed_prep = tuple(ids)
    decoded_b3 = decode(belt_keys, ids, fixed_preparation=fixed_prep)
    assert decoded_b3.preparation == fixed_prep
    assert decoded_b3.conveyor == plan.conveyor

    with pytest.raises(ValueError, match="expected"):
        decode([0.1, 0.2], ids)


def test_relocation_insertion_and_swap_neighborhood_operators():
    seq = ("A", "B", "C", "D")
    assert swap_sequence(seq, 0, 2) == ("C", "B", "A", "D")
    assert relocate_sequence(seq, 3, 0) == ("D", "A", "B", "C")
    # Block insertion moves contiguous block ('C', 'D') ahead of ('A', 'B') in a single step —
    # unreachable in 1 pairwise swap or 1 single-task relocation.
    inserted = insert_sequence(seq, 2, 0, block_size=2)
    assert inserted == ("C", "D", "A", "B")
    assert sorted(inserted) == sorted(seq)

    plan = Priorities(seq, ("D", "C", "B", "A"))
    rng = random.Random(123)
    for op in ("relocation", "insertion", "swap"):
        prep_only = apply_neighborhood(plan, op, "preparation", rng)
        assert prep_only.conveyor == plan.conveyor
        assert sorted(prep_only.preparation) == sorted(plan.preparation)
        assert prep_only.preparation != plan.preparation

        belt_only = apply_neighborhood(plan, op, "conveyor", rng)
        assert belt_only.preparation == plan.preparation
        assert sorted(belt_only.conveyor) == sorted(plan.conveyor)
        assert belt_only.conveyor != plan.conveyor

        joint = apply_neighborhood(plan, op, "joint", rng)
        assert sorted(joint.preparation) == sorted(plan.preparation)
        assert sorted(joint.conveyor) == sorted(plan.conveyor)
        assert joint.preparation != plan.preparation and joint.conveyor != plan.conveyor


# ---------------------------------------------------------------------------
# 3. Policy Isolation Tests: B3 vs B4 vs P1
# ---------------------------------------------------------------------------


def test_policy_isolation_b3_never_modifies_preparation_priorities():
    """Prove B3 (gwo_conveyor) NEVER modifies FIFO preparation priorities in any candidate,
    warm-start, secondary seed, or final decision, while modifying conveyor priorities."""
    scenario = load_scenario(ROOT / "experiments/scenarios/multi_zone.json", 11)
    engine = Simulation(scenario, "gwo_conveyor", algorithm_seed=19, search_budget=10)

    # First verify direct search() isolation even when handed adversarial non-FIFO plan & secondary seed.
    base = fifo(engine.state, engine.now)
    # Step until at least 4 tasks have arrived so permutations are rich.
    while len(fifo(engine.state, engine.now).preparation) < 4 and not engine.finished:
        engine.step(1)
    base_now = fifo(engine.state, engine.now)
    adversarial = Priorities(tuple(reversed(base_now.preparation)), tuple(reversed(base_now.conveyor)))
    engine.plan = adversarial
    direct = search(engine, base_now, secondary_seed=adversarial)
    assert direct.plan.preparation == base_now.preparation
    assert all(c["preparation"] == list(base_now.preparation) for c in direct.candidates)
    distinct_conveyor = {tuple(c["conveyor"]) for c in direct.candidates}
    assert len(distinct_conveyor) > 1, "B3 must explore multiple conveyor priority sequences"

    # Now run a full simulation tick-by-tick and verify EVERY decision matches live FIFO preparation exactly.
    fresh = Simulation(scenario, "gwo_conveyor", algorithm_seed=19, search_budget=10)
    seen_decisions = 0
    explored_multiple_conveyor = False
    while fresh.now < 120.0 and not fresh.finished:
        fresh.step(1)
        while seen_decisions < len(fresh.telemetry.decisions):
            decision = fresh.telemetry.decisions[seen_decisions]
            seen_decisions += 1
            assert decision["policy"] == "gwo_conveyor"
            assert decision["policy_code"] == "B3"
            for cand in decision["candidates"]:
                assert cand["preparation"] == decision["preparation"]
            if len({tuple(c["conveyor"]) for c in decision["candidates"]}) > 1:
                explored_multiple_conveyor = True
            # Verify decision's preparation sequence is strictly non-decreasing in order arrival_s
            # and matches FIFO tie-breaking on the exact task set of the decision.
            task_keys = [
                (fresh.state.orders[fresh.state.tasks[tid].order_id].arrival_s,
                 fresh.state.tasks[tid].order_id, tid)
                for tid in decision["preparation"]
            ]
            assert task_keys == sorted(task_keys)
    assert seen_decisions > 0
    assert explored_multiple_conveyor
    assert_invariants(fresh)


def test_policy_isolation_b4_uses_all_three_neighborhoods_and_modifies_both_dimensions():
    """Prove B4 (local_search) exercises relocation, insertion, and swap neighborhoods
    and modifies BOTH preparation and conveyor priority dimensions."""
    scenario = _multi_order_scenario(
        [
            dict(id="O1", arrival_s=0.0, due_s=180.0, zones=["Z1", "Z2"]),
            dict(id="O2", arrival_s=0.0, due_s=90.0, zones=["Z2", "Z3"]),
            dict(id="O3", arrival_s=0.0, due_s=140.0, zones=["Z3", "Z4"]),
        ],
        config={"zones": [
            {"id": "Z1", "entry_m": 0, "robots": 1, "buffer_slots": 2, "pick_distance_m": 6},
            {"id": "Z2", "entry_m": 12, "robots": 1, "buffer_slots": 2, "pick_distance_m": 6},
            {"id": "Z3", "entry_m": 24, "robots": 1, "buffer_slots": 2, "pick_distance_m": 6},
            {"id": "Z4", "entry_m": 36, "robots": 1, "buffer_slots": 2, "pick_distance_m": 6},
        ]},
    )
    engine = Simulation(scenario, "local_search", algorithm_seed=29, search_budget=12)
    base = order_aware(engine.state, engine.now)
    result = search(engine, base, secondary_seed=fifo(engine.state, engine.now))

    assert result.evaluations == 12
    operators = [c["operator"] for c in result.candidates]
    assert any(op.startswith("local_search:relocation:") for op in operators)
    assert any(op.startswith("local_search:insertion:") for op in operators)
    assert any(op.startswith("local_search:swap:") for op in operators)

    distinct_prep = {tuple(c["preparation"]) for c in result.candidates}
    distinct_belt = {tuple(c["conveyor"]) for c in result.candidates}
    assert len(distinct_prep) > 1, "B4 must explore multiple preparation permutations"
    assert len(distinct_belt) > 1, "B4 must explore multiple conveyor permutations"

    # Full run completes with zero physical violations and records B4 metadata.
    engine.run()
    assert engine.finished
    assert_invariants(engine)
    assert engine.telemetry.decisions[0]["policy_code"] == "B4"


def test_policy_isolation_p1_uses_dual_random_keys_and_modifies_both_dimensions():
    """Prove P1 (gwo_integrated) jointly searches BOTH preparation and conveyor priorities
    using two continuous random-key sequences."""
    scenario = _multi_order_scenario(
        [
            dict(id="O1", arrival_s=0.0, due_s=180.0, zones=["Z1", "Z2"]),
            dict(id="O2", arrival_s=0.0, due_s=90.0, zones=["Z2", "Z3"]),
            dict(id="O3", arrival_s=0.0, due_s=140.0, zones=["Z3", "Z4"]),
        ],
        config={"zones": [
            {"id": "Z1", "entry_m": 0, "robots": 1, "buffer_slots": 2, "pick_distance_m": 6},
            {"id": "Z2", "entry_m": 12, "robots": 1, "buffer_slots": 2, "pick_distance_m": 6},
            {"id": "Z3", "entry_m": 24, "robots": 1, "buffer_slots": 2, "pick_distance_m": 6},
            {"id": "Z4", "entry_m": 36, "robots": 1, "buffer_slots": 2, "pick_distance_m": 6},
        ]},
    )
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=31, search_budget=12)
    base = order_aware(engine.state, engine.now)
    result = search(engine, base, secondary_seed=fifo(engine.state, engine.now))

    assert result.evaluations == 12
    operators = [c["operator"] for c in result.candidates]
    assert "gwo:integrated" in operators

    distinct_prep = {tuple(c["preparation"]) for c in result.candidates}
    distinct_belt = {tuple(c["conveyor"]) for c in result.candidates}
    assert len(distinct_prep) > 1, "P1 must explore multiple preparation permutations"
    assert len(distinct_belt) > 1, "P1 must explore multiple conveyor permutations"

    engine.run()
    assert engine.finished
    assert_invariants(engine)
    assert engine.telemetry.decisions[0]["policy_code"] == "P1"


def test_gwo_preserves_alpha_beta_delta_leaders_against_worse_and_infeasible_wolves(monkeypatch):
    """Regression test: GWO must never overwrite its alpha/beta/delta leaders with worse
    or infeasible wolves, and must keep the best feasible incumbent."""
    scenario = _multi_order_scenario(
        [
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z2"]),
            dict(id="O2", arrival_s=0.0, due_s=150.0, zones=["Z3", "Z4"]),
        ]
    )
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=7, search_budget=10)
    base = order_aware(engine.state, engine.now)
    # Give previous a distinctly optimal score, followed by worse and infeasible wolves.
    optimal_plan = Priorities(tuple(reversed(base.preparation)), tuple(reversed(base.conveyor)))
    engine.plan = optimal_plan

    call_index = 0

    def fake_evaluate(self, plan: Priorities) -> Evaluation:
        nonlocal call_index
        call_index += 1
        if plan == optimal_plan:
            return Evaluation(score=10.0, open_orders=0, feasible=True, order_ids=self.order_ids, predicted_completion_s={})
        if call_index in {5, 7}:
            return Evaluation(
                score=float("inf"),
                open_orders=len(self.order_ids),
                feasible=False,
                order_ids=self.order_ids,
                predicted_completion_s={},
                schedule_feasible=False,
                rollout_feasible=False,
                infeasibility_reason="injected_infeasible",
            )
        return Evaluation(score=50.0 + call_index, open_orders=0, feasible=True, order_ids=self.order_ids, predicted_completion_s={})

    monkeypatch.setattr(CandidateEvaluator, "evaluate", fake_evaluate)
    result = search(engine, base)
    assert result.evaluations == 10
    assert not result.fallback
    assert result.plan == optimal_plan
    assert result.score == 10.0
    assert any(not c["feasible"] for c in result.candidates)


# ---------------------------------------------------------------------------
# 4. Identical Physical Rules, Capacities, Observable Info & Fairness Across B1-P1
# ---------------------------------------------------------------------------


def test_all_five_policies_share_identical_physics_capacities_and_scenario_realizations():
    scenario_file = ROOT / "experiments/scenarios/limited_buffer.json"
    baseline_config = load_scenario(scenario_file, 17).config.to_dict()
    baseline_orders = load_scenario(scenario_file, 17).orders
    realized_picks: dict[str, dict[str, float]] = {}

    for policy in POLICIES:
        scenario = load_scenario(scenario_file, 17)
        assert scenario.config.to_dict() == baseline_config
        assert scenario.orders == baseline_orders
        engine = Simulation(scenario, policy, algorithm_seed=7, search_budget=6)
        # Capture per-item pick duration realization before running to prove identical CRN stream.
        metrics = engine.run()
        assert_invariants(engine)
        assert engine.config.to_dict() == baseline_config
        assert metrics["completed_orders"] == len(baseline_orders)
        assert metrics["open_orders"] == 0
        assert metrics["max_consolidation_reserved"] <= scenario.config.consolidation_slots
        for z in scenario.config.zones:
            assert metrics["max_local_claims"][z.id] <= z.buffer_slots

        spec = get_policy_spec(policy)
        assert engine.snapshot()["policy_code"] == spec.code
        for decision in engine.telemetry.decisions:
            assert decision["policy"] == spec.id
            assert decision["policy_code"] == spec.code
            assert decision["robot_rule"] == "earliest expected completion, battery suitability, robot ID"
            assert decision["schedule_feasible"] is True
            if spec.uses_search:
                assert decision["evaluations"] <= 6
            else:
                assert decision["evaluations"] == 0

        realized_picks[policy] = {
            tid: engine.pick_duration(task)
            for tid, task in sorted(engine.state.tasks.items())
        }

    # Identical external scenario realizations across all five policies.
    fifo_picks = realized_picks["fifo"]
    for policy in POLICIES[1:]:
        assert realized_picks[policy] == fifo_picks


# ---------------------------------------------------------------------------
# 5. Full-Stack Policy Metadata Parity: Python, API Contracts, CLI & Analyzer
# ---------------------------------------------------------------------------


def test_policy_registry_matches_proposal_table_3():
    assert POLICIES == ("fifo", "order_aware", "gwo_conveyor", "local_search", "gwo_integrated")
    assert POLICY_CODES == ("B1", "B2", "B3", "B4", "P1")
    assert len(POLICY_SPECS) == 5
    assert [POLICY_BY_CODE[c].id for c in POLICY_CODES] == list(POLICIES)
    assert POLICY_BY_ID["fifo"].uses_search is False
    assert POLICY_BY_ID["order_aware"].uses_search is False
    assert POLICY_BY_ID["gwo_conveyor"].modifies_preparation is False
    assert POLICY_BY_ID["gwo_conveyor"].modifies_conveyor is True
    assert POLICY_BY_ID["local_search"].modifies_preparation is True
    assert POLICY_BY_ID["local_search"].modifies_conveyor is True
    assert POLICY_BY_ID["gwo_integrated"].modifies_preparation is True
    assert POLICY_BY_ID["gwo_integrated"].modifies_conveyor is True


def test_api_catalog_and_set_policy_expose_consistent_policy_metadata(tmp_path):
    registry = SessionRegistry(tmp_path)

    @asynccontextmanager
    async def lifespan(app):
        yield
        await registry.close()

    app = FastAPI(lifespan=lifespan)
    app.include_router(create_router(registry))
    with TestClient(app) as client:
        catalog = client.get("/api/research/catalog")
        assert catalog.status_code == 200
        body = catalog.json()
        assert body["schema_version"] == "2.0"
        assert body["policies"] == list(POLICIES)
        assert body["policy_details"] == [spec.to_dict() for spec in POLICY_SPECS]

        created = client.post(
            "/api/research/sessions",
            json=dict(scenario="balanced", policy="gwo_conveyor", scenario_seed=42, algorithm_seed=7),
        )
        assert created.status_code == 201
        frame = created.json()
        assert frame["state"]["policy"] == "gwo_conveyor"
        assert frame["state"]["policy_code"] == "B3"

        switched = client.post(
            f"/api/research/sessions/{frame['session_id']}/commands",
            json=dict(command_id="switch-p1", action="SET_POLICY", policy="gwo_integrated"),
        )
        assert switched.status_code == 200
        assert switched.json()["state"]["policy"] == "gwo_integrated"
        assert switched.json()["state"]["policy_code"] == "P1"


def test_cli_runner_and_analyzer_expose_policy_codes_and_descriptions(tmp_path, capsys):
    runner_main(["policies"])
    listed = json.loads(capsys.readouterr().out)
    assert listed == [spec.to_dict() for spec in POLICY_SPECS]

    runner_main([
        "batch",
        "--scenario", "balanced",
        "--policy", "all",
        "--seed", "42",
        "--seeds", "1",
        "--budget", "4",
        "--output", str(tmp_path),
    ])
    out_lines = capsys.readouterr().out.strip().splitlines()
    summary_path = Path(out_lines[-1].split("Summary: ", 1)[1])
    assert summary_path.is_file()

    rows = list(csv.DictReader(summary_path.open()))
    assert len(rows) == 5
    assert {r["policy"]: r["policy_code"] for r in rows} == {
        spec.id: spec.code for spec in POLICY_SPECS
    }

    run_dir = summary_path.parent / "balanced-42-gwo_integrated"
    run_meta = json.loads((run_dir / "run.json").read_text())
    assert run_meta["policy"] == "gwo_integrated"
    assert run_meta["policy_code"] == "P1"
    assert run_meta["policy_description"] == POLICY_BY_ID["gwo_integrated"].description

    analyzed = analyze(summary_path)
    assert {entry["policy"]: entry["policy_code"] for entry in analyzed} == {
        spec.id: spec.code for spec in POLICY_SPECS
    }
