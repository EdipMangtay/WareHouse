from __future__ import annotations
import csv
import json
from pathlib import Path
import pytest

from apps.runner.main import main as runner_main
from experiments.analyze import analyze
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.invariants import assert_invariants
from warehouse_core.simulation.scenario import load_scenario
from warehouse_core.telemetry import METRIC_DEFINITIONS, median_value, percentile95
from warehouse_core.telemetry.artifacts import (
    replay_from_manifest,
    save_run,
    verify_run_artifacts,
    version_info,
)

ROOT = Path(__file__).resolve().parents[1]


# ---------------------------------------------------------------------------
# 1. Exact Hand-Calculated Numerical KPIs (Single & Multi-Order Deterministic)
# ---------------------------------------------------------------------------


def test_exact_hand_calculated_kpis_single_order_deterministic():
    """Verify every completion, throughput, wait, utilization, occupancy, and time-separation KPI by hand."""
    scenario = load_scenario(
        dict(
            name="hand_kpi_single",
            config={"preparation_cv": 0.0},
            orders=[dict(id="O1", arrival_s=0.0, due_s=60.0, zones=["Z4"])],
            horizon_s=200.0,
        ),
        seed=1,
    )
    engine = Simulation(scenario, policy="fifo", predictor="physical")
    m = engine.run()
    assert_invariants(engine)

    # Hand-derived timeline:
    # Prep = 0.5 (assign) + 4.0 (travel) + 3.0 (pick) + 4.0 (carry) + 1.0 (drop) = 12.5 s (25 ticks)
    # Belt = (48.0 - 36.0) / 1.0 = 12.0 s (24 ticks) -> arrives at 24.5 s
    # Pack = 8.0 + 1 * 1.0 = 9.0 s (18 ticks) -> completes at 33.5 s (67 ticks total)
    assert m["sim_time_s"] == pytest.approx(33.5)
    assert m["time_s"] == pytest.approx(33.5)
    assert m["sim_phase"] == "COMPLETED"
    assert m["completion_cohort_complete"] is True
    assert m["completed_orders"] == 1
    assert m["open_orders"] == 0
    assert m["not_yet_arrived_orders"] == 0
    assert m["unfinished_orders"] == 0

    # Completion distribution & throughput.
    assert m["mean_completion_s"] == pytest.approx(33.5)
    assert m["median_completion_s"] == pytest.approx(33.5)
    assert m["p95_completion_s"] == pytest.approx(33.5)
    assert m["completed_orders_per_sim_hour"] == pytest.approx(3600.0 / 33.5)

    # Target-miss metrics.
    assert m["late_completed_orders"] == 0
    assert m["late_completed_ratio"] == pytest.approx(0.0)
    assert m["overdue_open_orders"] == 0
    assert m["target_miss_rate"] == pytest.approx(0.0)
    assert m["target_miss_rate_worst_case"] == pytest.approx(0.0)

    # Zero waiting in uncongested single-item order.
    assert m["mean_local_buffer_wait_s"] == pytest.approx(0.0)
    assert m["mean_conveyor_entry_wait_s"] == pytest.approx(0.0)
    assert m["local_buffer_wait_count"] == 1
    assert m["conveyor_entry_wait_count"] == 1
    assert m["open_local_buffer_carriers"] == 0
    assert m["mean_consolidation_wait_s"] == pytest.approx(0.0)
    assert m["mean_item_consolidation_dwell_s"] == pytest.approx(0.0)
    assert m["mean_packing_queue_wait_s"] == pytest.approx(0.0)

    # Exact tick-interval utilization (8 robots total, 2 in Z4; 48 m belt w/ 0.6+0.8=1.4 m slot; 2 packing stations).
    slot_m = scenario.config.carrier_length_m + scenario.config.safe_gap_m
    assert slot_m == pytest.approx(1.4)
    assert m["robot_utilization"] == pytest.approx(12.5 / (8 * 33.5))
    assert m["robot_charging_utilization"] == pytest.approx(0.0)
    assert m["robot_downtime_ratio"] == pytest.approx(0.0)
    assert m["per_zone_robot_utilization"]["Z4"] == pytest.approx(12.5 / (2 * 33.5))
    assert m["per_zone_robot_utilization"]["Z1"] == pytest.approx(0.0)
    assert m["conveyor_utilization"] == pytest.approx((12.0 * slot_m) / (33.5 * 48.0))
    assert m["conveyor_busy_ratio"] == pytest.approx(12.0 / 33.5)
    assert m["conveyor_downtime_ratio"] == pytest.approx(0.0)
    assert m["packing_utilization"] == pytest.approx(9.0 / (2 * 33.5))
    assert m["packing_downtime_ratio"] == pytest.approx(0.0)

    # Exact reserved vs actual buffer occupancy across 67 ticks.
    # Local buffer (4 zones x 4 slots = 16 slots): claimed for 25 ticks (ticks 1..25), physically READY at tick 25 (1 tick).
    total_local_slots = sum(z.buffer_slots for z in scenario.config.zones)
    assert total_local_slots == 16
    assert m["mean_local_reserved"] == pytest.approx(25.0 / 67.0)
    assert m["max_local_reserved"] == 1
    assert m["mean_local_reserved_ratio"] == pytest.approx((25.0 / 67.0) / total_local_slots)
    assert m["mean_local_occupancy"] == pytest.approx(1.0 / 67.0)
    assert m["max_local_occupancy"] == 1
    assert m["mean_local_actual_ratio"] == pytest.approx((1.0 / 67.0) / total_local_slots)
    # Consolidation (16 slots): reserved for 49 ticks (ticks 1..49 until packing starts at tick 50), physically occupied at tick 49 (1 tick).
    assert scenario.config.consolidation_slots == 16
    assert m["mean_consolidation_reserved"] == pytest.approx(49.0 / 67.0)
    assert m["max_consolidation_reserved"] == 1
    assert m["mean_consolidation_reserved_ratio"] == pytest.approx((49.0 / 67.0) / 16.0)
    assert m["mean_consolidation_occupancy"] == pytest.approx(1.0 / 67.0)
    assert m["max_consolidation_occupancy"] == 1
    assert m["mean_consolidation_actual_ratio"] == pytest.approx((1.0 / 67.0) / 16.0)

    # Simulation time strictly separated from wall-clock run time.
    assert m["wall_clock_run_ms"] is not None and m["wall_clock_run_ms"] > 0.0
    assert m["time_separation"]["simulation_time_s"] == pytest.approx(33.5)
    assert m["time_separation"]["wall_clock_run_ms"] == pytest.approx(m["wall_clock_run_ms"])
    assert m["feasible_candidate_ratio"] is None  # FIFO executes zero candidate search evaluations


