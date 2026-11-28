from __future__ import annotations
from contextlib import asynccontextmanager
import csv
from io import BytesIO
import json
from pathlib import Path
from zipfile import ZipFile

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.research.routes import create_router
from app.research.sessions import SessionRegistry
from apps.runner.main import main as runner_main
from experiments.analyze import analyze
from warehouse_core.policies import INTERRUPTION_MODES, INTERRUPTION_MODE_SPECS
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.invariants import assert_invariants
from warehouse_core.simulation.scenario import load_scenario

ROOT = Path(__file__).resolve().parents[1]


def _scenario(orders: list[dict], config: dict | None = None, incidents: list[dict] | None = None, horizon_s: float = 600.0):
    return load_scenario(
        dict(
            name="h3_test",
            horizon_s=horizon_s,
            config=config or {},
            orders=orders,
            incidents=incidents or [],
        )
    )


# ---------------------------------------------------------------------------
# 1. All 7 Replanning Trigger Families
# ---------------------------------------------------------------------------


def test_all_seven_replanning_triggers_fire_and_are_recorded():
    # Periodic + new_order + robot_charged + capacity_released + component_arrived + 3 interruption pairs
    scenario = _scenario(
        orders=[
            dict(id="O1", arrival_s=0.0, due_s=150.0, zones=["Z1", "Z4"]),
            dict(id="O2", arrival_s=4.0, due_s=160.0, zones=["Z1"]),
            dict(id="O3", arrival_s=8.0, due_s=170.0, zones=["Z2"]),
        ],
        config={"replan_s": 5.0, "battery_tasks": 1, "charge_s": 3.0, "packing_stations": 1},
        incidents=[
            dict(kind="ROBOT_FAILURE", target="Z1-R1", at_s=2.0, duration_s=4.0),
            dict(kind="BELT_STOP", at_s=18.0, duration_s=4.0),
            dict(kind="PACKING_FAILURE", target="P1", at_s=70.0, duration_s=4.0),
        ],
    )
    engine = Simulation(scenario, "fifo")
    engine.run()
    assert_invariants(engine)

    all_triggers = {t for d in engine.telemetry.decisions for t in d.get("triggers", [d["trigger"]])}
    for expected in (
        "new_order",
        "periodic",
        "robot_failure",
        "robot_restored",
        "belt_stop",
        "belt_restarted",
        "packing_failure",
        "packing_restored",
        "robot_charged",
        "capacity_released",
        "component_arrived",
    ):
        assert expected in all_triggers, f"missing expected trigger {expected!r} in {sorted(all_triggers)}"

    # Preparation delay trigger on uncertain pick times.
    uncertain = load_scenario(ROOT / "experiments/scenarios/preparation_uncertainty.json", 42)
    eng_u = Simulation(uncertain, "fifo")
    eng_u.run()
    assert_invariants(eng_u)
    u_triggers = {t for d in eng_u.telemetry.decisions for t in d.get("triggers", [d["trigger"]])}
    assert "preparation_delay" in u_triggers


# ---------------------------------------------------------------------------
# 2. Configurable Commitment Interval (Preserve Valid, Immediately Reconsider Invalid)
# ---------------------------------------------------------------------------


