> **[HISTORICAL ARCHIVE — Source Revision `5538385` / Benchmark Core SHA-256 `d9585f789275bfc977a5911f0d85e8b367bf1a04663247487ca099a7b9955201`]**
> Preserved verbatim from the frozen 2,700-run benchmark revision for audit and reproducibility. Do not treat historical test counts in this archive as validation of post-refactoring architectural changes; see `docs/BENCHMARK_REPRODUCIBILITY.md` and `docs/PROPOSAL_TRACEABILITY.md` for current validation.

# WareTwin Final Experimental Results & Statistical Analysis Report

**Project Title:** Integrated Optimization of Order Preparation and Conveyor Flow in Multi-Zone Warehouses  
**Authors:** Tuana Harmankaya (2309111029), Ali Edip Mangtay (210911044)  
**Supervisor:** Assoc. Prof. Bahman Arasteh Abbasabad  
**Institution:** İstinye University, Department of Software Engineering  
**Protocol Version:** `1.0.0` ([`experiments/frozen_protocol.json`](../experiments/frozen_protocol.json), SHA-256 `57a7dd282d397e01a359e4371a3e9e70a46bd66353b12a1130c6ea00e2d742db`)  
**Completion Manifest:** [`docs/results/final_completion_manifest.json`](results/final_completion_manifest.json) (`status = COMPLETED_VERIFIED`)  
**Machine-Readable Analysis Artifact:** [`docs/results/final_analysis.json`](results/final_analysis.json)  
**Execution Date:** 2026-11-28 (`12:56:59Z` – `13:33:35Z`, total wall-clock `2,195.83 s` / `36.60 min`)

---

## 1. Executive Summary & Honest Hypothesis Verdicts

A pre-registered, strictly reproducible evaluation campaign of **2,700 independent simulation runs** was executed on reserved external scenario seeds (`1001..1030`, strictly disjoint from predictor calibration seeds `9001..9010` and pilot calibration seeds `8001..8005`) using the frozen hyperparameters from [`docs/FROZEN_PROTOCOL.md`](FROZEN_PROTOCOL.md) (`predictor = historical`, `search_budget = 12`, `gwo_population_size = 4`, `planning_horizon_s = 120.0`, `replan_s = 15.0`, `commitment_s = 2.0`).

- **Completion & Integrity:** **2,700 / 2,700 runs completed** (`0` failed, `0` pending, `0` verification errors). Every run passed per-tick physical invariant checking (`assert_invariants`) and SHA-256 artifact checksum verification (`verify_run_artifacts`). Across all 2,700 runs, **0 runs had unfinished or open orders** (`100.0%` cohort completion across all policies and regimes), eliminating completion-rate censoring bias from paired comparisons.
- **Core Scientific Conclusions (No Causal Claims or Universal Superiority):**

| Hypothesis | Predefined Comparison | Verdict | Empirical Basis (Holm–Bonferroni Adjusted Wilcoxon, α = 0.05) |
|---|---|---|---|
| **H1** | `P1` (Integrated GWO) vs. `B3` (GWO Conveyor-Only) | **Partially Supported** | Statistically significant reduction in mean completion time on **9 / 13 scenarios** (`0` degraded, `4` structural exact ties). Pooled paired `Δ = -1.84 s (-1.59%)`, 95% CI `[-2.21, -1.49] s`, `d_z = -0.496`, `p_raw = 3.96e-40` (`232` wins / `150` ties / `8` losses). Strongest gains occur under heavy workload & zone contention: **`near_capacity` `-11.73 s (-7.16%)` (30/30 wins)** and **`hot_zone` `-4.66 s (-4.04%)` (30/30 wins)**. |
| **H2 (vs. B4)** | `P1` (Integrated GWO) vs. `B4` (Integrated Local Search) | **Partially Supported** | Statistically significant advantage on **2 / 13 scenarios** after Holm correction (`near_capacity` **`-1.81 s / -1.18%`**, `p_holm = 0.0139`, `23/0/7`; `belt_stop` **`-0.28 s / -0.28%`**, `p_holm = 0.0035`, `18/11/1`), `0` degraded, `11` non-significant. Pooled `Δ = -0.23 s (-0.20%)`, `p_raw = 2.01e-8`. Both achieve **100.0% candidate feasibility** (`1.000`), while `B4` is `20.8%` faster per 12 candidates (`149.62 ms` vs. `188.88 ms`). Under an equal `60 ms` wall-clock cap (Group D), `P1` still matches or slightly edges out `B4` despite evaluating fewer candidates. |
| **H2 (vs. B2)** | `P1` (Integrated GWO) vs. `B2` (Order-Oriented Heuristic) | **Partially Supported** | Statistically significant reduction on **9 / 13 scenarios** (`0` degraded, `4` ties). Pooled `Δ = -1.50 s (-1.29%)`, 95% CI `[-1.85, -1.17] s`, `p_raw = 6.81e-36` (`213/167/10`), peaking at **`-11.88 s (-7.25%)` (30/30 wins)** on `near_capacity`. `B2` is a 0-rollout deterministic rule (`0.51 ms` vs. `188.88 ms` decision latency), so `P1`'s gain carries substantial compute overhead. |
| **H3** | `P1` (Full Replanning) vs. `P1` (Simple Repair) | **Unsupported** | **0 / 4** interruption/uncertainty scenarios achieve significance after Holm–Bonferroni correction (`preparation_uncertainty` nominal `Δ = -0.27 s (-0.34%)`, `p_raw = 0.0320`, `p_holm = 0.128`; `robot_failure` `-0.10 s`, `p_holm = 0.571`; `belt_stop` `-0.06 s`, `p_holm = 0.557`; `packing_outage` `0.00 s`, `p_holm = 1.0`). Pooled across 120 pairs, `Δ = -0.11 s (-0.11%)` (`p_raw = 0.0045`, `37/70/13`) comes at **`+19.01%` higher mean decision latency** (`149.95 ms` vs. `125.99 ms`) and `+8.5%` more plan/reservation churn. |

