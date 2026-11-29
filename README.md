# WareTwin — Hierarchical Multi-Zone Warehouse Digital Twin & Optimization Laboratory

**Integrated Optimization of Order Preparation and Conveyor Flow in Multi-Zone Warehouses** — İstinye University · Department of Software Engineering Capstone Project

---

## Architecture Overview

WareTwin implements a strict hierarchical multi-agent coordination architecture backed by a single authoritative Python simulation engine (`packages/warehouse_core`) and visualized through one unified advanced 3D industrial warehouse (`apps/web`):

```text
Zone Agents (Z1..Zk) -> Global State Aggregation -> Global Coordinator
  -> Selected Decision Policy (B1 FIFO / B2 Order-Aware / B3 Conveyor GWO / B4 Local Search / P1 Integrated GWO)
  -> Common ScheduleBuilder -> Physical Invariant Validation -> Approved Plan (v#)
  -> Zone Execution & Shared Resources -> ZoneExecutionFeedback -> Unified 3D Research Warehouse
```

### Folder Structure

```text
WareHouse/
├── ai_models/ (-> packages/warehouse_core)  # Authoritative Physics, Agents & Optimization Core
│   ├── coordination/                        # ZoneAgent, GlobalStateAggregator, GlobalCoordinator, Messages
│   ├── optimization/                        # Grey Wolf Optimizer (GWO), Local Search, Eq. 1 Evaluator
│   ├── policies/                            # B1 FIFO, B2 Order-Aware, B3 Conveyor GWO, B4 LS, P1 GWO
│   ├── planning/                            # Common ScheduleBuilder & Timed Merge Reservations
│   ├── prediction/                          # Leak-free Historical & Physical Duration Predictors
│   ├── resources/                           # Robots, Battery/Charging, Buffers, Conveyor, Packing
│   ├── simulation/                          # Discrete-time Engine, CRN Scenarios & Hard Invariants
│   └── telemetry/                           # Reproducible Manifests, Checksums & Replay Parity
├── backend/   (-> apps/api)                 # FastAPI + WebSocket + Diagnostics, Arena & Reporting API
├── frontend/  (-> apps/web)                 # React + TypeScript + Three.js Unified 3D Research Workbench
├── packages/contracts/                      # Versioned Wire Schema v2.0 (Python / TypeScript / JSON)
├── apps/runner/                             # Headless Resumable Multi-Seed Experiment Runner
├── experiments/                             # 13 Scenarios, Frozen v1.0.0 Protocol & Statistical Pipeline
├── docs/                                    # Architecture, Reproducibility, Traceability, Results & Archive
│   ├── ARCHITECTURE_AND_CLEANUP_MANIFEST.md # Dependency map, Mermaid diagrams & cleanup manifest
│   ├── BENCHMARK_REPRODUCIBILITY.md         # 2,700-run provenance & semantic parity replays
│   ├── PROPOSAL_TRACEABILITY.md             # Proposal requirements traceability matrix
│   ├── results/                             # Frozen 30-seed analysis JSON & 10 publication SVG figures
│   └── archive/                             # Restored verbatim historical benchmark docs (rev 5538385)
├── shared/layouts/                          # Multi-size warehouse layout presets
├── scripts/                                 # Contract sync, layout selector & full validation scripts
└── tests/                                   # Multi-agent, physics, GWO, API, audit & parity test suites
```

---

## Installation & Quick Start

### Prerequisites
- Python 3.11+ (`apps/api/.venv`)
- Node.js 20+ & npm (`apps/web/node_modules`)

### Setup
```bash
# Python backend virtual environment
python3 -m venv apps/api/.venv
apps/api/.venv/bin/pip install -r apps/api/requirements.txt

# Frontend dependencies
npm --prefix apps/web install
```

### Launch Unified Application
```bash
# Starts authoritative FastAPI backend (127.0.0.1:8000) + Unified 3D Web App (127.0.0.1:5173)
bash start.sh large
```

### Application Routes
- **Unified Advanced 3D Research Warehouse (Default):** http://127.0.0.1:5173/ (`#research`, `#warehouse`)
- **Synchronized 5-Model (+H3) Comparison Arena:** http://127.0.0.1:5173/#arena
- **Models & Orchestration Observatory:** http://127.0.0.1:5173/#models
- **Storefront / Order Tracking / Operations Admin:** http://127.0.0.1:5173/#shop · `#track` · `#admin`
- **Isolated Multi-Floor / Commerce Compatibility View:** http://127.0.0.1:5173/#legacy-warehouse
- **FastAPI Swagger Docs:** http://127.0.0.1:8000/docs

---

## Verification & Experiments

```bash
# Full Python test suite (hierarchical agents, physics, GWO, API, reproducibility & legacy)
TWIN_DB=/tmp/twin_test.db apps/api/.venv/bin/python -m pytest tests apps/api/tests -q

# Frontend unit tests + TypeScript typecheck + production build
npm --prefix apps/web test
npm --prefix apps/web run build

# Contract schema sync + navigation reachability checks
apps/api/.venv/bin/python scripts/export_contracts.py --check
apps/api/.venv/bin/python scripts/validate_navigation.py --preset all

# Real Playwright Chromium 20-step acceptance & backend-to-3D parity E2E suite (while server is running)
NODE_PATH="$PWD/apps/web/node_modules" node apps/web/tests/e2e_research_lab.mjs

# Headless reproducible batch run (example)
PYTHONPATH=packages apps/api/.venv/bin/python -m apps.runner batch --scenario balanced --policy all --seeds 2 --budget 6
```
