> **[HISTORICAL ARCHIVE — Source Revision `5538385` / Benchmark Core SHA-256 `d9585f789275bfc977a5911f0d85e8b367bf1a04663247487ca099a7b9955201`]**
> Preserved verbatim from the frozen 2,700-run benchmark revision for audit and reproducibility. Do not treat historical test counts in this archive as validation of post-refactoring architectural changes; see `docs/BENCHMARK_REPRODUCIBILITY.md` and `docs/PROPOSAL_TRACEABILITY.md` for current validation.

# WareTwin Final Software Quality, Correctness & Reproducibility Audit

**Project Title:** Integrated Optimization of Order Preparation and Conveyor Flow in Multi-Zone Warehouses  
**Repository:** `https://github.com/EdipMangtay/WareHouse`  
**Audit Date:** 2026-11-28  
**Reference Base Commit:** `4e822d0` (`main`) + final audit hardening & documentation updates  
**Authoritative Requirements Source:** [`Project+Proposal.pdf`](../Project+Proposal.pdf)  
**Environment:** `macOS-27.2.1-arm64-arm-64bit-Mach-O` (Apple Silicon ARM64, 12 logical CPUs, 36.0 GiB RAM), `Python 3.14.6` (`apps/api/.venv`), `Node v26.12.1`, `npm 11.20.0`

---

## 1. Overall Readiness Verdict (Honest Gate Assessment)

> **Audit Status: CONDITIONAL PASS — Do Not Declare Unconditionally Ready Until Browser E2E Is Verified**
>
> - **All Automated Software, Physical, Optimization, Statistical, API/WS, Contract, Build, Replay & Integrity Gates: `PASS` (`325` Python tests + `99` frontend Vitest tests + `2,700/2,700` `COMPLETED_VERIFIED` frozen-protocol runs + `0.000 MiB` memory leak).**
> - **Unverified Mandatory Item Blocking Unconditional Sign-Off:** Live automated **Chrome end-to-end browser interaction testing** (`/#research` and `/#warehouse`) could not execute because host Chrome remote debugging (`DevToolsActivePort`) is disabled (`/Users/mangtay/Library/Application Support/Google/Chrome/DevToolsActivePort` `ENOENT`). Per project governance, the project is **not** declared unconditionally ready until interactive browser E2E verification is executed with Chrome remote debugging enabled (or manually completed against the live app running at `http://127.0.0.1:5173/#research`).
> - **Remaining Non-Code Academic Artifacts:** External Capstone oral defense presentation slide deck (`T8`; all technical/proposal documentation deliverables including `docs/LITERATURE_MATRIX.md` [`O1`] and `docs/LICENSE_INVENTORY.md` [`§5.4`] are now complete).

---

## 2. Executed Verification Matrix (Verbatim Observed Results)

