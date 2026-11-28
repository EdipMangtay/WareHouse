from dataclasses import asdict
from warehouse_core.domain.models import is_item_arrived
from warehouse_core.policies import get_policy_spec
from warehouse_core.resources.robots import ready_estimate


def snapshot(engine):
    s, c, now = engine.state, engine.config, engine.now
    policy_spec = get_policy_spec(engine.policy)
    sched_orders = engine.schedule.orders if engine.schedule is not None else {}
    orders = []
    for o in s.orders.values():
        value = asdict(o)
        value["missing_item_ids"] = [i for i in o.item_ids if not is_item_arrived(s.items[i].location)]
        value["wait_reason"] = (
            "consolidation_capacity"
            if o.status == "WAITING_ADMISSION"
            else "packing_capacity_or_outage"
            if o.status == "WAITING_PACKING"
            else "packing_in_progress"
            if o.status == "PACKING"
            else "awaiting_components"
            if o.status == "PREPARING"
            else None
        )
        value["deferral_count"] = engine.telemetry.order_deferrals.get(o.id, 0)
        plan_order = sched_orders.get(o.id)
        value["estimated_completion_s"] = (
            o.completed_s
            if o.completed_s is not None
            else (plan_order.estimated_completion_s if plan_order is not None else None)
        )
        # Authoritative per-order wait breakdown (simulation seconds).
        adm_wait = round((o.admitted_s if o.admitted_s is not None else now) - o.arrival_s, 9)
        arrived_times = [
            s.carriers[f"C:{iid}"].arrived_s
            for iid in o.item_ids
            if f"C:{iid}" in s.carriers and s.carriers[f"C:{iid}"].arrived_s is not None
        ]
        cons_wait = (
            round(max(0.0, (o.ready_for_packing_s if o.ready_for_packing_s is not None else now) - min(arrived_times)), 9)
            if arrived_times
            else 0.0
        )
        pack_wait = (
            round(max(0.0, (o.packing_started_s if o.packing_started_s is not None else now) - o.ready_for_packing_s), 9)
            if o.ready_for_packing_s is not None
            else 0.0
        )
        lb_waits = []
        assigned_robots = []
        for iid in o.item_ids:
            t = s.tasks.get(f"T:{iid}")
            if t is not None:
                if t.robot_id:
                    assigned_robots.append(t.robot_id)
                if t.ready_s is not None:
                    car = s.carriers.get(f"C:{iid}")
                    end_lb = car.entered_s if (car is not None and car.entered_s is not None) else now
                    lb_waits.append(round(max(0.0, end_lb - t.ready_s), 9))
        value["assigned_robot_ids"] = sorted(set(assigned_robots))
        value["waiting_durations_s"] = dict(
            total_s=round((o.completed_s if o.completed_s is not None else now) - o.arrival_s, 9),
            admission_s=adm_wait,
            local_buffer_max_s=max(lb_waits) if lb_waits else 0.0,
            consolidation_s=cons_wait,
            packing_queue_s=pack_wait,
        )
        orders.append(value)

    robots = []
    for r in s.robots.values():
        value = asdict(r)
        value.pop("remaining_s")  # Realized future pick duration is intentionally private.
        value["position"] = [engine.zones[r.zone_id].entry_m + r.lane * 1.5, 0, -3 - r.distance_m]
        value["estimated_ready_s"] = ready_estimate(engine, s.tasks[r.task_id]) if r.task_id else None
        robots.append(value)

    return dict(
        schema_version="2.0",
        tick=s.tick,
        time_s=now,
        tick_s=c.tick_s,
        policy=engine.policy,
        policy_code=policy_spec.code,
        interruption_mode=getattr(engine, "interruption_mode", "replanning"),
        predictor=getattr(engine, "predictor_name", getattr(engine.predictor, "name", "historical")),
        search_budget=engine.search_budget,
        population_size=getattr(engine, "population_size", None),
        time_limit_ms=engine.time_limit_ms,
        scenario=engine.scenario.name,
        scenario_seed=engine.scenario.scenario_seed,
        algorithm_seed=engine.algorithm_seed,
        config=c.to_dict(),
        orders=orders,
        items=[asdict(v) for v in s.items.values()],
        tasks=[asdict(v) for v in s.tasks.values()],
        robots=robots,
        carriers=[asdict(v) for v in s.carriers.values()],
        packages=[asdict(v) for v in s.packages.values()],
        packing=[asdict(v) for v in s.packing.values()],
        zones=[a.observe(engine) for a in engine.agents],
        belt=dict(stopped=s.belt_stopped_until_s is not None, restore_at_s=s.belt_stopped_until_s),
        consolidation=dict(
            reserved_slots=sum(s.consolidation.values()),
            capacity_slots=c.consolidation_slots,
            orders=dict(s.consolidation),
        ),
        reservations=engine.book.dump(),
        schedule=engine.schedule.to_summary_dict() if engine.schedule is not None else None,
        plan_timeline=engine.telemetry.plan_timeline[-10:],
        reservation_timeline=engine.telemetry.reservation_timeline[-100:],
        events=engine.telemetry.events[-100:],
        decisions=engine.telemetry.decisions[-10:],
        metrics=engine.current_metrics(),
        finished=engine.finished,
    )
