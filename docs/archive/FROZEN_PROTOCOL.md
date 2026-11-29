> **[HISTORICAL ARCHIVE — Source Revision `5538385` / Benchmark Core SHA-256 `d9585f789275bfc977a5911f0d85e8b367bf1a04663247487ca099a7b9955201`]**
> Preserved verbatim from the frozen 2,700-run benchmark revision for audit and reproducibility. Do not treat historical test counts in this archive as validation of post-refactoring architectural changes; see `docs/BENCHMARK_REPRODUCIBILITY.md` and `docs/PROPOSAL_TRACEABILITY.md` for current validation.

# Frozen Final Experimental Protocol (Milestone T5 Pre-Registration)

- **Protocol Version:** `1.0.0` (`FROZEN_PRE_EVALUATION`)
- **Freeze Date:** `2026-11-28`
- **Machine-Readable Config:** [`experiments/frozen_protocol.json`](../experiments/frozen_protocol.json)
- **Calibration Basis:** [`docs/PILOT_STUDY.md`](PILOT_STUDY.md) (seeds `8001..8005`) and [`docs/prediction-and-uncertainty.md`](prediction-and-uncertainty.md) (seeds `9001..9010`)
- **Authoritative Proposal Commitment:** `Project+Proposal.pdf` Sections 1.2, 4.5, 4.6, 4.7, 5.2, Milestone `T5`

> **Pre-Registration Commitment:** This protocol is frozen **before** executing or inspecting any final evaluation seed (`1001..1030`). No hyperparameter, scenario definition, search operator, or stopping rule may be altered after final test runs begin to improve GWO or any other method's ranking. Neutral and negative hypothesis findings will be reported verbatim.

---

## 1. Strict Seed Partitioning (Zero Calibration-to-Test Leakage)

| Partition | External Scenario Seeds | Status | Permitted Use |
|---|---:|---|---|
| Predictor Calibration | `9001..9010` (`10` seeds) | Used in Phase 1G | `PhysicalPredictor` vs. `HistoricalPredictor` calibration only |
| Pilot Study Calibration | `8001..8005` (`5` seeds) | Used in Phase 1I (`T5`) | Profiling, regime verification, and hyperparameter calibration only |
| **Final Evaluation Dataset** | **`1001..1030` (`30` seeds)** | **UNTOUCHED / RESERVED** | **Final comparative benchmark (`O6` / `T6`) only** |

- Primary internal algorithm seed: `algorithm_seed = 7`.
- Algorithm-seed stability repetitions (Group C): `algorithm_seed ∈ {7, 19, 31}` (never counted as additional independent external scenarios).

---

## 2. Frozen Algorithmic & Physical Configuration

All policies share identical warehouse geometry, robot assignment (`earliest expected completion, battery suitability, robot ID`), packing rule (`readiness order to first suitable station`), finite buffer capacities, conveyor safety headway, `ScheduleBuilder`, `HistoricalPredictor` (`prior_weight = 3.0`), and Common Random Numbers (`orders`, `disruptions`, `preparation`).

| Parameter | Frozen Value |
|---|---|
| `predictor` | `"historical"` (`prior_weight = 3.0`) |
| `search_budget` (Primary deterministic Groups A–C) | `12` candidate evaluations / decision (`B3`, `B4`, `P1`) |
| `population_size` (GWO policies `B3`, `P1`) | `4` (`1` init + `2` synchronous GWO generations) |
| `local_search` (`B4`) | 3×3 Latin square `{relocation, insertion, swap} × {preparation, conveyor, joint}`, `dedup_retries = 6` |
| `planning_horizon_s` | `120.0 s` |
| `completion_rule` (outside planning horizon) | Deterministic `"fifo"` |
| `replan_s` | `15.0 s` (plus all 7 event-driven trigger families) |
| `commitment_s` | `2.0 s` |
| `time_limit_ms` (Groups A–C) | `None` (strictly deterministic & bit-for-bit replayable) |
| `time_limit_ms` (Group D sensitivity) | `60.0 ms` with `budget_cap = 48`, `population_size = 6`, sequential single-core |

---

## 3. Staged Non-Full-Factorial Scenario & Experiment Design

Rather than an unnecessary full-factorial grid across every capacity/load/interruption cross-product, the final evaluation uses **13 targeted scenarios** spanning all required operational regimes, verified by SHA-256 checksums in [`experiments/frozen_protocol.json`](../experiments/frozen_protocol.json):

| Group | Scenarios | Regime Role |
|---|---|---|
| Workload Ladder | `low_load`, `medium_load`, `near_capacity` | Low, medium, and near-capacity-limit utilization & queueing |
| Zone & Order Structure | `balanced`, `hot_zone`, `single_zone_orders`, `multi_zone` | Uniform vs. concentrated demand; single-zone vs. 4-zone consolidation sync (`H1`) |
| Capacity & Process Sensitivity | `limited_buffer`, `slow_packing` | Scarce local/consolidation slots (`1/zone`, `4` cons); slow single packing bottleneck |
| Uncertainty & Interruptions | `preparation_uncertainty`, `robot_failure`, `belt_stop`, `packing_outage` | High pick variance (`CV=0.8`) and all 3 mandatory equipment failure types (`H3`) |

### Planned Execution Groups (`2,700` Total Runs)