> **Critical Honest Trade-Off Identified:** Minimizing mean completion time (Proposal Equation 1, $J(X, t)$) without an explicit fairness or tail-latency penalty introduces a measurable **mean-vs-tail/starvation trade-off**: while `P1` lowers pooled mean completion time (`-1.84 s` vs. `B3`) and target-miss rate (`26.11%` vs. `27.51%`, `-5.06%` relative), it slightly raises pooled P95 completion time (`+2.22 s`, `183.21 s` vs. `180.99 s`) and increases order deferrals (`398` starved-criterion orders in `P1` vs. `120` in `B1` and `123` in `B3`, though all orders still complete within the drain window).

---

## 2. Campaign Execution, Environment Provenance & Data Integrity

| Property | Verified Value |
|---|---|
| Host Platform | `macOS-27.2.1-arm64-arm-64bit-Mach-O` (Apple Silicon ARM64, 12 logical CPUs, 36.0 GiB RAM) |
| Python Runtime | `CPython 3.14.6` |
| Core Source Hash (`core_source_sha256`) | `d9585f789275bfc977a5911f0d85e8b367bf1a04663247487ca099a7b9955201` (unchanged across all 2,700 runs) |
| Deterministic Workers (Groups A, B, C) | `10` parallel processes (`time_limit_ms = None`, fixed candidate budget `B = 12`) |
| Wall-Clock Sensitivity Workers (Group D) | `1` uncontended sequential core (`time_limit_ms = 60.0 ms`, `budget_cap = 48`, `pop = 6`) |
| Disjoint Seed Verification | Final `1001..1030` ∩ Pilot `8001..8005` = ∅ · Final `1001..1030` ∩ Predictor `9001..9010` = ∅ |

| Experiment Group | Scope | Planned | Completed | Verified SHA-256 | Failed | Runs w/ Open Orders | Elapsed (s) |
|---|---|---:|---:|---:|---:|---:|---:|
| **Group A (Primary Benchmark)** | 13 scenarios × 5 policies (`B1–P1`, `replanning`) × 30 seeds (`a=7`) | 1,950 | 1,950 | 1,950 | 0 | 0 | 1,373.85 |
| **Group B (H3 Simple Repair)** | 4 interruption/uncertainty scenarios × `P1` (`simple_repair`) × 30 seeds (`a=7`) | 120 | 120 | 120 | 0 | 0 | 90.38 |
| **Group C (Algorithm-Seed Stability)** | 3 regimes (`medium_load`, `hot_zone`, `multi_zone`) × (`B3, B4, P1`) × 30 seeds × `a∈{19,31}` | 540 | 540 | 540 | 0 | 0 | 496.23 |
| **Group D (60 ms Wall-Clock Cap)** | 3 regimes (`medium_load`, `multi_zone`, `belt_stop`) × (`B3, B4, P1`) × 10 seeds (`1001..1010`), 1 core | 90 | 90 | 90 | 0 | 0 | 235.33 |
| **Total Campaign** | **All Groups (A + B + C + D)** | **2,700** | **2,700** | **2,700** | **0** | **0** | **2,195.83** |

---

## 3. Statistical Methodology

All analyses are computed deterministically by [`experiments/analyze.py`](../experiments/analyze.py) (pure Python standard library, verified by `tests/test_statistical_analysis.py`):

