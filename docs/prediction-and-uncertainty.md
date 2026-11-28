# Duration Prediction & Uncertainty Modeling

**Module:** `packages/warehouse_core/prediction/` (`duration.py`, `metrics.py`, `__init__.py`)  
**Uncertainty Generation:** `packages/warehouse_core/simulation/scenario.py`, `packages/warehouse_core/simulation/engine.py`  
**Calibration Suite:** `experiments/calibration/*.json`, `experiments/evaluate_predictors.py`  
**Proposal Alignment:** `Project+Proposal.pdf` Sections 1.3, 4.2, 4.5, 4.6, 4.7

---

## 1. Architectural Separation From Optimization

Duration prediction is strictly separated from optimization and decision policies:

- `packages/warehouse_core/prediction/` has **zero imports** from `optimization/`, `policies/`, `coordination/`, FastAPI, or external ML libraries.
- All five experimental policies (`B1` FIFO, `B2` Order-Oriented, `B3` GWO Conveyor-Only, `B4` Integrated Local Search, `P1` Integrated GWO) and both interruption modes (`replanning`, `simple_repair`) read identical duration predictions through the shared `DurationPredictor` protocol (`engine.predictor`).
- Optimization never observes actual future pick durations, hidden zone pick-time scales, future order arrivals, or unstarted interruptions.

---

## 2. Physical Duration Model (`PhysicalPredictor`)

`PhysicalPredictor` (`name = "physical"`) computes deterministic stage durations purely from observable layout geometry, speeds, and nominal process configuration in `Config` (`packages/warehouse_core/domain/config.py`). It **never** adapts its parameters from realized execution observations, though it still records pre-start vs. realized prediction errors for empirical comparison.

With simulation timestep $\Delta t = \text{tick\_s}$ and ceiling quantization onto the discrete execution grid:

$$Q(x) = \max\!\left(\Delta t,\; \left\lceil \frac{x - 10^{-9}}{\Delta t} \right\rceil \Delta t\right)$$

each operational stage estimate is defined as:

| Stage | Method | Formula |
|---|---|---|
| Robot travel to shelf | `travel_to_pick_seconds(z, d_0, c)` | $\max(0,\; d_z - d_0) / v_{\text{robot}}$ |
| Shelf pick | `pick_seconds(z, c)` | $t_{\text{pick}}$ (nominal `config.pick_s`) |
| Loaded carry to local buffer | `carry_seconds(z, c)` | $d_z / v_{\text{robot}}$ |
| Local drop | `drop_seconds(z, c)` | $t_{\text{drop}}$ (nominal `config.drop_s`) |
| Full task preparation | `preparation_seconds(z, d_0, c)` | $Q(\Delta t) + Q(t_{\text{travel}}) + Q(t_{\text{pick}}) + Q(t_{\text{carry}}) + Q(t_{\text{drop}})$ |
| Conveyor transit | `conveyor_seconds(z, c)` | $Q\!\left((L_{\text{belt}} - e_z) / v_{\text{belt}}\right)$ |
| Complete-order packing | `packing_seconds(k, c)` | $Q\!\left(t_{\text{pack,base}} + k \cdot t_{\text{pack,item}}\right)$ |

Under deterministic execution (`preparation_cv = 0.0`, no zone drift, no unplanned interruptions), `PhysicalPredictor` achieves exact `0.0 s` MAE and `0.0 s` RMSE across all four stages (`pick`, `preparation`, `conveyor`, `packing`), verified in `tests/test_prediction_uncertainty.py`.

---

## 3. Online Historical Observed-Duration Estimator (`HistoricalPredictor`)

`HistoricalPredictor` (`name = "historical"`, default `prior_weight = 3.0`) inherits the exact physical geometry formulas for travel, carry, drop, conveyor transit, and packing, and replaces the shelf-pick duration estimate with an online Bayesian-shrunk per-zone empirical mean:

$$\hat{t}_{\text{pick}}(z; n_z) = \frac{\sum_{i=1}^{n_z} y_{z,i} + w_0 \cdot t_{\text{pick,nominal}}}{n_z + w_0}, \qquad w_0 = \text{prior\_weight} \ge 0$$

Key scientific properties:

