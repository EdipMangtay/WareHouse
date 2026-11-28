# Experimental Protocol & Reproducible Measurement Specification

- **Primary Reference:** `Project+Proposal.pdf` Sections 4.3, 4.5, 4.6, 4.7, 5.2, and Appendices A–B
- **Machine-Readable KPI Definitions:** `packages/warehouse_core/telemetry/metrics_catalog.py` (`python -m apps.runner metrics`)
- **Runner Entry Point:** `apps/runner/main.py` (`python -m apps.runner {run,batch,replay,policies,modes,metrics}`)

> **Execution Status:** This document defines the reproducible experiment infrastructure and KPI specification. **Final 30-seed benchmark experiments are NOT executed until calibration and protocol freeze are explicitly authorized.**

---

## 1. Research Question & Experimental Policies

Research question: Does jointly optimizing item-preparation priorities and shared conveyor-entry order reduce order completion time (order arrival to packing completion; post-shipment transport excluded) compared with FIFO, an order-oriented heuristic, conveyor-only optimization, and integrated local search under identical physical resources and equal computational budget?

| Code | Policy ID | Preparation Scope | Conveyor-Entry Scope |
|---|---|---|---|
| **B1** | `fifo` | Order arrival time, stable order/task ID | Same FIFO rule |
| **B2** | `order_aware` | Last missing component first; ties by target time (`due_s`), arrival time, stable ID | Same rule |
| **B3** | `gwo_conveyor` | FIFO fixed (never modified) | Standard synchronous GWO (1 continuous random-key vector) |
| **B4** | `local_search` | Relocation, contiguous block insertion, and swap neighborhoods | Jointly optimized on common representation |
| **P1** | `gwo_integrated` | Standard synchronous GWO (1st continuous random-key vector) | Standard synchronous GWO (2nd continuous random-key vector) |

All five policies execute through the identical robot assignment rule, packing rule, physical capacities, safety headway, observable state, common `ScheduleBuilder`, and Common Random Numbers (CRN) streams. Detailed pseudocode and complexity are documented in [`docs/policies-and-algorithms.md`](policies-and-algorithms.md).

### Hypothesis H3 — Interruption Management Modes (`P1`)

| Mode (`--interruption-mode`) | Ordinary Planning (Non-Interruption) | Interruption / Delay Response |
|---|---|---|
| `replanning` | Full integrated GWO + `ScheduleBuilder` | Preserves physical state & valid near-term `commitment_s`, reruns joint GWO replanning |
| `simple_repair` | Bit-for-bit identical to `replanning` | Preserves priorities & still-valid reservations; shifts only invalid reservations to earliest physically feasible slots without rerunning optimization |

---

## 2. Arrivals Period, Drain Period & Documented Technical Limit

Every simulation run follows an explicit two-phase operational lifecycle bounded by a documented technical limit:

1. **Arrivals Period (`[0, effective_arrivals_period_s]`):**
   - If `arrivals_period_s` is explicitly set in the scenario JSON, only scenario orders with `arrival_s <= arrivals_period_s` are accepted into the warehouse (`accepted_scenario_orders`). Any scenario order beyond `arrivals_period_s` is not accepted and is counted transparently in `outside_arrivals_window_orders`.
   - If `arrivals_period_s` is omitted (legacy/default scenarios), `effective_arrivals_period_s = max(order.arrival_s)`.
2. **Drain Period (`(effective_arrivals_period_s, sim_end_s]`):**
   - After order arrivals close, the simulation continues advancing so all accepted orders can complete physically (`sim_phase = "DRAIN"`), stopping immediately once all accepted orders complete (`sim_phase = "COMPLETED"`).
   - Drain duration is bounded by `drain_limit_s` (when explicitly provided) such that `technical_limit_s = horizon_s = effective_arrivals_period_s + drain_limit_s` (contradictory values are rejected at scenario load). When only `horizon_s` is provided, `effective_drain_limit_s = max(0, horizon_s - effective_arrivals_period_s)`.
3. **Preservation of Unfinished Orders (No Silent Exclusion):**
   - If `technical_limit_s` is reached before all accepted orders finish (`sim_phase = "TECHNICAL_LIMIT_REACHED"`, `drain_limit_reached = True`), all unfinished orders are **preserved** in `orders.json`, `metrics.json`, `summary.csv`, and `experiments/analyze.py` via `open_orders`, `open_order_ids`, `open_order_ages_s`, `mean_open_age_s`, `max_open_age_s`, `not_yet_arrived_orders`, `unfinished_orders`, and `completion_cohort_complete = False`.
   - `experiments/analyze.py` computes conditional paired completion deltas strictly on pairs where both sides achieved `open_orders == 0` and `not_yet_arrived_orders == 0`, while always reporting `incomplete_pairs`, `unfinished_runs`, `open_orders`, and `not_yet_arrived_orders`.