def test_exact_multi_order_waits_median_p95_target_miss_and_interruption_recovery():
    """Verify exact numerical KPIs when local-buffer wait, consolidation sync wait, packing queue wait, lateness, and belt stop all occur."""
    scenario = load_scenario(
        dict(
            name="hand_kpi_multi",
            config={"preparation_cv": 0.0, "packing_stations": 1},
            orders=[
                dict(id="O1", arrival_s=0.0, due_s=60.0, zones=["Z1", "Z4"]),   # multi-zone -> consolidation wait + late
                dict(id="O2", arrival_s=0.0, due_s=80.0, zones=["Z4"]),          # fast single-zone -> on time
                dict(id="O3", arrival_s=2.0, due_s=80.0, zones=["Z4"]),          # waits behind O2 at packing station
                dict(id="O4", arrival_s=4.0, due_s=100.0, zones=["Z3"]),
            ],
            incidents=[dict(kind="BELT_STOP", at_s=15.0, duration_s=10.0)],
            horizon_s=400.0,
        ),
        seed=2,
    )
    engine = Simulation(scenario, policy="fifo", predictor="physical")
    m = engine.run()
    assert_invariants(engine)
    assert m["completion_cohort_complete"] is True
    assert m["completed_orders"] == 4

    # Independently recompute EVERY wait, completion, and target-miss KPI from raw entity timestamps.
    s = engine.state
    flows = [round(o.completed_s - o.arrival_s, 9) for o in s.orders.values()]
    assert m["mean_completion_s"] == pytest.approx(sum(flows) / len(flows))
    assert m["median_completion_s"] == pytest.approx(median_value(flows))
    assert m["p95_completion_s"] == pytest.approx(percentile95(flows))
    assert m["completed_orders_per_sim_hour"] == pytest.approx(4 * 3600.0 / m["sim_time_s"])

    late = sum(1 for o in s.orders.values() if o.completed_s > o.due_s + 1e-9)
    assert late >= 1  # O1 misses due_s=60 due to Z1 48 m belt + 10 s belt stop
    assert m["late_completed_orders"] == late
    assert m["late_completed_ratio"] == pytest.approx(late / 4.0)
    assert m["target_miss_rate"] == pytest.approx(late / 4.0)
    assert m["target_miss_rate_worst_case"] == pytest.approx(late / 4.0)

    # Local buffer & conveyor entry waits (positive because belt stops at t=15 while O3/O4 become ready!).
    lb_waits = [round(s.carriers[f"C:{t.item_id}"].entered_s - t.ready_s, 9) for t in s.tasks.values()]
    assert max(lb_waits) > 0.0
    assert m["mean_local_buffer_wait_s"] == pytest.approx(sum(lb_waits) / len(lb_waits))
    assert m["mean_conveyor_entry_wait_s"] == pytest.approx(sum(lb_waits) / len(lb_waits))
    assert m["max_local_buffer_wait_s"] == pytest.approx(max(lb_waits))
    assert m["max_conveyor_entry_wait_s"] == pytest.approx(max(lb_waits))

    # Consolidation sync wait (positive for multi-zone O1 because Z4 arrives far earlier than Z1).
    cons_waits = [
        round(o.ready_for_packing_s - min(s.carriers[f"C:{iid}"].arrived_s for iid in o.item_ids), 9)
        for o in s.orders.values()
    ]
    assert max(cons_waits) > 0.0
    assert m["mean_consolidation_wait_s"] == pytest.approx(sum(cons_waits) / len(cons_waits))
    assert m["max_consolidation_wait_s"] == pytest.approx(max(cons_waits))

    # Item consolidation dwell == (packing_started_s - carrier.arrived_s).
    item_dwells = [
        round(s.orders[c.order_id].packing_started_s - c.arrived_s, 9) for c in s.carriers.values()
    ]
    assert m["mean_item_consolidation_dwell_s"] == pytest.approx(sum(item_dwells) / len(item_dwells))

    # Packing queue wait (positive because packing_stations == 1 and O3 arrives while O2 is packing).
    pack_waits = [round(o.packing_started_s - o.ready_for_packing_s, 9) for o in s.orders.values()]
    assert max(pack_waits) > 0.0
    assert m["mean_packing_queue_wait_s"] == pytest.approx(sum(pack_waits) / len(pack_waits))
    assert m["max_packing_queue_wait_s"] == pytest.approx(max(pack_waits))

    # Post-interruption recovery & belt downtime ratio.
    assert m["interruption_count"] == 1
    assert m["conveyor_downtime_ratio"] == pytest.approx(10.0 / m["sim_time_s"])
    assert m["mean_recovery_duration_s"] is not None and m["mean_recovery_duration_s"] >= 10.0
    assert m["mean_post_restore_recovery_s"] is not None and m["mean_post_restore_recovery_s"] >= 0.0
    assert m["mean_backlog_clearance_s"] is not None and m["mean_backlog_clearance_s"] >= 0.0
    assert m["post_interruption_mean_completion_s"] is not None


