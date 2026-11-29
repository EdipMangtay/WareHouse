"""Reproducible Case Saving, Multi-Seed Batch Experiment Center, and PDF/CSV/JSON/SVG Export (Module 8).

Uses only the Python standard library (zero extra frameworks) and runs the exact authoritative
warehouse_core Simulation engine with CRN scenario-seed pairing.
"""
from __future__ import annotations

import asyncio
import csv
from datetime import datetime, timezone
from io import BytesIO, StringIO
import json
import math
from pathlib import Path
import random
import statistics
import threading
from typing import Any
import uuid

from contracts.research import BatchExperimentRequest, SaveCaseRequest
from warehouse_core.policies import get_policy_spec
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.scenario import Scenario
from warehouse_core.telemetry.artifacts import save_run, version_info

from .diagnostics import (
    build_scenario_with_stress,
    compute_workload_telemetry,
    enrich_diagnostics_with_realized,
    resolve_scenario_path,
)

ROOT = Path(__file__).resolve().parents[4]
SAVED_CASES_DIR = ROOT / "experiments/results/saved_cases"


def save_live_case(session, req: SaveCaseRequest) -> dict[str, Any]:
    """Persist a live session as a self-contained reproducible research case."""
    SAVED_CASES_DIR.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    safe_slug = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in req.name.strip())[:40]
    case_id = f"{ts}_{safe_slug}_{uuid.uuid4().hex[:6]}"
    case_dir = SAVED_CASES_DIR / case_id
    save_run(session.engine, case_dir, session.version)
    (case_dir / "commands.jsonl").write_text(
        "".join(json.dumps(c) + "\n" for c in session.commands),
        encoding="utf-8",
    )
    meta = dict(
        case_id=case_id,
        name=req.name.strip(),
        notes=req.notes.strip(),
        saved_at_utc=datetime.now(timezone.utc).isoformat(),
        session_id=session.id,
        scenario=session.request.scenario,
        scenario_seed=session.request.scenario_seed,
        algorithm_seed=session.request.algorithm_seed,
        policy=session.engine.policy,
        interruption_mode=session.engine.interruption_mode,
        predictor=session.engine.predictor_name,
        search_budget=session.engine.search_budget,
        population_size=session.engine.population_size,
        stress_config=(
            session.request.stress_config.model_dump(exclude_none=True)
            if session.request.stress_config
            else None
        ),
        scenario_manifest=session.scenario.manifest(),
        metrics=session.engine.current_metrics(),
        workload=compute_workload_telemetry(session.engine),
        diagnostics=enrich_diagnostics_with_realized(session.diagnostics, session.engine),
    )
    (case_dir / "case.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return {k: v for k, v in meta.items() if k not in {"diagnostics", "scenario_manifest"}}


def list_saved_cases() -> list[dict[str, Any]]:
    if not SAVED_CASES_DIR.is_dir():
        return []
    cases: list[dict[str, Any]] = []
    for path in sorted(SAVED_CASES_DIR.glob("*/case.json"), reverse=True):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            cases.append(
                dict(
                    case_id=data["case_id"],
                    name=data["name"],
                    notes=data.get("notes", ""),
                    saved_at_utc=data.get("saved_at_utc"),
                    scenario=data.get("scenario"),
                    scenario_seed=data.get("scenario_seed"),
                    policy=data.get("policy"),
                    interruption_mode=data.get("interruption_mode"),
                    completed_orders=data.get("metrics", {}).get("completed_orders", 0),
                    open_orders=data.get("metrics", {}).get("open_orders", 0),
                    mean_completion_s=data.get("metrics", {}).get("mean_completion_s"),
                    stress_config=data.get("stress_config"),
                )
            )
        except Exception:
            continue
    return cases[:50]


def _bootstrap_ci_mean(diffs: list[float], n_boot: int = 1000, seed: int = 2026) -> list[float] | None:
    if len(diffs) < 2:
        return None
    rng = random.Random(seed)
    n = len(diffs)
    means = sorted(sum(diffs[rng.randrange(n)] for _ in range(n)) / n for _ in range(n_boot))
    lo = means[int(0.025 * n_boot)]
    hi = means[min(n_boot - 1, int(0.975 * n_boot))]
    return [round(lo, 4), round(hi, 4)]


class BatchJob:
    def __init__(self, job_id: str, request: BatchExperimentRequest, version: dict):
        self.job_id = job_id
        self.request = request
        self.version = version
        self.status = "RUNNING"
        self.started_at_utc = datetime.now(timezone.utc).isoformat()
        self.finished_at_utc: str | None = None
        self.error: str | None = None
        self.policy_modes: list[tuple[str, str]] = [
            (pol, request.interruption_mode) for pol in request.policies
        ]
        if request.include_simple_repair_h3 and ("gwo_integrated", "simple_repair") not in self.policy_modes:
            self.policy_modes.append(("gwo_integrated", "simple_repair"))
        self.total_runs = request.seeds * len(self.policy_modes)
        self.completed_runs = 0
        self.runs: list[dict[str, Any]] = []
        self.summary: dict[str, Any] = {}
        self._lock = threading.Lock()

    def execute(self) -> None:
        try:
            req = self.request
            stress = req.stress_config.model_dump(exclude_none=True) if req.stress_config else None
            base_case_manifest: dict[str, Any] | None = None
            if req.case_id:
                cpath = SAVED_CASES_DIR / req.case_id / "case.json"
                if not cpath.is_file():
                    raise ValueError(f"unknown saved case: {req.case_id}")
                base_case_manifest = json.loads(cpath.read_text(encoding="utf-8")).get("scenario_manifest")

            scenario_path = resolve_scenario_path(ROOT, req.scenario)
            if base_case_manifest is None and scenario_path is None:
                raise ValueError(f"unknown scenario: {req.scenario}")

            for seed_offset in range(req.seeds):
                ext_seed = req.seed_start + seed_offset
                if base_case_manifest is not None and seed_offset == 0:
                    scenario = Scenario.from_manifest(base_case_manifest)
                else:
                    assert scenario_path is not None
                    scenario = build_scenario_with_stress(
                        scenario_path,
                        ext_seed,
                        warehouse_profile=req.warehouse_profile,
                        stress_config=stress,
                    )

                for pol, mode in self.policy_modes:
                    sim = Simulation(
                        scenario,
                        pol,
                        req.algorithm_seed,
                        req.search_budget,
                        population_size=req.population_size,
                        interruption_mode=mode,
                        predictor=req.predictor,
                    )
                    metrics = sim.run()
                    spec = get_policy_spec(pol)
                    run_row = dict(
                        scenario=scenario.name,
                        scenario_seed=ext_seed,
                        policy=pol,
                        policy_code=spec.code,
                        interruption_mode=mode,
                        uses_search=spec.uses_search,
                        arrived_orders=metrics.get("arrived_orders", 0),
                        completed_orders=metrics.get("completed_orders", 0),
                        open_orders=metrics.get("open_orders", 0),
                        mean_completion_s=metrics.get("mean_completion_s"),
                        median_completion_s=metrics.get("median_completion_s"),
                        p95_completion_s=metrics.get("p95_completion_s"),
                        target_miss_rate=metrics.get("target_miss_rate"),
                        completed_orders_per_sim_hour=metrics.get("completed_orders_per_sim_hour"),
                        mean_decision_ms=metrics.get("mean_decision_ms"),
                        feasible_candidate_ratio=metrics.get("feasible_candidate_ratio"),
                        evaluations=metrics.get("evaluations", 0),
                        reservation_revisions=metrics.get("reservation_revisions", 0),
                    )
                    with self._lock:
                        self.runs.append(run_row)
                        self.completed_runs += 1

            summary = self._compute_summary()
            with self._lock:
                self.summary = summary
                self.status = "COMPLETED"
                self.finished_at_utc = datetime.now(timezone.utc).isoformat()
        except Exception as err:
            with self._lock:
                self.error = f"{type(err).__name__}: {err}"
                self.status = "FAILED"
                self.finished_at_utc = datetime.now(timezone.utc).isoformat()

    def _compute_summary(self) -> dict[str, Any]:
        by_key: dict[str, list[dict[str, Any]]] = {}
        for r in self.runs:
            key = f"{r['policy']}:{r['interruption_mode']}"
            by_key.setdefault(key, []).append(r)

        policies_summary: dict[str, dict[str, Any]] = {}
        for key, rows in by_key.items():
            means = [r["mean_completion_s"] for r in rows if r["mean_completion_s"] is not None]
            p95s = [r["p95_completion_s"] for r in rows if r["p95_completion_s"] is not None]
            tmiss = [r["target_miss_rate"] for r in rows if r["target_miss_rate"] is not None]
            dms = [r["mean_decision_ms"] for r in rows if r["mean_decision_ms"] is not None]
            feas = [r["feasible_candidate_ratio"] for r in rows if r["feasible_candidate_ratio"] is not None]
            policies_summary[key] = dict(
                policy=rows[0]["policy"],
                policy_code=rows[0]["policy_code"],
                interruption_mode=rows[0]["interruption_mode"],
                uses_search=rows[0]["uses_search"],
                n_runs=len(rows),
                complete_runs=sum(1 for r in rows if r["open_orders"] == 0),
                total_open_orders=sum(r["open_orders"] for r in rows),
                mean_completion_s=round(statistics.mean(means), 3) if means else None,
                median_completion_s=round(statistics.median(means), 3) if means else None,
                sd_completion_s=round(statistics.stdev(means), 3) if len(means) > 1 else 0.0,
                mean_p95_s=round(statistics.mean(p95s), 3) if p95s else None,
                mean_target_miss_rate=round(statistics.mean(tmiss), 4) if tmiss else None,
                mean_decision_ms=round(statistics.mean(dms), 3) if dms else None,
                mean_feasible_ratio=round(statistics.mean(feas), 4) if (rows[0]["uses_search"] and feas) else None,
            )

        # Paired comparisons on exact matched scenario_seeds
        paired: list[dict[str, Any]] = []
        pairs_to_test = [
            ("H1: P1 vs B3", f"gwo_integrated:{self.request.interruption_mode}", f"gwo_conveyor:{self.request.interruption_mode}"),
            ("H2a: P1 vs B4", f"gwo_integrated:{self.request.interruption_mode}", f"local_search:{self.request.interruption_mode}"),
            ("H2b: P1 vs B2", f"gwo_integrated:{self.request.interruption_mode}", f"order_aware:{self.request.interruption_mode}"),
            ("P1 vs B1 (FIFO)", f"gwo_integrated:{self.request.interruption_mode}", f"fifo:{self.request.interruption_mode}"),
            ("H3: Replanning vs Simple Repair", "gwo_integrated:replanning", "gwo_integrated:simple_repair"),
        ]
        for label, treat_k, ctrl_k in pairs_to_test:
            if treat_k not in by_key or ctrl_k not in by_key:
                continue
            t_by_seed = {r["scenario_seed"]: r for r in by_key[treat_k]}
            c_by_seed = {r["scenario_seed"]: r for r in by_key[ctrl_k]}
            common = sorted(set(t_by_seed) & set(c_by_seed))
            diffs: list[float] = []
            c_vals: list[float] = []
            wins = ties = losses = 0
            for sd in common:
                tv = t_by_seed[sd]["mean_completion_s"]
                cv = c_by_seed[sd]["mean_completion_s"]
                if tv is None or cv is None:
                    continue
                d = tv - cv
                diffs.append(d)
                c_vals.append(cv)
                if d < -1e-6:
                    wins += 1
                elif d > 1e-6:
                    losses += 1
                else:
                    ties += 1
            if not diffs:
                continue
            mean_d = statistics.mean(diffs)
            ctrl_m = statistics.mean(c_vals) if c_vals else 0.0
            paired.append(
                dict(
                    label=label,
                    treatment=treat_k,
                    control=ctrl_k,
                    n_pairs=len(diffs),
                    mean_delta_s=round(mean_d, 4),
                    median_delta_s=round(statistics.median(diffs), 4),
                    pct_delta=round((mean_d / ctrl_m) * 100.0, 3) if ctrl_m else None,
                    bootstrap95_ci=_bootstrap_ci_mean(diffs),
                    wins=wins,
                    ties=ties,
                    losses=losses,
                )
            )
        return dict(policies=policies_summary, paired_comparisons=paired)

    def to_dict(self) -> dict[str, Any]:
        with self._lock:
            return dict(
                job_id=self.job_id,
                status=self.status,
                started_at_utc=self.started_at_utc,
                finished_at_utc=self.finished_at_utc,
                error=self.error,
                request=self.request.model_dump(),
                total_runs=self.total_runs,
                completed_runs=self.completed_runs,
                summary=self.summary,
                runs=list(self.runs),
                core_source_sha256=self.version.get("core_source_sha256"),
            )


class BatchRegistry:
    def __init__(self):
        self.jobs: dict[str, BatchJob] = {}
        self.version: dict | None = None

    def start(self, req: BatchExperimentRequest) -> BatchJob:
        if self.version is None:
            self.version = version_info(ROOT)
        job_id = f"batch_{uuid.uuid4().hex[:10]}"
        job = BatchJob(job_id, req, self.version)
        self.jobs[job_id] = job
        if len(self.jobs) > 20:
            oldest = next(iter(self.jobs))
            if self.jobs[oldest].status != "RUNNING":
                self.jobs.pop(oldest, None)
        thread = threading.Thread(target=job.execute, name=f"waretwin-{job_id}", daemon=True)
        thread.start()
        return job

    def get(self, job_id: str) -> BatchJob | None:
        return self.jobs.get(job_id)

    def list_jobs(self) -> list[dict[str, Any]]:
        return [
            dict(
                job_id=j.job_id,
                status=j.status,
                scenario=j.request.scenario,
                seeds=j.request.seeds,
                completed_runs=j.completed_runs,
                total_runs=j.total_runs,
                started_at_utc=j.started_at_utc,
                finished_at_utc=j.finished_at_utc,
            )
            for j in reversed(list(self.jobs.values()))
        ]


# ---------------------------------------------------------------------------
# Report Builders & Exporters (JSON, CSV, SVG, Pure-Python PDF 1.4)
# ---------------------------------------------------------------------------

def build_session_report(session) -> dict[str, Any]:
    eng = session.engine
    return dict(
        report_type="live_session_report",
        generated_at_utc=datetime.now(timezone.utc).isoformat(),
        session_id=session.id,
        scenario=session.request.scenario,
        scenario_seed=session.request.scenario_seed,
        algorithm_seed=session.request.algorithm_seed,
        policy=eng.policy,
        interruption_mode=eng.interruption_mode,
        predictor=eng.predictor_name,
        search_budget=eng.search_budget,
        population_size=eng.population_size,
        core_source_sha256=session.version.get("core_source_sha256"),
        config=eng.config.to_dict(),
        metrics=eng.current_metrics(),
        workload=compute_workload_telemetry(eng),
        decisions=eng.telemetry.decisions,
        diagnostics=enrich_diagnostics_with_realized(session.diagnostics, eng),
        commands=session.commands,
    )


def export_report_json(report: dict[str, Any]) -> bytes:
    return json.dumps(report, indent=2, ensure_ascii=False).encode("utf-8")


def export_report_csv(report: dict[str, Any]) -> bytes:
    buf = StringIO()
    writer = csv.writer(buf)
    if report.get("report_type") == "live_session_report":
        writer.writerow([
            "decision_id", "time_s", "policy", "trigger", "plan_version", "response_type",
            "cohort_size", "evaluations", "predicted_objective_s", "estimated_mean_completion_s",
            "compute_ms", "fallback",
        ])
        for dec in report.get("decisions", []):
            writer.writerow([
                dec.get("id"), dec.get("time_s"), dec.get("policy"), dec.get("trigger"),
                dec.get("plan_version"), dec.get("response_type"), len(dec.get("cohort", [])),
                dec.get("evaluations"), dec.get("predicted_objective_s"),
                dec.get("estimated_mean_completion_s"), round(float(dec.get("compute_ms", 0.0)), 3),
                dec.get("fallback"),
            ])
    else:
        writer.writerow([
            "scenario", "scenario_seed", "policy", "policy_code", "interruption_mode",
            "arrived_orders", "completed_orders", "open_orders", "mean_completion_s",
            "median_completion_s", "p95_completion_s", "target_miss_rate",
            "completed_orders_per_sim_hour", "mean_decision_ms", "feasible_candidate_ratio", "evaluations",
        ])
        for r in report.get("runs", []):
            writer.writerow([
                r.get("scenario"), r.get("scenario_seed"), r.get("policy"), r.get("policy_code"),
                r.get("interruption_mode"), r.get("arrived_orders"), r.get("completed_orders"),
                r.get("open_orders"), r.get("mean_completion_s"), r.get("median_completion_s"),
                r.get("p95_completion_s"), r.get("target_miss_rate"),
                r.get("completed_orders_per_sim_hour"), r.get("mean_decision_ms"),
                r.get("feasible_candidate_ratio"), r.get("evaluations"),
            ])
    return buf.getvalue().encode("utf-8")


def _xml_esc(text: str) -> str:
    return (
        str(text)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def export_report_svg(report: dict[str, Any]) -> bytes:
    """Generate a crisp vector SVG scientific summary chart directly from real report data."""
    w, h = 840, 420
    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">',
        '<rect width="100%" height="100%" fill="#ffffff"/>',
        '<rect x="0" y="0" width="840" height="58" fill="#0b1520"/>',
    ]
    if report.get("report_type") == "live_session_report":
        title = f"WareTwin Live Experiment Summary — {report.get('scenario')} ({report.get('policy')})"
        sub = f"seed={report.get('scenario_seed')} | mode={report.get('interruption_mode')} | t={report.get('metrics', {}).get('time_s', 0):.1f}s"
        lines.append(f'<text x="24" y="28" fill="#ffffff" font-family="Inter,sans-serif" font-size="16" font-weight="700">{_xml_esc(title)}</text>')
        lines.append(f'<text x="24" y="46" fill="#5eead4" font-family="monospace" font-size="11">{_xml_esc(sub)}</text>')

        # Plot predicted objective across decisions
        pts = [
            (d["time_s"], d["predicted_objective_s"])
            for d in report.get("decisions", [])
            if d.get("predicted_objective_s") is not None
        ]
        lines.append('<text x="28" y="86" fill="#0f172a" font-family="Inter,sans-serif" font-size="13" font-weight="700">Equation 1 Predicted Objective J(X,t) Over Decisions</text>')
        lines.append('<rect x="28" y="98" width="784" height="270" rx="8" fill="#f8fafc" stroke="#dce5ee"/>')
        if pts:
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            min_x, max_x = min(xs), max(xs)
            min_y, max_y = min(ys), max(ys)
            span_x = max(1e-6, max_x - min_x)
            span_y = max(1e-6, max_y - min_y)
            poly = []
            for tx, ty in pts:
                px = 70 + ((tx - min_x) / span_x) * 700
                py = 334 - ((ty - min_y) / span_y) * 204
                poly.append(f"{px:.1f},{py:.1f}")
            lines.append(f'<polyline fill="none" stroke="#0f766e" stroke-width="2.5" points="{" ".join(poly)}"/>')
            for tx, ty in pts:
                px = 70 + ((tx - min_x) / span_x) * 700
                py = 334 - ((ty - min_y) / span_y) * 204
                lines.append(f'<circle cx="{px:.1f}" cy="{py:.1f}" r="4" fill="#0f766e"/>')
            lines.append(f'<text x="40" y="128" fill="#64748b" font-family="monospace" font-size="10">{max_y:.1f}s</text>')
            lines.append(f'<text x="40" y="340" fill="#64748b" font-family="monospace" font-size="10">{min_y:.1f}s</text>')
        else:
            lines.append('<text x="420" y="235" text-anchor="middle" fill="#64748b" font-family="Inter,sans-serif" font-size="12">Deterministic / non-search policy — no candidate search J(X,t) trajectory.</text>')
    else:
        req = report.get("request", {})
        title = f"WareTwin Multi-Seed Batch Comparison — {req.get('scenario')} ({req.get('seeds')} seeds)"
        lines.append(f'<text x="24" y="28" fill="#ffffff" font-family="Inter,sans-serif" font-size="16" font-weight="700">{_xml_esc(title)}</text>')
        lines.append(f'<text x="24" y="46" fill="#5eead4" font-family="monospace" font-size="11">status={_xml_esc(report.get("status"))} | runs={report.get("completed_runs")}/{report.get("total_runs")}</text>')
        policies = list((report.get("summary") or {}).get("policies", {}).values())
        lines.append('<text x="28" y="86" fill="#0f172a" font-family="Inter,sans-serif" font-size="13" font-weight="700">Mean Order Completion Time (s) Across Policies (Lower is Better)</text>')
        lines.append('<rect x="28" y="98" width="784" height="280" rx="8" fill="#f8fafc" stroke="#dce5ee"/>')
        vals = [p["mean_completion_s"] for p in policies if p.get("mean_completion_s") is not None]
        max_v = max(vals) if vals else 1.0
        colors = {"B1": "#64748b", "B2": "#0284c7", "B3": "#d97706", "B4": "#7c3aed", "P1": "#0f766e"}
        for idx, p in enumerate(policies):
            y = 122 + idx * 42
            v = p.get("mean_completion_s")
            bar_w = (v / max_v) * 440 if (v is not None and max_v > 0) else 0
            label = f"{p['policy_code']} ({p['interruption_mode'][:4]})"
            fill = colors.get(p["policy_code"], "#0f766e")
            lines.append(f'<text x="44" y="{y + 16}" fill="#0f172a" font-family="monospace" font-size="11" font-weight="600">{_xml_esc(label)}</text>')
            lines.append(f'<rect x="190" y="{y}" width="{bar_w:.1f}" height="24" rx="4" fill="{fill}"/>')
            val_txt = f"{v:.2f} s" if v is not None else "N/A"
            lines.append(f'<text x="{200 + bar_w:.1f}" y="{y + 16}" fill="#0f172a" font-family="monospace" font-size="11">{val_txt}</text>')
    lines.append(f'<text x="28" y="402" fill="#64748b" font-family="monospace" font-size="9">Generated by WareTwin Authoritative Python Core | SHA-256: {_xml_esc(str(report.get("core_source_sha256", ""))[:24])}</text>')
    lines.append("</svg>")
    return "\n".join(lines).encode("utf-8")


def _pdf_escape(text: str) -> str:
    ascii_text = (
        text.replace("ğ", "g").replace("Ğ", "G")
        .replace("ş", "s").replace("Ş", "S")
        .replace("ı", "i").replace("İ", "I")
        .replace("ö", "o").replace("Ö", "O")
        .replace("ü", "u").replace("Ü", "U")
        .replace("ç", "c").replace("Ç", "C")
        .replace("—", "-").replace("–", "-").replace("·", "|").replace("→", "->")
    )
    ascii_text = "".join(ch if 32 <= ord(ch) <= 126 else " " for ch in ascii_text)
    return ascii_text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def export_report_pdf(report: dict[str, Any]) -> bytes:
    """Generate a valid, standards-compliant multi-page PDF 1.4 scientific report using pure stdlib."""
    text_lines: list[tuple[str, int]] = []
    if report.get("report_type") == "live_session_report":
        m = report.get("metrics", {})
        w = report.get("workload", {})
        text_lines.extend([
            ("WARETWIN SCIENTIFIC EXPERIMENT REPORT (LIVE CASE)", 14),
            (f"Generated UTC: {report.get('generated_at_utc')}", 9),
            (f"Session: {report.get('session_id')} | Core SHA-256: {str(report.get('core_source_sha256', ''))[:24]}", 9),
            ("-" * 86, 9),
            ("1. CONFIGURATION & SCENARIO", 11),
            (f"Scenario: {report.get('scenario')} | Seed: {report.get('scenario_seed')} | Algo Seed: {report.get('algorithm_seed')}", 9),
            (f"Policy: {report.get('policy')} | Mode: {report.get('interruption_mode')} | Predictor: {report.get('predictor')}", 9),
            (f"Search Budget: {report.get('search_budget')} | Population: {report.get('population_size')}", 9),
            ("", 8),
            ("2. REALIZED OPERATIONAL METRICS", 11),
            (f"Sim Time: {m.get('time_s')} s | Arrived: {m.get('arrived_orders')} | Completed: {m.get('completed_orders')} | Open: {m.get('open_orders')}", 9),
            (f"Mean Completion: {m.get('mean_completion_s')} s | P95: {m.get('p95_completion_s')} s | Target Miss: {m.get('target_miss_rate')}", 9),
            (f"Decisions: {m.get('decisions')} | Evaluations: {m.get('evaluations')} | Mean Compute: {m.get('mean_decision_ms')} ms", 9),
            ("", 8),
            ("3. WORKLOAD & BOTTLENECK ANALYSIS", 11),
            (f"Arrival Rate: {w.get('scenario_arrival_rate_per_min')} ord/min | Multi-Zone Ratio: {w.get('multi_zone_order_ratio')}", 9),
            (f"Consolidation: {w.get('consolidation_saturation', {}).get('reserved_slots')}/{w.get('consolidation_saturation', {}).get('capacity_slots')} | On-Belt Carriers: {w.get('conveyor_occupancy', {}).get('on_belt_carriers')}", 9),
        ])
        for b in (w.get("bottlenecks") or [])[:8]:
            text_lines.append((f"  - [{b.get('severity', '').upper()}] {b.get('resource')}: {b.get('detail')}", 8))
        text_lines.extend([
            ("", 8),
            ("4. MATHEMATICAL OBJECTIVE & DECISION TRACE (LAST 12 DECISIONS)", 11),
            ("Equation 1: J(X, t) = (1 / |O_t|) * sum_{o in O_t} (C_hat_o(X) - r_o)", 9),
        ])
        for dec in (report.get("decisions") or [])[-12:]:
            text_lines.append((
                f"  {dec.get('id')} t={dec.get('time_s')}s v{dec.get('plan_version')} trig={dec.get('trigger')} "
                f"evals={dec.get('evaluations')} J={dec.get('predicted_objective_s')}s ms={round(float(dec.get('compute_ms', 0)), 2)}",
                8,
            ))
    else:
        req = report.get("request", {})
        text_lines.extend([
            ("WARETWIN MULTI-SEED BATCH EXPERIMENT REPORT", 14),
            (f"Job ID: {report.get('job_id')} | Status: {report.get('status')} | Runs: {report.get('completed_runs')}/{report.get('total_runs')}", 9),
            (f"Scenario: {req.get('scenario')} | Seeds: {req.get('seeds')} (start={req.get('seed_start')}) | Budget: {req.get('search_budget')}", 9),
            (f"Core SHA-256: {str(report.get('core_source_sha256', ''))[:32]}", 9),
            ("-" * 86, 9),
            ("1. POLICY SUMMARY (CRN-PAIRED ACROSS IDENTICAL EXTERNAL SEEDS)", 11),
        ])
        for p in ((report.get("summary") or {}).get("policies") or {}).values():
            text_lines.append((
                f"  {p['policy_code']} ({p['policy']}/{p['interruption_mode']}): mean={p['mean_completion_s']}s "
                f"median={p['median_completion_s']}s p95={p['mean_p95_s']}s ms={p['mean_decision_ms']} open={p['total_open_orders']}",
                8,
            ))
        text_lines.extend([("", 8), ("2. PAIRED STATISTICAL COMPARISONS (BOOTSTRAP 95% CI)", 11)])
        for c in ((report.get("summary") or {}).get("paired_comparisons") or []):
            text_lines.append((
                f"  {c['label']}: delta={c['mean_delta_s']}s ({c['pct_delta']}%) CI95={c['bootstrap95_ci']} W/T/L={c['wins']}/{c['ties']}/{c['losses']}",
                8,
            ))

    # Paginate into 48 lines per US-Letter page (612 x 792 pt)
    lines_per_page = 48
    pages = [text_lines[i : i + lines_per_page] for i in range(0, max(1, len(text_lines)), lines_per_page)]
    objects: list[bytes] = []
    # Object 1: Catalog, Object 2: Pages, Object 3: Font (Courier)
    objects.append(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
    page_obj_ids = [4 + i * 2 for i in range(len(pages))]
    kids = " ".join(f"{pid} 0 R" for pid in page_obj_ids)
    objects.append(f"2 0 obj\n<< /Type /Pages /Kids [{kids}] /Count {len(pages)} >>\nendobj\n".encode("ascii"))
    objects.append(b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n")

    for idx, page_lines in enumerate(pages):
        page_id = 4 + idx * 2
        content_id = page_id + 1
        stream_cmds = ["BT", "/F1 10 Tf", "40 752 Td"]
        y = 752
        for line_txt, font_sz in page_lines:
            safe = _pdf_escape(line_txt[:96])
            stream_cmds.append(f"/F1 {font_sz} Tf")
            stream_cmds.append(f"({safe}) Tj")
            stream_cmds.append("0 -14 Td")
            y -= 14
        stream_cmds.append("ET")
        stream_bytes = ("\n".join(stream_cmds) + "\n").encode("ascii")
        objects.append(
            f"{page_id} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_id} 0 R >>\nendobj\n".encode("ascii")
        )
        objects.append(
            f"{content_id} 0 obj\n<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"endstream\nendobj\n"
        )

    out = BytesIO()
    out.write(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(out.tell())
        out.write(obj)
    xref_pos = out.tell()
    out.write(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    out.write(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.write(f"{off:010d} 00000 n \n".encode("ascii"))
    out.write(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return out.getvalue()
