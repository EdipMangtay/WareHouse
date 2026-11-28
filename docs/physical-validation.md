# Physical Simulation Validation: Expected vs Actual Event Sequences

**Scope:** Physical research simulation (`packages/warehouse_core/`) aligned with Sections 1.3, 4.1, 4.4, and 4.7 of [`Project+Proposal.pdf`](../Project+Proposal.pdf).  
**Authoritative Verification Tests:** [`tests/test_core.py`](../tests/test_core.py) and [`tests/test_physical_hardening.py`](../tests/test_physical_hardening.py).

All timestamps below are in **simulation seconds (`s`)** under default physical configuration unless explicitly overridden:
- `tick_s = 0.5 s`
- Four zones: `Z1` (`entry_m = 0 m`), `Z2` (`12 m`), `Z3` (`24 m`), `Z4` (`36 m`); each has `2` robots, `buffer_slots = 4`, `pick_distance_m = 6.0 m`
- Robot kinematics & processing: `robot_speed_mps = 1.5 m/s` (`6.0 / 1.5 = 4.0 s` each way), `pick_s = 3.0 s`, `drop_s = 1.0 s`, `ASSIGNED` dispatch tick = `0.5 s`
  - **Exact hand-calculated preparation duration from `IDLE` at `0 m`:** `0.5 + 4.0 + 3.0 + 4.0 + 1.0 = 12.5 s` (`ITEM_PICKED` at `+7.5 s`, `ITEM_READY` at `+12.5 s`)
- Shared belt: `belt_length_m = 48.0 m`, `belt_speed_mps = 1.0 m/s`, `carrier_length_m = 0.8 m`, `safe_gap_m = 0.6 m` → minimum spacing `1.4 m`, headway `1.4 s` (quantized to `0.5 s` ticks → `>= 1.5 s`)
- Packing: `packing_s = 8.0 s`, `packing_per_item_s = 1.0 s` (1 item → `9.0 s`; 2 items → `10.0 s`)

---

## Case 1 — Single Multi-Zone Order (`O1: [Z1, Z4]`, `arrival_s = 0.0`)

**Physical derivation:**
- `O1` arrives and is admitted atomically (`2` consolidation slots) at `0.0 s`; `Z1-R1` and `Z4-R1` are assigned at `0.0 s`.
- Both items are picked at `0.0 + 0.5 + 4.0 + 3.0 = 7.5 s` and placed in local buffers at `7.5 + 4.0 + 1.0 = 12.5 s`.
- Both carriers enter the belt at `12.5 s` (`36 m` apart > `1.4 m`), releasing both local buffer slots.
- `C:O1:I2` travels `48 - 36 = 12 m` → arrives at `12.5 + 12.0 = 24.5 s`.
- `C:O1:I1` travels `48 - 0 = 48 m` → arrives at `12.5 + 48.0 = 60.5 s`, making `O1` ready for packing (`ready_for_packing_s = 60.5 s`).
- `O1` transfers to `P1` at `60.5 s`, moving both items to `PACKING:P1` and immediately releasing `2` consolidation slots.
- Packing takes `8.0 + 2 * 1.0 = 10.0 s` → `PACKING_COMPLETED` at `60.5 + 10.0 = 70.5 s`.

| Step | Event Kind | Entity | Expected `time_s` | Actual `time_s` (`seq`) | Match |
|---|---|---|---:|---:|:---:|
| 1 | `ORDER_ARRIVED` | `O1` (`I1, I2`) | `0.0` | `0.0` (`seq 1`) | Exact |
| 2 | `ORDER_ADMITTED` | `O1` (`slots=2`) | `0.0` | `0.0` (`seq 3`) | Exact |
| 3 | `TASK_ASSIGNED` | `T:O1:I1 -> Z1-R1`, `T:O1:I2 -> Z4-R1` | `0.0` | `0.0` (`seq 5, 7`) | Exact |
| 4 | `ITEM_PICKED` | `O1:I1`, `O1:I2` | `7.5` | `7.5` (`seq 14, 16`) | Exact |
| 5 | `ITEM_READY` | `C:O1:I1`, `C:O1:I2` | `12.5` | `12.5` (`seq 20, 22`) | Exact |
| 6 | `BELT_ENTERED` | `C:O1:I1`, `C:O1:I2` | `12.5` | `12.5` (`seq 24, 25`) | Exact |
| 7 | `COMPONENT_ARRIVED` | `C:O1:I2` (`Z4`) | `24.5` | `24.5` (`seq 27`) | Exact |
| 8 | `COMPONENT_ARRIVED` | `C:O1:I1` (`Z1`) | `60.5` | `60.5` (`seq 31`) | Exact |
| 9 | `ORDER_READY_FOR_PACKING` | `O1` | `60.5` | `60.5` (`seq 32`) | Exact |
| 10 | `PACKING_STARTED` | `O1 -> P1` (`released_consolidation_slots=2`) | `60.5` | `60.5` (`seq 33`) | Exact |
| 11 | `PACKING_COMPLETED` | `PKG:O1` (`flow_time_s=70.5`) | `70.5` | `70.5` (`seq 35`) | Exact |