# ---------------------------------------------------------------------------
# 2. Arrivals Period + Drain Period + Technical Limit & Unfinished Preservation
# ---------------------------------------------------------------------------


def test_arrivals_period_drain_period_technical_limit_and_unfinished_order_preservation(tmp_path):
    # A. Explicit arrivals period followed by complete drain before technical limit.
    scen_drain = load_scenario(
        dict(
            name="arrivals_drain_ok",
            config={"preparation_cv": 0.0},
            arrivals_period_s=20.0,
            drain_limit_s=120.0,
            orders=[
                dict(id="O1", arrival_s=0.0, due_s=100.0, zones=["Z4"]),
                dict(id="O2", arrival_s=10.0, due_s=100.0, zones=["Z4"]),
                dict(id="O3", arrival_s=20.0, due_s=100.0, zones=["Z4"]),
                dict(id="O4", arrival_s=35.0, due_s=150.0, zones=["Z4"]),  # outside arrivals window
            ],
        ),
        seed=5,
    )
    assert scen_drain.horizon_s == pytest.approx(140.0)
    assert scen_drain.effective_arrivals_period_s == pytest.approx(20.0)
    assert scen_drain.effective_drain_limit_s == pytest.approx(120.0)
    assert scen_drain.outside_arrivals_window_count == 1

    eng_ok = Simulation(scen_drain, policy="fifo", predictor="physical")
    m_ok = eng_ok.run()
    assert_invariants(eng_ok)
    assert m_ok["arrived_orders"] == 3
    assert m_ok["completed_orders"] == 3
    assert m_ok["outside_arrivals_window_orders"] == 1
    assert m_ok["not_yet_arrived_orders"] == 0
    assert m_ok["sim_phase"] == "COMPLETED"
    assert m_ok["drain_start_s"] == pytest.approx(20.0)
    assert m_ok["drain_end_s"] == pytest.approx(m_ok["sim_time_s"])
    assert m_ok["drain_duration_s"] == pytest.approx(m_ok["sim_time_s"] - 20.0)
    assert m_ok["drain_duration_s"] > 0.0
    assert m_ok["drain_limit_reached"] is False
    assert m_ok["completion_cohort_complete"] is True

    # B. Tight technical limit cuts off drain -> unfinished orders & stuck local-buffer carriers preserved transparently.
    scen_limit = load_scenario(
        dict(
            name="arrivals_drain_limit",
            config={"preparation_cv": 0.0},
            arrivals_period_s=15.0,
            drain_limit_s=25.0,  # technical_limit_s = 40.0 s
            orders=[
                dict(id="O1", arrival_s=0.0, due_s=50.0, zones=["Z4"]),   # finishes at 33.5 s (on time)
                dict(id="O2", arrival_s=5.0, due_s=30.0, zones=["Z1"]),   # still open at 40.0 s -> overdue open!
                dict(id="O3", arrival_s=10.0, due_s=120.0, zones=["Z1"]), # still open at 40.0 s -> non-overdue open!
            ],
            incidents=[dict(kind="BELT_STOP", at_s=20.0, duration_s=30.0)],  # traps O3 carrier in LOCAL_BUFFER!
        ),
        seed=6,
    )
    eng_lim = Simulation(scen_limit, policy="fifo", predictor="physical")
    m_lim = eng_lim.run()
    assert_invariants(eng_lim)

    assert m_lim["sim_time_s"] == pytest.approx(40.0)
    assert m_lim["sim_phase"] == "TECHNICAL_LIMIT_REACHED"
    assert m_lim["drain_limit_reached"] is True
    assert m_lim["completion_cohort_complete"] is False
    assert m_lim["arrived_orders"] == 3
    assert m_lim["open_orders"] >= 2
    assert "O2" in m_lim["open_order_ids"] and "O3" in m_lim["open_order_ids"]
    assert m_lim["open_order_ages_s"]["O2"] == pytest.approx(35.0)
    assert m_lim["open_order_ages_s"]["O3"] == pytest.approx(30.0)
    assert m_lim["mean_open_age_s"] == pytest.approx(
        sum(m_lim["open_order_ages_s"].values()) / len(m_lim["open_order_ages_s"])
    )
    assert m_lim["max_open_age_s"] == pytest.approx(max(m_lim["open_order_ages_s"].values()))

    # Transparent target-miss rate accounts for overdue open order O2 without hiding it.
    assert m_lim["overdue_open_orders"] == 1
    assert m_lim["target_miss_rate"] == pytest.approx(
        (m_lim["late_completed_orders"] + m_lim["overdue_open_orders"]) / 3.0
    )
    assert m_lim["target_miss_rate"] > 0.0
    assert m_lim["target_miss_rate_worst_case"] == pytest.approx(
        (m_lim["late_completed_orders"] + m_lim["open_orders"]) / 3.0
    )
    assert m_lim["target_miss_rate_worst_case"] >= m_lim["target_miss_rate"]

    # Local buffer wait includes carrier stuck in LOCAL_BUFFER during belt stop at t=40.0.
    assert m_lim["open_local_buffer_carriers"] >= 1
    assert m_lim["local_buffer_wait_count"] > m_lim["conveyor_entry_wait_count"]

    # Overdue open order O2 is flagged in starvation indicators.
    assert "O2" in m_lim["starved_order_ids"]
    assert m_lim["starved_order_count"] >= 1

    # Contradictory arrivals_period_s + drain_limit_s vs horizon_s is rejected.
    with pytest.raises(ValueError, match="horizon_s must equal"):
        load_scenario(dict(orders=[dict(id="O1", zones=["Z1"])], arrivals_period_s=20.0, drain_limit_s=50.0, horizon_s=100.0))

    # Analyzer preserves incomplete runs instead of silently excluding them.
    scen_file = tmp_path / "limit_scen.json"
    scen_file.write_text(
        json.dumps(
            dict(
                name="limit_scen",
                config={"preparation_cv": 0.0},
                arrivals_period_s=15.0,
                drain_limit_s=25.0,
                orders=[
                    dict(id="O1", arrival_s=0.0, due_s=50.0, zones=["Z4"]),
                    dict(id="O2", arrival_s=5.0, due_s=30.0, zones=["Z1"]),
                ],
            )
        )
    )
    rc = runner_main([
        "batch",
        "--scenario", str(scen_file),
        "--policy", "fifo",
        "--seed", "1",
        "--seeds", "1",
        "--batch-dir", str(tmp_path / "batch_lim"),
    ])
    assert rc == 0
    analyzed = analyze(tmp_path / "batch_lim/summary.csv")
    assert len(analyzed) == 1
    assert analyzed[0]["unfinished_runs"] == 1
    assert analyzed[0]["open_orders"] >= 1
    assert analyzed[0]["incomplete_pairs"] == 1
    assert analyzed[0]["mean_paired_delta_s"] is None


