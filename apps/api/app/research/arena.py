"""Synchronized 5-Model Comparison Arena (Module 6).

Runs all five policies (B1 FIFO, B2 Order-Aware, B3 GWO Conveyor, B4 Local Search,
P1 Integrated GWO) plus an optional H3 simple-repair comparison lane in lockstep
under the EXACT SAME resolved Scenario (identical orders, arrival times, preparation
CRN seeds, physical parameters, and synchronized live fault/order injections).
"""
from __future__ import annotations

import asyncio
from collections import OrderedDict
from pathlib import Path
from time import monotonic
from typing import Any
import uuid

from contracts.research import Command, CreateArena
from warehouse_core.optimization.representation import Priorities
from warehouse_core.policies import POLICIES, get_policy_spec
from warehouse_core.simulation.engine import Simulation
from warehouse_core.telemetry.artifacts import version_info

from .diagnostics import (
    build_scenario_with_stress,
    compute_agent_orchestration_payload,
    compute_workload_telemetry,
    enrich_diagnostics_with_realized,
    resolve_scenario_path,
    step_engine_with_diagnostics,
)

ROOT = Path(__file__).resolve().parents[4]


class ArenaLane:
    """One isolated policy simulation inside a synchronized Comparison Arena."""

    def __init__(self, key: str, policy: str, interruption_mode: str, engine: Simulation):
        self.key = key
        self.policy = policy
        self.interruption_mode = interruption_mode
        self.spec = get_policy_spec(policy)
        self.engine = engine
        self.diagnostics: OrderedDict[str, dict[str, Any]] = OrderedDict()

    def step_one(self) -> None:
        eng = self.engine
        if eng.finished or eng.now >= eng.scenario.horizon_s:
            return
        step_engine_with_diagnostics(eng, self.diagnostics, max_entries=40)

    def compact_frame(self) -> dict[str, Any]:
        eng = self.engine
        s, c = eng.state, eng.config
        metrics = eng.current_metrics()
        workload = compute_workload_telemetry(eng)
        latest_dec = eng.telemetry.decisions[-1] if eng.telemetry.decisions else None
        return dict(
            key=self.key,
            policy=self.policy,
            policy_code=self.spec.code,
            policy_name=self.spec.name,
            interruption_mode=self.interruption_mode,
            uses_search=self.spec.uses_search,
            tick=s.tick,
            time_s=eng.now,
            finished=eng.finished,
            metrics=metrics,
            workload=workload,
            belt=dict(stopped=s.belt_stopped_until_s is not None, restore_at_s=s.belt_stopped_until_s, length_m=c.belt_length_m),
            consolidation=dict(
                reserved_slots=sum(s.consolidation.values()),
                capacity_slots=c.consolidation_slots,
                active_orders=len(s.consolidation),
            ),
            packing=[
                dict(id=p.id, order_id=p.order_id, remaining_s=p.remaining_s, failed=p.failed_until_s is not None)
                for p in sorted(s.packing.values(), key=lambda x: x.id)
            ],
            robots_2d=[
                dict(
                    id=r.id,
                    zone_id=r.zone_id,
                    lane=r.lane,
                    state=r.state,
                    x=round(eng.zones[r.zone_id].entry_m + r.lane * 1.5, 2),
                    z=round(-3.0 - r.distance_m, 2),
                    distance_m=round(r.distance_m, 2),
                    task_id=r.task_id,
                )
                for r in sorted(s.robots.values(), key=lambda x: x.id)
            ],
            carriers_2d=[
                dict(id=car.id, order_id=car.order_id, zone_id=car.zone_id, state=car.state, position_m=round(car.position_m, 2))
                for car in s.carriers.values()
                if car.state != "CONSUMED"
            ],
            latest_decision=(
                dict(
                    id=latest_dec["id"],
                    time_s=latest_dec["time_s"],
                    trigger=latest_dec["trigger"],
                    plan_version=latest_dec.get("plan_version"),
                    response_type=latest_dec.get("response_type"),
                    predicted_objective_s=latest_dec.get("predicted_objective_s"),
                    estimated_mean_completion_s=latest_dec.get("estimated_mean_completion_s"),
                    evaluations=latest_dec.get("evaluations", 0),
                    compute_ms=round(float(latest_dec.get("compute_ms", 0.0)), 3),
                    explanation=latest_dec.get("explanation", ""),
                    preparation=list(latest_dec.get("preparation", []))[:12],
                    conveyor=list(latest_dec.get("conveyor", []))[:12],
                    changed_priorities=latest_dec.get("changed_priorities"),
                )
                if latest_dec
                else None
            ),
            plan_timeline=eng.telemetry.plan_timeline[-15:],
            reservation_timeline=eng.telemetry.reservation_timeline[-20:],
        )