| # | Audit Category | Exact Executed Command | Observed Result |
|---|---|---|---|
| 1 | Dependency integrity | `apps/api/.venv/bin/python -m pip check` | **PASS** — `No broken requirements found.` |
| 2 | Bytecode compilation | `apps/api/.venv/bin/python -m compileall -q packages apps/api/app apps/runner experiments` | **PASS** — Exit code `0` |
| 3 | Complete Python suite (unit, physical invariants, randomized stress, GWO, Eq. 1, H3, prediction, infrastructure, statistics, API/WS, legacy/commerce/navigation, final edge-case audit) | `TWIN_DB=/tmp/twin_validate.db apps/api/.venv/bin/python -m pytest tests apps/api/tests -q` (via `bash scripts/validate.sh`) | **PASS — `325 passed` in `374.15 s` (`0` failed)** (`174` research + `151` legacy/API) |
| 4 | Frontend unit & regression tests | `npm --prefix apps/web test` (via `bash scripts/validate.sh`) | **PASS — `12` test files, `99 passed` in `26.91 s`** (`0` failed; non-fatal Vite `esbuild`/`oxc` deprecation warning) |
| 5 | TypeScript typecheck & production build | `npm --prefix apps/web run build` (`tsc --noEmit && vite build`) | **PASS — `790` modules transformed, built in `2.55 s`** (non-fatal >500 kB chunk warning) |
| 6 | Wire contract schema sync (`v2.0`) | `apps/api/.venv/bin/python scripts/export_contracts.py --check` | **PASS** — `Contract schema is current` |
| 7 | Legacy layout navigation reachability | `apps/api/.venv/bin/python scripts/validate_navigation.py --preset all` | **PASS** — `small` (55), `medium` (111), `large` (331), `mega` (601); all strongly connected |
| 8 | Adversarial edge-case, concurrency & batch-recovery audit | `TWIN_DB=/tmp/twin_audit_edge.db apps/api/.venv/bin/python -m pytest tests/test_final_audit.py -v` | **PASS — `5 passed` in `8.29 s`** (see §3 below) |
| 9 | Deterministic manifest replay (`experiments/results/final_v1/`) | `replay_from_manifest` on `near_capacity-1001-gwo_integrated`, `balanced-1001-fifo`, `hot_zone-1001-order_aware`, `belt_stop-1001-gwo_integrated` | **PASS — `4 / 4` exact bit-for-bit matches** (`events_match=True`, `orders_match=True`, `decisions_match=True`, `metrics_match=True`, `artifacts_valid=True`) |
| 10 | Scientific experiment integrity & source-hash alignment | `tests/test_final_audit.py::test_final_campaign_artifacts_match_frozen_protocol_and_current_core_source_hash` + on-disk CRN & seed audit | **PASS** — `2,700 / 2,700` `COMPLETED_VERIFIED`, `0` failed, `0` open orders, `0` SHA-256 errors, `0` pilot/final seed overlap, exact CRN parity across `B1–P1` & `simple_repair`, and live `core_source_sha256` matches campaign verbatim (`d9585f789275bfc977a5911f0d85e8b367bf1a04663247487ca099a7b9955201`) |
| 11 | Performance & memory profiling | Uninstrumented `perf_counter` + `ru_maxrss` across 15 runs (`balanced`, `near_capacity`, `belt_stop` × `B1–P1`) + 3-run `tracemalloc` leak check | **PASS** — Peak process RSS `31.6 MiB`; **`0.000 MiB` post-GC leak** across consecutive `P1` runs (see §4) |
| 12 | Patch whitespace hygiene | `git diff --check` | **PASS** — Exit code `0` |
| 13 | Automated Chrome DevTools E2E browser interaction tests | `browser` subagent targeting `http://127.0.0.1:5173/#research` & `#warehouse` (with live `bash start.sh large` running) | **BLOCKED / UNVERIFIED** — Host Chrome remote debugging `DevToolsActivePort` not enabled (`ENOENT`) |

---

## 3. Edge-Case, Stress, Concurrency & Policy-Parity Audit Findings

All requested adversarial cases are now permanently covered in [`tests/test_final_audit.py`](../tests/test_final_audit.py) alongside existing core/API/infrastructure test suites:

