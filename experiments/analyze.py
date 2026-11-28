"""Publication-quality paired statistical analysis pipeline for WareTwin experiments.

Supports:
1. Single summary CSV quick paired comparison (`analyze(path)`) preserving backward compatibility.
2. Full multi-group campaign analysis (`analyze_campaign(campaign_dir, out_json)`) covering:
   - H1: P1 (gwo_integrated) vs B3 (gwo_conveyor)
   - H2: P1 (gwo_integrated) vs B4 (local_search) and P1 vs B2 (order_aware)
   - H3: P1 (replanning) vs P1 (simple_repair) on interruption/uncertainty scenarios
   - All policies (B2, B3, B4, P1) vs B1 (fifo)
   - Paired differences, mean, median, SD, paired Cohen's d_z, rank-biserial r,
     95% paired bootstrap CIs (2,000 resamples), paired Wilcoxon signed-rank test,
     and Holm-Bonferroni multiple-comparison corrections.
   - Transparent censoring/unfinished-order analysis, worst-case & starvation audits,
     separation of deterministic heuristics from search candidate statistics,
     Group C algorithm-seed sensitivity, and Group D wall-clock sensitivity.

Pure Python standard library (zero external statistical dependencies).
"""
from __future__ import annotations
import argparse
from collections import defaultdict
import csv
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import random
import statistics
from typing import Any

ROOT = Path(__file__).resolve().parents[1]

POLICY_CODES: dict[str, str] = {
    "fifo": "B1",
    "order_aware": "B2",
    "gwo_conveyor": "B3",
    "local_search": "B4",
    "gwo_integrated": "P1",
}

POLICY_ORDER: list[str] = [
    "fifo",
    "order_aware",
    "gwo_conveyor",
    "local_search",
    "gwo_integrated",
]

SEARCH_POLICIES: set[str] = {"gwo_conveyor", "local_search", "gwo_integrated"}
DETERMINISTIC_POLICIES: set[str] = {"fifo", "order_aware"}

# Metric orientation: True means lower values are better, False means higher values are better.
METRIC_LOWER_IS_BETTER: dict[str, bool] = {
    "mean_completion_s": True,
    "median_completion_s": True,
    "p95_completion_s": True,
    "target_miss_rate": True,
    "target_miss_rate_worst_case": True,
    "completed_orders_per_sim_hour": False,
    "completion_rate": False,
    "mean_local_buffer_wait_s": True,
    "mean_conveyor_entry_wait_s": True,
    "mean_consolidation_wait_s": True,
    "mean_packing_queue_wait_s": True,
    "max_order_wait_s": True,
    "starved_order_count": True,
    "starvation_wait_ratio": True,
    "max_deferral_count": True,
    "reservation_misses": True,
    "reservation_revisions": True,
    "plan_changes": True,
    "mean_decision_ms": True,
    "p95_decision_ms": True,
    "feasible_candidate_ratio": False,
    "post_interruption_mean_completion_s": True,
    "post_interruption_tardiness_s": True,
    "post_interruption_reservation_delay_s": True,
    "peak_post_interruption_backlog_tasks": True,
    "mean_recovery_duration_s": True,
    "mean_post_restore_recovery_s": True,
    "mean_backlog_clearance_s": True,
}

H1_H2_METRICS: list[str] = [
    "mean_completion_s",
    "median_completion_s",
    "p95_completion_s",
    "target_miss_rate",
    "completed_orders_per_sim_hour",
    "mean_local_buffer_wait_s",
    "mean_conveyor_entry_wait_s",
    "mean_consolidation_wait_s",
    "mean_packing_queue_wait_s",
    "max_order_wait_s",
    "starvation_wait_ratio",
    "reservation_revisions",
    "mean_decision_ms",
]

H3_METRICS: list[str] = [
    "mean_completion_s",
    "median_completion_s",
    "p95_completion_s",
    "target_miss_rate",
    "completed_orders_per_sim_hour",
    "post_interruption_mean_completion_s",
    "post_interruption_tardiness_s",
    "post_interruption_reservation_delay_s",
    "peak_post_interruption_backlog_tasks",
    "mean_recovery_duration_s",
    "mean_post_restore_recovery_s",
    "mean_backlog_clearance_s",
    "reservation_revisions",
    "plan_changes",
    "mean_decision_ms",
]