1. **Paired External-Seed Differences:** Within every scenario and seed $s \in \{1001, \dots, 1030\}$, all policies receive identical Common Random Numbers (CRN) order arrivals, per-item processing realizations, and interruption timings. Paired differences are $\Delta_s = Y_{\text{treatment}, s} - Y_{\text{control}, s}$ (negative favors treatment for time/miss metrics; positive favors treatment for throughput).
2. **Effect Sizes & Explicit Percentage Denominators:** We report mean, median, and sample SD of $\Delta_s$; percentage differences explicitly divided by the **control mean** (`100 × mean(Δ) / mean(control)`); paired Cohen's $d_z = \bar{\Delta} / s_{\Delta}$; and rank-biserial correlation $r_{rb} = (W^+ - W^-) / (W^+ + W^-)$.
3. **Uncertainty & Hypothesis Testing:** 95% paired bootstrap confidence intervals (`2,000` resamples, deterministic seed `1729`), two-sided paired Wilcoxon signed-rank test (exact DP for untied $n \le 15$, tie- and continuity-corrected normal approximation otherwise), and **Holm–Bonferroni** step-down family-wise error correction across scenarios within each hypothesis family (`m = 13` for H1/H2, `m = 4` for H3).
4. **Strict Separation of Heuristic vs. Search Statistics:** Deterministic rules (`B1`, `B2`) evaluate `0` candidates and have `feasible_candidate_ratio = N/A`; search candidate statistics are reported exclusively for `B3`, `B4`, and `P1`.

---

## 4. Overall Performance Summary Across All 13 Operational Regimes (Group A)

### 4.1 Pooled Policy Overview (390 Runs per Policy; 100.0% Completion Rate)

| Policy | Type | Mean Comp. (s) | Median Comp. (s) | Mean P95 (s) | Target-Miss Rate | Throughput (ord/sim-h) | Open Orders | Mean Decision (ms) | Mean Evals / Run | Feasible Ratio |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **B1 (`fifo`)** | Deterministic Rule | 116.30 | 95.60 | 181.02 | 27.56% | 237.5 | 0 | 0.52 | 0.0 (N/A) | N/A |
| **B2 (`order_aware`)** | Deterministic Rule | 115.90 | 95.71 | 181.56 | 27.50% | 237.5 | 0 | 0.51 | 0.0 (N/A) | N/A |
| **B3 (`gwo_conveyor`)** | Search (Conveyor Only) | 116.25 | 95.27 | 180.99 | 27.51% | 237.5 | 0 | 187.65 | 613.5 | 100.0% |
| **B4 (`local_search`)** | Search (Integrated) | 114.64 | 94.04 | 183.00 | 26.08% | 238.7 | 0 | 149.62 | 614.9 | 100.0% |
| **P1 (`gwo_integrated`)** | Search (Integrated) | **114.41** | **93.73** | 183.21 | 26.11% | **239.0** | 0 | 188.88 | 614.3 | 100.0% |

Pooled paired differences vs. `B1 (fifo)` on `mean_completion_s`: `B2` `-0.40 s (-0.34%, p = 3.58e-15)`, `B3` `-0.05 s (-0.04%, p = 3.60e-10)`, `B4` `-1.66 s (-1.43%, p = 8.86e-40)`, and `P1` `-1.89 s (-1.63%, p = 5.35e-41)`. Notably, optimizing **conveyor entry alone (`B3`)** yields almost zero improvement over FIFO (`-0.05 s`), whereas **jointly optimizing preparation and conveyor priorities (`B4` and `P1`)** produces almost the entire reduction.

### 4.2 Per-Scenario Mean Completion Time, P95, and Target-Miss Rate (30 Seeds / Scenario)