- **Invalid Inputs:** Rejected cleanly (`ValueError` on `tick_s <= 0`, fixed-timestep belt CFL violation, boolean capacity inputs; HTTP `422` on path-traversal scenario strings, `search_budget = 0`, `population_size = 2`, unknown predictor, negative `commitment_s`, and forbidden extra fields under `ConfigDict(extra="forbid")`; HTTP `400`/`404` on SVG figure path traversal).
- **Overlapping Interruptions & Minimal Capacity Boundaries:** Tested simultaneous overlapping `ROBOT_FAILURE` (`Z1-R1`, `Z3-R1`) + `BELT_STOP` + `PACKING_FAILURE` (`P1`) on the tightest legal warehouse (`robots=1`, `buffer_slots=1` per zone, `consolidation_slots=4` for 4-zone orders, `packing_stations=1`) across all 5 policies (`B1–P1`) and `P1 simple_repair`. All 6 runs completed `5/5` orders with `0` open orders and `0` physical invariant violations.
- **Parallel Sessions, 8-Session Lock, Client Disconnect & Reset:** Launched 10 concurrent `POST /api/research/sessions` calls via `ThreadPoolExecutor`: `SessionRegistry._lock` allowed exactly `8` creations (`201`) and cleanly rejected `2` (`400`). Verified WebSocket abrupt client disconnect + reconnect to the exact same session ID returning the authoritative revision (`tick=5`), strict isolation of parallel sessions (`other_sid` remained at `tick=0`), clean `RESET` (`generation=1`, `tick=0`), and slot reclamation after `DELETE`.
- **Incomplete & Corrupt Experiment Batches:** Simulated a mid-batch crash (`run.json` deleted on seed `6002`) and SHA-256 artifact corruption (`metrics.json` tampered on seed `6003`). `apps.runner --resume` quarantined both directories into `incomplete/` (`quarantined_corrupt=2`), skipped intact seed `6001` (`skipped_duplicates >= 1`), and recomputed seeds `6002–6003` to `COMPLETED` with `3/3` SHA-256 artifacts verified.
- **Equal Physical Capabilities & Observable Information Across `B1–P1`:** Verified across `tests/test_policies.py`, `tests/test_candidate_evaluation.py`, and `tests/test_final_audit.py` that all five policies share identical `Config`, robot eligibility (`choose_robot`), readiness-order packing, atomic buffers/consolidation, shared `ScheduleBuilder`, CRN external streams, and zero access to hidden future orders, future incidents, or realized pick durations.

---

## 4. Performance & Memory Profiling Results

Measured uninstrumented on single core (`macOS-27.2.1 ARM64`, Python `3.14.6`, seed `1001`, `budget=12`, `pop=4`, `predictor=historical`):

| Scenario | Policy | Total Wall-Clock (ms) | Mean Decision (ms) | P95 Decision (ms) | Ticks | Rollout Evals | Process Max RSS (MiB) |
|---|---|---:|---:|---:|---:|---:|---:|
| `balanced` | B1 (`fifo`) | 23.1 | 0.15 | 0.27 | 222 | 0 | 24.2 |
| `balanced` | B2 (`order_aware`) | 21.3 | 0.15 | 0.29 | 222 | 0 | 24.2 |
| `balanced` | B3 (`gwo_conveyor`) | 1,350.6 | 31.78 | 103.93 | 222 | 432 | 25.0 |
| `balanced` | B4 (`local_search`) | 702.4 | 16.35 | 51.70 | 222 | 420 | 25.3 |
| `balanced` | P1 (`gwo_integrated`) | 1,349.5 | 31.75 | 102.97 | 222 | 420 | 25.6 |
| `near_capacity` | B1 (`fifo`) | 138.8 | 0.71 | 1.70 | 583 | 0 | 29.3 |
| `near_capacity` | B2 (`order_aware`) | 139.7 | 0.72 | 1.68 | 583 | 0 | 29.3 |
| `near_capacity` | B3 (`gwo_conveyor`) | 25,497.7 | 267.61 | 519.24 | 583 | 1,104 | 30.9 |
| `near_capacity` | B4 (`local_search`) | 21,671.1 | 229.74 | 492.92 | 571 | 1,104 | 31.3 |
| `near_capacity` | P1 (`gwo_integrated`) | 22,839.8 | 252.98 | 519.47 | 543 | 1,044 | 31.4 |
| `belt_stop` | B1 (`fifo`) | 37.9 | 0.25 | 0.62 | 321 | 0 | 31.5 |
| `belt_stop` | B2 (`order_aware`) | 36.7 | 0.25 | 0.60 | 321 | 0 | 31.5 |
| `belt_stop` | B3 (`gwo_conveyor`) | 3,842.0 | 76.33 | 182.37 | 321 | 552 | 31.5 |
| `belt_stop` | B4 (`local_search`) | 2,283.2 | 45.15 | 114.26 | 321 | 552 | 31.5 |
| `belt_stop` | P1 (`gwo_integrated`) | 4,029.0 | 80.05 | 184.93 | 338 | 552 | 31.6 |

