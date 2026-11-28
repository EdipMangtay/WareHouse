# Candidate Evaluation Validation (Proposal Equation 1 & Section 4.3)

**Authoritative Source:** [`Project+Proposal.pdf`](../Project+Proposal.pdf) (Section 4.2, Section 4.3, Equation 1)  
**Implementation:** [`packages/warehouse_core/optimization/evaluation.py`](../packages/warehouse_core/optimization/evaluation.py), [`base.py`](../packages/warehouse_core/optimization/base.py)  
**Automated Verification:** [`tests/test_candidate_evaluation.py`](../tests/test_candidate_evaluation.py)

---

## 1. Objective Function & Two-Phase Evaluation Protocol

At decision instant $t$, let $O_t$ be the frozen set of orders already known at $t$ and not yet completed (`order.completed_s is None`). Every candidate plan $X = (\pi^{\text{prep}}, \pi^{\text{belt}})$ evaluated at $t$ is scored on the **exact same frozen cohort $O_t$** using an isolated observable-state snapshot (`CandidateEvaluator.base`):

$$J(X, t) = \frac{1}{|O_t|} \sum_{o \in O_t} \left(\hat{C}_o(X) - r_o\right)$$

where $r_o$ is order $o$'s arrival time (`arrival_s`) and $\hat{C}_o(X)$ is order $o$'s predicted packing completion time under candidate plan $X$ evaluated through the shared physical `ScheduleBuilder` and discrete-time physical engine.

### Separation of Planning Horizon and Common Completion Rule

1. **Phase 1 — Planning Horizon $[t,\, t + H_{\text{plan}}]$ (`planning_horizon_s`, default `120.0 s`):**
   - Advances the isolated copy under candidate plan $X$, preserving all already-started physical operations (robot positions/payloads, `IN_TRANSIT` carriers, `READY` local buffer carriers, `PACKING` progress, `CONSOLIDATION` reservations, and near-term commitments within `commitment_s`).
   - Strips all future order arrivals (`orders=()`), future incidents (`incidents=()`), and scenario RNG seeds (`stream_seeds={}`).
   - Replaces hidden realized `PICKING` remaining durations with observable `HistoricalPredictor` estimates, and disables `observe_pick()` during `evaluation_mode` so synthetic rollout picks never alter the frozen predictor.
   - Enforces `ScheduleBuilder` and `assert_invariants()` every tick.
2. **Phase 2 — Common Deterministic Completion Rule $[t + H_{\text{plan}},\, t + H_{\text{plan}} + H_{\text{tail}}]$:**
   - Any orders in $O_t$ still incomplete at $t + H_{\text{plan}}$ are advanced physically using the **common deterministic FIFO completion rule** (`completion_rule = "fifo"`), identical across all candidates and all policies (`B1–P1`), still enforcing `ScheduleBuilder` and `assert_invariants()` every tick.
   - Every order completing in Phase 1 or Phase 2 obtains a real physical predicted packing completion time $\hat{C}_o(X)$, preventing early-finishing-order bias.

---

## 2. Explicit Candidate Classifications & Penalty Distinction

| Classification | `feasible` | `resolved` | `predicted_objective_s` (Eq. 1) | `score` (Optimizer Ranking) | Meaning |
|---|---|---|---|---|---|
| `EMPTY_COHORT` | `True` | `True` | `None` | `0.0` | $|O_t| = 0$ (no known incomplete orders at $t$). |
| `RESOLVED_IN_HORIZON` | `True` | `True` | Exact $J(X, t)$ | Exact $J(X, t)$ | All $o \in O_t$ finished physically inside `planning_horizon_s`. |
| `RESOLVED_BY_COMPLETION_RULE` | `True` | `True` | Exact $J(X, t)$ | Exact $J(X, t)$ | Some $o \in O_t$ finished in Phase 2 via common `fifo` completion rule; exact Eq. 1 over all $o \in O_t$. |
| `UNRESOLVABLE` | `True` | `False` | `None` *(never conflated)* | Documented penalized ranking score (`has_incomplete_penalty = True`) | Physically valid rollout, but $\ge 1$ order remained unfinished past $H_{\text{plan}} + H_{\text{tail}}$ (e.g. a 10,000 s robot outage). Never averaged over early-completing orders only. |
| `INFEASIBLE` | `False` | `False` | `None` | $+\infty$ *(strictly rejected)* | Structurally invalid plan or physical constraint / invariant violation. Never assigned a finite safety penalty. |
| `TIMEOUT` | `False` | `False` | `None` | $+\infty$ *(strictly rejected)* | Technical wall-clock `time_limit_ms` expired before/during rollout (`timed_out = True`). |

