> **[HISTORICAL ARCHIVE — Source Revision `5538385` / Benchmark Core SHA-256 `d9585f789275bfc977a5911f0d85e8b367bf1a04663247487ca099a7b9955201`]**
> Preserved verbatim from the frozen 2,700-run benchmark revision for audit and reproducibility. Do not treat historical test counts in this archive as validation of post-refactoring architectural changes; see `docs/BENCHMARK_REPRODUCIBILITY.md` and `docs/PROPOSAL_TRACEABILITY.md` for current validation.

# Controlled Pilot Study, Profiling Optimization & Calibration Report

- **Date:** 2026-11-28
- **Authoritative Requirements:** `Project+Proposal.pdf` Sections 4.5, 4.6, 4.7, Milestone `T5` (Protocol-Freeze Gate)
- **Pilot Harness:** [`experiments/run_pilot_calibration.py`](../experiments/run_pilot_calibration.py)
- **Frozen Output:** [`experiments/frozen_protocol.json`](../experiments/frozen_protocol.json) and [`docs/FROZEN_PROTOCOL.md`](FROZEN_PROTOCOL.md)
- **Calibration Seeds Used:** `8001..8005` (strictly disjoint from predictor calibration seeds `9001..9010` and reserved final evaluation seeds `1001..1030`)
- **Reference Host:** macOS `27.2.1` (`arm64`, `12` logical CPUs, `36 GiB` RAM), Python `3.14.6`, base commit `2e2de3b`

> **Scientific Integrity Note:** Zero final test seeds (`1001..1030`) were accessed or inspected during this pilot study. Parameters were selected strictly from calibration data based on convergence stability, physical feasibility, and computational tractability—never tuned to favor GWO over baseline methods.

---

## 1. Runtime Bottleneck Profiling & Semantics-Preserving Optimization

### 1.1 Baseline `cProfile` Hotspots

Profiling baseline `gwo_integrated` across `balanced` (`budget=12`) and `limited_buffer` (`budget=6`) on calibration seed `8001` (`273.7M` calls across `293,783` rollout ticks in `68.31 s` profiled runtime) identified five primary hotspots:

| Hotspot | Baseline Profiled Time | Root Cause |
|---|---:|---|
| `simulation/invariants.py:assert_invariants` (`294,601` calls) | `23.86 s` (`34.9%`) | Nested $O(R \cdot I + Z \cdot T)$ rescans of all items per robot and all tasks per zone every rollout tick |
| `coordination/zone.py:dispatch` (`1,175,132` calls) | `11.71 s` (`17.1%`) | `38.2M` generator iterations scanning `s.tasks.values()` and sorting zone robots even when no robot was idle or local buffer was full |
| `planning/schedule_builder.py:build` (`21,095` calls) | `11.53 s` (`16.9%`) | Re-projecting all unadmitted `WAITING_ADMISSION` orders (up to `36` items in `limited_buffer`) on internal rollout ticks whose future reservations are immediately discarded, plus repeated `sorted()` and `preparation_seconds()` calls |
| `planning/reservations.py` + `conveyor.py:refresh_active_reservations` | `16.31 s` (`23.9%`) | `5.05M` `_point_key()` string format/`rstrip` calls, `948k` `crossings()` linear zone scans, `8.44M` `headway_s` property recalculations, and reconstructing unchanged `ON_BELT` reservations every tick |
| `copy.deepcopy` in `CandidateEvaluator` (`4.98M` internal calls) | `1.87 s` (`2.7%`) | Generic reflection-based deep copy of `Simulation` per candidate rollout + redundant `fifo()` calls (`140,497` calls) inside Phase 2 |

### 1.2 Semantics-Preserving Optimizations Applied

Without weakening a single physical invariant or introducing any information leakage:

