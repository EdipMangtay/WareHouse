from dataclasses import dataclass
from warehouse_core.resources.buffers import claim_local_slot, local_claims
from warehouse_core.resources.robots import (
    choose_robot,
    is_battery_suitable,
    is_robot_eligible,
    ready_estimate,
    start_charging,
    start_task,
)


@dataclass(frozen=True)
class ZoneAgent:
    zone_id: str

    def dispatch(self, engine, priorities, schedule=None):
        zone = engine.zones[self.zone_id]
        s, now = engine.state, engine.now
        c = engine.config
        zone_robots_map = getattr(engine, "zone_robots", None)
        if zone_robots_map is not None:
            z_robots = zone_robots_map[self.zone_id]
        else:
            z_robots = tuple(sorted((r for r in s.robots.values() if r.zone_id == self.zone_id), key=lambda r: r.id))

        # Any idle robot that no longer satisfies battery suitability must charge before dispatch.
        has_eligible_robot = False
        for robot in z_robots:
            if robot.state == "IDLE":
                if not is_battery_suitable(robot, c):
                    start_charging(engine, robot)
                elif robot.task_id is None and robot.failed_until_s is None:
                    has_eligible_robot = True

        # Fast path: no eligible robot or full local buffer -> zero tasks can be dispatched this tick.
        buf_claims = s.local_buffers[self.zone_id]
        if not has_eligible_robot or len(buf_claims) >= zone.buffer_slots:
            return

        ordered_ids = schedule.preparation_order if schedule is not None else priorities
        # Anti-deadlock fallback: active_in_zone equals bool(s.local_buffers[zone_id]) by buffer invariant.
        active_in_zone = bool(buf_claims)
        tasks = s.tasks
        consolidation = s.consolidation
        sched_tasks = schedule.tasks if schedule is not None else None
        for task_id in ordered_ids:
            task = tasks.get(task_id)
            if task is None or task.zone_id != self.zone_id or task.status != "QUEUED":
                continue
            if task.order_id not in consolidation or len(buf_claims) >= zone.buffer_slots:
                continue
            plan_item = sched_tasks.get(task_id) if sched_tasks is not None else None
            # Honor conveyor-aware delayed preparation start when a valid future entry is planned.
            if (
                plan_item is not None
                and plan_item.planned_entry_s is not None
                and plan_item.planned_start_s > now + 1e-8
            ):
                continue
            # If the task is unscheduled due to temporary horizon pressure and zone is idle, allow forward progress.
            if (
                plan_item is not None
                and plan_item.planned_entry_s is None
                and active_in_zone
            ):
                continue
            robot = choose_robot(engine, task)
            if robot is None:
                break
            if not claim_local_slot(s, zone, task.id):
                continue
            start_task(engine, task, robot)
            active_in_zone = True
            if plan_item is not None:
                plan_item.status = "EXECUTING"
                plan_item.robot_id = robot.id
                if not engine.evaluation_mode:
                    if plan_item.delayed_start:
                        engine.telemetry.delayed_preparations += 1
                    if plan_item.advanced_for_conveyor:
                        engine.telemetry.conveyor_advancements += 1
            # Transparently record deferral if a later-arriving order's task started ahead of an older
            # un-delayed admitted order's queued task in this zone.
            if not engine.evaluation_mode:
                this_arr = s.orders[task.order_id].arrival_s
                for other in tasks.values():
                    if (
                        other.zone_id == self.zone_id
                        and other.status == "QUEUED"
                        and other.order_id in consolidation
                        and s.orders[other.order_id].arrival_s < this_arr - 1e-9
                    ):
                        other_plan = sched_tasks.get(other.id) if sched_tasks is not None else None
                        if other_plan is None or not other_plan.delayed_start:
                            engine.telemetry.record_deferral(other.order_id)

    def observe(self, engine):
        tasks = [t for t in engine.state.tasks.values() if t.zone_id == self.zone_id]
        zone_robots = [r for r in engine.state.robots.values() if r.zone_id == self.zone_id]
        return dict(
            id=self.zone_id,
            queued=sum(t.status == "QUEUED" for t in tasks),
            local_claims=local_claims(engine.state, self.zone_id),
            buffer_occupancy=sum(t.status == "READY" for t in tasks),
            buffer_slots=engine.zones[self.zone_id].buffer_slots,
            robot_ids=[r.id for r in zone_robots],
            eligible_robots=sum(is_robot_eligible(engine, r, self.zone_id) for r in zone_robots),
            ready_estimates={t.id: ready_estimate(engine, t) for t in tasks if t.status in {"PREPARING", "READY"}},
        )
