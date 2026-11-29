"""Independent, controlled CRN-paired multi-seed experimental campaign for `large_warehouse_v1`.

Strictly separate from the frozen 2,700-run `benchmark_4zone` study (`docs/results/final_analysis.json`).
Executes all 5 decision policies (B1-P1) across all 5 `large_warehouse_v1` scenarios + H3 `simple_repair`
on `large_disruptions` using disjoint CRN seeds (5001..5005), full physical invariant validation on every
tick, equal computational budget across search policies, and paired statistical comparisons.
"""
from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import statistics
import sys
from time import perf_counter
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "packages") not in sys.path:
    sys.path.insert(0, str(ROOT / "packages"))

from warehouse_core.domain.topology import load_large_warehouse_topology
from warehouse_core.policies import POLICIES, get_policy_spec
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.scenario import load_scenario
from warehouse_core.telemetry.artifacts import atomic_write_json, file_sha256, save_run, verify_run_artifacts, version_info

SCENARIO_DIR = ROOT / "experiments/scenarios/large_warehouse_v1"
RAW_OUT = ROOT / "experiments/results/large_warehouse_v1"
ANALYSIS_OUT = ROOT / "docs/results/large_warehouse_v1_analysis.json"

SCENARIOS: tuple[str, ...] = (
    "large_balanced",
    "large_multi_zone",
    "large_hot_zone",
    "large_near_capacity",
    "large_disruptions",
)
SEEDS: tuple[int, ...] = (5001, 5002, 5003, 5004, 5005)
SEARCH_BUDGET = 8
POPULATION_SIZE = 4
ALGORITHM_SEED = 7


def _run_one(job: tuple[str, int, str, str]) -> dict[str, Any]:
    scenario_name, seed, policy, imode = job
    sc_path = SCENARIO_DIR / f"{scenario_name}.json"
    sc = load_scenario(sc_path, seed)
    run_dir = RAW_OUT / f"{scenario_name}-s{seed}-{policy}-{imode}"
    spec = get_policy_spec(policy)
    if (run_dir / "run.json").is_file() and (run_dir / "metrics.json").is_file():
        ok, _ = verify_run_artifacts(run_dir)
        if ok:
            metrics = json.loads((run_dir / "metrics.json").read_text(encoding="utf-8"))
            topo = load_large_warehouse_topology()
            return dict(
                scenario=scenario_name,
                scenario_seed=seed,
                policy=policy,
                policy_code=spec.code,
                interruption_mode=imode,
                key=f"{policy}:{imode}",
                completed_orders=metrics["completed_orders"],
                arrived_orders=metrics["arrived_orders"],
                open_orders=metrics["open_orders"],
                mean_completion_s=metrics["mean_completion_s"],
                median_completion_s=metrics["median_completion_s"],
                p95_completion_s=metrics["p95_completion_s"],
                target_miss_rate=metrics["target_miss_rate"],
                completed_orders_per_sim_hour=metrics["completed_orders_per_sim_hour"],
                mean_decision_ms=metrics["mean_decision_ms"],
                p95_decision_ms=metrics["p95_decision_ms"],
                evaluations=metrics["evaluations"],
                feasible_candidate_ratio=metrics["feasible_candidate_ratio"],
                fallback_decisions=metrics["fallback_decisions"],
                reservation_revisions=metrics["reservation_revisions"],
                wall_clock_run_ms=metrics["wall_clock_run_ms"],
                max_consolidation_reserved=metrics.get("max_consolidation_reserved", metrics.get("max_consolidation")),
                belt_length_m=sc.config.belt_length_m,
                rack_count=topo.rack_count,
                charging_capacity=sc.config.charging_capacity or len(topo.charger_order),
            )
    sim = Simulation(
        sc,
        policy=policy,
        algorithm_seed=ALGORITHM_SEED,
        search_budget=SEARCH_BUDGET,
        population_size=POPULATION_SIZE,
        interruption_mode=imode,
        predictor="historical",
        validate=True,
    )
    metrics = sim.run()
    snap = sim.snapshot()
    save_run(sim, run_dir, version_info(ROOT))
    return dict(
        scenario=scenario_name,
        scenario_seed=seed,
        policy=policy,
        policy_code=spec.code,
        interruption_mode=imode,
        key=f"{policy}:{imode}",
        completed_orders=metrics["completed_orders"],
        arrived_orders=metrics["arrived_orders"],
        open_orders=metrics["open_orders"],
        mean_completion_s=metrics["mean_completion_s"],
        median_completion_s=metrics["median_completion_s"],
        p95_completion_s=metrics["p95_completion_s"],
        target_miss_rate=metrics["target_miss_rate"],
        completed_orders_per_sim_hour=metrics["completed_orders_per_sim_hour"],
        mean_decision_ms=metrics["mean_decision_ms"],
        p95_decision_ms=metrics["p95_decision_ms"],
        evaluations=metrics["evaluations"],
        feasible_candidate_ratio=metrics["feasible_candidate_ratio"],
        fallback_decisions=metrics["fallback_decisions"],
        reservation_revisions=metrics["reservation_revisions"],
        wall_clock_run_ms=metrics["wall_clock_run_ms"],
        max_consolidation_reserved=metrics.get("max_consolidation_reserved", metrics.get("max_consolidation")),
        belt_length_m=sc.config.belt_length_m,
        rack_count=snap["topology"]["rack_count"],
        charging_capacity=snap["topology"]["charging_capacity"],
    )