1. **Fast structural cloning (`State.clone()`, `Simulation.clone_for_evaluation()`):** Replaced generic `copy.deepcopy` in `CandidateEvaluator` while preserving full state, predictor, and RNG isolation.
2. **Precomputed static conveyor geometry (`ReservationBook`):** Cached `_headway_s`, `_exit_key`, `_zone_offsets`, and `_zone_exit_offset` once per `Config`; eliminated string formatting and dict allocations on rejected `find_slot()` trials; skipped redundant `refresh_active_reservations()` rebuilds when an `ON_BELT` carrier's equivalent entry is unchanged (`<= 1e-9 s`).
3. **Single-pass `assert_invariants()`:** Retained 100% of all 7 invariant categories and assertions on every real and rollout tick using single-pass aggregations (`expected_claims_by_zone`, `carried_by_robot`) and conditional sorting (`len > 1`).
4. **Fast zone dispatch (`ZoneAgent.dispatch`):** Cached sorted `engine.zone_robots[zone_id]`, added immediate return when no robot is eligible or local buffer is full, and replaced the `38M`-iteration active-zone scan with $O(1)$ `bool(s.local_buffers[zone_id])`.
5. **Rollout-safe `ScheduleBuilder` & `CandidateEvaluator` caching:** Skipped discarded `WAITING_ADMISSION` projection loops during internal rollout ticks (`project_unadmitted=not engine.evaluation_mode`), precomputed `zone_rids_map` and zero-distance prep durations, computed static Phase 2 `fifo()` once per rollout, cached `engine.now` per tick, and added an effective-equivalence rollout cache (`_rollout_cache`) keyed by `(queued_prep_order, unentered_conv_order)` inside `CandidateEvaluator`.

### 1.3 Verified Bit-for-Bit Parity & Measured Uncontended Speedup (Seed `8001`)

All 10 golden hashes (SHA-256 over full `events`, non-volatile `decisions`, and non-volatile `metrics`) matched **10/10 bit-for-bit**:

| Scenario (Budget) | Policy | Golden SHA-256 Parity | Before (ms) | After (ms) | Speedup |
|---|---|---|---:|---:|---:|
| `balanced` (`B=12`) | `fifo` (`B1`) | MATCH (`244005f82b070fa0`) | `40.5` | `30.0` | `1.35x` |
| `balanced` (`B=12`) | `order_aware` (`B2`) | MATCH (`8723d172d0df8988`) | `40.0` | `27.9` | `1.43x` |
| `balanced` (`B=12`) | `gwo_conveyor` (`B3`) | MATCH (`aae04f9448656a25`) | `7506.1` | `2923.0` | `2.57x` |
| `balanced` (`B=12`) | `local_search` (`B4`) | MATCH (`651baabdd0ee1abe`) | `7831.1` | `1604.5` | `4.88x` |
| `balanced` (`B=12`) | `gwo_integrated` (`P1`) | MATCH (`88c98632d0129fb4`) | `7763.9` | `2914.2` | `2.66x` |
| `belt_stop` (`B=8`) | `fifo` (`B1`) | MATCH (`990510607beaa524`) | `55.1` | `34.6` | `1.59x` |
| `belt_stop` (`B=8`) | `order_aware` (`B2`) | MATCH (`cfb50711842dd39d`) | `53.0` | `34.2` | `1.55x` |
| `belt_stop` (`B=8`) | `gwo_conveyor` (`B3`) | MATCH (`90c43306ab85da50`) | `5497.5` | `2278.3` | `2.41x` |
| `belt_stop` (`B=8`) | `local_search` (`B4`) | MATCH (`fd799002d892511c`) | `5612.9` | `1379.4` | `4.07x` |
| `belt_stop` (`B=8`) | `gwo_integrated` (`P1`) | MATCH (`6b9dfcf488e93bfc`) | `5589.5` | `2259.0` | `2.47x` |

---

## 2. Verification of All 13 Operational Regimes (Calibration Seeds `8001..8003`)

Every scenario finished with **`0` open orders** and `0` physical violations under both `B1` (`fifo`) and `B2` (`order_aware`):