---

## 3. Strict Separation of Simulation Time vs. Wall-Clock Computation Time

- **Operational KPIs** (`sim_time_s`, completion times, waits, throughput per simulation hour, utilization, recovery durations, open ages) are measured strictly in **simulation seconds (`s`)** derived from `tick * tick_s`.
- **Computational Cost KPIs** (`wall_clock_run_ms`, `total_decision_compute_ms`, `mean_decision_ms`, `p95_decision_ms`, `mean_search_decision_ms`, `p95_search_decision_ms`) are measured strictly in **real host wall-clock milliseconds (`ms`)** via `time.perf_counter()`.
- Wall-clock search time is **never** added to physical simulation durations, and volatile `*_ms` fields are excluded when checking deterministic manifest replay.

---

## 4. Complete KPI Definitions (Start, End, Units, Denominator & Meaning)

All 18 mandatory metric families are exported identically by `packages/warehouse_core/telemetry/recorder.py` and cataloged in `packages/warehouse_core/telemetry/metrics_catalog.py`:

| # | Metric / Family | Key(s) | Start | End | Units | Denominator | Meaning |
|---|---|---|---|---|---|---|---|
| 1 | **Mean order completion time** | `mean_completion_s` | `order.arrival_s` | `order.completed_s` | `simulation_s` | `completed_orders` (`null` if `0`) | Mean order flow time across completed orders; inspect with `completion_cohort_complete`. |
| 2 | **Median order completion time** | `median_completion_s` | `order.arrival_s` | `order.completed_s` | `simulation_s` | `completed_orders` (`null` if `0`; avg of 2 middle values if even) | Exact median order flow time robust to tail outliers. |
| 3 | **P95 order completion time** | `p95_completion_s` | `order.arrival_s` | `order.completed_s` | `simulation_s` | `completed_orders` (nearest-rank `ceil(0.95 * N)`; `null` if `0`) | Upper-tail 95th percentile order flow time. |
| 4 | **Target-miss rate (transparent overdue open orders)** | `late_completed_ratio`, `target_miss_rate`, `target_miss_rate_worst_case`, `late_completed_orders`, `overdue_open_orders` | `order.arrival_s` | `order.completed_s` or `sim_time_s` vs `order.due_s` | `ratio (0..1)` & `count` | `completed_orders` (conditional); `arrived_orders` (cohort-wide bounds) | `late_completed_ratio = late_completed / completed`; `target_miss_rate = (late_completed + overdue_open) / arrived`; `target_miss_rate_worst_case = (late_completed + open_orders) / arrived`. |
| 5 | **Completed orders per simulation hour** | `completed_orders_per_sim_hour` | `0.0 s` | `sim_time_s` | `orders / simulation_hour` | `sim_time_s / 3600.0` (`null` if `sim_time_s <= 0`) | Realized completion throughput normalized to 1 hour of simulation time. |
| 6 | **Local buffer waiting time** | `mean_local_buffer_wait_s`, `max_local_buffer_wait_s`, `local_buffer_wait_count`, `open_local_buffer_carriers` | `task.ready_s` | `carrier.entered_s` or `sim_time_s` (if still in `LOCAL_BUFFER`) | `simulation_s` | `local_buffer_wait_count` (all carriers reaching `READY`) | Dwell time of prepared carriers in zonal local buffers, including ongoing censored wait for stuck carriers. |
| 7 | **Conveyor-entry waiting time** | `mean_conveyor_entry_wait_s`, `max_conveyor_entry_wait_s`, `conveyor_entry_wait_count` | `task.ready_s` | `carrier.entered_s` (`BELT_ENTERED`) | `simulation_s` | `conveyor_entry_wait_count` (entered carriers) | Realized conveyor access delay from item readiness to physical belt entry across entered carriers. |
| 8 | **Consolidation waiting time** | `mean_consolidation_wait_s`, `max_consolidation_wait_s`, `consolidation_wait_count`, `mean_item_consolidation_dwell_s` | `min(carrier.arrived_s)` (order sync); `carrier.arrived_s` (item dwell) | `order.ready_for_packing_s` or `sim_time_s` (order sync); `order.packing_started_s` or `sim_time_s` (item dwell) | `simulation_s` | Orders with ≥1 arrived component (sync); carriers reaching consolidation (dwell) | Order-level synchronization wait for missing siblings (no overlap with packing queue wait), plus total per-carrier physical consolidation slot dwell. |
| 9 | **Packing queue waiting time** | `mean_packing_queue_wait_s`, `max_packing_queue_wait_s`, `packing_queue_wait_count` | `order.ready_for_packing_s` | `order.packing_started_s` or `sim_time_s` | `simulation_s` | `packing_queue_wait_count` (orders reaching `WAITING_PACKING`) | Time complete orders wait in consolidation for an available, non-failed packing station. |
| 10 | **Robot, conveyor & packing utilization** | `robot_utilization`, `per_zone_robot_utilization`, `robot_charging_utilization`, `robot_downtime_ratio`, `conveyor_utilization`, `conveyor_busy_ratio`, `conveyor_downtime_ratio`, `packing_utilization`, `packing_downtime_ratio` | Pre-advance interval start `[t, t + dt]` | Every executed tick up to `sim_time_s` | `ratio (0..1)` | `N_robots * sim_time_s`; `L_belt * sim_time_s` (spatial `(moving_carriers * (L_c + g)) / L_belt`); `N_packing * sim_time_s` | Exact tick-interval productive resource utilization sampled prior to end-of-tick completions; charging and failure downtime tracked separately. |
| 11 | **Reserved & actual buffer occupancy** | `mean_local_reserved`, `max_local_reserved`, `mean_local_reserved_ratio`, `mean_local_occupancy`, `max_local_occupancy`, `mean_local_actual_ratio`, `max_local_claims`, `mean_consolidation_reserved`, `max_consolidation_reserved`, `mean_consolidation_reserved_ratio`, `mean_consolidation_occupancy`, `max_consolidation_occupancy`, `mean_consolidation_actual_ratio` | Tick 1 | Final tick | `slots` & `ratio (0..1)` | Executed ticks (ratios divided by `sum(zone.buffer_slots)` or `consolidation_slots`) | Separates atomically reserved slots (`PREPARING+READY` local claims; admitted consolidation reservations) from physically occupied slots (`READY` carriers; items physically at `CONSOLIDATION`). |
| 12 | **Missed & revised reservations** | `reservation_misses`, `reservation_revisions`, `invalidated_reservations_total` | `0.0 s` | `sim_time_s` | `count` | `1` (cumulative count) | Execution-time physical reservation rejections (`misses`) separated from planning-time slot shifts (`revisions`) and explicit invalidations. |
| 13 | **Number of plan changes** | `plan_changes`, `preparation_plan_changes`, `conveyor_plan_changes`, `plan_stability_ratio` | Decision #2 | Final decision | `count` & `ratio (0..1)` | `1` (stability denominator: `max(1, decisions - 1)`) | Count of replanning decisions that altered preparation or conveyor priority order relative to the prior decision. |
| 14 | **Mean & P95 decision computation time** | `mean_decision_ms`, `p95_decision_ms`, `mean_search_decision_ms`, `p95_search_decision_ms`, `total_decision_compute_ms`, `wall_clock_run_ms` | `perf_counter()` at decision / run entry | `perf_counter()` at decision / run exit | `wall_clock_ms` | `decisions` (or search decisions with `evaluations > 0`) | Real host wall-clock decision cost (never mixed with simulation time). |
| 15 | **Feasible candidate ratio** | `feasible_candidate_ratio`, `feasible_candidates`, `evaluations` | First evaluation | Final evaluation | `ratio (0..1)` | `evaluations` (`null` if `0`, e.g., `B1`/`B2`) | Share of evaluated candidate plans satisfying all hard physical constraints. |
| 16 | **Open-order count & age** | `open_orders`, `open_order_ids`, `open_order_ages_s`, `mean_open_age_s`, `max_open_age_s`, `not_yet_arrived_orders`, `outside_arrivals_window_orders`, `unfinished_orders`, `completion_cohort_complete` | `order.arrival_s` | `sim_time_s` | `count` & `simulation_s` | `1` (`mean_open_age_s` divided by `open_orders`; `0.0` when `0`) | Full preservation and aging of all unfinished orders at run end. |
| 17 | **Starvation indicators** | `max_order_wait_s`, `max_admission_wait_s`, `mean_admission_wait_s`, `max_task_queue_wait_s`, `mean_task_queue_wait_s`, `max_deferral_count`, `total_deferrals`, `starvation_wait_ratio`, `starved_order_count`, `starved_order_ids`, `long_waiting_orders` | `order.arrival_s` / `order.admitted_s` | `order.completed_s` / `task.started_s` / `sim_time_s` | `simulation_s`, `count`, `ratio` | `median_completion_s` (for `starvation_wait_ratio`) | Extreme-wait and continuous-deferral diagnostics; flags orders deferred ≥3 times and overdue, or still open past `due_s`. |
| 18 | **Post-interruption recovery metrics** | `interruption_count`, `post_interruption_mean_completion_s`, `post_interruption_tardiness_s`, `post_interruption_reservation_delay_s`, `peak_post_interruption_backlog_tasks`, `mean_post_interruption_backlog_tasks`, `mean_recovery_duration_s`, `max_recovery_duration_s`, `mean_post_restore_recovery_s`, `mean_backlog_clearance_s`, `interruption_summary` | `first_interruption_s` / incident start / restoration | Restoration / backlog clearance / all affected orders finished | `simulation_s` & `tasks` | Recovered incidents / post-interruption orders / post-interruption ticks | Quantifies delay accumulation, backlog buildup, clearance time, and full order-cohort recovery after disruptions. |

