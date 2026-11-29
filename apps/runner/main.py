"""Reproducible headless experiment runner with resumable batches, duplicate detection, failure tracking, atomic manifests, and replay."""
from __future__ import annotations
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import csv
from datetime import datetime, timezone
import io
import json
from pathlib import Path
import shutil
import traceback

from warehouse_core.policies import (
    INTERRUPTION_MODES,
    INTERRUPTION_MODE_SPECS,
    POLICIES,
    POLICY_SPECS,
    get_policy_spec,
)
from warehouse_core.prediction import PREDICTORS
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.scenario import load_scenario
from warehouse_core.telemetry import METRIC_DEFINITIONS
from warehouse_core.telemetry.artifacts import (
    atomic_write_json,
    atomic_write_text,
    compute_run_key,
    make_run_id,
    replay_from_manifest,
    save_run,
    verify_run_artifacts,
    version_info,
)

ROOT = Path(__file__).resolve().parents[2]


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _policy_help() -> str:
    return "; ".join(f"{spec.id} ({spec.code}: {spec.short_name})" for spec in POLICY_SPECS)


def _resolve_scenario_files(scenario_arg: str) -> list[Path]:
    if scenario_arg == "all":
        return sorted((ROOT / "experiments/scenarios").glob("*.json"))
    if scenario_arg == "large_all":
        return sorted((ROOT / "experiments/scenarios/large_warehouse_v1").glob("*.json"))
    files: list[Path] = []
    for raw in [part.strip() for part in scenario_arg.split(",") if part.strip()]:
        p = Path(raw)
        if p.is_file():
            files.append(p)
        elif (ROOT / "experiments/scenarios" / f"{raw}.json").is_file():
            files.append(ROOT / "experiments/scenarios" / f"{raw}.json")
        else:
            files.append(ROOT / "experiments/scenarios/large_warehouse_v1" / f"{raw}.json")
    return files


def _summary_row(
    *,
    run_id: str,
    run_key: str,
    run_dir_name: str,
    scenario_name: str,
    scenario_seed: int,
    algorithm_seed: int,
    policy: str,
    policy_code: str,
    interruption_mode: str,
    predictor: str,
    population_size: int | None,
    metrics: dict,
) -> dict:
    return dict(
        run_id=run_id,
        run_key=run_key,
        run_dir=run_dir_name,
        status="COMPLETED",
        scenario=scenario_name,
        scenario_seed=scenario_seed,
        algorithm_seed=algorithm_seed,
        policy=policy,
        policy_code=policy_code,
        interruption_mode=interruption_mode,
        predictor=predictor,
        population_size=population_size,
        **{k: v for k, v in metrics.items() if not isinstance(v, (dict, list))},
    )


def _write_summary_csv(path: Path, rows: list[dict]) -> None:
    if not rows:
        return
    fieldnames: list[str] = []
    seen: set[str] = set()
    for row in rows:
        for k in row:
            if k not in seen:
                seen.add(k)
                fieldnames.append(k)
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=fieldnames)
    writer.writeheader()
    writer.writerows(rows)
    atomic_write_text(path, buf.getvalue())


def _quarantine_dir(batch_dir: Path, target: Path) -> Path:
    quarantine_root = batch_dir / "incomplete"
    quarantine_root.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S.%fZ")
    dest = quarantine_root / f"{target.name}-{stamp}"
    shutil.move(str(target), str(dest))
    return dest