def _mean_std(vals: list[float]) -> dict[str, float | None]:
    if not vals:
        return dict(mean=None, std=None, median=None, min=None, max=None)
    return dict(
        mean=round(statistics.fmean(vals), 4),
        std=round(statistics.stdev(vals), 4) if len(vals) > 1 else 0.0,
        median=round(statistics.median(vals), 4),
        min=round(min(vals), 4),
        max=round(max(vals), 4),
    )


def _paired_summary(p1_rows: list[dict], base_rows: list[dict]) -> dict[str, Any]:
    by_seed_base = {(r["scenario"], r["scenario_seed"]): r for r in base_rows}
    diffs: list[float] = []
    pcts: list[float] = []
    wins = ties = losses = 0
    for r in p1_rows:
        b = by_seed_base.get((r["scenario"], r["scenario_seed"]))
        if b is None or r["mean_completion_s"] is None or b["mean_completion_s"] is None:
            continue
        d = r["mean_completion_s"] - b["mean_completion_s"]
        diffs.append(d)
        if b["mean_completion_s"] > 0:
            pcts.append(100.0 * d / b["mean_completion_s"])
        if d < -1e-6:
            wins += 1
        elif d > 1e-6:
            losses += 1
        else:
            ties += 1
    n = len(diffs)
    mean_d = statistics.fmean(diffs) if diffs else 0.0
    std_d = statistics.stdev(diffs) if n > 1 else 0.0
    se = std_d / math.sqrt(n) if n > 1 else 0.0
    t_stat = (mean_d / se) if se > 1e-12 else 0.0
    cohens_dz = (mean_d / std_d) if std_d > 1e-12 else 0.0
    return dict(
        n_pairs=n,
        mean_diff_s=round(mean_d, 4),
        std_diff_s=round(std_d, 4),
        mean_pct_change=round(statistics.fmean(pcts), 4) if pcts else 0.0,
        paired_t_stat=round(t_stat, 4),
        cohens_dz=round(cohens_dz, 4),
        wins=wins,
        ties=ties,
        losses=losses,
    )


