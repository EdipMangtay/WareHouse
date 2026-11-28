"""Controlled pilot calibration study on disjoint calibration seeds (8001..8005).

NEVER uses final evaluation seeds (1001..1030).
- Deterministic fixed-budget sweeps (Stages 0-4 and 5a) execute in parallel across worker processes
  because operational outcomes are strictly deterministic and independent of host load.
- Wall-clock budget sensitivity (Stage 5b) and per-scenario compute cost audit (Stage 6) execute
  strictly sequentially on a single core so wall-clock milliseconds remain uncontended and honest.
"""
from __future__ import annotations
import argparse
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
import json
import os
from pathlib import Path
import sys
from time import perf_counter

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "packages") not in sys.path:
    sys.path.insert(0, str(ROOT / "packages"))

from warehouse_core.policies import POLICIES
from warehouse_core.optimization.local_search import IntegratedLocalSearchOptimizer
from warehouse_core.optimization.search import OPTIMIZERS
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.invariants import assert_invariants
from warehouse_core.simulation.scenario import load_scenario
from warehouse_core.telemetry import median_value

CALIBRATION_SEEDS = (8001, 8002, 8003, 8004, 8005)
FINAL_RESERVED_SEEDS = tuple(range(1001, 1031))
assert set(CALIBRATION_SEEDS).isdisjoint(FINAL_RESERVED_SEEDS), "calibration seeds must never overlap final seeds"


def _load_with_overrides(scenario_name: str, seed: int, **config_overrides):
    path = ROOT / "experiments/scenarios" / f"{scenario_name}.json"
    scen = load_scenario(path, seed)
    if config_overrides:
        scen = replace(scen, config=replace(scen.config, **config_overrides))
    return scen


def _run_job(spec: dict) -> dict:
    orig_ls = OPTIMIZERS["local_search"]
    ls_retries = spec.get("local_search_retries")
    if ls_retries is not None:
        OPTIMIZERS["local_search"] = IntegratedLocalSearchOptimizer(dedup_retries=int(ls_retries))
    try:
        scen = _load_with_overrides(spec["scenario"], spec["seed"], **(spec.get("config_overrides") or {}))
        eng = Simulation(
            scen,
            policy=spec["policy"],
            algorithm_seed=spec.get("algorithm_seed", 7),
            search_budget=spec.get("budget", 12),
            time_limit_ms=spec.get("time_limit_ms"),
            population_size=spec.get("population_size"),
            interruption_mode=spec.get("interruption_mode", "replanning"),
            predictor=spec.get("predictor", "historical"),
        )
        m = eng.run()
        assert_invariants(eng)
        return dict(
            group=spec.get("group"),
            scenario=spec["scenario"],
            seed=spec["seed"],
            policy=spec["policy"],
            interruption_mode=spec.get("interruption_mode", "replanning"),
            completed_orders=m["completed_orders"],
            open_orders=m["open_orders"],
            mean_completion_s=m["mean_completion_s"],
            median_completion_s=m["median_completion_s"],
            p95_completion_s=m["p95_completion_s"],
            target_miss_rate=m["target_miss_rate"],
            completed_orders_per_sim_hour=m["completed_orders_per_sim_hour"],
            robot_utilization=m["robot_utilization"],
            conveyor_utilization=m["conveyor_utilization"],
            packing_utilization=m["packing_utilization"],
            mean_consolidation_wait_s=m["mean_consolidation_wait_s"],
            mean_packing_queue_wait_s=m["mean_packing_queue_wait_s"],
            mean_local_buffer_wait_s=m["mean_local_buffer_wait_s"],
            max_consolidation_reserved=m["max_consolidation_reserved"],
            decisions=m["decisions"],
            evaluations=m["evaluations"],
            unique_candidates=m["unique_candidates"],
            duplicate_candidates=m["duplicate_candidates"],
            feasible_candidate_ratio=m["feasible_candidate_ratio"],
            plan_changes=m["plan_changes"],
            plan_stability_ratio=m["plan_stability_ratio"],
            reservation_revisions=m["reservation_revisions"],
            reservation_misses=m["reservation_misses"],
            mean_decision_ms=m["mean_decision_ms"],
            mean_search_decision_ms=m["mean_search_decision_ms"],
            p95_decision_ms=m["p95_decision_ms"],
            timed_out_decisions=m["timed_out_decisions"],
            fallback_decisions=m["fallback_decisions"],
            wall_clock_run_ms=m["wall_clock_run_ms"],
            sim_time_s=m["sim_time_s"],
            resolved_decisions=m["predicted_objectives"]["resolved_decisions"],
            unresolvable_decisions=m["predicted_objectives"]["unresolvable_decisions"],
        )
    finally:
        OPTIMIZERS["local_search"] = orig_ls


