> **[HISTORICAL ARCHIVE — Source Revision `5538385` / Benchmark Core SHA-256 `d9585f789275bfc977a5911f0d85e8b367bf1a04663247487ca099a7b9955201`]**
> Preserved verbatim from the frozen 2,700-run benchmark revision for audit and reproducibility. Do not treat historical test counts in this archive as validation of post-refactoring architectural changes; see `docs/BENCHMARK_REPRODUCIBILITY.md` and `docs/PROPOSAL_TRACEABILITY.md` for current validation.

# Requirements Traceability Matrix & Comprehensive Gap Analysis

**Project Title:** Integrated Optimization of Order Preparation and Conveyor Flow in Multi-Zone Warehouses  
**Repository:** `https://github.com/EdipMangtay/WareHouse`  
**Authoritative Requirements Source:** [`Project+Proposal.pdf`](../Project+Proposal.pdf) (October 2026 — İstinye University, B.Sc. Software Engineering Capstone Project)  
**Audit Date:** 2026-11-28  
**Audited Git Commit:** `2e2de3b` on `main` (working tree clean except `AGENTS.md`, `docs/PROJECT_PROGRESS.md`, `docs/REQUIREMENTS_TRACEABILITY.md`, and untracked `Project+Proposal.pdf`)

> **Completion Standard:** No requirement is marked **Verified Complete** unless both working production code AND automated validation/artifacts exist and were verified on commit `2e2de3b`.

---

## 1. Status Legend & Severity/Priority Scale

- **Status:**
  - `Verified Complete` — Implemented in production code, aligned with `Project+Proposal.pdf`, and verified by executed tests/artifacts.
  - `Partially Implemented` — Core working code exists, but specific proposal requirements, edge cases, metrics, tests, or alignments are missing or contradictory.
  - `Not Implemented` — Required capability or academic deliverable does not yet exist in the repository.
- **Severity:** `Critical` (blocks hypothesis evaluation, violates proposal semantics, or risks scientific validity) · `High` (major functional/analytical/UI/methodology gap) · `Medium` (quality, calibration, contract, or concurrency defect) · `Low` (cleanup, minor UI/doc polish).
- **Priority:** `P0` (Phase 1 — immediate correctness & H3/metric alignment) · `P1` (Phase 2 — search refinement, calibration & scenario expansion) · `P2` (Phase 3 — UI decision-review completeness & contract/race hardening) · `P3` (Phase 4–5 — 30-seed frozen experiments, statistical analysis & academic deliverables).

---

## 2. Measurable Objectives Traceability Matrix (`O1–O7`, Proposal §3.2)

### `O1` — Literature Comparison, Assumption Alignment, Decision Scope & Experimental Protocol
- **Status:** `Verified Complete` *(Completed & verified 2026-11-28)*
- **Current Implementation:** All 13 proposal references (`Barnhart et al. 2024`, `Brown 2022`, `Cainiao`, `FastAPI`, `Gzara et al. 2020`, `Kato & Okumura 2026`, `Komaki & Kayvanfar 2015`, `Mirjalili et al. 2014`, `React Three Fiber`, `Three.js`, `Wang et al. 2026`, `Xie et al. 2019`, `Zhong et al. 2022`) are compared systematically in `docs/LITERATURE_MATRIX.md` with finalized decision scope and assumption alignment; third-party package versions, licenses, and safety scope are documented in `docs/LICENSE_INVENTORY.md`; the finalized pre-registered experimental protocol is versioned in `experiments/frozen_protocol.json`, `docs/FROZEN_PROTOCOL.md`, and `docs/experiment-protocol.md`.
- **Exact Source Files & Functions:**
  - `docs/LITERATURE_MATRIX.md`, `docs/LICENSE_INVENTORY.md`
  - `experiments/frozen_protocol.json`, `docs/FROZEN_PROTOCOL.md`, `docs/PILOT_STUDY.md`, `docs/experiment-protocol.md`, `docs/architecture.md`, `docs/scenarios.md`
- **Existing Test Coverage:** `tests/test_pilot_and_protocol.py` + `tests/test_final_audit.py` verify frozen protocol checksums, disjoint seed partitions, and all 13 scenario checksums.
- **Missing Functionality:** None for `O1`.
- **Partial Implementations:** None.
- **Contradictions with Proposal:** Resolved.
- **Severity & Priority:** `None` (complete).

### `O2` — Configurable 4-Zone Simulation Core Passing Validation Examples
- **Status:** `Verified Complete` *(Hardened & validated 2026-11-28)*
- **Current Implementation:** Pure-Python discrete-time `Simulation` engine (`tick_s = 0.5` default) with configurable `Config` / `ZoneConfig` (default 4 zones `Z1–Z4`, verified on 1–5 zones), dedicated zone service lanes, robot FSM with earliest-expected-completion + battery-suitability assignment, atomic zonal local-buffer slot accounting (`State.local_buffers`), atomic whole-order consolidation reservation released upon transfer to packing (`PACKING:<station_id>` explicit item ownership & `PackingStation.item_ids`), readiness-order packing assignment, one-directional shared belt with continuous merge + discrete fixed-timestep exit-clearance guards, and comprehensive per-tick `assert_invariants()`.
- **Exact Source Files & Functions:**
  - `packages/warehouse_core/domain/config.py`: `ZoneConfig`, `Config`, `Config.__post_init__` (includes `bool` rejection, `carrier_length_m <= belt_length_m`, `reservation_horizon_s >= tick_s`, fixed-timestep belt CFL check `belt_speed_mps * tick_s <= carrier_length_m + safe_gap_m`, identifier safety)
  - `packages/warehouse_core/domain/models.py`: `VALID_ROBOT_STATES`, `ACTIVE_ROBOT_TASK_STATES`, `CARRYING_ROBOT_STATES`, `VALID_ORDER_STATES`, `VALID_TASK_STATES`, `VALID_CARRIER_STATES`, `is_item_arrived`, `Item`, `Order` (with `ready_for_packing_s`, `packing_station_id`), `PickTask`, `Robot`, `Carrier`, `CustomerPackage`, `PackingStation` (with `item_ids`), `State` (with `local_buffers`)
  - `packages/warehouse_core/simulation/engine.py`: `Simulation.__init__`, `_arrivals`, `add_order`, `pick_duration`, `inject`, `_interruptions`, `step`, `run`, `snapshot`
  - `packages/warehouse_core/simulation/invariants.py`: `assert_invariants`
  - `packages/warehouse_core/simulation/scenario.py`: `stream_seed`, `Scenario`, `load_scenario`
  - `packages/warehouse_core/resources/buffers.py`: `local_claims`, `claim_local_slot`, `release_local_slot`, `admit_order`, `release_consolidation`
  - `packages/warehouse_core/resources/conveyor.py`: `refresh_active_reservations`, `enter_ready_carriers`, `advance_belt`
  - `packages/warehouse_core/resources/packing.py`: `start_packing`, `advance_packing`
  - `packages/warehouse_core/resources/robots.py`: `is_battery_suitable`, `is_robot_eligible`, `expected_task_completion_s`, `choose_robot`, `start_charging`, `start_task`, `set_phase`, `advance_robots`, `ready_estimate`
  - `packages/warehouse_core/planning/reservations.py`: `Reservation`, `ReservationBook.discrete_exit_s`, `crossings`, `reserve`, `cancel`
  - `docs/physical-validation.md`: hand-derived expected vs verbatim actual event sequences for 6 deterministic cases
- **Existing Test Coverage:**
  - `tests/test_core.py` (33 tests) + `tests/test_physical_hardening.py` (51 tests): exact deterministic single-order timeline, simultaneous merge delay, consolidation release on packing transfer + explicit `PACKING:P1` ownership, readiness-order packing + deterministic tie-break, earliest-completion + battery-suitability assignment, interruption state preservation across all active phases with non-grid durations, non-grid-aligned belt exit & merge safety, corrupted-reservation execution guards, config/scenario boundary validation, invariant corruption detection, 5 randomized multi-zone disruption stress seeds, and 25 all-5-policy × 5-scenario capacity/ownership checks.
