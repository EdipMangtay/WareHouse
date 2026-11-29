# WareTwin — Architecture, Hierarchical Multi-Agent Orchestration & Cleanup Manifest

## 1. Hierarchical Multi-Agent Coordination Architecture

Every independent scientific simulation (`packages/warehouse_core/simulation/engine.py`) owns its own `ZoneAgent` instances (one per configured zone), one `GlobalStateAggregator`, and one `GlobalCoordinator` (`packages/warehouse_core/coordination/`). All operational state and decisions originate exclusively in Python.

```mermaid
flowchart LR
    subgraph ZA["Zone Agents (Z1..Zk)"]
        Z1["ZoneAgent Z1<br/>Robots · Buffer · Battery · Queue"]
        Z2["ZoneAgent Z2<br/>Robots · Buffer · Battery · Queue"]
        Z3["ZoneAgent Z3<br/>Robots · Buffer · Battery · Queue"]
        Z4["ZoneAgent Z4<br/>Robots · Buffer · Battery · Queue"]
    end

    AGG["GlobalStateAggregator<br/>Consistent (tick, time_s)<br/>Zero Future Leakage"]
    COORD["GlobalCoordinator<br/>Rolling Horizon · Triggers<br/>Commitment Protection"]
    POL["Selected Decision Policy<br/>B1 FIFO · B2 Order-Aware<br/>B3 Conveyor GWO · B4 Local Search<br/>P1 Integrated GWO · H3 Simple Repair"]
    SB["Common ScheduleBuilder<br/>Earliest Robot · Safe Headway<br/>Buffer & Consolidation Admission"]
    VAL["Physical Validation & Invariants<br/>No Overflow · No Collision<br/>No Early Packing · 1:1 Conservation"]
    PLAN["Approved Plan (v#)<br/>Preparation & Conveyor Priorities<br/>Timed Merge Reservations"]
    EXEC["Zone Agents Execution & Shared Resources<br/>Conveyor · Consolidation · Packing"]
    FB["ZoneExecutionFeedback<br/>Accepted · Deferred · Charging · Faults"]

    Z1 --> AGG
    Z2 --> AGG
    Z3 --> AGG
    Z4 --> AGG
    AGG --> COORD
    COORD --> POL
    POL --> SB
    SB --> VAL
    VAL --> PLAN
    PLAN --> EXEC
    EXEC --> FB
    FB --> ZA
```

## 2. Unified Advanced 3D Warehouse Rendering Pipeline

The primary research workspace (`#research` and `#warehouse`, plus default `/`) renders the authoritative Python `ResearchSnapshot` through an explicit rendering-state adapter into the unified industrial 3D warehouse without ever consuming legacy operational state:

```mermaid
flowchart TB
    CORE["Python warehouse_core.Simulation<br/>Single Authoritative State (schema v2.0)"]
    API["FastAPI Research Service<br/>/sessions · /stream (WS) · /diagnostics · /arenas · /batch · /report"]
    STORE["useResearch Zustand Store<br/>Visual Camera / Quality / Layout Prefs Only"]
    ADAPT["researchWarehouseAdapter.ts<br/>1:1 Backend Entities -> Hall, Racks, Chargers, Obstacles, Heatmap, Parity"]
    SCENE["AdvancedResearchScene.tsx<br/>RoomEnvironment IBL · ACESFilmic · N8AO/Bloom/SMAA<br/>RackInstances (LOD) · HumanoidRobot · Laser Scanners<br/>8 Camera Modes · Walk Collision · Mini-Map · Fullscreen"]
    DOCK["Live Optimization Control Center Dock<br/>Agent Inspector · Eq.1 Objective · GWO Trace<br/>Explainable Decisions · Replanning/H3 · Stress · Reports/Batch"]

    CORE --> API
    API --> STORE
    STORE --> ADAPT
    ADAPT --> SCENE
    API --> DOCK
```

### Route Consolidation & Legacy Isolation

