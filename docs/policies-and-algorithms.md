# Experimental Decision Policies & Optimization Algorithms (`B1–P1`)

**Authoritative Requirements Source:** [`Project+Proposal.pdf`](../Project+Proposal.pdf) (Table 3, Section 4.3, Section 4.5, Section 4.6)  
**Shared Operational Core:** [`packages/warehouse_core/`](../packages/warehouse_core/)

---

## 1. Common Formulation & Fairness Invariants

All five experimental decision policies (`B1`, `B2`, `B3`, `B4`, `P1`) operate over the **exact same physical simulation, observable state, common solution representation, and shared integrated `ScheduleBuilder`**.

### 1.1 Shared Inputs at Decision Epoch $t$

At every periodic (`replan_s`) or event-driven replanning epoch $t$, the coordinator supplies:

- **Observable system state $S_t$:** active orders $O_t$ (arrival time $a_o$, target completion time $d_o = \text{due\_s}$, item statuses), non-delivered pick tasks $T_t = \{ \tau \in S_t.\text{tasks} \mid \tau.\text{status} \neq \text{DELIVERED} \}$ with $n = |T_t|$, robot states and observable elapsed phase times (never hidden realized pick durations), active belt carrier positions, local buffer claims, consolidation reservations, packing station occupancy, and already-started disruption restoration times.
- **Previous valid plan $\pi_{\text{prev}} = (\pi^{\text{prep}}_{\text{prev}}, \pi^{\text{belt}}_{\text{prev}})$** adapted to the current open task set $T_t$.
- **Fixed physical configuration $C$:** identical zone geometry, robot counts, local buffer slots, consolidation slots, packing stations, belt speed, carrier length, safe gap, commitment interval $\Delta_{\text{commit}}$, and reservation horizon across all policies.
- **Equal search budget $B$** (`search_budget`, candidate rollouts per decision) and independent **algorithm PRNG** (`algorithm_seed`, isolated from external scenario streams `orders`, `disruptions`, `preparation`).

### 1.2 Common Decision Variables & Output Representation

Every policy produces a pair of task priority permutations (`packages/warehouse_core/optimization/representation.py:Priorities`):

$$\pi = \big(\pi^{\text{prep}},\, \pi^{\text{belt}}\big) \in \mathfrak{S}(T_t) \times \mathfrak{S}(T_t)$$

- **$\pi^{\text{prep}}$ (`preparation`):** priority ranking governing atomic whole-order consolidation admission and zone preparation scheduling.
- **$\pi^{\text{belt}}$ (`conveyor`):** priority ranking governing shared-conveyor entry reservation order across zones, downstream merges, and destination exit clearance.

Every policy's output $\pi$ is transformed into executable actions by the **identical shared `ScheduleBuilder.build(engine, plan)`** (`packages/warehouse_core/planning/schedule_builder.py`), which enforces:
1. Earliest-expected-completion, battery-suitable local robot assignment (`choose_robot`).
2. Finite zonal local buffers with atomic capacity claims.
3. Atomic whole-order consolidation admission released immediately upon complete-order transfer to packing.
4. Readiness-order packing station assignment (`(ready_for_packing_s, arrival_s, order_id)`).
5. Continuous multi-merge and fixed-timestep exit-clearance conveyor headway (`carrier_length_m + safe_gap_m`).
6. Short commitment-interval preservation ($\Delta_{\text{commit}}$) and hard physical fallback to the baseline schedule if any candidate schedule is infeasible.

### 1.3 Common Candidate Evaluator (`CandidateEvaluator`)

For search policies (`B3`, `B4`, `P1`), every candidate $\pi$ is evaluated on an isolated deep copy of $S_t$ (`packages/warehouse_core/optimization/evaluation.py`):
- Future order arrivals and future incidents are stripped (`orders=(), incidents=()`).
- Hidden realized pick durations are replaced with observable `HistoricalPredictor` estimates.
- Every candidate is evaluated on the exact same frozen open-order cohort $O_t$ over the same finite horizon $H$ (`120 s` to `7200 s`), checking `assert_invariants()` every tick:

$$J(\pi) = \begin{cases} +\infty, & \text{if any physical invariant or schedule constraint fails,} \\[6pt] \dfrac{1}{|O_t|} \displaystyle\sum_{o \in O_t} \Big( \mathbf{1}[c_o \text{ finite}]\,(c_o - a_o) + \mathbf{1}[c_o = \text{None}]\,(t_{\text{end}} - a_o + H) \Big), & \text{otherwise.} \end{cases}$$

Hard physical constraints are never relaxed into soft penalties. Let $C_{\text{eval}}$ denote the cost of one isolated physical rollout (`ScheduleBuilder.build` + discrete-time rollout up to horizon $H$, bounded by $O(\frac{H}{\Delta t} \cdot (|T_t| + |R| + |Z|^2))$).

---

## 2. Policy Summary Table (Proposal Table 3)

| Code | Stable ID | Short Name | Preparation Decision | Conveyor Decision | Search? | Modifies Prep? | Modifies Belt? |
|---|---|---|---|---|---|---|---|
| **B1** | `fifo` | FIFO | Arrival time, stable ID | Same FIFO | No | No | No |
| **B2** | `order_aware` | Order-Oriented | Last missing component, `due_s`, `arrival_s`, ID | Same heuristic | No | No | No |
| **B3** | `gwo_conveyor` | GWO Conveyor-Only | **Fixed FIFO** | GWO (1 random-key vector, $d=n$) | Yes ($B$) | **No** | Yes |
| **B4** | `local_search` | Integrated Local Search | Relocation, insertion, swap | Relocation, insertion, swap | Yes ($B$) | Yes | Yes |
| **P1** | `gwo_integrated` | Integrated GWO | GWO (random-key vector 1, $n$) | GWO (random-key vector 2, $n$) | Yes ($B$) | Yes | Yes |

---

## 3. Detailed Algorithm Specifications

### 3.1 `B1` — FIFO (`fifo`)

- **Source:** [`packages/warehouse_core/policies/reference.py`](../packages/warehouse_core/policies/reference.py) (`fifo`)
- **Decision Variables:** Direct deterministic task permutation $\pi^{\text{prep}} = \pi^{\text{belt}} \in \mathfrak{S}(T_t)$.
- **Inputs:** State $S_t$, simulation clock $t$.
- **Outputs:** `Priorities(ids, ids)` where both dimensions follow arrival order with deterministic tie-breaking.

#### Pseudocode
```text
Algorithm B1_FIFO(S_t, t):
1. T_t ← { τ.id | τ ∈ S_t.tasks and τ.status ≠ DELIVERED }
2. ids ← sort T_t ascending by key:
       ( S_t.orders[τ.order_id].arrival_s,
         τ.order_id,
         τ.id )
3. return Priorities(preparation = ids, conveyor = ids)
```

#### Complexity
- **Time:** $O(n \log n)$ for sorting $n = |T_t|$ non-delivered tasks, plus one shared `ScheduleBuilder.build` pass. Zero candidate rollouts ($0$ evaluations).
- **Space:** $O(n)$ to store task keys and the resulting priority tuple.

---

### 3.2 `B2` — Order-Oriented Heuristic (`order_aware`)

- **Source:** [`packages/warehouse_core/policies/reference.py`](../packages/warehouse_core/policies/reference.py) (`order_aware`)
- **Decision Variables:** Direct deterministic task permutation $\pi^{\text{prep}} = \pi^{\text{belt}} \in \mathfrak{S}(T_t)$.
- **Inputs:** State $S_t$, simulation clock $t$.
- **Outputs:** `Priorities(ids, ids)` prioritizing any task that is the last missing component of its order (`missing[order_id] == 1`), resolving ties strictly by target completion time (`due_s`), then arrival time (`arrival_s`), then stable ID (`order_id`, `task_id`).