- **Missing Functionality:** None within Proposal §1.3 / §4.1 / §4.4 / §4.7 initial physical validation scope (general multi-robot route optimization intentionally excluded per §1.3).
- **Partial Implementations:** None for core physical simulation.
- **Contradictions with Proposal:** Resolved (both consolidation release timing and readiness-order packing assignment now match Proposal §1.3 and §4.4).
- **Severity & Priority:** `None` (maintain via CI & invariants).

### `O3` — Local Robot-Assignment Rule, Conveyor Reservations, FIFO (`B1`) & Order-Oriented (`B2`) Policies
- **Status:** `Verified Complete` *(Completed & verified 2026-11-28)*
- **Current Implementation:** Deterministic shared robot selection (`choose_robot` with earliest expected completion + battery suitability), atomic multi-merge & exit-clearance `ReservationBook`, common integrated `ScheduleBuilder`, canonical `PolicySpec` metadata registry (`B1–P1`), `B1` (`fifo`: arrival order then stable order/task ID), and `B2` (`order_aware`: last missing component first, then target completion time `due_s`, then arrival order `arrival_s`, then stable ID) aligned with Proposal Table 3.
- **Exact Source Files & Functions:**
  - `packages/warehouse_core/policies/catalog.py`: `PolicySpec`, `POLICY_SPECS`, `POLICIES`, `POLICY_CODES`, `POLICY_BY_ID`, `POLICY_BY_CODE`, `get_policy_spec`
  - `packages/warehouse_core/policies/reference.py`: `fifo`, `order_aware`
  - `packages/warehouse_core/resources/robots.py`: `is_battery_suitable`, `is_robot_eligible`, `expected_task_completion_s`, `choose_robot`, `start_task`, `ready_estimate`
  - `packages/warehouse_core/planning/reservations.py`: `Reservation`, `ReservationBook.headway_s`, `discrete_exit_s`, `crossings`, `find_slot`, `reserve`, `cancel`, `dump`
  - `packages/warehouse_core/planning/schedule_builder.py` & `scheduler.py`: `ScheduleBuilder.build`, `apply_schedule`, `validate_existing_reservations`, `schedule_transfers`
  - `packages/warehouse_core/coordination/zone.py` & `coordinator.py`: `ZoneAgent.dispatch`, `observe`, `coordinate`
  - `docs/policies-and-algorithms.md`: formal specifications, pseudocode, decision variables, inputs/outputs, and complexity for `B1–P1`
- **Existing Test Coverage:**
  - `tests/test_policies.py`: `test_b1_fifo_orders_by_arrival_then_stable_order_and_task_id`, `test_b2_order_aware_prioritizes_last_missing_then_due_time_then_arrival_then_id`, `test_all_five_policies_share_identical_physics_capacities_and_scenario_realizations`, `test_policy_registry_matches_proposal_table_3`, `test_api_catalog_and_set_policy_expose_consistent_policy_metadata`, `test_cli_runner_and_analyzer_expose_policy_codes_and_descriptions`.
  - `tests/test_physical_hardening.py`: earliest-completion & battery-suitability robot selection tests.
  - `tests/test_core.py`: `test_downstream_merge_conflict_and_atomic_rollback`, `test_determinism_fixed_budget_and_separate_seeds`, `test_delay_revises_reservations`, `test_exit_clearance_protects_an_entry_close_to_the_destination`.
  - `apps/web/tests/research.test.ts`: frontend `B1–P1` metadata parity assertions.
- **Missing Functionality:** None for `O3`.
- **Partial Implementations:** None for `O3`.
- **Contradictions with Proposal:** Resolved (`B2` `order_aware` now breaks ties strictly by `due_s` then `arrival_s` then stable ID per Proposal Table 3).
- **Severity & Priority:** `None` (maintain via CI).

### `O4` — Integrated GWO (`P1`), Conveyor-Only GWO (`B3`), Integrated Local Search (`B4`) & Pilot Refinement
- **Status:** `Verified Complete` *(Completed & verified 2026-11-28 — Milestone T5 Protocol-Freeze Gate Passed)*
- **Current Implementation:** Common integrated `ScheduleBuilder` (`planning/schedule_builder.py`) shared identically across all 5 policies; modular optimizer architecture (`optimization/base.py:Optimizer`, `EvaluationTracker`, `EvaluationStats`; `optimization/search.py:OPTIMIZERS`, `register_optimizer`); hardened random-key codec (`encode_sequence`, `decode_sequence`, `split_keys`, `combine_keys`) with separate preparation & conveyor vectors and deterministic tie-breaking; standard synchronous population-based elitist GWO (`optimization/gwo.py:GreyWolfOptimizer`, `Wolf`, `select_leaders`, `exploration_coefficient`, `update_wolf_position`, `resolve_population_size`); modular `IntegratedLocalSearchOptimizer` (`optimization/local_search.py`, configurable `dedup_retries`) with Latin-square `{relocation, insertion, swap} × {preparation, conveyor, joint}` neighborhoods; deadline-aware & semantics-preservingly optimized `CandidateEvaluator` (`State.clone()`, `Simulation.clone_for_evaluation()`, precomputed `ReservationBook`, single-pass `assert_invariants()`, effective-equivalence `_rollout_cache`, `2.47x–4.88x` real speedup with `10/10` bit-for-bit hash parity); controlled pilot calibration on disjoint seeds `8001..8005` (`experiments/run_pilot_calibration.py`); and pre-registered frozen protocol (`experiments/frozen_protocol.json`, `docs/PILOT_STUDY.md`, `docs/FROZEN_PROTOCOL.md`).
- **Exact Source Files & Functions:**
  - `packages/warehouse_core/optimization/{base,gwo,local_search,representation,evaluation,search}.py`
  - `packages/warehouse_core/planning/{schedule_builder,reservations}.py`, `domain/models.py:State.clone`, `simulation/{engine,invariants}.py`, `coordination/{coordinator,zone}.py`
  - `experiments/scenarios/*.json` (`13` operational regimes), `experiments/run_pilot_calibration.py`, `experiments/frozen_protocol.json`
  - `docs/policies-and-algorithms.md`, `docs/candidate-evaluation-validation.md`, `docs/PILOT_STUDY.md`, `docs/FROZEN_PROTOCOL.md`
- **Existing Test Coverage:**
  - `tests/test_candidate_evaluation.py` (`10` tests), `tests/test_gwo_optimizer.py` (`13` tests), `tests/test_policies.py` (`12` tests), `tests/test_pilot_and_protocol.py` (`3` tests: frozen protocol checksum & disjoint-seed integrity, fast-clone & equivalent-rollout-cache bit-for-bit parity, 5 new scenario drain/regime checks), `tests/test_core.py` (`38` tests, all `13` scenarios), `tests/test_integrated_scheduler.py` (`11` tests).
- **Missing Functionality:** None for `O4` / `T5` (final ≥30-seed test execution on reserved seeds `1001..1030` is tracked under `O6` / `T6`).
- **Partial Implementations:** None for `O4`.
- **Contradictions with Proposal:** Resolved.
- **Severity & Priority:** `None` (maintain via CI).