def main() -> None:
    t0 = perf_counter()
    topo = load_large_warehouse_topology()
    jobs: list[tuple[str, int, str, str]] = []
    for sc in SCENARIOS:
        for seed in SEEDS:
            for pol in POLICIES:
                jobs.append((sc, seed, pol, "replanning"))
            if sc == "large_disruptions":
                jobs.append((sc, seed, "gwo_integrated", "simple_repair"))

    RAW_OUT.mkdir(parents=True, exist_ok=True)
    workers = max(1, min(os.cpu_count() or 4, 8))
    print(f"[campaign] Launching {len(jobs)} validated large_warehouse_v1 runs across {workers} workers...")
    rows: list[dict[str, Any]] = []
    with ProcessPoolExecutor(max_workers=workers) as pool:
        futs = {pool.submit(_run_one, j): j for j in jobs}
        for idx, fut in enumerate(as_completed(futs), 1):
            row = fut.result()
            rows.append(row)
            if idx % 20 == 0 or idx == len(jobs):
                print(f"[campaign] Completed {idx}/{len(jobs)} runs ({perf_counter() - t0:.1f}s)")

    rows.sort(key=lambda r: (r["scenario"], r["scenario_seed"], r["policy"], r["interruption_mode"]))
    assert all(r["open_orders"] == 0 for r in rows), "Some large_warehouse_v1 runs left open orders!"

    # Aggregate descriptive statistics per scenario and policy
    by_scenario: dict[str, dict[str, Any]] = {}
    for sc in SCENARIOS:
        sc_rows = [r for r in rows if r["scenario"] == sc]
        keys = sorted({r["key"] for r in sc_rows})
        by_scenario[sc] = {}
        for k in keys:
            kr = [r for r in sc_rows if r["key"] == k]
            by_scenario[sc][k] = dict(
                policy=kr[0]["policy"],
                policy_code=kr[0]["policy_code"],
                interruption_mode=kr[0]["interruption_mode"],
                n=len(kr),
                completed_orders_total=sum(r["completed_orders"] for r in kr),
                open_orders_total=sum(r["open_orders"] for r in kr),
                mean_completion_s=_mean_std([r["mean_completion_s"] for r in kr]),
                p95_completion_s=_mean_std([r["p95_completion_s"] for r in kr]),
                target_miss_rate=_mean_std([r["target_miss_rate"] for r in kr]),
                mean_decision_ms=_mean_std([r["mean_decision_ms"] for r in kr]),
                wall_clock_run_ms=_mean_std([r["wall_clock_run_ms"] for r in kr]),
                mean_evaluations=round(statistics.fmean(r["evaluations"] for r in kr), 2),
                mean_feasible_ratio=(
                    round(statistics.fmean(r["feasible_candidate_ratio"] for r in kr if r["feasible_candidate_ratio"] is not None), 4)
                    if any(r["feasible_candidate_ratio"] is not None for r in kr)
                    else None
                ),
            )

    # Overall paired comparisons: P1 (gwo_integrated:replanning) vs B1..B4 + H3 simple_repair
    p1_all = [r for r in rows if r["key"] == "gwo_integrated:replanning"]
    paired_vs_p1: dict[str, Any] = {}
    for comp in ("fifo:replanning", "order_aware:replanning", "gwo_conveyor:replanning", "local_search:replanning"):
        comp_rows = [r for r in rows if r["key"] == comp]
        paired_vs_p1[comp] = _paired_summary(p1_all, comp_rows)

    p1_dis = [r for r in p1_all if r["scenario"] == "large_disruptions"]
    h3_dis = [r for r in rows if r["key"] == "gwo_integrated:simple_repair"]
    paired_vs_p1["h3_simple_repair_on_large_disruptions"] = _paired_summary(p1_dis, h3_dis)

    overall_by_policy: dict[str, Any] = {}
    for pol in POLICIES:
        pr = [r for r in rows if r["key"] == f"{pol}:replanning"]
        overall_by_policy[f"{pol}:replanning"] = dict(
            policy=pol,
            policy_code=pr[0]["policy_code"],
            n=len(pr),
            mean_completion_s=_mean_std([r["mean_completion_s"] for r in pr]),
            p95_completion_s=_mean_std([r["p95_completion_s"] for r in pr]),
            target_miss_rate=_mean_std([r["target_miss_rate"] for r in pr]),
            mean_decision_ms=_mean_std([r["mean_decision_ms"] for r in pr]),
            wall_clock_run_ms=_mean_std([r["wall_clock_run_ms"] for r in pr]),
        )

    scenario_hashes = {
        sc: file_sha256(SCENARIO_DIR / f"{sc}.json")
        for sc in SCENARIOS
    }
    report = dict(
        campaign_id="large_warehouse_v1_controlled_campaign",
        generated_at_utc=datetime.now(timezone.utc).isoformat(),
        scientific_scope=(
            "Independent controlled CRN-paired multi-seed campaign on the full-scale 180x120x14m "
            "247-rack large_warehouse_v1 physical topology. Strictly separate from the frozen "
            "2,700-run benchmark_4zone campaign (docs/results/final_analysis.json)."
        ),
        environment=version_info(ROOT),
        topology=dict(
            profile_id=topo.profile_id,
            layout_id=topo.layout_id,
            layout_path=topo.layout_path,
            layout_sha256=topo.layout_sha256,
            dimensions_m=list(topo.dimensions_m),
            rack_count=topo.rack_count,
            belt_length_m=topo.belt_length_m,
            consolidation_slots_max=len(topo.consolidation_slot_ids),
            packing_stations_max=len(topo.packing_stations),
            charging_stations_total=len(topo.charger_order),
        ),
        protocol=dict(
            scenarios=list(SCENARIOS),
            scenario_sha256=scenario_hashes,
            seeds=list(SEEDS),
            algorithm_seed=ALGORITHM_SEED,
            search_budget=SEARCH_BUDGET,
            population_size=POPULATION_SIZE,
            predictor="historical",
            total_runs=len(rows),
            runs_with_open_orders=sum(1 for r in rows if r["open_orders"] > 0),
            elapsed_wall_clock_s=round(perf_counter() - t0, 2),
        ),
        overall_by_policy=overall_by_policy,
        paired_p1_vs_baselines=paired_vs_p1,
        descriptive_by_scenario=by_scenario,
        runs=rows,
    )
    atomic_write_json(ANALYSIS_OUT, report)
    print(f"\n[campaign] Wrote verified analysis to {ANALYSIS_OUT} in {report['protocol']['elapsed_wall_clock_s']}s")
    for k, stats in overall_by_policy.items():
        print(f"  {k:26s} mean={stats['mean_completion_s']['mean']:7.2f}s (sd={stats['mean_completion_s']['std']:5.2f}) p95={stats['p95_completion_s']['mean']:7.2f}s dec={stats['mean_decision_ms']['mean']:6.1f}ms")
    print("  Paired P1 vs baselines (negative = P1 faster):")
    for k, p in paired_vs_p1.items():
        print(f"    vs {k:38s}: diff={p['mean_diff_s']:+7.2f}s ({p['mean_pct_change']:+6.2f}%) W/T/L={p['wins']}/{p['ties']}/{p['losses']} dz={p['cohens_dz']:+.3f}")


if __name__ == "__main__":
    main()