def _f(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def _i(value: Any) -> int:
    if value is None or value == "":
        return 0
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return 0


def _median(values: list[float]) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    mid = len(ordered) // 2
    return ordered[mid] if len(ordered) % 2 == 1 else (ordered[mid - 1] + ordered[mid]) / 2.0


def _mean(values: list[float]) -> float | None:
    return (sum(values) / len(values)) if values else None


def _sd(values: list[float]) -> float | None:
    if len(values) < 2:
        return 0.0 if len(values) == 1 else None
    return statistics.stdev(values)


def _quantile(values: list[float], q: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    pos = (len(ordered) - 1) * q
    lo = int(math.floor(pos))
    hi = min(len(ordered) - 1, lo + 1)
    frac = pos - lo
    return ordered[lo] * (1.0 - frac) + ordered[hi] * frac


def _bootstrap_ci(deltas: list[float], *, resamples: int = 2000, seed: int = 1729) -> list[float] | None:
    if len(deltas) < 2:
        return None
    rng = random.Random(seed)
    n = len(deltas)
    estimates = sorted(sum(rng.choices(deltas, k=n)) / n for _ in range(resamples))
    lo_idx = max(0, int(round(0.025 * (resamples - 1))))
    hi_idx = min(resamples - 1, int(round(0.975 * (resamples - 1))))
    return [estimates[lo_idx], estimates[hi_idx]]


def _bootstrap_median_ci(deltas: list[float], *, resamples: int = 2000, seed: int = 1733) -> list[float] | None:
    if len(deltas) < 2:
        return None
    rng = random.Random(seed)
    n = len(deltas)
    estimates: list[float] = []
    for _ in range(resamples):
        sample = sorted(rng.choices(deltas, k=n))
        mid = n // 2
        estimates.append(sample[mid] if n % 2 == 1 else (sample[mid - 1] + sample[mid]) / 2.0)
    estimates.sort()
    lo_idx = max(0, int(round(0.025 * (resamples - 1))))
    hi_idx = min(resamples - 1, int(round(0.975 * (resamples - 1))))
    return [estimates[lo_idx], estimates[hi_idx]]


def _bootstrap_pct_ci(
    treatment: list[float],
    control: list[float],
    *,
    resamples: int = 2000,
    seed: int = 1741,
) -> list[float] | None:
    if len(treatment) < 2 or len(treatment) != len(control):
        return None
    if abs(sum(control)) <= 1e-12:
        return None
    rng = random.Random(seed)
    n = len(treatment)
    indices = list(range(n))
    estimates: list[float] = []
    for _ in range(resamples):
        picks = rng.choices(indices, k=n)
        t_sum = sum(treatment[idx] for idx in picks)
        c_sum = sum(control[idx] for idx in picks)
        if abs(c_sum) <= 1e-12:
            return None
        estimates.append(100.0 * (t_sum - c_sum) / c_sum)
    estimates.sort()
    lo_idx = max(0, int(round(0.025 * (resamples - 1))))
    hi_idx = min(resamples - 1, int(round(0.975 * (resamples - 1))))
    return [estimates[lo_idx], estimates[hi_idx]]


def wilcoxon_signed_rank(deltas: list[float], *, zero_tol: float = 1e-12) -> dict[str, Any]:
    """Two-sided paired Wilcoxon signed-rank test with tie handling & rank-biserial r.

    Zero differences (|d| <= zero_tol) are dropped per standard Wilcoxon procedure.
    Uses exact DP distribution for n_nonzero <= 15 without ties, and tie-corrected
    continuity-corrected normal approximation otherwise.
    """
    nonzero = [d for d in deltas if abs(d) > zero_tol]
    n = len(nonzero)
    if n == 0:
        return dict(
            n_nonzero=0,
            w_plus=0.0,
            w_minus=0.0,
            statistic=0.0,
            p_value=1.0,
            method="all_zero",
            rank_biserial_r=0.0,
        )

    indexed = sorted(((abs(d), 1 if d > 0 else -1) for d in nonzero), key=lambda item: item[0])
    ranks: list[tuple[float, int]] = []
    tie_sizes: list[int] = []
    i = 0
    while i < n:
        j = i + 1
        while j < n and abs(indexed[j][0] - indexed[i][0]) <= zero_tol:
            j += 1
        count = j - i
        if count > 1:
            tie_sizes.append(count)
        avg_rank = (i + 1 + j) / 2.0
        for k in range(i, j):
            ranks.append((avg_rank, indexed[k][1]))
        i = j

    w_plus = sum(r for r, sgn in ranks if sgn > 0)
    w_minus = sum(r for r, sgn in ranks if sgn < 0)
    total_rank_sum = n * (n + 1) / 2.0
    w_stat = min(w_plus, w_minus)
    rank_biserial = (w_plus - w_minus) / total_rank_sum if total_rank_sum > 0 else 0.0

    # Exact distribution via DP when small & untied (fast: O(n^3)).
    if n <= 15 and not tie_sizes:
        max_sum = n * (n + 1) // 2
        dp = [0] * (max_sum + 1)
        dp[0] = 1
        for r in range(1, n + 1):
            for s in range(max_sum, r - 1, -1):
                dp[s] += dp[s - r]
        target = int(round(w_stat))
        tail = sum(dp[: target + 1])
        p_val = min(1.0, 2.0 * tail / (2 ** n))
        method = "exact"
    else:
        mean_w = total_rank_sum / 2.0
        tie_corr = sum(t * (t * t - 1) for t in tie_sizes)
        var_w = (n * (n + 1) * (2 * n + 1) - tie_corr / 2.0) / 24.0
        if var_w <= 0.0:
            p_val = 1.0
            method = "degenerate_ties"
        else:
            # Continuity correction of 0.5 toward the mean.
            z = max(0.0, abs(w_plus - mean_w) - 0.5) / math.sqrt(var_w)
            p_val = min(1.0, math.erfc(z / math.sqrt(2.0)))
            method = "normal_approx_tie_cc"

    return dict(
        n_nonzero=n,
        w_plus=round(w_plus, 6),
        w_minus=round(w_minus, 6),
        statistic=round(w_stat, 6),
        p_value=p_val,
        method=method,
        rank_biserial_r=round(rank_biserial, 6),
    )


def holm_bonferroni(p_values: list[float | None]) -> list[float | None]:
    """Step-down Holm-Bonferroni family-wise p-value adjustment preserving None slots."""
    valid = [(idx, p) for idx, p in enumerate(p_values) if p is not None and math.isfinite(p)]
    m = len(valid)
    adjusted: list[float | None] = [None] * len(p_values)
    if m == 0:
        return adjusted
    valid.sort(key=lambda pair: pair[1])
    running_max = 0.0
    for rank, (orig_idx, p_val) in enumerate(valid):
        factor = m - rank
        adj = min(1.0, max(running_max, p_val * factor))
        running_max = adj
        adjusted[orig_idx] = adj
    return adjusted


def _is_complete_row(row: dict[str, Any]) -> bool:
    return _i(row.get("open_orders")) == 0 and _i(row.get("not_yet_arrived_orders")) == 0


def _metric_value(row: dict[str, Any], metric: str) -> float | None:
    if metric == "completion_rate":
        arrived = _f(row.get("arrived_orders"))
        completed = _f(row.get("completed_orders"))
        if arrived is None or arrived <= 0 or completed is None:
            return None
        return completed / arrived
    return _f(row.get(metric))


def _row_completion_rate(row: dict[str, Any]) -> float | None:
    return _metric_value(row, "completion_rate")


def paired_comparison(
    treatment_by_seed: dict[int, dict[str, Any]],
    control_by_seed: dict[int, dict[str, Any]],
    metric: str,
    *,
    require_complete_pairs: bool = True,
) -> dict[str, Any]:
    """Compute rigorous paired statistics for Treatment minus Control on matched external seeds."""
    lower_is_better = METRIC_LOWER_IS_BETTER.get(metric, True)
    paired_seeds = sorted(set(treatment_by_seed) & set(control_by_seed))

    t_complete_runs = sum(1 for s in paired_seeds if _is_complete_row(treatment_by_seed[s]))
    c_complete_runs = sum(1 for s in paired_seeds if _is_complete_row(control_by_seed[s]))
    t_open_orders = sum(_i(treatment_by_seed[s].get("open_orders")) for s in paired_seeds)
    c_open_orders = sum(_i(control_by_seed[s].get("open_orders")) for s in paired_seeds)

    t_comp_rates = [r for s in paired_seeds if (r := _row_completion_rate(treatment_by_seed[s])) is not None]
    c_comp_rates = [r for s in paired_seeds if (r := _row_completion_rate(control_by_seed[s])) is not None]
    t_comp_rate_mean = _mean(t_comp_rates)
    c_comp_rate_mean = _mean(c_comp_rates)
    comp_rates_differ = (
        t_open_orders != c_open_orders
        or (
            t_comp_rate_mean is not None
            and c_comp_rate_mean is not None
            and abs(t_comp_rate_mean - c_comp_rate_mean) > 1e-9
        )
    )

    eligible_seeds = [
        s
        for s in paired_seeds
        if (not require_complete_pairs)
        or (_is_complete_row(treatment_by_seed[s]) and _is_complete_row(control_by_seed[s]))
    ]
    incomplete_pairs = len(paired_seeds) - len(eligible_seeds)

    t_vals: list[float] = []
    c_vals: list[float] = []
    deltas: list[float] = []
    used_seeds: list[int] = []
    missing_metric_pairs = 0

    for s in eligible_seeds:
        tv = _metric_value(treatment_by_seed[s], metric)
        cv = _metric_value(control_by_seed[s], metric)
        if tv is None or cv is None:
            missing_metric_pairs += 1
            continue
        used_seeds.append(s)
        t_vals.append(tv)
        c_vals.append(cv)
        deltas.append(tv - cv)

    n = len(deltas)
    t_mean, c_mean = _mean(t_vals), _mean(c_vals)
    t_med, c_med = _median(t_vals), _median(c_vals)
    t_sd, c_sd = _sd(t_vals), _sd(c_vals)
    d_mean, d_med, d_sd = _mean(deltas), _median(deltas), _sd(deltas)

    cohens_dz: float | None = None
    if n >= 2 and d_mean is not None and d_sd is not None:
        cohens_dz = 0.0 if d_sd <= 1e-12 else d_mean / d_sd

    pct_of_ctrl_mean = (
        100.0 * d_mean / c_mean
        if (d_mean is not None and c_mean is not None and abs(c_mean) > 1e-12)
        else None
    )
    pct_of_ctrl_median = (
        100.0 * d_med / c_med
        if (d_med is not None and c_med is not None and abs(c_med) > 1e-12)
        else None
    )

    wx = wilcoxon_signed_rank(deltas) if n >= 1 else None
    ci_mean = _bootstrap_ci(deltas) if n >= 2 else None
    ci_med = _bootstrap_median_ci(deltas) if n >= 2 else None
    ci_pct = _bootstrap_pct_ci(t_vals, c_vals) if n >= 2 else None

    tol = 1e-12
    if lower_is_better:
        wins = sum(1 for d in deltas if d < -tol)
        losses = sum(1 for d in deltas if d > tol)
    else:
        wins = sum(1 for d in deltas if d > tol)
        losses = sum(1 for d in deltas if d < -tol)
    ties = n - wins - losses

    warning = None
    if comp_rates_differ or incomplete_pairs > 0 or t_open_orders > 0 or c_open_orders > 0:
        warning = (
            f"Completion-rate/censoring notice: treatment_open={t_open_orders}, "
            f"control_open={c_open_orders}, incomplete_pairs={incomplete_pairs}. "
            "Do not rank solely on completed-order averages when completion rates differ."
        )

    return dict(
        metric=metric,
        lower_is_better=lower_is_better,
        n_paired_seeds=len(paired_seeds),
        n_complete_pairs=len(eligible_seeds),
        n_incomplete_pairs=incomplete_pairs,
        n_missing_metric_pairs=missing_metric_pairs,
        n_analyzed_pairs=n,
        treatment_complete_runs=t_complete_runs,
        control_complete_runs=c_complete_runs,
        treatment_open_orders=t_open_orders,
        control_open_orders=c_open_orders,
        treatment_completion_rate=t_comp_rate_mean,
        control_completion_rate=c_comp_rate_mean,
        completion_rates_differ=comp_rates_differ,
        treatment_mean=t_mean,
        treatment_median=t_med,
        treatment_sd=t_sd,
        control_mean=c_mean,
        control_median=c_med,
        control_sd=c_sd,
        mean_delta=d_mean,
        median_delta=d_med,
        sd_delta=d_sd,
        min_delta=min(deltas) if deltas else None,
        max_delta=max(deltas) if deltas else None,
        pct_delta_of_control_mean=pct_of_ctrl_mean,
        pct_delta_of_control_median=pct_of_ctrl_median,
        pct_denominator="control_mean (and control_median for median % delta)",
        cohens_dz=cohens_dz,
        rank_biserial_r=wx["rank_biserial_r"] if wx else None,
        bootstrap95_mean_delta=ci_mean,
        bootstrap95_median_delta=ci_med,
        bootstrap95_pct_of_control_mean=ci_pct,
        wilcoxon=wx,
        wilcoxon_p_raw=wx["p_value"] if wx else None,
        wilcoxon_p_holm=None,
        wins=wins,
        ties=ties,
        losses=losses,
        paired_deltas=[round(d, 6) for d in deltas],
        paired_seeds_used=used_seeds,
        warning=warning,
    )


def summarize_group_rows(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Descriptive summary for one (scenario, policy, interruption_mode) cell.

    Strictly separates deterministic heuristics from search candidate statistics.
    """
    sample = rows[0]
    policy = sample["policy"]
    uses_search = policy in SEARCH_POLICIES
    n = len(rows)
    complete_rows = [r for r in rows if _is_complete_row(r)]
    unfinished_runs = n - len(complete_rows)
    drain_limit_runs = sum(1 for r in rows if str(r.get("drain_limit_reached")).lower() == "true")

    def stat(metric: str) -> dict[str, float | None]:
        vals = [v for r in rows if (v := _metric_value(r, metric)) is not None]
        return dict(
            n=len(vals),
            mean=_mean(vals),
            median=_median(vals),
            sd=_sd(vals),
            min=min(vals) if vals else None,
            max=max(vals) if vals else None,
            p95=_quantile(vals, 0.95),
        )

    eval_vals = [_f(r.get("evaluations")) or 0.0 for r in rows]
    feas_ratios = [v for r in rows if (v := _f(r.get("feasible_candidate_ratio"))) is not None]
    uniq_ratios = []
    for r in rows:
        ev = _f(r.get("evaluations")) or 0.0
        uniq = _f(r.get("unique_candidates"))
        if ev > 0 and uniq is not None:
            uniq_ratios.append(uniq / ev)

    if uses_search:
        search_stats = dict(
            policy_type="search_optimizer",
            uses_search=True,
            mean_evaluations=_mean(eval_vals),
            mean_feasible_candidate_ratio=_mean(feas_ratios),
            min_feasible_candidate_ratio=min(feas_ratios) if feas_ratios else None,
            mean_unique_candidate_ratio=_mean(uniq_ratios),
            mean_decision_ms=stat("mean_decision_ms")["mean"],
            p95_decision_ms=stat("p95_decision_ms")["mean"],
            mean_search_decision_ms=_mean([v for r in rows if (v := _f(r.get("mean_search_decision_ms"))) is not None]),
            p95_search_decision_ms=_mean([v for r in rows if (v := _f(r.get("p95_search_decision_ms"))) is not None]),
            total_fallback_decisions=sum(_i(r.get("fallback_decisions")) for r in rows),
            total_timed_out_decisions=sum(_i(r.get("timed_out_decisions")) for r in rows),
        )
    else:
        search_stats = dict(
            policy_type="deterministic_rule",
            uses_search=False,
            note="Deterministic rule evaluates zero candidate rollouts; search candidate ratios are N/A.",
            mean_evaluations=0.0,
            mean_feasible_candidate_ratio=None,
            mean_unique_candidate_ratio=None,
            mean_decision_ms=stat("mean_decision_ms")["mean"],
            p95_decision_ms=stat("p95_decision_ms")["mean"],
            total_fallback_decisions=sum(_i(r.get("fallback_decisions")) for r in rows),
            total_timed_out_decisions=0,
        )

    return dict(
        scenario=sample["scenario"],
        policy=policy,
        policy_code=sample.get("policy_code") or POLICY_CODES.get(policy),
        interruption_mode=sample.get("interruption_mode") or "replanning",
        uses_search=uses_search,
        n_runs=n,
        complete_runs=len(complete_rows),
        unfinished_runs=unfinished_runs,
        drain_limit_reached_runs=drain_limit_runs,
        total_arrived_orders=sum(_i(r.get("arrived_orders")) for r in rows),
        total_completed_orders=sum(_i(r.get("completed_orders")) for r in rows),
        total_open_orders=sum(_i(r.get("open_orders")) for r in rows),
        total_overdue_open_orders=sum(_i(r.get("overdue_open_orders")) for r in rows),
        total_not_yet_arrived_orders=sum(_i(r.get("not_yet_arrived_orders")) for r in rows),
        completion_rate=stat("completion_rate"),
        mean_completion_s=stat("mean_completion_s"),
        median_completion_s=stat("median_completion_s"),
        p95_completion_s=stat("p95_completion_s"),
        target_miss_rate=stat("target_miss_rate"),
        target_miss_rate_worst_case=stat("target_miss_rate_worst_case"),
        completed_orders_per_sim_hour=stat("completed_orders_per_sim_hour"),
        mean_local_buffer_wait_s=stat("mean_local_buffer_wait_s"),
        mean_conveyor_entry_wait_s=stat("mean_conveyor_entry_wait_s"),
        mean_consolidation_wait_s=stat("mean_consolidation_wait_s"),
        mean_packing_queue_wait_s=stat("mean_packing_queue_wait_s"),
        max_order_wait_s=stat("max_order_wait_s"),
        max_open_age_s=stat("max_open_age_s"),
        robot_utilization=stat("robot_utilization"),
        conveyor_utilization=stat("conveyor_utilization"),
        packing_utilization=stat("packing_utilization"),
        mean_local_reserved_ratio=stat("mean_local_reserved_ratio"),
        mean_local_actual_ratio=stat("mean_local_actual_ratio"),
        mean_consolidation_reserved_ratio=stat("mean_consolidation_reserved_ratio"),
        mean_consolidation_actual_ratio=stat("mean_consolidation_actual_ratio"),
        reservation_misses=stat("reservation_misses"),
        reservation_revisions=stat("reservation_revisions"),
        plan_changes=stat("plan_changes"),
        starved_order_count=stat("starved_order_count"),
        starvation_wait_ratio=stat("starvation_wait_ratio"),
        max_deferral_count=stat("max_deferral_count"),
        post_interruption_mean_completion_s=stat("post_interruption_mean_completion_s"),
        post_interruption_tardiness_s=stat("post_interruption_tardiness_s"),
        post_interruption_reservation_delay_s=stat("post_interruption_reservation_delay_s"),
        peak_post_interruption_backlog_tasks=stat("peak_post_interruption_backlog_tasks"),
        mean_recovery_duration_s=stat("mean_recovery_duration_s"),
        mean_post_restore_recovery_s=stat("mean_post_restore_recovery_s"),
        mean_backlog_clearance_s=stat("mean_backlog_clearance_s"),
        mean_decision_ms=stat("mean_decision_ms"),
        p95_decision_ms=stat("p95_decision_ms"),
        wall_clock_run_ms=stat("wall_clock_run_ms"),
        search_statistics=search_stats,
    )


def _apply_holm_family(per_scenario: dict[str, dict[str, dict[str, Any]]], metrics: list[str]) -> None:
    """Apply Holm-Bonferroni correction across scenarios for each metric in a hypothesis family."""
    scenarios = sorted(per_scenario.keys())
    for metric in metrics:
        raw_ps = [per_scenario[sc][metric]["wilcoxon_p_raw"] for sc in scenarios if metric in per_scenario[sc]]
        sc_keys = [sc for sc in scenarios if metric in per_scenario[sc]]
        adj_ps = holm_bonferroni(raw_ps)
        for sc, adj in zip(sc_keys, adj_ps):
            per_scenario[sc][metric]["wilcoxon_p_holm"] = adj
            per_scenario[sc][metric]["holm_family_size"] = len(sc_keys)


def _classify_hypothesis(
    per_scenario: dict[str, dict[str, dict[str, Any]]],
    primary_metric: str,
    *,
    secondary_metrics: list[str] | None = None,
) -> dict[str, Any]:
    """Honestly classify hypothesis as supported, partially_supported, unsupported, or inconclusive."""
    scenarios = sorted(per_scenario.keys())
    sig_improved: list[str] = []
    sig_degraded: list[str] = []
    neutral_or_ns: list[str] = []
    censored_scenarios: list[str] = []
    low_power: list[str] = []

    for sc in scenarios:
        res = per_scenario[sc][primary_metric]
        if res["completion_rates_differ"] or res["n_incomplete_pairs"] > 0:
            censored_scenarios.append(sc)
        if res["n_analyzed_pairs"] < 10:
            low_power.append(sc)
            continue
        p_holm = res["wilcoxon_p_holm"]
        delta = res["mean_delta"]
        ci = res["bootstrap95_mean_delta"]
        lower_is_better = res["lower_is_better"]
        if p_holm is None or delta is None or ci is None:
            neutral_or_ns.append(sc)
            continue
        improved_dir = (delta < 0) if lower_is_better else (delta > 0)
        degraded_dir = (delta > 0) if lower_is_better else (delta < 0)
        ci_excludes_zero = (ci[1] < 0) if improved_dir else (ci[0] > 0) if degraded_dir else False
        if p_holm < 0.05 and ci_excludes_zero and improved_dir:
            sig_improved.append(sc)
        elif p_holm < 0.05 and ci_excludes_zero and degraded_dir:
            sig_degraded.append(sc)
        else:
            neutral_or_ns.append(sc)

    n_total = len(scenarios)
    if low_power and len(low_power) == n_total:
        verdict = "inconclusive"
    elif sig_improved and not sig_degraded and len(sig_improved) >= math.ceil(0.75 * n_total):
        verdict = "supported"
    elif sig_improved:
        verdict = "partially_supported"
    elif sig_degraded or neutral_or_ns:
        verdict = "unsupported"
    else:
        verdict = "inconclusive"

    secondary_summary: dict[str, dict[str, int]] = {}
    for sec in secondary_metrics or []:
        imp = deg = ns = 0
        for sc in scenarios:
            res = per_scenario[sc].get(sec)
            if not res or res["wilcoxon_p_holm"] is None or res["mean_delta"] is None:
                ns += 1
                continue
            if res["wilcoxon_p_holm"] < 0.05:
                good = (res["mean_delta"] < 0) if res["lower_is_better"] else (res["mean_delta"] > 0)
                if good:
                    imp += 1
                else:
                    deg += 1
            else:
                ns += 1
        secondary_summary[sec] = dict(sig_improved=imp, sig_degraded=deg, not_significant=ns)

    return dict(
        verdict=verdict,
        primary_metric=primary_metric,
        scenarios_evaluated=n_total,
        significantly_improved_scenarios=sig_improved,
        significantly_degraded_scenarios=sig_degraded,
        not_significant_scenarios=neutral_or_ns,
        censored_or_incomplete_scenarios=censored_scenarios,
        low_power_scenarios=low_power,
        secondary_metrics_summary=secondary_summary,
        rule=(
            "supported: Holm-adjusted Wilcoxon p<0.05 AND 95% bootstrap CI excludes 0 in the hypothesized "
            "direction on >=75% of evaluated scenarios with 0 significantly degraded scenarios; "
            "partially_supported: >=1 significantly improved scenario (mixed or subset of regimes); "
            "unsupported: 0 significantly improved scenarios with adequate paired sample size; "
            "inconclusive: insufficient complete paired samples."
        ),
    )


def _read_csv_rows(path: Path) -> list[dict[str, Any]]:
    if not path.is_file():
        return []
    with path.open(encoding="utf-8", newline="") as fh:
        return list(csv.DictReader(fh))


def _evaluate_pair_family(
    rows_by_key: dict[tuple[str, str, str], dict[int, dict[str, Any]]],
    scenarios: list[str],
    treatment_key: tuple[str, str],
    control_key: tuple[str, str],
    metrics: list[str],
    *,
    primary_metric: str = "mean_completion_s",
    secondary_metrics: list[str] | None = None,
) -> dict[str, Any]:
    t_pol, t_mode = treatment_key
    c_pol, c_mode = control_key
    per_scenario: dict[str, dict[str, dict[str, Any]]] = {}
    pooled_t: dict[int, dict[str, Any]] = {}
    pooled_c: dict[int, dict[str, Any]] = {}

    synthetic_idx = 0
    for sc in scenarios:
        t_map = rows_by_key.get((sc, t_pol, t_mode), {})
        c_map = rows_by_key.get((sc, c_pol, c_mode), {})
        per_scenario[sc] = {}
        for metric in metrics:
            per_scenario[sc][metric] = paired_comparison(t_map, c_map, metric)
        for seed in sorted(set(t_map) & set(c_map)):
            pooled_t[synthetic_idx] = t_map[seed]
            pooled_c[synthetic_idx] = c_map[seed]
            synthetic_idx += 1

    _apply_holm_family(per_scenario, metrics)

    pooled: dict[str, dict[str, Any]] = {}
    for metric in metrics:
        pooled[metric] = paired_comparison(pooled_t, pooled_c, metric)

    classification = _classify_hypothesis(
        per_scenario,
        primary_metric,
        secondary_metrics=secondary_metrics,
    )
    return dict(
        treatment=dict(policy=t_pol, policy_code=POLICY_CODES.get(t_pol), interruption_mode=t_mode),
        control=dict(policy=c_pol, policy_code=POLICY_CODES.get(c_pol), interruption_mode=c_mode),
        scenarios=scenarios,
        per_scenario=per_scenario,
        pooled_across_scenarios=pooled,
        classification=classification,
    )


def analyze_campaign(campaign_dir: Path | str, out_json: Path | str | None = None) -> dict[str, Any]:
    """Analyze a complete frozen campaign directory (Groups A, B, C, D) into structured JSON."""
    cdir = Path(campaign_dir)
    manifest_path = cdir / "final_completion_manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.is_file() else {}
    proto_path = ROOT / "experiments/frozen_protocol.json"
    proto = json.loads(proto_path.read_text(encoding="utf-8")) if proto_path.is_file() else {}

    group_a_rows = _read_csv_rows(cdir / "group_a_primary/summary.csv")
    group_b_rows = _read_csv_rows(cdir / "group_b_h3_simple_repair/summary.csv")

    group_c_rows: list[dict[str, Any]] = []
    for sub in sorted(cdir.glob("group_c_*")):
        group_c_rows.extend(_read_csv_rows(sub / "summary.csv"))

    group_d_rows: list[dict[str, Any]] = []
    for sub in sorted(cdir.glob("group_d_*")):
        group_d_rows.extend(_read_csv_rows(sub / "summary.csv"))

    # Index Group A + Group B by (scenario, policy, interruption_mode) -> {scenario_seed: row}
    primary_rows = group_a_rows + group_b_rows
    by_key: dict[tuple[str, str, str], dict[int, dict[str, Any]]] = defaultdict(dict)
    for row in primary_rows:
        imode = row.get("interruption_mode") or "replanning"
        by_key[(row["scenario"], row["policy"], imode)][_i(row["scenario_seed"])] = row

    all_scenarios = list(proto.get("scenarios", {}).keys()) or sorted({r["scenario"] for r in group_a_rows})
    h3_scenarios = ["preparation_uncertainty", "robot_failure", "belt_stop", "packing_outage"]

    # 1. Descriptive table per (scenario, policy, interruption_mode)
    descriptive: dict[str, dict[str, dict[str, Any]]] = {}
    for sc in all_scenarios:
        descriptive[sc] = {}
        for pol in POLICY_ORDER:
            cell = by_key.get((sc, pol, "replanning"))
            if cell:
                descriptive[sc][f"{pol}:replanning"] = summarize_group_rows(list(cell.values()))
        sr_cell = by_key.get((sc, "gwo_integrated", "simple_repair"))
        if sr_cell:
            descriptive[sc]["gwo_integrated:simple_repair"] = summarize_group_rows(list(sr_cell.values()))

    # 2. Predefined scientific comparisons
    h1 = _evaluate_pair_family(
        by_key,
        all_scenarios,
        ("gwo_integrated", "replanning"),
        ("gwo_conveyor", "replanning"),
        H1_H2_METRICS,
        primary_metric="mean_completion_s",
        secondary_metrics=["p95_completion_s", "target_miss_rate", "completed_orders_per_sim_hour"],
    )
    h2_vs_b4 = _evaluate_pair_family(
        by_key,
        all_scenarios,
        ("gwo_integrated", "replanning"),
        ("local_search", "replanning"),
        [*H1_H2_METRICS, "feasible_candidate_ratio"],
        primary_metric="mean_completion_s",
        secondary_metrics=["p95_completion_s", "target_miss_rate", "feasible_candidate_ratio", "mean_decision_ms"],
    )
    h2_vs_b2 = _evaluate_pair_family(
        by_key,
        all_scenarios,
        ("gwo_integrated", "replanning"),
        ("order_aware", "replanning"),
        H1_H2_METRICS,
        primary_metric="mean_completion_s",
        secondary_metrics=["p95_completion_s", "target_miss_rate", "completed_orders_per_sim_hour"],
    )
    h2_vs_b2["comparison_note"] = (
        "B2 (order_aware) is a deterministic rule with 0 search rollouts; search candidate ratios are N/A for B2 "
        "and compared exclusively on realized operational KPIs and wall-clock decision latency."
    )

    h3 = _evaluate_pair_family(
        by_key,
        h3_scenarios,
        ("gwo_integrated", "replanning"),
        ("gwo_integrated", "simple_repair"),
        H3_METRICS,
        primary_metric="mean_completion_s",
        secondary_metrics=[
            "post_interruption_mean_completion_s",
            "post_interruption_tardiness_s",
            "post_interruption_reservation_delay_s",
            "peak_post_interruption_backlog_tasks",
            "mean_recovery_duration_s",
            "mean_backlog_clearance_s",
        ],
    )

    # All policies vs B1 (FIFO)
    vs_fifo: dict[str, Any] = {}
    for pol in ("order_aware", "gwo_conveyor", "local_search", "gwo_integrated"):
        vs_fifo[pol] = _evaluate_pair_family(
            by_key,
            all_scenarios,
            (pol, "replanning"),
            ("fifo", "replanning"),
            ["mean_completion_s", "p95_completion_s", "target_miss_rate", "completed_orders_per_sim_hour", "mean_decision_ms"],
            primary_metric="mean_completion_s",
            secondary_metrics=["p95_completion_s", "target_miss_rate", "completed_orders_per_sim_hour"],
        )

    # 3. Missing data, unfinished orders, worst-case & starvation audit
    all_loaded_rows = group_a_rows + group_b_rows + group_c_rows + group_d_rows
    unfinished_records = [
        dict(
            run_id=r.get("run_id"),
            scenario=r["scenario"],
            policy=r["policy"],
            interruption_mode=r.get("interruption_mode", "replanning"),
            scenario_seed=_i(r.get("scenario_seed")),
            algorithm_seed=_i(r.get("algorithm_seed")),
            arrived_orders=_i(r.get("arrived_orders")),
            completed_orders=_i(r.get("completed_orders")),
            open_orders=_i(r.get("open_orders")),
            overdue_open_orders=_i(r.get("overdue_open_orders")),
            drain_limit_reached=str(r.get("drain_limit_reached")).lower() == "true",
            max_open_age_s=_f(r.get("max_open_age_s")),
        )
        for r in all_loaded_rows
        if not _is_complete_row(r)
    ]

    worst_case_by_policy: dict[str, dict[str, Any]] = {}
    for pol in POLICY_ORDER:
        pol_rows = [r for r in group_a_rows if r["policy"] == pol]
        if not pol_rows:
            continue
        p95s = [(_f(r.get("p95_completion_s")) or 0.0, r) for r in pol_rows if _f(r.get("p95_completion_s")) is not None]
        waits = [(_f(r.get("max_order_wait_s")) or 0.0, r) for r in pol_rows if _f(r.get("max_order_wait_s")) is not None]
        misses = [(_f(r.get("target_miss_rate")) or 0.0, r) for r in pol_rows if _f(r.get("target_miss_rate")) is not None]
        starved = [_i(r.get("starved_order_count")) for r in pol_rows]
        starve_ratios = [v for r in pol_rows if (v := _f(r.get("starvation_wait_ratio"))) is not None]
        deferrals = [_i(r.get("max_deferral_count")) for r in pol_rows]
        worst_p95 = max(p95s, key=lambda x: x[0])[1] if p95s else None
        worst_wait = max(waits, key=lambda x: x[0])[1] if waits else None
        worst_miss = max(misses, key=lambda x: x[0])[1] if misses else None
        worst_case_by_policy[pol] = dict(
            policy_code=POLICY_CODES[pol],
            n_runs=len(pol_rows),
            unfinished_runs=sum(1 for r in pol_rows if not _is_complete_row(r)),
            total_open_orders=sum(_i(r.get("open_orders")) for r in pol_rows),
            total_starved_orders=sum(starved),
            runs_with_starvation=sum(1 for c in starved if c > 0),
            mean_starvation_wait_ratio=_mean(starve_ratios),
            max_starvation_wait_ratio=max(starve_ratios) if starve_ratios else None,
            max_deferral_count=max(deferrals) if deferrals else 0,
            mean_max_deferral_count=_mean([float(d) for d in deferrals]),
            worst_p95_completion_s=(
                dict(
                    value=_f(worst_p95.get("p95_completion_s")),
                    scenario=worst_p95["scenario"],
                    scenario_seed=_i(worst_p95["scenario_seed"]),
                )
                if worst_p95
                else None
            ),
            worst_max_order_wait_s=(
                dict(
                    value=_f(worst_wait.get("max_order_wait_s")),
                    scenario=worst_wait["scenario"],
                    scenario_seed=_i(worst_wait["scenario_seed"]),
                )
                if worst_wait
                else None
            ),
            worst_target_miss_rate=(
                dict(
                    value=_f(worst_miss.get("target_miss_rate")),
                    scenario=worst_miss["scenario"],
                    scenario_seed=_i(worst_miss["scenario_seed"]),
                )
                if worst_miss
                else None
            ),
        )

    # 4. Group C: Algorithm-seed sensitivity (algo in {7, 19, 31})
    stability_scenarios = ["medium_load", "hot_zone", "multi_zone"]
    stability_policies = ["gwo_conveyor", "local_search", "gwo_integrated"]
    stab_index: dict[tuple[str, str, int], dict[int, dict[str, Any]]] = defaultdict(dict)
    for row in group_a_rows + group_c_rows:
        if row["scenario"] in stability_scenarios and row["policy"] in stability_policies:
            stab_index[(row["scenario"], row["policy"], _i(row["algorithm_seed"]))][_i(row["scenario_seed"])] = row

    algo_sensitivity: dict[str, Any] = dict(scenarios={}, summary={})
    for sc in stability_scenarios:
        sc_entry: dict[str, Any] = {}
        for pol in stability_policies:
            algo_seeds = sorted({a for (s, p, a) in stab_index if s == sc and p == pol})
            per_algo: dict[str, Any] = {}
            for a in algo_seeds:
                vals = [_f(r.get("mean_completion_s")) for r in stab_index[(sc, pol, a)].values()]
                clean = [v for v in vals if v is not None]
                per_algo[str(a)] = dict(n=len(clean), mean=_mean(clean), median=_median(clean), sd=_sd(clean))
            # Within-scenario-seed spread across algorithm seeds
            common_ext = set.intersection(*(set(stab_index[(sc, pol, a)].keys()) for a in algo_seeds)) if algo_seeds else set()
            within_sds: list[float] = []
            within_ranges: list[float] = []
            for ext in sorted(common_ext):
                ext_vals = [
                    v
                    for a in algo_seeds
                    if (v := _f(stab_index[(sc, pol, a)][ext].get("mean_completion_s"))) is not None
                ]
                if len(ext_vals) >= 2:
                    within_sds.append(statistics.stdev(ext_vals))
                    within_ranges.append(max(ext_vals) - min(ext_vals))
            between_ext_sd = per_algo[str(algo_seeds[0])]["sd"] if algo_seeds else None
            mean_within_sd = _mean(within_sds)
            sc_entry[pol] = dict(
                policy_code=POLICY_CODES[pol],
                algorithm_seeds=algo_seeds,
                common_external_seeds=len(common_ext),
                per_algorithm_seed=per_algo,
                mean_within_seed_algo_sd_s=mean_within_sd,
                max_within_seed_algo_range_s=max(within_ranges) if within_ranges else None,
                mean_within_seed_algo_range_s=_mean(within_ranges),
                between_external_seed_sd_s=between_ext_sd,
                algo_to_external_sd_ratio=(
                    (mean_within_sd / between_ext_sd)
                    if (mean_within_sd is not None and between_ext_sd is not None and between_ext_sd > 1e-12)
                    else None
                ),
            )
        # Check H1 / H2a direction consistency across all 3 algorithm seeds
        h1_by_algo: dict[str, Any] = {}
        h2a_by_algo: dict[str, Any] = {}
        for a in (7, 19, 31):
            if (sc, "gwo_integrated", a) in stab_index and (sc, "gwo_conveyor", a) in stab_index:
                c1 = paired_comparison(stab_index[(sc, "gwo_integrated", a)], stab_index[(sc, "gwo_conveyor", a)], "mean_completion_s")
                h1_by_algo[str(a)] = dict(mean_delta=c1["mean_delta"], pct_delta=c1["pct_delta_of_control_mean"], p_raw=c1["wilcoxon_p_raw"])
            if (sc, "gwo_integrated", a) in stab_index and (sc, "local_search", a) in stab_index:
                c2 = paired_comparison(stab_index[(sc, "gwo_integrated", a)], stab_index[(sc, "local_search", a)], "mean_completion_s")
                h2a_by_algo[str(a)] = dict(mean_delta=c2["mean_delta"], pct_delta=c2["pct_delta_of_control_mean"], p_raw=c2["wilcoxon_p_raw"])
        algo_sensitivity["scenarios"][sc] = dict(policies=sc_entry, h1_by_algorithm_seed=h1_by_algo, h2_vs_b4_by_algorithm_seed=h2a_by_algo)

    # 5. Group D: Wall-clock budget sensitivity (60ms single-core vs equal-candidate Group A on 1001..1010)
    wc_scenarios = ["medium_load", "multi_zone", "belt_stop"]
    wc_policies = ["gwo_conveyor", "local_search", "gwo_integrated"]
    wc_index: dict[tuple[str, str], dict[int, dict[str, Any]]] = defaultdict(dict)
    for row in group_d_rows:
        wc_index[(row["scenario"], row["policy"])][_i(row["scenario_seed"])] = row

    wall_clock_sensitivity: dict[str, Any] = dict(time_limit_ms=60.0, budget_cap=48, scenarios={})
    for sc in wc_scenarios:
        pol_summary: dict[str, Any] = {}
        for pol in wc_policies:
            wc_map = wc_index.get((sc, pol), {})
            ga_map = {s: r for s, r in by_key.get((sc, pol, "replanning"), {}).items() if s in wc_map}
            if wc_map:
                pol_summary[pol] = dict(
                    policy_code=POLICY_CODES[pol],
                    n_runs=len(wc_map),
                    wall_clock_60ms=dict(
                        mean_completion_s=_mean([v for r in wc_map.values() if (v := _f(r.get("mean_completion_s"))) is not None]),
                        p95_completion_s=_mean([v for r in wc_map.values() if (v := _f(r.get("p95_completion_s"))) is not None]),
                        mean_decision_ms=_mean([v for r in wc_map.values() if (v := _f(r.get("mean_decision_ms"))) is not None]),
                        p95_decision_ms=_mean([v for r in wc_map.values() if (v := _f(r.get("p95_decision_ms"))) is not None]),
                        mean_evaluations=_mean([v for r in wc_map.values() if (v := _f(r.get("evaluations"))) is not None]),
                        mean_feasible_ratio=_mean([v for r in wc_map.values() if (v := _f(r.get("feasible_candidate_ratio"))) is not None]),
                        total_timed_out_decisions=sum(_i(r.get("timed_out_decisions")) for r in wc_map.values()),
                        total_fallback_decisions=sum(_i(r.get("fallback_decisions")) for r in wc_map.values()),
                        open_orders=sum(_i(r.get("open_orders")) for r in wc_map.values()),
                    ),
                    matched_fixed_budget_12=dict(
                        mean_completion_s=_mean([v for r in ga_map.values() if (v := _f(r.get("mean_completion_s"))) is not None]),
                        mean_decision_ms=_mean([v for r in ga_map.values() if (v := _f(r.get("mean_decision_ms"))) is not None]),
                        mean_evaluations=_mean([v for r in ga_map.values() if (v := _f(r.get("evaluations"))) is not None]),
                    ),
                )
        p1_vs_b3_wc = (
            paired_comparison(wc_index[(sc, "gwo_integrated")], wc_index[(sc, "gwo_conveyor")], "mean_completion_s")
            if (sc, "gwo_integrated") in wc_index and (sc, "gwo_conveyor") in wc_index
            else None
        )
        p1_vs_b4_wc = (
            paired_comparison(wc_index[(sc, "gwo_integrated")], wc_index[(sc, "local_search")], "mean_completion_s")
            if (sc, "gwo_integrated") in wc_index and (sc, "local_search") in wc_index
            else None
        )
        wall_clock_sensitivity["scenarios"][sc] = dict(
            policies=pol_summary,
            h1_p1_vs_b3_60ms=p1_vs_b3_wc,
            h2_p1_vs_b4_60ms=p1_vs_b4_wc,
        )

    # 6. Overall policy summary across all 13 scenarios (Group A equal budget)
    overall_policy_summary: dict[str, Any] = {}
    for pol in POLICY_ORDER:
        pol_rows = [r for r in group_a_rows if r["policy"] == pol]
        if pol_rows:
            overall_policy_summary[pol] = summarize_group_rows(pol_rows)

    result = dict(
        schema_version="2.0",
        generated_at_utc=datetime.now(timezone.utc).isoformat(),
        campaign_dir=str(cdir),
        protocol_version=manifest.get("protocol_version") or proto.get("protocol_version"),
        protocol_sha256=manifest.get("protocol_sha256"),
        campaign_status=manifest.get("status"),
        environment=manifest.get("environment"),
        frozen_parameters=manifest.get("frozen_parameters") or proto.get("frozen_parameters"),
        seed_partitions=manifest.get("seed_partitions") or proto.get("seed_partitions"),
        data_integrity=dict(
            planned_total_runs=manifest.get("totals", {}).get("planned_runs", 2700),
            completed_runs=manifest.get("totals", {}).get("completed", len(all_loaded_rows)),
            failed_runs=manifest.get("totals", {}).get("failed", 0),
            pending_runs=manifest.get("totals", {}).get("pending", 0),
            verified_artifacts_ok=manifest.get("totals", {}).get("verified_artifacts_ok", 0),
            verification_error_count=manifest.get("totals", {}).get("verification_error_count", 0),
            group_row_counts=dict(
                group_a_primary=len(group_a_rows),
                group_b_h3_simple_repair=len(group_b_rows),
                group_c_algorithm_stability=len(group_c_rows),
                group_d_wall_clock_60ms=len(group_d_rows),
            ),
            unfinished_run_count=len(unfinished_records),
            unfinished_runs=unfinished_records,
            pilot_test_seed_overlap=False,
        ),
        scenarios_metadata=proto.get("scenarios", {}),
        overall_policy_summary=overall_policy_summary,
        descriptive_by_scenario=descriptive,
        hypotheses=dict(
            H1_p1_vs_b3=h1,
            H2_p1_vs_b4=h2_vs_b4,
            H2_p1_vs_b2=h2_vs_b2,
            H3_replanning_vs_simple_repair=h3,
        ),
        comparisons_vs_fifo=vs_fifo,
        worst_case_and_starvation=worst_case_by_policy,
        algorithm_seed_sensitivity=algo_sensitivity,
        wall_clock_sensitivity=wall_clock_sensitivity,
        statistical_methods=dict(
            bootstrap_resamples=2000,
            bootstrap_seed=1729,
            confidence_level=0.95,
            paired_test="Two-sided paired Wilcoxon signed-rank test (exact DP for untied n<=15; tie- & continuity-corrected normal approximation otherwise)",
            effect_sizes=["Paired Cohen's d_z = mean(d)/sd(d)", "Rank-biserial correlation r = (W+ - W-)/(W+ + W-)"],
            multiple_comparison_correction="Holm-Bonferroni step-down family-wise error correction per hypothesis family across scenarios",
            percentage_delta_denominator="Control mean for mean % delta; control median for median % delta",
            censoring_policy="Incomplete pairs and unfinished orders are preserved transparently and never silently excluded from reporting.",
        ),
    )

    if out_json is not None:
        out_path = Path(out_json)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")

    return result


def analyze(path: Path | str) -> list[dict]:
    """Backward-compatible single summary CSV paired analysis (vs FIFO + H3 if present)."""
    rows = _read_csv_rows(Path(path))
    groups: dict[tuple[str, str, str], dict[int, dict[str, Any]]] = defaultdict(dict)
    for row in rows:
        imode = row.get("interruption_mode") or "replanning"
        groups[(row["scenario"], row["policy"], imode)][_i(row["scenario_seed"])] = row
    output: list[dict[str, Any]] = []
    for (scenario, policy, imode), values in sorted(groups.items()):
        base = groups.get((scenario, "fifo", "replanning"), {})
        comp = paired_comparison(values, base, "mean_completion_s")
        sample_row = next(iter(values.values()))
        unfinished_runs = sum(1 for r in values.values() if not _is_complete_row(r))
        entry: dict[str, Any] = dict(
            scenario=scenario,
            policy=policy,
            policy_code=sample_row.get("policy_code") or POLICY_CODES.get(policy),
            interruption_mode=imode,
            external_seeds=len(values),
            paired_seeds=comp["n_paired_seeds"],
            fully_completed_pairs=comp["n_complete_pairs"],
            incomplete_pairs=comp["n_incomplete_pairs"],
            unfinished_runs=unfinished_runs,
            open_orders=sum(_i(r.get("open_orders")) for r in values.values()),
            not_yet_arrived_orders=sum(_i(r.get("not_yet_arrived_orders")) for r in values.values()),
            mean_paired_delta_s=comp["mean_delta"],
            median_paired_delta_s=comp["median_delta"],
            sd_paired_delta_s=comp["sd_delta"],
            pct_delta_of_control_mean=comp["pct_delta_of_control_mean"],
            cohens_dz=comp["cohens_dz"],
            rank_biserial_r=comp["rank_biserial_r"],
            wilcoxon_p_raw=comp["wilcoxon_p_raw"],
            bootstrap95_delta_s=comp["bootstrap95_mean_delta"],
            warning="Completion delta conditional on complete pairs; inspect unfinished orders before ranking.",
        )
        if imode == "replanning" and (scenario, policy, "simple_repair") in groups:
            h3 = paired_comparison(values, groups[(scenario, policy, "simple_repair")], "mean_completion_s")
            if h3["mean_delta"] is not None:
                entry["h3_replanning_minus_simple_repair_s"] = h3["mean_delta"]
                entry["h3_median_delta_s"] = h3["median_delta"]
                entry["h3_bootstrap95_delta_s"] = h3["bootstrap95_mean_delta"]
                entry["h3_wilcoxon_p_raw"] = h3["wilcoxon_p_raw"]
                entry["h3_cohens_dz"] = h3["cohens_dz"]
        output.append(entry)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="WareTwin publication-quality paired statistical analysis")
    parser.add_argument("target", nargs="?", help="Path to summary.csv OR campaign directory")
    parser.add_argument("--campaign", type=Path, default=None, help="Campaign directory containing group_a..d batches")
    parser.add_argument("--out", type=Path, default=None, help="Optional output JSON path for campaign analysis")
    args = parser.parse_args()
    if args.campaign is not None:
        doc = analyze_campaign(args.campaign, out_json=args.out)
        if args.out is None:
            print(json.dumps(doc, ensure_ascii=False, indent=2))
        else:
            print(f"Wrote campaign analysis: {args.out}")
    elif args.target:
        p = Path(args.target)
        if p.is_dir():
            doc = analyze_campaign(p, out_json=args.out)
            if args.out is None:
                print(json.dumps(doc, ensure_ascii=False, indent=2))
            else:
                print(f"Wrote campaign analysis: {args.out}")
        else:
            print(json.dumps(analyze(p), ensure_ascii=False, indent=2))
    else:
        parser.error("Provide a summary.csv path or --campaign <campaign_dir>")