1. **Cold-start consistency:** At $n_z = 0$ observations, $\hat{t}_{\text{pick}}(z; 0) = t_{\text{pick,nominal}}$, matching `PhysicalPredictor` identically.
2. **Real-execution-only updates:** `observe_pick()` is invoked in `resources/robots.py:advance_robots()` **only** when a real `PICKING` phase completes and `not engine.evaluation_mode`. Candidate rollouts inside `CandidateEvaluator` never call `observe_*` and never mutate `engine.predictor`.
3. **Zero in-sample leakage:** Pre-start predictions are cached when `PICKING` begins (`engine._predicted_pick_s[task.id]`). When the pick finishes, `observe_pick()` logs the prediction error against that pre-start prediction **before** adding the realized observation $y_{z,i}$ into `samples[z]`.
4. **Outage-excluded pick timing vs. lead-time preparation timing:** While a robot is `FAILED`, `advance_robots()` shifts `phase_started_s += dt`, so `observe_pick()` measures pure active picking duration (uncontaminated by unplanned robot downtime). By contrast, `observe_preparation()` records end-to-end wall-clock duration `engine.now - task.started_s`, so preparation MAE/RMSE transparently captures both pick variance and unplanned mid-task robot interruptions.

---

## 4. Uncertainty Modeling & Common Random Numbers (CRN)

External scenario uncertainty is strictly separated from internal algorithm randomness (`algorithm_seed`) via SHA-256 derived streams (`packages/warehouse_core/simulation/scenario.py:stream_seed`):

| Stream | Purpose | Policy Independence |
|---|---|---|
| `stream_seeds["orders"]` | Demand generation (item counts, zones, arrival/due times) | Identical across all policies and `algorithm_seed` values |
| `stream_seeds["disruptions"]` | Incident jitter (`BELT_STOP`, `ROBOT_FAILURE`, `PACKING_FAILURE`) and optional CRN `robot_availability` failure arrivals/durations | Identical across all policies and `algorithm_seed` values |
| `stream_seeds["preparation"]` | Per-item realized pick duration | Keyed by `SHA-256(f"{stream_seeds['preparation']}:{item_id}")`, independent of task dispatch order, robot assignment, policy, or `algorithm_seed` |

### 4.1 Configurable Uncertainty Mechanisms

1. **Preparation-time deviations (`Config.preparation_cv`):** Realized continuous pick durations follow a unit-mean lognormal multiplier:
   $$X_{\text{item}} = t_{\text{pick}} \cdot s_z \cdot \operatorname{LogNormal}\!\left(-\frac{\sigma^2}{2},\; \sigma\right), \qquad \sigma = \sqrt{\ln(1 + \text{CV}^2)}$$
   where $s_z = \text{zone\_pick\_scales.get}(z, 1.0)$ is an optional hidden per-zone scale factor (default `1.0`). Realized discrete pick execution quantizes $X_{\text{item}}$ onto the `tick_s` grid via `quantize(X, config)`.
2. **Robot availability uncertainty (`Scenario.robot_availability`):** Optional scenario block generating CRN `ROBOT_FAILURE` outages on `stream_seeds["disruptions"]`, supporting either a per-robot Poisson failure rate (`failure_rate_per_robot_hr`, capped by `max_events`) or a fixed count of CRN-sampled outages within `[start_after_s, end_before_s]` with durations in `[min_duration_s, max_duration_s]`.
3. **Explicit resource interruptions (`Scenario.incidents`):** Configurable `ROBOT_FAILURE`, `BELT_STOP`, and `PACKING_FAILURE` events with optional `jitter_s`.

### 4.2 Zero-Leakage Guarantee

`CandidateEvaluator.__init__()` strips `orders=()`, `incidents=()`, `stream_seeds={}`, and `zone_pick_scales={}` from the evaluation snapshot, replaces hidden in-progress `PICKING` (or `FAILED` during `PICKING`) `remaining_s` with `predictor.pick_seconds()`, and executes with `evaluation_mode = True` so `engine.pick_duration()` always returns `predictor.pick_seconds()`. Live `snapshot()` likewise strips `robot.remaining_s`.

---

## 5. Prediction Error Metrics (`PredictionErrorTracker`)

For every real completed operation across `pick`, `preparation`, `conveyor`, and `packing`, `packages/warehouse_core/prediction/metrics.py` records $(\hat{y}_i, y_i)$ pairs and computes:

- $\text{MAE} = \frac{1}{N} \sum_{i=1}^N |\hat{y}_i - y_i|$
- $\text{RMSE} = \sqrt{\frac{1}{N} \sum_{i=1}^N (\hat{y}_i - y_i)^2}$
- $\text{Bias} = \frac{1}{N} \sum_{i=1}^N (\hat{y}_i - y_i)$ (negative indicates systematic underestimation)
- $\text{MaxAbsError} = \max_i |\hat{y}_i - y_i|$, $\text{P95AbsError}$ (nearest-rank 95th percentile)
- $\text{MAPE} = \frac{1}{N} \sum_{i: y_i > 0} |\hat{y}_i - y_i| / y_i$
- `mean_predicted_s` and `mean_actual_s`