**Realized KPI Separation:** Optimizer Equation 1 predictions are recorded strictly in `decision["predicted_objective_s"]` and `metrics["predicted_objectives"]` / `metrics["mean_predicted_objective_s"]`, completely separate from realized simulation KPIs (`metrics["mean_completion_s"]`, `p95_completion_s`, `late_completed_ratio`).

---

## 3. Manually Verified Equation 1 Examples

All three examples use default `Config` parameters (`tick_s = 0.5`, `robot_speed_mps = 1.5`, `pick_distance_m = 6.0`, `pick_s = 3.0`, `drop_s = 1.0`, `belt_length_m = 48.0`, `belt_speed_mps = 1.0`, `packing_s = 8.0`, `packing_per_item_s = 1.0`, `preparation_cv = 0.0`) and are asserted verbatim in [`tests/test_candidate_evaluation.py`](../tests/test_candidate_evaluation.py).

### Example 1 — Single Multi-Zone Order Resolved Inside Planning Horizon
- **Cohort:** $O_0 = \{\text{O1}\}$, $r_{\text{O1}} = 0.0\text{ s}$, items in `Z1` (`entry_m = 0`) and `Z4` (`entry_m = 36`), $H_{\text{plan}} = 120.0\text{ s}$.
- **Manual calculation:**
  - Preparation in both zones: $0.5\text{ (assign)} + \frac{6.0}{1.5}\text{ (move)} + 3.0\text{ (pick)} + \frac{6.0}{1.5}\text{ (carry)} + 1.0\text{ (drop)} = 12.5\text{ s}$.
  - Conveyor arrival at consolidation (`48 m`): `Z4` at $12.5 + 12.0 = 24.5\text{ s}$; `Z1` at $12.5 + 48.0 = 60.5\text{ s}$.
  - Packing on `P1`: starts at $\max(24.5, 60.5) = 60.5\text{ s}$; duration $8.0 + 2 \times 1.0 = 10.0\text{ s}$ → $\hat{C}_{\text{O1}} = 70.5\text{ s}$.
  - **Equation 1:** $J(X, 0) = \frac{70.5 - 0.0}{1} = \mathbf{70.5\text{ s}}$ (`RESOLVED_IN_HORIZON`).

### Example 2 — Two Orders Split Across Planning Horizon and Common Completion Rule
- **Cohort:** $O_0 = \{\text{O1}, \text{O2}\}$, $r_{\text{O1}} = r_{\text{O2}} = 0.0\text{ s}$, `O1` in `Z4`, `O2` in `Z1`, `packing_stations = 1`, $H_{\text{plan}} = 40.0\text{ s}$.
- **Manual calculation:**
  - `O1` (`Z4`): ready $12.5$, belt $12.0$ → consolidation $24.5$, packing $8.0 + 1.0 = 9.0$ → $\hat{C}_{\text{O1}} = 33.5\text{ s}$ (**Phase 1: `planning_horizon`**).
  - `O2` (`Z1`): ready $12.5$, belt $48.0$ → still `IN_TRANSIT` at $t = 40.0\text{ s}$! Phase 2 (`fifo` completion rule) advances `O2` to consolidation at $60.5\text{ s}$, packing $[60.5, 69.5]$ → $\hat{C}_{\text{O2}} = 69.5\text{ s}$ (**Phase 2: `completion_rule`**).
  - **Equation 1:** $J(X, 0) = \frac{(33.5 - 0.0) + (69.5 - 0.0)}{2} = \frac{103.0}{2} = \mathbf{51.5\text{ s}}$ (`RESOLVED_BY_COMPLETION_RULE`, NOT early-only `33.5 s`).

### Example 3 — Non-Zero Arrivals, Preserved Started Operations & Completed-Order Exclusion
- **Setup:** `O0` ($r = 0.0$, `Z4`), `O1` ($r = 35.0$, `Z4`), `O2` ($r = 40.0$, `Z4`), evaluated at decision instant $t = 40.0\text{ s}$.
- **Manual calculation:**
  - `O0` already finished at $33.5\text{ s} < 40.0\text{ s}$ → excluded from $O_{40}$.
  - `O1` already started preparing at $35.0\text{ s}$ (preserved mid-operation at $t = 40.0\text{ s}$) → finishes at $35.0 + 33.5 = 68.5\text{ s}$, flow $= 68.5 - 35.0 = 33.5\text{ s}$.
  - `O2` arrives at $40.0\text{ s}$ on idle `Z4-R2` → finishes at $40.0 + 33.5 = 73.5\text{ s}$, flow $= 73.5 - 40.0 = 33.5\text{ s}$.
  - **Equation 1:** $J(X, 40.0) = \frac{33.5 + 33.5}{2} = \mathbf{33.5\text{ s}}$ over $O_{40} = \{\text{O1}, \text{O2}\}$.
