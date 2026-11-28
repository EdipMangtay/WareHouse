"""Generate all 10 publication-quality vector SVG figures from verified WareTwin campaign artifacts.

Pure Python standard library (zero external plotting dependencies).
Every figure is rendered directly from measured `final_analysis.json` and raw run traces
(`samples.jsonl`, `decisions.jsonl`, `interruptions.json`) with zero fabricated values.
"""
from __future__ import annotations
import argparse
from collections import defaultdict
import json
import math
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]

POLICY_ORDER = ["fifo", "order_aware", "gwo_conveyor", "local_search", "gwo_integrated"]
POLICY_LABELS = {
    "fifo": "B1 FIFO",
    "order_aware": "B2 Order-Oriented",
    "gwo_conveyor": "B3 GWO-Conv",
    "local_search": "B4 Local Search",
    "gwo_integrated": "P1 Integrated GWO",
    "gwo_integrated:simple_repair": "P1 Simple Repair",
}
POLICY_COLORS = {
    "fifo": "#64748b",
    "order_aware": "#0284c7",
    "gwo_conveyor": "#d97706",
    "local_search": "#7c3aed",
    "gwo_integrated": "#0f766e",
    "gwo_integrated:simple_repair": "#dc2626",
}
SCENARIO_SHORT = {
    "low_load": "Low",
    "medium_load": "Medium",
    "near_capacity": "Near-Cap",
    "balanced": "Balanced",
    "hot_zone": "Hot-Zone",
    "single_zone_orders": "1-Zone",
    "multi_zone": "Multi-Zone",
    "limited_buffer": "Lim-Buf",
    "slow_packing": "Slow-Pack",
    "preparation_uncertainty": "Prep-Unc",
    "robot_failure": "Robot-Fail",
    "belt_stop": "Belt-Stop",
    "packing_outage": "Pack-Out",
}
FONT = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif"


def _esc(text: Any) -> str:
    return escape(str(text))


def _svg_doc(width: int, height: int, body: list[str], title: str, subtitle: str) -> str:
    header = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}">',
        f'<style>text{{font-family:{FONT};fill:#162d35}}.title{{font-size:17px;font-weight:700}}.sub{{font-size:11.5px;fill:#4d6770}}.axis{{font-size:10.5px;fill:#3b555e}}.label{{font-size:10px;fill:#162d35}}.small{{font-size:9px;fill:#567079}}.legend{{font-size:10.5px;font-weight:600}}</style>',
        f'<rect x="0" y="0" width="{width}" height="{height}" fill="#ffffff" rx="6"/>',
        f'<rect x="0.5" y="0.5" width="{width - 1}" height="{height - 1}" fill="none" stroke="#dbe5e7" rx="6"/>',
        f'<text x="28" y="32" class="title">{_esc(title)}</text>',
        f'<text x="28" y="50" class="sub">{_esc(subtitle)}</text>',
    ]
    return "\n".join(header + body + ["</svg>\n"])


def _nice_max(val: float, pad: float = 1.12) -> float:
    if val <= 0:
        return 1.0
    raw = val * pad
    mag = 10 ** math.floor(math.log10(raw))
    for mult in (1.0, 1.2, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 6.0, 8.0, 10.0):
        if mult * mag >= raw:
            return mult * mag
    return raw