| Scenario | Regime Group | B1 FIFO | B2 Order-Aware | B3 GWO-Conv | B4 Local Search | P1 Int. GWO | P1 Simple Repair (H3) |
|---|---|---:|---:|---:|---:|---:|---:|
| `low_load` | Workload | 56.21 s (70.3 / 0.0%) | 56.21 s (70.3 / 0.0%) | 56.21 s (70.3 / 0.0%) | 56.21 s (70.3 / 0.0%) | 56.21 s (70.3 / 0.0%) | — |
| `medium_load` | Workload | 70.07 s (101.3 / 0.2%) | 69.79 s (102.5 / 0.2%) | 70.05 s (101.3 / 0.2%) | 69.17 s (103.5 / 0.6%) | **69.13 s** (105.6 / 0.2%) | — |
| `near_capacity` | Workload | 163.81 s (277.4 / 56.2%) | 163.81 s (277.4 / 56.2%) | 163.66 s (277.0 / 56.0%) | 153.74 s (279.7 / 48.7%) | **151.93 s** (275.9 / 49.0%) | — |
| `balanced` | Structure | 67.34 s (92.0 / 0.0%) | 66.98 s (93.6 / 0.0%) | 67.33 s (92.0 / 0.0%) | 66.80 s (93.8 / 0.0%) | **66.71 s** (94.7 / 0.0%) | — |
| `hot_zone` | Structure | 115.23 s (170.8 / 43.3%) | 112.73 s (173.3 / 40.0%) | 115.23 s (170.8 / 43.3%) | 110.60 s (175.6 / 37.2%) | **110.57 s** (177.1 / 36.7%) | — |
| `single_zone_orders` | Structure | 52.67 s (72.6 / 0.0%) | 52.67 s (72.6 / 0.0%) | 52.67 s (72.6 / 0.0%) | 52.67 s (72.6 / 0.0%) | 52.67 s (72.6 / 0.0%) | — |
| `multi_zone` | Structure | 109.90 s (161.5 / 40.0%) | 109.90 s (161.5 / 40.0%) | 109.90 s (161.5 / 40.0%) | 109.90 s (161.5 / 40.0%) | 109.90 s (161.5 / 40.0%) | — |
| `limited_buffer` | Capacity | 335.75 s (599.0 / 90.0%) | 335.75 s (599.0 / 90.0%) | 335.75 s (599.0 / 90.0%) | 335.75 s (599.0 / 90.0%) | 335.75 s (599.0 / 90.0%) | — |
| `slow_packing` | Capacity | 156.74 s (260.6 / 37.8%) | 156.11 s (261.9 / 37.8%) | 156.73 s (260.6 / 38.1%) | 155.75 s (264.2 / 36.1%) | **155.70 s** (265.4 / 36.7%) | — |
| `preparation_uncertainty` | Disrupt. | 80.62 s (122.4 / 8.3%) | 80.49 s (122.2 / 9.4%) | 80.52 s (122.3 / 8.3%) | 79.57 s (125.3 / 6.9%) | **79.14 s** (124.8 / 7.5%) | 79.41 s (125.5 / 8.9%) |
| `robot_failure` | Disrupt. | 81.93 s (121.5 / 6.9%) | 81.15 s (122.3 / 8.3%) | 81.90 s (121.5 / 6.9%) | 80.30 s (126.6 / 7.8%) | **80.10 s** (125.2 / 8.1%) | 80.21 s (125.8 / 7.8%) |
| `belt_stop` | Disrupt. | 98.62 s (137.3 / 20.3%) | 98.39 s (137.1 / 21.9%) | 98.35 s (137.4 / 19.7%) | 97.39 s (137.1 / 19.2%) | **97.11 s** (140.3 / 18.3%) | 97.17 s (140.9 / 18.1%) |
| `packing_outage` | Disrupt. | 123.00 s (166.6 / 55.3%) | 122.73 s (166.6 / 53.6%) | 122.97 s (166.7 / 55.0%) | 122.47 s (169.8 / 52.5%) | **122.37 s** (169.2 / 53.1%) | **122.37 s** (169.2 / 53.1%) |

*(Cells display `Mean (P95 / Target-Miss %)` across 30 paired seeds.)*

![Figure 1 — Mean Order Completion Time Comparison](results/figures/01_completion_time_comparison.svg)

![Figure 2 — P95 Order Completion Time Comparison](results/figures/02_p95_completion_time.svg)

![Figure 3 — Throughput Comparison](results/figures/03_throughput_comparison.svg)

![Figure 4 — Target-Miss Rate Comparison](results/figures/04_target_miss_rate.svg)

---

## 5. Hypothesis Evaluation

### 5.1 Hypothesis H1 — Contribution of Joint Preparation Optimization (`P1` vs. `B3`)

**Classification:** **Partially Supported** (`9 / 13` scenarios significantly improved after Holm–Bonferroni correction; `0` degraded; `4` structural exact ties).

