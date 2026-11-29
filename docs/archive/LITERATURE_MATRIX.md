> **[HISTORICAL ARCHIVE — Source Revision `5538385` / Benchmark Core SHA-256 `d9585f789275bfc977a5911f0d85e8b367bf1a04663247487ca099a7b9955201`]**
> Preserved verbatim from the frozen 2,700-run benchmark revision for audit and reproducibility. Do not treat historical test counts in this archive as validation of post-refactoring architectural changes; see `docs/BENCHMARK_REPRODUCIBILITY.md` and `docs/PROPOSAL_TRACEABILITY.md` for current validation.

# Literature Survey & Source-Assumption Comparison Matrix (`O1`)

**Project Title:** Integrated Optimization of Order Preparation and Conveyor Flow in Multi-Zone Warehouses  
**Authoritative Reference List:** [`Project+Proposal.pdf`](../Project+Proposal.pdf) (§2.1–§2.4, Table 1, References 1–13)  
**Objective Addressed:** **`O1`** — *Compare closely related research and model assumptions; finalize the decision scope and the experimental protocol.*

---

## 1. Purpose & Positioning Statement

Following Proposal §2.4, WareTwin does **not** claim that integrated warehouse optimization or the use of a metaheuristic is novel in isolation. Instead, this matrix documents the exact modeling assumptions, decision boundaries, algorithms, and evaluation data of every closely related study cited in `Project+Proposal.pdf` so that:
1. Published numerical gains obtained under different physical layouts or data assumptions are **never transferred directly** as baseline benchmarks (`Proposal §4.6`).
2. WareTwin's exact modeling scope (4 configurable zones, dedicated robot lanes, one-directional shared conveyor with timed multi-merge reservations, finite zonal local buffers, atomic whole-order consolidation, readiness-order packing, rolling-horizon updates, and controlled component-contribution experiments `B1–P1` + H3) is explicitly positioned relative to each reference.

---

## 2. Core Research Literature Comparison Matrix (Proposal Table 1 & §2.1–§2.3)