**Memory Leak Verification (`tracemalloc` across 3 consecutive full `P1` `balanced` runs):**
- Run 1: retained in engine `1.73 MiB`, peak `1.76 MiB`, after `del eng; gc.collect()` → **`0.000 MiB`**
- Run 2: retained in engine `1.88 MiB`, peak `1.90 MiB`, after `del eng; gc.collect()` → **`0.000 MiB`**
- Run 3: retained in engine `1.88 MiB`, peak `1.90 MiB`, after `del eng; gc.collect()` → **`0.000 MiB`**

---

## 5. Confirmed Defects & Misleading Documentation Cleaned in This Audit

| Finding | Fix Applied | Scientific Behavior Changed? |
|---|---|---|
| Obsolete dead stub `apps/web/src/state/mock.ts` (zero imports anywhere, self-marked safe to delete) | Removed `apps/web/src/state/mock.ts` cleanly | No |
| `.github/workflows/ci.yml` ran `python -m apps.runner` without `PYTHONPATH=packages` and omitted `validate_navigation.py --preset all` | Added `env: { PYTHONPATH: packages }` and `python scripts/validate_navigation.py --preset all` | No |
| `scripts/validate.sh` omitted `TWIN_DB` isolation (risked writing repo SQLite DB), `pip check`, and navigation checks | Set `export TWIN_DB="${TWIN_DB:-/tmp/twin_validate.db}"` and added `pip check` + `validate_navigation.py --preset all` | No |
| `apps/api/Dockerfile` did not copy `docs/results`, preventing `/api/research/results` & SVG serving in container builds | Added `COPY docs/results ./docs/results` | No |
| `README.md` referenced obsolete "8 scenarios", `--budget 24`, and pre-upgrade end-of-candidate timeout semantics | Updated to actual 13 regimes, frozen v1.0.0 protocol commands, `docs/FINAL_RESULTS_REPORT.md`, and `docs/FINAL_VALIDATION.md` | No |
| `docs/validation.md` presented October 2026 prototype counts (`153` Python / `71` Web) without clarifying archival status | Preserved full historical record untouched and added clear archival banner pointing to `docs/FINAL_VALIDATION.md` & `docs/FINAL_RESULTS_REPORT.md` | No |

**Invalidated Experiments:** **None (`0`)**. Because zero changes were made to `packages/warehouse_core/` or `apps/runner/`, `version_info(ROOT)["core_source_sha256"]` remains identical (`d9585f789275bfc977a5911f0d85e8b367bf1a04663247487ca099a7b9955201`) to all `2,700` completed runs in `experiments/results/final_v1/` and [`docs/results/final_completion_manifest.json`](results/final_completion_manifest.json).

---

## 6. Final Acceptance Checklist Mapped to Every Proposal Requirement