def _load_existing_batch(batch_dir: Path) -> tuple[dict, dict[str, dict], dict[str, dict], list[dict]]:
    """Inspect an existing batch directory for resume: validate completed artifacts and quarantine partials."""
    manifest_path = batch_dir / "batch_manifest.json"
    existing_manifest: dict = {}
    if manifest_path.is_file():
        existing_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    completed_by_key: dict[str, dict] = {}
    failed_by_key: dict[str, dict] = {}
    summary_rows_by_key: dict[str, dict] = {}
    corrupt_quarantined: list[dict] = []

    # First check runs declared in existing batch_manifest.json.
    declared_dirs: set[str] = set()
    for rkey, rec in (existing_manifest.get("runs") or {}).items():
        status = rec.get("status")
        rel_dir = rec.get("run_dir")
        if status == "COMPLETED" and rel_dir:
            declared_dirs.add(rel_dir)
            rdir = batch_dir / rel_dir
            ok, errs = verify_run_artifacts(rdir)
            if ok:
                run_meta = json.loads((rdir / "run.json").read_text(encoding="utf-8"))
                metrics = json.loads((rdir / "metrics.json").read_text(encoding="utf-8"))
                completed_by_key[rkey] = rec
                summary_rows_by_key[rkey] = _summary_row(
                    run_id=run_meta["run_id"],
                    run_key=run_meta["run_key"],
                    run_dir_name=rel_dir,
                    scenario_name=run_meta["name"],
                    scenario_seed=int(run_meta["scenario_seed"]),
                    algorithm_seed=int(run_meta["algorithm_seed"]),
                    policy=run_meta["policy"],
                    policy_code=run_meta["policy_code"],
                    interruption_mode=run_meta.get("interruption_mode", "replanning"),
                    predictor=run_meta.get("predictor", "historical"),
                    population_size=run_meta.get("population_size"),
                    metrics=metrics,
                )
            else:
                if rdir.exists():
                    qpath = _quarantine_dir(batch_dir, rdir)
                    corrupt_quarantined.append(dict(run_key=rkey, old_dir=rel_dir, quarantined_to=str(qpath), errors=errs))
        elif status == "FAILED":
            failed_by_key[rkey] = rec

    # Also scan subdirectories (handles batches interrupted before manifest update or legacy directories).
    for child in sorted(batch_dir.iterdir()):
        if not child.is_dir() or child.name == "incomplete" or child.name in declared_dirs:
            continue
        ok, errs = verify_run_artifacts(child)
        if ok:
            run_meta = json.loads((child / "run.json").read_text(encoding="utf-8"))
            metrics = json.loads((child / "metrics.json").read_text(encoding="utf-8"))
            rkey = run_meta["run_key"]
            if rkey not in completed_by_key:
                completed_by_key[rkey] = dict(
                    run_id=run_meta["run_id"],
                    run_key=rkey,
                    status="COMPLETED",
                    run_dir=child.name,
                    attempts=1,
                    completed_at_utc=run_meta.get("completed_at_utc"),
                    wall_clock_run_ms=run_meta.get("wall_clock_run_ms"),
                )
                summary_rows_by_key[rkey] = _summary_row(
                    run_id=run_meta["run_id"],
                    run_key=rkey,
                    run_dir_name=child.name,
                    scenario_name=run_meta["name"],
                    scenario_seed=int(run_meta["scenario_seed"]),
                    algorithm_seed=int(run_meta["algorithm_seed"]),
                    policy=run_meta["policy"],
                    policy_code=run_meta["policy_code"],
                    interruption_mode=run_meta.get("interruption_mode", "replanning"),
                    predictor=run_meta.get("predictor", "historical"),
                    population_size=run_meta.get("population_size"),
                    metrics=metrics,
                )
        else:
            qpath = _quarantine_dir(batch_dir, child)
            corrupt_quarantined.append(dict(run_key=None, old_dir=child.name, quarantined_to=str(qpath), errors=errs))

    return existing_manifest, completed_by_key, failed_by_key, [
        dict(summary_rows_by_key=summary_rows_by_key, corrupt_quarantined=corrupt_quarantined)
    ]