Summaries are grouped into `overall`, `by_stage` (`pick`, `preparation`, `conveyor`, `packing`), and `pick_by_zone`, exposed in `Recorder.metrics()`, `metrics.json`, `summary.csv` (`pick_mae_s`, `pick_rmse_s`, `preparation_mae_s`, `preparation_rmse_s`), and live snapshots.

---

## 6. Calibration Evaluation: `PhysicalPredictor` vs. `HistoricalPredictor`

### 6.1 Separate Calibration Scenarios & Disjoint Seeds

To avoid any calibration-to-test leakage, calibration scenarios live separately under `experiments/calibration/` (disjoint from `experiments/scenarios/`) and use disjoint external seeds `9001..9010`:

- `cal_unbiased_uncertainty.json`: `preparation_cv = 0.50`, no zone drift (`zone_pick_scales = {}`), 20 orders, CRN robot availability failures (`18/robot-hr`, up to 2 events).
- `cal_zone_drift_uncertainty.json`: `preparation_cv = 0.35`, hidden `zone_pick_scales = {Z1: 1.65, Z2: 1.25, Z3: 0.85, Z4: 0.65}`, 24 orders, CRN robot availability failures (`12/robot-hr`, up to 2 events).
- `cal_disruption_mixed.json`: `preparation_cv = 0.40`, hidden `zone_pick_scales = {Z1: 1.50, Z2: 1.15, Z3: 0.90, Z4: 0.75}`, 20 distinct-zone orders, `BELT_STOP` (`15 s`), `PACKING_FAILURE` on `P1` (`20 s`), and 2 CRN robot availability outages.

### 6.2 Actual Executed Calibration Results (`order_aware`, 10 Seeds `9001..9010`)

Command executed:
```bash
apps/api/.venv/bin/python experiments/evaluate_predictors.py --policy order_aware --first-seed 9001 --seeds 10
```

| Calibration Scenario | Predictor | Pick MAE (s) | Pick RMSE (s) | Pick Bias (s) | Prep MAE (s) | Prep RMSE (s) | Mean Completion (s) | Res. Revisions | Res. Misses |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `cal_unbiased_uncertainty` | `physical` | `1.1123` | `1.4956` | `-0.3099` | `1.4808` | `2.9263` | `86.915` | `43.4` | `0.0` |
| `cal_unbiased_uncertainty` | `historical` | `1.1875` | `1.5364` | `+0.0375` | `1.5470` | `2.8995` | `87.190` | `37.0` | `0.0` |
| **Delta (`hist - phys`)** | | **`+0.0752`** | **`+0.0408`** | **`+0.3474`** | **`+0.0662`** | **`-0.0268`** | **`+0.275`** | **`-6.4` (-14.7%)** | **`0.0`** |
| `cal_zone_drift_uncertainty` | `physical` | `1.2628` | `1.7959` | `-0.6411` | `1.3430` | `2.0984` | `93.440` | `74.1` | `0.0` |
| `cal_zone_drift_uncertainty` | `historical` | `1.0814` | `1.4729` | `-0.1020` | `1.1621` | `1.7926` | `93.481` | `47.4` | `0.0` |
| **Delta (`hist - phys`)** | | **`-0.1814` (-14.4%)** | **`-0.3230` (-18.0%)** | **`+0.5391`** | **`-0.1809` (-13.5%)** | **`-0.3059` (-14.6%)** | **`+0.042`** | **`-26.7` (-36.0%)** | **`0.0`** |
| `cal_disruption_mixed` | `physical` | `1.1452` | `1.6434` | `-0.4787` | `1.3897` | `2.7288` | `119.898` | `63.2` | `0.0` |
| `cal_disruption_mixed` | `historical` | `1.0936` | `1.4789` | `-0.0349` | `1.3326` | `2.5741` | `119.955` | `46.9` | `0.0` |
| **Delta (`hist - phys`)** | | **`-0.0516` (-4.5%)** | **`-0.1645` (-10.0%)** | **`+0.4438`** | **`-0.0570` (-4.1%)** | **`-0.1547` (-5.7%)** | **`+0.058`** | **`-16.3` (-25.8%)** | **`0.0`** |

### 6.3 Interpretation of Calibration Findings