#### Pseudocode
```text
Algorithm B2_OrderOriented(S_t, t):
1. for each order o ∈ S_t.orders:
       missing[o.id] ← count of i ∈ o.item_ids where not is_item_arrived(S_t.items[i].location)
       // is_item_arrived is true iff location ∈ {CONSOLIDATION, PACKAGE} or starts with "PACKING:"
2. T_t ← { τ.id | τ ∈ S_t.tasks and τ.status ≠ DELIVERED }
3. ids ← sort T_t ascending by key:
       ( missing[τ.order_id] ≠ 1,              // False (0) for last missing component comes first
         S_t.orders[τ.order_id].due_s,         // target completion time tie-breaker
         S_t.orders[τ.order_id].arrival_s,     // arrival order tie-breaker
         τ.order_id,                           // stable order ID
         τ.id )                                // stable task ID
4. return Priorities(preparation = ids, conveyor = ids)
```

#### Complexity
- **Time:** $O(I + n \log n)$ where $I = \sum_{o \in O_t} |o.\text{item\_ids}|$ is the total item count across active orders and $n = |T_t| \le I$, plus one shared `ScheduleBuilder.build` pass. Zero candidate rollouts ($0$ evaluations).
- **Space:** $O(|O_t| + n)$ for the `missing` map and sorted priority sequence.

---

### 3.3 Investigation: Asynchronous Single-Wolf Replacement vs. Standard Synchronous Population-Based GWO

Earlier prototypes updated **one wolf per candidate evaluation** (`wolf_idx = generation % len(pack)`), re-ranked leaders immediately mid-pack, and decremented $a$ per individual evaluation rather than per generation. That mechanism is an **asynchronous / steady-state single-wolf replacement variant**, not standard population-based Grey Wolf Optimization (Mirjalili, Mirjalili, & Lewis, 2014).

To eliminate methodological ambiguity and align strictly with documented GWO theory, [`packages/warehouse_core/optimization/gwo.py`](../packages/warehouse_core/optimization/gwo.py) implements **Standard Synchronous Population-Based GWO with Elitist $(\alpha, \beta, \delta)$ Preservation** (`algorithm = "gwo"`, `algorithm_variant = "standard_synchronous_elitist_gwo"`):

1. **Separate Random-Key Vectors & Stable Deterministic Decoding:** Continuous keys live in $[0, 1]^D$ ($D = n$ for `B3` with FIFO preparation pinned; $D = 2n$ for `P1` split explicitly into `preparation_keys` $\in [0, 1]^n$ and `conveyor_keys` $\in [0, 1]^n$ via `split_keys` / `combine_keys`). Encoding maps rank $i$ to strictly interior midpoints $(i + 0.5)/n \in (0, 1)$ to prevent boundary trapping at $0.0$; decoding breaks continuous ties deterministically by `(value, task_id, index)` and rejects non-finite keys (`NaN`, `inf`).
2. **Generation 0 Initialization (Warm Start + Heuristics + Random):** Seeds the pack of configurable size $N$ (`population_size`, validated integer $\in [3, 256]$; default $4$ for $B < 18$, $6$ for $18 \le B < 36$, $8$ for $B \ge 36$, clamped to $B$) using the adapted previous rolling-horizon incumbent (`seed:previous`), primary baseline heuristic (`seed:baseline`, skipped if identical to `previous`), projected secondary reference heuristic (`seed:reference`, if distinct), and uniform random wolves in $[0, 1]^D$ (`gwo:init_random`).
3. **Synchronous Generation Boundaries & Leader Selection (`select_leaders`):** At the start of each post-initialization generation $t \in \{0, \dots, T_{\max}-1\}$ ($T_{\max} = \lceil \max(0, B - N_{\text{init}}) / N \rceil$), the pack positions $X^{(t)}$ and elitist feasible leaders $(\alpha, \beta, \delta)$ are **frozen synchronously**. Leader selection excludes infeasible or non-finite wolves, prefers up to 3 structurally distinct feasible plans, and preserves the best feasible incumbent monotonically across generations.
4. **Linear Exploration-to-Exploitation Coefficient Schedule:** Generation-constant control parameter (Mirjalili et al., 2014, Eq. 3.5):
   $$a(t) = 2\left(1 - \frac{t}{T_{\max}}\right), \qquad t = 0, 1, \dots, T_{\max} - 1$$
   Starts at $a(0) = 2.0$ (exploration: $|A|$ can exceed $1$) and decreases strictly monotonically to $a(T_{\max}-1) = 2/T_{\max} \le 1.0$ for $T_{\max} \ge 2$ (exploitation: $|A| \le 1$) without collapsing to $a = 0$ where all wolves would collapse to one identical point.