### `O5` — Rolling-Horizon Replanning, Short Commitment Interval & ≥3 Interruption Types
- **Status:** `Verified Complete` *(Completed & verified 2026-11-28)*
- **Current Implementation:** Periodic (`replan_s`) and multi-trigger event-driven rolling-horizon replanning (`new_order`, `periodic`, `preparation_delay`, `robot_failure`, `robot_restored`, `belt_stop`, `belt_restarted`, `packing_failure`, `packing_restored`, `robot_charged`, `capacity_released`, `component_arrived`, `physical_repair`, `policy_changed`); configurable short commitment interval (`commitment_s = 2.0` default) preserving valid near-term decisions while immediately reconsidering physically invalid reservations; all 3 interruption types (`ROBOT_FAILURE`, `BELT_STOP`, `PACKING_FAILURE`) plus preparation duration deviations (`preparation_cv`) preserving exact robot positions, carried items, belt carrier positions, remaining pick/carry/packing work, and explicit ownership; AND two explicitly separate interruption management modes for Integrated GWO (`replanning` vs `simple_repair`) exposed across Python, wire contracts v2.0, FastAPI, CLI (`apps/runner --interruption-mode both`), `experiments/analyze.py`, experiment manifests (`run.json`, `interruptions.json`), and the research UI.
- **Exact Source Files & Functions:**
  - `packages/warehouse_core/policies/catalog.py`: `InterruptionModeSpec`, `INTERRUPTION_MODE_SPECS`, `INTERRUPTION_MODES`, `get_interruption_mode_spec`
  - `packages/warehouse_core/simulation/engine.py`: `Simulation.__init__` (`interruption_mode`), `request_replan`, `record_invalidation`, `inject`, `_interruptions`
  - `packages/warehouse_core/planning/scheduler.py`: `validate_existing_reservations`, `simple_repair_schedule`, `apply_schedule`, `schedule_transfers`
  - `packages/warehouse_core/coordination/coordinator.py`: `INTERRUPTION_TRIGGERS`, `_priority_diff`, `_snapshot_preserved_commitments`, `coordinate`
  - `packages/warehouse_core/telemetry/recorder.py`: `record_interruption_start`, `record_interruption_restored`, `update_interruption_recovery`, `record_reservation_delay`, `active_or_recent_recovery_duration`, `metrics` (plan stability, delay accumulation, backlog, recovery time)
  - `packages/warehouse_core/telemetry/{snapshot,artifacts}.py`, `packages/contracts/research.{py,ts,schema.json}`, `apps/api/app/research/{routes,sessions}.py`, `apps/runner/main.py`, `experiments/analyze.py`, `apps/web/src/components/research/{presentation.ts,useResearchSession.ts,SessionSetup.tsx,ResearchToolbar.tsx,DecisionInspector.tsx}`
- **Existing Test Coverage:**
  - `tests/test_rolling_horizon_h3.py` (`10` tests): all 7 trigger families, configurable commitment interval (preserving valid commitments + immediately invalidating disrupted commitments), deterministic failures during picking/carrying/conveyor/packing preserving exact positions/work/ownership, bit-for-bit ordinary equivalence without interruptions, `replanning` vs `simple_repair` across `belt_stop`/`robot_failure`/`packing_outage`/`preparation_uncertainty` (verifying `evaluations == 0` and unchanged priorities in simple repair + full plan-diff/commitment/invalidation/recovery/delay/stability metrics), compound-disruption stress under `simple_repair`, and full-stack API/CLI/manifest/analyzer exposure.
  - `tests/test_core.py` & `tests/test_physical_hardening.py` & `apps/web/tests/research.test.ts`.
- **Missing Functionality:** None for `O5` software mechanism (statistical ≥30-seed H3 benchmark evaluation is tracked under `O6` / `H3`).
- **Partial Implementations:** Fixed-resume robot recovery (same robot resumes after repair without cross-robot handover) is documented explicitly per Proposal §4.5.
- **Contradictions with Proposal:** Resolved (`simple_repair` H3 baseline mode is now implemented and exposed across the full stack).
- **Severity & Priority:** `None` (maintain via CI).

### `O6` — Comparative Evaluation Across ≥30 Independent External Scenario Seeds
- **Status:** `Verified Complete` *(Completed & verified 2026-11-28 — 2,700 / 2,700 runs `COMPLETED_VERIFIED`)*
- **Current Implementation:** Executed full frozen-protocol campaign (`experiments/run_frozen_campaign.py` → `experiments/results/final_v1/`) across 13 operational regimes × 30 disjoint external seeds (`1001..1030`): Group A (`1,950` primary runs, `B1–P1`), Group B (`120` H3 `simple_repair` runs), Group C (`540` algorithm-seed stability runs `a ∈ {19, 31}`), and Group D (`90` single-core `60 ms` wall-clock sensitivity runs). Upgraded `experiments/analyze.py` with paired Wilcoxon signed-rank tests, Holm–Bonferroni correction, paired Cohen's $d_z$, rank-biserial $r$, 95% paired bootstrap CIs, censoring/starvation audits, and deterministic-vs-search separation; generated all 10 vector SVG figures (`experiments/generate_figures.py` → `docs/results/figures/`) and published honest findings in `docs/FINAL_RESULTS_REPORT.md`.
- **Exact Source Files & Functions:**
  - `experiments/run_frozen_campaign.py`, `experiments/frozen_protocol.json`, `apps/runner/main.py`
  - `experiments/analyze.py`: `analyze_campaign`, `paired_comparison`, `wilcoxon_signed_rank`, `holm_bonferroni`, `summarize_group_rows`, `analyze`
  - `experiments/generate_figures.py`: `generate_all_figures`
  - `docs/results/final_completion_manifest.json`, `docs/results/final_analysis.json`, `docs/results/figures/01..10.svg`, `docs/FINAL_RESULTS_REPORT.md`
- **Existing Test Coverage:**
  - `tests/test_statistical_analysis.py` (`4` unit & integration tests validating Wilcoxon exact/normal approx, Holm–Bonferroni monotonicity, censoring guards, deterministic-vs-search separation, campaign analysis, and XML validation of all 10 SVGs)
  - `tests/test_experiment_infrastructure.py` (`6` tests) + `tests/test_pilot_and_protocol.py` (`3` tests)
  - All `2,700 / 2,700` final runs verified via `verify_run_artifacts()` (`0` failed, `0` open orders, `0` verification errors).
- **Missing Functionality:** None for `O6`.
- **Partial Implementations:** None (`H1` partially supported, `H2` partially supported, `H3` unsupported at individual-scenario Holm level — reported transparently without cherry-picking).
- **Contradictions with Proposal:** Resolved.
- **Severity & Priority:** `None` (complete).

### `O7` — Order-Tracking & Decision-Review Interface, Source Code, Scenarios, Experiment Logs & Technical Documents
- **Status:** `Verified Complete` *(Completed & verified 2026-11-28 — Live Research Lab UI & Comparison Dashboard)*
- **Current Implementation:** Professional `/#research` React/Three.js optimization laboratory consuming exclusively authoritative Python `warehouse_core` snapshots: 3D multi-zone warehouse with merge-point reservation rings, robot/buffer/carrier/consolidation/packing visualization, full simulation controls (start/pause/resume/reset/single-step, speed, all 13 scenarios, `B1–P1` + live `SET_POLICY`, H3 modes, `physical`/`historical` predictor, external & algorithm seeds, configurable research parameters, configurable-duration failure injection), upgraded `OrderInspector` (complete items, missing components, assigned robots, authoritative wait breakdown, reserved intervals, estimated vs. actual completion), upgraded `DecisionInspector` (trigger, plan version, previous-vs-selected plan diff with rank shifts, `J(X,t)`, candidate scores, active physical constraints, preserved/invalidated commitments, GWO convergence sparkline/table, compute cost, explicit fallback reason), and `ExperimentComparisonDashboard` loading verified `docs/results/final_analysis.json` via `GET /api/research/results` or local JSON/CSV import plus all 10 verified SVG figures. Fixed `SessionRegistry` asyncio lock, bounded `PLAY` horizon stepping, and 8-session cap replacement.
- **Exact Source Files & Functions:**
  - `apps/web/src/ResearchApp.tsx`, `apps/web/src/components/research/{OrderInspector,SelectionInspector,DecisionInspector,OperationsPanel,EventDock,ResearchToolbar,SessionSetup,ExperimentComparisonDashboard,useResearchSession,presentation}.tsx`, `scene/FlowResources.tsx`
  - `apps/web/src/services/research.ts`, `apps/web/src/state/research.ts`, `apps/web/src/research.css`
  - `apps/api/app/research/{routes,sessions}.py`, `packages/contracts/research.{py,ts,schema.json}`
  - `docs/{FINAL_RESULTS_REPORT,PILOT_STUDY,FROZEN_PROTOCOL,experiment-protocol,policies-and-algorithms,candidate-evaluation-validation,physical-validation,prediction-and-uncertainty}.md`
