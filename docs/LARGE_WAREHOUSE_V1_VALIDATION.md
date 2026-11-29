# WareTwin — Full-Scale Physical Model Validation (`large_warehouse_v1`)

## 1. Scientific Scope & Separation From `benchmark_4zone`

`large_warehouse_v1` is a **separately versioned, full-scale physical warehouse configuration** added alongside—and strictly isolated from—the frozen v1.0.0 `benchmark_4zone` study (`docs/results/final_analysis.json`, 2,700 verified runs).

- **Historical `benchmark_4zone` results are NEVER cited as empirical validation of `large_warehouse_v1`.**
- The frozen protocol (`experiments/frozen_protocol.json`), all 13 `benchmark_4zone` scenarios (`experiments/scenarios/*.json`), raw manifests (`experiments/results/final_v1/`), and `docs/results/final_*` artifacts remain 100% untouched and pass bit-exact deterministic replay parity (`core_source_sha256 = 6dd43ebb1b5f33d5dc5566b0f0181d2445ea69d61c4c74e1c17f8f45f56936f9`, verified in `tests/test_final_audit.py`).
- All empirical claims for `large_warehouse_v1` come exclusively from `tests/test_large_warehouse_physical.py` and the independent 130-run controlled CRN-paired multi-seed campaign recorded in `docs/results/large_warehouse_v1_analysis.json` (served live via `GET /api/research/results/large_warehouse_v1`).

---

## 2. Imported Physical Geometry & Resource Topology

Loaded directly in pure Python (`packages/warehouse_core/domain/topology.py`) from `shared/layouts/large.json`:

| Physical Property | Verified Value | Source Entity / Constraint |
|---|---|---|
| Profile / Layout ID | `large_warehouse_v1` / `waretwin-large-conveyor-v2` | `layout_sha256 = 94150d2da128a64e7ce23553cf57a05ff1df06850d965c2389c9fa48fe6fa43c` |
| Hall Dimensions | `180.0 × 120.0 × 14.0 m` | Exact floor footprint & ceiling height |
| Zone Boundaries | `Z1 (ZONE_A)` `[8..78, 12..56]` · `Z2 (ZONE_B)` `[88..172, 12..56]` · `Z3 (ZONE_C)` `[8..78, 60..96]` · `Z4 (ZONE_D)` `[88..172, 60..96]` | 1-to-1 physical quadrant boundaries |
| Operational Racks & Shelves | `247` racks (`RACK-A001..A247`), `247` shelf access locations (`SHELF-A01..A247`) | Zone distribution: `Z1=60`, `Z2=60`, `Z3=63`, `Z4=64` |
| Robot Aisle Routes | Orthogonal corridor routing `(ind_x, ind_z) -> (ind_x, shelf_z) -> (shelf_x, shelf_z)`, distance range `6.0 – 111.0 m` | **0 / 247 rack intersections** verified at `0.5 m` sampling + `O(1)` 1 m spatial grid index checked in `invariants.py` |
| Conveyor Loop | `24` segments, **`523.7 m`** directed CCW perimeter loop following `FORWARD` segment vectors | Induction order: `Z4 (IND-D, s=0.0 m)` → `Z2 (IND-B, s=72.0 m)` → `Z1 (IND-A, s=309.0 m)` → `Z3 (IND-C, s=381.0 m)` → `EXIT-PACK-01 (s=523.7 m)` |
| Conveyor Discretization & Safety | `tick_s = 1.0 s`, `belt_speed_mps = 2.0 m/s`, `carrier_length_m = 1.2 m`, `safe_gap_m = 0.8 m` | Satisfies CFL headway bound `v · dt = 2.0 m <= L + g = 2.0 m`; real belt transit spans `71.5 s (Z3)` to `262.0 s (Z4)` |
| Consolidation Resources | `5` benches (`SORT-01..05`), **`20`** distinct physical slots (`SORT-01:S1..SORT-05:S4`) | Exclusive 1-to-1 slot ownership in `State.consolidation_slot_map`; `config.consolidation_slots <= 20` enforced |
| Packing Stations | **`5`** physical stations (`P1 -> PACK-01` .. `P5 -> PACK-05`) | 1-to-1 physical mapping; `config.packing_stations <= 5` enforced |
| Charging Stations | **`16`** physical bays (`CHG-ZA..ZD` + `CHG-01..12`), configurable `charging_capacity <= 16` | Finite exclusive bay claiming/releasing (`State.charging_bays`); robots exceeding bay capacity queue in `CHARGING` state (`charger_id = None`) without draining `remaining_s` until a bay frees |
| Outbound Docks | `2` docks (`OUTBOUND-1`, `OUTBOUND-2`), 24 base pallet slots + deterministic vertical stacking | Non-overlapping physical `(x, y, z)` dispatch positions in `Package.world_position` |
| Local Staging Buffers | Up to `16` distinct physical staging slots per zone around each zone's induction point (`IND-A..D`) | Unique `buffer_slot_idx` per ready/preparing item; `zone.buffer_slots <= 16` enforced |