# ---------------------------------------------------------------------------
# 3. Search Decision Metrics, Plan Changes, Feasible Ratio & Starvation Math
# ---------------------------------------------------------------------------


def test_plan_changes_feasible_candidate_ratio_decision_compute_time_and_starvation():
    scenario = load_scenario(ROOT / "experiments/scenarios/limited_buffer.json", seed=42)
    engine = Simulation(scenario, policy="gwo_integrated", algorithm_seed=7, search_budget=8, predictor="historical")
    m = engine.run()
    assert_invariants(engine)

    decisions = engine.telemetry.decisions
    assert len(decisions) > 0
    evals = sum(d["evaluations"] for d in decisions)
    feas = sum(d.get("search_stats", {}).get("feasible_candidates", 0) for d in decisions)
    assert m["evaluations"] == evals
    assert m["feasible_candidates"] == feas
    assert m["feasible_candidate_ratio"] == pytest.approx(feas / evals)
    assert 0.0 <= m["feasible_candidate_ratio"] <= 1.0

    # Plan changes & stability exact parity with decision records.
    expected_changes = sum(1 for d in decisions if d.get("changed_priorities", {}).get("any_changed"))
    assert m["plan_changes"] == expected_changes
    expected_stability = 1.0 - (expected_changes / max(1, len(decisions) - 1)) if len(decisions) > 1 else 1.0
    assert m["plan_stability_ratio"] == pytest.approx(expected_stability)

    # Wall-clock decision timing exact parity (all decisions vs search-only decisions).
    all_ms = [d["compute_ms"] for d in decisions]
    search_ms = [d["compute_ms"] for d in decisions if d["evaluations"] > 0]
    assert m["mean_decision_ms"] == pytest.approx(sum(all_ms) / len(all_ms))
    assert m["p95_decision_ms"] == pytest.approx(percentile95(all_ms))
    assert m["total_decision_compute_ms"] == pytest.approx(sum(all_ms), abs=1e-4)
    assert m["mean_search_decision_ms"] == pytest.approx(sum(search_ms) / len(search_ms))
    assert m["p95_search_decision_ms"] == pytest.approx(percentile95(search_ms))
    assert m["wall_clock_run_ms"] >= m["total_decision_compute_ms"] - 1e-3

    # Starvation wait ratio exact formula.
    assert m["starvation_wait_ratio"] == pytest.approx(m["max_order_wait_s"] / m["median_completion_s"])
    assert m["mean_admission_wait_s"] is not None and m["max_admission_wait_s"] >= m["mean_admission_wait_s"]
    assert m["mean_task_queue_wait_s"] is not None and m["max_task_queue_wait_s"] >= m["mean_task_queue_wait_s"]

    # Explicit continuous-deferral starvation check: inject >=3 deferrals on an overdue order.
    overdue_oid = next((o.id for o in engine.state.orders.values() if o.completed_s > o.due_s), None)
    if overdue_oid is None:
        # Force due_s tight on O0001 on a copy to test deferral trigger formula directly.
        first_order = next(iter(engine.state.orders.values()))
        first_order.due_s = first_order.arrival_s + 1.0
        overdue_oid = first_order.id
    engine.telemetry.order_deferrals[overdue_oid] = 3
    m_starved = engine.current_metrics()
    assert overdue_oid in m_starved["starved_order_ids"]
    assert m_starved["starved_order_count"] >= 1
    assert m_starved["max_deferral_count"] >= 3


