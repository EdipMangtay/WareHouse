"""Unit tests for publication-quality statistical analysis and SVG figure generation."""
from __future__ import annotations
import csv
import json
import math
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from experiments.analyze import (
    analyze_campaign,
    holm_bonferroni,
    paired_comparison,
    summarize_group_rows,
    wilcoxon_signed_rank,
)
from experiments.generate_figures import generate_all_figures


def test_wilcoxon_signed_rank_exact_and_normal_approx():
    # Exact small untied sample: all 6 positive -> W- = 0, p = 2 / 2^6 = 0.03125
    res = wilcoxon_signed_rank([1.0, 2.0, 3.0, 4.0, 5.0, 6.0])
    assert res["method"] == "exact"
    assert res["n_nonzero"] == 6
    assert math.isclose(res["p_value"], 2.0 / 64.0, rel_tol=1e-9)
    assert math.isclose(res["rank_biserial_r"], 1.0, rel_tol=1e-9)

    # All-zero differences -> p = 1.0, rank-biserial = 0.0
    zero = wilcoxon_signed_rank([0.0, 0.0, 0.0])
    assert zero["p_value"] == 1.0
    assert zero["rank_biserial_r"] == 0.0

    # Large n=30 strongly negative sample -> normal approx with tie & continuity correction, p < 0.001
    large = [-float(i % 7 + 1) for i in range(30)]
    res_large = wilcoxon_signed_rank(large)
    assert res_large["method"] == "normal_approx_tie_cc"
    assert res_large["p_value"] < 1e-4
    assert math.isclose(res_large["rank_biserial_r"], -1.0, rel_tol=1e-9)


def test_holm_bonferroni_step_down_monotonicity():
    raw = [0.005, 0.02, None, 0.04, 0.25]
    adj = holm_bonferroni(raw)
    assert adj[2] is None
    # m = 4 valid tests: sorted raw = [0.005 (*4=0.02), 0.02 (*3=0.06), 0.04 (*2=0.08), 0.25 (*1=0.25)]
    assert math.isclose(adj[0], 0.02, rel_tol=1e-9)
    assert math.isclose(adj[1], 0.06, rel_tol=1e-9)
    assert math.isclose(adj[3], 0.08, rel_tol=1e-9)
    assert math.isclose(adj[4], 0.25, rel_tol=1e-9)


def test_paired_comparison_censoring_and_deterministic_vs_search_separation():
    t_map = {
        1: dict(open_orders=0, not_yet_arrived_orders=0, arrived_orders=10, completed_orders=10, mean_completion_s=80.0),
        2: dict(open_orders=0, not_yet_arrived_orders=0, arrived_orders=10, completed_orders=10, mean_completion_s=82.0),
        3: dict(open_orders=2, not_yet_arrived_orders=0, arrived_orders=10, completed_orders=8, mean_completion_s=75.0),
    }
    c_map = {
        1: dict(open_orders=0, not_yet_arrived_orders=0, arrived_orders=10, completed_orders=10, mean_completion_s=100.0),
        2: dict(open_orders=0, not_yet_arrived_orders=0, arrived_orders=10, completed_orders=10, mean_completion_s=102.0),
        3: dict(open_orders=0, not_yet_arrived_orders=0, arrived_orders=10, completed_orders=10, mean_completion_s=100.0),
    }
    comp = paired_comparison(t_map, c_map, "mean_completion_s")
    assert comp["n_paired_seeds"] == 3
    assert comp["n_complete_pairs"] == 2
    assert comp["n_incomplete_pairs"] == 1
    assert comp["completion_rates_differ"] is True
    assert comp["warning"] is not None
    assert math.isclose(comp["mean_delta"], -20.0, rel_tol=1e-9)
    assert math.isclose(comp["pct_delta_of_control_mean"], -20.0 / 101.0 * 100.0, rel_tol=1e-9)

    det_summary = summarize_group_rows([
        dict(
            scenario="balanced",
            policy="order_aware",
            policy_code="B2",
            interruption_mode="replanning",
            open_orders=0,
            not_yet_arrived_orders=0,
            arrived_orders=10,
            completed_orders=10,
            mean_completion_s=90.0,
            evaluations=0,
            mean_decision_ms=0.5,
        )
    ])
    assert det_summary["search_statistics"]["uses_search"] is False
    assert det_summary["search_statistics"]["mean_feasible_candidate_ratio"] is None