| Route | View | Authoritative Engine | Scope |
|---|---|---|---|
| `/`, `#research`, `#warehouse` | `ResearchApp` (`AdvancedResearchScene`) | `packages/warehouse_core` | Unified Advanced 3D Research Laboratory |
| `#arena` | `ArenaPage` | 5–6 lockstep `warehouse_core` engines | Synchronized single-seed live multi-model comparison |
| `#models` | `ModelsPage` | `warehouse_core` + `docs/results/final_analysis.json` | Algorithm mechanics & 30-seed campaign matrix |
| `#shop`, `#track`, `#admin` | Commerce UI | Isolated legacy `SimEngine` + SQLite | Storefront & order tracking demo (strictly isolated) |
| `#legacy-warehouse` | `WarehouseApp` | Isolated legacy `SimEngine` | Explicitly badged multi-floor navigation & commerce compatibility view |

---

## 3. Repository Cleanup Manifest (Phase 12)

Every file classification below was verified against static imports, dynamic imports, routes, API endpoints, scripts, CI workflows, build configuration, and tests prior to action.

### CREATED (New Architecture & Verification)
| File | Reason |
|---|---|
| `packages/warehouse_core/coordination/messages.py` | Typed `RobotObservation`, `ZoneObservation`, `ZoneExecutionFeedback`, `GlobalObservation`, and `CoordinatorCycleRecord` dataclasses. |
| `packages/warehouse_core/coordination/aggregator.py` | Explicit `GlobalStateAggregator` enforcing consistent-timestamp observations and zero future leakage. |
| `apps/api/app/research/diagnostics.py` | Exact Equation 1 breakdowns, GWO wolf trace reconstruction, Local Search move diffs, comparable-state Replanning/H3 counterfactuals, stress overrides, and live `agent_orchestration` export. |
| `apps/api/app/research/arena.py` | Synchronized 5-model (+ optional H3 `simple_repair`) Comparison Arena over identical external realizations. |
| `apps/api/app/research/reporting.py` | Case persistence, CRN-paired multi-seed background batch runner, and stdlib `PDF`/`CSV`/`JSON`/`SVG` exporters. |
| `apps/web/src/components/research/scene/researchWarehouseAdapter.ts` | Explicit 1-to-1 authoritative rendering adapter mapping `ResearchSnapshot` directly onto the REAL 180×120×14 m large warehouse (`active_layout.json`, 247 racks, Zone 1..Zone 4 quadrants `ZONE_A..D`, 24 exterior/induction/exit conveyors, SORT-01..05, PACK-01..05, 16 chargers, 4 docks) + backend-to-3D parity telemetry. |
| `apps/web/src/components/research/scene/LargeResearchWarehouse.tsx` | Primary and sole 3D large-warehouse renderer reusing shared `WarehouseShell` (with Zone 1–4 concrete floor stamps), `RackInstances` (all 247 five-level LOD racks), `IndustrialDetails`, 24 animated conveyor segments, industrial workbenches, 16 charging stations, and Zone 1–4 quadrant overlays — strictly driven by Python `ResearchSnapshot` with zero legacy simulation state. |
| `apps/web/src/components/research/scene/AdvancedCameraRig.tsx` | 8 camera modes (Orbit, Ortho Top-Down, Isometric, First-Person Walk with corridor collision, 1st & 3rd-Person Robot Follow with `clampCameraBoom`, Cinematic), exposure, perf monitor, and quality post-processing. |
| `apps/web/src/components/research/scene/Research2DMapView.tsx` | Authoritative 2D Plan, live utilization Heatmap, and interactive Mini-Map + Walk hold pad. |
| `apps/web/src/components/research/scene/AdvancedResearchScene.tsx` | Unified primary 3D Research Warehouse Workbench viewport with Fullscreen & Immersive modes. |
| `apps/web/src/components/research/AgentOrchestrationPanel.tsx` | Live Multi-Agent Orchestration Inspector showing Zone Agents, Global State Aggregation, Global Coordinator, communication pipeline, and local execution feedback. |
| `apps/web/src/components/research/{ObjectiveInspector,GwoVisualizer,ExplainableDecisionPanel,ReplanningViewer,StressControlPanel,ReportBatchCenter,GuidedResearchWorkflow,diagnosticsTypes}.ts(x)` | Modular live research laboratory panels. |
| `apps/web/src/pages/ArenaPage.tsx`, `apps/web/src/styles/arena.css` | Synchronized 5-model (+H3) Comparison Arena page and styles. |
| `tests/test_hierarchical_orchestration.py`, `tests/test_research_laboratory_extensions.py`, `apps/web/tests/e2e_research_lab.mjs` | Multi-agent architecture, hand-calculated Eq. 1, API/Arena/Batch/Report, and 20-step real Playwright Chromium E2E + 3D parity verification suites. |
| `packages/warehouse_core/domain/topology.py` | Pure-Python physical geometry & topology loader importing `shared/layouts/large.json` (`180 × 120 × 14 m`, `247` racks, `247` shelf locations, `24` conveyor segments / `523.7 m` CCW perimeter loop, `5` SORT benches = `20` unique consolidation slots, `5` PACK stations, `16` exclusive charging stations, `2` outbound docks, `O(1)` 1 m rack collision index, verified 0-collision aisle routes). |
| `experiments/scenarios/large_warehouse_v1/*.json` | 5 separately versioned `large_warehouse_v1` scenarios (`large_balanced`, `large_multi_zone`, `large_hot_zone`, `large_near_capacity`, `large_disruptions`), strictly separate from frozen `experiments/scenarios/*.json`. |
| `experiments/run_large_warehouse_campaign.py` | Controlled CRN-paired multi-seed campaign runner & paired statistical analyzer for `large_warehouse_v1` (`docs/results/large_warehouse_v1_analysis.json`). |
| `tests/test_large_warehouse_physical.py` | Dedicated physical validation, zero rack-collision, finite charging contention, CRN shelf determinism, and API integration test suite for `large_warehouse_v1`. |
| `docs/LARGE_WAREHOUSE_V1_VALIDATION.md` | Physical model specification, invariant verification, independent 130-run controlled campaign results, performance profile, and explicit separation from `benchmark_4zone`. |
| `docs/ARCHITECTURE_AND_CLEANUP_MANIFEST.md`, `docs/BENCHMARK_REPRODUCIBILITY.md`, `docs/PROPOSAL_TRACEABILITY.md` | Up-to-date architectural, reproducibility, and proposal traceability documentation. |

