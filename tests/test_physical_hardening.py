"""Manually verifiable deterministic, boundary, randomized, and multi-policy physical tests."""
from __future__ import annotations
from pathlib import Path
import random
import pytest

from warehouse_core.domain.config import Config, ZoneConfig
from warehouse_core.planning.reservations import Reservation, ReservationBook
from warehouse_core.policies import POLICIES
from warehouse_core.resources.buffers import claim_local_slot, local_claims
from warehouse_core.resources.packing import start_packing
from warehouse_core.resources.robots import choose_robot, expected_task_completion_s
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.invariants import assert_invariants
from warehouse_core.simulation.scenario import load_scenario

ROOT = Path(__file__).resolve().parents[1]


# ---------------------------------------------------------------------------
# 1. Manually Verifiable Deterministic Event-Sequence Cases (Proposal §4.7)
# ---------------------------------------------------------------------------

def test_deterministic_single_order_exact_event_timeline():
    """Hand-derived exact timeline for O1:[Z1(0m), Z4(36m)] under default physics."""
    scenario = load_scenario(dict(orders=[dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"])]))
    engine = Simulation(scenario, policy="fifo")
    metrics = engine.run()
    assert metrics["completed_orders"] == 1 and metrics["open_orders"] == 0

    key_kinds = {
        "ORDER_ARRIVED",
        "ORDER_ADMITTED",
        "TASK_ASSIGNED",
        "ITEM_PICKED",
        "ITEM_READY",
        "BELT_ENTERED",
        "COMPONENT_ARRIVED",
        "ORDER_READY_FOR_PACKING",
        "PACKING_STARTED",
        "PACKING_COMPLETED",
    }
    actual = [
        (e["time_s"], e["kind"], e.get("task_id") or e.get("carrier_id") or e.get("order_id"))
        for e in engine.telemetry.events
        if e["kind"] in key_kinds
    ]
    # Hand calculation:
    # 0.0: arrival, admission, assign both robots
    # ASSIGNED(0.5) + MOVE(6/1.5=4.0) + PICK(3.0) = 7.5 -> ITEM_PICKED
    # + CARRY(4.0) + DROP(1.0) = 12.5 -> ITEM_READY & BELT_ENTERED (both zones)
    # Z4->exit: 12m/1.0 = 12.0s -> COMPONENT_ARRIVED at 24.5
    # Z1->exit: 48m/1.0 = 48.0s -> COMPONENT_ARRIVED & ORDER_READY_FOR_PACKING at 60.5
    # Transfer to P1 at 60.5 (releasing 2 consolidation slots); packing = 8 + 2*1 = 10.0s -> 70.5
    expected = [
        (0.0, "ORDER_ARRIVED", "O1"),
        (0.0, "ORDER_ADMITTED", "O1"),
        (0.0, "TASK_ASSIGNED", "T:O1:I1"),
        (0.0, "TASK_ASSIGNED", "T:O1:I2"),
        (7.5, "ITEM_PICKED", "T:O1:I1"),
        (7.5, "ITEM_PICKED", "T:O1:I2"),
        (12.5, "ITEM_READY", "T:O1:I1"),
        (12.5, "ITEM_READY", "T:O1:I2"),
        (12.5, "BELT_ENTERED", "C:O1:I1"),
        (12.5, "BELT_ENTERED", "C:O1:I2"),
        (24.5, "COMPONENT_ARRIVED", "C:O1:I2"),
        (60.5, "COMPONENT_ARRIVED", "C:O1:I1"),
        (60.5, "ORDER_READY_FOR_PACKING", "O1"),
        (60.5, "PACKING_STARTED", "O1"),
        (70.5, "PACKING_COMPLETED", "O1"),
    ]
    assert actual == expected
    assert engine.state.orders["O1"].ready_for_packing_s == 60.5
    assert engine.state.orders["O1"].packing_started_s == 60.5
    assert engine.state.orders["O1"].completed_s == 70.5
    assert engine.state.consolidation == {}
    assert all(not slots for slots in engine.state.local_buffers.values())


def test_deterministic_simultaneous_downstream_merge_exact_delay():
    """O1 (Z1 at 0m, t=0) passes M12 at 24.5s; O2 (Z2 at 12m, t=12) ready at 24.5s must yield by >=1.4s."""
    scenario = load_scenario(dict(orders=[
        dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1"]),
        dict(id="O2", arrival_s=12.0, due_s=120.0, zones=["Z2"]),
    ]))
    engine = Simulation(scenario, policy="fifo")
    engine.run()
    c1 = engine.state.carriers["C:O1:I1"]
    c2 = engine.state.carriers["C:O2:I1"]
    assert c1.entered_s == 12.5 and c1.arrived_s == 60.5
    # O2 ready at 12.0 + 12.5 = 24.5; headway = 1.4s -> ceil((24.5+1.4)/0.5)*0.5 = 26.0
    assert engine.state.tasks["T:O2:I1"].ready_s == 24.5
    assert c2.entered_s == 26.0 and c2.arrived_s == 62.0
    assert c2.arrived_s - c1.arrived_s == pytest.approx(1.5)


def test_consolidation_releases_on_packing_transfer_with_explicit_packing_ownership():
    """Order 1 transfers items to PACKING:P1 and frees consolidation slots while still packing."""
    scenario = load_scenario(dict(
        config=dict(consolidation_slots=2, packing_stations=2),
        orders=[
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"]),
            dict(id="O2", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"]),
        ],
    ))
    engine = Simulation(scenario, policy="fifo")
    # Advance until O1 enters PACKING (at t = 60.5, step ends at t = 61.0).
    while engine.state.orders["O1"].status != "PACKING":
        engine.step()

    o1 = engine.state.orders["O1"]
    o2 = engine.state.orders["O2"]
    p1 = engine.state.packing["P1"]
    assert o1.packing_started_s == 60.5
    assert o1.packing_station_id == "P1"
    assert p1.order_id == "O1" and set(p1.item_ids) == {"O1:I1", "O1:I2"}
    assert all(engine.state.items[iid].location == "PACKING:P1" for iid in o1.item_ids)
    assert all(engine.state.carriers[f"C:{iid}"].state == "PACKING" for iid in o1.item_ids)
    # Consolidation slots were released from O1 and immediately claimed by O2 on the same tick!
    assert "O1" not in engine.state.consolidation
    assert engine.state.consolidation == {"O2": 2}
    assert o2.admitted_s == 60.5 and o2.status == "PREPARING"
    assert_invariants(engine)

    metrics = engine.run()
    assert metrics["completed_orders"] == 2 and metrics["max_consolidation_reserved"] == 2
    assert o1.completed_s == 70.5 and o2.completed_s == 131.0


def test_packing_station_assignment_follows_readiness_order_and_deterministic_tie_break():
    """Later-arriving O2 that completes consolidation first must enter P1 before earlier-arriving O1."""
    scenario = load_scenario(dict(
        config=dict(packing_stations=1),
        orders=[
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1"]),  # ready at 60.5
            dict(id="O2", arrival_s=4.0, due_s=120.0, zones=["Z4"]),  # ready at 28.5
        ],
        incidents=[dict(kind="PACKING_FAILURE", at_s=25.0, target="P1", duration_s=40.0)],  # P1 offline 25..65
    ))
    engine = Simulation(scenario, policy="fifo")
    engine.run()
    o1, o2 = engine.state.orders["O1"], engine.state.orders["O2"]
    assert o2.ready_for_packing_s == 28.5 and o1.ready_for_packing_s == 60.5
    assert o2.packing_started_s == 65.0
    assert o1.packing_started_s == o2.completed_s == 74.0

    # Deterministic tie-break when two orders share identical ready_for_packing_s:
    # ready_for_packing_s -> arrival_s -> order.id, and P1 selected before P2.
    tie_scenario = load_scenario(dict(
        config=dict(packing_stations=2),
        orders=[
            dict(id="O_B", arrival_s=2.0, due_s=120.0, zones=["Z1"]),
            dict(id="O_C", arrival_s=0.0, due_s=120.0, zones=["Z2"]),
            dict(id="O_A", arrival_s=0.0, due_s=120.0, zones=["Z3"]),
        ],
    ))
    sim = Simulation(tie_scenario, policy="fifo")
    sim.state.tick = 60  # now = 30.0
    sim._arrivals()
    for oid in ("O_B", "O_C", "O_A"):
        order = sim.state.orders[oid]
        order.status = "WAITING_PACKING"
        order.admitted_s = order.arrival_s
        order.ready_for_packing_s = 30.0
        sim.state.consolidation[oid] = 1
        iid = order.item_ids[0]
        item = sim.state.items[iid]
        item.location = "CONSOLIDATION"
        sim.state.tasks[f"T:{iid}"].status = "DELIVERED"
        sim.state.tasks[f"T:{iid}"].started_s = 0.0
        sim.state.tasks[f"T:{iid}"].ready_s = 12.5
        sim.state.tasks[f"T:{iid}"].completed_s = 12.5
        from warehouse_core.domain.models import Carrier
        sim.state.carriers[f"C:{iid}"] = Carrier(f"C:{iid}", iid, oid, item.zone_id, f"T:{iid}", "CONSOLIDATION", 48.0, 12.5, 30.0)
    start_packing(sim)
    # O_A (arr=0, id='O_A') -> P1; O_C (arr=0, id='O_C') -> P2; O_B (arr=2) waits.
    assert sim.state.packing["P1"].order_id == "O_A"
    assert sim.state.packing["P2"].order_id == "O_C"
    assert sim.state.orders["O_B"].status == "WAITING_PACKING"


# ---------------------------------------------------------------------------
# 2. Robot Assignment: Earliest Expected Completion & Battery Suitability
# ---------------------------------------------------------------------------

def test_robot_assignment_selects_earliest_expected_completion_and_respects_battery():
    scenario = load_scenario(dict(
        config=dict(battery_tasks=2, charge_s=10.0),
        orders=[dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1"])],
    ))
    engine = Simulation(scenario, policy="fifo")
    r1, r2 = engine.state.robots["Z1-R1"], engine.state.robots["Z1-R2"]
    task = engine.state.tasks["T:O1:I1"]

    # Position advantage: R2 closer to shelf -> strictly earlier expected completion.
    r1.distance_m = 0.0
    r2.distance_m = 4.5
    assert expected_task_completion_s(engine, r2, task) < expected_task_completion_s(engine, r1, task)
    assert choose_robot(engine, task).id == "Z1-R2"

    # Battery suitability: even though R2 is closer, if R2 is depleted it is ineligible and sent to CHARGING.
    r2.jobs_since_charge = 2  # == battery_tasks -> unsuitable
    r1.jobs_since_charge = 1  # < battery_tasks -> suitable
    assert choose_robot(engine, task).id == "Z1-R1"

    engine.step(1)
    assert engine.state.tasks["T:O1:I1"].robot_id == "Z1-R1"
    assert engine.state.robots["Z1-R2"].state == "CHARGING"
    engine.run()
    assert engine.finished and engine.state.robots["Z1-R2"].jobs_since_charge == 0


def test_robot_failure_preserves_state_across_all_active_phases_and_non_grid_duration():
    """Interrupt robots during MOVING_TO_PICK, PICKING, CARRYING, and DROPPING with non-grid duration."""
    for target_phase in ("MOVING_TO_PICK", "PICKING", "CARRYING", "DROPPING"):
        scenario = load_scenario(dict(orders=[dict(id="O1", arrival_s=0.0, due_s=200.0, zones=["Z1"])]))
        engine = Simulation(scenario, policy="fifo")
        while engine.state.robots["Z1-R1"].state != target_phase:
            engine.step()
        r = engine.state.robots["Z1-R1"]
        saved_dist = r.distance_m
        saved_rem = r.remaining_s
        saved_loc = engine.state.items["O1:I1"].location
        engine.inject("ROBOT_FAILURE", "Z1-R1", duration_s=5.3)  # non-grid duration -> restores at +5.5s
        engine.step(4)
        assert r.state == "FAILED" and r.interrupted_state == target_phase
        assert r.distance_m == saved_dist and r.remaining_s == saved_rem
        assert engine.state.items["O1:I1"].location == saved_loc
        assert_invariants(engine)
        metrics = engine.run()
        assert metrics["completed_orders"] == 1 and metrics["open_orders"] == 0
        assert sum(e["kind"] == "ITEM_PICKED" for e in engine.telemetry.events) == 1
        assert sum(e["kind"] == "ITEM_READY" for e in engine.telemetry.events) == 1


# ---------------------------------------------------------------------------
# 3. Non-Grid-Aligned Conveyor Crossing/Exit & Physical Execution Guards
# ---------------------------------------------------------------------------

def test_non_grid_aligned_exit_and_merges_preserve_discrete_headway():
    """Regression for L=48.1, Z1=0.0, Z2=47.6 where continuous exit=48.1 rounds to tick 48.5."""
    cfg = Config(
        tick_s=0.5,
        belt_length_m=48.1,
        belt_speed_mps=1.0,
        carrier_length_m=0.8,
        safe_gap_m=0.6,
        zones=(
            ZoneConfig("Z1", entry_m=0.0, robots=2, buffer_slots=4),
            ZoneConfig("Z2", entry_m=47.6, robots=2, buffer_slots=4),
        ),
    )
    book = ReservationBook(cfg)
    a = book.reserve("T1", "O1", "Z1", 0.0, True, 0.0)
    assert a is not None and a.exit_s == 48.5
    # Continuous crossing of B at 49.0 would be 49.5 (49.5 - 48.1 = 1.4), but discrete exit is 49.5 - 48.5 = 1.0 < 1.4!
    b = book.reserve("T2", "O2", "Z2", 49.0, True, 0.0)
    assert b is not None and b.entry_s == 49.5 and b.exit_s == 50.0
    assert b.exit_s - a.exit_s >= book.headway_s

    # Full simulation with non-grid-aligned zone entries, non-grid belt length, and non-integer belt speed.
    scenario = load_scenario(dict(
        config=dict(
            tick_s=0.5,
            belt_length_m=48.35,
            belt_speed_mps=1.15,
            carrier_length_m=0.8,
            safe_gap_m=0.6,
            zones=[
                dict(id="Z1", entry_m=0.0, robots=2, buffer_slots=3),
                dict(id="Z2", entry_m=12.25, robots=2, buffer_slots=3),
                dict(id="Z3", entry_m=24.7, robots=2, buffer_slots=3),
                dict(id="Z4", entry_m=47.7, robots=2, buffer_slots=3),
            ],
        ),
        demand=dict(count=12, interval_s=1.5, min_items=2, max_items=4),
        horizon_s=900,
    ), seed=77)
    engine = Simulation(scenario, policy="fifo")
    metrics = engine.run()
    assert metrics["completed_orders"] == 12 and metrics["open_orders"] == 0
    arrivals = sorted(c.arrived_s for c in engine.state.carriers.values())
    assert all(b - a >= engine.book.headway_s - 1e-7 for a, b in zip(arrivals, arrivals[1:]))


def test_execution_guard_rejects_corrupted_entry_spacing_and_exit_clearance():
    """Corrupting the reservation book cannot bypass physical spacing or exit clearance at entry."""
    scenario = load_scenario(dict(
        config=dict(
            belt_length_m=48.0,
            zones=[
                dict(id="Z1", entry_m=0.0, robots=2, buffer_slots=4),
                dict(id="Z2", entry_m=47.5, robots=2, buffer_slots=4),
            ],
        ),
        orders=[
            dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1"]),
            dict(id="O2", arrival_s=48.0, due_s=160.0, zones=["Z2"]),
        ],
    ))
    engine = Simulation(scenario, policy="fifo")
    # Advance until O2 is READY right after O1 has arrived at consolidation (60.5).
    while "T:O2:I1" not in engine.state.tasks or engine.state.tasks["T:O2:I1"].status != "READY":
        engine.step()
    assert engine.state.carriers["C:O1:I1"].arrived_s == 60.5
    # Force an unsafe reservation right now (60.5 -> discrete exit 61.0, only 0.5s after O1's exit!).
    crossings = engine.book.crossings("Z2", engine.now)
    engine.book.entries["T:O2:I1"] = Reservation("T:O2:I1", "O2", "Z2", engine.now, 61.0, crossings, True)
    from warehouse_core.resources.conveyor import enter_ready_carriers
    enter_ready_carriers(engine)
    assert engine.state.tasks["T:O2:I1"].status == "READY"
    assert engine.state.carriers["C:O2:I1"].state == "LOCAL_BUFFER"
    assert any(e["kind"] == "RESERVATION_INVALID" and e["reason"] == "exit clearance" for e in engine.telemetry.events)
    assert_invariants(engine)
    engine.run()
    assert engine.finished


# ---------------------------------------------------------------------------
# 4. Configuration, Fixed-Timestep & Invariant Corruption Tests
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("bad_config", [
    {"tick_s": True},
    {"consolidation_slots": True},
    {"belt_length_m": 0.5, "carrier_length_m": 0.8},
    {"tick_s": 1.0, "reservation_horizon_s": 0.5},
    # Fixed-timestep belt CFL violation: 2.0 * 1.0 = 2.0 > 0.8 + 0.6 = 1.4
    {"tick_s": 1.0, "belt_speed_mps": 2.0, "carrier_length_m": 0.8, "safe_gap_m": 0.6},
    {"zones": [{"id": "Z:1", "entry_m": 0.0}]},
    {"zones": [{"id": " Z1", "entry_m": 0.0}]},
])
def test_config_limits_and_fixed_timestep_assumptions_rejected(bad_config):
    with pytest.raises(ValueError):
        Config.from_dict(bad_config)


@pytest.mark.parametrize("bad_scenario", [
    {"demand": {"count": 4, "min_items": 3, "max_items": 2}},
    {"demand": {"count": 4, "min_items": 1, "max_items": 5}, "config": {"consolidation_slots": 4}},
    {"demand": {"count": 4, "zone_weights": [1, 1]}},
    {"demand": {"count": 4, "interval_s": -1}},
    {"orders": [{"id": "O:1", "zones": ["Z1"]}]},
])
def test_invalid_scenario_definitions_rejected(bad_scenario):
    with pytest.raises(ValueError):
        load_scenario(bad_scenario)


def test_invariants_detect_packing_ownership_and_buffer_corruption():
    scenario = load_scenario(dict(orders=[dict(id="O1", arrival_s=0.0, due_s=120.0, zones=["Z1", "Z4"])]))
    engine = Simulation(scenario, policy="fifo")
    while engine.state.orders["O1"].status != "PACKING":
        engine.step()

    # (a) Consolidation slot leaked while order is packing
    engine.state.consolidation["O1"] = 2
    with pytest.raises(AssertionError, match="consolidation"):
        assert_invariants(engine)
    del engine.state.consolidation["O1"]

    # (b) Packing station missing an owned item
    removed = engine.state.packing["P1"].item_ids.pop()
    with pytest.raises(AssertionError, match="packing"):
        assert_invariants(engine)
    engine.state.packing["P1"].item_ids.append(removed)

    # (c) Local buffer phantom claim
    assert claim_local_slot(engine.state, engine.zones["Z1"], "T:O1:I1")
    with pytest.raises(AssertionError, match="local buffer"):
        assert_invariants(engine)
    engine.state.local_buffers["Z1"].remove("T:O1:I1")
    assert_invariants(engine)


# ---------------------------------------------------------------------------
# 5. Randomized Invariant Stress Tests & All-Five-Policy Consistency Checks
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("seed", [101, 202, 303, 404, 505])
def test_randomized_configs_and_disruptions_zero_physical_violations(seed):
    rng = random.Random(seed)
    n_zones = rng.choice([2, 3, 4, 5])
    tick_s = rng.choice([0.25, 0.5])
    belt_speed = rng.choice([0.9, 1.0, 1.15, 1.3])
    belt_length = round(n_zones * 11.0 + rng.uniform(2.1, 7.7), 2)
    entries = sorted(round(i * (belt_length - 1.5) / n_zones + rng.uniform(0.0, 0.7), 2) for i in range(n_zones))
    zones = [
        dict(
            id=f"Z{i+1}",
            entry_m=entries[i],
            robots=rng.randint(1, 3),
            buffer_slots=rng.randint(1, 3),
            pick_distance_m=round(rng.uniform(3.5, 9.5), 2),
        )
        for i in range(n_zones)
    ]
    max_items = rng.randint(2, min(4, n_zones))
    consolidation_slots = max_items + rng.randint(0, 6)
    packing_stations = rng.randint(1, 2)
    incidents = [
        dict(kind="ROBOT_FAILURE", at_s=round(rng.uniform(2.0, 20.0), 2), target="Z1-R1", duration_s=round(rng.uniform(5.0, 20.0), 2)),
        dict(kind="BELT_STOP", at_s=round(rng.uniform(15.0, 45.0), 2), duration_s=round(rng.uniform(5.0, 18.0), 2)),
        dict(kind="PACKING_FAILURE", at_s=round(rng.uniform(35.0, 75.0), 2), target="P1", duration_s=round(rng.uniform(8.0, 22.0), 2)),
    ]
    scenario = load_scenario(dict(
        name=f"rand_{seed}",
        config=dict(
            tick_s=tick_s,
            zones=zones,
            belt_length_m=belt_length,
            belt_speed_mps=belt_speed,
            carrier_length_m=0.8,
            safe_gap_m=0.6,
            preparation_cv=rng.choice([0.0, 0.4, 0.7]),
            consolidation_slots=consolidation_slots,
            packing_stations=packing_stations,
            battery_tasks=rng.randint(2, 5),
            charge_s=6.0,
        ),
        demand=dict(count=10, interval_s=round(rng.uniform(1.5, 4.0), 2), min_items=1, max_items=max_items),
        incidents=incidents,
        horizon_s=1500.0,
    ), seed=seed)
    engine = Simulation(scenario, policy="order_aware", validate=True)
    metrics = engine.run()
    assert metrics["completed_orders"] == 10 and metrics["open_orders"] == 0
    assert metrics["max_consolidation_reserved"] <= consolidation_slots
    assert all(metrics["max_local_claims"][z["id"]] <= z["buffer_slots"] for z in zones)
    assert engine.state.consolidation == {}
    assert all(local_claims(engine.state, z["id"]) == 0 for z in zones)
    assert len(engine.state.packages) == 10


@pytest.mark.parametrize("policy", POLICIES)
@pytest.mark.parametrize("scenario_name", ["limited_buffer", "multi_zone", "belt_stop", "robot_failure", "packing_outage"])
def test_all_five_policies_consistent_capacity_and_packing_ownership(policy, scenario_name):
    scenario = load_scenario(ROOT / f"experiments/scenarios/{scenario_name}.json", seed=17)
    engine = Simulation(scenario, policy=policy, algorithm_seed=7, search_budget=4, validate=True)
    saw_packing_ownership = False
    while engine.now < scenario.horizon_s - 1e-8 and not engine.finished:
        engine.step()
        for station in engine.state.packing.values():
            if station.order_id is not None:
                saw_packing_ownership = True
                assert station.order_id not in engine.state.consolidation
                assert all(engine.state.items[i].location == f"PACKING:{station.id}" for i in station.item_ids)
    metrics = engine.telemetry.metrics(engine.state, engine.now)
    assert saw_packing_ownership
    assert metrics["open_orders"] == 0
    assert metrics["completed_orders"] == len(scenario.orders)
    assert metrics["max_consolidation_reserved"] <= scenario.config.consolidation_slots
    for z in scenario.config.zones:
        assert metrics["max_local_claims"][z.id] <= z.buffer_slots
        assert local_claims(engine.state, z.id) == 0
    assert engine.state.consolidation == {}
    assert len(engine.state.packages) == len(scenario.orders)
    assert all(i.location == "PACKAGE" for i in engine.state.items.values())
    assert all(c.state == "CONSUMED" for c in engine.state.carriers.values())