| Scenario | Operational Regime | FIFO Sim Time (s) | FIFO Mean Comp (s) | B2 Mean Comp (s) | Robot Util | Conv Util | Pack Util | Cons Wait (s) | Pack Wait (s) | Max Cons Slots |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `low_load` | Low workload | `146.67` | `53.15` | `53.15` | `0.115` | `0.0591` | `0.257` | `6.75` | `0.00` | `8 / 16` |
| `medium_load` | Medium workload | `155.17` | `65.67` | `65.46` | `0.309` | `0.1640` | `0.512` | `12.26` | `1.26` | `16 / 16` |
| `near_capacity` | Near-capacity workload | `326.33` | `164.58` | `164.58` | `0.282` | `0.1653` | `0.336` | `23.97` | `0.00` | `12 / 12` |
| `balanced` | Balanced zone demand | `130.50` | `61.67` | `61.50` | `0.265` | `0.1436` | `0.456` | `10.90` | `1.49` | `16 / 16` |
| `hot_zone` | Single-zone concentrated | `190.33` | `103.11` | `99.68` | `0.211` | `0.1665` | `0.320` | `18.10` | `0.00` | `16 / 16` |
| `single_zone_orders` | Single-zone orders | `102.83` | `55.93` | `55.93` | `0.152` | `0.0886` | `0.438` | `0.00` | `2.53` | `10 / 16` |
| `multi_zone` | Multi-zone orders | `197.50` | `109.90` | `109.90` | `0.316` | `0.1772` | `0.304` | `35.60` | `0.00` | `16 / 16` |
| `limited_buffer` | Limited buffer capacity | `617.00` | `335.75` | `335.75` | `0.101` | `0.0567` | `0.097` | `36.00` | `0.00` | `4 / 4` |
| `slow_packing` | Slow packing | `290.67` | `146.42` | `146.42` | `0.118` | `0.0642` | `0.888` | `11.43` | `46.17` | `10 / 10` |
| `preparation_uncertainty` | Preparation uncertainty | `143.83` | `72.94` | `72.65` | `0.297` | `0.1612` | `0.423` | `13.06` | `0.76` | `16 / 16` |
| `robot_failure` | Robot failure | `155.67` | `73.07` | `72.93` | `0.258` | `0.1491` | `0.391` | `15.99` | `0.72` | `16 / 16` |
| `belt_stop` | Conveyor interruption | `166.50` | `89.74` | `89.67` | `0.241` | `0.1393` | `0.366` | `13.43` | `1.68` | `16 / 16` |
| `packing_outage` | Packing failure | `201.00` | `117.54` | `117.40` | `0.199` | `0.1154` | `0.606` | `13.25` | `36.26` | `16 / 16` |

---

## 3. Actual Pilot Calibration Results (Calibration Seeds `8001..8005`)

All sweeps were executed via `PYTHONPATH=packages apps/api/.venv/bin/python experiments/run_pilot_calibration.py --output /tmp/waretwin_pilot_results.json` (`927.48 s` total; deterministic fixed-budget sweeps ran with `8` workers, while wall-clock sensitivity and per-scenario cost audit ran strictly sequentially on `1` core). Across every calibration run, `open_orders_total = 0`, `reservation_misses_total = 0`, `unresolvable_decisions_total = 0`, and `fallback_decisions_total = 0`.

### 3.1 GWO Population Size Sweep (`P1`, `budget = 18`, 4 Scenarios × 4 Seeds = 16 Runs Each)

| `population_size` | Mean Completion (s) | Median Completion (s) | Mean P95 (s) | Duplicate Ratio | Plan Changes | Feasible Ratio | Mean Wall Run (ms, 8-worker) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| `4` | `91.528` | `93.312` | `140.66` | `5.42%` | `2.06` | `1.000` | `11026.9` |
| `6` | `91.514` | `93.312` | `142.38` | `4.50%` | `2.13` | `1.000` | `10921.1` |
| `8` | `91.437` | `93.312` | `142.19` | `3.88%` | `2.38` | `1.000` | `11068.1` |
| `12` | `91.439` | `93.312` | `143.47` | `3.31%` | `2.31` | `1.000` | `10785.7` |

### 3.2 Search Budget Sweep (`B ∈ {8, 12, 18, 24}`, 4 Scenarios × 4 Seeds = 16 Runs Each)

| Policy | Budget | Mean Completion (s) | Median Completion (s) | Mean P95 (s) | Duplicate Ratio | Mean Evals / Run | Mean Wall Run (ms, 8-worker) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `fifo` (`B1`) | `0` | `92.670` | `95.458` | `137.75` | `0.00%` | `0.0` | `58.0` |
| `order_aware` (`B2`) | `0` | `91.910` | `93.896` | `138.94` | `0.00%` | `0.0` | `58.2` |
| `gwo_conveyor` (`B3`) | `8` | `92.626` | `95.396` | `137.75` | `5.41%` | `402.0` | `4781.8` |
| `local_search` (`B4`) | `8` | `91.687` | `93.312` | `141.44` | `1.46%` | `403.0` | `3614.1` |
| `gwo_integrated` (`P1`) | `8` | `91.580` | `93.438` | `140.13` | `2.32%` | `403.5` | `4833.2` |
| `gwo_conveyor` (`B3`) | `12` | `92.626` | `95.396` | `137.75` | `7.85%` | `603.0` | `7139.2` |
| `local_search` (`B4`) | `12` | `91.661` | `93.833` | `140.16` | `2.38%` | `605.3` | `4927.3` |
| `gwo_integrated` (`P1`) | `12` | `91.545` | `93.438` | `142.16` | `4.17%` | `603.8` | `7283.9` |
| `gwo_conveyor` (`B3`) | `18` | `92.626` | `95.396` | `137.75` | `8.73%` | `904.5` | `10711.0` |
| `local_search` (`B4`) | `18` | `91.746` | `93.833` | `140.47` | `2.91%` | `907.9` | `7444.8` |
| `gwo_integrated` (`P1`) | `18` | `91.514` | `93.312` | `142.38` | `4.50%` | `909.0` | `10893.2` |
| `gwo_conveyor` (`B3`) | `24` | `92.626` | `95.396` | `137.75` | `10.73%` | `1206.0` | `14107.6` |
| `local_search` (`B4`) | `24` | `91.654` | `93.833` | `140.16` | `3.55%` | `1209.0` | `9806.7` |
| `gwo_integrated` (`P1`) | `24` | `91.543` | `93.312` | `141.09` | `5.61%` | `1206.0` | `13982.0` |