---

## 3. Zero Coordinate Remapping & Zero Modulo Aliasing

When `warehouse_profile == "large_warehouse_v1"`:
- Python emits authoritative world coordinates directly in every `ResearchSnapshot`: `robot.position`, `robot.heading`, `robot.charger_id`, `task.rack_id`, `task.shelf_id`, `task.route_distance_m`, `carrier.world_position`, `carrier.world_yaw`, `carrier.segment_id`, `carrier.consolidation_slot_id`, `packing.physical_id`, `packing.world_position`, `package.dock_id`, `package.world_position`, and `topology`.
- `apps/web/src/components/research/scene/researchWarehouseAdapter.ts` consumes these Python coordinates and IDs verbatim (`coordinate_source = "authoritative_python_physical"`), performing **zero normalized remapping** and **zero modulo-based resource aliasing**, verified with `overlapping_physical_resources == 0` in both unit tests (`apps/web/tests/research.test.ts`) and live Playwright Chromium E2E (`apps/web/tests/e2e_research_lab.mjs`).

---

## 4. Independent 130-Run Controlled CRN-Paired Campaign Results

Executed via `apps/api/.venv/bin/python experiments/run_large_warehouse_campaign.py` with:
- **Scenarios (5):** `large_balanced`, `large_multi_zone`, `large_hot_zone`, `large_near_capacity`, `large_disruptions` (`experiments/scenarios/large_warehouse_v1/*.json`)
- **Disjoint External CRN Seeds (5):** `5001, 5002, 5003, 5004, 5005` (identical orders, racks/shelves, disruptions, and preparation streams across all policies per seed)
- **Policies:** All 5 decision policies (`B1` FIFO, `B2` Order-Aware, `B3` Conveyor GWO, `B4` Integrated Local Search, `P1` Integrated GWO) + H3 `simple_repair` on `large_disruptions` (`130` total runs)
- **Equal Computational Budget (Search Policies):** `search_budget = 8`, `population_size = 4`, `algorithm_seed = 7`, `predictor = "historical"`, `validate = True` (full physical invariant checks on every tick)
- **Completion & Integrity:** **`130 / 130` completed**, **`0` open orders**, **`0` physical invariant violations**, **`1.0` feasible candidate ratio** across all search evaluations.

### 4.1 Overall Performance Across All 5 Scenarios (`n = 25` Runs per Policy)

| Policy | Mean Completion (s) | SD (s) | Mean p95 (s) | Mean Decision (ms) | Mean Wall-Clock / Run (ms) |
|---|---:|---:|---:|---:|---:|
| `B1` FIFO (`fifo:replanning`) | `658.81` | `114.42` | `1150.32` | `0.9` | `605.2` |
| `B2` Order-Aware (`order_aware:replanning`) | `658.81` | `114.42` | `1150.32` | `1.0` | `610.1` |
| `B3` Conveyor GWO (`gwo_conveyor:replanning`) | `658.80` | `114.43` | `1150.28` | `477.4` | `50796.9` |
| `B4` Local Search (`local_search:replanning`) | `640.44` | `105.53` | **`1143.44`** | `393.9` | `41490.5` |
| `P1` Integrated GWO (`gwo_integrated:replanning`) | **`637.20`** | `105.75` | `1162.12` | `466.3` | `48405.2` |

### 4.2 CRN-Paired Comparisons: `P1` Integrated GWO vs. Baselines (Negative = `P1` Faster)

| Comparison | Pairs (`n`) | Mean Diff (s) | Mean % Change | Paired `t` | Cohen's `d_z` | Wins / Ties / Losses |
|---|---:|---:|---:|---:|---:|---|
| `P1` vs `B1` FIFO | `25` | **`-21.60`** | **`-3.14%`** | `-7.40` | `-1.480` | **`25 / 0 / 0`** |
| `P1` vs `B2` Order-Aware | `25` | **`-21.60`** | **`-3.14%`** | `-7.40` | `-1.480` | **`25 / 0 / 0`** |
| `P1` vs `B3` Conveyor GWO | `25` | **`-21.60`** | **`-3.14%`** | `-7.39` | `-1.478` | **`25 / 0 / 0`** |
| `P1` vs `B4` Integrated Local Search | `25` | **`-3.23`** | **`-0.52%`** | `-3.65` | `-0.730` | `16 / 2 / 7` |
| `P1` Replanning vs H3 `simple_repair` (`large_disruptions`) | `5` | `-0.26` | `-0.04%` | `-0.29` | `-0.128` | `2 / 1 / 2` *(neutral)* |