def _grouped_scenario_bars(
    analysis: dict[str, Any],
    *,
    metric: str,
    title: str,
    subtitle: str,
    y_label: str,
    scale: float = 1.0,
    digits: int = 1,
    show_sd: bool = False,
) -> str:
    desc = analysis.get("descriptive_by_scenario", {})
    scenarios = [s for s in SCENARIO_SHORT if s in desc] or sorted(desc.keys())
    w, h = 1180, 500
    ml, mr, mt, mb = 72, 28, 96, 86
    pw, ph = w - ml - mr, h - mt - mb

    values: list[float] = []
    for sc in scenarios:
        for pol in POLICY_ORDER:
            cell = desc.get(sc, {}).get(f"{pol}:replanning")
            if not cell:
                continue
            m = cell.get(metric, {}).get("mean")
            sd = cell.get(metric, {}).get("sd") if show_sd else 0.0
            if m is not None:
                values.append((m + (sd or 0.0)) * scale)
    y_max = _nice_max(max(values, default=1.0), 1.15)

    body: list[str] = []
    # Legend
    lx = ml
    for pol in POLICY_ORDER:
        body.append(f'<rect x="{lx}" y="66" width="12" height="12" rx="2" fill="{POLICY_COLORS[pol]}"/>')
        body.append(f'<text x="{lx + 17}" y="76" class="legend">{_esc(POLICY_LABELS[pol])}</text>')
        lx += 150

    # Gridlines
    ticks = 5
    for i in range(ticks + 1):
        yv = y_max * i / ticks
        y = mt + ph - (yv / y_max) * ph
        body.append(f'<line x1="{ml}" y1="{y:.1f}" x2="{ml + pw}" y2="{y:.1f}" stroke="#e7eef0" stroke-width="1"/>')
        body.append(f'<text x="{ml - 8}" y="{y + 3.5:.1f}" text-anchor="end" class="axis">{yv:.{digits}f}</text>')

    body.append(f'<line x1="{ml}" y1="{mt}" x2="{ml}" y2="{mt + ph}" stroke="#89a1a8" stroke-width="1.2"/>')
    body.append(f'<line x1="{ml}" y1="{mt + ph}" x2="{ml + pw}" y2="{mt + ph}" stroke="#89a1a8" stroke-width="1.2"/>')
    body.append(f'<text x="20" y="{mt + ph / 2:.1f}" text-anchor="middle" transform="rotate(-90 20 {mt + ph / 2:.1f})" class="axis">{_esc(y_label)}</text>')

    # Regime separators (workload | structure | capacity | uncertainty)
    group_breaks = [3, 7, 9]
    group_w = pw / max(1, len(scenarios))
    for br in group_breaks:
        if br < len(scenarios):
            bx = ml + br * group_w
            body.append(f'<line x1="{bx:.1f}" y1="{mt}" x2="{bx:.1f}" y2="{mt + ph + 32}" stroke="#cad8dc" stroke-dasharray="4,3"/>')

    bar_pad = 10
    inner_w = max(10.0, group_w - bar_pad)
    bar_w = inner_w / len(POLICY_ORDER)
    for idx, sc in enumerate(scenarios):
        gx = ml + idx * group_w + bar_pad / 2.0
        for pidx, pol in enumerate(POLICY_ORDER):
            cell = desc.get(sc, {}).get(f"{pol}:replanning")
            if not cell:
                continue
            mean_v = cell.get(metric, {}).get("mean")
            sd_v = cell.get(metric, {}).get("sd")
            if mean_v is None:
                continue
            val = mean_v * scale
            bh = max(0.5, (val / y_max) * ph)
            x = gx + pidx * bar_w
            y = mt + ph - bh
            body.append(f'<rect x="{x + 0.8:.1f}" y="{y:.1f}" width="{max(2.0, bar_w - 1.6):.1f}" height="{bh:.1f}" rx="2" fill="{POLICY_COLORS[pol]}" opacity="0.92"/>')
            if show_sd and sd_v is not None and sd_v > 0:
                lo_y = min(mt + ph, mt + ph - max(0.0, (mean_v - sd_v) * scale) / y_max * ph)
                hi_y = max(mt, mt + ph - ((mean_v + sd_v) * scale) / y_max * ph)
                cx = x + bar_w / 2.0
                body.append(f'<line x1="{cx:.1f}" y1="{hi_y:.1f}" x2="{cx:.1f}" y2="{lo_y:.1f}" stroke="#1e293b" stroke-width="1"/>')
                body.append(f'<line x1="{cx - 2.5:.1f}" y1="{hi_y:.1f}" x2="{cx + 2.5:.1f}" y2="{hi_y:.1f}" stroke="#1e293b" stroke-width="1"/>')
                body.append(f'<line x1="{cx - 2.5:.1f}" y1="{lo_y:.1f}" x2="{cx + 2.5:.1f}" y2="{lo_y:.1f}" stroke="#1e293b" stroke-width="1"/>')
        cx_lbl = ml + (idx + 0.5) * group_w
        body.append(f'<text x="{cx_lbl:.1f}" y="{mt + ph + 18}" text-anchor="middle" class="label">{_esc(SCENARIO_SHORT.get(sc, sc))}</text>')

    # Group footers
    regime_labels = [(0, 3, "Workload Ladder"), (3, 7, "Zone & Order Structure"), (7, 9, "Capacity"), (9, len(scenarios), "Uncertainty & Interruptions")]
    for start_i, end_i, rlabel in regime_labels:
        if start_i < len(scenarios):
            rx = ml + ((start_i + min(end_i, len(scenarios))) / 2.0) * group_w
            body.append(f'<text x="{rx:.1f}" y="{mt + ph + 44}" text-anchor="middle" class="small">{_esc(rlabel)}</text>')

    return _svg_doc(w, h, body, title, subtitle)