5. **Deadline-Aware Evaluation, Duplicate Detection & Safe Fallback:** [`EvaluationTracker`](../packages/warehouse_core/optimization/base.py) shares exact budget tracking, mid-rollout wall-clock deadline enforcement (`CandidateEvaluator.evaluate(..., deadline_perf=...)`), deterministic duplicate candidate detection & memoization, per-generation `convergence` records, `EvaluationStats` (`feasible_ratio`, `unique_candidates`, `duplicate_candidates`, `rollout_evaluations`, `best/worst/mean/median/std`), and independent `ScheduleBuilder.build` fallback validation when timed out or when too few feasible candidates exist.
6. **Modular Pluggable Architecture:** [`Optimizer`](../packages/warehouse_core/optimization/base.py) and [`register_optimizer`](../packages/warehouse_core/optimization/search.py) decouple search algorithms (`GreyWolfOptimizer`, `IntegratedLocalSearchOptimizer`, or future metaheuristics) from physical simulation and `ScheduleBuilder`. **No assumption is made that GWO outperforms local search**; both share identical physics, budgets, duplicate caching, and evaluation metrics for unbiased empirical comparison.

---

### 3.4 `B3` — GWO with Fixed Preparation (`gwo_conveyor`)

- **Source:** [`packages/warehouse_core/optimization/gwo.py`](../packages/warehouse_core/optimization/gwo.py) (`GreyWolfOptimizer`), [`packages/warehouse_core/optimization/search.py`](../packages/warehouse_core/optimization/search.py), [`packages/warehouse_core/optimization/representation.py`](../packages/warehouse_core/optimization/representation.py)
- **Decision Variables:**
  - Preparation sequence **fixed** to $\pi^{\text{prep}}_{\text{FIFO}} = \text{B1\_FIFO}(S_t, t).\text{preparation}$ (immutable across all candidates).
  - Continuous random-key conveyor vector $x^{\text{belt}} \in [0, 1]^n$ decoded deterministically into $\pi^{\text{belt}}(x^{\text{belt}})$.
- **Inputs:** Engine state $S_t$, FIFO baseline $\pi_{\text{FIFO}}$, projected conveyor seed $(\pi^{\text{prep}}_{\text{FIFO}}, \pi^{\text{belt}}_{\text{B2}})$, search budget $B$, optional `population_size`, optional `time_limit_ms`, algorithm PRNG.
- **Outputs:** `SearchResult` containing best independently validated feasible plan $(\pi^{\text{prep}}_{\text{FIFO}}, \pi^{\text{belt}*})$ (or validated fallback), score, evaluation count $\le B$, wall-clock `compute_ms`, `timed_out`, `convergence`, and `stats`.