| Proposal ID | Requirement Summary | Status | Verifiable Evidence |
|---|---|---|---|
| **O1** | Literature comparison, assumption alignment, decision scope & experimental protocol | **PASS** | `docs/LITERATURE_MATRIX.md` (all 13 references + scope/assumption matrix), `docs/LICENSE_INVENTORY.md` (§5.4), `experiments/frozen_protocol.json`, `docs/FROZEN_PROTOCOL.md`, `docs/experiment-protocol.md` |
| **O2** | Configurable 4-zone simulation core passing validation examples | **PASS** | `packages/warehouse_core/`, `docs/physical-validation.md`, `84` physical/core tests + `test_final_audit.py` |
| **O3** | Local robot-assignment rule, conveyor reservations, `B1` FIFO & `B2` order-oriented policy | **PASS** | `resources/robots.py`, `planning/reservations.py`, `policies/reference.py`, `tests/test_policies.py` (`12` tests) |
| **O4** | Integrated GWO (`P1`), conveyor-only GWO (`B3`), integrated LS (`B4`) & pilot calibration | **PASS** | `optimization/{base,gwo,local_search,evaluation,representation}.py`, `docs/PILOT_STUDY.md`, `docs/FROZEN_PROTOCOL.md`, `tests/test_gwo_optimizer.py` (`13`), `test_candidate_evaluation.py` (`10`), `test_pilot_and_protocol.py` (`3`) |
| **O5** | Rolling-horizon replanning, short commitment interval & ≥3 interruption types + H3 modes | **PASS** | `coordination/coordinator.py`, `planning/scheduler.py:simple_repair_schedule`, `tests/test_rolling_horizon_h3.py` (`10`), `test_final_audit.py` |
| **O6** | Comparative evaluation across ≥30 independent external scenario seeds | **PASS** | `2,700 / 2,700` `COMPLETED_VERIFIED` runs (`seeds 1001..1030`), `docs/results/final_analysis.json`, 10 SVGs, `docs/FINAL_RESULTS_REPORT.md` |
| **O7** | Order-tracking & decision-review interface, code, scenarios, logs & technical docs | **Conditional PASS** | All components, API/WS tests, Vitest tests, production build & verified dashboard pass; live Chrome E2E click-through blocked by disabled host `DevToolsActivePort` |
| **H1** | Joint preparation + conveyor (`P1`) vs. conveyor-only (`B3`) | **PASS (Partially Supported)** | `9/13` scenarios Holm-significant (`near_capacity -7.16%`, `hot_zone -4.04%`, `0` degraded, `4` structural ties); `docs/FINAL_RESULTS_REPORT.md` §5.1 |
| **H2** | Integrated GWO (`P1`) vs. Integrated LS (`B4`) and Order-Oriented (`B2`) | **PASS (Partially Supported)** | `2/13` Holm-significant vs. `B4` (`near_capacity -1.18%`, `belt_stop -0.28%`, `100%` feasible, holds edge under `60 ms` cap); `9/13` vs. `B2`; `docs/FINAL_RESULTS_REPORT.md` §5.2 |
| **H3** | Full rolling-horizon replanning vs. simple repair after interruptions | **PASS (Unsupported per-scenario Holm)** | `0/4` scenarios Holm-significant (pooled `-0.11 s`, `p_raw=0.0045` at `+19.01%` latency); honestly reported in `docs/FINAL_RESULTS_REPORT.md` §5.3 |
| **PC-1 – PC-11** | All 11 hard physical, isolation, zero-leakage, single-authority & reproducibility invariants | **PASS (11 / 11)** | Per-tick `assert_invariants`, `325` Python tests, `99` frontend tests, `4/4` exact manifest replays, `core_source_sha256` match |
| **Legacy Preservation** | Preserve `#warehouse`, `#shop`, `#track`, `#admin`, 3D assets, navigation & commerce isolation | **PASS** | `151/151` legacy/API Python tests, `94/94` legacy frontend tests, `4/4` navigation presets (`small`/`medium`/`large`/`mega`) |

---

## 7. Unresolved Limitations & Closing Action

1. **Automated Chrome DevTools E2E Verification Pending Host Setting:** To close the single remaining unverified gate, enable remote debugging in Google Chrome (`chrome://inspect/#remote-debugging`) so `/Users/mangtay/Library/Application Support/Google/Chrome/DevToolsActivePort` is created, then re-run the browser E2E walkthrough against the live running server (`http://127.0.0.1:5173/#research` and `http://127.0.0.1:5173/#warehouse`).
2. **Non-Code Academic Deliverables:** Authoring the standalone Term 1 literature source-assumption matrix (`O1` partial) and oral defense presentation deck (`T8`) remains outside code automation.
3. **Raw Local Dataset Footprint:** The `2,700` raw run folders stay locally in gitignored `experiments/results/final_v1/`, while version-controlled summary manifests, `final_analysis.json`, and all 10 vector SVG figures are archived under `docs/results/`.