def test_configurable_commitment_interval_preserves_valid_and_reconsiders_invalid():
    scenario = _scenario(
        orders=[
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1"]),
            dict(id="O2", arrival_s=0.0, due_s=120.0, zones=["Z2"]),
        ],
        config={"commitment_s": 6.0, "replan_s": 100.0},
    )
    engine = Simulation(scenario, "gwo_integrated", algorithm_seed=7, search_budget=4)
    # Advance to t = 9.0 s: both tasks are CARRYING with ready/entry at 12.5 s -> within 6.0 s commitment window!
    engine.step(18)
    assert engine.now == pytest.approx(9.0)
    assert "T:O1:I1" in engine.book.entries
    committed_entry_before = engine.book.entries["T:O1:I1"].entry_s
    assert committed_entry_before <= engine.now + engine.config.commitment_s + 1e-8

    # Trigger an ordinary replan (e.g. new order arriving at t=9.0): valid commitment must be preserved!
    engine.add_order(dict(id="O3", arrival_s=9.0, due_s=100.0, zones=["Z4"]))
    engine.step(1)
    last_d = engine.telemetry.decisions[-1]
    preserved_ids = {c["task_id"] for c in last_d["preserved_commitments"]}
    assert "T:O1:I1" in preserved_ids
    assert engine.book.entries["T:O1:I1"].entry_s == pytest.approx(committed_entry_before)

    # Now inject a ROBOT_FAILURE on the robot executing T:O1:I1 -> physically invalid commitment MUST be reconsidered immediately!
    rid = engine.state.tasks["T:O1:I1"].robot_id
    assert rid is not None
    engine.inject("ROBOT_FAILURE", rid, 10.0)
    assert "T:O1:I1" not in engine.book.entries  # invalidated immediately!
    engine.step(1)
    fail_d = engine.telemetry.decisions[-1]
    assert fail_d["trigger"] == "robot_failure"
    inv_ids = {r["task_id"] for r in fail_d["invalidated_reservations"]}
    assert "T:O1:I1" in inv_ids
    # Rescheduled entry is pushed safely past recovery (>= committed_entry_before + 10.0).
    assert engine.book.entries["T:O1:I1"].entry_s >= committed_entry_before + 10.0 - 1e-8
    engine.run()
    assert engine.finished
    assert_invariants(engine)


# ---------------------------------------------------------------------------
# 3. Deterministic Failures During Picking, Carrying, Conveyor & Packing
# ---------------------------------------------------------------------------


def test_deterministic_failures_during_picking_carrying_belt_and_packing_preserve_state():
    # A. Failure during PICKING preserves shelf item, exact distance, and remaining pick time.
    eng_pick = Simulation(_scenario([dict(id="O1", arrival_s=0.0, due_s=200.0, zones=["Z1"])]))
    while eng_pick.state.robots["Z1-R1"].state != "PICKING":
        eng_pick.step(1)
    r = eng_pick.state.robots["Z1-R1"]
    rem_before, dist_before, tid = r.remaining_s, r.distance_m, r.task_id
    assert eng_pick.state.items["O1:I1"].location == "SHELF"
    eng_pick.inject("ROBOT_FAILURE", "Z1-R1", 8.0)
    eng_pick.step(10)  # 5.0 s inside failure
    assert r.state == "FAILED" and r.interrupted_state == "PICKING"
    assert r.remaining_s == pytest.approx(rem_before)
    assert r.distance_m == pytest.approx(dist_before)
    assert r.task_id == tid and eng_pick.state.items["O1:I1"].location == "SHELF"
    eng_pick.run()
    assert eng_pick.finished and len(eng_pick.state.packages) == 1
    assert sum(e["kind"] == "ITEM_PICKED" for e in eng_pick.telemetry.events) == 1
    assert_invariants(eng_pick)

    # B. Failure during CARRYING preserves carried item on robot, exact distance, and remaining carry time.
    eng_carry = Simulation(_scenario([dict(id="O1", arrival_s=0.0, due_s=200.0, zones=["Z1"])]))
    while eng_carry.state.robots["Z1-R1"].state != "CARRYING":
        eng_carry.step(1)
    eng_carry.step(2)  # partial carry distance
    rc = eng_carry.state.robots["Z1-R1"]
    rem_c, dist_c = rc.remaining_s, rc.distance_m
    assert 0.0 < dist_c < eng_carry.zones["Z1"].pick_distance_m
    assert eng_carry.state.items["O1:I1"].location == "Z1-R1"
    eng_carry.inject("ROBOT_FAILURE", "Z1-R1", 6.0)
    eng_carry.step(8)
    assert rc.state == "FAILED" and rc.interrupted_state == "CARRYING"
    assert rc.remaining_s == pytest.approx(rem_c) and rc.distance_m == pytest.approx(dist_c)
    assert eng_carry.state.items["O1:I1"].location == "Z1-R1"
    eng_carry.run()
    assert eng_carry.finished and len(eng_carry.state.packages) == 1
    assert_invariants(eng_carry)

    # C. Failure during ON_BELT movement freezes exact carrier position and restarts safely.
    eng_belt = Simulation(_scenario([dict(id="O1", arrival_s=0.0, due_s=200.0, zones=["Z1", "Z4"])]))
    while sum(c.state == "ON_BELT" for c in eng_belt.state.carriers.values()) < 2:
        eng_belt.step(1)
    eng_belt.step(4)
    pos_before = {cid: c.position_m for cid, c in eng_belt.state.carriers.items() if c.state == "ON_BELT"}
    eng_belt.inject("BELT_STOP", duration_s=10.0)
    eng_belt.step(16)  # 8.0 s inside belt stop
    assert {cid: c.position_m for cid, c in eng_belt.state.carriers.items() if c.state == "ON_BELT"} == pos_before
    eng_belt.run()
    assert eng_belt.finished and len(eng_belt.state.packages) == 1
    assert_invariants(eng_belt)

    # D. Failure during PACKING freezes remaining packing seconds and explicit PACKING:P1 item ownership.
    eng_pack = Simulation(_scenario([dict(id="O1", arrival_s=0.0, due_s=200.0, zones=["Z4"])], config={"packing_stations": 1}))
    while eng_pack.state.packing["P1"].order_id is None:
        eng_pack.step(1)
    eng_pack.step(4)  # partial packing progress
    st = eng_pack.state.packing["P1"]
    rem_p = st.remaining_s
    assert rem_p > 0.0 and st.item_ids == ["O1:I1"] and eng_pack.state.items["O1:I1"].location == "PACKING:P1"
    eng_pack.inject("PACKING_FAILURE", "P1", 10.0)
    eng_pack.step(16)
    assert st.remaining_s == pytest.approx(rem_p)
    assert st.order_id == "O1" and st.item_ids == ["O1:I1"] and eng_pack.state.items["O1:I1"].location == "PACKING:P1"
    eng_pack.run()
    assert eng_pack.finished and len(eng_pack.state.packages) == 1
    assert_invariants(eng_pack)