---

## 5. Resumable Batches, Provenance, Integrity & Manifest Replay

### 5.1 Unique Identifiers, Duplicate Detection, Failure Tracking & Atomic Writes

- **Deterministic `run_key` & Unique `run_id`:** Every run computes a 16-hex SHA-256 `run_key` over the canonical resolved scenario manifest + policy + interruption mode + predictor + algorithm seed + search budget + population size + time limit, paired with a readable unique `run_id`.
- **Duplicate detection:** Duplicate specifications within a single batch invocation or already-completed `run_key` entries during `--resume` are skipped and logged under `batch_manifest.json["skipped_duplicates"]`, preventing duplicate execution or duplicate `summary.csv` rows.
- **Atomic result manifests:** `run.json`, `metrics.json`, `orders.json`, `events.jsonl`, `decisions.jsonl`, `batch_manifest.json`, and `summary.csv` are written atomically via temp-file + `fsync` + `os.replace`. Per-run `run.json` is written **last** with `status = "COMPLETED"` and SHA-256 `artifact_checksums` for every trace file.
- **Failure tracking & corrupt-run quarantine:** Individual run failures are isolated (unless `--fail-fast` is passed), logged to `batch_manifest.json` and `failures.jsonl`, and return exit code `1` at batch end without losing completed runs. On `--resume <batch_dir>`, every completed run directory is checksum-verified via `verify_run_artifacts()`; corrupt or torn directories are automatically moved to `incomplete/` and re-executed cleanly.

