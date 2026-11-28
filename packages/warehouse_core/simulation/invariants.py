"""Hard physical and scientific invariants enforced on every simulation tick and candidate rollout."""
from warehouse_core.domain.models import (
    ACTIVE_ROBOT_TASK_STATES,
    CARRYING_ROBOT_STATES,
    VALID_CARRIER_STATES,
    VALID_ORDER_STATES,
    VALID_ROBOT_STATES,
    VALID_TASK_STATES,
)

_NON_FAILED_ROBOT_STATES = VALID_ROBOT_STATES - {"FAILED"}
_DONE_TASK_STATES = frozenset({"READY", "IN_TRANSIT", "DELIVERED"})
_CONSOLIDATION_ORDER_STATES = frozenset({"PREPARING", "WAITING_PACKING"})


def assert_invariants(engine):
    s, c = engine.state, engine.config
    orders = s.orders
    items = s.items
    tasks = s.tasks
    robots = s.robots
    carriers = s.carriers
    packing = s.packing
    consolidation = s.consolidation
    local_buffers = s.local_buffers
    zones = engine.zones

    # 1. Consolidation capacity & atomic whole-order accounting
    assert sum(consolidation.values()) <= c.consolidation_slots, "consolidation overflow"
    expected_consolidation_orders = {
        oid for oid, o in orders.items() if o.status in _CONSOLIDATION_ORDER_STATES
    }
    assert set(consolidation) == expected_consolidation_orders, "consolidation reservation state mismatch"
    for oid, slots in consolidation.items():
        assert slots == len(orders[oid].item_ids), "partial-order consolidation reservation"

    # Single pass over tasks for local buffer claims, task status, and item mapping.
    expected_claims_by_zone: dict[str, set[str]] = {z.id: set() for z in c.zones}
    task_item_ids: set[str] = set()
    for t in tasks.values():
        status = t.status
        assert status in VALID_TASK_STATES, f"invalid task status {status}"
        if status == "PREPARING" or status == "READY":
            expected_claims_by_zone[t.zone_id].add(t.id)
        if status in _DONE_TASK_STATES:
            assert t.started_s is not None and t.completed_s is not None and t.completed_s > t.started_s
        task_item_ids.add(t.item_id)

    # 2. Finite zonal local buffers & atomic claim consistency
    assert set(local_buffers) == set(zones), "local buffer zone key mismatch"
    seen_local_claims: set[str] = set()
    for z in c.zones:
        claims = local_buffers[z.id]
        claim_set = set(claims)
        assert len(claims) == len(claim_set), f"duplicate local buffer claim in {z.id}"
        assert len(claims) <= z.buffer_slots, "local buffer overflow"
        expected_claims = expected_claims_by_zone[z.id]
        assert claim_set == expected_claims, f"local buffer accounting drift in {z.id}"
        assert not (seen_local_claims & expected_claims), "task claimed in multiple local buffers"
        seen_local_claims |= expected_claims

    # Single pass over items for robot payload map & 1-to-1 item/task/carrier/package conservation.
    carried_by_robot: dict[str, list[str]] = {}
    assert len(tasks) == len(items) and task_item_ids == set(items), "lost/duplicated items"
    for item in items.values():
        loc = item.location
        task = tasks[f"T:{item.id}"]
        carrier = carriers.get(f"C:{item.id}")
        if loc == "SHELF":
            assert (task.status == "QUEUED" or task.status == "PREPARING") and carrier is None
        elif loc in robots:
            assert robots[loc].task_id == task.id and carrier is None
            carried_by_robot.setdefault(loc, []).append(item.id)
        elif loc == "CONSOLIDATION":
            assert carrier is not None and carrier.state == "CONSOLIDATION" and task.status == "DELIVERED"
            assert item.order_id in consolidation
            assert orders[item.order_id].status in _CONSOLIDATION_ORDER_STATES
        elif loc == "PACKAGE":
            package = s.packages[f"PKG:{item.order_id}"]
            assert item.id in package.item_ids and carrier is not None and carrier.state == "CONSUMED" and task.status == "DELIVERED"
            assert item.order_id not in consolidation
        elif loc.startswith("BUFFER:"):
            assert loc == f"BUFFER:{item.zone_id}"
            assert carrier is not None and carrier.state == "LOCAL_BUFFER" and task.status == "READY"
            assert task.id in local_buffers[item.zone_id]
        elif loc.startswith("C:"):
            assert carrier is not None and loc == carrier.id and carrier.state == "ON_BELT" and task.status == "IN_TRANSIT"
            assert task.id not in local_buffers[item.zone_id]
        elif loc.startswith("PACKING:"):
            station_id = loc.split(":", 1)[1]
            assert station_id in packing, f"unknown packing station {station_id}"
            station = packing[station_id]
            assert station.order_id == item.order_id and item.id in station.item_ids, "packing item ownership violation"
            assert carrier is not None and carrier.state == "PACKING" and task.status == "DELIVERED"
            assert item.order_id not in consolidation, "consolidation not released upon packing transfer"
            ord_obj = orders[item.order_id]
            assert ord_obj.status == "PACKING" and ord_obj.packing_station_id == station_id
        else:
            raise AssertionError(f"unknown item location {loc}")

    # 3. Exclusive robot ownership, valid state transitions & physical position bounds
    seen_robot_tasks: set[str] = set()
    for r in robots.values():
        r_tid = r.task_id
        if r_tid:
            assert r_tid not in seen_robot_tasks, "task assigned twice"
            seen_robot_tasks.add(r_tid)
        r_state = r.state
        assert r_state in VALID_ROBOT_STATES, f"invalid robot state {r_state}"
        zone = zones[r.zone_id]
        assert -1e-8 <= r.distance_m <= zone.pick_distance_m + 1e-8, f"robot {r.id} out of lane bounds"
        assert r.remaining_s >= -1e-8, f"negative robot remaining_s on {r.id}"
        assert r.jobs_since_charge >= 0, f"negative jobs_since_charge on {r.id}"
        if r_state == "FAILED":
            assert r.failed_until_s is not None, f"failed robot {r.id} missing failed_until_s"
            assert r.interrupted_state in _NON_FAILED_ROBOT_STATES, f"invalid interrupted_state on {r.id}"
            effective_state = r.interrupted_state
        else:
            assert r.failed_until_s is None and r.interrupted_state is None, f"stale failure metadata on {r.id}"
            effective_state = r_state
        carried_items = carried_by_robot.get(r.id)
        if effective_state in ACTIVE_ROBOT_TASK_STATES:
            assert r_tid is not None, f"active robot {r.id} missing task_id"
            task = tasks[r_tid]
            assert task.robot_id == r.id and task.status == "PREPARING" and task.zone_id == r.zone_id
            if effective_state in CARRYING_ROBOT_STATES:
                assert carried_items == [task.item_id], f"robot {r.id} payload mismatch in {effective_state}"
            else:
                assert not carried_items, f"robot {r.id} carrying item prematurely in {effective_state}"
                assert items[task.item_id].location == "SHELF"
        else:
            assert r_tid is None, f"non-working robot {r.id} still owns task {r_tid}"
            assert not carried_items, f"non-working robot {r.id} still holds item {carried_items}"

    # 4. Carrier uniqueness, belt separation & exit clearance
    seen_carrier_items: set[str] = set()
    belt = []
    arrived = []
    belt_len_tol = c.belt_length_m + 1e-8
    for p in carriers.values():
        assert p.item_id not in seen_carrier_items, "duplicated item carrier"
        seen_carrier_items.add(p.item_id)
        assert p.state in VALID_CARRIER_STATES, f"invalid carrier state {p.state}"
        assert -1e-8 <= p.position_m <= belt_len_tol, f"carrier {p.id} out of belt bounds"
        if p.state == "ON_BELT":
            belt.append(p)
        if p.arrived_s is not None:
            arrived.append(p)
    if len(belt) > 1:
        belt.sort(key=lambda p: p.position_m)
        min_spacing_tol = c.carrier_length_m + c.safe_gap_m - 1e-7
        for i in range(len(belt) - 1):
            assert belt[i + 1].position_m - belt[i].position_m >= min_spacing_tol, "unsafe belt separation"
    if len(arrived) > 1:
        arrived.sort(key=lambda p: (p.arrived_s, p.id))
        headway_tol = engine.book.headway_s - 1e-7
        for i in range(len(arrived) - 1):
            assert arrived[i + 1].arrived_s - arrived[i].arrived_s >= headway_tol, "unsafe exit clearance separation"

    # 5. Order-to-item 1-to-1 conservation & 7. Order lifecycle & timestamp causality
    expected_item_count = 0
    seen_order_items: set[str] = set()
    for order in orders.values():
        ostatus = order.status
        assert ostatus in VALID_ORDER_STATES, f"invalid order status {ostatus}"
        o_items = order.item_ids
        expected_item_count += len(o_items)
        for iid in o_items:
            assert iid not in seen_order_items and iid in items, "lost/duplicated items"
            seen_order_items.add(iid)
        if ostatus == "WAITING_ADMISSION":
            assert order.admitted_s is None and order.id not in consolidation
            for iid in o_items:
                assert items[iid].location == "SHELF"
        elif ostatus == "PREPARING":
            assert order.admitted_s is not None and order.id in consolidation
            assert order.packing_started_s is None and order.completed_s is None
        elif ostatus == "WAITING_PACKING":
            assert order.admitted_s is not None and order.ready_for_packing_s is not None
            assert order.id in consolidation
            for iid in o_items:
                assert items[iid].location == "CONSOLIDATION", "incomplete order waiting for packing"
        elif ostatus == "PACKING":
            assert order.admitted_s is not None and order.ready_for_packing_s is not None and order.packing_started_s is not None
            assert order.packing_started_s + 1e-9 >= order.ready_for_packing_s
            assert order.packing_station_id in packing and packing[order.packing_station_id].order_id == order.id
            assert order.id not in consolidation
            exp_loc = f"PACKING:{order.packing_station_id}"
            for iid in o_items:
                assert items[iid].location == exp_loc, "packing incomplete order"
        elif ostatus == "COMPLETED":
            assert order.ready_for_packing_s is not None and order.packing_started_s is not None and order.completed_s is not None
            assert order.completed_s > order.packing_started_s >= order.ready_for_packing_s - 1e-9
            assert set(s.packages[f"PKG:{order.id}"].item_ids) == set(o_items)
            for iid in o_items:
                assert items[iid].location == "PACKAGE"
            assert order.id not in consolidation
    assert expected_item_count == len(items), "lost/duplicated items"

    # 6. Exclusive packing station ownership
    seen_pack_orders: set[str] = set()
    seen_pack_items: set[str] = set()
    for station in packing.values():
        assert station.remaining_s >= -1e-8
        p_oid = station.order_id
        if p_oid is None:
            assert not station.item_ids and station.remaining_s <= 1e-8, f"idle station {station.id} holds items or remaining_s"
        else:
            assert p_oid not in seen_pack_orders, "order packed twice"
            seen_pack_orders.add(p_oid)
            order = orders[p_oid]
            assert order.status == "PACKING" and order.packing_station_id == station.id
            st_items = station.item_ids
            st_set = set(st_items)
            assert len(st_items) == len(st_set) and st_set == set(order.item_ids)
            exp_loc = f"PACKING:{station.id}"
            for iid in order.item_ids:
                assert items[iid].location == exp_loc, "packing incomplete order"
            assert order.id not in consolidation, "packing order still holds consolidation slots"
            for iid in st_items:
                assert iid not in seen_pack_items, "item owned by multiple packing stations"
                seen_pack_items.add(iid)