- **Existing Test Coverage:**
  - `tests/test_research_api.py` (`4` integration tests including configurable parameters, `active_constraints`, `waiting_durations_s`, `SET_POLICY`, `/api/research/results`, and figure path-traversal guard)
  - `apps/web/tests/research.test.ts` (`5` research tests covering frame acceptance, ownership mapping, `B1–P1` / H3 specs, all 13 scenarios/predictors/triggers, and verified CSV import)
  - Live Chrome browser verification across `#research` and `#warehouse` (recorded in `docs/PROJECT_PROGRESS.md`).
- **Missing Functionality:** None for software/interface/experimental deliverables (Capstone oral presentation slide deck remains external to codebase scope).
- **Partial Implementations:** None.
- **Contradictions with Proposal:** Resolved (`DecisionInspector` displays objective value, active constraints, plan changes/diffs, `algorithm_seed`, and `plan_version` per Proposal §5.2 & Appendix B).
- **Severity & Priority:** `None` (complete).

---

## 3. Research Hypotheses Traceability Matrix (`H1–H3`, Proposal §1.2 & §4.6)

| ID | Hypothesis | Status | Exact Files & Functions | Existing Test Coverage | Missing Functionality | Partial Implementations | Contradictions with Proposal | Severity / Priority |
|---|---|---|---|---|---|---|---|---|
| **H1** | Integrated planning (`P1`) reduces average order completion time vs conveyor-only planning (`B3`), especially as multi-zone share & resource conflicts rise. | `Verified Complete (Partially Supported)` | `coordination/coordinator.py:coordinate`, `optimization/{gwo,evaluation,representation}.py`, `experiments/{run_frozen_campaign,analyze,generate_figures}.py`, `docs/FINAL_RESULTS_REPORT.md` | `2,700`-run frozen campaign (`390` paired H1 seeds) + `tests/test_policies.py`, `tests/test_statistical_analysis.py`. | None — evaluated honestly across all 13 regimes (`9/13` Holm-significant improvements, `0` degraded, `4` structural ties; `near_capacity` `-7.16%`, `hot_zone` `-4.04%`; pooled `-1.84 s`, `p = 3.96e-40`). | None. | Resolved. | `None` (complete) |
| **H2** | Under equal computational budget, integrated GWO (`P1`) produces better/more feasible plans than integrated local search (`B4`) or order-oriented rule (`B2`), at least under some intensity/capacity conditions. | `Verified Complete (Partially Supported)` | `optimization/{gwo,local_search,evaluation}.py`, `policies/reference.py:order_aware`, `experiments/{run_frozen_campaign,analyze,generate_figures}.py`, `docs/FINAL_RESULTS_REPORT.md` | `2,700`-run frozen campaign (`390` paired seeds each + Group C stability + Group D `60 ms` wall-clock cap) + `tests/test_policies.py`, `tests/test_statistical_analysis.py`. | None — evaluated honestly (`2/13` Holm-significant vs `B4`: `near_capacity -1.18%`, `belt_stop -0.28%`, both `100%` feasible; `9/13` Holm-significant vs `B2`; `0` degraded; `P1` holds edge under `60 ms` cap despite fewer rollouts). | None. | Resolved. | `None` (complete) |
| **H3** | Physical-state-preserving replanning after interruptions reduces delay accumulation vs a simple repair approach that merely shifts invalid reservations to earliest available time. | `Verified Complete (Unsupported per-scenario Holm)` | `simulation/engine.py`, `planning/scheduler.py:simple_repair_schedule`, `coordination/coordinator.py`, `experiments/{run_frozen_campaign,analyze,generate_figures}.py`, `docs/FINAL_RESULTS_REPORT.md` | `120` paired H3 runs across 4 disruption regimes + `tests/test_rolling_horizon_h3.py`, `tests/test_statistical_analysis.py`. | None — evaluated honestly (`0/4` scenarios Holm-significant; `preparation_uncertainty` nominal `-0.27 s`, `p_raw = 0.032`, `p_holm = 0.128`; pooled `-0.11 s`, `p_raw = 0.0045` at `+19.0%` decision latency). | None. | Resolved. | `None` (complete) |

---

## 4. Work Packages & Milestones Traceability Matrix (`T1–T8`, Proposal §6.1–§6.2)

| WP | Term | Proposal Deliverable & Gate | Status | Exact Files & Functions | Existing Coverage & Evidence | Missing / Partial / Contradictions | Severity / Priority |
|---|---|---|---|---|---|---|---|
| **Term 7 Prep** | Term 7 | Proposal, intro & literature review (research questions, assumptions, source matrix) | `Partially Implemented` | `Project+Proposal.pdf`, `docs/architecture.md`, `docs/experiment-protocol.md` | Proposal approved/present in root. | Dedicated literature review & source-assumption matrix document not yet in `docs/`. | `Medium` · `P3` |
| **T1** | Term 7 | Setup: simulation core & 3D visualization (event schema, tool pilot, small validation scenarios) | `Verified Complete` | `packages/warehouse_core/`, `packages/contracts/research.{py,ts,schema.json}`, `apps/web/src/ResearchApp.tsx`, `components/research/ResearchScene.tsx`, `experiments/scenarios/*.json` | `pytest tests` (36 pass), `npm run build` pass, `export_contracts.py --check` pass, `start.sh large` verified. | Minor: `packages/contracts/research.ts` `ResearchConfig` missing 6 config fields; `PLAN_SELECTED` missing from `EVENT_NAMES`. (Tracked under contracts/T7.) | `Low` · `P2` |
| **T2** | Term 7 | Tool pilot *(go/no-go gate)*: tool compatibility verification, standard event-record format | `Partially Implemented` | `packages/contracts/research.py`, `scripts/export_contracts.py`, `packages/warehouse_core/telemetry/recorder.py`, `artifacts.py`, `apps/api/app/research/` | `export_contracts.py --check` PASS; `tests/test_research_api.py` verifies REST + WS + ZIP export + headless parity; `pip check` & `compileall` PASS. | Appendix B minimal event/decision fields incomplete: `decisions.jsonl` lacks `algorithm_seed` & `plan_version`; `events.jsonl` lacks uniform `resource`/`state_change` fields; `research.py` uses loose `dict[str, Any]` for inner snapshot models, hiding `research.ts` drift. | `Medium` · `P0/P2` |
| **T3** | Term 7 | Physical core & reservation *(go/no-go gate)*: 4 zones, buffer & conveyor suitability check | `Verified Complete` | `packages/warehouse_core/{domain,resources,planning,simulation,coordination/zone.py}`, `docs/physical-validation.md` | `84` physical/core tests (`33` in `test_core.py` + `51` in `test_physical_hardening.py`) pass across deterministic timelines, non-grid-aligned belts, randomized multi-zone stress tests, and all 5 policies × 5 scenarios with 0 violations. | Resolved (readiness-order packing, consolidation release on packing transfer with explicit `PACKING:<station>` ownership, earliest-completion battery-suitable robot rule, atomic local buffers, and fixed-timestep exit clearance all implemented & verified). | `None` (gate passed) |
| **T4** | Term 7 | Reference policies & GWO prototype: FIFO, order-oriented rule, first integrated schedule, interim report | `Partially Implemented` | `policies/{catalog,reference}.py`, `optimization/{representation,search,evaluation}.py`, `coordination/coordinator.py`, `docs/policies-and-algorithms.md` | All 5 policies (`B1–P1`) aligned with Proposal Table 3, documented with pseudocode/complexity, and verified in `tests/test_policies.py`, `tests/test_core.py`, `tests/test_integrated_scheduler.py`, and `apps/web/tests/research.test.ts`. | Code & algorithm docs complete; formal Term 7 academic interim report document not yet authored. | `Low` · `P3` |
| **T5** | Term 8 | Search & dynamic updating *(protocol-freeze gate)*: local search, GWO, commitment interval, interruption trials | `Verified Complete` *(Gate passed 2026-11-28)* | `optimization/{base,gwo,local_search,evaluation,search}.py`, `planning/{scheduler,schedule_builder,reservations}.py`, `coordination/coordinator.py`, `experiments/scenarios/*.json` (`13`), `experiments/{run_pilot_calibration.py,frozen_protocol.json}`, `docs/{PILOT_STUDY.md,FROZEN_PROTOCOL.md}` | Pilot sweeps executed on disjoint calibration seeds `8001..8005` (`927.5 s`), `10/10` bit-for-bit hash-verified `2.47x–4.88x` runtime optimization, `tests/test_pilot_and_protocol.py` + `test_gwo_optimizer.py` + `test_rolling_horizon_h3.py` passing (`164` research tests). | Protocol frozen pre-evaluation (`final_test_seeds_accessed: false`, reserved seeds `1001..1030` untouched). | `None` (gate passed) |
| **T6** | Term 8 | Final experiments & analysis: fixed protocol, ≥30 seeds, raw event records, analysis | `Verified Complete` *(Completed 2026-11-28)* | `experiments/{run_frozen_campaign,analyze,generate_figures}.py`, `docs/results/{final_completion_manifest,final_analysis}.json`, `docs/results/figures/01..10.svg`, `docs/FINAL_RESULTS_REPORT.md` | `2,700 / 2,700` runs `COMPLETED_VERIFIED` (`0` failed, `0` open orders, `0` checksum errors), 10 validated SVGs, `tests/test_statistical_analysis.py`. | None. | `None` (complete) |
| **T7** | Term 8 | Interface & decision screen: order-tracking & decision-review interface | `Verified Complete` *(Completed 2026-11-28)* | `apps/web/src/ResearchApp.tsx`, `components/research/{OrderInspector,SelectionInspector,DecisionInspector,OperationsPanel,EventDock,ResearchToolbar,SessionSetup,ExperimentComparisonDashboard}.tsx`, `apps/api/app/research/{routes,sessions}.py` | Full Research Lab UI, active constraints, plan diff, convergence chart, verified 30-seed comparison dashboard, `SessionRegistry` lock & bounded `PLAY`, `tests/test_research_api.py`, `apps/web/tests/research.test.ts`, live Chrome verification. | None. | `None` (complete) |
| **T8** | Term 8 | Buffer, correction, final report, reproduction package & presentation | `Not Implemented` | `README.md`, `docs/`, `scripts/validate.sh`, `.github/workflows/ci.yml` | Core engineering docs & `validate.sh` exist; stale test counts across docs need updating. | Final Capstone report, verified reproduction archive with frozen-protocol results, package license inventory (§5.4), and presentation deck pending. | `High` · `P3` |