#### Pseudocode
```text
Algorithm B3_StandardSynchronousGWO_ConveyorOnly(ctx):
1. ids ← ctx.task_ids;  n ← |ids|
2. if n == 0: return Priorities((), ()), evals = 0
3. if n == 1: evaluate baseline once if budget/deadline allow; return validated plan
4. P ← resolve_population_size(ctx.population_size, ctx.budget)
5. Generation 0 (Initialization, conveyor_only = True, fixed_prep = π_FIFO.preparation):
       Seed pack with distinct projected plans from [π_prev, π_FIFO, (π_FIFO.prep, π_B2.belt)]
       Fill remaining pack slots up to P with Uniform([0, 1]^n)
       Evaluate each seed/wolf via EvaluationTracker (with duplicate cache & deadline check)
       Record Generation 0 convergence snapshot
6. T_max ← ceil(max(0, B - evals) / |pack|)
7. For t = 0 .. T_max - 1 while budget & deadline available:
       (α, β, δ) ← select_leaders(archive)     // frozen synchronous feasible leaders
       a ← 2 · (1 - t / T_max)                  // generation-constant coefficient
       frozen_pack ← snapshot(pack)
       for w = 0 .. |frozen_pack| - 1 while budget & deadline available:
           if leaders non-empty:
               x_new ← update_wolf_position(frozen_pack[w], leaders, a, rng)  ∈ [0, 1]^n
           else:
               x_new ← Uniform([0, 1]^n)        // infeasible-recovery exploration
           π_new ← decode(x_new, ids, fixed_preparation = π_FIFO.preparation)
           res ← tracker.evaluate(π_new, "gwo:conveyor", generation = t + 1, wolf_index = w)
           next_pack[w] ← x_new if res.feasible else Uniform([0, 1]^n)
       pack ← next_pack                         // synchronous pack replacement
       archive ← archive ∪ gen_wolves           // monotonic elitist leader retention
       record Generation (t + 1) convergence snapshot
8. return tracker.finalize()                    // independent ScheduleBuilder fallback check
```

#### Complexity
- **Time:** Per candidate, key update is $O(n)$, decoding is $O(n \log n)$, and non-duplicate rollout is $C_{\text{eval}}$ (duplicate cache hits cost $O(1)$). Total worst-case time is $O\!\big(B \cdot (n \log n + C_{\text{eval}})\big)$.
- **Space:** $O(P \cdot n + B \cdot n)$ for pack, elitist archive, evaluation cache, and convergence/candidate records.

---

### 3.5 `B4` — Integrated Local Search (`local_search`)

- **Source:** [`packages/warehouse_core/optimization/local_search.py`](../packages/warehouse_core/optimization/local_search.py) (`IntegratedLocalSearchOptimizer`), [`packages/warehouse_core/optimization/representation.py`](../packages/warehouse_core/optimization/representation.py) (`swap_sequence`, `relocate_sequence`, `insert_sequence`, `apply_neighborhood`)
- **Decision Variables:** Joint permutation pair $\pi = (\pi^{\text{prep}}, \pi^{\text{belt}}) \in \mathfrak{S}(T_t) \times \mathfrak{S}(T_t)$.
- **Neighborhood Operators:**
  1. **Relocation (`relocate_sequence`):** Extracts one task from index `src` and relocates it to index `dst` (preferring $|dst - src| \ge 2$ when $n \ge 3$ so relocation is strictly distinct from adjacent swaps), shifting intervening tasks.
  2. **Insertion (`insert_sequence`):** Extracts a contiguous task block of length $k = \min(2, n - 1)$ starting at `src` and inserts it at a distinct slot `dst`, shifting the remaining sequence.
  3. **Swap (`swap_sequence`):** Exchanges two tasks at distinct indices $i \neq j$.
- **Target Scopes:** Each operator is applied across three scopes—`preparation` only, `conveyor` only, and `joint` (both sequences simultaneously)—scheduled via a deterministic $3 \times 3$ Latin square so every 3 moves cover all 3 operators and all 3 scopes, and every 9 moves cover all 9 `(operator, scope)` pairs.
- **Inputs:** Engine state $S_t$, `order_aware` baseline $\pi_{\text{B2}}$, `fifo` secondary seed $\pi_{\text{FIFO}}$, search budget $B$, optional `time_limit_ms`, algorithm PRNG.
- **Outputs:** `SearchResult` containing best independently validated feasible joint plan $(\pi^{\text{prep}*}, \pi^{\text{belt}*})$ (or validated fallback), incumbent score, evaluation count $\le B$, cohort, convergence trace, and `EvaluationStats`.