| Scenario | B3 Mean (s) | P1 Mean (s) | Paired Δ (s) | % Δ (of B3 Mean) | 95% Bootstrap CI (s) | Cohen's $d_z$ | Wilcoxon $p_{\text{raw}}$ | Wilcoxon $p_{\text{Holm}}$ | Wins / Ties / Losses |
|---|---:|---:|---:|---:|---|---:|---:|---:|---:|
| `near_capacity` | 163.66 | 151.93 | **-11.73** | **-7.16%** | `[-14.15, -9.60]` | -1.91 | 1.83e-6 | **2.37e-5** | 30 / 0 / 0 |
| `hot_zone` | 115.23 | 110.57 | **-4.66** | **-4.04%** | `[-5.67, -3.68]` | -1.57 | 1.82e-6 | **2.37e-5** | 30 / 0 / 0 |
| `robot_failure` | 81.90 | 80.10 | **-1.79** | **-2.19%** | `[-2.39, -1.27]` | -1.14 | 4.46e-6 | **4.46e-5** | 27 / 2 / 1 |
| `preparation_uncertainty` | 80.52 | 79.14 | **-1.37** | **-1.71%** | `[-1.95, -0.88]` | -0.90 | 1.04e-5 | **9.29e-5** | 25 / 3 / 2 |
| `belt_stop` | 98.35 | 97.11 | **-1.24** | **-1.26%** | `[-1.74, -0.80]` | -0.93 | 1.03e-5 | **9.29e-5** | 25 / 3 / 2 |
| `slow_packing` | 156.73 | 155.70 | **-1.03** | **-0.66%** | `[-1.40, -0.69]` | -1.01 | 2.78e-5 | **1.95e-4** | 23 / 7 / 0 |
| `medium_load` | 70.05 | 69.13 | **-0.92** | **-1.32%** | `[-1.33, -0.59]` | -0.90 | 5.94e-5 | **3.56e-4** | 23 / 6 / 1 |
| `balanced` | 67.33 | 66.71 | **-0.62** | **-0.92%** | `[-0.97, -0.32]` | -0.67 | 1.75e-4 | **8.74e-4** | 20 / 8 / 2 |
| `packing_outage` | 122.97 | 122.37 | **-0.60** | **-0.49%** | `[-0.91, -0.38]` | -0.81 | 2.60e-6 | **2.86e-5** | 29 / 1 / 0 |
| `low_load` | 56.21 | 56.21 | 0.00 | 0.00% | `[0.00, 0.00]` | 0.00 | 1.000 | 1.000 | 0 / 30 / 0 |
| `single_zone_orders` | 52.67 | 52.67 | 0.00 | 0.00% | `[0.00, 0.00]` | 0.00 | 1.000 | 1.000 | 0 / 30 / 0 |
| `multi_zone` | 109.90 | 109.90 | 0.00 | 0.00% | `[0.00, 0.00]` | 0.00 | 1.000 | 1.000 | 0 / 30 / 0 |
| `limited_buffer` | 335.75 | 335.75 | 0.00 | 0.00% | `[0.00, 0.00]` | 0.00 | 1.000 | 1.000 | 0 / 30 / 0 |
| **Pooled (390 pairs)** | **116.25** | **114.41** | **-1.84** | **-1.59%** | **`[-2.21, -1.49]`** | **-0.496** | **3.96e-40** | — | **232 / 150 / 8** |

**Mechanistic Explanation of the 4 Exact Ties:**
- In `low_load` and `single_zone_orders`, inter-arrival gaps exceed robot service time, so zero queueing contention occurs and every policy dispatches tasks immediately upon arrival.
- In `multi_zone` and `limited_buffer`, every order has identical symmetric 4-zone structure (`[Z1, Z2, Z3, Z4]`) with fixed deterministic durations (`preparation_cv = 0.0`), and atomic whole-order admission / single-slot local buffers strictly serialize order admission; hence reordering symmetric identical orders leaves aggregate mean completion invariant.
- Whenever heterogeneous order sizes, uneven zone load (`hot_zone`), heavy workload (`near_capacity`), or stochastic/disrupted timing break symmetry, joint preparation + conveyor optimization (`P1`) consistently outperforms conveyor-only planning (`B3`), reducing consolidation synchronization wait (`-0.29 s`, `p = 1.36e-8`), target-miss rate (`-1.40 pp` / `-5.06%` relative, `p = 1.23e-6`), and lifting throughput (`+1.44` orders/sim-h, `p = 1.60e-4`).

### 5.2 Hypothesis H2 — Integrated GWO (`P1`) vs. Integrated Local Search (`B4`) and Order-Oriented Rule (`B2`)

**Classification:** **Partially Supported** against both comparators (`2 / 13` Holm-significant vs. `B4`; `9 / 13` Holm-significant vs. `B2`; `0` degraded against either).