### 3.3 Planning Horizon, Replanning Interval, Commitment Interval & Local Search Retries

| Sweep | Setting | Mean Completion (s) | Median Completion (s) | Mean P95 (s) | Decisions / Run | Plan Changes | Stability | Res. Revisions | Duplicate Ratio |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `planning_horizon_s` (`multi_zone`, `slow_packing`, `near_capacity`, `9` runs) | `60 s` | `137.019` | `147.800` | `229.56` | `68.44` | `5.67` | `0.9385` | `1.11` | `3.84%` |
| | `120 s` | `137.519` | `148.525` | `230.39` | `68.33` | `5.56` | `0.9400` | `1.33` | `4.11%` |
| | `180 s` | `137.458` | `147.800` | `230.44` | `68.33` | `5.67` | `0.9390` | `1.11` | `4.10%` |
| `replan_s` (`medium_load`, `prep_uncert`, `belt_stop`, `9` runs) | `10 s` | `75.733` | `71.125` | `120.06` | `65.00` | `2.11` | `0.9656` | `15.67` | `3.83%` |
| | `15 s` | `75.733` | `71.125` | `120.06` | `63.33` | `2.11` | `0.9644` | `15.67` | `3.58%` |
| | `30 s` | `75.733` | `71.125` | `120.06` | `63.33` | `2.11` | `0.9644` | `15.67` | `3.58%` |
| `commitment_s` (`medium_load`, `prep_uncert`, `belt_stop`, `9` runs) | `1.0 s` | `75.714` | `71.125` | `120.06` | `63.33` | `2.22` | `0.9625` | `15.67` | `3.51%` |
| | `2.0 s` | `75.733` | `71.125` | `120.06` | `63.33` | `2.11` | `0.9644` | `15.67` | `3.58%` |
| | `4.0 s` | `75.792` | `71.250` | `119.61` | `63.33` | `2.11` | `0.9641` | `15.78` | `3.31%` |
| `local_search` `dedup_retries` (`B=18`, `16` runs) | `retries = 1` | `91.580` | `93.438` | `140.03` | `53.56` | `1.25` | `0.9760` | `0.00` | `4.33%` |
| | `retries = 6` | `91.746` | `93.833` | `140.47` | `53.75` | `1.31` | `0.9753` | `0.00` | `2.91%` |

### 3.4 Deterministic Candidate-Budget vs. Wall-Clock-Budget Sensitivity (Sequential 1-Core)

A critical methodological finding emerged directly from comparing Table 3.2 (equal candidate counts) against sequential single-core wall-clock limits (`time_limit_ms ∈ {30, 60, 120}`, `budget_cap = 48`, `medium_load` + `multi_zone` + `belt_stop` × 2 seeds = 6 runs each):