### REFACTORED (Preserved Capabilities, Corrected Responsibilities)
| File | Reason |
|---|---|
| `packages/warehouse_core/coordination/zone.py` | Upgraded `ZoneAgent` with 22-field timestamped `observe_state()` and structured `execute()` returning `ZoneExecutionFeedback` while maintaining 100% deterministic semantic parity. |
| `packages/warehouse_core/coordination/coordinator.py` | Introduced explicit per-engine `GlobalCoordinator` orchestrating `ZoneAgent -> GlobalStateAggregator -> Policy -> ScheduleBuilder -> Validation -> ZoneExecutionFeedback` with 100% deterministic replay parity. |
| `packages/warehouse_core/simulation/engine.py` | Bound dedicated `GlobalCoordinator` instance to each independent `Simulation`. |
| `apps/web/src/components/scene/RackInstances.tsx` | Decoupled `racks` prop (`racks = layout.racks`) so shared industrial LOD racks render seamlessly in both the unified Research Warehouse and isolated legacy compatibility view. |
| `apps/web/src/state/research.ts` | Extended with visual-only camera modes, quality presets, cutaway, exposure, walk speed, mini-map, immersive toggle, and persisted panel sizes (`localStorage`). |
| `apps/web/src/pages/ResearchApp.tsx`, `EventDock.tsx`, `SessionSetup.tsx`, `ResearchToolbar.tsx` | Unified around `AdvancedResearchScene`, resizable persistent panels, warehouse configuration profiles, Multi-Agent Inspector, and 12-step guided workflow. |
| `apps/web/src/App.tsx`, `apps/web/src/pages/WarehouseApp.tsx` | Consolidated `/`, `#research`, and `#warehouse` onto the unified Advanced 3D Research Warehouse; explicitly isolated legacy multi-floor/commerce view under `#legacy-warehouse`. |
| `apps/web/src/components/ops/Modals.tsx` | Inlined 5-line `percText` helper to sever its sole dependency on dead `RightPanels.tsx`. |
| `tests/test_final_audit.py` | Preserved historical manifest checksum checks untouched while validating semantic-preserving replay parity across all 5 policies + H3 `simple_repair`. |