- **P1 vs. B4 (Equal Candidate Budget `B = 12`):**
  - Pooled across 390 paired seeds: `P1 = 114.41 s` vs. `B4 = 114.64 s`, `Δ = -0.23 s (-0.20%)`, 95% CI `[-0.33, -0.14] s`, `d_z = -0.235`, `p_raw = 2.01e-8` (`103` wins / `257` ties / `30` losses).
  - Holm-significant regimes: `near_capacity` (`-1.81 s / -1.18%`, CI `[-2.73, -0.94]`, `d_z = -0.72`, `p_holm = 0.0139`, `23/0/7`) and `belt_stop` (`-0.28 s / -0.28%`, CI `[-0.44, -0.14]`, `d_z = -0.65`, `p_holm = 0.0035`, `18/11/1`).
  - Nominally improved (`p_raw < 0.05`) but non-significant after Holm correction: `preparation_uncertainty` (`-0.43 s`, `p_raw = 0.0074`, `p_holm = 0.0739`), `packing_outage` (`-0.11 s`, `p_raw = 0.0056`, `p_holm = 0.0616`), and `robot_failure` (`-0.20 s`, `p_raw = 0.0414`, `p_holm = 0.372`).
  - **Feasibility & Compute Parity:** Because both `P1` and `B4` decode candidates through the identical constraint-enforcing `ScheduleBuilder`, both achieve **100.0% physical candidate feasibility** (`feasible_candidate_ratio = 1.000`, `0` fallbacks). However, `P1` costs `+26.24%` more decision wall-clock time (`188.88 ms` vs. `149.62 ms`) at equal `B = 12` because single-move local-search neighbors hit the equivalent-rollout cache more frequently than global GWO continuous updates.
- **P1 vs. B2 (Search Optimizer vs. Deterministic Heuristic):**
  - Pooled across 390 paired seeds: `P1 = 114.41 s` vs. `B2 = 115.90 s`, `Δ = -1.50 s (-1.29%)`, 95% CI `[-1.85, -1.17] s`, `p_raw = 6.81e-36` (`213/167/10`), significant on the exact same 9 regimes as H1 (`near_capacity` **`-11.88 s / -7.25%`**, `30/30` wins; `hot_zone` **`-2.16 s / -1.92%`**, `25/4/1`).
  - `B2` requires only `0.51 ms` per decision (zero rollouts) vs. `188.88 ms` for `P1`, making `B2` an attractive low-latency fallback under light loads where `P1`'s advantage is `< 1 s`.

### 5.3 Hypothesis H3 — Full Rolling-Horizon Replanning vs. Simple Repair (`P1`)

**Classification:** **Unsupported** (`0 / 4` scenarios significant after Holm–Bonferroni correction).

| Scenario | Simple Repair Mean (s) | Full Replan Mean (s) | Paired Δ (s) | % Δ | 95% Bootstrap CI (s) | $d_z$ | $p_{\text{raw}}$ | $p_{\text{Holm}}$ | W / T / L |
|---|---:|---:|---:|---:|---|---:|---:|---:|---:|
| `preparation_uncertainty` | 79.41 | 79.14 | -0.27 | -0.34% | `[-0.56, -0.03]` | -0.36 | 0.0320 | 0.128 | 19 / 6 / 5 |
| `robot_failure` | 80.21 | 80.10 | -0.10 | -0.13% | `[-0.30, +0.04]` | -0.22 | 0.2853 | 0.571 | 8 / 19 / 3 |
| `belt_stop` | 97.17 | 97.11 | -0.06 | -0.06% | `[-0.15, +0.03]` | -0.23 | 0.1858 | 0.557 | 9 / 16 / 5 |
| `packing_outage` | 122.37 | 122.37 | -0.00 | -0.00% | `[-0.01, 0.00]` | -0.18 | 1.0000 | 1.000 | 1 / 29 / 0 |
| **Pooled (120 pairs)** | **94.79** | **94.68** | **-0.11** | **-0.11%** | **`[-0.19, -0.03]`** | **-0.233** | **0.0045** | — | **37 / 70 / 13** |

**Pooled H3 Recovery & Stability Diagnostics (120 Paired Seeds):**
- `post_interruption_mean_completion_s`: `100.40 s` (replan) vs. `100.46 s` (simple repair), `Δ = -0.06 s (-0.06%, p = 0.055)`.
- `post_interruption_reservation_delay_s`: `50.74 s` vs. `49.91 s`, `Δ = +0.83 s (+1.65%, p = 0.519)`.
- `mean_recovery_duration_s`: `152.52 s` vs. `152.87 s`, `Δ = -0.34 s (-0.23%, p = 0.494)`.
- `mean_backlog_clearance_s`: `31.86 s` vs. `31.99 s`, `Δ = -0.14 s (-0.43%, p = 0.345)`.
- `reservation_revisions`: `8.14` vs. `7.50` (`+8.56%, p = 0.014`); `plan_changes`: `3.53` vs. `3.25` (`+8.46%, p = 0.015`).
- `mean_decision_ms`: **`149.95 ms` vs. `125.99 ms` (`+23.96 ms / +19.01%, p = 2.38e-21`)**.

