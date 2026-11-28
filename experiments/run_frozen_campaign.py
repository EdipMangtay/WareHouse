"""Execute the preregistered final 30-seed frozen experiment campaign (Groups A, B, C, D).

Reads experiments/frozen_protocol.json, verifies all 13 scenario SHA-256 checksums and disjoint
seed partitions, executes resumable batches through apps.runner.main, verifies every saved run
artifact via verify_run_artifacts(), and writes an atomic verified experiment completion manifest.
"""
from __future__ import annotations
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sys
from time import perf_counter

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "packages") not in sys.path:
    sys.path.insert(0, str(ROOT / "packages"))
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from apps.runner.main import main as runner_main
from warehouse_core.telemetry.artifacts import (
    atomic_write_json,
    file_sha256,
    verify_run_artifacts,
    version_info,
)


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _verify_batch_dir(batch_dir: Path) -> dict:
    bm_path = batch_dir / "batch_manifest.json"
    if not bm_path.is_file():
        return dict(exists=False, completed=0, failed=0, verified_ok=0, verification_errors=["missing batch_manifest.json"])
    bm = json.loads(bm_path.read_text(encoding="utf-8"))
    verified_ok = 0
    errors: list[str] = []
    open_order_runs = 0
    for rkey, rec in (bm.get("runs") or {}).items():
        if rec.get("status") != "COMPLETED":
            continue
        rdir = batch_dir / rec["run_dir"]
        ok, errs = verify_run_artifacts(rdir)
        if ok:
            verified_ok += 1
            if int(rec.get("open_orders") or 0) > 0:
                open_order_runs += 1
        else:
            errors.append(f"{rec['run_dir']}: {errs}")
    return dict(
        exists=True,
        status=bm.get("status"),
        planned_unique=bm.get("counts", {}).get("planned_unique", 0),
        completed=bm.get("counts", {}).get("completed", 0),
        failed=bm.get("counts", {}).get("failed", 0),
        pending=bm.get("counts", {}).get("pending", 0),
        skipped_duplicates=bm.get("counts", {}).get("skipped_duplicates", 0),
        verified_ok=verified_ok,
        open_order_runs=open_order_runs,
        verification_errors=errors,
        summary_csv=str(batch_dir / "summary.csv"),
    )


def _run_or_resume(batch_dir: Path, argv: list[str]) -> int:
    if (batch_dir / "batch_manifest.json").is_file():
        return runner_main([*argv, "--resume", str(batch_dir)])
    return runner_main([*argv, "--batch-dir", str(batch_dir)])


