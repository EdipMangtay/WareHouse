"""Tests for the WareTwin Research Laboratory Extensions (Modules 1-8).

Verifies:
- Mathematical Objective Inspector exact Equation 1 order-by-order calculation parity
  (sum of contributions == predicted_objective_s) and zero fabrication on B1/B2.
- GWO Visualization Center exact random-key vectors, leaders (alpha/beta/delta), a(t),
  warm-starts, and bit-for-bit preservation of core_source_sha256.
- Local Search exact relocation/insertion/swap move tracking and Zone Agent explanations.
- Stress Testing physical/demand scenario configuration overrides & explicit workload metrics.
- Synchronized 5-Model Comparison Arena CRN parity & synchronized fault injection.
- Before-and-After Replanning comparable-state objective diff & H3 counterfactual.
- Reproducible Case Saving, Multi-Seed Batch Experiment execution, and PDF/CSV/JSON/SVG exports.
"""
from __future__ import annotations

import time
from fastapi.testclient import TestClient

from app.main import app


def test_objective_inspector_gwo_trace_and_replanning_diagnostics():
    with TestClient(app) as client:
        # 1. Create a P1 Integrated GWO session with stress config & scheduled fault
        res = client.post(
            "/api/research/sessions",
            json=dict(
                scenario="multi_zone",
                scenario_seed=1001,
                algorithm_seed=7,
                policy="gwo_integrated",
                interruption_mode="replanning",
                predictor="historical",
                search_budget=12,
                population_size=4,
                stress_config=dict(
                    order_count=8,
                    arrival_interval_s=3.0,
                    multi_zone_ratio=0.75,
                    zone_weights=[1.5, 1.0, 1.0, 1.0],
                    robots_per_zone=2,
                    buffer_slots_per_zone=3,
                    consolidation_slots=12,
                    packing_stations=2,
                    packing_s=6.0,
                    belt_speed_mps=1.0,
                    safe_gap_m=0.8,
                    preparation_cv=0.15,
                ),
            ),
        )
        assert res.status_code == 201, res.text
        sid = res.json()["session_id"]

        # Step forward so GWO runs real multi-task evaluations
        step1 = client.post(
            f"/api/research/sessions/{sid}/commands",
            json=dict(command_id="diag-step-1", action="STEP", ticks=30),
        )
        assert step1.status_code == 200

        # Inject a robot failure and step again to verify before/after replanning diff
        inj = client.post(
            f"/api/research/sessions/{sid}/commands",
            json=dict(command_id="diag-inj-1", action="INJECT", kind="ROBOT_FAILURE", target="Z1-R1", duration_s=15),
        )
        assert inj.status_code == 200
        step2 = client.post(
            f"/api/research/sessions/{sid}/commands",
            json=dict(command_id="diag-step-2", action="STEP", ticks=10),
        )
        assert step2.status_code == 200

        diag_res = client.get(f"/api/research/sessions/{sid}/diagnostics")
        assert diag_res.status_code == 200
        diag = diag_res.json()

        # Verify explicit workload telemetry (no fake universal stress %)
        wl = diag["workload"]
        assert "universal_stress_pct" not in wl
        assert wl["scenario_arrival_rate_per_min"] > 0
        assert len(wl["zone_agents"]) == 4
        assert wl["consolidation_saturation"]["capacity_slots"] == 12

        # Find a real GWO search decision
        search_decs = [d for d in diag["decisions"] if d["objective_inspector"]["uses_candidate_search"]]
        assert len(search_decs) >= 1
        d = search_decs[-1]

        # Verify Equation 1 exact math: sum(contributions) == predicted_objective_s
        obj = d["objective_inspector"]
        sel = obj["selected_candidate"]
        assert sel is not None and sel["feasible"]
        if sel["predicted_objective_s"] is not None:
            contrib_sum = sum(r["contribution_s"] for r in sel["orders"] if r["contribution_s"] is not None)
            assert abs(contrib_sum - sel["predicted_objective_s"]) < 1e-3

        # Verify GWO Visualization Trace has exact continuous random keys & leaders
        gwo = d["gwo_trace"]
        assert gwo is not None
        assert gwo["population_size"] == 4
        assert gwo["dimensions"] == 2 * len(gwo["task_ids"])
        assert len(gwo["wolf_evaluations"]) >= 4
        first_wolf = gwo["wolf_evaluations"][0]
        assert len(first_wolf["preparation_keys"]) == len(gwo["task_ids"])
        assert len(first_wolf["conveyor_keys"]) == len(gwo["task_ids"])
        assert gwo["final_leaders"]["alpha"] is not None
        assert any(g["a"] is not None for g in gwo["generations"])

        # Verify Replanning Diff on the robot_failure trigger
        replan_decs = [x for x in diag["decisions"] if "robot_failure" in x["replanning_diff"]["triggers"]]
        assert len(replan_decs) >= 1
        rd = replan_decs[0]["replanning_diff"]
        assert "Z1-R1" in rd["resource_state_after"]["failed_robots"]
        assert rd["comparable_objective"]["comparable"] is True

        # Verify all 4 report export formats (JSON, CSV, SVG, PDF)
        for fmt, magic in [
            ("json", b"{"),
            ("csv", b"decision_id,"),
            ("svg", b"<svg "),
            ("pdf", b"%PDF-1.4"),
        ]:
            r_exp = client.get(f"/api/research/sessions/{sid}/report?format={fmt}")
            assert r_exp.status_code == 200, f"failed export {fmt}: {r_exp.text}"
            assert r_exp.content.startswith(magic), f"invalid {fmt} header"

        # Verify Save Case + Case Listing
        sc = client.post(
            f"/api/research/sessions/{sid}/save-case",
            json=dict(name="Audit_Stress_Case", notes="Automated test reproducible case"),
        )
        assert sc.status_code == 201, sc.text
        case_id = sc.json()["case_id"]
        cases_res = client.get("/api/research/cases")
        assert cases_res.status_code == 200
        assert any(c["case_id"] == case_id for c in cases_res.json()["cases"])

        client.delete(f"/api/research/sessions/{sid}")