**Interpretation:** Outside explicit interruption events, both H3 modes execute identical periodic (`15 s`) and new-order rolling-horizon GWO planning. Consequently, when a bounded single-resource disruption occurs, the existing priority plan is already near-optimal, and physically shifting invalidated reservations (`simple_repair`) achieves `99.89%` of full replanning's operational speed while cutting decision latency by `16.0%` and reducing plan churn. Stronger H3 separation would likely require prolonged, multi-resource, or asymmetric cascading outages where global re-prioritization across zones becomes essential.

![Figure 8 — Paired Improvement Distributions & 95% Bootstrap CIs](results/figures/08_paired_improvement_distributions.svg)

![Figure 9 — Interruption Recovery Timelines (H3)](results/figures/09_interruption_recovery_timelines.svg)

---

## 6. Buffer Dynamics, GWO Convergence, Compute Sensitivity, Stability & Starvation

### 6.1 Buffer Occupancy Dynamics & GWO Convergence

![Figure 5 — Buffer Occupancy Over Time (Reserved vs Actual)](results/figures/05_buffer_occupancy_over_time.svg)

![Figure 6 — GWO Optimization Convergence Across Generations](results/figures/06_optimization_convergence.svg)

### 6.2 Computational Cost vs. Quality & Wall-Clock Sensitivity (Group D — 60 ms Single-Core Cap)

Under uncontended single-core execution with `time_limit_ms = 60.0 ms`, `budget_cap = 48`, `pop = 6` across seeds `1001..1010` (`90` runs, `0` fallbacks, `0` open orders):

| Scenario | Policy | 60 ms Mean Comp. (s) | Matched B=12 Mean (s) | 60 ms Mean Decision (ms) | 60 ms Mean Evals | Timeouts |
|---|---|---:|---:|---:|---:|---:|
| `medium_load` | B3 (`gwo_conveyor`) | 68.94 | 68.94 | 42.4 | 1,155 | 375 |
| `medium_load` | B4 (`local_search`) | 68.13 | 68.03 | 41.3 | **1,490** | 354 |
| `medium_load` | **P1 (`gwo_integrated`)** | **67.93** | **67.94** | 42.6 | 1,141 | 378 |
| `multi_zone` | B3 / B4 / P1 | 109.90 / 109.90 / 109.90 | 109.90 / 109.90 / 109.90 | 51.2 / 51.5 / 51.8 | 582 / 710 / 557 | 450 / 444 / 460 |
| `belt_stop` | B3 (`gwo_conveyor`) | 102.46 | 102.47 | 43.7 | 946 | 355 |
| `belt_stop` | B4 (`local_search`) | 101.71 | 101.20 | 43.6 | **1,111** | 345 |
| `belt_stop` | **P1 (`gwo_integrated`)** | **101.43** | **100.79** | 44.0 | 927 | 359 |

Even though `B4` completes `20%–31%` more candidate evaluations within the exact same `60 ms` wall-clock cap, `P1` maintains lower mean completion time than both `B3` (`medium_load` `-1.01 s`, `p = 0.0298`; `belt_stop` `-1.03 s`, `p = 0.084`) and `B4` (`medium_load` `-0.20 s`, `p = 0.0625`; `belt_stop` `-0.28 s`, `p = 0.156`).

![Figure 7 — Computational Cost vs Decision Quality & Wall-Clock Sensitivity](results/figures/07_compute_cost_vs_quality.svg)

### 6.3 Algorithm-Seed Stability (Group C — `a ∈ {7, 19, 31}`)

Across 3 independent internal algorithm seeds (`7`, `19`, `31`) paired across 30 external seeds on `medium_load`, `hot_zone`, and `multi_zone` (`810` paired evaluations including Group A `a = 7`):

| Scenario | Policy | Mean (`a=7`) | Mean (`a=19`) | Mean (`a=31`) | Within-Seed Algo SD (s) | External-Seed SD (s) | Algo / External SD Ratio |
|---|---|---:|---:|---:|---:|---:|---:|
| `medium_load` | B3 (`gwo_conveyor`) | 70.05 | 70.06 | 70.05 | 0.003 | 5.97 | 0.05% |
| `medium_load` | B4 (`local_search`) | 69.17 | 69.18 | 69.25 | 0.122 | 5.72 | 2.13% |
| `medium_load` | P1 (`gwo_integrated`) | 69.13 | 69.07 | 69.06 | 0.072 | 5.67 | **1.27%** |
| `hot_zone` | B3 (`gwo_conveyor`) | 115.23 | 115.23 | 115.23 | 0.000 | 15.64 | 0.00% |
| `hot_zone` | B4 (`local_search`) | 110.60 | 110.72 | 110.53 | 0.546 | 14.69 | 3.72% |
| `hot_zone` | P1 (`gwo_integrated`) | 110.57 | 110.15 | 110.14 | 0.470 | 14.68 | **3.20%** |
| `multi_zone` | B3 / B4 / P1 | 109.90 | 109.90 | 109.90 | 0.000 | 0.00 | 0.00% |