### ARCHIVED (Restored Verbatim From Historical Benchmark Revision `5538385`)
| File | Reason |
|---|---|
| `docs/archive/FINAL_VALIDATION.md` | Historical pre-refactoring audit record (`5538385`, `core_source_sha256 = d9585f78...`). Marked with provenance header. |
| `docs/archive/FINAL_RESULTS_REPORT.md` | Frozen 2,700-run statistical hypothesis report (`H1–H3`). |
| `docs/archive/REQUIREMENTS_TRACEABILITY.md` | Historical proposal traceability matrix at benchmark freeze. |
| `docs/archive/LITERATURE_MATRIX.md` | Literature comparison matrix (`O1`). |
| `docs/archive/FROZEN_PROTOCOL.md` | Frozen v1.0.0 experimental protocol specification. |
| `docs/archive/PILOT_STUDY.md` | Disjoint-seed pilot calibration study (`8001–8005`). |
| `docs/archive/LICENSE_INVENTORY.md` | Third-party software dependency license inventory. |

### DELETED (Verified Zero Remaining References)
| File | Reason |
|---|---|
| `apps/web/src/components/panels/BottomPanels.tsx` | Dead legacy UI panel (0 static/dynamic/route/test references). |
| `apps/web/src/components/panels/LeftPanels.tsx` | Dead legacy UI panel (0 references). |
| `apps/web/src/components/panels/RightPanels.tsx` | Dead legacy UI panel (sole 5-line `percText` helper migrated into `Modals.tsx`). |
| `apps/web/src/components/shell/TopBar.tsx` | Dead legacy top bar (0 runtime references). |
| `apps/web/src/components/research/ResearchScene.tsx` | Superseded simplified research 3D scene; replaced by `AdvancedResearchScene.tsx` after passing 20-step E2E & backend-to-3D parity verification. |
| `apps/web/src/components/research/scene/WarehouseEnvironment.tsx` | Superseded simplified box floor/zone renderer. |
| `apps/web/src/components/research/scene/FlowResources.tsx` | Superseded simplified conveyor/station renderer. |
| `apps/web/src/components/research/scene/AdvancedWarehouseShell.tsx` | Superseded miniature 84×34 m 4-zone diorama shell; permanently removed and replaced by full-scale 180×120 m `LargeResearchWarehouse.tsx`. |
| `apps/web/src/components/research/scene/layout.ts` | Superseded miniature-diorama coordinate mapper; permanently removed and replaced by `researchWarehouseAdapter.ts`. |
| `apps/web/src/components/research/scene/CameraRig.tsx` | Superseded basic orbit-only camera rig; replaced by `AdvancedCameraRig.tsx`. |
| `apps/web/src/assets/models/ResearchRack.tsx` | Superseded primitive 3-box rack; replaced by shared `RackInstances.tsx` (LOD). |

### KEPT (Intact Production, Scientific, & Isolated Compatibility Assets)
- `Project+Proposal.pdf`, `AGENTS.md`, `LICENSE`
- `experiments/frozen_protocol.json`, `experiments/scenarios/*.json`, `experiments/results/final_v1/`, `docs/results/{final_completion_manifest.json,final_analysis.json,figures/*.svg}`
- `packages/warehouse_core/` (research core + isolated `legacy/` module required by commerce/navigation), `packages/contracts/`, `apps/runner/`
- `apps/api/app/{commerce.py,routing.py,navigation_api.py,main.py,research/*}`
- `apps/web/src/{commerce/*,pages/WarehouseApp.tsx,components/scene/*,components/views/*,components/warehouse/*,simulation/*,assets/models/HumanoidRobot.tsx}`
- `shared/layouts/`, `scripts/`, `tests/`, `apps/api/tests/`, `apps/web/tests/`