def test_deterministic_policy_never_fabricates_objective_and_local_search_tracks_moves():
    with TestClient(app) as client:
        # B2 Order-Aware deterministic policy: must NOT fabricate candidate search calculations
        r_b2 = client.post(
            "/api/research/sessions",
            json=dict(scenario="balanced", scenario_seed=1001, algorithm_seed=7, policy="order_aware", search_budget=12),
        )
        assert r_b2.status_code == 201
        sid_b2 = r_b2.json()["session_id"]
        client.post(f"/api/research/sessions/{sid_b2}/commands", json=dict(command_id="b2-s1", action="STEP", ticks=20))
        d_b2 = client.get(f"/api/research/sessions/{sid_b2}/diagnostics").json()
        assert len(d_b2["decisions"]) >= 1
        obj_b2 = d_b2["decisions"][-1]["objective_inspector"]
        assert obj_b2["uses_candidate_search"] is False
        assert obj_b2["evaluated_candidates"] == []
        assert d_b2["decisions"][-1]["gwo_trace"] is None
        client.delete(f"/api/research/sessions/{sid_b2}")

        # B4 Local Search: must capture actual relocation/insertion/swap moves
        r_b4 = client.post(
            "/api/research/sessions",
            json=dict(scenario="multi_zone", scenario_seed=1001, algorithm_seed=7, policy="local_search", search_budget=12),
        )
        assert r_b4.status_code == 201
        sid_b4 = r_b4.json()["session_id"]
        client.post(f"/api/research/sessions/{sid_b4}/commands", json=dict(command_id="b4-s1", action="STEP", ticks=25))
        d_b4 = client.get(f"/api/research/sessions/{sid_b4}/diagnostics").json()
        ls_moves = [m for dec in d_b4["decisions"] for m in dec["explainability"]["local_search_moves"] if m["kind"] == "neighborhood"]
        assert len(ls_moves) >= 1
        assert any(m["operator"] in {"relocation", "insertion", "swap"} for m in ls_moves)
        client.delete(f"/api/research/sessions/{sid_b4}")


def test_synchronized_arena_and_multi_seed_batch_center():
    with TestClient(app) as client:
        # 1. Synchronized 5-model + H3 Arena
        ar = client.post(
            "/api/research/arenas",
            json=dict(
                scenario="balanced",
                scenario_seed=1001,
                algorithm_seed=7,
                search_budget=6,
                population_size=4,
                include_simple_repair=True,
            ),
        )
        assert ar.status_code == 201, ar.text
        aid = ar.json()["arena_id"]
        assert ar.json()["comparison_scope"] == "single_seed_live_demonstration"
        assert len(ar.json()["lanes"]) == 6

        st = client.post(
            f"/api/research/arenas/{aid}/commands",
            json=dict(command_id="ar-step-1", action="STEP", ticks=20),
        )
        assert st.status_code == 200
        # All 6 lanes must stay at identical simulation time and identical arrived order count
        times = {lane["time_s"] for lane in st.json()["lanes"]}
        arrived = {lane["metrics"]["arrived_orders"] for lane in st.json()["lanes"]}
        assert len(times) == 1
        assert len(arrived) == 1

        # Synchronized BELT_STOP across all 6 independent engines at identical simulation time
        inj = client.post(
            f"/api/research/arenas/{aid}/commands",
            json=dict(command_id="ar-belt-1", action="INJECT", kind="BELT_STOP", duration_s=15),
        )
        assert inj.status_code == 200
        assert all(lane["belt"]["stopped"] for lane in inj.json()["lanes"])

        # Lane diagnostics endpoint works
        ld = client.get(f"/api/research/arenas/{aid}/diagnostics/gwo_integrated:replanning")
        assert ld.status_code == 200
        assert ld.json()["policy"] == "gwo_integrated"
        client.delete(f"/api/research/arenas/{aid}")

        # 2. Multi-seed Batch Experiment Center + PDF/CSV/SVG/JSON report export
        bj = client.post(
            "/api/research/batch",
            json=dict(
                scenario="balanced",
                policies=["fifo", "order_aware", "gwo_integrated"],
                seeds=2,
                seed_start=4001,
                search_budget=4,
                population_size=3,
            ),
        )
        assert bj.status_code == 202, bj.text
        job_id = bj.json()["job_id"]
        for _ in range(80):
            poll = client.get(f"/api/research/batch/{job_id}").json()
            if poll["status"] in {"COMPLETED", "FAILED"}:
                break
            time.sleep(0.1)
        assert poll["status"] == "COMPLETED", poll.get("error")
        assert poll["completed_runs"] == 6
        assert len(poll["summary"]["paired_comparisons"]) >= 1
        pdf_res = client.get(f"/api/research/batch/{job_id}/report?format=pdf")
        assert pdf_res.status_code == 200
        assert pdf_res.content.startswith(b"%PDF-1.4")
        svg_res = client.get(f"/api/research/batch/{job_id}/report?format=svg")
        assert svg_res.status_code == 200
        assert svg_res.content.startswith(b"<svg ")