class ComparisonArena:
    """Manages 5–6 lockstep simulations on the exact same external Scenario realization."""

    def __init__(self, request: CreateArena, version: dict):
        path = resolve_scenario_path(ROOT, request.scenario)
        if path is None:
            raise ValueError("unknown scenario")
        self.id = uuid.uuid4().hex
        self.request = request
        self.version = version
        stress = request.stress_config.model_dump(exclude_none=True) if request.stress_config else None
        self.scenario = build_scenario_with_stress(
            path,
            request.scenario_seed,
            warehouse_profile=request.warehouse_profile,
            stress_config=stress,
        )
        self.lanes: list[ArenaLane] = self._build_lanes()
        self.paused = True
        self.speed = 1.0
        self.accumulator = 0.0
        self.revision = 0
        self.generation = 0
        self.error: str | None = None
        self.lock = asyncio.Lock()
        self.worker: asyncio.Task | None = None
        self.commands: list[dict[str, Any]] = []
        self.seen: OrderedDict[str, dict[str, Any]] = OrderedDict()
        self.last_access = monotonic()

    def _build_lanes(self) -> list[ArenaLane]:
        r = self.request
        lanes: list[ArenaLane] = []
        for pol in POLICIES:
            eng = Simulation(
                self.scenario,
                pol,
                r.algorithm_seed,
                r.search_budget,
                r.time_limit_ms,
                population_size=r.population_size,
                interruption_mode=r.interruption_mode,
                predictor=r.predictor,
            )
            lanes.append(ArenaLane(f"{pol}:{r.interruption_mode}", pol, r.interruption_mode, eng))
        if r.include_simple_repair and r.interruption_mode == "replanning":
            sr_eng = Simulation(
                self.scenario,
                "gwo_integrated",
                r.algorithm_seed,
                r.search_budget,
                r.time_limit_ms,
                population_size=r.population_size,
                interruption_mode="simple_repair",
                predictor=r.predictor,
            )
            lanes.append(ArenaLane("gwo_integrated:simple_repair", "gwo_integrated", "simple_repair", sr_eng))
        return lanes

    def _step_all(self, ticks: int) -> int:
        stepped = 0
        for _ in range(ticks):
            if all(l.engine.finished or l.engine.now >= self.scenario.horizon_s for l in self.lanes):
                break
            for lane in self.lanes:
                lane.step_one()
            stepped += 1
        return stepped

    def frame(self) -> dict[str, Any]:
        self.last_access = monotonic()
        return dict(
            arena_id=self.id,
            comparison_scope="single_seed_live_demonstration",
            statistical_note="Tek tohumlu canlı karşılaştırma demosu — istatistiksel geçerlilik için 30-tohum toplu deney merkezini kullanın.",
            scenario=self.request.scenario,
            scenario_seed=self.request.scenario_seed,
            algorithm_seed=self.request.algorithm_seed,
            search_budget=self.request.search_budget,
            population_size=self.request.population_size,
            predictor=self.request.predictor,
            revision=self.revision,
            generation=self.generation,
            paused=self.paused,
            speed=self.speed,
            error=self.error,
            time_s=max((l.engine.now for l in self.lanes), default=0.0),
            finished=all(l.engine.finished for l in self.lanes),
            config=self.scenario.config.to_dict(),
            lanes=[lane.compact_frame() for lane in self.lanes],
        )

    def lane_diagnostics(self, lane_key: str) -> dict[str, Any]:
        for lane in self.lanes:
            if lane.key == lane_key or lane.policy == lane_key:
                return dict(
                    lane_key=lane.key,
                    policy=lane.policy,
                    interruption_mode=lane.interruption_mode,
                    workload=compute_workload_telemetry(lane.engine),
                    agent_orchestration=compute_agent_orchestration_payload(lane.engine),
                    decisions=enrich_diagnostics_with_realized(lane.diagnostics, lane.engine),
                )
        raise ValueError(f"unknown arena lane: {lane_key!r}")

    async def command(self, command: Command) -> dict[str, Any]:
        async with self.lock:
            body = command.model_dump()
            if command.command_id in self.seen:
                if self.seen[command.command_id] != body:
                    raise ValueError("command_id already used with different content")
                return self.frame()
            action = command.action
            at = max((l.engine.now for l in self.lanes), default=0.0)
            if action == "STEP":
                if not self.paused:
                    raise ValueError("pause before stepping")
                await asyncio.to_thread(self._step_all, command.ticks)
            elif action == "PLAY":
                if self.error:
                    raise ValueError("reset arena after an error")
                self.paused, self.speed = False, command.speed
                self.accumulator = 0.0
            elif action == "PAUSE":
                self.paused, self.accumulator = True, 0.0
            elif action == "RESET":
                self.lanes = self._build_lanes()
                self.paused, self.accumulator, self.error = True, 0.0, None
                self.generation += 1
                self.commands = []
                if self.worker is None or self.worker.done():
                    self.worker = asyncio.create_task(self.run())
            elif action == "INJECT":
                # Synchronized injection at identical simulation time across all independent engines.
                for lane in self.lanes:
                    lane.engine.inject(command.kind, command.target, command.duration_s)
            elif action == "ADD_ORDER":
                if command.order_id in {o["id"] for o in self.scenario.orders}:
                    raise ValueError("order ID is reserved by the scenario")
                for lane in self.lanes:
                    lane.engine.add_order(
                        dict(
                            id=command.order_id,
                            zones=command.zones,
                            arrival_s=lane.engine.now,
                            due_s=lane.engine.now + command.due_after_s,
                        )
                    )
            else:
                raise ValueError(f"unsupported arena action: {action}")
            self.commands.append(dict(at_s=at, generation=self.generation, **body))
            self.seen[command.command_id] = body
            if len(self.seen) > 2048:
                self.seen.popitem(last=False)
            self.revision += 1
            return self.frame()

    async def run(self) -> None:
        last = monotonic()
        try:
            while True:
                await asyncio.sleep(0.08)
                current = monotonic()
                dt, last = min(0.25, current - last), current
                async with self.lock:
                    if self.paused:
                        continue
                    self.accumulator += dt * self.speed
                    tick_s = self.scenario.config.tick_s
                    count = min(2, int(self.accumulator / tick_s))
                    if count:
                        stepped = await asyncio.to_thread(self._step_all, count)
                        self.accumulator = max(0.0, self.accumulator - stepped * tick_s)
                        if stepped:
                            self.revision += 1
                        if all(l.engine.finished or l.engine.now >= self.scenario.horizon_s for l in self.lanes):
                            self.paused = True
                            self.accumulator = 0.0
        except asyncio.CancelledError:
            raise
        except Exception as err:
            self.error, self.paused = f"{type(err).__name__}: {err}", True
            self.revision += 1


