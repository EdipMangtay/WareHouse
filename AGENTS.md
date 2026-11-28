# AGENTS.md — WareTwin Capstone Project Governance & Engineering Rules

## Project Identity

- **Project Title:** Integrated Optimization of Order Preparation and Conveyor Flow in Multi-Zone Warehouses
- **Repository:** `https://github.com/EdipMangtay/WareHouse`
- **Academic Program:** B.Sc. Software Engineering Capstone Project, İstinye University (Department of Software Engineering)
- **Authors:** Tuana Harmankaya (2309111029), Ali Edip Mangtay (210911044)
- **Supervisor:** Assoc. Prof. Bahman Arasteh Abbasabad
- **Primary Source of Requirements & Academic Commitments:** `Project+Proposal.pdf` (located in repository root; treat as authoritative over informal notes).

---

## Permanent Development Rules

Every agent and contributor working on this repository MUST follow these non-negotiable rules:

1. **Preserve all existing working functionality.** Do not break legacy warehouse simulation, commerce/storefront, navigation, 3D visualization, research API, runner, or existing tests.
2. **Do not rewrite the project from scratch.** Evolve the existing modular monorepo incrementally.
3. **Keep the Python research simulation as the single authoritative source of operational state.** Browser/TypeScript layers render snapshots, interpolate visually, and send validated commands; they must never compute alternate authoritative completion times, task transitions, or independent simulation progress.
4. **Preserve the existing warehouse, storefront, navigation, and 3D assets.** Keep `#warehouse`, `#shop`, `#track`, `#admin`, layout presets (`small`, `medium`, `large`, `mega`, `legacy`), shared procedural robot/rack assets, cameras, and navigation diagnostics intact.
5. **Keep legacy commercial simulation results separate from scientific research results.** Never mix `#warehouse` / `packages/warehouse_core/legacy` / SQLite commerce metrics with `#research` / `packages/warehouse_core` scientific experiment data.
6. **Maintain a modular, testable, understandable architecture.** Keep clean boundaries across `domain`, `resources`, `planning`, `coordination`, `policies`, `optimization`, `prediction`, `simulation`, `telemetry`, `contracts`, `apps/api`, `apps/runner`, and `apps/web`.
7. **Use identical physical rules across all experimental policies.** All policies (`B1` FIFO, `B2` order-oriented rule, `B3` GWO conveyor-only, `B4` integrated local search, `P1` integrated GWO, and `P1` simple-repair comparison) must share the exact same robot assignment rule, packing policy, buffer/consolidation capacities, conveyor safety headway, physical checks, observable information, and (for search policies) equal computational budget.
8. **Never fabricate test results, experimental improvements, benchmarks, or academic findings.** Report only actually executed test runs, measured metrics, and verified experimental artifacts—including neutral or negative hypothesis findings.
9. **Never allow an optimizer to violate physical constraints to obtain a better objective value.** Safe carrier separation, local buffer capacity, consolidation admission capacity, item/carrier conservation, exclusive resource ownership, and complete-order arrival before packing are hard constraints—never relaxable soft penalties.
10. **Do not add unnecessary frameworks or complexity.** Stick to the established Python 3 + FastAPI + Pydantic + standard-library core and React + TypeScript + Three.js (R3F) + Zustand frontend toolchain.
11. **Do not implement unrelated features outside the approved proposal.** Keep out-of-scope features (e.g., city/drone delivery, live payment/auth, procurement, shipment routing, unrequested ML frameworks) out unless explicitly authorized as an extension after core validation.
12. **Preserve reproducibility using deterministic seeds and versioned configurations.** Separate external scenario seeds (and independent `orders`, `disruptions`, `preparation` streams) from internal optimization `algorithm_seed`; persist resolved configs, seeds, budgets, software/source hashes, and hardware metadata with every run.
13. **Implement actual working code, not placeholder functions or mock results.** Every feature, metric, policy, and UI inspector view must operate on real simulation/experiment outputs.
14. **Protect existing uncommitted changes.** Never run destructive git commands (`git reset --hard`, `git checkout --`, `git clean`) or delete untracked user files (including `Project+Proposal.pdf`).
15. **Do not automatically push or merge changes without authorization.** Leave commits, merges, and pushes to explicit user instruction.

---

## Architecture & Authoritative Ownership Boundaries