| Reference | Warehouse Topology & Physical Model | Decision Scope | Algorithm / Method | Dynamic / Uncertainty Handling | Evaluation Data & Primary Metric | Relation & Key Difference in WareTwin |
|---|---|---|---|---|---|---|
| **Gzara et al. (2020)** — *INFORMS J. Optim.*, 2(4), 273–296 | Multi-aisle e-commerce order consolidation wall / tote-processing stage after picking | Carrier/tote processing sequence & order consolidation | Mathematical programming (MIP), Simulated Annealing, Branch-and-Price | Static batch / deterministic sequence formulation | Real e-commerce warehouse tote data; total order completion time & consolidation occupancy | Demonstrates consolidation sequence alone strongly affects completion time. WareTwin extends sequencing upstream to **jointly optimize zonal preparation priorities and timed conveyor entry reservations** under finite buffers. |
| **Zhong et al. (2022)** — *Eur. J. Oper. Res.*, 301(1), 67–81 | E-commerce picking & packing stations | Integrated picking and packing planning vs. separate planning | Integrated optimization model evaluated against decoupled stage planning | Evaluated across varying order/resource conditions | Real warehouse data; order completion & stage integration benefit | Shows integration benefit is conditional on order and resource intensity (matching WareTwin's empirical finding: strong in `near_capacity`/`hot_zone`, neutral in sparse `low_load`). WareTwin explicitly adds **timed shared-conveyor merge intervals and finite local/consolidation buffers**. |
| **Barnhart et al. (2024)** — *INFORMS J. Optim.*, 7(3), 171–194 | Robotic fulfillment center (Amazon Robotics collaboration); multi-station item-shelf & order-station network | Joint order-station assignment, item-shelf assignment, scheduling, workload & congestion | Learn-then-optimize Large-Scale Neighborhood Search (LNS) | Workload & congestion dynamics | Industrial robotic warehouse scenarios; throughput / completion efficiency | Establishes large-scale integrated robotic scheduling & congestion awareness. WareTwin intentionally keeps ML optional (`§4.2`/`§5.3`) and focuses on **local zone agents coordinated by a global timed-reservation planner** with strict zero-leakage candidate rollouts. |
| **Kato & Okumura (2026)** — *arXiv:2605.13035* | Multi-branch conveyor network routing parcels to fixed destination stations | Joint collision-free conveyor routing & order-contiguous (successive) parcel arrivals | Online collision-free conveyor planning with realized-movement preservation | Online replanning preserving physical positions of in-transit carriers | Synthetic conveyor network benchmarks; completion of last carrier | Directly inspires WareTwin's **state-preserving online replanning** principle (`§4.5`). Unlike Kato & Okumura, WareTwin does **not** force contiguous conveyor arrivals; instead it tracks **incomplete orders explicitly in a finite consolidation area** and optimizes **average packing completion time** (Equation 1). |
| **Wang et al. (2026)** — *Mathematics*, 14(19), 3614 | Multi-zone e-commerce warehouse with picking zones & packing stage | Integrated batching, picker assignment, and picking/packing sequencing | Mathematical model + heuristic optimization framework | Multi-zone workload coordination | Synthetic multi-zone e-commerce instances; order completion & packing synchronization | Addresses multi-zone picking-packing integration. WareTwin isolates the exact contribution of **dynamic timed conveyor reservations**, **joint preparation-conveyor search (`P1 vs B3`)**, **search operator choice (`P1 vs B4/B2`)**, and **H3 interruption replanning (`replanning vs simple_repair`)** under equal physical rules and budgets. |
| **Xie et al. (2019)** — *arXiv:1902.03092* | Robotic Mobile Fulfillment System (RMFS) where robots bring movable pods/shelves to picking stations | Joint order assignment and shelf/pod assignment | Optimization models for RMFS picking | Static / multi-order assignment | RMFS synthetic benchmarks; station throughput & travel | Highlights layout dependency: RMFS moves shelves to pickers, whereas WareTwin models **fixed-zone robot preparation feeding a one-directional shared conveyor**, requiring explicit documentation so RMFS results are not extrapolated directly. |

---

## 3. Metaheuristic & Encoding Foundation References (§2.3 & §4.3)

| Reference | Domain & Method | Specific Adoption & Adaptation in WareTwin |
|---|---|---|
| **Mirjalili et al. (2014)** — *Adv. Eng. Softw.*, 69, 46–61 | Original Grey Wolf Optimizer (GWO): synchronous population update guided by $(\alpha, \beta, \delta)$ leaders with linearly decaying exploration parameter $a(t) = 2(1 - t/T_{\max})$ | Implemented verbatim in `packages/warehouse_core/optimization/gwo.py` (`standard_synchronous_elitist_gwo`) with persistent elitist leader preservation, deterministic `algorithm_seed`, and equal evaluation budgets (`B=12`, `Pop=4` frozen via pilot study). No global-optimum guarantee is claimed. |
| **Komaki & Kayvanfar (2015)** — *J. Comput. Sci.*, 8, 109–120 | Continuous-to-discrete random-key decoding for GWO applied to two-stage assembly flow-shop scheduling with release times | Adapted in `packages/warehouse_core/optimization/representation.py` using **two separate continuous random-key vectors** (preparation priorities + conveyor-entry priorities) decoded deterministically into legal task sequences and converted into physically feasible schedules via the shared `ScheduleBuilder`. |

---

## 4. Industrial Context & Toolchain References (§2.1, §4.8, Appendix A)

| Reference | Category | Role in WareTwin |
|---|---|---|
| **Brown (2022)** — *Amazon Science* | Industrial motivation | Documents how excessive robot density creates congestion and why task selection and motion coordination govern item flow; cited strictly as industrial context (WareTwin uses synthetic scenarios, never Amazon data). |
| **Cainiao (n.d.)** — *Logistics Technology* | Industrial motivation | Illustrates industrial warehouse execution/control systems coordinating robots, picking stations, and smart scheduling; cited strictly as industrial context (WareTwin is not a replica of a Cainiao facility). |
| **FastAPI (n.d.)** | Backend framework | Powers the isolated research session REST/WebSocket API (`apps/api/app/research/`) and preserved legacy endpoints while keeping `packages/warehouse_core/` pure Python standard library. |
| **Three.js (n.d.)** & **React Three Fiber (n.d.)** | 3D visualization toolchain | Renders the authoritative Python simulation state in `apps/web/src/components/research/` (4 zones, robots, buffers, carriers, merge points, consolidation, packing, dispatch) without duplicating simulation logic in the browser. |

---

## 5. Finalized Decision Scope & Assumption Alignment Summary

| Dimension | Finalized WareTwin Scope (Verified in Frozen Protocol v1.0.0) | Explicitly Out of Scope (`Proposal §1.3`) |
|---|---|---|
| **Warehouse Geometry** | 4 configurable zones (`Z1–Z4`), dedicated per-robot service lanes, 1 one-directional shared conveyor, finite zonal local buffers, finite whole-order consolidation area, configurable packing stations | General multi-robot aisle path/route optimization, multi-floor lifts inside `#research` (isolated in legacy `#warehouse`), physical PLC control |
| **Decision Variables** | Joint preparation priority sequence + conveyor-entry priority sequence (`P1`, `B4`); conveyor-only priority sequence (`B3`); deterministic rules (`B1` FIFO, `B2` order-oriented) | Inventory/SKU slotting, procurement, external vehicle/shipment routing |
| **Shared Fixed Rules Across `B1–P1`** | Earliest-expected-completion + battery-suitable robot assignment (`choose_robot`), readiness-order packing (`start_packing`), atomic whole-order consolidation reservation released on packing transfer, multi-merge + exit-clearance `ReservationBook`, common `ScheduleBuilder` | Policy-specific physical shortcuts or soft-penalty constraint relaxation |
| **Prediction & Uncertainty** | Separate `PhysicalPredictor` and online Bayesian-shrunk `HistoricalPredictor` (`prior_weight = 3.0`), CRN `orders`/`disruptions`/`preparation` streams, zero future leakage (`CandidateEvaluator`) | Mandatory RL, deep learning, or LLM-based scheduling; unvalidated real-facility personal data |
| **Experimental Protocol** | Disjoint calibration (`8001..8005`, `9001..9010`) vs. final evaluation (`1001..1030`, 30 seeds/regime) across 13 regimes, Groups A–D (`2,700` verified runs), paired Wilcoxon + Holm–Bonferroni + 95% bootstrap CIs (`docs/FROZEN_PROTOCOL.md`, `docs/FINAL_RESULTS_REPORT.md`) | Direct numerical comparison against heterogeneous external-paper benchmarks |
