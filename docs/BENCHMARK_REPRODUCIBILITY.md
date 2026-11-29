# WareTwin — Benchmark Integrity & Reproducibility Report

## 1. Frozen 2,700-Run Scientific Campaign Provenance

The frozen 30-seed comparative experiment campaign (`Groups A–D`, external seeds `1001..1030`, disjoint from pilot seeds `8001..8005`) remains **100% preserved and untouched**:

| Artifact | Status | Verification |
|---|---|---|
| `experiments/frozen_protocol.json` | Untouched | Protocol SHA-256 matches `final_completion_manifest.json` verbatim |
| `experiments/scenarios/*.json` (13 regimes) | Untouched | All 13 scenario SHA-256 checksums match `frozen_protocol.json` verbatim |
| `docs/results/final_completion_manifest.json` | Untouched | `status = COMPLETED_VERIFIED`, `2,700 / 2,700` completed, `0` failed, `0` open orders, `2,700 / 2,700` SHA-256 artifact checks |
| `docs/results/final_analysis.json` | Untouched | `completed_runs = 2,700`, `pilot_test_seed_overlap = False` |
| `docs/results/figures/*.svg` (10 publication figures) | Untouched | Served directly by `/api/research/results/figures/*` |
| `experiments/results/final_v1/` (raw manifests & traces) | Untouched | Preserved on disk for deterministic manifest replay |

## 2. Source Revision Classification (Phase 13)

| Revision | `core_source_sha256` | Change Classification |
|---|---|---|
| **Original Frozen Benchmark Baseline** (`5538385` / `ed9d9a5` / `11b94e9`) | `d9585f789275bfc977a5911f0d85e8b367bf1a04663247487ca099a7b9955201` | Original 2,700-run benchmark revision (historical manifests never edited) |
| **Hierarchical Multi-Agent Refactored Core** (Phase 2–15) | `af1d81b2b4f5a6d6d1bc38de7bd03f7e356e7db6ac55da3c97cfbbfd1d353e6c` | **Architectural refactoring with verified 100% deterministic semantic parity** (adds typed `ZoneObservation`, `GlobalStateAggregator`, per-engine `GlobalCoordinator`, and `ZoneExecutionFeedback` without altering RNG streams, scheduling order, physical rules, or decision outcomes) |
| **True `large_warehouse_v1` Physical Alignment Core** (current) | `6dd43ebb1b5f33d5dc5566b0f0181d2445ea69d61c4c74e1c17f8f45f56936f9` | **Separately versioned full-scale physical model addition (`large_warehouse_v1`) with verified 100% deterministic `benchmark_4zone` replay parity** (imports `shared/layouts/large.json` topology, 247 racks, 523.7 m directed perimeter belt, up to 64 active robots, 120 2-tier SORT put-wall slots, 5 PACK stations, 16 exclusive chargers; default `benchmark_4zone` paths, `to_dict()`, RNG streams, and outputs remain bit-exact) |

All frontend changes (Unified Advanced 3D Research Warehouse, Multi-Agent Inspector, Arena, Reporting UI) and API diagnostics changes are **visualization / diagnostic telemetry only** and live strictly outside `packages/warehouse_core/` and `apps/runner/`.

## 3. Verified Deterministic Semantic Parity Replays

Using `warehouse_core.telemetry.artifacts.replay_from_manifest(...)` directly against the untouched raw frozen run directories in `experiments/results/final_v1/`, the refactored hierarchical multi-agent core achieved **100% bit-for-bit deterministic parity** (`events_match = True`, `orders_match = True`, `decisions_match = True`, `metrics_match = True`, `artifacts_valid = True`) across all five policies (`B1–P1`), interruption regimes, and H3 `simple_repair`:

| Frozen Run Manifest | Policy / Mode | Replayed Events | Parity Result |
|---|---|---:|---|
| `group_a_primary/balanced-1001-fifo/run.json` | `B1` FIFO (`replanning`) | 330 | `EXACT_PARITY` |
| `group_a_primary/hot_zone-1001-order_aware/run.json` | `B2` Order-Aware (`replanning`) | — | `EXACT_PARITY` (verified in `test_final_audit.py`) |
| `group_a_primary/multi_zone-1001-order_aware/run.json` | `B2` Order-Aware (`replanning`) | 585 | `EXACT_PARITY` |
| `group_a_primary/multi_zone-1001-gwo_conveyor/run.json` | `B3` Conveyor GWO (`replanning`) | 585 | `EXACT_PARITY` |
| `group_a_primary/near_capacity-1001-local_search/run.json` | `B4` Local Search (`replanning`) | 829 | `EXACT_PARITY` |
| `group_a_primary/multi_zone-1001-gwo_integrated/run.json` | `P1` Integrated GWO (`replanning`) | 585 | `EXACT_PARITY` |
| `group_a_primary/belt_stop-1001-gwo_integrated/run.json` | `P1` Integrated GWO (`belt_stop`) | 428 | `EXACT_PARITY` |
| `group_a_primary/robot_failure-1001-gwo_integrated/run.json` | `P1` Integrated GWO (`robot_failure`) | 416 | `EXACT_PARITY` |
| `group_a_primary/packing_outage-1001-gwo_integrated/run.json` | `P1` Integrated GWO (`packing_outage`) | 413 | `EXACT_PARITY` |
| `group_b_h3_simple_repair/belt_stop-1001-gwo_integrated-simple_repair/run.json` | `P1` H3 `simple_repair` (`belt_stop`) | — | `EXACT_PARITY` (verified in `test_final_audit.py`) |

## 4. Scope Boundary Disclosure

- The frozen 2,700-run comparative results (`docs/results/final_analysis.json`) validate ONLY the **4-zone v1.0.0 baseline topology** (`benchmark_4zone`) defined in `experiments/frozen_protocol.json`. They are NEVER cited as empirical validation of `large_warehouse_v1`.
- The full-scale physical warehouse configuration (`large_warehouse_v1`, `180 × 120 × 14 m`, `247` racks, `523.7 m` directed perimeter conveyor, `20` SORT consolidation slots, `5` PACK stations, `16` exclusive charging bays, `layout_sha256 = 94150d2da128a64e...`) is separately versioned with its own scenarios (`experiments/scenarios/large_warehouse_v1/*.json`), independent validation suite (`tests/test_large_warehouse_physical.py`), and independent controlled CRN-paired multi-seed campaign (`docs/results/large_warehouse_v1_analysis.json`, documented in `docs/LARGE_WAREHOUSE_V1_VALIDATION.md`).
- Custom stress configurations or scaled warehouse profiles created via `SessionSetup` or `StressControlPanel` run through the exact same authoritative Python simulation and physical invariants, and are explicitly labeled as separate user-configured sessions—never conflated with either the frozen 2,700-run `benchmark_4zone` benchmark or the controlled `large_warehouse_v1` campaign.
- Live 5-Model Comparison Arena (`#arena`) runs are explicitly badged as `single_seed_live_demonstration`, distinct from multi-seed CRN-paired statistical campaigns (`experiments/analyze.py`, `experiments/run_large_warehouse_campaign.py`, and the Batch Experiment Center).