1. **Discrete-grid ceiling bias explained:** Even in `cal_unbiased_uncertainty` (`zone_pick_scales = {}`), `PhysicalPredictor` shows `-0.3099 s` pick bias because discrete fixed-timestep execution (`tick_s = 0.5 s`) rounds continuous lognormal samples *up* to tick boundaries ($\mathbb{E}[\lceil X / \Delta t \rceil \Delta t] \approx \mathbb{E}[X] + \Delta t/2$). `HistoricalPredictor` automatically learns the realized discrete-grid mean (`bias = +0.0375 s`) and cuts conveyor reservation revisions by `14.7%` (`43.4 → 37.0`), trading a small finite-sample variance increase (`+0.075 s` MAE, `+0.041 s` RMSE) under high noise (`CV = 0.50`) and short runs (~10 picks/zone).
2. **Substantial gains under zone-level drift:** When zones diverge systematically from nominal `pick_s` (`cal_zone_drift_uncertainty` and `cal_disruption_mixed`), `HistoricalPredictor` reduces pick MAE (`-4.5%` to `-14.4%`), pick RMSE (`-10.0%` to `-18.0%`), pick bias (`84%` to `93%`), preparation RMSE (`-5.7%` to `-14.6%`), and conveyor reservation revisions (`-25.8%` to `-36.0%`), with `0.0` reservation misses throughout.
3. **Neutral flow-time impact under rule-based `order_aware`:** Under a non-search local priority rule (`order_aware`), better pick estimates primarily reduce unnecessary conveyor reservation churn (`-15%` to `-36%`) rather than lowering mean completion time (`+0.04 s` to `+0.28 s`). Effects on search-based policies (`B3`, `B4`, `P1`) remain to be evaluated separately under the frozen experimental protocol.

---

## 7. Evidence-Based Decision on Optional Learned Models

**Decision: Keep learned regression models optional and do NOT add a Random Forest (or any ML/RL/DL/LLM model) to the mandatory experimental scope.**

Justification grounded in the pilot calibration data and simulator physics:

1. **Sufficient statistic under synthetic physics:** In the current simulation core, realized pick duration depends strictly on `zone_id` plus i.i.d. per-item lognormal noise (and travel/carry/drop/conveyor/packing are deterministic functions of distance, speed, and item count). There are no nonlinear multi-feature covariates (such as SKU weight × shelf height × congestion interactions). Consequently, the online per-zone Bayesian-shrunk empirical estimator (`HistoricalPredictor`) already captures 100% of the learnable systematic signal (eliminating `84%–93%` of zone-drift bias).
2. **Risk of overfitting synthetic noise:** Training a Random Forest on synthetic runs without genuinely informative multi-feature covariates would add unnecessary model complexity, train/val/test maintenance overhead, and variance without demonstrable scientific benefit.
3. **Clean extensibility preserved:** Because all prediction calls flow through the decoupled `DurationPredictor` protocol, an external or future learned predictor (trained strictly on independent train/validation/test splits with zero leakage) can be plugged in without touching physical simulation or optimization code if real multi-feature warehouse telemetry becomes available.
4. **Scope discipline:** No reinforcement learning, deep learning, or LLM-based scheduling is introduced anywhere in the repository.

---

## 8. Limitations of Synthetic Data & Prediction Assumptions

Every experiment and report using WareTwin must acknowledge the following explicit modeling boundaries:

1. **Synthetic duration distribution:** Realized pick durations are generated from a stationary per-zone lognormal distribution (`preparation_cv`, optional `zone_pick_scales`). Real warehouses exhibit non-stationary shift fatigue, SKU-specific ergonomics, aisle congestion, and correlated multi-item pick-batching effects not present in synthetic draws.
2. **Stationary online averaging:** `HistoricalPredictor` gives equal weight to all past completed observations in a zone (`prior_weight = 3.0`). Under abrupt mid-shift regime changes (non-stationary drift), an unweighted cumulative mean adapts more slowly than an exponentially weighted moving average (EWMA).
3. **Deterministic non-pick stages:** Robot travel, carry, drop, conveyor transit (when the belt is running), and packing durations are currently deterministic given layout/config parameters; stochastic conveyor speed fluctuations or stochastic packing delays are not modeled.
4. **Unpredictable interruptions:** Unplanned `ROBOT_FAILURE`, `BELT_STOP`, and `PACKING_FAILURE` outages are hidden until onset (preventing future leakage). As a result, end-to-end `preparation` RMSE exceeds `pick` RMSE whenever mid-task robot failures occur, because the pre-start preparation estimate cannot anticipate an unannounced future breakdown.
5. **Discrete-timestep quantization:** Fixed-timestep execution (`tick_s = 0.5 s`) rounds continuous durations upward via `quantize()`, creating a small positive discretization offset (`~0.25–0.31 s`) relative to continuous nominal parameters when `preparation_cv > 0`.
6. **Point-estimate planning:** `ScheduleBuilder` and `CandidateEvaluator` consume point estimates (`predictor.*_seconds()`) rather than full predictive quantiles or stochastic recourse distributions; robustness against tail delays relies on rolling-horizon replanning and physical reservation invalidation/re-scheduling rather than quantile safety buffers.