#### Pseudocode
```text
Algorithm B4_IntegratedLocalSearch(ctx):
1. ids ← ctx.task_ids;  n ← |ids|
2. if n == 0: return Priorities((), ()), evals = 0
3. if n == 1: evaluate baseline once if budget/deadline allow; return validated plan
4. Evaluate distinct seeds in [π_prev, π_B2, π_FIFO] via shared EvaluationTracker
5. SCHEDULE ← [
       (relocation, preparation), (insertion, conveyor), (swap, joint),
       (relocation, conveyor),    (insertion, joint),    (swap, preparation),
       (relocation, joint),       (insertion, preparation), (swap, conveyor)
   ]
6. step ← 0
7. While budget & deadline available:
       (op, scope) ← SCHEDULE[step mod 9]
       incumbent ← best feasible plan (or π_B2 if none yet)
       repeat up to 6 times:
           trial ← apply_neighborhood(incumbent, op, scope, rng)
           candidate ← trial
           if trial ∉ eval_cache: break
       tracker.evaluate(candidate, "local_search:" + op + ":" + scope, generation = step + 1)
       record step convergence snapshot
       step ← step + 1
8. return tracker.finalize()
```

#### Complexity
- **Time:** Generating each neighbor takes $O(n)$ (up to 6 deduplication attempts = $O(n)$), plus $C_{\text{eval}}$ for non-duplicate rollouts. Total worst-case time is $O\!\big(B \cdot (n + C_{\text{eval}})\big)$.
- **Space:** $O(B \cdot n)$ for evaluation cache, convergence trace, and candidate feasibility records.

---

### 3.6 `P1` — Integrated GWO (`gwo_integrated`)

- **Source:** [`packages/warehouse_core/optimization/gwo.py`](../packages/warehouse_core/optimization/gwo.py) (`GreyWolfOptimizer`), [`packages/warehouse_core/optimization/representation.py`](../packages/warehouse_core/optimization/representation.py) (`encode_sequence`, `decode_sequence`, `split_keys`, `combine_keys`)
- **Decision Variables:** Two continuous random-key vectors in $[0, 1]^n \times [0, 1]^n$ combined in $[0, 1]^{2n}$:
  - $x^{\text{prep}} = x_{0 \dots n-1} \in [0, 1]^n \mapsto \pi^{\text{prep}}(x^{\text{prep}}) \in \mathfrak{S}(T_t)$
  - $x^{\text{belt}} = x_{n \dots 2n-1} \in [0, 1]^n \mapsto \pi^{\text{belt}}(x^{\text{belt}}) \in \mathfrak{S}(T_t)$
- **Inputs:** Engine state $S_t$, `order_aware` baseline $\pi_{\text{B2}}$, `fifo` secondary seed $\pi_{\text{FIFO}}$, search budget $B$, optional `population_size`, optional `time_limit_ms`, algorithm PRNG.
- **Outputs:** `SearchResult` containing best independently validated feasible joint plan $(\pi^{\text{prep}*}, \pi^{\text{belt}*})$ (or validated fallback), incumbent score, evaluation count $\le B$, wall-clock `compute_ms`, `timed_out`, per-generation `convergence`, and `EvaluationStats`.

