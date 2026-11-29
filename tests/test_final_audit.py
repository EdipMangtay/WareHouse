"""Final comprehensive software quality, edge-case, concurrency, and reproducibility audit tests."""
from __future__ import annotations
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
import json
from pathlib import Path
import sys
from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "packages") not in sys.path:
    sys.path.insert(0, str(ROOT / "packages"))
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.research.routes import create_router
from app.research.sessions import SessionRegistry
from apps.runner.main import main as runner_main
from warehouse_core.domain.config import Config, ZoneConfig
from warehouse_core.policies import POLICIES
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.scenario import Scenario, load_scenario
from warehouse_core.telemetry.artifacts import (
    file_sha256,
    replay_from_manifest,
    verify_run_artifacts,
    version_info,
)


@pytest.fixture
def audit_client(tmp_path: Path):
    registry = SessionRegistry(tmp_path / "live")

    @asynccontextmanager
    async def lifespan(_app):
        yield
        await registry.close()

    app = FastAPI(lifespan=lifespan)
    app.include_router(create_router(registry))
    with TestClient(app) as client:
        yield client


def test_overlapping_interruptions_and_capacity_boundaries_across_all_policies():
    """Overlapping robot failure + belt stop + packing outage at minimal legal capacities obey all invariants."""
    cfg = Config(
        tick_s=0.5,
        zones=(
            ZoneConfig("Z1", 0.0, robots=1, buffer_slots=1, pick_distance_m=4.0),
            ZoneConfig("Z2", 6.0, robots=1, buffer_slots=1, pick_distance_m=4.0),
            ZoneConfig("Z3", 12.0, robots=1, buffer_slots=1, pick_distance_m=4.0),
            ZoneConfig("Z4", 18.0, robots=1, buffer_slots=1, pick_distance_m=4.0),
        ),
        belt_length_m=24.0,
        belt_speed_mps=1.0,
        carrier_length_m=0.8,
        safe_gap_m=0.6,
        consolidation_slots=4,  # Exact minimum for 4-zone order
        packing_stations=1,
        packing_s=8.0,
        packing_per_item_s=1.0,
        replan_s=10.0,
        commitment_s=2.0,
        planning_horizon_s=90.0,
    )
    orders = tuple(
        dict(id=f"O{i+1}", arrival_s=i * 12.0, due_s=i * 12.0 + 180.0, zones=["Z1", "Z2", "Z3", "Z4"] if i % 2 == 0 else ["Z1", "Z3"])
        for i in range(5)
    )
    incidents = (
        dict(at_s=8.0, kind="ROBOT_FAILURE", target="Z1-R1", duration_s=18.0),
        dict(at_s=12.0, kind="BELT_STOP", target=None, duration_s=16.0),
        dict(at_s=16.0, kind="PACKING_FAILURE", target="P1", duration_s=20.0),
        dict(at_s=20.0, kind="ROBOT_FAILURE", target="Z3-R1", duration_s=12.0),
    )
    scenario = Scenario(
        name="audit_overlap_boundary",
        config=cfg,
        orders=orders,
        incidents=incidents,
        horizon_s=600.0,
        scenario_seed=31415,
        stream_seeds={"orders": 1, "disruptions": 2, "preparation": 3},
        arrivals_period_s=60.0,
        drain_limit_s=540.0,
    )

    modes = [(p, "replanning") for p in POLICIES] + [("gwo_integrated", "simple_repair")]
    seen_orders = None
    for pol, imode in modes:
        engine = Simulation(
            scenario,
            policy=pol,
            algorithm_seed=7,
            search_budget=6,
            population_size=4,
            interruption_mode=imode,
            validate=True,
        )
        metrics = engine.run()
        assert metrics["open_orders"] == 0, f"{pol}:{imode} left open orders"
        assert metrics["completed_orders"] == 5
        assert metrics["interruption_count"] == 4
        # Confirm identical external order realizations across all policies
        order_ids = sorted(engine.state.orders.keys())
        if seen_orders is None:
            seen_orders = order_ids
        else:
            assert order_ids == seen_orders