# ---------------------------------------------------------------------------
# 4. Hypothesis H3: Identical Ordinary Behavior + Replanning vs Simple Repair
# ---------------------------------------------------------------------------


def test_ordinary_planning_identical_without_interruptions():
    """Outside interruption responses, replanning and simple_repair execute bit-for-bit identically."""
    scenario = load_scenario(ROOT / "experiments/scenarios/balanced.json", 42)
    eng_replan = Simulation(scenario, "gwo_integrated", algorithm_seed=7, search_budget=4, interruption_mode="replanning")
    eng_simple = Simulation(scenario, "gwo_integrated", algorithm_seed=7, search_budget=4, interruption_mode="simple_repair")

    m_replan = eng_replan.run()
    m_simple = eng_simple.run()
    assert_invariants(eng_replan)
    assert_invariants(eng_simple)

    assert eng_replan.state == eng_simple.state
    assert m_replan["mean_completion_s"] == pytest.approx(m_simple["mean_completion_s"])
    assert m_replan["completed_orders"] == m_simple["completed_orders"]
    assert m_simple["simple_repair_decisions"] == 0
    assert [d["preparation"] for d in eng_replan.telemetry.decisions] == [
        d["preparation"] for d in eng_simple.telemetry.decisions
    ]
    assert [d["conveyor"] for d in eng_replan.telemetry.decisions] == [
        d["conveyor"] for d in eng_simple.telemetry.decisions
    ]