#### Pseudocode
```text
Algorithm P1_StandardSynchronousGWO_Integrated(ctx):
1. ids ← ctx.task_ids;  n ← |ids|;  D ← 2n
2. if n == 0: return Priorities((), ()), evals = 0
3. if n == 1: evaluate baseline once if budget/deadline allow; return validated plan
4. P ← resolve_population_size(ctx.population_size, ctx.budget)
5. Generation 0 (Initialization, conveyor_only = False):
       Seed pack with distinct plans from [π_prev, π_B2, π_FIFO] encoded via
           combine_keys(encode_sequence(π.prep, ids), encode_sequence(π.belt, ids))
       Fill remaining pack slots up to P with Uniform([0, 1]^{2n})
       Evaluate each seed/wolf via EvaluationTracker (with duplicate cache & deadline check)
       Record Generation 0 convergence snapshot
6. T_max ← ceil(max(0, B - evals) / |pack|)
7. For t = 0 .. T_max - 1 while budget & deadline available:
       (α, β, δ) ← select_leaders(archive)     // frozen synchronous feasible leaders
       a ← 2 · (1 - t / T_max)                  // generation-constant coefficient
       frozen_pack ← snapshot(pack)
       for w = 0 .. |frozen_pack| - 1 while budget & deadline available:
           if leaders non-empty:
               x_new ← update_wolf_position(frozen_pack[w], leaders, a, rng)  ∈ [0, 1]^{2n}
           else:
               x_new ← Uniform([0, 1]^{2n})     // infeasible-recovery exploration
           (x_prep, x_belt) ← split_keys(x_new, n, conveyor_only = False)
           π_new ← Priorities(decode_sequence(x_prep, ids), decode_sequence(x_belt, ids))
           res ← tracker.evaluate(π_new, "gwo:integrated", generation = t + 1, wolf_index = w)
           next_pack[w] ← x_new if res.feasible else Uniform([0, 1]^{2n})
       pack ← next_pack                         // synchronous pack replacement
       archive ← archive ∪ gen_wolves           // monotonic elitist leader retention
       record Generation (t + 1) convergence snapshot
8. return tracker.finalize()                    // independent ScheduleBuilder fallback check
```

#### Complexity
- **Time:** Per candidate, key update over $2n$ coordinates is $O(n)$, dual-sequence decoding is $O(n \log n)$, and non-duplicate rollout is $C_{\text{eval}}$ (duplicate cache hits cost $O(1)$). Total worst-case time is $O\!\big(B \cdot (n \log n + C_{\text{eval}})\big)$.
- **Space:** $O(P \cdot n + B \cdot n)$ for pack, elitist archive, evaluation cache, and convergence/candidate records.

---

## 4. Full-Stack Policy Identifier & Metadata Exposure

The single canonical registry [`packages/warehouse_core/policies/catalog.py`](../packages/warehouse_core/policies/catalog.py) defines `PolicySpec` and `POLICY_SPECS`, which are exposed identically across every layer:

| Layer | File(s) | Exposure |
|---|---|---|
| Python core | `packages/warehouse_core/policies/catalog.py`, `__init__.py` | `POLICY_SPECS`, `POLICIES`, `POLICY_CODES`, `POLICY_BY_ID`, `POLICY_BY_CODE`, `get_policy_spec()` |
| Telemetry & artifacts | `telemetry/snapshot.py`, `telemetry/artifacts.py`, `coordination/coordinator.py` | `policy`, `policy_code` on snapshots; `policy_code`, `policy_name`, `explanation` on decisions; `policy_code`, `policy_name`, `policy_description` in `run.json` |
| Wire contracts | `packages/contracts/research.py`, `research.ts`, `research.schema.json` | `Policy`, `PolicyCode`, `PolicyDescriptor`, `CatalogResponse`, `Snapshot.policy_code` |
| FastAPI service | `apps/api/app/research/routes.py` | `GET /api/research/catalog` returns `policies` + `policy_details` validated by `CatalogResponse` |
| Headless CLI & analyzer | `apps/runner/main.py`, `experiments/analyze.py` | `python -m apps.runner policies` prints canonical JSON specs; `summary.csv` & `analyze.py` record `policy_code` |
| Frontend UI | `apps/web/src/components/research/presentation.ts`, `useResearchSession.ts`, `SessionSetup.tsx`, `ResearchToolbar.tsx`, `DecisionInspector.tsx` | Consumes `/api/research/catalog` `policy_details` with matching static fallbacks (`POLICY_LIST`, `POLICY_SPECS`, `POLICY_NAMES`) |