# ---------------------------------------------------------------------------
# 4. Full Provenance, Atomic Manifests & Exact Replay From Saved Manifest
# ---------------------------------------------------------------------------


def test_provenance_atomic_manifests_and_exact_replay_from_manifest(tmp_path, capsys):
    batch_dir = tmp_path / "provenance_batch"
    rc = runner_main([
        "run",
        "--scenario", "belt_stop",
        "--policy", "gwo_integrated",
        "--seed", "42",
        "--algorithm-seed", "11",
        "--budget", "6",
        "--predictor", "historical",
        "--batch-dir", str(batch_dir),
    ])
    assert rc == 0
    capsys.readouterr()

    run_dir = batch_dir / "belt_stop-42-gwo_integrated"
    ok, errs = verify_run_artifacts(run_dir)
    assert ok is True and errs == []

    manifest = json.loads((run_dir / "run.json").read_text())
    assert manifest["manifest_version"] == "2.0"
    assert manifest["status"] == "COMPLETED"
    assert manifest["run_id"] and manifest["run_key"]
    assert manifest["scenario_seed"] == 42
    assert manifest["algorithm_seed"] == 11
    assert manifest["search_budget"] == 6
    assert manifest["predictor"] == "historical"
    assert set(manifest["stream_seeds"]) == {"orders", "disruptions", "preparation"}

    # Full hardware, OS, Python version, dependencies, commit SHA & source hash recorded.
    ver = manifest["version"]
    assert ver["commit"] and ver["core_source_sha256"]
    assert ver["python"] and ver["python_version"]
    assert ver["os"]["system"] and ver["os"]["platform"]
    assert ver["hardware"]["machine"] and ver["hardware"]["cpu_count_logical"] >= 1
    assert isinstance(ver["dependencies"], dict) and len(ver["dependencies"]) > 0
    assert "events.jsonl" in manifest["artifact_checksums"]
    assert "decisions.jsonl" in manifest["artifact_checksums"]
    assert "metrics.json" in manifest["artifact_checksums"]
    assert "orders.json" in manifest["artifact_checksums"]

    # CLI replay reproduces exact events, orders, deterministic decisions, and deterministic metrics.
    rc_replay = runner_main(["replay", "--manifest", str(run_dir / "run.json")])
    assert rc_replay == 0
    report = json.loads(capsys.readouterr().out)
    assert report["reproducible"] is True
    assert report["artifacts_valid"] is True
    assert report["events_match"] is True
    assert report["orders_match"] is True
    assert report["decisions_match"] is True
    assert report["metrics_match"] is True
    assert report["differences"] == []

    # Tampering with raw trace is immediately detected by checksum verification & replay.
    with (run_dir / "events.jsonl").open("a") as handle:
        handle.write('{"seq": 999999, "time_s": 999.0, "kind": "TAMPERED"}\n')
    ok_bad, errs_bad = verify_run_artifacts(run_dir)
    assert ok_bad is False
    assert any("checksum mismatch" in e for e in errs_bad)
    rc_bad = runner_main(["replay", "--manifest", str(run_dir / "run.json")])
    assert rc_bad == 1
    bad_report = json.loads(capsys.readouterr().out)
    assert bad_report["reproducible"] is False
    assert bad_report["artifacts_valid"] is False
    assert bad_report["events_match"] is False