Internal stochastic variance is `< 3.8%` of external scenario variance in every regime, and H1 (`P1 vs. B3`) yields nearly identical significant gains on all three algorithm seeds (`medium_load`: `-0.92 s`, `-0.99 s`, `-1.00 s`; `hot_zone`: `-4.66 s`, `-5.08 s`, `-5.09 s`). Notably, on `a = 19` and `a = 31`, `P1` also beats `B4` nominally on `medium_load` (`-0.11 s`, `p = 0.041`; `-0.20 s`, `p = 0.010`) and on `hot_zone` (`a = 19`: `-0.57 s`, `p = 0.026`).

![Figure 10 — Workload, Structure, Capacity & Algorithm-Seed Sensitivity](results/figures/10_workload_capacity_sensitivity.svg)

### 6.4 Worst-Case Tail Behavior, Unfinished Orders & Starvation Audit

| Policy | Unfinished Runs (of 390) | Open Orders | Starved-Criterion Orders | Runs w/ Starvation | Mean Starvation Wait Ratio | Max Deferrals | Worst P95 / Max Order Wait (s) |
|---|---:|---:|---:|---:|---:|---:|---|
| B1 (`fifo`) | 0 | 0 | 120 | 68 | 1.506× | 9 | 599.0 s (`limited_buffer` #1001) |
| B2 (`order_aware`) | 0 | 0 | 172 | 93 | 1.527× | 9 | 599.0 s (`limited_buffer` #1001) |
| B3 (`gwo_conveyor`) | 0 | 0 | 123 | 70 | 1.506× | 9 | 599.0 s (`limited_buffer` #1001) |
| B4 (`local_search`) | 0 | 0 | 342 | 146 | 1.568× | 15 | 599.0 s (`limited_buffer` #1001) |
| P1 (`gwo_integrated`) | 0 | 0 | 398 | 156 | 1.580× | 24 | 599.0 s (`limited_buffer` #1001) |

Because `P1` and `B4` optimize mean flow time ($J(X, t)$) without an age/tardiness weight, they frequently advance smaller orders ahead of large multi-zone orders when consolidation or robot resources are congested. While this cuts mean completion time by up to `7.2%` and reduces overall target-miss rate (`26.11%` vs. `27.56%` for FIFO), it increases deferral counts (`max_deferral_count = 24` vs. `9`) and pooled P95 latency (`+2.22 s`). Adding a weighted due-date/age penalty to Equation 1 is a concrete, evidence-backed recommendation for future work.

---

## 7. Threats to Validity, Limitations & Reproduction Commands

1. **Synthetic Scenario Scope:** Results characterize the modeled 4-zone discrete-time warehouse physics (dedicated robot service lanes, one-directional shared belt, atomic whole-order consolidation, stationary lognormal pick deviations). Generalization to arbitrary physical layouts, multi-robot aisle congestion, or non-stationary industrial order streams cannot be assumed without external validation.
2. **Symmetric-Scenario Degeneracy:** Two benchmark scenarios (`multi_zone` and `limited_buffer`) use identical 4-zone deterministic orders (`preparation_cv = 0.0`), leaving zero reordering advantage for any optimizer (`0.00 s` spread across all 5 policies). Heterogeneous-order variants should be prioritized in follow-on studies.
3. **Host-Specific Wall-Clock Sensitivity:** Group D (`60 ms` single-core deadline) depends on CPU single-thread throughput (`Apple Silicon ARM64`, Python `3.14.6`); deterministic fixed-budget Groups A–C remain hardware-independent.
4. **Full Reproduction Commands:**
   ```bash
   # Re-run the entire 2,700-run frozen campaign (resumable)
   PYTHONPATH=packages apps/api/.venv/bin/python experiments/run_frozen_campaign.py --campaign-dir experiments/results/final_v1 --workers 10

   # Regenerate docs/results/final_analysis.json
   PYTHONPATH=packages apps/api/.venv/bin/python experiments/analyze.py --campaign experiments/results/final_v1 --out docs/results/final_analysis.json

   # Regenerate all 10 publication-quality vector SVG figures
   PYTHONPATH=packages apps/api/.venv/bin/python experiments/generate_figures.py --analysis docs/results/final_analysis.json --campaign experiments/results/final_v1 --out-dir docs/results/figures
   ```