---

## Case 2 — Simultaneous Downstream Merge Demand (`O1: [Z1]` at `0.0 s`, `O2: [Z2]` at `12.0 s`)

**Physical derivation:**
- `O1` enters `Z1 (0 m)` at `12.5 s` and crosses downstream merge `M12 (12 m)` at `12.5 + 12.0 = 24.5 s`.
- `O2` arrives at `12.0 s` and becomes ready at `Z2 (12 m)` at `12.0 + 12.5 = 24.5 s` — an exact collision at `M12` with `O1`.
- Minimum headway `1.4 s` forces `O2` entry to `ceil((24.5 + 1.4) / 0.5) * 0.5 = 26.0 s` (`1.5 s` after `O1` passes `M12`).
- `O1` arrives at `60.5 s` (`P1`, finishes `69.5 s`); `O2` arrives at `26.0 + 36.0 = 62.0 s` (`P2`, finishes `71.0 s`, arrival gap `1.5 s >= 1.4 s`).

| Event Kind | Entity | Expected `time_s` | Actual `time_s` (`seq`) | Match |
|---|---|---:|---:|:---:|
| `BELT_ENTERED` | `C:O1:I1` (`Z1`) | `12.5` | `12.5` (`seq 21`) | Exact |
| `ITEM_READY` | `C:O2:I1` (`Z2`, blocked by `M12` conflict) | `24.5` | `24.5` (`seq 26`) | Exact |
| `BELT_ENTERED` | `C:O2:I1` (`Z2`, delayed by `1.5 s`) | `26.0` | `26.0` (`seq 28`) | Exact |
| `COMPONENT_ARRIVED` | `C:O1:I1` | `60.5` | `60.5` (`seq 32`) | Exact |
| `PACKING_STARTED` | `O1 -> P1` | `60.5` | `60.5` (`seq 34`) | Exact |
| `COMPONENT_ARRIVED` | `C:O2:I1` (`gap = 1.5 s >= 1.4 s`) | `62.0` | `62.0` (`seq 36`) | Exact |
| `PACKING_STARTED` | `O2 -> P2` | `62.0` | `62.0` (`seq 38`) | Exact |
| `PACKING_COMPLETED` | `O1` / `O2` | `69.5` / `71.0` | `69.5` (`seq 40`) / `71.0` (`seq 42`) | Exact |

---

## Case 3 — Full Consolidation Buffer & Immediate Release Upon Packing Transfer (`consolidation_slots = 2`, `O1, O2: [Z1, Z4]` at `0.0 s`)

**Physical derivation:**
- At `0.0 s`, `O1` reserves `2 / 2` consolidation slots; `O2` remains `WAITING_ADMISSION` (no partial admission).
- At `60.5 s`, `O1` completes consolidation and transfers to `P1` (`PACKING:P1`), immediately releasing `2` consolidation slots (`Proposal §1.3`).
- On the **same timestamp `60.5 s`**, `O2` is admitted (`2 / 2` slots) and begins preparation (`Z1-R2`, `Z4-R2`), **10.0 s before `O1` finishes packing at `70.5 s`**.
- `O2` reaches consolidation at `60.5 + 12.5 + 48.0 = 121.0 s` and completes packing at `131.0 s`.

| Event Kind | Entity | Expected `time_s` | Actual `time_s` (`seq`) | Match |
|---|---|---:|---:|:---:|
| `ORDER_ADMITTED` | `O1` (`slots=2`; `O2` blocked) | `0.0` | `0.0` (`seq 4`) | Exact |
| `ORDER_READY_FOR_PACKING` | `O1` | `60.5` | `60.5` (`seq 33`) | Exact |
| `PACKING_STARTED` | `O1 -> P1` (`released_consolidation_slots=2`) | `60.5` | `60.5` (`seq 34`) | Exact |
| `ORDER_ADMITTED` | `O2` (`slots=2`, while `O1` is packing!) | `60.5` | `60.5` (`seq 36`) | Exact |
| `TASK_ASSIGNED` | `O2` tasks (`Z1-R2`, `Z4-R2`) | `60.5` | `60.5` (`seq 38, 40`) | Exact |
| `PACKING_COMPLETED` | `O1` (`PKG:O1`) | `70.5` | `70.5` (`seq 51`) | Exact |
| `PACKING_STARTED` | `O2 -> P1` | `121.0` | `121.0` (`seq 69`) | Exact |
| `PACKING_COMPLETED` | `O2` (`PKG:O2`) | `131.0` | `131.0` (`seq 71`) | Exact |

---

## Case 4 — Missing Component Prevents Premature Packing (`O1: [Z1, Z4]`, `Z1-R1` & `Z1-R2` failed for `200 s`)

**Physical derivation:**
- `O1` is admitted at `0.0 s`; `O1:I2` (`Z4`) completes preparation (`12.5 s`) and reaches `CONSOLIDATION` at `24.5 s`.
- Because `Z1-R1` and `Z1-R2` are both failed (`0..200 s`), `O1:I1` remains on `SHELF`.
- Up to `t = 80.0 s`, **zero** `ORDER_READY_FOR_PACKING` or `PACKING_STARTED` events occur; `O1` stays open with `completed = 0, open = 1`.