def _run_many(jobs: list[dict], workers: int) -> list[dict]:
    if workers <= 1 or len(jobs) <= 1:
        return [_run_job(j) for j in jobs]
    with ProcessPoolExecutor(max_workers=workers) as pool:
        return list(pool.map(_run_job, jobs))


def _summarize(rows: list[dict]) -> dict:
    def avg(key: str) -> float | None:
        vals = [r[key] for r in rows if r.get(key) is not None]
        return round(sum(vals) / len(vals), 4) if vals else None

    comp_vals = [r["mean_completion_s"] for r in rows if r["open_orders"] == 0 and r["mean_completion_s"] is not None]
    total_evals = sum(r["evaluations"] for r in rows)
    total_dups = sum(r["duplicate_candidates"] for r in rows)
    return dict(
        runs=len(rows),
        open_orders_total=sum(r["open_orders"] for r in rows),
        mean_completion_s=round(sum(comp_vals) / len(comp_vals), 3) if comp_vals else None,
        median_completion_s=round(median_value(comp_vals), 3) if comp_vals else None,
        mean_p95_completion_s=avg("p95_completion_s"),
        mean_wall_run_ms=avg("wall_clock_run_ms"),
        mean_decision_ms=avg("mean_decision_ms"),
        mean_search_decision_ms=avg("mean_search_decision_ms"),
        mean_decisions=avg("decisions"),
        mean_evaluations=avg("evaluations"),
        duplicate_ratio=round(total_dups / total_evals, 4) if total_evals > 0 else 0.0,
        mean_feasible_ratio=avg("feasible_candidate_ratio"),
        mean_plan_changes=avg("plan_changes"),
        mean_plan_stability=avg("plan_stability_ratio"),
        mean_reservation_revisions=avg("reservation_revisions"),
        reservation_misses_total=sum(r["reservation_misses"] for r in rows),
        timed_out_decisions_total=sum(r["timed_out_decisions"] for r in rows),
        fallback_decisions_total=sum(r["fallback_decisions"] for r in rows),
        resolved_decisions_total=sum(r["resolved_decisions"] for r in rows),
        unresolvable_decisions_total=sum(r["unresolvable_decisions"] for r in rows),
    )


def _group_rows(rows: list[dict]) -> dict[str, list[dict]]:
    grouped: dict[str, list[dict]] = {}
    for r in rows:
        grouped.setdefault(str(r["group"]), []).append(r)
    return grouped