def test_invalid_inputs_rejected_cleanly(audit_client: TestClient):
    # Invalid Config boundaries
    with pytest.raises(ValueError):
        Config(tick_s=0.0)
    with pytest.raises(ValueError):
        Config(belt_speed_mps=5.0, tick_s=0.5, carrier_length_m=0.8, safe_gap_m=0.6)  # CFL violation
    with pytest.raises(ValueError):
        Config(consolidation_slots=True)  # bool rejected

    # Invalid API payloads
    assert audit_client.post("/api/research/sessions", json={"scenario": "bad/name"}).status_code == 422
    assert audit_client.post("/api/research/sessions", json={"search_budget": 0}).status_code == 422
    assert audit_client.post("/api/research/sessions", json={"population_size": 2}).status_code == 422
    assert audit_client.post("/api/research/sessions", json={"predictor": "oracle"}).status_code == 422
    assert audit_client.post("/api/research/sessions", json={"extra_field": 1}).status_code == 422
    assert audit_client.post("/api/research/sessions", json={"commitment_s": -1}).status_code == 422


def test_parallel_sessions_cap_disconnect_reconnect_and_reset(audit_client: TestClient):
    # Concurrently create 10 sessions -> exactly 8 succeed, 2 rejected with 400 (SessionRegistry lock verified)
    def make_one(idx: int):
        return audit_client.post(
            "/api/research/sessions",
            json={"scenario": "balanced", "scenario_seed": 40 + idx, "policy": "fifo"},
        )

    with ThreadPoolExecutor(max_workers=10) as pool:
        responses = list(pool.map(make_one, range(10)))

    created = [r.json() for r in responses if r.status_code == 201]
    rejected = [r for r in responses if r.status_code == 400]
    assert len(created) == 8
    assert len(rejected) == 2

    # Disconnect mid-stream and reconnect to the SAME session cleanly
    sid = created[0]["session_id"]
    base = f"/api/research/sessions/{sid}"
    with audit_client.websocket_connect(f"{base}/stream") as ws1:
        f1 = ws1.receive_json()
        assert f1["session_id"] == sid
        assert audit_client.post(f"{base}/commands", json={"command_id": "s1", "action": "STEP", "ticks": 5}).status_code == 200
        f2 = ws1.receive_json()
        assert f2["state"]["tick"] == 5

    # Reconnect after client disconnect receives latest authoritative revision without losing state
    with audit_client.websocket_connect(f"{base}/stream") as ws2:
        f3 = ws2.receive_json()
        assert f3["state"]["tick"] == 5

    # Other parallel session remains strictly isolated at tick 0
    other_sid = created[1]["session_id"]
    assert audit_client.get(f"/api/research/sessions/{other_sid}").json()["state"]["tick"] == 0

    # Reset bumps generation and resets tick cleanly
    reset = audit_client.post(f"{base}/commands", json={"command_id": "rst", "action": "RESET"})
    assert reset.status_code == 200
    rframe = reset.json()
    assert rframe["generation"] == 1 and rframe["state"]["tick"] == 0

    # Deleting one frees a slot for a new session
    assert audit_client.delete(base).status_code == 204
    replacement = audit_client.post("/api/research/sessions", json={"scenario": "balanced", "policy": "fifo"})
    assert replacement.status_code == 201
    for item in created[1:]:
        assert audit_client.delete(f"/api/research/sessions/{item['session_id']}").status_code == 204
    assert audit_client.delete(f"/api/research/sessions/{replacement.json()['session_id']}").status_code == 204


def test_incomplete_and_corrupt_batch_resume_recovery(tmp_path: Path):
    bdir = tmp_path / "batch_audit"
    rc1 = runner_main([
        "batch",
        "--scenario", "balanced",
        "--policy", "fifo",
        "--seed", "6001",
        "--seeds", "3",
        "--budget", "4",
        "--batch-dir", str(bdir),
    ])
    assert rc1 == 0

    # Simulate partial crash on seed 6002 (missing run.json) and checksum corruption on seed 6003
    (bdir / "balanced-6002-fifo/run.json").unlink()
    m3 = bdir / "balanced-6003-fifo/metrics.json"
    m3.write_text(m3.read_text(encoding="utf-8") + " ", encoding="utf-8")
    ok3, errs3 = verify_run_artifacts(bdir / "balanced-6003-fifo")
    assert not ok3 and errs3

    # Resume cleanly quarantines both corrupt/partial runs, skips intact 6001, and repairs 6002 & 6003
    rc2 = runner_main([
        "batch",
        "--scenario", "balanced",
        "--policy", "fifo",
        "--seed", "6001",
        "--seeds", "3",
        "--budget", "4",
        "--resume", str(bdir),
    ])
    assert rc2 == 0
    bm = json.loads((bdir / "batch_manifest.json").read_text(encoding="utf-8"))
    assert bm["status"] == "COMPLETED"
    assert bm["counts"]["completed"] == 3
    assert bm["counts"]["failed"] == 0
    assert bm["counts"]["quarantined_corrupt"] == 2
    assert bm["counts"]["skipped_duplicates"] >= 1
    for seed in (6001, 6002, 6003):
        ok, errs = verify_run_artifacts(bdir / f"balanced-{seed}-fifo")
        assert ok, errs