def _execute_single_run_worker(payload: dict) -> dict:
    """Top-level picklable worker executing one simulation and atomically saving artifacts."""
    from warehouse_core.simulation.scenario import Scenario

    started_at = _utc_now()
    run_path = Path(payload["run_path"])
    try:
        scenario = Scenario.from_manifest(payload["scenario_manifest"])
        engine = Simulation(
            scenario,
            payload["policy"],
            payload["algorithm_seed"],
            payload["search_budget"],
            payload["time_limit_ms"],
            population_size=payload["population_size"],
            interruption_mode=payload["interruption_mode"],
            predictor=payload["predictor"],
        )
        engine.run()
        metrics = save_run(
            engine,
            run_path,
            payload["version"],
            run_id=payload["run_id"],
            run_key=payload["run_key"],
        )
        return dict(
            ok=True,
            run_key=payload["run_key"],
            started_at=started_at,
            completed_at=_utc_now(),
            metrics=metrics,
        )
    except Exception as exc:
        tb_lines = traceback.format_exc().strip().splitlines()
        return dict(
            ok=False,
            run_key=payload["run_key"],
            started_at=started_at,
            failed_at=_utc_now(),
            error_type=type(exc).__name__,
            error_message=str(exc),
            traceback_tail=tb_lines[-6:],
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="WareTwin reproducible coordination experiments")
    parser.add_argument("mode", choices=["run", "batch", "replay", "policies", "modes", "metrics"])
    parser.add_argument("--scenario", default="balanced", help="scenario name, JSON path, comma list, or all (batch)")
    parser.add_argument("--policy", choices=[*POLICIES, "all"], default="fifo", help=_policy_help())
    parser.add_argument(
        "--interruption-mode",
        choices=[*INTERRUPTION_MODES, "both"],
        default="replanning",
        help="H3 interruption response mode: replanning, simple_repair, or both (batch)",
    )
    parser.add_argument(
        "--predictor",
        choices=[*PREDICTORS],
        default="historical",
        help="duration predictor: physical (nominal geometry/process) or historical (online observed mean)",
    )
    parser.add_argument("--seed", type=int, default=42, help="first external scenario seed")
    parser.add_argument("--seeds", type=int, default=30, help="external scenario seed count for batch")
    parser.add_argument("--algorithm-seed", type=int, default=7)
    parser.add_argument("--budget", type=int, default=12, help="fixed candidate evaluation budget per decision")
    parser.add_argument("--population-size", type=int, default=None, help="optional GWO pack size (3..256); default scales with budget")
    parser.add_argument("--time-limit-ms", type=float, help="optional soft live budget; not deterministic")
    parser.add_argument("--output", type=Path, default=ROOT / "experiments/results")
    parser.add_argument("--batch-dir", type=Path, default=None, help="explicit output directory for this batch")
    parser.add_argument("--resume", type=Path, default=None, help="resume an existing batch directory cleanly")
    parser.add_argument("--manifest", type=Path, default=None, help="path to saved run.json or run dir for replay mode")
    parser.add_argument("--workers", type=int, default=1, help="parallel worker processes for deterministic fixed-budget batches (must be 1 with --time-limit-ms)")
    parser.add_argument("--fail-fast", action="store_true", help="abort batch immediately on first run failure")
    parser.add_argument("--no-retry-failed", action="store_true", help="do not retry previously failed runs on --resume")
    args = parser.parse_args(argv)

    if args.mode == "policies":
        print(json.dumps([spec.to_dict() for spec in POLICY_SPECS], ensure_ascii=False, indent=2))
        return 0
    if args.mode == "modes":
        print(json.dumps([spec.to_dict() for spec in INTERRUPTION_MODE_SPECS], ensure_ascii=False, indent=2))
        return 0
    if args.mode == "metrics":
        print(json.dumps(METRIC_DEFINITIONS, ensure_ascii=False, indent=2))
        return 0
    if args.mode == "replay":
        if args.manifest is None:
            parser.error("replay mode requires --manifest <path/to/run.json>")
        report = replay_from_manifest(args.manifest)
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0 if report["reproducible"] else 1

    if args.seeds < 1:
        parser.error("--seeds must be positive")
    if args.workers < 1:
        parser.error("--workers must be >= 1")
    if args.workers > 1 and args.time_limit_ms is not None:
        parser.error("--workers > 1 cannot be combined with --time-limit-ms (use 1 core for uncontended wall-clock limits)")
    if args.population_size is not None and not (3 <= args.population_size <= 256):
        parser.error("--population-size must be between 3 and 256")
    if args.mode == "run" and (args.policy == "all" or args.scenario == "all" or args.interruption_mode == "both" or "," in args.scenario):
        parser.error("use batch for all/multiple policies, scenarios, or both interruption modes")
    if args.resume is not None and args.batch_dir is not None:
        parser.error("specify at most one of --resume and --batch-dir")

    files = _resolve_scenario_files(args.scenario)
    policies = list(POLICIES) if args.policy == "all" else [args.policy]
    modes = list(INTERRUPTION_MODES) if args.interruption_mode == "both" else [args.interruption_mode]
    seeds = list(range(args.seed, args.seed + (args.seeds if args.mode == "batch" else 1)))

    resuming = args.resume is not None
    if resuming:
        output = args.resume
        if not output.is_dir():
            parser.error(f"resume directory does not exist: {output}")
    elif args.batch_dir is not None:
        output = args.batch_dir
        if (output / "batch_manifest.json").exists():
            parser.error(f"batch_manifest.json already exists in {output}; pass --resume to resume")
        output.mkdir(parents=True, exist_ok=True)
    else:
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S.%fZ")
        output = args.output / stamp
        output.mkdir(parents=True, exist_ok=False)

    version = version_info(ROOT)
    completed_by_key: dict[str, dict] = {}
    failed_by_key: dict[str, dict] = {}
    summary_rows_by_key: dict[str, dict] = {}
    corrupt_quarantined: list[dict] = []
    existing_manifest: dict = {}
    if resuming:
        existing_manifest, completed_by_key, failed_by_key, aux = _load_existing_batch(output)
        summary_rows_by_key = aux[0]["summary_rows_by_key"]
        corrupt_quarantined = aux[0]["corrupt_quarantined"]

    # Build deduplicated execution plan keyed by canonical run_key.
    planned_specs: list[dict] = []
    seen_in_plan: set[str] = set()
    skipped_duplicates: list[dict] = list(existing_manifest.get("skipped_duplicates") or [])
    claimed_dirs: dict[str, str] = {
        rec["run_dir"]: rkey for rkey, rec in completed_by_key.items() if rec.get("run_dir")
    }

    for file in files:
        for seed in seeds:
            scenario = load_scenario(file, seed)
            scen_manifest = scenario.manifest()
            for policy in policies:
                spec = get_policy_spec(policy)
                for imode in modes:
                    rkey = compute_run_key(
                        scen_manifest,
                        policy=policy,
                        interruption_mode=imode,
                        predictor=args.predictor,
                        algorithm_seed=args.algorithm_seed,
                        search_budget=args.budget,
                        population_size=args.population_size,
                        time_limit_ms=args.time_limit_ms,
                    )
                    rid = make_run_id(
                        scenario_name=scenario.name,
                        scenario_seed=seed,
                        algorithm_seed=args.algorithm_seed,
                        policy=policy,
                        interruption_mode=imode,
                        predictor=args.predictor,
                        search_budget=args.budget,
                        run_key=rkey,
                        population_size=args.population_size,
                        time_limit_ms=args.time_limit_ms,
                    )
                    if rkey in seen_in_plan:
                        skipped_duplicates.append(
                            dict(run_id=rid, run_key=rkey, reason="duplicate_in_plan", detected_at_utc=_utc_now())
                        )
                        continue
                    seen_in_plan.add(rkey)
                    base_folder = (
                        f"{scenario.name}-{seed}-{policy}"
                        if imode == "replanning"
                        else f"{scenario.name}-{seed}-{policy}-{imode}"
                    )
                    if base_folder in claimed_dirs and claimed_dirs[base_folder] != rkey:
                        folder_name = f"{base_folder}-{rkey[:8]}"
                    else:
                        folder_name = base_folder
                    claimed_dirs[folder_name] = rkey
                    planned_specs.append(
                        dict(
                            run_id=rid,
                            run_key=rkey,
                            folder_name=folder_name,
                            scenario=scenario,
                            scenario_name=scenario.name,
                            scenario_seed=seed,
                            policy=policy,
                            policy_code=spec.code,
                            interruption_mode=imode,
                        )
                    )

    batch_runs: dict[str, dict] = {}
    batch_runs.update(completed_by_key)
    batch_runs.update(failed_by_key)

    failures_list: list[dict] = []
    failures_path = output / "failures.jsonl"
    if resuming and failures_path.is_file():
        failures_list = [
            json.loads(line) for line in failures_path.read_text(encoding="utf-8").splitlines() if line.strip()
        ]

    batch_id = existing_manifest.get("batch_id") or f"batch-{output.name}"
    created_at = existing_manifest.get("created_at_utc") or _utc_now()
    ordered_keys: list[str] = list(existing_manifest.get("ordered_run_keys") or [])
    for item in planned_specs:
        if item["run_key"] not in ordered_keys:
            ordered_keys.append(item["run_key"])

    def persist_batch_manifest(status: str) -> None:
        comp_cnt = sum(1 for r in batch_runs.values() if r.get("status") == "COMPLETED")
        fail_cnt = sum(1 for r in batch_runs.values() if r.get("status") == "FAILED")
        pending_cnt = sum(1 for k in ordered_keys if k not in batch_runs)
        manifest = dict(
            manifest_version="2.0",
            batch_id=batch_id,
            status=status,
            created_at_utc=created_at,
            updated_at_utc=_utc_now(),
            resumed=resuming,
            parameters=dict(
                mode=args.mode,
                scenario=args.scenario,
                policies=policies,
                interruption_modes=modes,
                predictor=args.predictor,
                first_seed=args.seed,
                seed_count=len(seeds),
                algorithm_seed=args.algorithm_seed,
                search_budget=args.budget,
                population_size=args.population_size,
                time_limit_ms=args.time_limit_ms,
            ),
            environment=version,
            ordered_run_keys=ordered_keys,
            counts=dict(
                planned_unique=len(ordered_keys),
                completed=comp_cnt,
                failed=fail_cnt,
                pending=pending_cnt,
                skipped_duplicates=len(skipped_duplicates),
                quarantined_corrupt=len(corrupt_quarantined),
            ),
            skipped_duplicates=skipped_duplicates,
            quarantined_corrupt=corrupt_quarantined,
            runs=batch_runs,
        )
        atomic_write_json(output / "batch_manifest.json", manifest)

    def current_summary_rows() -> list[dict]:
        ordered = [summary_rows_by_key[k] for k in ordered_keys if k in summary_rows_by_key]
        extras = [summary_rows_by_key[k] for k in sorted(summary_rows_by_key) if k not in ordered_keys]
        return ordered + extras

    persist_batch_manifest("RUNNING")
    if summary_rows_by_key:
        _write_summary_csv(output / "summary.csv", current_summary_rows())

    had_failure = False
    pending_items: list[dict] = []
    for item in planned_specs:
        rkey = item["run_key"]
        rid = item["run_id"]
        if rkey in completed_by_key:
            skipped_duplicates.append(
                dict(run_id=rid, run_key=rkey, reason="already_completed_on_resume", detected_at_utc=_utc_now())
            )
            persist_batch_manifest("RUNNING")
            continue
        if rkey in failed_by_key and args.no_retry_failed:
            had_failure = True
            continue
        pending_items.append(item)

    def _record_success(item: dict, attempt_no: int, started_at: str, completed_at: str, metrics: dict) -> None:
        rkey = item["run_key"]
        rid = item["run_id"]
        run_path = output / item["folder_name"]
        completed_by_key[rkey] = dict(
            run_id=rid,
            run_key=rkey,
            status="COMPLETED",
            run_dir=item["folder_name"],
            scenario=item["scenario_name"],
            scenario_seed=item["scenario_seed"],
            algorithm_seed=args.algorithm_seed,
            policy=item["policy"],
            policy_code=item["policy_code"],
            interruption_mode=item["interruption_mode"],
            predictor=args.predictor,
            attempts=attempt_no,
            started_at_utc=started_at,
            completed_at_utc=completed_at,
            wall_clock_run_ms=metrics.get("wall_clock_run_ms"),
            sim_time_s=metrics.get("sim_time_s"),
            completed_orders=metrics.get("completed_orders"),
            open_orders=metrics.get("open_orders"),
            completion_cohort_complete=metrics.get("completion_cohort_complete"),
        )
        batch_runs[rkey] = completed_by_key[rkey]
        failed_by_key.pop(rkey, None)
        summary_rows_by_key[rkey] = _summary_row(
            run_id=rid,
            run_key=rkey,
            run_dir_name=item["folder_name"],
            scenario_name=item["scenario_name"],
            scenario_seed=item["scenario_seed"],
            algorithm_seed=args.algorithm_seed,
            policy=item["policy"],
            policy_code=item["policy_code"],
            interruption_mode=item["interruption_mode"],
            predictor=args.predictor,
            population_size=args.population_size,
            metrics=metrics,
        )
        _write_summary_csv(output / "summary.csv", current_summary_rows())
        persist_batch_manifest("RUNNING")
        print(
            json.dumps(
                dict(
                    run=str(run_path),
                    run_id=rid,
                    policy=item["policy"],
                    policy_code=item["policy_code"],
                    interruption_mode=item["interruption_mode"],
                    completed=metrics["completed_orders"],
                    open=metrics["open_orders"],
                    mean_s=metrics["mean_completion_s"],
                )
            ),
            flush=True,
        )

    def _record_failure(
        item: dict,
        attempt_no: int,
        started_at: str,
        failed_at: str,
        error_type: str,
        error_message: str,
        traceback_tail: list[str],
    ) -> None:
        nonlocal had_failure
        had_failure = True
        rkey = item["run_key"]
        rid = item["run_id"]
        run_path = output / item["folder_name"]
        if run_path.exists():
            _quarantine_dir(output, run_path)
        fail_rec = dict(
            run_id=rid,
            run_key=rkey,
            status="FAILED",
            run_dir=item["folder_name"],
            scenario=item["scenario_name"],
            scenario_seed=item["scenario_seed"],
            algorithm_seed=args.algorithm_seed,
            policy=item["policy"],
            policy_code=item["policy_code"],
            interruption_mode=item["interruption_mode"],
            predictor=args.predictor,
            attempts=attempt_no,
            started_at_utc=started_at,
            failed_at_utc=failed_at,
            error_type=error_type,
            error_message=error_message,
            traceback_tail=traceback_tail,
        )
        failed_by_key[rkey] = fail_rec
        batch_runs[rkey] = fail_rec
        failures_list.append(fail_rec)
        atomic_write_text(
            failures_path,
            "".join(json.dumps(r, ensure_ascii=False, allow_nan=False) + "\n" for r in failures_list),
        )
        persist_batch_manifest("RUNNING")
        print(
            json.dumps(dict(run_id=rid, status="FAILED", error_type=error_type, error=error_message)),
            flush=True,
        )

    if args.workers > 1 and len(pending_items) > 1:
        items_by_key = {item["run_key"]: item for item in pending_items}
        attempts_by_key: dict[str, int] = {}
        payloads: list[dict] = []
        for item in pending_items:
            rkey = item["run_key"]
            run_path = output / item["folder_name"]
            if run_path.exists():
                _quarantine_dir(output, run_path)
            attempts_by_key[rkey] = int(batch_runs.get(rkey, {}).get("attempts", 0)) + 1
            payloads.append(
                dict(
                    run_id=item["run_id"],
                    run_key=rkey,
                    run_path=str(run_path),
                    scenario_manifest=item["scenario"].manifest(),
                    policy=item["policy"],
                    interruption_mode=item["interruption_mode"],
                    predictor=args.predictor,
                    algorithm_seed=args.algorithm_seed,
                    search_budget=args.budget,
                    population_size=args.population_size,
                    time_limit_ms=args.time_limit_ms,
                    version=version,
                )
            )
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            futures = {pool.submit(_execute_single_run_worker, p): p["run_key"] for p in payloads}
            for fut in as_completed(futures):
                rkey = futures[fut]
                item = items_by_key[rkey]
                attempt_no = attempts_by_key[rkey]
                try:
                    res = fut.result()
                except Exception as exc:
                    _record_failure(
                        item,
                        attempt_no,
                        _utc_now(),
                        _utc_now(),
                        type(exc).__name__,
                        str(exc),
                        traceback.format_exc().strip().splitlines()[-6:],
                    )
                    if args.fail_fast:
                        persist_batch_manifest("COMPLETED_WITH_FAILURES")
                        raise
                    continue
                if res["ok"]:
                    _record_success(item, attempt_no, res["started_at"], res["completed_at"], res["metrics"])
                else:
                    _record_failure(
                        item,
                        attempt_no,
                        res["started_at"],
                        res["failed_at"],
                        res["error_type"],
                        res["error_message"],
                        res["traceback_tail"],
                    )
                    if args.fail_fast:
                        persist_batch_manifest("COMPLETED_WITH_FAILURES")
                        raise RuntimeError(f"{res['error_type']}: {res['error_message']}")
    else:
        for item in pending_items:
            rkey = item["run_key"]
            rid = item["run_id"]
            attempt_no = int(batch_runs.get(rkey, {}).get("attempts", 0)) + 1
            started_at = _utc_now()
            run_path = output / item["folder_name"]
            if run_path.exists():
                _quarantine_dir(output, run_path)
            try:
                engine = Simulation(
                    item["scenario"],
                    item["policy"],
                    args.algorithm_seed,
                    args.budget,
                    args.time_limit_ms,
                    population_size=args.population_size,
                    interruption_mode=item["interruption_mode"],
                    predictor=args.predictor,
                )
                engine.run()
                metrics = save_run(engine, run_path, version, run_id=rid, run_key=rkey)
                _record_success(item, attempt_no, started_at, _utc_now(), metrics)
            except Exception as exc:
                tb_lines = traceback.format_exc().strip().splitlines()
                _record_failure(
                    item,
                    attempt_no,
                    started_at,
                    _utc_now(),
                    type(exc).__name__,
                    str(exc),
                    tb_lines[-6:],
                )
                if args.fail_fast:
                    persist_batch_manifest("COMPLETED_WITH_FAILURES")
                    raise

    any_failed = had_failure or any(r.get("status") == "FAILED" for r in batch_runs.values())
    persist_batch_manifest("COMPLETED_WITH_FAILURES" if any_failed else "COMPLETED")
    if summary_rows_by_key:
        _write_summary_csv(output / "summary.csv", current_summary_rows())
    print(f"Summary: {output / 'summary.csv'}")
    return 1 if any_failed else 0