### 5.2 Complete Environment Provenance

Every `run.json` and `batch_manifest.json` records:
- Git commit SHA (`commit`), working-tree dirty flag (`dirty`), and SHA-256 hash of all `.py` files under `packages/warehouse_core` and `apps/runner` (`core_source_sha256`).
- Hardware (`machine`, `processor`, `cpu_count_logical`, `memory_total_bytes`), OS (`system`, `release`, `version`, `platform`), Python (`python`, `python_version`, `python_implementation`), and sorted installed Python package versions (`dependencies`).
- Full resolved scenario configuration, external `scenario_seed`, derived `stream_seeds`, `algorithm_seed`, `search_budget`, `population_size`, `time_limit_ms`, `policy`, `interruption_mode`, `predictor`, and raw trace files (`events.jsonl`, `decisions.jsonl`, `samples.jsonl`, `plan_timeline.jsonl`, `reservation_timeline.jsonl`, `orders.json`, `interruptions.json`, `metrics.json`, `final_snapshot.json`).

### 5.3 CLI Usage & Manifest Replay

```bash
# List machine-readable definitions of all 18 KPI families
apps/api/.venv/bin/python -m apps.runner metrics

# Run a resumable batch into an explicit directory (small validation example)
apps/api/.venv/bin/python -m apps.runner batch --scenario balanced \
  --policy all --seed 42 --seeds 2 --budget 6 --batch-dir /tmp/wt_smoke

# Resume an interrupted or partially failed batch cleanly
apps/api/.venv/bin/python -m apps.runner batch --scenario balanced \
  --policy all --seed 42 --seeds 2 --budget 6 --resume /tmp/wt_smoke

# Deterministically replay and verify a saved run manifest (exit 0 iff exact match)
apps/api/.venv/bin/python -m apps.runner replay --manifest /tmp/wt_smoke/balanced-42-gwo_integrated/run.json
```

Replay reconstructs the exact resolved `Scenario` via `Scenario.from_manifest(run.json)`, verifies SHA-256 `artifact_checksums`, re-executes `Simulation`, and checks bit-for-bit parity of `events.jsonl`, `orders.json`, deterministic decision records (excluding wall-clock `compute_ms`), and deterministic operational metrics (excluding volatile `*_ms` wall-clock fields). Fixed-budget runs (`time_limit_ms = None`) must pass with `reproducible = True`.
