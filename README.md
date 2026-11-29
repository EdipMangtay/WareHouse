# WareTwin — Multi-Zone Warehouse Digital Twin & Integrated Optimization

**Integrated Optimization of Order Preparation and Conveyor Flow in Multi-Zone Warehouses** — İstinye University · Department of Software Engineering Capstone Project

---

## Folder Structure

```text
WareHouse/
├── frontend/  (-> apps/web)             # React + TypeScript + Three.js 3D UI
│   └── src/
│       ├── pages/                       # Main routes (#research, #models, #warehouse)
│       ├── styles/                      # Design tokens & route stylesheets
│       ├── commerce/                    # Storefront (#shop), Tracking (#track), Admin (#admin)
│       ├── components/                  # Research 3D/inspectors, Warehouse 3D, UI primitives
│       ├── services/                    # REST + WebSocket API clients
│       ├── state/                       # Zustand stores
│       └── assets/                      # Procedural 3D robot & rack models
│
├── backend/   (-> apps/api)             # FastAPI + WebSocket + SQLite API
│   └── app/
│       ├── research/                    # Authoritative research session & results routes
│       ├── ai/                          # Legacy Copilot & VLM assistants
│       ├── main.py                      # API entrypoint
│       ├── commerce.py                  # Storefront & order tracking endpoints
│       └── navigation_api.py            # Warehouse navigation graph API
│
├── ai_models/ (-> packages/warehouse_core)  # Optimization, AI Models & Physics Core
│   ├── optimization/                    # Grey Wolf Optimizer (GWO) & Local Search
│   ├── policies/                        # B1 FIFO, B2 Order-Aware, B3 GWO-Conv, B4 LS, P1 GWO
│   ├── prediction/                      # Historical & physical duration predictors
│   ├── planning/                        # Shared ScheduleBuilder & Eq.1 CandidateEvaluator
│   ├── coordination/                    # Rolling-horizon replanning & H3 simple repair
│   ├── simulation/                      # Authoritative discrete-time physics & 7 invariants
│   ├── resources/                       # Robots, local buffers, belt, consolidation, packing
│   └── telemetry/                       # Reproducible manifests, hashes & metrics
│
├── experiments/                         # 13 scenarios, frozen protocol, runner & analysis
├── apps/runner/                         # Headless resumable batch experiment runner
├── packages/contracts/                  # Shared Python/TypeScript/JSON Wire Schema (v2.0)
├── docs/results/                        # Verified 30-seed JSON results & 10 SVG figures
├── shared/layouts/                      # Multi-size 3D warehouse presets (small–mega)
├── scripts/                             # Contract sync, layout selection & validation
└── tests/                               # Automated physics, GWO, API & audit tests
```

---

## Quick Start

```bash
# Start Backend (127.0.0.1:8000) + Frontend (127.0.0.1:5173)
bash start.sh large
```

### Live Views

- **Models & Orchestration:** http://127.0.0.1:5173/#models
- **3D Research Laboratory:** http://127.0.0.1:5173/#research
- **Large Warehouse 3D Twin:** http://127.0.0.1:5173/#warehouse
- **Storefront / Tracking / Admin:** http://127.0.0.1:5173/#shop · `#track` · `#admin`
- **API Docs:** http://127.0.0.1:8000/docs

---

## Verification & Experiments

```bash
# Run full Python + Frontend + Contract + Navigation suite
bash scripts/validate.sh

# Run reproducible headless batch (example)
PYTHONPATH=packages apps/api/.venv/bin/python -m apps.runner batch --scenario balanced --policy all --seeds 2 --budget 6
```