class ArenaRegistry:
    def __init__(self):
        self.arenas: dict[str, ComparisonArena] = {}
        self.version: dict | None = None
        self._lock = asyncio.Lock()

    async def create(self, request: CreateArena) -> ComparisonArena:
        async with self._lock:
            expired = [aid for aid, a in list(self.arenas.items()) if monotonic() - a.last_access > 3600]
            for aid in expired:
                await self._delete_unlocked(aid)
            if len(self.arenas) >= 4:
                # Reclaim oldest arena cleanly so researcher never hits deadlocks during exploration.
                oldest = min(self.arenas.values(), key=lambda a: a.last_access)
                await self._delete_unlocked(oldest.id)
            if self.version is None:
                self.version = version_info(ROOT)
            arena = ComparisonArena(request, self.version)
            self.arenas[arena.id] = arena
            arena.worker = asyncio.create_task(arena.run())
            return arena

    async def _delete_unlocked(self, aid: str) -> None:
        arena = self.arenas.pop(aid, None)
        if arena is None:
            return
        async with arena.lock:
            arena.paused = True
            if arena.worker:
                arena.worker.cancel()
        if arena.worker:
            try:
                await arena.worker
            except asyncio.CancelledError:
                pass

    async def delete(self, aid: str) -> None:
        async with self._lock:
            await self._delete_unlocked(aid)

    async def close(self) -> None:
        async with self._lock:
            for aid in list(self.arenas):
                await self._delete_unlocked(aid)