---

## 5. Mandatory Physical & Scientific Constraints Traceability Matrix (`PC-1` – `PC-11`)

Every constraint below is non-negotiable under `Project+Proposal.pdf` (§1.3, §3.3, §4.1–§4.5, §4.7, §4.9) and `AGENTS.md`.

| ID | Mandatory Constraint (Proposal Ref) | Status | Exact Files & Functions | Existing Test Coverage | Missing / Partial / Contradictions | Severity / Priority |
|---|---|---|---|---|---|---|
| **PC-1** | **Safe carrier separation across all merges & exit clearance** (`carrier_length_m + safe_gap_m`; instantaneous gap at entry is insufficient) (§1.3, §3.3, §4.4) | `Verified Complete` | `planning/reservations.py:ReservationBook.headway_s`, `crossings`, `reserve`; `resources/conveyor.py:enter_ready_carriers`, `advance_belt`; `simulation/invariants.py:assert_invariants` (L16–18) | `test_downstream_merge_conflict_and_atomic_rollback`, `test_invariant_checker_detects_spacing_and_duplicate_carrier`, `test_exit_clearance_protects_an_entry_close_to_the_destination`, `test_all_scenarios_finish_with_invariants_each_tick` | Verified: planning checks every downstream merge + destination exit, execution re-checks physical entry spacing independently, and `assert_invariants()` checks all `ON_BELT` pairs every tick. | `None` (maintain) |
| **PC-2** | **Zonal local buffer capacity never exceeded** (no loaded-robot deadlock) (§1.3, §3.3, §4.4) | `Verified Complete` | `resources/buffers.py:local_claims`; `coordination/zone.py:ZoneAgent.dispatch` (L16); `simulation/invariants.py:assert_invariants` (L7–8) | `test_full_buffer_and_admission_reserves_whole_order`, `test_all_scenarios_finish_with_invariants_each_tick` | Verified: claims count `PREPARING + READY <= zone.buffer_slots` before robot dispatch; asserted every tick. | `None` (maintain) |
| **PC-3** | **Atomic whole-order consolidation reservation & capacity limit** (no overflow, no partial-order deadlock; space released on transfer to packing) (§1.3, §3.3, §4.4) | `Verified Complete` | `resources/buffers.py:admit_order`, `release_consolidation`; `coordination/coordinator.py:coordinate` (L40–42); `resources/packing.py:start_packing` (L27–45), `advance_packing`; `simulation/invariants.py:assert_invariants` (L14–21, L114–120); `simulation/scenario.py:load_scenario` | `test_full_buffer_and_admission_reserves_whole_order`, `test_consolidation_releases_on_packing_transfer_with_explicit_packing_ownership`, `test_invariants_detect_packing_ownership_and_buffer_corruption`, `test_all_five_policies_consistent_capacity_and_packing_ownership` | Verified: atomic whole-order admission, immediate consolidation release upon transfer to `PACKING:<station_id>`, explicit `PackingStation.item_ids` ownership, enforced every tick. | `None` (maintain) |
| **PC-4** | **No item loss or duplication (strict 1-to-1 conservation across orders, items, tasks, carriers, packages)** (§3.3, §4.7) | `Verified Complete` | `simulation/engine.py:add_order`; `resources/robots.py:advance_robots`; `resources/conveyor.py:enter_ready_carriers`, `advance_belt`; `resources/packing.py:start_packing`, `advance_packing`; `simulation/invariants.py:assert_invariants` | `test_single_order_conservation_and_real_packing_sequence`, `test_robot_failure_preserves_payload_and_resumes_same_task`, `test_invariant_checker_detects_corruption`, `test_invariant_checker_detects_spacing_and_duplicate_carrier`, `test_charging_precludes_task_assignment_and_keeps_items`, `test_randomized_configs_and_disruptions_zero_physical_violations` | Verified across every tick and every candidate rollout. | `None` (maintain) |
| **PC-5** | **No premature packing (100% of an order's items must reach `CONSOLIDATION` before packing starts; readiness-order station assignment)** (§3.3, §4.4) | `Verified Complete` | `resources/conveyor.py:advance_belt` (stamps `ready_for_packing_s`), `resources/packing.py:start_packing` (sorts `(ready_for_packing_s, arrival_s, id)`), `advance_packing`; `simulation/invariants.py:assert_invariants` | `test_single_order_conservation_and_real_packing_sequence`, `test_missing_component_prevents_packing_and_reports_open_order`, `test_packing_station_assignment_follows_readiness_order_and_deterministic_tie_break`, `test_invariants_detect_packing_ownership_and_buffer_corruption` | Verified: complete-order arrival required before transfer, readiness-order assignment with deterministic `(ready_for_packing_s, arrival_s, id)` tie-break to first suitable station, explicit `PACKING:<station>` item ownership enforced. | `None` (maintain) |
| **PC-6** | **Exclusive resource ownership & physical-state preservation on interruptions** (no teleportation, no duplicate task execution) (§4.5, §4.7) | `Verified Complete` | `simulation/engine.py:inject`, `_interruptions`; `resources/robots.py:advance_robots`; `resources/conveyor.py:refresh_active_reservations`, `advance_belt`; `resources/packing.py:advance_packing`; `simulation/invariants.py:assert_invariants` (L9–13, L40–41) | `test_robot_failure_preserves_payload_and_resumes_same_task`, `test_belt_stop_freezes_motion_cancels_future_and_restarts_safely`, `test_packing_outage_preserves_work`, `test_charging_precludes_task_assignment_and_keeps_items` | Verified: robot/belt/packing interruptions freeze physical positions and remaining work without losing items or duplicating tasks. | `None` (maintain) |
| **PC-7** | **Hard constraints never relaxed into soft penalties during optimization** (§4.3, §4.5) | `Verified Complete` | `optimization/evaluation.py:CandidateEvaluator.__init__` (`validate=True`), `evaluate` (L48–52); `optimization/search.py:search` (L43–44, L85–86) | `test_search_keeps_best_feasible_candidate_and_uses_warm_start`, `test_candidate_evaluation_isolated_and_cannot_see_future_or_realized_pick_time` | Verified: infeasible candidates return `feasible=False, score=inf`, are rejected, and fallback uses the safety-checked baseline. **Note:** No explicit test forces an infeasible candidate rollout to assert fallback path `result.fallback == True`. | `Low` · `P1` |
| **PC-8** | **Zero future leakage & live-state isolation in candidate evaluation** (same frozen open-order cohort; no future arrivals/incidents or hidden realized pick times) (§4.2, §4.3) | `Verified Complete` | `optimization/evaluation.py:CandidateEvaluator.__init__` (`orders=()`, `incidents=()`, `stream_seeds={}`, `zone_pick_scales={}`), `evaluate`; `simulation/engine.py:pick_duration`; `prediction/duration.py:PhysicalPredictor`, `HistoricalPredictor`; `resources/robots.py:advance_robots` (`if not engine.evaluation_mode`); `telemetry/snapshot.py:snapshot` (hides `remaining_s`) | `test_candidate_evaluation_isolated_and_cannot_see_future_or_realized_pick_time`, `test_unfinished_candidate_orders_are_penalized_instead_of_excluded`, `tests/test_candidate_evaluation.py`, `tests/test_prediction_uncertainty.py` | Verified: live `state`, `book`, `events`, `predictor.samples`, `predictor.errors`, and `search_rng` are untouched; hidden realized `remaining_s` and `zone_pick_scales` are stripped; `HistoricalPredictor` logs pre-update errors and updates only on completed real observations. | `None` (maintain) |
| **PC-9** | **Identical physical rules, robot assignment, packing policy, and equal search budget across all compared policies (`B1–P1`)** (§1.3, §4.6) | `Verified Complete` *(Verified 2026-11-28)* | `policies/catalog.py`, `coordination/coordinator.py:coordinate`, `optimization/search.py:search`, `planning/schedule_builder.py`, `resources/*` | `tests/test_policies.py:test_all_five_policies_share_identical_physics_capacities_and_scenario_realizations`, `test_policy_isolation_*`; `tests/test_core.py:test_determinism_fixed_budget_and_separate_seeds` | Verified: all 5 policies share identical config capacities, robot assignment, packing rule, `ScheduleBuilder`, observable state, CRN realizations, equal evaluation budget, and symmetric reference seeding projected onto each policy's legal priority space (`B3` preparation pinned to FIFO). | `None` (maintain) |
| **PC-10** | **Single authoritative Python simulation state; 3D/browser layer never computes alternate completions or diverges from core events** (§4.1, §4.7, §4.8, §4.9) | `Verified Complete` | `packages/warehouse_core/simulation/engine.py`, `apps/api/app/research/sessions.py`, `apps/web/src/services/research.ts`, `apps/web/src/state/research.ts`, `apps/web/src/simulation/runner.ts`, `apps/web/src/components/research/scene/Actors.tsx` | `tests/test_research_api.py`, `apps/web/tests/research.test.ts`, `apps/web/tests/warehouse-operations.test.ts` | Verified: browser never mutates/advances research state, disables commands offline, `SessionRegistry` is asyncio-locked, and `Session._step_bounded` stops strictly at `horizon_s` without overshooting. | `None` (maintain) |
| **PC-11** | **Deterministic reproducibility & separated RNG streams + full config/version/hardware provenance** (§4.6, §5.2, Appendix A–B) | `Verified Complete` *(Completed & verified 2026-11-28)* | `simulation/scenario.py:Scenario.from_manifest`, `stream_seed`, `load_scenario` (`arrivals_period_s`, `drain_limit_s`, `robot_availability`, `zone_pick_scales`); `simulation/engine.py:pick_duration`, `search_rng`, `_capture_interval_activity`; `telemetry/metrics_catalog.py:METRIC_DEFINITIONS`; `telemetry/recorder.py`; `telemetry/artifacts.py:version_info`, `atomic_write_*`, `compute_run_key`, `make_run_id`, `save_run`, `verify_run_artifacts`, `replay_from_manifest`; `apps/runner/main.py` (`--resume`, `--batch-dir`, `replay`, `metrics`) | `tests/test_core.py:test_determinism_fixed_budget_and_separate_seeds`; `tests/test_prediction_uncertainty.py` (`7` tests); `tests/test_experiment_infrastructure.py` (`6` tests: exact hand-calculated verification of all 18 KPI families, arrivals/drain/technical-limit lifecycle, hardware/OS/Python/dependency provenance, SHA-256 checksums, exact manifest replay & tamper detection, resumable batches, duplicate detection, failure tracking, and corrupt-run quarantine); `tests/test_research_api.py` | Verified: separated CRN streams, algorithm seed, full hardware/OS/Python/dependencies/git/source-hash provenance, atomic manifests, SHA-256 checksums, resumable batches, and exact replay from saved `run.json` manifests. Minor UI note: `search_budget` live exposure in `ResearchSnapshot` tracked under `T7`. | `None` (maintain) |

---

## 6. Verification Audit: Stale Documentation vs Actual Executed State (2026-11-28)

### 6.1 Do the Reported `153` Python Tests, `71` Frontend Tests, and Prior Validation Experiments Match the Current Source Tree?

**No — the historical counts in `docs/validation.md` (16–17 Oct 2026) and `validation/warehouse-ui.md` (17 Oct 2026) are stale, and the raw validation experiment directories do not exist in the repository.**

| Metric / Artifact | Claimed in Existing Docs | Actual Verified on Commit `2e2de3b` (2026-11-28) | Explanation of Divergence |
|---|---|---|---|
| **Total Python tests** | `153` (`117` legacy + `36` research) in `docs/validation.md` | **`187 passed`** (`151` legacy/API + `36` research) in `188.88s` | Commit `b5cb5cc` added `apps/api/tests/test_motion.py` (`30` tests), `test_fleet_tasks.py` (`1` test), and expanded `test_conveyor.py` (`23` tests total); `tests/` remained at `36` (`test_core.py`: `33`, `test_research_api.py`: `3`). |
| **Frontend Vitest tests** | `71` in `docs/validation.md`; `80` (`11` files) in `validation/warehouse-ui.md` | **`96 passed`** (`12` test files) in `24.59s` | Later additions introduced `apps/web/tests/presentation.test.ts` (`16` tests) and `warehouse-operations.test.ts` (`8` tests). Note: only **1 test** in `apps/web/tests/research.test.ts` directly tests `#research` state! |
| **Frontend build (`tsc && vite build`)** | Pass w/ >500 kB chunk warning | **PASS** (789 modules, `2.11s`, same >500 kB chunk warning) | Matches current build behavior. |
| **Contract JSON schema (`export_contracts.py --check`)** | Pass | **PASS** (`Contract schema is current`) | Outer Pydantic boundary matches `research.schema.json`, **but** inner snapshot fields are untyped `dict[str, Any]` so `research.ts` drift (`ResearchConfig`) goes undetected. |
| **Navigation presets (`validate_navigation.py --preset all`)** | Pass (55 / 111 / 331 / 601 nodes) | **PASS** (`small`: 55, `medium`: 111, `large`: 331, `mega`: 601; all strongly connected) | Matches current geometry and nav graphs exactly. |
| **Python dependency & bytecode hygiene** | Not recorded | `pip check`: **PASS** (`No broken requirements found`); `compileall`: **PASS** | Clean runtime environment. |
| **Prior validation experiments (`validation/coordination/experiment-checks.json`)** | References 3 Oct 2026 batches (`80 + 10 + 80 = 170` runs, 2 seeds, `budget=6`, 0 open orders) under `experiments/results/` | **`experiments/results/` does not exist** (gitignored); raw CSV/JSONL files are absent and `experiment-checks.json` stores no metric values or `core_source_sha256` | Cannot independently verify Oct 2026 numerical outcomes from repo files alone. Re-verified live runner pipeline today via fresh 10-run smoke batch below. |

### 6.2 Actual Executed Headless Smoke Simulation (2026-11-28)

Command executed:
```bash
apps/api/.venv/bin/python -m apps.runner batch --scenario balanced --policy all --seed 42 --seeds 2 --budget 6 --output /tmp/waretwin_audit_smoke
apps/api/.venv/bin/python experiments/analyze.py /tmp/waretwin_audit_smoke/20261128T075905.144867Z/summary.csv
```

Observed results (**validation smoke run only — NOT a statistical benchmark**):
- **All 10/10 runs completed with `0` open orders and `0` not-yet-arrived orders** (12/12 orders per run, zero invariant violations).
- Seed `42` `mean_completion_s`: `fifo = 55.417 s`, `gwo_conveyor = 55.417 s`, `order_aware = 55.292 s`, `local_search = 55.292 s`, `gwo_integrated = 55.292 s`.
- Seed `43` `mean_completion_s`: `fifo = 74.292 s`, `gwo_conveyor = 74.292 s`, `order_aware = 74.292 s`, `local_search = 73.708 s`, `gwo_integrated = 73.708 s`.
- `balanced-42-gwo_integrated` telemetry: `time_s = 114.0`, `p95_completion_s = 73.5`, `decisions = 38`, `evaluations = 198`, `mean_decision_ms = 20.57 ms`, `p95_decision_ms = 35.39 ms`, `max_consolidation_reserved = 15`.
- **Empirical insight from smoke run:** On seed 42, `gwo_integrated` and `local_search` matched `order_aware` identically while `gwo_conveyor` matched `fifo` identically—directly demonstrating the warm-start asymmetry (`coordinator.py:13`) and minimal GWO iteration count (1 wolf update at `budget = 6`).

---

## 7. Deep Technical Investigation: Defects, Dead Code, Duplication, State Ownership, Metrics, Race Conditions & Stale Docs

### 7.1 Failing Tests & Setup Blockers
- **0 failing tests** (`187/187` Python, `96/96` frontend).
- **0 critical setup/execution blockers** requiring code edits in this phase (dependencies installed cleanly via `apps/api/requirements-dev.lock` and `apps/web/package-lock.json`).
- **Non-blocking environment warnings:**
  - `npm ci` under npm 11.20.0 skips install scripts for `esbuild@0.21.5`, `fsevents@2.3.3`, `fsevents@2.3.2` (platform binaries still work).
  - Vitest 4.1.11 logs `esbuild`/`oxc` deprecation warnings from `@vitejs/plugin-react`.
  - Vite production build emits >500 kB chunk warnings (`index`, `WarehouseApp`, `useFocusTrap`).
  - Minor package version drift between `apps/api/requirements.lock` (used by CI/Docker) and `apps/api/requirements-dev.lock` (used locally), e.g., `pydantic 2.13.4` vs `2.13.5`, `starlette 1.6.0` vs `1.7.0`, `openai 3.3.1` vs `3.24.0`.

### 7.2 Dead Code & Unused Capabilities
| Location | Finding | Severity |
|---|---|---|
| `apps/web/src/state/mock.ts` | Empty obsolete file (`export {};`), zero imports anywhere in codebase. | `Low` |
| `packages/warehouse_core/resources/robots.py:31`, `apps/web/src/ResearchApp.tsx:19,25`, `SelectionInspector.tsx:24`, `presentation.ts:6` | Robot state `"WAITING"` is checked and rendered in UI counters (`bekliyor`), but **never assigned anywhere** in `packages/warehouse_core/` (permanently `0`). | `Low` |
| `packages/contracts/research.py:42-44`, `research.ts:218`, `apps/api/app/research/sessions.py:82-84` | `SET_POLICY` command is implemented on backend/contracts but never called in UI and untested in `tests/test_research_api.py`. | `Low` |
| `apps/web/src/components/research/presentation.ts:9` | `EVENT_NAMES` omits `"PLAN_SELECTED"` (emitted by `coordinator.py:37`), so UI prints raw enum text. | `Low` |
| `apps/web/src/simulation/engine.ts` | Legacy TypeScript simulator unused by all production routes; retained only for legacy Vitest regression suites (`engine.test.ts`, `navigation.test.ts`, `liftjam.test.ts`, `perception.test.ts`, `tests/stats.ts`). | `Low` (intentional legacy preservation) |

### 7.3 Duplicated Simulation Logic & Contract Drift
- **Research simulation core (`packages/warehouse_core/`):** **Zero duplication** in TypeScript—100% Python-authored.
- **Legacy engine (`packages/warehouse_core/legacy/engine.py` vs `apps/web/src/simulation/engine.ts`):** Dual Python/TS implementations of the legacy 100 ms warehouse simulator exist (`astar`, `rules`, `engine`), though production UI routes (`WarehouseApp`) consume Python WebSocket snapshots exclusively; `Modals.tsx` uses `simulation/rules.ts` only for client pre-validation, and navigation/walk views use geometry helpers from `simulation/astar.ts`.
- **Contract drift (`packages/contracts/research.py` vs `research.ts`):**
  - `packages/contracts/research.py:73-87` types inner snapshot objects (`config`, `orders`, `decisions`, `metrics`, etc.) as untyped `dict[str, Any]`, so `scripts/export_contracts.py --check` cannot detect inner schema drift.
  - `packages/contracts/research.ts:10-24` (`ResearchConfig`) is already **missing 6 fields** emitted by `Config.to_dict()`: `preparation_cv`, `packing_per_item_s`, `replan_s`, `reservation_horizon_s`, `battery_tasks`, and `charge_s`.

### 7.4 State Ownership Audit
- **Verified clean boundaries:** Zero imports of `warehouse_core.legacy`, FastAPI, Pydantic, or UI in research core; complete runtime isolation between `#research` (`useResearch` / `SessionRegistry`) and `#warehouse` / `#shop` (`useStore` / `TwinServer` / SQLite `Commerce`).
- **Remaining state-ownership inconsistencies:**
  - `SessionSetup.tsx:10` tracks `budget` locally (hardcoded `12`) because `ResearchSnapshot` does not include `search_budget` or `time_limit_ms`.
  - `sessions.py:82-84` (`SET_POLICY`) mutates `self.engine.policy` without updating `self.request.policy` or recording mid-run policy changes in `run.json` (which only saves the final `engine.policy`).
  - `apps/api/app/main.py:369` instantiates global `server = TwinServer(...)` at module import time (requiring `apps/api/tests/conftest.py:7` to override `TWIN_DB=":memory:"` before import).

### 7.5 Incorrect, Incomplete, or Misleading Metrics
1. **Conditional `mean_completion_s` without censoring flag (`telemetry/recorder.py:32`, `ResearchApp.tsx:25`):** Outputs and displays `mean_completion_s` over completed orders even when `open_orders > 0` (Proposal §4.7 forbids presenting misleading averages over partial completed sets).
2. **Diluted `mean_decision_ms` (`telemetry/recorder.py:44`):** Mixes `0`-evaluation trivial decisions (`~0.006 ms`) with full search decisions (`~20–35 ms`), understating search compute time per search decision.
3. **Missing §4.7 metrics:** `throughput_per_sim_hour`, explicit `exit_wait_s` (`entered_s - ready_s`), `consolidation_wait_s` (`packing_started_s - first_component_arrived_s`), `packing_queue_wait_s` (`packing_started_s - all_components_arrived_s`), distinct `plan_changes` count, and longest-waiting/starvation deferral metrics.
4. **Missing Appendix B fields:** `decisions.jsonl` omits `algorithm_seed`, `plan_version`, `changed_from_previous`, and active constraints; `events.jsonl` omits uniform `resource`/`state_change` fields on several event types; `run.json` omits hardware metadata (`platform`, CPU, RAM).

### 7.6 Race Conditions & Concurrency Defects
1. **Unprotected `SessionRegistry.create()` (`apps/api/app/research/sessions.py:129-140`):** No registry-level lock across `await self.delete(sid)` and insertion, allowing concurrent `POST /sessions` calls to exceed the 8-session cap or race `self.version` init.
2. **UI 8-session replacement deadlock & session leaks (`apps/web/src/components/research/useResearchSession.ts:21-22`):** Creates a new session *before* closing the current one (fails at 8/8 sessions), and never closes sessions on unmount/tab close (leaks until 3,600 s idle expiry).
3. **`PLAY` horizon overshoot vs `apps/runner` (`apps/api/app/research/sessions.py:108-115`):** Batches `count = min(4, ...)` ticks inside one `engine.step(count)` call and checks `engine.finished or engine.now >= scenario.horizon_s` only afterward, overshooting `horizon_s` by up to `3 * tick_s` (`1.5 s`).
4. **Coarse `session.lock` contention (`apps/api/app/research/sessions.py:104-115`, `routes.py:79`):** Holds `session.lock` during multi-tick `asyncio.to_thread(engine.step, count)`; heavy GWO searches block `PAUSE`, `GET`, `/export`, and WebSocket frame/disconnect handling.

### 7.7 Stale Documentation Inventory
- `docs/validation.md` (Oct 16–17, 2026): reports `153` Python / `71` frontend tests (live: `187` / `96`).
- `validation/warehouse-ui.md` (Oct 17, 2026): reports `80` frontend tests across `11` files (live: `96` across `12` files).
- `validation/README.md` (Oct 5–10, 2026) & `NEXT_STEPS.md` (Oct 10, 2026): pre-research-core legacy validation snapshots (`97` backend / `55` frontend tests).
- `docs/migration-map.md:3`: states `AGENTS.md` was not found (now created in repo root).
- `README.tr.md`: historical legacy guide (properly linked to `README.md` at line 1).
- `apps/web/src/state/store.ts:63`: stale comment mentioning `"local = 前端引擎 fallback"` (removed from production routes).

---

## 8. Evidence-Based Implementation Roadmap

> **Governance Rule:** Complete only one explicitly authorized phase at a time. Never change optimization behavior until Phase 2, and never claim performance gains before Phase 4 frozen-protocol runs.

### Phase 1 — Core Proposal Alignment, H3 Simple Repair & Complete Telemetry (`P0`)
- **Scope:**
  1. Reconcile physical rules with Proposal §1.3 & §4.4:
     - Assign ready orders to packing stations **in order of consolidation readiness** (`resources/packing.py:7`), with explicit `ready_for_packing_s` timestamp on `Order`.
     - Confirm and align consolidation slot release timing (transfer to packing per §1.3 vs packing completion) with `invariants.py` and tests.
     - Generalize `choose_robot()` (`resources/robots.py:6`) to explicit earliest expected finish time (with deterministic tie-break).
     - Remove dead `"WAITING"` robot state references or document/wire cleanly.
  2. Align `B2` (`order_aware`) in `policies/reference.py` to sort by `(last_missing != 1, due_s, arrival_s, tid)` (Proposal Table 3).
  3. Implement **H3 simple-repair mode** of `P1` (e.g., `gwo_integrated_simple_repair` policy or `repair_mode="simple_repair"`): preserve physical state after interruptions/delays and shift invalid reservations to earliest feasible slots via `ReservationBook` without post-interruption optimization replanning.
  4. Implement missing Proposal §4.7 & Appendix B telemetry/provenance:
     - Add `throughput_per_sim_hour`, `mean_exit_wait_s`, `mean_consolidation_wait_s`, `mean_packing_queue_wait_s`, `max_completion_s`, `max_wait_s`, `plan_changes`, `mean_search_decision_ms`, and `completion_metric_complete_cohort` flag.
     - Add `algorithm_seed`, `plan_version`, `changed_from_previous`, `active_constraints` summary, and `plan_diff` to each decision record; add hardware metadata (`platform`, CPU/cores, RAM) to `version_info()`.
     - Type inner snapshot models in `packages/contracts/research.py` and sync `research.ts` (`ResearchConfig` + new fields) + `research.schema.json`.
- **Gate / Acceptance Criteria:** All existing 187 Python + 96 frontend tests stay green + new unit tests verify `B2` `due_s` tie-breaking, readiness-order packing, H3 simple repair vs replanning behavior, all new metrics, Appendix B decision schema, and strict contract sync (`export_contracts.py --check`).

### Phase 2 — Search Algorithm Fixes, Neighborhoods, Calibration Suite & Protocol Freeze (`P1` / Gate `T5`)
- **Scope:**
  1. Fix GWO (`optimization/search.py`): preserve alpha/beta/delta leaders in `population` (no destructive overwrite), make `population_size` configurable, seed initial population with `previous` + basic rules (`fifo`, `order_aware`) + random vectors.
  2. Implement task-relocation and insertion neighborhoods for `B4` (`local_search`) on the shared `Priorities` representation (Proposal §4.5).
  3. Eliminate `P1 vs B3` warm-start confounding (document and ensure symmetric/fair seeding protocol for `B3`, `B4`, `P1`).
  4. Expand `experiments/scenarios/` with low/medium/near-capacity loads, single-zone vs multi-zone controlled pair, packing-time sensitivity, and **disjoint calibration scenarios/seeds** (Proposal §4.6).
  5. Execute pilot calibration experiments (population size, budget, replanning interval, planning horizon) and freeze protocol in `docs/experiment-protocol.md` (**T5 go/no-go gate**).
- **Gate / Acceptance Criteria:** Determinism, equal-budget, zero-leakage, and fallback tests pass; calibration results logged reproducibly; frozen protocol parameters committed to docs before running final test seeds.

### Phase 3 — Decision-Review UI, Concurrency Hardening & Research Frontend Tests (`P2` / `T7`)
- **Scope:**
  1. Upgrade `DecisionInspector.tsx` to display objective value, active constraints, and plan changes/diff vs previous decision strictly from backend records (Proposal §5.2).
  2. Fix `presentation.ts` (`PLAN_SELECTED` label), metrics strip (`p95`, late rate, throughput, partial-cohort warning), and expose `search_budget` in snapshot for `SessionSetup.tsx`.
  3. Fix API/UI concurrency issues: registry lock in `SessionRegistry.create()`, exact horizon/finish stop in `Session.run()`, UI close-before-replace at 8-session limit, and clean unmount/dead-code (`state/mock.ts`) cleanup.
  4. Add comprehensive frontend Vitest tests for `DecisionInspector`, `OrderInspector`, `presentation.ts`, `useResearchSession`, and `SET_POLICY` API test; execute browser verification.
- **Gate / Acceptance Criteria:** Full Python + expanded Vitest + TypeScript build + contract check + browser verification pass with zero console errors.

### Phase 4 — Frozen-Protocol 30-Seed Benchmark Experiments & Paired Statistical Analysis (`P3` / `O6`, `T6`)
- **Scope:**
  1. Upgrade `experiments/analyze.py` with paired comparisons for `P1 vs B3` (H1), `P1 vs B4` & `P1 vs B2` (H2), `P1 replanning vs P1 simple repair` (H3), and all policies vs `B1` (FIFO), reporting means, medians, 95% bootstrap CIs, paired Wilcoxon signed-rank tests, open-order summaries, compute times, and longest-waiting/starvation deferral analysis. Add unit tests for `apps/runner` and `analyze.py`.
  2. Execute ≥30 independent external scenario seeds across all frozen test scenarios and all policies (including H3 simple repair), plus algorithm-seed stability repetitions.
  3. Generate verified summary tables and statistical findings (reporting supported, neutral, and unsupported hypotheses honestly).
- **Gate / Acceptance Criteria:** 100% of runs pass physical invariants; complete reproducible artifacts + analysis JSON/CSV summaries verified with exact seeds, budgets, git hash, and hardware info.

### Phase 5 — Academic Deliverables, Documentation Refresh & Reproduction Package (`P3` / `O1`, `O7`, `T8`)
- **Scope:**
  1. Author formal literature/assumption source matrix (`docs/literature-matrix.md` for `O1`), package license/version inventory (§5.4), and final comparative findings report.
  2. Reconcile stale historical test counts across `docs/validation.md` and `README.md`.
  3. Deliver final reproduction instructions, verification checklist, and presentation support materials.
- **Gate / Acceptance Criteria:** Clean end-to-end reproduction check from frozen protocol; all `O1–O7`, `H1–H3`, and `T1–T8` verified with concrete artifacts.