@pytest.mark.parametrize("scenario_name", ["belt_stop", "robot_failure", "packing_outage", "preparation_uncertainty"])
def test_h3_replanning_vs_simple_repair_obeys_physics_and_records_telemetry(scenario_name):
    scenario = load_scenario(ROOT / f"experiments/scenarios/{scenario_name}.json", 13)
    eng_replan = Simulation(scenario, "gwo_integrated", algorithm_seed=7, search_budget=4, interruption_mode="replanning")
    eng_simple = Simulation(scenario, "gwo_integrated", algorithm_seed=7, search_budget=4, interruption_mode="simple_repair")

    m_replan = eng_replan.run()
    m_simple = eng_simple.run()
    assert_invariants(eng_replan)
    assert_invariants(eng_simple)

    assert m_replan["open_orders"] == 0 and m_simple["open_orders"] == 0
    assert m_replan["completed_orders"] == len(scenario.orders)
    assert m_simple["completed_orders"] == len(scenario.orders)

    # Simple repair actually invoked on interruption/delay responses with zero search evaluations and unchanged priorities!
    sr_decisions = [d for d in eng_simple.telemetry.decisions if d["response_type"] == "simple_repair"]
    assert sr_decisions, f"expected simple_repair responses in {scenario_name}"
    for d in sr_decisions:
        assert d["interruption_mode"] == "simple_repair"
        assert d["evaluations"] == 0
        assert d["candidates"] == []
        assert d["changed_priorities"]["any_changed"] is False
        assert "original_plan" in d and "revised_plan" in d
        assert "invalidated_reservations" in d and "preserved_commitments" in d
        assert d["compute_ms"] >= 0.0

    # Replanning mode never invokes simple_repair and records full decision diffs.
    assert m_replan["simple_repair_decisions"] == 0
    assert m_replan["full_replan_decisions"] > 0
    assert m_simple["simple_repair_decisions"] == len(sr_decisions)

    # Plan stability, delay accumulation, backlog, and recovery metrics are populated cleanly.
    for m, eng in ((m_replan, eng_replan), (m_simple, eng_simple)):
        assert 0.0 <= m["plan_stability_ratio"] <= 1.0
        assert m["reservation_delay_accumulation_s"] >= 0.0
        if scenario_name != "preparation_uncertainty":
            assert m["interruption_count"] >= 1
            assert m["mean_recovery_duration_s"] is not None and m["mean_recovery_duration_s"] > 0.0
            assert m["post_interruption_mean_completion_s"] is not None
            assert m["interruption_summary"]["incidents"][0]["recovered_s"] is not None
        # Every decision contains all required audit fields.
        for d in eng.telemetry.decisions:
            for key in (
                "original_plan",
                "revised_plan",
                "invalidated_reservations",
                "preserved_commitments",
                "changed_priorities",
                "trigger",
                "compute_ms",
                "recovery_duration_s",
            ):
                assert key in d


def test_simple_repair_obeys_all_physical_constraints_under_compound_interruptions():
    scenario = _scenario(
        orders=[
            dict(id=f"O{i}", arrival_s=float(i * 2), due_s=150.0 + i * 5, zones=["Z1", "Z2", "Z3", "Z4"])
            for i in range(6)
        ],
        config={
            "consolidation_slots": 8,
            "packing_stations": 1,
            "zones": [
                {"id": "Z1", "entry_m": 0, "robots": 2, "buffer_slots": 2, "pick_distance_m": 6},
                {"id": "Z2", "entry_m": 12, "robots": 2, "buffer_slots": 2, "pick_distance_m": 6},
                {"id": "Z3", "entry_m": 24, "robots": 2, "buffer_slots": 2, "pick_distance_m": 6},
                {"id": "Z4", "entry_m": 36, "robots": 2, "buffer_slots": 2, "pick_distance_m": 6},
            ],
        },
        incidents=[
            dict(kind="ROBOT_FAILURE", target="Z1-R1", at_s=6.0, duration_s=18.0),
            dict(kind="BELT_STOP", at_s=20.0, duration_s=15.0),
            dict(kind="PACKING_FAILURE", target="P1", at_s=50.0, duration_s=20.0),
        ],
        horizon_s=900.0,
    )
    engine = Simulation(
        scenario,
        "gwo_integrated",
        algorithm_seed=19,
        search_budget=4,
        validate=True,
        interruption_mode="simple_repair",
    )
    metrics = engine.run()
    assert_invariants(engine)
    assert metrics["completed_orders"] == 6 and metrics["open_orders"] == 0
    assert metrics["interruption_count"] == 3
    assert metrics["simple_repair_decisions"] >= 3
    assert metrics["max_consolidation_reserved"] <= 8
    assert max(metrics["max_local_claims"].values()) <= 2