def run_campaign(campaign_dir: Path, workers: int) -> dict:
    proto_path = ROOT / "experiments/frozen_protocol.json"
    proto = json.loads(proto_path.read_text(encoding="utf-8"))

    # Pre-flight integrity check: verify scenario checksums and strict seed disjointness.
    seeds = proto["seed_partitions"]
    final_seeds = seeds["final_external_seeds"]
    assert set(final_seeds).isdisjoint(seeds["pilot_calibration_seeds"]), "final/pilot seed overlap!"
    assert set(final_seeds).isdisjoint(seeds["predictor_calibration_seeds"]), "final/predictor seed overlap!"
    for sname, entry in proto["scenarios"].items():
        actual = file_sha256(ROOT / entry["file"])
        if actual != entry["sha256"]:
            raise RuntimeError(f"Scenario checksum mismatch for {sname}: {actual} != {entry['sha256']}")

    campaign_dir.mkdir(parents=True, exist_ok=True)
    params = proto["frozen_parameters"]
    first_seed = min(final_seeds)
    seed_count = len(final_seeds)
    started = perf_counter()
    started_utc = _utc_now()

    sub_batches: list[tuple[str, Path, list[str]]] = [
        (
            "group_a_primary_benchmark",
            campaign_dir / "group_a_primary",
            [
                "batch",
                "--scenario", "all",
                "--policy", "all",
                "--interruption-mode", "replanning",
                "--predictor", params["predictor"],
                "--seed", str(first_seed),
                "--seeds", str(seed_count),
                "--algorithm-seed", str(seeds["primary_algorithm_seed"]),
                "--budget", str(params["search_budget"]),
                "--population-size", str(params["gwo_population_size"]),
                "--workers", str(workers),
            ],
        ),
        (
            "group_b_h3_interruption_modes",
            campaign_dir / "group_b_h3_simple_repair",
            [
                "batch",
                "--scenario", "preparation_uncertainty,robot_failure,belt_stop,packing_outage",
                "--policy", "gwo_integrated",
                "--interruption-mode", "simple_repair",
                "--predictor", params["predictor"],
                "--seed", str(first_seed),
                "--seeds", str(seed_count),
                "--algorithm-seed", str(seeds["primary_algorithm_seed"]),
                "--budget", str(params["search_budget"]),
                "--population-size", str(params["gwo_population_size"]),
                "--workers", str(workers),
            ],
        ),
    ]

    for aseed in [s for s in seeds["stability_algorithm_seeds"] if s != seeds["primary_algorithm_seed"]]:
        for pol in ("gwo_conveyor", "local_search", "gwo_integrated"):
            argv = [
                "batch",
                "--scenario", "medium_load,hot_zone,multi_zone",
                "--policy", pol,
                "--interruption-mode", "replanning",
                "--predictor", params["predictor"],
                "--seed", str(first_seed),
                "--seeds", str(seed_count),
                "--algorithm-seed", str(aseed),
                "--budget", str(params["search_budget"]),
                "--workers", str(workers),
            ]
            if pol != "local_search":
                argv.extend(["--population-size", str(params["gwo_population_size"])])
            sub_batches.append((f"group_c_stability_a{aseed}_{pol}", campaign_dir / f"group_c_a{aseed}_{pol}", argv))

    wc_seeds = seeds["wall_clock_sensitivity_seeds"]
    for pol in ("gwo_conveyor", "local_search", "gwo_integrated"):
        argv = [
            "batch",
            "--scenario", "medium_load,multi_zone,belt_stop",
            "--policy", pol,
            "--interruption-mode", "replanning",
            "--predictor", params["predictor"],
            "--seed", str(min(wc_seeds)),
            "--seeds", str(len(wc_seeds)),
            "--algorithm-seed", str(seeds["primary_algorithm_seed"]),
            "--budget", str(params["wall_clock_sensitivity_budget_cap"]),
            "--time-limit-ms", str(params["wall_clock_sensitivity_time_limit_ms"]),
            "--workers", "1",  # Strictly single-core for uncontended wall-clock limits!
        ]
        if pol != "local_search":
            argv.extend(["--population-size", "6"])
        sub_batches.append((f"group_d_wall_clock_{pol}", campaign_dir / f"group_d_wc60_{pol}", argv))

    manifest_path = campaign_dir / "final_completion_manifest.json"
    group_reports: dict[str, dict] = {}
    env = version_info(ROOT)

    def write_completion_manifest(status: str) -> dict:
        tot_planned = sum(g.get("planned_unique", 0) for g in group_reports.values())
        tot_completed = sum(g.get("completed", 0) for g in group_reports.values())
        tot_failed = sum(g.get("failed", 0) for g in group_reports.values())
        tot_pending = sum(g.get("pending", 0) for g in group_reports.values())
        tot_verified = sum(g.get("verified_ok", 0) for g in group_reports.values())
        tot_open_runs = sum(g.get("open_order_runs", 0) for g in group_reports.values())
        all_errors = [e for g in group_reports.values() for e in g.get("verification_errors", [])]
        doc = dict(
            manifest_version="1.0",
            protocol_version=proto["protocol_version"],
            protocol_sha256=file_sha256(proto_path),
            status=status,
            started_at_utc=started_utc,
            updated_at_utc=_utc_now(),
            wall_clock_elapsed_s=round(perf_counter() - started, 2),
            campaign_dir=str(campaign_dir),
            workers_deterministic=workers,
            workers_wall_clock_sensitivity=1,
            seed_partitions=seeds,
            frozen_parameters=params,
            environment=env,
            totals=dict(
                planned_runs=2700,
                executed_planned=tot_planned,
                completed=tot_completed,
                failed=tot_failed,
                pending=tot_pending,
                verified_artifacts_ok=tot_verified,
                runs_with_open_orders=tot_open_runs,
                verification_error_count=len(all_errors),
            ),
            groups=group_reports,
            verification_errors=all_errors,
        )
        atomic_write_json(manifest_path, doc)
        return doc

    for name, bdir, argv in sub_batches:
        t0 = perf_counter()
        print(f"=== [CAMPAIGN] Starting {name} -> {bdir} ===", flush=True)
        rc = _run_or_resume(bdir, argv)
        rep = _verify_batch_dir(bdir)
        rep["exit_code"] = rc
        rep["elapsed_s"] = round(perf_counter() - t0, 2)
        group_reports[name] = rep
        write_completion_manifest("RUNNING")
        print(
            f"=== [CAMPAIGN] Finished {name}: completed={rep['completed']} verified={rep['verified_ok']} failed={rep['failed']} ({rep['elapsed_s']}s) ===",
            flush=True,
        )

    final_ok = all(
        g.get("exit_code") == 0 and g.get("failed") == 0 and not g.get("verification_errors")
        for g in group_reports.values()
    )
    final_doc = write_completion_manifest("COMPLETED_VERIFIED" if final_ok else "COMPLETED_WITH_ISSUES")
    print(f"=== [CAMPAIGN] Completion manifest: {manifest_path} (status={final_doc['status']}) ===", flush=True)
    return final_doc


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Execute preregistered final 30-seed frozen experiment campaign")
    parser.add_argument("--campaign-dir", type=Path, default=ROOT / "experiments/results/final_v1")
    parser.add_argument("--workers", type=int, default=max(1, min(os.cpu_count() or 1, 10)))
    args = parser.parse_args()
    doc = run_campaign(args.campaign_dir, workers=args.workers)
    raise SystemExit(0 if doc["status"] == "COMPLETED_VERIFIED" else 1)