| Event Kind | Entity | Expected `time_s` | Actual `time_s` (`seq`) | Match |
|---|---|---:|---:|:---:|
| `RESOURCE_INTERRUPTED` | `Z1-R1`, `Z1-R2` (`until_s=200.0`) | `0.0` | `0.0` (`seq 2, 3`) | Exact |
| `COMPONENT_ARRIVED` | `C:O1:I2` (`Z4`) | `24.5` | `24.5` (`seq 18`) | Exact |
| `PACKING_STARTED` | None (missing `O1:I1`) | Must not occur | Not emitted (`completed=0, open=1`) | Exact |

---

## Case 5 — Belt Stop & Physical-State-Preserving Resumption (`O1: [Z1, Z4]`, `BELT_STOP` at `20.0 s` for `10.0 s`)

**Physical derivation:**
- Both carriers enter at `12.5 s`. At `20.0 s`, `C:O1:I1` is at `7.5 m` and `C:O1:I2` is at `43.5 m`.
- Belt stops `20.0 -> 30.0 s`: both carriers freeze in place with zero position drift.
- At `30.0 s`, belt restores (`+10.0 s` exact shift): `C:O1:I2` arrives at `24.5 + 10.0 = 34.5 s`, `C:O1:I1` arrives at `60.5 + 10.0 = 70.5 s`, `PACKING_STARTED` at `70.5 s`, `PACKING_COMPLETED` at `80.5 s`.

| Event Kind | Entity | Expected `time_s` | Actual `time_s` (`seq`) | Match |
|---|---|---:|---:|:---:|
| `BELT_ENTERED` | `C:O1:I1`, `C:O1:I2` | `12.5` | `12.5` (`seq 24, 25`) | Exact |
| `RESOURCE_INTERRUPTED` | `BELT` (`BELT_STOP`, `until_s=30.0`) | `20.0` | `20.0` (`seq 27`) | Exact |
| `RESOURCE_RESTORED` | `BELT` | `30.0` | `30.0` (`seq 29`) | Exact |
| `COMPONENT_ARRIVED` | `C:O1:I2` (`+10.0 s` shift) | `34.5` | `34.5` (`seq 31`) | Exact |
| `COMPONENT_ARRIVED` | `C:O1:I1` (`+10.0 s` shift) | `70.5` | `70.5` (`seq 35`) | Exact |
| `PACKING_STARTED` | `O1 -> P1` | `70.5` | `70.5` (`seq 37`) | Exact |
| `PACKING_COMPLETED` | `PKG:O1` (`flow_time_s=80.5`) | `80.5` | `80.5` (`seq 39`) | Exact |

---

## Case 6 — Readiness-Order Packing Under Packing Outage (`packing_stations = 1`, `O1: [Z1]` at `0.0 s`, `O2: [Z4]` at `4.0 s`, `P1` outage `25.0..65.0 s`)

**Physical derivation:**
- `O2` (arrived later at `4.0 s`) finishes consolidation first at `4.0 + 12.5 + 12.0 = 28.5 s`, while `P1` is failed.
- `O1` (arrived earlier at `0.0 s`) finishes consolidation later at `0.0 + 12.5 + 48.0 = 60.5 s`.
- When `P1` restores at `65.0 s`, Proposal §4.4 requires readiness-order assignment (`ready_for_packing_s`): **`O2` (`28.5 s`) MUST start packing at `65.0 s`**, completing at `65.0 + 9.0 = 74.0 s`; then **`O1` (`60.5 s`) starts at `74.0 s`** and completes at `83.0 s`.

| Event Kind | Entity | Expected `time_s` | Actual `time_s` (`seq`) | Match |
|---|---|---:|---:|:---:|
| `RESOURCE_INTERRUPTED` | `P1` (`PACKING_FAILURE`, `until_s=65.0`) | `25.0` | `25.0` (`seq 31`) | Exact |
| `ORDER_READY_FOR_PACKING` | `O2` (arrived `4.0`, ready first) | `28.5` | `28.5` (`seq 34`) | Exact |
| `ORDER_READY_FOR_PACKING` | `O1` (arrived `0.0`, ready second) | `60.5` | `60.5` (`seq 39`) | Exact |
| `RESOURCE_RESTORED` | `P1` | `65.0` | `65.0` (`seq 41`) | Exact |
| `PACKING_STARTED` | **`O2 -> P1`** (readiness order, NOT arrival order) | `65.0` | `65.0` (`seq 42`) | Exact |
| `PACKING_COMPLETED` | `O2` (`PKG:O2`, `flow_time_s=70.0`) | `74.0` | `74.0` (`seq 44`) | Exact |
| `PACKING_STARTED` | `O1 -> P1` | `74.0` | `74.0` (`seq 45`) | Exact |
| `PACKING_COMPLETED` | `O1` (`PKG:O1`, `flow_time_s=83.0`) | `83.0` | `83.0` (`seq 47`) | Exact |