| Layer | Path | Authority & Responsibility |
|---|---|---|
| Research Simulation Core | `packages/warehouse_core/` (`domain`, `resources`, `planning`, `coordination`, `policies`, `optimization`, `prediction`, `simulation`, `telemetry`) | Pure Python standard library. Sole operational authority for scientific experiments and `#research` live sessions. Zero FastAPI/Pydantic/UI dependencies. |
| Legacy Navigation & Commerce Engine | `packages/warehouse_core/legacy/`, `apps/api/app/commerce.py`, `apps/api/app/routing.py`, `apps/api/app/navigation_api.py` | Preserved 100 ms multi-floor/large warehouse simulation, SQLite demo storefront, and navigation lab (`#warehouse`, `#shop`, `#track`, `#admin`). Strictly isolated from research KPIs. |
| Versioned Wire Contracts | `packages/contracts/research.py`, `research.ts`, `research.schema.json`, `packages/contracts/legacy/` | Canonical API/WS schema (`schema_version = "2.0"` for research, `"1.0"` for legacy). Keep JSON schema in sync via `scripts/export_contracts.py`. |
| API & Session Service | `apps/api/app/research/`, `apps/api/app/main.py`, `apps/api/research.py` | Command validation, idempotency (`command_id`), per-session locking, WS snapshot streaming, and ZIP artifact export. No domain scheduling logic here. |
| Headless Experiment Runner | `apps/runner/main.py` | Single and batch reproducible runs invoking the exact same `Simulation` class as the API. |
| Experiment Scenarios & Analysis | `experiments/scenarios/`, `experiments/analyze.py` | Version-controlled JSON scenario definitions and paired statistical comparison scripts. Raw outputs live in gitignored `experiments/results/`. |
| Frontend Application | `apps/web/src/` (`ResearchApp.tsx`, `WarehouseApp.tsx`, `commerce/`, `components/`, `assets/`) | Display, selection, camera/layer controls, decision/order inspection, and command dispatch. No local authoritative simulation fallback in production routes. |

---

## Hard Physical & Scientific Invariants

Every real simulation step and every candidate rollout inside `CandidateEvaluator` must enforce `packages/warehouse_core/simulation/invariants.py`:

- **No item loss or duplication:** `orders` ↔ `items` ↔ `tasks` ↔ `carriers` ↔ `packages` maintain strict 1-to-1 conservation.
- **No unsafe belt separation:** Active `ON_BELT` carriers must maintain at least `carrier_length_m + safe_gap_m` spacing across all merges and exit clearance.
- **No buffer or consolidation overflow:** Zonal local claims (`PREPARING` + `READY`) never exceed `zone.buffer_slots`; reserved consolidation slots never exceed `config.consolidation_slots`.
- **Whole-order consolidation admission:** Admission reserves slots for all components of an order atomically to prevent partial-order deadlock.
- **No premature packing:** Packing starts only after 100% of an order's items have arrived at `CONSOLIDATION`.
- **Exclusive resource ownership:** Each robot executes at most one task at a time; each packing station packs at most one order at a time; interruptions preserve physical state without teleporting items or losing tasks.
- **Zero future leakage in optimization:** `CandidateEvaluator` must strip future arrivals and future incidents, replace hidden realized processing durations with observable predictor estimates, score all candidates on the exact same frozen open-order cohort, and never mutate live simulation state or live RNG streams.

---

## Phase Workflow & Mandatory Reporting Standard

1. **Complete only the requested phase.** Do not automatically proceed to the next phase without explicit user approval.
2. **Keep `docs/PROJECT_PROGRESS.md` synchronized** with real, verified status after each completed phase.
3. **Every phase delivery report MUST include all five sections:**
   - **Changed Files** (exact file paths created, modified, or deleted)
   - **Implemented Functionality** (concrete working behavior tied to proposal requirements)
   - **Actual Executed Tests** (exact commands run and verbatim observed pass/fail counts and warnings—never estimated or copied from older runs)
   - **Remaining Limitations** (explicit technical, methodological, or scope limits still open)
   - **Acceptance Criteria** (verifiable pass/fail checklist for the completed phase)

---

## Standard Verification Commands

Run from repository root (`/Users/mangtay/Desktop/WareHouse`):

```bash
# Full Python test suite (research core + API + legacy/commerce/navigation)
TWIN_DB=/tmp/twin_test.db apps/api/.venv/bin/python -m pytest tests apps/api/tests -q

# Focused research core & API tests
apps/api/.venv/bin/python -m pytest tests -q

# Frontend unit/regression tests
npm --prefix apps/web test

# Frontend TypeScript check + production build
npm --prefix apps/web run build

# Contract JSON schema sync verification
apps/api/.venv/bin/python scripts/export_contracts.py --check

# Legacy layout navigation reachability check (all presets)
apps/api/.venv/bin/python scripts/validate_navigation.py --preset all

# Headless smoke batch (validation only — not statistical benchmark)
apps/api/.venv/bin/python -m apps.runner batch --scenario balanced --policy all --seeds 2 --budget 6
```