| Group | Scope | Runs | Execution Mode | Estimated Wall Time |
|---|---|---:|---|---:|
| **Group A — Primary Benchmark** | `13` scenarios × `5` policies (`B1–P1`, `replanning`) × `30` seeds (`1001..1030`), `algo=7`, `B=12`, `pop=4` | `1,950` | Deterministic (resumable, parallelizable) | `~144 min` (1-core) / `~18.0 min` (8-core) |
| **Group B — H3 Simple Repair** | `4` interruption/uncertainty scenarios × `P1` (`simple_repair`) × `30` seeds (`1001..1030`), `algo=7`, `B=12`, `pop=4` | `120` | Deterministic (resumable, parallelizable) | `~10.6 min` (1-core) / `~1.3 min` (8-core) |
| **Group C — Algorithm-Seed Stability** | `3` core scenarios (`medium_load`, `hot_zone`, `multi_zone`) × `3` search policies (`B3`, `B4`, `P1`) × `30` seeds × `2` extra seeds (`algo ∈ {19, 31}`) | `540` | Deterministic (resumable, parallelizable) | `~34 min` (1-core) / `~4.5 min` (8-core) |
| **Group D — Wall-Clock Sensitivity** | `3` core scenarios (`medium_load`, `multi_zone`, `belt_stop`) × `3` search policies (`B3`, `B4`, `P1`) × `10` seeds (`1001..1010`), `time_limit=60 ms`, `B=48`, `pop=6` | `90` | **Strictly sequential single-core** | `~3.8 min` (1-core) |
| **Total** | | **`2,700`** | | **`~192.4 min` CPU / `~27.6 min` wall** |

---

## 4. Mandatory Hypothesis Comparisons & Statistical Analysis Rules

For every scenario, paired external-seed comparisons will report **mean paired difference, median paired difference, 95% bootstrap confidence interval (`2,000` resamples), paired Wilcoxon signed-rank test p-value**, open-order/incomplete-pair counts, starvation indicators, wait breakdowns, utilization, and wall-clock compute times:

1. **H1 (Integrated vs. Conveyor-Only):** `P1` (`gwo_integrated`) minus `B3` (`gwo_conveyor`) across all 13 scenarios (especially `single_zone_orders` vs. `multi_zone`, `hot_zone`, `limited_buffer`, `near_capacity`).
2. **H2 (GWO vs. Local Search & Order-Oriented Rule):** `P1` (`gwo_integrated`) minus `B4` (`local_search`) and `P1` minus `B2` (`order_aware`), reporting both completion time and feasible candidate ratio under equal candidate budget (Group A) and equal wall-clock budget (Group D).
3. **H3 (State-Preserving Replanning vs. Simple Repair):** `P1` (`replanning`, Group A) minus `P1` (`simple_repair`, Group B) on `preparation_uncertainty`, `robot_failure`, `belt_stop`, and `packing_outage`, inspecting post-interruption completion time, tardiness, reservation delay accumulation, peak backlog, and recovery duration.
4. **Reference Baselines:** All methods (`B2`, `B3`, `B4`, `P1`) paired against `B1` (`fifo`).
5. **Unfinished Order Integrity:** Any run with `open_orders > 0` or `not_yet_arrived_orders > 0` is preserved explicitly and excluded only from conditional complete-pair completion deltas while reported prominently before any ranking.

---

## 5. Frozen Reproduction Commands (Do Not Run Until Final Benchmark Phase Is Authorized)

```bash
# Group A: Primary 30-seed comparative benchmark (1,950 runs)
apps/api/.venv/bin/python -m apps.runner batch --scenario all --policy all \
  --interruption-mode replanning --predictor historical \
  --seed 1001 --seeds 30 --algorithm-seed 7 --budget 12 --population-size 4 \
  --batch-dir experiments/results/final_v1_group_a

# Group B: Hypothesis H3 simple-repair runs (120 runs)
apps/api/.venv/bin/python -m apps.runner batch \
  --scenario preparation_uncertainty,robot_failure,belt_stop,packing_outage \
  --policy gwo_integrated --interruption-mode simple_repair --predictor historical \
  --seed 1001 --seeds 30 --algorithm-seed 7 --budget 12 --population-size 4 \
  --batch-dir experiments/results/final_v1_group_b

# Group C: Algorithm-seed stability repetitions (540 runs; run for algorithm-seed 19 and 31)
for ASEED in 19 31; do
  for POL in gwo_conveyor local_search gwo_integrated; do
    apps/api/.venv/bin/python -m apps.runner batch \
      --scenario medium_load,hot_zone,multi_zone --policy "$POL" \
      --interruption-mode replanning --predictor historical \
      --seed 1001 --seeds 30 --algorithm-seed "$ASEED" --budget 12 --population-size 4 \
      --batch-dir "experiments/results/final_v1_group_c_a${ASEED}_${POL}"
  done
done

# Group D: Uncontended single-core 60 ms wall-clock sensitivity (90 runs)
for POL in gwo_conveyor local_search gwo_integrated; do
  apps/api/.venv/bin/python -m apps.runner batch \
    --scenario medium_load,multi_zone,belt_stop --policy "$POL" \
    --interruption-mode replanning --predictor historical \
    --seed 1001 --seeds 10 --algorithm-seed 7 --budget 48 --population-size 6 \
    --time-limit-ms 60 \
    --batch-dir "experiments/results/final_v1_group_d_${POL}"
done
```

Any interrupted batch may be cleanly resumed with `--resume <batch-dir>`, and any deterministic run from Groups A–C can be verified bit-for-bit via `apps/api/.venv/bin/python -m apps.runner replay --manifest <run_dir>/run.json`.