| Wall-Clock Limit | Policy | Mean Completion (s) | Mean Wall Run (ms) | Mean Search Decision (ms) | Mean Evals / Run | Duplicate Ratio | Timed-Out Decisions | Fallbacks |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `30 ms` | `gwo_conveyor` (`B3`) | `89.125` | `1355.4` | `25.97` | `679.3` | `41.83%` | `242` | `0` |
| `30 ms` | `local_search` (`B4`) | `89.109` | `1370.2` | `26.27` | `776.5` | `13.07%` | `245` | `0` |
| `30 ms` | `gwo_integrated` (`P1`) | `89.109` | `1377.5` | `26.39` | `636.8` | `28.55%` | `249` | `0` |
| `60 ms` | `gwo_conveyor` (`B3`) | `89.125` | `2541.5` | `49.25` | `852.2` | `36.40%` | `234` | `0` |
| `60 ms` | `local_search` (`B4`) | `89.005` | `2539.2` | `48.90` | `1094.0` | `10.12%` | `225` | `0` |
| `60 ms` | `gwo_integrated` (`P1`) | `89.005` | `2585.8` | `49.94` | `843.2` | `23.29%` | `236` | `0` |
| `120 ms` | `gwo_conveyor` (`B3`) | `89.125` | `4829.9` | `94.19` | `1129.7` | `29.36%` | `221` | `0` |
| `120 ms` | `local_search` (`B4`) | `89.005` | `4648.6` | `90.09` | `1480.0` | `7.66%` | `196` | `0` |
| `120 ms` | `gwo_integrated` (`P1`) | `89.005` | `4878.5` | `94.54` | `1136.3` | `18.69%` | `221` | `0` |

**Key Insight:** **Equal candidate counts do NOT guarantee equal wall-clock computation time.** Under fixed `budget = 12` (`603–605` evaluations/run), `local_search` ran `~31%` faster (`4.93 s` vs `7.28 s` for `gwo_integrated`) because single-move perturbations frequently reuse equivalent physical rollouts via `_rollout_cache`. Conversely, under an equal `60 ms` or `120 ms` wall-clock cap, `local_search` completed `~30%` more evaluations (`1094` vs `843` at `60 ms`; `1480` vs `1136` at `120 ms`) and achieved the exact same mean completion time as `gwo_integrated` (`89.005 s`) on the pilot subset. Therefore, the frozen protocol uses **equal deterministic candidate budgets** for reproducible primary comparisons AND retains a dedicated **single-core `60 ms` wall-clock sensitivity group** (`Group D`) to report wall-clock parity honestly.

---

## 4. Evidence-Based Parameter Selection Rationale

| Parameter | Frozen Value | Calibration Rationale (No Tuning to Favor GWO) |
|---|---|---|
| `search_budget` | `12` | Improves both `B4` and `P1` vs `B=8` with `100%` feasibility and `<4.2%` duplicates; `B=18` and `B=24` showed `<0.03 s` mean shift while doubling runtime and increasing duplicates. Keeps 30-seed benchmarks tractable (`~2.58 hr` 1-core / `~19.3 min` 8-core). |
| `gwo_population_size` | `4` | Matches `search_budget = 12` cleanly into `1` initialization + `2` full synchronous GWO generations (`4 + 4 + 4 = 12`), allowing $a(t)$ to traverse exploration (`2.0`) to exploitation (`1.0`) without stalling in random initialization. |
| `planning_horizon_s` | `120.0 s` | Exceeds an end-to-end `Z1` order cycle (`69.5 s`), achieves `100%` resolved decisions (`0` unresolvable), and preserves Phase 2 completion-rule transitions on congested scenarios without overfitting to the `60 s` sample. |
| `replan_s` | `15.0 s` | Event-driven triggers dominate dynamic updates (`15 s` and `30 s` gave identical `75.733 s` and `63.33` decisions vs redundant extra periodic runs at `10 s`); `15.0 s` maintains a bounded periodic safety net. |
| `commitment_s` | `2.0 s` | Highest plan stability (`0.9644`) with `0` reservation misses and stable revision count (`15.67`); `4.0 s` slightly raised completion time (`75.792 s`) and revisions (`15.78`). |
| `local_search_dedup_retries` | `6` | Reduces duplicate evaluations by `33%` (`4.33% → 2.91%`) at zero added runtime cost while keeping the documented 3×3 Latin-square `{relocation, insertion, swap} × {preparation, conveyor, joint}` schedule intact. |
| `predictor` | `"historical"` (`prior_weight = 3.0`) | Prior disjoint predictor calibration (`docs/prediction-and-uncertainty.md`) showed `84%–93%` drift-bias reduction and `15%–36%` fewer reservation revisions vs `"physical"`. |

---

## 5. Measured Computational Requirements (Uncontended Single-Core, `B = 12`, Seed `8001`)