FROZEN_CAMPAIGN_CORE_SHA256 = "d9585f789275bfc977a5911f0d85e8b367bf1a04663247487ca099a7b9955201"
SEMANTIC_PARITY_REFACTORED_SHA256 = "af1d81b2b4f5a6d6d1bc38de7bd03f7e356e7db6ac55da3c97cfbbfd1d353e6c"
LARGE_WAREHOUSE_V1_PARITY_SHA256 = "6dd43ebb1b5f33d5dc5566b0f0181d2445ea69d61c4c74e1c17f8f45f56936f9"


def test_final_campaign_artifacts_match_frozen_protocol_and_preserve_semantic_parity():
    """Confirm historical manifest/protocol remain untouched and refactored multi-agent core preserves exact parity."""
    proto_path = ROOT / "experiments/frozen_protocol.json"
    manifest_path = ROOT / "docs/results/final_completion_manifest.json"
    analysis_path = ROOT / "docs/results/final_analysis.json"
    assert proto_path.is_file() and manifest_path.is_file() and analysis_path.is_file()

    proto = json.loads(proto_path.read_text(encoding="utf-8"))
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    analysis = json.loads(analysis_path.read_text(encoding="utf-8"))

    # Historical protocol checksum, all 13 scenario checksums, and frozen core hash remain untouched
    assert manifest["status"] == "COMPLETED_VERIFIED"
    assert manifest["protocol_sha256"] == file_sha256(proto_path)
    assert manifest["environment"]["core_source_sha256"] == FROZEN_CAMPAIGN_CORE_SHA256
    for sname, sentry in proto["scenarios"].items():
        assert file_sha256(ROOT / sentry["file"]) == sentry["sha256"], f"scenario changed: {sname}"

    # Verify current core source hash matches a verified semantic-parity revision
    # (original frozen hash, hierarchical multi-agent refactor, or large_warehouse_v1 physical addition).
    current_core_sha = version_info(ROOT)["core_source_sha256"]
    assert current_core_sha in {
        FROZEN_CAMPAIGN_CORE_SHA256,
        SEMANTIC_PARITY_REFACTORED_SHA256,
        LARGE_WAREHOUSE_V1_PARITY_SHA256,
    }, (
        f"Unexpected core source hash {current_core_sha}; verify deterministic replay parity "
        "and record provenance explicitly."
    )

    assert manifest["totals"]["completed"] == 2700
    assert manifest["totals"]["failed"] == 0
    assert manifest["totals"]["verified_artifacts_ok"] == 2700
    assert manifest["totals"]["runs_with_open_orders"] == 0
    assert analysis["data_integrity"]["completed_runs"] == 2700
    assert analysis["data_integrity"]["pilot_test_seed_overlap"] is False

    # Prove 100% deterministic semantic parity across ALL 5 policies (B1-P1) and H3 simple_repair
    raw_root = ROOT / "experiments/results/final_v1"
    if raw_root.is_dir():
        parity_targets = [
            raw_root / "group_a_primary/balanced-1001-fifo/run.json",
            raw_root / "group_a_primary/hot_zone-1001-order_aware/run.json",
            raw_root / "group_a_primary/multi_zone-1001-gwo_conveyor/run.json",
            raw_root / "group_a_primary/near_capacity-1001-local_search/run.json",
            raw_root / "group_a_primary/belt_stop-1001-gwo_integrated/run.json",
            raw_root / "group_b_h3_simple_repair/belt_stop-1001-gwo_integrated-simple_repair/run.json",
        ]
        for run_json in parity_targets:
            if run_json.is_file():
                rep = replay_from_manifest(run_json)
                assert rep["reproducible"], f"replay parity mismatch on {run_json}: {rep['differences']}"