# ---------------------------------------------------------------------------
# 5. Resumable Batches, Duplicate Detection, Failure Tracking & Quarantine
# ---------------------------------------------------------------------------


def test_resumable_batch_duplicate_detection_failure_tracking_and_quarantine(tmp_path, monkeypatch, capsys):
    # A. Duplicate scenario specification in a single batch is detected & skipped without duplicating rows.
    dup_dir = tmp_path / "dup_batch"
    rc_dup = runner_main([
        "batch",
        "--scenario", "balanced,balanced",
        "--policy", "fifo",
        "--seed", "42",
        "--seeds", "1",
        "--batch-dir", str(dup_dir),
    ])
    assert rc_dup == 0
    capsys.readouterr()
    dup_manifest = json.loads((dup_dir / "batch_manifest.json").read_text())
    assert dup_manifest["counts"]["planned_unique"] == 1
    assert dup_manifest["counts"]["completed"] == 1
    assert dup_manifest["counts"]["skipped_duplicates"] == 1
    assert dup_manifest["skipped_duplicates"][0]["reason"] == "duplicate_in_plan"
    with (dup_dir / "summary.csv").open() as handle:
        dup_rows = list(csv.DictReader(handle))
    assert len(dup_rows) == 1
    assert dup_rows[0]["run_id"] and dup_rows[0]["run_key"]

    # B. Simulated failure on one policy + torn artifact corruption -> clean resume retries only failed/corrupt runs!
    batch_dir = tmp_path / "resumable_batch"
    real_run = Simulation.run

    def flaky_run(self, until_s=None):
        if self.policy == "local_search":
            raise RuntimeError("simulated worker fault")
        return real_run(self, until_s=until_s)

    monkeypatch.setattr(Simulation, "run", flaky_run)
    rc_fail = runner_main([
        "batch",
        "--scenario", "balanced",
        "--policy", "all",
        "--seed", "42",
        "--seeds", "1",
        "--budget", "4",
        "--batch-dir", str(batch_dir),
    ])
    assert rc_fail == 1  # non-zero exit signals failure while preserving the 4 succeeded policies!
    capsys.readouterr()

    bm1 = json.loads((batch_dir / "batch_manifest.json").read_text())
    assert bm1["status"] == "COMPLETED_WITH_FAILURES"
    assert bm1["counts"]["completed"] == 4
    assert bm1["counts"]["failed"] == 1
    failed_entries = [r for r in bm1["runs"].values() if r["status"] == "FAILED"]
    assert len(failed_entries) == 1
    assert failed_entries[0]["policy"] == "local_search"
    assert failed_entries[0]["error_type"] == "RuntimeError"
    assert "simulated worker fault" in failed_entries[0]["error_message"]
    assert (batch_dir / "failures.jsonl").is_file()

    # Corrupt one previously completed run (fifo) to test automatic quarantine + clean re-run on resume.
    (batch_dir / "balanced-42-fifo/metrics.json").unlink()

    # Restore normal Simulation.run and track which policies execute during --resume!
    executed_on_resume: list[str] = []

    def tracked_run(self, until_s=None):
        executed_on_resume.append(self.policy)
        return real_run(self, until_s=until_s)

    monkeypatch.setattr(Simulation, "run", tracked_run)
    rc_resume = runner_main([
        "batch",
        "--scenario", "balanced",
        "--policy", "all",
        "--seed", "42",
        "--seeds", "1",
        "--budget", "4",
        "--resume", str(batch_dir),
    ])
    assert rc_resume == 0
    capsys.readouterr()

    # Only the 1 corrupted run (fifo) and 1 previously failed run (local_search) executed; the 3 intact runs were skipped!
    assert set(executed_on_resume) == {"fifo", "local_search"}
    bm2 = json.loads((batch_dir / "batch_manifest.json").read_text())
    assert bm2["status"] == "COMPLETED"
    assert bm2["counts"]["completed"] == 5
    assert bm2["counts"]["failed"] == 0
    assert bm2["counts"]["quarantined_corrupt"] == 1
    assert bm2["counts"]["skipped_duplicates"] == 3  # 3 intact runs skipped on resume
    assert (batch_dir / "incomplete").is_dir()

    # Summary CSV contains all 5 unique completed runs with zero duplicates, and every run verifies & replays cleanly!
    with (batch_dir / "summary.csv").open() as handle:
        rows = list(csv.DictReader(handle))
    assert len(rows) == 5
    assert len({r["run_id"] for r in rows}) == 5
    assert len({r["run_key"] for r in rows}) == 5
    for r in rows:
        ok, errs = verify_run_artifacts(batch_dir / r["run_dir"])
        assert ok is True, f"{r['run_dir']} failed verification: {errs}"

    # C. CLI metrics catalog prints structured definitions covering all 18 KPI families.
    rc_metrics = runner_main(["metrics"])
    assert rc_metrics == 0
    catalog = json.loads(capsys.readouterr().out)
    assert catalog == METRIC_DEFINITIONS
    for key, spec in catalog.items():
        assert {"start", "end", "unit", "denominator", "time_domain", "meaning"} <= set(spec), key