### 4.3 Per-Scenario Descriptive Breakdown (`n = 5` CRN Seeds per Cell, `open_orders = 0` Everywhere)

| Scenario | `B1` FIFO Mean (s) | `B2` Order-Aware Mean (s) | `B3` Conveyor GWO Mean (s) | `B4` Local Search Mean (s) | `P1` Integrated GWO Mean (s) | H3 `simple_repair` Mean (s) |
|---|---:|---:|---:|---:|---:|---:|
| `large_balanced` (16 orders/run) | `498.06` | `498.06` | `498.02` | `490.10` | **`486.00`** | — |
| `large_multi_zone` (16 orders/run) | `709.14` | `709.14` | `709.14` | **`690.96`** | `691.02` | — |
| `large_hot_zone` (16 orders/run) | `656.59` | `656.59` | `656.59` | `641.09` | **`638.09`** | — |
| `large_near_capacity` (18 orders/run, 6 chargers) | `810.98` | `810.98` | `810.98` | `775.76` | **`772.49`** | — |
| `large_disruptions` (16 orders/run, 3 faults) | `619.26` | `619.26` | `619.26` | `604.27` | **`598.41`** | `598.67` |

### 4.4 Honest Scientific Observations

1. **Joint Preparation + Conveyor Optimization Dominates Uncoupled Policies at Large Scale:** On the real `523.7 m` perimeter conveyor, `B3` Conveyor-Only GWO virtually tied `B1` FIFO and `B2` Order-Aware (`-0.01 s`), whereas joint policies (`B4` Local Search and `P1` Integrated GWO) reduced mean order completion time by **`18–38 s`** (`P1` won **`25 / 25`** CRN pairs against `B1`, `B2`, and `B3`, peaking at **`-38.49 s`** on `large_near_capacity`).
2. **`P1` vs. `B4` Trade-off:** `P1` Integrated GWO outperformed `B4` Integrated Local Search on aggregate mean completion time (`-3.23 s`, `16W/2T/7L`, `d_z = -0.730`), while `B4` tied `P1` on `large_multi_zone` (`690.96 s` vs `691.02 s`), achieved lower aggregate mean p95 (`1143.44 s` vs `1162.12 s`), and ran ~15% faster per decision (`393.9 ms` vs `466.3 ms`).
3. **H3 `simple_repair` Neutral Finding:** Across the 5 CRN seeds on `large_disruptions`, full rolling-horizon `replanning` (`598.41 s`) and `simple_repair` (`598.67 s`) were statistically indistinguishable (`-0.26 s`, `2W/1T/2L`, `t = -0.29`), while `simple_repair` had slightly lower decision latency (`378.3 ms` vs `404.5 ms`).
4. **Decision Latency Scaling:** Evaluating full-scale `523.7 m` rollouts at `tick_s = 1.0 s` with `search_budget = 8` averages `355–605 ms` per decision cycle for search policies (`B3`, `B4`, `P1`) vs `0.7–1.1 ms` for rule policies (`B1`, `B2`).

---

## 5. Remaining Limitations

1. **Multi-Robot Dynamic Aisle Collision Avoidance:** Each robot traverses verified collision-free orthogonal rack-aisle corridors (`0 / 247` rack intersections), and exclusive charging bays (`CHG-ZA..ZD`, `CHG-01..12`), buffer slots, and SORT/PACK stations prevent resource overlap. However, robots traveling concurrently along the same open aisle do not model dynamic robot-to-robot passing/deadlock avoidance inside the research core (kept intentionally aligned with the proposal's task-level travel model; multi-robot kinematic collision avoidance remains in the isolated legacy navigation lab).
2. **Sample Size & Budget of `large_warehouse_v1` Campaign:** The independent `large_warehouse_v1` campaign uses `5` CRN seeds per scenario (`130` runs total, `search_budget = 8`) rather than a 30-seed campaign (`2,700` runs like frozen `benchmark_4zone`). Expanding to 30 seeds or higher search budgets is directly supported by `experiments/run_large_warehouse_campaign.py` given additional wall-clock compute.
3. **Charging Travel Overhead Abstraction:** Finite charging bay contention (`charging_capacity <= 16`) models exclusive bay ownership and queuing accurately, while travel to/from the assigned charger bay is subsumed into the deterministic `charge_s` duration parameter rather than adding a separate empty-repositioning sub-leg.
4. **Preserved `benchmark_4zone` Visual Projection:** When a researcher explicitly selects the historical `benchmark_4zone` (`48 m` belt) profile, the 3D viewer necessarily projects its 1D abstract coordinates onto the unified `180 × 120 m` visual hall (`coordinate_source = "projected_benchmark_4zone"`). Switching to `large_warehouse_v1` eliminates all projection (`coordinate_source = "authoritative_python_physical"`).