def test_analyze_campaign_and_generate_ten_valid_svgs(tmp_path: Path):
    cdir = tmp_path / "campaign"
    ga = cdir / "group_a_primary"
    gb = cdir / "group_b_h3_simple_repair"
    gc = cdir / "group_c_a19_gwo_integrated"
    gd = cdir / "group_d_wc60_gwo_integrated"
    for d in (ga, gb, gc, gd):
        d.mkdir(parents=True)

    scenarios = ["low_load", "medium_load", "near_capacity", "balanced", "hot_zone", "single_zone_orders", "multi_zone", "limited_buffer", "slow_packing", "preparation_uncertainty", "robot_failure", "belt_stop", "packing_outage"]
    policies = [("fifo", "B1", 100.0, 0.4), ("order_aware", "B2", 95.0, 0.5), ("gwo_conveyor", "B3", 92.0, 22.0), ("local_search", "B4", 88.0, 15.0), ("gwo_integrated", "P1", 84.0, 24.0)]

    def write_csv(path: Path, rows: list[dict]):
        with path.open("w", encoding="utf-8", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)

    def make_row(sc: str, seed: int, aseed: int, pol: str, code: str, imode: str, base_s: float, ms: float):
        return dict(
            run_id=f"{sc}-s{seed}-a{aseed}-{pol}-{imode}",
            scenario=sc,
            scenario_seed=seed,
            algorithm_seed=aseed,
            policy=pol,
            policy_code=code,
            interruption_mode=imode,
            arrived_orders=12,
            completed_orders=12,
            open_orders=0,
            overdue_open_orders=0,
            not_yet_arrived_orders=0,
            drain_limit_reached=False,
            mean_completion_s=base_s + (seed % 5),
            median_completion_s=base_s + (seed % 5) - 2.0,
            p95_completion_s=base_s + 20.0,
            target_miss_rate=0.05,
            target_miss_rate_worst_case=0.05,
            completed_orders_per_sim_hour=120.0 - base_s * 0.2,
            mean_local_buffer_wait_s=5.0,
            mean_conveyor_entry_wait_s=5.0,
            mean_consolidation_wait_s=12.0,
            mean_packing_queue_wait_s=3.0,
            max_order_wait_s=base_s + 25.0,
            max_open_age_s=0.0,
            robot_utilization=0.45,
            conveyor_utilization=0.15,
            packing_utilization=0.35,
            mean_local_reserved_ratio=0.3,
            mean_local_actual_ratio=0.2,
            mean_consolidation_reserved_ratio=0.5,
            mean_consolidation_actual_ratio=0.3,
            reservation_misses=0,
            reservation_revisions=2,
            plan_changes=3,
            starved_order_count=0,
            starvation_wait_ratio=1.2,
            max_deferral_count=1,
            post_interruption_mean_completion_s=base_s + 4.0,
            post_interruption_tardiness_s=5.0,
            post_interruption_reservation_delay_s=2.0,
            peak_post_interruption_backlog_tasks=4,
            mean_recovery_duration_s=45.0,
            mean_post_restore_recovery_s=25.0,
            mean_backlog_clearance_s=15.0,
            mean_decision_ms=ms,
            p95_decision_ms=ms * 1.4,
            mean_search_decision_ms=ms if pol not in ("fifo", "order_aware") else "",
            p95_search_decision_ms=ms * 1.4 if pol not in ("fifo", "order_aware") else "",
            wall_clock_run_ms=ms * 10.0,
            evaluations=0 if pol in ("fifo", "order_aware") else 120,
            unique_candidates=0 if pol in ("fifo", "order_aware") else 100,
            feasible_candidate_ratio="" if pol in ("fifo", "order_aware") else 0.95,
            fallback_decisions=0,
            timed_out_decisions=0,
        )

    ga_rows = [make_row(sc, s, 7, pol, code, "replanning", base, ms) for sc in scenarios for s in range(1001, 1013) for pol, code, base, ms in policies]
    gb_rows = [make_row(sc, s, 7, "gwo_integrated", "P1", "simple_repair", 88.0, 20.0) for sc in ("preparation_uncertainty", "robot_failure", "belt_stop", "packing_outage") for s in range(1001, 1013)]
    gc_rows = [make_row(sc, s, 19, "gwo_integrated", "P1", "replanning", 84.2, 24.0) for sc in ("medium_load", "hot_zone", "multi_zone") for s in range(1001, 1013)]
    gd_rows = [make_row(sc, s, 7, "gwo_integrated", "P1", "replanning", 83.5, 45.0) for sc in ("medium_load", "multi_zone", "belt_stop") for s in range(1001, 1005)]

    write_csv(ga / "summary.csv", ga_rows)
    write_csv(gb / "summary.csv", gb_rows)
    write_csv(gc / "summary.csv", gc_rows)
    write_csv(gd / "summary.csv", gd_rows)

    # Write minimal raw traces for Figs 5, 6, 9
    for sc in ("limited_buffer", "multi_zone", "medium_load", "hot_zone", "robot_failure", "belt_stop", "packing_outage", "preparation_uncertainty"):
        for pol in ("fifo", "gwo_conveyor", "local_search", "gwo_integrated"):
            rdir = ga / f"{sc}-1001-{pol}"
            rdir.mkdir(parents=True, exist_ok=True)
            (rdir / "samples.jsonl").write_text(
                "\n".join(json.dumps(dict(time_s=t * 10.0, local_reserved=4, local_occupancy=2, consolidation_reserved=6, consolidation_occupancy=3, task_queue=3)) for t in range(10)) + "\n",
                encoding="utf-8",
            )
            (rdir / "decisions.jsonl").write_text(
                json.dumps(dict(convergence=[dict(generation=0, best_score=100.0, generation_mean_score=105.0), dict(generation=1, best_score=96.0, generation_mean_score=100.0)])) + "\n",
                encoding="utf-8",
            )
            (rdir / "interruptions.json").write_text(json.dumps([dict(started_s=20.0, restored_s=45.0)]), encoding="utf-8")
        rdir_sr = gb / f"{sc}-1001-gwo_integrated-simple_repair"
        rdir_sr.mkdir(parents=True, exist_ok=True)
        (rdir_sr / "samples.jsonl").write_text(
            "\n".join(json.dumps(dict(time_s=t * 10.0, local_reserved=5, local_occupancy=3, consolidation_reserved=7, consolidation_occupancy=4, task_queue=4)) for t in range(10)) + "\n",
            encoding="utf-8",
        )

    out_json = tmp_path / "final_analysis.json"
    analysis = analyze_campaign(cdir, out_json=out_json)
    assert out_json.is_file()
    assert analysis["hypotheses"]["H1_p1_vs_b3"]["classification"]["verdict"] == "supported"
    assert analysis["hypotheses"]["H2_p1_vs_b4"]["classification"]["verdict"] == "supported"
    assert analysis["hypotheses"]["H2_p1_vs_b2"]["classification"]["verdict"] == "supported"
    assert analysis["hypotheses"]["H3_replanning_vs_simple_repair"]["classification"]["verdict"] == "supported"

    fig_dir = tmp_path / "figures"
    written = generate_all_figures(out_json, cdir, fig_dir)
    assert len(written) == 10
    for svg_path in written:
        assert svg_path.is_file()
        root = ET.fromstring(svg_path.read_text(encoding="utf-8"))
        assert root.tag.endswith("svg")