def _read_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.is_file():
        return []
    out: list[dict[str, Any]] = []
    with path.open(encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                out.append(json.loads(line))
    return out


def _average_sample_series(
    batch_dir: Path,
    scenario: str,
    policy: str,
    imode: str,
    field: str,
    *,
    bin_s: float = 5.0,
    max_seeds: int = 30,
) -> list[tuple[float, float]]:
    suffix = "" if imode == "replanning" else f"-{imode}"
    bins: dict[int, list[float]] = defaultdict(list)
    used = 0
    for run_dir in sorted(batch_dir.glob(f"{scenario}-*-{policy}{suffix}")):
        if used >= max_seeds:
            break
        sfile = run_dir / "samples.jsonl"
        if not sfile.is_file():
            continue
        used += 1
        for row in _read_jsonl(sfile):
            t = float(row.get("time_s", 0.0))
            if field == "backlog_tasks":
                val = float(row.get("task_queue", 0)) + float(row.get("local_occupancy", 0))
            else:
                val = float(row.get(field, 0.0))
            b = int(t // bin_s)
            bins[b].append(val)
    return [(b * bin_s, sum(vs) / len(vs)) for b, vs in sorted(bins.items()) if vs]


def _fig05_buffer_occupancy(campaign_dir: Path) -> str:
    w, h = 1140, 560
    ga = campaign_dir / "group_a_primary"
    policies = ["fifo", "gwo_conveyor", "local_search", "gwo_integrated"]
    panels = [
        ("limited_buffer", "Local Buffer Occupancy — Limited Buffer (Reserved vs Actual)"),
        ("multi_zone", "Consolidation Occupancy — Multi-Zone (Reserved vs Actual)"),
    ]
    body: list[str] = []
    # Legend
    lx = 68
    for pol in policies:
        body.append(f'<line x1="{lx}" y1="72" x2="{lx + 20}" y2="72" stroke="{POLICY_COLORS[pol]}" stroke-width="2.5"/>')
        body.append(f'<text x="{lx + 26}" y="76" class="legend">{_esc(POLICY_LABELS[pol])} (Reserved)</text>')
        lx += 205
    body.append(f'<line x1="{lx}" y1="72" x2="{lx + 22}" y2="72" stroke="#1e293b" stroke-width="2" stroke-dasharray="4,3"/>')
    body.append(f'<text x="{lx + 28}" y="76" class="legend">Dashed = Actual Physical Occupancy</text>')

    for pidx, (sc, ptitle) in enumerate(panels):
        mt = 104 + pidx * 224
        ml, pw, ph = 68, 1040, 162
        res_field = "local_reserved" if pidx == 0 else "consolidation_reserved"
        act_field = "local_occupancy" if pidx == 0 else "consolidation_occupancy"

        res_series = {p: _average_sample_series(ga, sc, p, "replanning", res_field, bin_s=5.0) for p in policies}
        act_series = {p: _average_sample_series(ga, sc, p, "replanning", act_field, bin_s=5.0) for p in policies}
        all_pts = [pt for s in (*res_series.values(), *act_series.values()) for pt in s]
        max_t = max((pt[0] for pt in all_pts), default=300.0)
        max_y = _nice_max(max((pt[1] for pt in all_pts), default=1.0), 1.15)

        body.append(f'<text x="{ml}" y="{mt - 8}" class="legend">{_esc(ptitle)}</text>')
        for k in range(5):
            yv = max_y * k / 4.0
            y = mt + ph - (yv / max_y) * ph
            body.append(f'<line x1="{ml}" y1="{y:.1f}" x2="{ml + pw}" y2="{y:.1f}" stroke="#e7eef0"/>')
            body.append(f'<text x="{ml - 8}" y="{y + 3.5:.1f}" text-anchor="end" class="axis">{yv:.1f}</text>')
        for k in range(7):
            tv = max_t * k / 6.0
            x = ml + (tv / max(max_t, 1.0)) * pw
            body.append(f'<line x1="{x:.1f}" y1="{mt}" x2="{x:.1f}" y2="{mt + ph}" stroke="#f1f5f6"/>')
            body.append(f'<text x="{x:.1f}" y="{mt + ph + 16}" text-anchor="middle" class="axis">{tv:.0f}s</text>')
        body.append(f'<rect x="{ml}" y="{mt}" width="{pw}" height="{ph}" fill="none" stroke="#89a1a8"/>')

        for pol in policies:
            for pts, dash in ((res_series[pol], ""), (act_series[pol], ' stroke-dasharray="5,3"')):
                if len(pts) < 2:
                    continue
                d = " ".join(
                    f"{ml + (t / max(max_t, 1.0)) * pw:.1f},{mt + ph - (v / max_y) * ph:.1f}"
                    for t, v in pts
                )
                body.append(f'<polyline fill="none" stroke="{POLICY_COLORS[pol]}" stroke-width="{2.2 if not dash else 1.5}"{dash} points="{d}"/>')

    return _svg_doc(
        w,
        h,
        body,
        "Figure 5. Buffer Occupancy Over Time (Reserved vs Actual)",
        "Mean slot trajectories averaged across 30 evaluation seeds from raw samples.jsonl traces (5 s bins).",
    )


def _fig06_convergence(campaign_dir: Path) -> str:
    w, h = 1140, 440
    ga = campaign_dir / "group_a_primary"
    scenarios = ["medium_load", "hot_zone", "multi_zone"]
    gwo_policies = ["gwo_conveyor", "gwo_integrated"]
    body: list[str] = []

    lx = 62
    for pol in gwo_policies:
        body.append(f'<line x1="{lx}" y1="72" x2="{lx + 22}" y2="72" stroke="{POLICY_COLORS[pol]}" stroke-width="2.6"/>')
        body.append(f'<text x="{lx + 28}" y="76" class="legend">{_esc(POLICY_LABELS[pol])} (Alpha Best J)</text>')
        lx += 245
    body.append(f'<line x1="{lx}" y1="72" x2="{lx + 22}" y2="72" stroke="#475569" stroke-width="1.8" stroke-dasharray="4,3"/>')
    body.append(f'<text x="{lx + 28}" y="76" class="legend">Dashed = Generation Population Mean J</text>')

    pw, ph = 310, 265
    mt = 112
    for sidx, sc in enumerate(scenarios):
        ml = 62 + sidx * 365
        best_by_pol: dict[str, dict[int, list[float]]] = {p: defaultdict(list) for p in gwo_policies}
        mean_by_pol: dict[str, dict[int, list[float]]] = {p: defaultdict(list) for p in gwo_policies}

        for pol in gwo_policies:
            for rdir in sorted(ga.glob(f"{sc}-*-{pol}")):
                for dec in _read_jsonl(rdir / "decisions.jsonl"):
                    conv = dec.get("convergence") or []
                    if len(conv) < 2:
                        continue
                    g0 = conv[0].get("best_score")
                    if g0 is None or g0 <= 0:
                        continue
                    for rec in conv:
                        g = int(rec.get("generation", 0))
                        bs = rec.get("best_score")
                        gm = rec.get("generation_mean_score")
                        if bs is not None:
                            best_by_pol[pol][g].append(100.0 * (bs - g0) / g0)
                        if gm is not None:
                            mean_by_pol[pol][g].append(100.0 * (gm - g0) / g0)

        gens = sorted({g for p in gwo_policies for g in best_by_pol[p]})
        all_vals = [
            sum(vs) / len(vs)
            for dmap in (best_by_pol, mean_by_pol)
            for p in gwo_policies
            for vs in dmap[p].values()
            if vs
        ]
        ymin = min(all_vals, default=-2.0) - 0.5
        ymax = max(all_vals, default=2.0) + 0.5
        if ymax - ymin < 1e-6:
            ymin, ymax = -1.0, 1.0

        body.append(f'<text x="{ml + pw / 2:.1f}" y="{mt - 10}" text-anchor="middle" class="legend">{_esc(SCENARIO_SHORT.get(sc, sc))} (n=30 seeds)</text>')
        for k in range(5):
            yv = ymin + (ymax - ymin) * k / 4.0
            y = mt + ph - ((yv - ymin) / (ymax - ymin)) * ph
            body.append(f'<line x1="{ml}" y1="{y:.1f}" x2="{ml + pw}" y2="{y:.1f}" stroke="#e7eef0"/>')
            body.append(f'<text x="{ml - 6}" y="{y + 3.5:.1f}" text-anchor="end" class="axis">{yv:+.1f}%</text>')
        # zero reference
        if ymin <= 0 <= ymax:
            zy = mt + ph - ((0.0 - ymin) / (ymax - ymin)) * ph
            body.append(f'<line x1="{ml}" y1="{zy:.1f}" x2="{ml + pw}" y2="{zy:.1f}" stroke="#94a3b8" stroke-dasharray="3,3"/>')
        body.append(f'<rect x="{ml}" y="{mt}" width="{pw}" height="{ph}" fill="none" stroke="#89a1a8"/>')

        max_g = max(gens, default=1)
        for g in gens:
            gx = ml + (g / max(max_g, 1)) * pw
            body.append(f'<text x="{gx:.1f}" y="{mt + ph + 16}" text-anchor="middle" class="axis">G{g}</text>')

        for pol in gwo_policies:
            for dmap, dash in ((best_by_pol[pol], ""), (mean_by_pol[pol], ' stroke-dasharray="4,3"')):
                pts = [(g, sum(dmap[g]) / len(dmap[g])) for g in gens if dmap.get(g)]
                if len(pts) < 2:
                    continue
                poly = " ".join(
                    f"{ml + (g / max(max_g, 1)) * pw:.1f},{mt + ph - ((v - ymin) / (ymax - ymin)) * ph:.1f}"
                    for g, v in pts
                )
                body.append(f'<polyline fill="none" stroke="{POLICY_COLORS[pol]}" stroke-width="{2.4 if not dash else 1.5}"{dash} points="{poly}"/>')
                for g, v in pts:
                    cx = ml + (g / max(max_g, 1)) * pw
                    cy = mt + ph - ((v - ymin) / (ymax - ymin)) * ph
                    body.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="3.2" fill="{POLICY_COLORS[pol]}"/>')
        body.append(f'<text x="{ml + pw / 2:.1f}" y="{mt + ph + 36}" text-anchor="middle" class="small">GWO Generation (Pop=4, Budget=12)</text>')

    body.append(f'<text x="18" y="{mt + ph / 2:.1f}" text-anchor="middle" transform="rotate(-90 18 {mt + ph / 2:.1f})" class="axis">% Change vs Gen-0 Alpha J(X,t)</text>')
    return _svg_doc(
        w,
        h,
        body,
        "Figure 6. GWO Optimization Convergence Across Generations",
        "Relative change in Equation 1 predicted objective J(X,t) vs generation-0 alpha from raw decisions.jsonl across 30 seeds.",
    )


def _fig07_compute_vs_quality(analysis: dict[str, Any]) -> str:
    w, h = 1140, 480
    overall = analysis.get("overall_policy_summary", {})
    wc = analysis.get("wall_clock_sensitivity", {}).get("scenarios", {})
    body: list[str] = []

    # Left panel: Log10 decision ms vs Mean completion time (Group A overall 13 scenarios)
    ml, mt, pw, ph = 74, 100, 470, 300
    body.append(f'<text x="{ml + pw / 2:.1f}" y="{mt - 14}" text-anchor="middle" class="legend">A. Equal Candidate Budget (Group A, 13 Scenarios × 30 Seeds)</text>')
    pts = []
    for pol in POLICY_ORDER:
        cell = overall.get(pol)
        if not cell:
            continue
        ms = cell.get("mean_decision_ms", {}).get("mean")
        comp = cell.get("mean_completion_s", {}).get("mean")
        if ms is not None and comp is not None:
            pts.append((pol, max(0.05, ms), comp))
    xs = [math.log10(p[1]) for p in pts]
    ys = [p[2] for p in pts]
    xmin, xmax = min(xs, default=-1.0) - 0.3, max(xs, default=2.0) + 0.35
    ymin, ymax = min(ys, default=50.0) * 0.92, max(ys, default=150.0) * 1.06
    if ymax - ymin < 1e-6:
        ymin, ymax = 0.0, 100.0

    for k in range(5):
        yv = ymin + (ymax - ymin) * k / 4.0
        y = mt + ph - ((yv - ymin) / (ymax - ymin)) * ph
        body.append(f'<line x1="{ml}" y1="{y:.1f}" x2="{ml + pw}" y2="{y:.1f}" stroke="#e7eef0"/>')
        body.append(f'<text x="{ml - 8}" y="{y + 3.5:.1f}" text-anchor="end" class="axis">{yv:.1f}s</text>')
    for tick_ms in (0.1, 1.0, 10.0, 50.0, 100.0):
        lx_v = math.log10(tick_ms)
        if xmin <= lx_v <= xmax:
            x = ml + ((lx_v - xmin) / (xmax - xmin)) * pw
            body.append(f'<line x1="{x:.1f}" y1="{mt}" x2="{x:.1f}" y2="{mt + ph}" stroke="#eef3f4"/>')
            body.append(f'<text x="{x:.1f}" y="{mt + ph + 16}" text-anchor="middle" class="axis">{tick_ms:g} ms</text>')
    body.append(f'<rect x="{ml}" y="{mt}" width="{pw}" height="{ph}" fill="none" stroke="#89a1a8"/>')
    body.append(f'<text x="{ml + pw / 2:.1f}" y="{mt + ph + 38}" text-anchor="middle" class="axis">Mean Decision Wall-Clock Latency (ms, log scale)</text>')
    body.append(f'<text x="20" y="{mt + ph / 2:.1f}" text-anchor="middle" transform="rotate(-90 20 {mt + ph / 2:.1f})" class="axis">Mean Order Completion Time (s)</text>')

    for idx, (pol, ms, comp) in enumerate(pts):
        x = ml + ((math.log10(ms) - xmin) / (xmax - xmin)) * pw
        y = mt + ph - ((comp - ymin) / (ymax - ymin)) * ph
        body.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="7.5" fill="{POLICY_COLORS[pol]}" stroke="#ffffff" stroke-width="1.5"/>')
        dy = -12 if idx % 2 == 0 else 18
        body.append(f'<text x="{x:.1f}" y="{y + dy:.1f}" text-anchor="middle" class="label">{_esc(POLICY_LABELS[pol])} ({ms:.1f}ms, {comp:.1f}s)</text>')

    # Right panel: Group D 60ms Wall-Clock Sensitivity vs Group A Fixed B=12
    ml2, pw2 = 620, 490
    body.append(f'<text x="{ml2 + pw2 / 2:.1f}" y="{mt - 14}" text-anchor="middle" class="legend">B. Equal 60 ms Single-Core Wall-Clock Cap (Group D, 10 Seeds)</text>')
    wc_scenarios = [s for s in ("medium_load", "multi_zone", "belt_stop") if s in wc]
    wc_pols = ["gwo_conveyor", "local_search", "gwo_integrated"]
    bars = []
    for sc in wc_scenarios:
        for pol in wc_pols:
            entry = wc[sc].get("policies", {}).get(pol)
            if entry:
                bars.append((sc, pol, entry["wall_clock_60ms"]["mean_completion_s"], entry["matched_fixed_budget_12"]["mean_completion_s"], entry["wall_clock_60ms"]["mean_evaluations"]))
    max_b = _nice_max(max((v for b in bars for v in (b[2] or 0, b[3] or 0)), default=1.0), 1.15)
    for k in range(5):
        yv = max_b * k / 4.0
        y = mt + ph - (yv / max_b) * ph
        body.append(f'<line x1="{ml2}" y1="{y:.1f}" x2="{ml2 + pw2}" y2="{y:.1f}" stroke="#e7eef0"/>')
        body.append(f'<text x="{ml2 - 8}" y="{y + 3.5:.1f}" text-anchor="end" class="axis">{yv:.0f}s</text>')
    body.append(f'<rect x="{ml2}" y="{mt}" width="{pw2}" height="{ph}" fill="none" stroke="#89a1a8"/>')
    if wc_scenarios:
        gw = pw2 / len(wc_scenarios)
        for sidx, sc in enumerate(wc_scenarios):
            gx = ml2 + sidx * gw + 12
            sub_w = (gw - 24) / len(wc_pols)
            for pidx, pol in enumerate(wc_pols):
                entry = wc[sc].get("policies", {}).get(pol)
                if not entry:
                    continue
                v60 = entry["wall_clock_60ms"]["mean_completion_s"] or 0.0
                v12 = entry["matched_fixed_budget_12"]["mean_completion_s"] or 0.0
                ev60 = entry["wall_clock_60ms"]["mean_evaluations"] or 0.0
                x = gx + pidx * sub_w
                bw = sub_w * 0.42
                h12 = (v12 / max_b) * ph
                h60 = (v60 / max_b) * ph
                body.append(f'<rect x="{x:.1f}" y="{mt + ph - h12:.1f}" width="{bw:.1f}" height="{h12:.1f}" fill="{POLICY_COLORS[pol]}" opacity="0.45" rx="2"/>')
                body.append(f'<rect x="{x + bw + 2:.1f}" y="{mt + ph - h60:.1f}" width="{bw:.1f}" height="{h60:.1f}" fill="{POLICY_COLORS[pol]}" rx="2"/>')
                body.append(f'<text x="{x + bw:.1f}" y="{mt + ph - max(h12, h60) - 4:.1f}" text-anchor="middle" class="small">{ev60:.0f}ev</text>')
            body.append(f'<text x="{ml2 + (sidx + 0.5) * gw:.1f}" y="{mt + ph + 16}" text-anchor="middle" class="label">{_esc(SCENARIO_SHORT.get(sc, sc))}</text>')
    body.append(f'<text x="{ml2 + pw2 / 2:.1f}" y="{mt + ph + 38}" text-anchor="middle" class="small">Light bar = Fixed B=12 (Group A) · Solid bar = 60 ms Cap (Group D, label = mean evals)</text>')

    return _svg_doc(
        w,
        h,
        body,
        "Figure 7. Computational Cost vs Decision Quality & Wall-Clock Sensitivity",
        "Separates equal candidate evaluation budgets (Group A) from equal uncontended single-core wall-clock limits (Group D).",
    )


def _fig08_paired_forest(analysis: dict[str, Any]) -> str:
    w, h = 1180, 620
    hyps = analysis.get("hypotheses", {})
    panels = [
        ("H1_p1_vs_b3", "H1: P1 (Integrated GWO) − B3 (GWO-Conveyor)", "#0f766e"),
        ("H2_p1_vs_b4", "H2a: P1 (Integrated GWO) − B4 (Local Search)", "#7c3aed"),
        ("H2_p1_vs_b2", "H2b: P1 (Integrated GWO) − B2 (Order-Oriented)", "#0284c7"),
        ("H3_replanning_vs_simple_repair", "H3: P1 Full Replanning − P1 Simple Repair", "#dc2626"),
    ]
    body: list[str] = []
    for pidx, (hkey, ptitle, color) in enumerate(panels):
        col = pidx % 2
        row = pidx // 2
        ml = 104 + col * 575
        mt = 95 + row * 265
        pw = 455
        ph = 210
        block = hyps.get(hkey)
        if not block:
            continue
        scenarios = block.get("scenarios", [])
        rows_data = []
        for sc in scenarios:
            m = block["per_scenario"].get(sc, {}).get("mean_completion_s", {})
            if m.get("mean_delta") is not None:
                rows_data.append((sc, m["mean_delta"], m.get("bootstrap95_mean_delta"), m.get("wilcoxon_p_holm")))
        pooled = block.get("pooled_across_scenarios", {}).get("mean_completion_s", {})
        if pooled.get("mean_delta") is not None:
            rows_data.append(("POOLED", pooled["mean_delta"], pooled.get("bootstrap95_mean_delta"), pooled.get("wilcoxon_p_raw")))

        all_x = [0.0]
        for _, d, ci, _ in rows_data:
            all_x.append(d)
            if ci:
                all_x.extend(ci)
        span = max(abs(min(all_x)), abs(max(all_x)), 1.0) * 1.18
        xmin, xmax = -span, span

        def sx(val: float) -> float:
            return ml + ((val - xmin) / (xmax - xmin)) * pw

        verdict = block.get("classification", {}).get("verdict", "")
        body.append(f'<text x="{ml}" y="{mt - 10}" class="legend">{_esc(ptitle)} [{_esc(verdict)}]</text>')
        body.append(f'<rect x="{ml}" y="{mt}" width="{pw}" height="{ph}" fill="#fafcfc" stroke="#c8d6da"/>')
        body.append(f'<line x1="{sx(0):.1f}" y1="{mt}" x2="{sx(0):.1f}" y2="{mt + ph}" stroke="#475569" stroke-dasharray="4,3"/>')

        step_y = ph / max(1, len(rows_data) + 1)
        for ridx, (sc, delta, ci, p_holm) in enumerate(rows_data):
            y = mt + (ridx + 1) * step_y
            is_pooled = sc == "POOLED"
            if is_pooled:
                body.append(f'<line x1="{ml}" y1="{y - step_y / 2:.1f}" x2="{ml + pw}" y2="{y - step_y / 2:.1f}" stroke="#cbd5e1"/>')
            lbl = "POOLED" if is_pooled else SCENARIO_SHORT.get(sc, sc)
            body.append(f'<text x="{ml - 6}" y="{y + 3.5:.1f}" text-anchor="end" class="{"legend" if is_pooled else "small"}">{_esc(lbl)}</text>')
            if ci:
                body.append(f'<line x1="{sx(ci[0]):.1f}" y1="{y:.1f}" x2="{sx(ci[1]):.1f}" y2="{y:.1f}" stroke="{color}" stroke-width="{2.4 if is_pooled else 1.5}"/>')
            cx = sx(delta)
            sig = p_holm is not None and p_holm < 0.05
            body.append(f'<circle cx="{cx:.1f}" cy="{y:.1f}" r="{4.5 if is_pooled else 3.3}" fill="{color if sig or is_pooled else "#ffffff"}" stroke="{color}" stroke-width="1.6"/>')
            star = "*" if sig else ""
            body.append(f'<text x="{ml + pw + 4}" y="{y + 3:.1f}" class="small">{delta:+.1f}s{star}</text>')

        for tv in (-span * 0.75, 0.0, span * 0.75):
            body.append(f'<text x="{sx(tv):.1f}" y="{mt + ph + 14}" text-anchor="middle" class="small">{tv:+.1f}s</text>')
        body.append(f'<text x="{ml + pw / 2:.1f}" y="{mt + ph + 28}" text-anchor="middle" class="small">← Treatment Faster (Δ &lt; 0) | Control Faster (Δ &gt; 0) →</text>')

    return _svg_doc(
        w,
        h,
        body,
        "Figure 8. Paired Improvement Distributions & 95% Bootstrap Confidence Intervals",
        "Filled circles indicate Holm-adjusted Wilcoxon p < 0.05 (*). Negative Δ favors treatment (lower completion time).",
    )


def _fig09_interruption_recovery(campaign_dir: Path) -> str:
    w, h = 1140, 560
    ga = campaign_dir / "group_a_primary"
    gb = campaign_dir / "group_b_h3_simple_repair"
    scenarios = [
        ("robot_failure", "Robot Failure"),
        ("belt_stop", "Conveyor Belt Stop"),
        ("packing_outage", "Packing Station Outage"),
        ("preparation_uncertainty", "Preparation Uncertainty"),
    ]
    body: list[str] = []
    # Legend
    leg = [
        ("P1 Full Replanning", POLICY_COLORS["gwo_integrated"], ""),
        ("P1 Simple Repair (H3 Baseline)", POLICY_COLORS["gwo_integrated:simple_repair"], ""),
        ("B1 FIFO Reference", POLICY_COLORS["fifo"], ' stroke-dasharray="4,3"'),
    ]
    lx = 64
    for lbl, col, dash in leg:
        body.append(f'<line x1="{lx}" y1="72" x2="{lx + 22}" y2="72" stroke="{col}" stroke-width="2.4"{dash}/>')
        body.append(f'<text x="{lx + 28}" y="76" class="legend">{_esc(lbl)}</text>')
        lx += 260
    body.append(f'<rect x="{lx}" y="65" width="16" height="12" fill="#fecaca" opacity="0.6"/>')
    body.append(f'<text x="{lx + 22}" y="76" class="legend">Outage Window</text>')

    pw, ph = 490, 175
    for idx, (sc, stitle) in enumerate(scenarios):
        col = idx % 2
        row = idx // 2
        ml = 64 + col * 555
        mt = 108 + row * 232

        s_rep = _average_sample_series(ga, sc, "gwo_integrated", "replanning", "backlog_tasks", bin_s=5.0)
        s_sr = _average_sample_series(gb, sc, "gwo_integrated", "simple_repair", "backlog_tasks", bin_s=5.0)
        s_fifo = _average_sample_series(ga, sc, "fifo", "replanning", "backlog_tasks", bin_s=5.0)

        # Read representative outage window from first interruption record if present
        windows: list[tuple[float, float]] = []
        for rdir in sorted(ga.glob(f"{sc}-*-gwo_integrated"))[:1]:
            ip = rdir / "interruptions.json"
            if ip.is_file():
                for rec in json.loads(ip.read_text(encoding="utf-8")):
                    st = rec.get("started_s")
                    en = rec.get("restored_s") or rec.get("expected_restore_s")
                    if st is not None and en is not None:
                        windows.append((float(st), float(en)))

        all_pts = s_rep + s_sr + s_fifo
        max_t = max((p[0] for p in all_pts), default=300.0)
        max_y = _nice_max(max((p[1] for p in all_pts), default=1.0), 1.15)

        body.append(f'<text x="{ml}" y="{mt - 8}" class="legend">{_esc(stitle)} (Active Task + Ready-Buffer Backlog)</text>')
        for st, en in windows:
            x1 = ml + (st / max(max_t, 1.0)) * pw
            x2 = ml + (min(en, max_t) / max(max_t, 1.0)) * pw
            body.append(f'<rect x="{x1:.1f}" y="{mt}" width="{max(2.0, x2 - x1):.1f}" height="{ph}" fill="#fecaca" opacity="0.45"/>')

        for k in range(5):
            yv = max_y * k / 4.0
            y = mt + ph - (yv / max_y) * ph
            body.append(f'<line x1="{ml}" y1="{y:.1f}" x2="{ml + pw}" y2="{y:.1f}" stroke="#e7eef0"/>')
            body.append(f'<text x="{ml - 6}" y="{y + 3.5:.1f}" text-anchor="end" class="axis">{yv:.1f}</text>')
        for k in range(6):
            tv = max_t * k / 5.0
            x = ml + (tv / max(max_t, 1.0)) * pw
            body.append(f'<text x="{x:.1f}" y="{mt + ph + 15}" text-anchor="middle" class="axis">{tv:.0f}s</text>')
        body.append(f'<rect x="{ml}" y="{mt}" width="{pw}" height="{ph}" fill="none" stroke="#89a1a8"/>')

        for pts, col_c, dash in (
            (s_fifo, POLICY_COLORS["fifo"], ' stroke-dasharray="4,3"'),
            (s_sr, POLICY_COLORS["gwo_integrated:simple_repair"], ""),
            (s_rep, POLICY_COLORS["gwo_integrated"], ""),
        ):
            if len(pts) < 2:
                continue
            poly = " ".join(
                f"{ml + (t / max(max_t, 1.0)) * pw:.1f},{mt + ph - (v / max_y) * ph:.1f}"
                for t, v in pts
            )
            body.append(f'<polyline fill="none" stroke="{col_c}" stroke-width="{2.2 if not dash else 1.5}"{dash} points="{poly}"/>')

    return _svg_doc(
        w,
        h,
        body,
        "Figure 9. Interruption Recovery Timelines (H3: Full Replanning vs Simple Repair)",
        "Mean backlog trajectories (queued tasks + ready local-buffer carriers) across 30 paired seeds with shaded outage windows.",
    )


def _fig10_sensitivity(analysis: dict[str, Any]) -> str:
    w, h = 1140, 560
    desc = analysis.get("descriptive_by_scenario", {})
    stab = analysis.get("algorithm_seed_sensitivity", {}).get("scenarios", {})
    body: list[str] = []

    lx = 64
    for pol in POLICY_ORDER:
        body.append(f'<line x1="{lx}" y1="72" x2="{lx + 20}" y2="72" stroke="{POLICY_COLORS[pol]}" stroke-width="2.5"/>')
        body.append(f'<text x="{lx + 26}" y="76" class="legend">{_esc(POLICY_LABELS[pol])}</text>')
        lx += 165

    line_panels = [
        (["low_load", "medium_load", "near_capacity"], "A. Workload Ladder Sensitivity"),
        (["single_zone_orders", "balanced", "multi_zone", "hot_zone"], "B. Zone & Order Structure Sensitivity"),
        (["balanced", "limited_buffer", "slow_packing"], "C. Buffer & Packing Capacity Sensitivity"),
    ]
    pw, ph = 490, 175
    for idx, (scs, ptitle) in enumerate(line_panels):
        col = idx % 2
        row = idx // 2
        ml = 64 + col * 555
        mt = 108 + row * 232
        vals = [
            desc.get(sc, {}).get(f"{pol}:replanning", {}).get("mean_completion_s", {}).get("mean")
            for sc in scs
            for pol in POLICY_ORDER
        ]
        clean = [v for v in vals if v is not None]
        ymax = _nice_max(max(clean, default=100.0), 1.15)
        body.append(f'<text x="{ml}" y="{mt - 8}" class="legend">{_esc(ptitle)}</text>')
        for k in range(5):
            yv = ymax * k / 4.0
            y = mt + ph - (yv / ymax) * ph
            body.append(f'<line x1="{ml}" y1="{y:.1f}" x2="{ml + pw}" y2="{y:.1f}" stroke="#e7eef0"/>')
            body.append(f'<text x="{ml - 6}" y="{y + 3.5:.1f}" text-anchor="end" class="axis">{yv:.0f}s</text>')
        body.append(f'<rect x="{ml}" y="{mt}" width="{pw}" height="{ph}" fill="none" stroke="#89a1a8"/>')
        xs = [ml + 42 + i * ((pw - 84) / max(1, len(scs) - 1)) for i in range(len(scs))]
        for i, sc in enumerate(scs):
            body.append(f'<text x="{xs[i]:.1f}" y="{mt + ph + 16}" text-anchor="middle" class="label">{_esc(SCENARIO_SHORT.get(sc, sc))}</text>')
        for pol in POLICY_ORDER:
            pts = []
            for i, sc in enumerate(scs):
                v = desc.get(sc, {}).get(f"{pol}:replanning", {}).get("mean_completion_s", {}).get("mean")
                if v is not None:
                    pts.append((xs[i], mt + ph - (v / ymax) * ph))
            if len(pts) >= 2:
                poly = " ".join(f"{x:.1f},{y:.1f}" for x, y in pts)
                body.append(f'<polyline fill="none" stroke="{POLICY_COLORS[pol]}" stroke-width="2.3" points="{poly}"/>')
            for x, y in pts:
                body.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="3.8" fill="{POLICY_COLORS[pol]}" stroke="#ffffff" stroke-width="1"/>')

    # Panel D: Algorithm-seed sensitivity (Group C: within-seed algo SD vs external-seed SD)
    ml, mt = 64 + 555, 108 + 232
    body.append(f'<text x="{ml}" y="{mt - 8}" class="legend">D. Algorithm-Seed Stability (Group C: Within-Seed SD across a∈{{7,19,31}})</text>')
    st_scs = [s for s in ("medium_load", "hot_zone", "multi_zone") if s in stab]
    st_pols = ["gwo_conveyor", "local_search", "gwo_integrated"]
    sd_vals = [
        stab[sc].get("policies", {}).get(p, {}).get("mean_within_seed_algo_sd_s") or 0.0
        for sc in st_scs
        for p in st_pols
    ]
    ymax_sd = _nice_max(max(sd_vals, default=1.0), 1.25)
    for k in range(5):
        yv = ymax_sd * k / 4.0
        y = mt + ph - (yv / ymax_sd) * ph
        body.append(f'<line x1="{ml}" y1="{y:.1f}" x2="{ml + pw}" y2="{y:.1f}" stroke="#e7eef0"/>')
        body.append(f'<text x="{ml - 6}" y="{y + 3.5:.1f}" text-anchor="end" class="axis">{yv:.2f}s</text>')
    body.append(f'<rect x="{ml}" y="{mt}" width="{pw}" height="{ph}" fill="none" stroke="#89a1a8"/>')
    if st_scs:
        gw = pw / len(st_scs)
        for sidx, sc in enumerate(st_scs):
            gx = ml + sidx * gw + 18
            bw = (gw - 36) / len(st_pols)
            for pidx, pol in enumerate(st_pols):
                v = stab[sc].get("policies", {}).get(pol, {}).get("mean_within_seed_algo_sd_s") or 0.0
                bh = max(0.5, (v / ymax_sd) * ph)
                x = gx + pidx * bw
                body.append(f'<rect x="{x + 2:.1f}" y="{mt + ph - bh:.1f}" width="{max(4.0, bw - 4):.1f}" height="{bh:.1f}" fill="{POLICY_COLORS[pol]}" rx="2"/>')
                body.append(f'<text x="{x + bw / 2:.1f}" y="{mt + ph - bh - 4:.1f}" text-anchor="middle" class="small">{v:.2f}s</text>')
            body.append(f'<text x="{ml + (sidx + 0.5) * gw:.1f}" y="{mt + ph + 16}" text-anchor="middle" class="label">{_esc(SCENARIO_SHORT.get(sc, sc))}</text>')

    return _svg_doc(
        w,
        h,
        body,
        "Figure 10. Workload, Structure, Capacity & Algorithm-Seed Sensitivity",
        "Panels A–C compare B1–P1 mean completion times across operational regimes; Panel D quantifies stochastic variance across 3 algorithm seeds.",
    )


def generate_all_figures(analysis_json: Path | str, campaign_dir: Path | str, out_dir: Path | str) -> list[Path]:
    analysis = json.loads(Path(analysis_json).read_text(encoding="utf-8"))
    cdir = Path(campaign_dir)
    odir = Path(out_dir)
    odir.mkdir(parents=True, exist_ok=True)

    figures: list[tuple[str, str]] = [
        (
            "01_completion_time_comparison.svg",
            _grouped_scenario_bars(
                analysis,
                metric="mean_completion_s",
                title="Figure 1. Mean Order Completion Time Across 13 Regimes (B1–P1)",
                subtitle="Mean ± 1 SD across 30 paired external scenario seeds (Group A, fixed budget B=12, Pop=4, historical predictor).",
                y_label="Mean Completion Time (s)",
                show_sd=True,
            ),
        ),
        (
            "02_p95_completion_time.svg",
            _grouped_scenario_bars(
                analysis,
                metric="p95_completion_s",
                title="Figure 2. P95 Order Completion Time Across 13 Regimes (Tail Latency)",
                subtitle="Mean P95 order flow time (s) across 30 paired external seeds per scenario (Group A).",
                y_label="P95 Completion Time (s)",
            ),
        ),
        (
            "03_throughput_comparison.svg",
            _grouped_scenario_bars(
                analysis,
                metric="completed_orders_per_sim_hour",
                title="Figure 3. Effective Throughput (Completed Orders per Simulation Hour)",
                subtitle="Mean completed orders / sim hour across 30 paired external seeds per scenario (higher is better).",
                y_label="Completed Orders / Sim Hour",
            ),
        ),
        (
            "04_target_miss_rate.svg",
            _grouped_scenario_bars(
                analysis,
                metric="target_miss_rate",
                title="Figure 4. Target-Miss Rate Including Overdue Open Orders",
                subtitle="Percentage of arrived orders completing late or remaining overdue (lower is better; 30 paired seeds).",
                y_label="Target-Miss Rate (%)",
                scale=100.0,
            ),
        ),
        ("05_buffer_occupancy_over_time.svg", _fig05_buffer_occupancy(cdir)),
        ("06_optimization_convergence.svg", _fig06_convergence(cdir)),
        ("07_compute_cost_vs_quality.svg", _fig07_compute_vs_quality(analysis)),
        ("08_paired_improvement_distributions.svg", _fig08_paired_forest(analysis)),
        ("09_interruption_recovery_timelines.svg", _fig09_interruption_recovery(cdir)),
        ("10_workload_capacity_sensitivity.svg", _fig10_sensitivity(analysis)),
    ]

    written: list[Path] = []
    for name, content in figures:
        dest = odir / name
        dest.write_text(content, encoding="utf-8")
        written.append(dest)
    return written


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Generate all 10 publication-quality SVG figures")
    parser.add_argument("--analysis", type=Path, default=ROOT / "docs/results/final_analysis.json")
    parser.add_argument("--campaign", type=Path, default=ROOT / "experiments/results/final_v1")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "docs/results/figures")
    args = parser.parse_args()
    paths = generate_all_figures(args.analysis, args.campaign, args.out_dir)
    for p in paths:
        print(f"Generated: {p}")