# ---------------------------------------------------------------------------
# 5. Full-Stack Exposure: API, CLI, Experiment Manifest & Analyzer
# ---------------------------------------------------------------------------


def test_h3_interruption_modes_exposed_across_api_cli_manifest_and_analyzer(tmp_path, capsys):
    # 1. API catalog, session creation, SET_POLICY, invalid rejection, and ZIP export manifest.
    registry = SessionRegistry(tmp_path / "live")

    @asynccontextmanager
    async def lifespan(app):
        yield
        await registry.close()

    app = FastAPI(lifespan=lifespan)
    app.include_router(create_router(registry))
    with TestClient(app) as client:
        cat = client.get("/api/research/catalog")
        assert cat.status_code == 200
        body = cat.json()
        assert body["interruption_modes"] == list(INTERRUPTION_MODES)
        assert body["interruption_mode_details"] == [s.to_dict() for s in INTERRUPTION_MODE_SPECS]

        bad = client.post(
            "/api/research/sessions",
            json=dict(scenario="belt_stop", policy="gwo_integrated", interruption_mode="invalid"),
        )
        assert bad.status_code == 422

        created = client.post(
            "/api/research/sessions",
            json=dict(
                scenario="belt_stop",
                policy="gwo_integrated",
                interruption_mode="simple_repair",
                search_budget=4,
            ),
        )
        assert created.status_code == 201
        frame = created.json()
        sid = frame["session_id"]
        assert frame["state"]["interruption_mode"] == "simple_repair"

        client.post(f"/api/research/sessions/{sid}/commands", json=dict(command_id="s1", action="STEP", ticks=60))
        exported = client.get(f"/api/research/sessions/{sid}/export")
        assert exported.status_code == 200
        with ZipFile(BytesIO(exported.content)) as zf:
            assert "interruptions.json" in zf.namelist()
            run_meta = json.loads(zf.read("run.json"))
            assert run_meta["interruption_mode"] == "simple_repair"
            assert json.loads(zf.read("interruptions.json"))

        switched = client.post(
            f"/api/research/sessions/{sid}/commands",
            json=dict(command_id="sw1", action="SET_POLICY", policy="gwo_integrated", interruption_mode="replanning"),
        )
        assert switched.status_code == 200
        assert switched.json()["state"]["interruption_mode"] == "replanning"

    # 2. CLI `modes` + `batch --interruption-mode both` + `analyze.py` paired H3 delta.
    runner_main(["modes"])
    listed_modes = json.loads(capsys.readouterr().out)
    assert listed_modes == [s.to_dict() for s in INTERRUPTION_MODE_SPECS]

    runner_main([
        "batch",
        "--scenario", "belt_stop",
        "--policy", "gwo_integrated",
        "--interruption-mode", "both",
        "--seed", "42",
        "--seeds", "1",
        "--budget", "4",
        "--output", str(tmp_path / "cli"),
    ])
    out_lines = capsys.readouterr().out.strip().splitlines()
    summary_path = Path(out_lines[-1].split("Summary: ", 1)[1])
    rows = list(csv.DictReader(summary_path.open()))
    assert len(rows) == 2
    assert {r["interruption_mode"] for r in rows} == {"replanning", "simple_repair"}

    sr_manifest = json.loads((summary_path.parent / "belt_stop-42-gwo_integrated-simple_repair/run.json").read_text())
    assert sr_manifest["interruption_mode"] == "simple_repair"
    assert (summary_path.parent / "belt_stop-42-gwo_integrated-simple_repair/interruptions.json").is_file()

    analyzed = analyze(summary_path)
    replan_entry = next(e for e in analyzed if e["interruption_mode"] == "replanning")
    assert "h3_replanning_minus_simple_repair_s" in replan_entry