def run_pilot(output_path: Path, workers: int) -> dict:
    started = perf_counter()
    results: dict = {
        "calibration_seeds": list(CALIBRATION_SEEDS),
        "final_reserved_seeds": [1001, 1030],
        "workers_used_for_deterministic_sweeps": workers,
    }

    def checkpoint():
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")

    # ------------------------------------------------------------------
    # 0. Verify all 13 scenarios under FIFO & Order-Oriented (seeds 8001..8003)
    # ------------------------------------------------------------------
    all_scenarios = sorted(p.stem for p in (ROOT / "experiments/scenarios").glob("*.json"))
    jobs0 = [
        dict(group=f"{sname}:{pol}", scenario=sname, seed=sd, policy=pol)
        for sname in all_scenarios
        for pol in ("fifo", "order_aware")
        for sd in CALIBRATION_SEEDS[:3]
    ]
    g0 = _group_rows(_run_many(jobs0, workers))
    regime_check = {}
    for sname in all_scenarios:
        f_rows = g0[f"{sname}:fifo"]
        o_rows = g0[f"{sname}:order_aware"]
        regime_check[sname] = {
            "fifo": dict(
                open_orders=sum(r["open_orders"] for r in f_rows),
                sim_time_s=round(sum(r["sim_time_s"] for r in f_rows) / len(f_rows), 2),
                mean_completion_s=round(sum(r["mean_completion_s"] for r in f_rows) / len(f_rows), 2),
                robot_util=round(sum(r["robot_utilization"] for r in f_rows) / len(f_rows), 3),
                conveyor_util=round(sum(r["conveyor_utilization"] for r in f_rows) / len(f_rows), 4),
                packing_util=round(sum(r["packing_utilization"] for r in f_rows) / len(f_rows), 3),
                cons_wait_s=round(sum(r["mean_consolidation_wait_s"] for r in f_rows) / len(f_rows), 2),
                pack_wait_s=round(sum(r["mean_packing_queue_wait_s"] for r in f_rows) / len(f_rows), 2),
                max_cons=max(r["max_consolidation_reserved"] for r in f_rows),
            ),
            "order_aware": dict(
                open_orders=sum(r["open_orders"] for r in o_rows),
                mean_completion_s=round(sum(r["mean_completion_s"] for r in o_rows) / len(o_rows), 2),
            ),
        }
    results["regime_verification"] = regime_check
    checkpoint()
    print(f"[0/6] Verified all {len(all_scenarios)} regimes ({perf_counter()-started:.1f}s)", flush=True)

    cal_scenarios = ("medium_load", "hot_zone", "multi_zone", "belt_stop")

    # ------------------------------------------------------------------
    # 1. Sweep GWO population size (4, 6, 8, 12) at fixed budget=18
    # ------------------------------------------------------------------
    jobs1 = [
        dict(group=str(pop), scenario=sname, seed=sd, policy="gwo_integrated", budget=18, population_size=pop)
        for pop in (4, 6, 8, 12)
        for sname in cal_scenarios
        for sd in CALIBRATION_SEEDS[:4]
    ]
    g1 = _group_rows(_run_many(jobs1, workers))
    results["population_size_sweep_b18"] = {str(pop): _summarize(g1[str(pop)]) for pop in (4, 6, 8, 12)}
    checkpoint()
    print(f"[1/6] Completed population_size sweep ({perf_counter()-started:.1f}s)", flush=True)

    # ------------------------------------------------------------------
    # 2. Sweep search budget (8, 12, 18, 24) across B3, B4, P1 (+ B1, B2 refs)
    # ------------------------------------------------------------------
    jobs2 = [
        dict(group=f"{pol}:ref", scenario=sname, seed=sd, policy=pol)
        for pol in ("fifo", "order_aware")
        for sname in cal_scenarios
        for sd in CALIBRATION_SEEDS[:4]
    ]
    for budget in (8, 12, 18, 24):
        pop = 6 if budget >= 18 else 4
        for pol in ("gwo_conveyor", "local_search", "gwo_integrated"):
            for sname in cal_scenarios:
                for sd in CALIBRATION_SEEDS[:4]:
                    jobs2.append(
                        dict(
                            group=f"{pol}:b{budget}",
                            scenario=sname,
                            seed=sd,
                            policy=pol,
                            budget=budget,
                            population_size=(pop if pol != "local_search" else None),
                        )
                    )
    g2 = _group_rows(_run_many(jobs2, workers))
    budget_keys = ["fifo:ref", "order_aware:ref"] + [
        f"{pol}:b{b}" for b in (8, 12, 18, 24) for pol in ("gwo_conveyor", "local_search", "gwo_integrated")
    ]
    results["search_budget_sweep"] = {k: _summarize(g2[k]) for k in budget_keys}
    checkpoint()
    print(f"[2/6] Completed search_budget sweep ({perf_counter()-started:.1f}s)", flush=True)

    # ------------------------------------------------------------------
    # 3. Sweep planning_horizon_s (60, 120, 180) on multi-zone/bottleneck regimes
    # ------------------------------------------------------------------
    horizon_scenarios = ("multi_zone", "slow_packing", "near_capacity")
    jobs3 = [
        dict(
            group=str(int(ph)),
            scenario=sname,
            seed=sd,
            policy="gwo_integrated",
            budget=12,
            population_size=4,
            config_overrides={"planning_horizon_s": ph},
        )
        for ph in (60.0, 120.0, 180.0)
        for sname in horizon_scenarios
        for sd in CALIBRATION_SEEDS[:3]
    ]
    g3 = _group_rows(_run_many(jobs3, workers))
    results["planning_horizon_sweep"] = {str(int(ph)): _summarize(g3[str(int(ph))]) for ph in (60.0, 120.0, 180.0)}
    checkpoint()
    print(f"[3/6] Completed planning_horizon_s sweep ({perf_counter()-started:.1f}s)", flush=True)

    # ------------------------------------------------------------------
    # 4. Sweep replan_s (10, 15, 30) and commitment_s (1.0, 2.0, 4.0)
    # ------------------------------------------------------------------
    dyn_scenarios = ("medium_load", "preparation_uncertainty", "belt_stop")
    jobs4 = []
    for rp in (10.0, 15.0, 30.0):
        for sname in dyn_scenarios:
            for sd in CALIBRATION_SEEDS[:3]:
                jobs4.append(
                    dict(
                        group=f"rp:{int(rp)}",
                        scenario=sname,
                        seed=sd,
                        policy="gwo_integrated",
                        budget=12,
                        population_size=4,
                        config_overrides={"replan_s": rp},
                    )
                )
    for cm in (1.0, 2.0, 4.0):
        for sname in dyn_scenarios:
            for sd in CALIBRATION_SEEDS[:3]:
                jobs4.append(
                    dict(
                        group=f"cm:{cm}",
                        scenario=sname,
                        seed=sd,
                        policy="gwo_integrated",
                        budget=12,
                        population_size=4,
                        config_overrides={"commitment_s": cm},
                    )
                )
    g4 = _group_rows(_run_many(jobs4, workers))
    results["replan_interval_sweep"] = {str(int(rp)): _summarize(g4[f"rp:{int(rp)}"]) for rp in (10.0, 15.0, 30.0)}
    results["commitment_interval_sweep"] = {str(cm): _summarize(g4[f"cm:{cm}"]) for cm in (1.0, 2.0, 4.0)}
    checkpoint()
    print(f"[4/6] Completed replan_s & commitment_s sweeps ({perf_counter()-started:.1f}s)", flush=True)

    # ------------------------------------------------------------------
    # 5a. Local search dedup_retries (1 vs 6) (deterministic -> parallel)
    # ------------------------------------------------------------------
    jobs5a = [
        dict(
            group=f"retries_{retries}",
            scenario=sname,
            seed=sd,
            policy="local_search",
            budget=18,
            local_search_retries=retries,
        )
        for retries in (1, 6)
        for sname in cal_scenarios
        for sd in CALIBRATION_SEEDS[:4]
    ]
    g5a = _group_rows(_run_many(jobs5a, workers))
    results["local_search_retries_sweep"] = {
        f"retries_{r}": _summarize(g5a[f"retries_{r}"]) for r in (1, 6)
    }

    # ------------------------------------------------------------------
    # 5b. Wall-clock budget sensitivity (SEQUENTIAL on 1 core for uncontended timing!)
    # ------------------------------------------------------------------
    jobs5b = [
        dict(
            group=f"{pol}:{int(limit_ms)}ms",
            scenario=sname,
            seed=sd,
            policy=pol,
            budget=48,
            population_size=(6 if pol != "local_search" else None),
            time_limit_ms=limit_ms,
        )
        for limit_ms in (30.0, 60.0, 120.0)
        for pol in ("gwo_conveyor", "local_search", "gwo_integrated")
        for sname in ("medium_load", "multi_zone", "belt_stop")
        for sd in CALIBRATION_SEEDS[:2]
    ]
    g5b = _group_rows(_run_many(jobs5b, workers=1))
    wb_keys = [f"{pol}:{int(ms)}ms" for ms in (30.0, 60.0, 120.0) for pol in ("gwo_conveyor", "local_search", "gwo_integrated")]
    results["wall_clock_budget_sensitivity"] = {k: _summarize(g5b[k]) for k in wb_keys}
    checkpoint()
    print(f"[5/6] Completed local-search & sequential wall-clock sensitivity ({perf_counter()-started:.1f}s)", flush=True)

    # ------------------------------------------------------------------
    # 6. Full 13-scenario uncontended single-core compute audit (budget=12, pop=4 vs budget=18, pop=6 on seed 8001)
    # ------------------------------------------------------------------
    cost_audit = {}
    for sname in all_scenarios:
        per_pol = {}
        for pol in POLICIES:
            r = _run_job(
                dict(
                    scenario=sname,
                    seed=8001,
                    policy=pol,
                    budget=12,
                    population_size=(4 if pol in {"gwo_conveyor", "gwo_integrated"} else None),
                )
            )
            per_pol[pol] = dict(
                wall_ms=round(r["wall_clock_run_ms"], 1),
                sim_s=r["sim_time_s"],
                mean_s=r["mean_completion_s"],
                open_orders=r["open_orders"],
                decisions=r["decisions"],
                mean_search_ms=round(r["mean_search_decision_ms"], 2) if r["mean_search_decision_ms"] is not None else 0.0,
            )
        if sname in {"preparation_uncertainty", "robot_failure", "belt_stop", "packing_outage"}:
            r_sr = _run_job(
                dict(
                    scenario=sname,
                    seed=8001,
                    policy="gwo_integrated",
                    budget=12,
                    population_size=4,
                    interruption_mode="simple_repair",
                )
            )
            per_pol["gwo_integrated:simple_repair"] = dict(
                wall_ms=round(r_sr["wall_clock_run_ms"], 1),
                sim_s=r_sr["sim_time_s"],
                mean_s=r_sr["mean_completion_s"],
                open_orders=r_sr["open_orders"],
                decisions=r_sr["decisions"],
            )
        cost_audit[sname] = per_pol
    results["compute_cost_audit_b12_seed8001"] = cost_audit
    results["total_pilot_wall_s"] = round(perf_counter() - started, 2)
    checkpoint()
    print(f"[6/6] Saved pilot results to {output_path} in {results['total_pilot_wall_s']}s", flush=True)
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=Path("/tmp/waretwin_pilot_results.json"))
    parser.add_argument("--workers", type=int, default=max(1, min(os.cpu_count() or 1, 8)))
    args = parser.parse_args()
    run_pilot(args.output, workers=args.workers)