| Scenario | `B1` (`fifo`) | `B2` (`order_aware`) | `B3` (`gwo_conveyor`) | `B4` (`local_search`) | `P1` (`gwo_integrated`) | `P1` (`simple_repair`) | 1-Seed Sum (s) | 30-Seed 1-Core (min) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `low_load` | `14.8 ms` | `14.7 ms` | `277.1 ms` | `222.2 ms` | `308.3 ms` | — | `0.84` | `0.4` |
| `single_zone_orders` | `12.3 ms` | `12.5 ms` | `379.2 ms` | `228.7 ms` | `325.1 ms` | — | `0.96` | `0.5` |
| `balanced` | `29.6 ms` | `29.4 ms` | `3207.1 ms` | `1774.4 ms` | `3178.5 ms` | — | `8.22` | `4.1` |
| `medium_load` | `41.4 ms` | `40.7 ms` | `4677.9 ms` | `2954.4 ms` | `5068.6 ms` | — | `12.78` | `6.4` |
| `belt_stop` | `37.3 ms` | `37.2 ms` | `3733.7 ms` | `2245.4 ms` | `3748.0 ms` | `3518.6 ms` | `13.32` | `6.7` |
| `hot_zone` | `41.9 ms` | `41.7 ms` | `4943.9 ms` | `3420.0 ms` | `5015.6 ms` | — | `13.46` | `6.7` |
| `robot_failure` | `35.3 ms` | `35.4 ms` | `4114.1 ms` | `2248.4 ms` | `4054.7 ms` | `3880.2 ms` | `14.37` | `7.2` |
| `preparation_uncertainty` | `37.4 ms` | `37.3 ms` | `4233.4 ms` | `2364.6 ms` | `4668.7 ms` | `3623.4 ms` | `14.96` | `7.5` |
| `packing_outage` | `39.4 ms` | `39.2 ms` | `4290.6 ms` | `3140.6 ms` | `4418.8 ms` | `4137.5 ms` | `16.07` | `8.0` |
| `slow_packing` | `44.3 ms` | `45.0 ms` | `6453.5 ms` | `5485.6 ms` | `6727.2 ms` | — | `18.76` | `9.4` |
| `multi_zone` | `57.5 ms` | `57.1 ms` | `8514.2 ms` | `6095.2 ms` | `8561.9 ms` | — | `23.29` | `11.6` |
| `limited_buffer` | `99.3 ms` | `98.5 ms` | `19924.7 ms` | `19534.4 ms` | `19968.8 ms` | — | `59.63` | `29.8` |
| `near_capacity` | `220.5 ms` | `221.4 ms` | `38446.6 ms` | `35222.1 ms` | `38369.0 ms` | — | `112.48` | `56.2` |
| **Total (Group A + Group B)** | | | | | | | **`309.13 s`** | **`154.6 min` (1-core) / `~19.3 min` (8-core)** |

Including Group C (`540` stability runs: `~34 min` 1-core / `~4.5 min` 8-core) and Group D (`90` single-core `60 ms` runs: `~3.8 min`), the complete frozen campaign of **`2,700` runs** requires **`~192.4 min` (`3.21 hr`) single-core CPU time** or **`~27.6 min` hybrid wall-clock time** (`8` workers for deterministic Groups A–C, `1` core for sequential Group D).

---

## 6. Pilot Limitations

1. **Small pilot sample size (`2–4` seeds per sweep):** Pilot differences on the order of `0.03–0.5 s` are calibration diagnostics only—never statistical proof of policy superiority.
2. **Observed near-ties across policies on uncongested regimes:** On `low_load`, `single_zone_orders`, `balanced`, `multi_zone`, and `limited_buffer` (`seed 8001`), several policies produced identical flow times (`0.0 s` difference), while larger separations appeared under `near_capacity` (`171.3 s` FIFO vs `162.75 s` B4 vs `159.25 s` P1) and `hot_zone` (`100.54 s` vs `98.21 s`). This confirms Proposal §1.2's expectation that benefits are regime-dependent and not universal.
3. **Pure-Python rollout scaling:** Heavy near-capacity runs (`20` orders, `60+` items) still take `~38 s` per `P1`/`B3` run at `budget = 12` due to per-tick `assert_invariants()` and Python interpreter loop overhead; real-time deployment at much larger warehouse scales would require a compiled core or incremental invariant verification outside the scope of this Capstone prototype.
4. **Wall-clock sensitivity depends on host hardware:** `Group D` (`60 ms`) timings are specific to the documented reference machine (`Apple Silicon arm64`, Python `3.14.6`) and cannot be bit-for-bit replayed across different CPUs.
