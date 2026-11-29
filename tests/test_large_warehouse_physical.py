"""Comprehensive physical, mathematical, agent, and API tests for `large_warehouse_v1`."""
from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
import sys
from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "packages") not in sys.path:
    sys.path.insert(0, str(ROOT / "packages"))
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.research.routes import create_router
from app.research.sessions import SessionRegistry
from warehouse_core.domain.config import Config
from warehouse_core.domain.topology import (
    LARGE_WAREHOUSE_PROFILE,
    large_warehouse_default_config_dict,
    load_large_warehouse_topology,
)
from warehouse_core.policies import POLICIES
from warehouse_core.simulation.engine import Simulation
from warehouse_core.simulation.scenario import load_scenario


def test_topology_geometry_zero_rack_collisions_and_unique_resources():
    topo = load_large_warehouse_topology()
    assert topo.profile_id == LARGE_WAREHOUSE_PROFILE
    assert topo.layout_id == "waretwin-large-conveyor-v2"
    assert topo.dimensions_m == (180.0, 120.0, 14.0)
    assert topo.rack_count == 247
    assert len(topo.shelves_by_id) == 247
    assert abs(topo.belt_length_m - 523.7) < 1e-3

    # Exact directed CCW merge arc order along large.json FORWARD segments
    assert topo.zones["Z4"].belt_entry_m == 0.0
    assert topo.zones["Z2"].belt_entry_m == 72.0
    assert topo.zones["Z1"].belt_entry_m == 309.0
    assert topo.zones["Z3"].belt_entry_m == 381.0

    # Every 0.5m point along all 247 shelf routes is strictly inside hall & collision-free
    for sh in topo.shelves_by_id.values():
        assert sh.route_distance_m >= 6.0
        steps = int(sh.route_distance_m * 2) + 1
        for k in range(steps):
            d = min(sh.route_distance_m, k * 0.5)
            x, z, _ = topo.sample_polyline_2d(sh.waypoints, d)
            assert 0.0 <= x <= 180.0 and 0.0 <= z <= 120.0
            assert not topo.point_intersects_rack(x, z), f"rack collision on {sh.id} at ({x}, {z})"

    # Zero modulo aliasing across all physical resources & zero rack collisions on all 64 home/buffer slots
    assert len(set(topo.consolidation_slots.values())) == 120
    assert len({st.center for st in topo.packing_stations.values()}) == 5
    assert len({ch.access_point for ch in topo.charging_stations.values()}) == 16
    assert len({s[1] for s in topo.outbound_slots}) == 24
    for z in topo.zones.values():
        assert len(set(z.home_slots)) == 16
        assert len(set(z.buffer_slots_xy)) == 16
        for hx, hz in z.home_slots:
            assert not topo.point_intersects_rack(hx, hz)
        for bx, bz in z.buffer_slots_xy:
            assert not topo.point_intersects_rack(bx, bz)


def test_large_warehouse_config_rejects_impossible_physical_capacities():
    base = large_warehouse_default_config_dict()
    with pytest.raises(ValueError, match="packing_stations"):
        Config.from_dict({**base, "packing_stations": 6})
    with pytest.raises(ValueError, match="consolidation_slots"):
        Config.from_dict({**base, "consolidation_slots": 121})
    with pytest.raises(ValueError, match="charging_capacity"):
        Config.from_dict({**base, "charging_capacity": 17})
    with pytest.raises(ValueError, match="belt_length_m"):
        Config.from_dict({**base, "belt_length_m": 600.0})


def test_large_high_density_48_robots_120_orders_active_fleet_and_invariants():
    """High-density full-fleet scenario dispatches >= 40 simultaneously moving robots with zero invariant violations."""
    sc = load_scenario(ROOT / "experiments/scenarios/large_warehouse_v1/large_high_density.json", seed=5001)
    assert len(sc.orders) == 120
    assert sum(z.robots for z in sc.config.zones) == 48
    assert sc.config.consolidation_slots == 120
    sim = Simulation(sc, policy="order_aware", algorithm_seed=7, validate=True)
    peak_active_robots = 0
    peak_on_belt = 0
    for _ in range(140):
        sim.step(1)
        active = sum(1 for r in sim.state.robots.values() if r.state not in {"IDLE", "FAILED", "CHARGING"})
        on_belt = sum(1 for c in sim.state.carriers.values() if c.state == "ON_BELT")
        peak_active_robots = max(peak_active_robots, active)
        peak_on_belt = max(peak_on_belt, on_belt)
    assert peak_active_robots >= 40, f"expected >=40 simultaneous active robots, got {peak_active_robots}"
    assert peak_on_belt >= 25, f"expected >=25 simultaneous carriers on belt, got {peak_on_belt}"
    snap = sim.snapshot()
    assert len(snap["robots"]) == 48
    assert len(snap["topology"]["consolidation_slots_coords"]) == 120


def test_finite_charging_capacity_and_exclusive_bay_ownership():
    """With 8 robots, battery_tasks=2, and charging_capacity=2, bays never overflow or double-assign."""
    cfg = large_warehouse_default_config_dict(
        robots_per_zone=2,
        buffer_slots_per_zone=5,
        consolidation_slots=16,
        packing_stations=4,
        charging_capacity=2,
    )
    cfg["battery_tasks"] = 2
    cfg["charge_s"] = 25.0
    sc = load_scenario(
        dict(
            name="large_charge_test",
            config=cfg,
            demand=dict(count=12, min_items=2, max_items=3, distinct_zones=True, interval_s=8.0, due_after_s=500.0),
            arrivals_period_s=96.0,
            drain_limit_s=1200.0,
        ),
        seed=501,
    )
    sim = Simulation(sc, policy="order_aware", algorithm_seed=7, validate=True)
    saw_charging = False
    saw_waiting_for_charger = False
    max_simultaneous_charging = 0

    while not sim.finished and sim.now < sc.technical_limit_s:
        sim.step(1)
        bays = sim.state.charging_bays
        assert len(bays) <= 2, f"charging overflow: {bays}"
        assert len(set(bays.values())) == len(bays)
        if bays:
            saw_charging = True
            max_simultaneous_charging = max(max_simultaneous_charging, len(bays))
        if any(r.state == "IDLE" and r.jobs_since_charge >= sim.config.battery_tasks for r in sim.state.robots.values()):
            saw_waiting_for_charger = True

    metrics = sim.current_metrics()
    assert metrics["completed_orders"] == 12
    assert metrics["open_orders"] == 0
    assert saw_charging and max_simultaneous_charging <= 2
    assert saw_waiting_for_charger, "expected charging bay contention under charging_capacity=2"


def test_crn_shelf_determinism_and_all_five_policies_on_large_disruptions():
    """All 5 policies + H3 share identical physical shelf assignments and obey all invariants under faults."""
    sc = load_scenario(ROOT / "experiments/scenarios/large_warehouse_v1/large_disruptions.json", seed=4101)
    # Trim order count slightly for fast unit test execution while keeping all 3 compound faults
    sc_fast = load_scenario(
        dict(
            name="large_disruptions_unit",
            config=sc.config.to_dict(),
            orders=list(sc.orders[:10]),
            incidents=list(sc.incidents),
            arrivals_period_s=120.0,
            drain_limit_s=1200.0,
        ),
        seed=4101,
    )
    reference_shelves: dict[str, tuple[str | None, float | None]] | None = None
    for pol, imode in [(p, "replanning") for p in POLICIES] + [("gwo_integrated", "simple_repair")]:
        sim = Simulation(sc_fast, policy=pol, algorithm_seed=7, search_budget=4, population_size=4, interruption_mode=imode, validate=True)
        metrics = sim.run()
        assert metrics["completed_orders"] == 10, f"{pol}:{imode} failed to complete all orders"
        assert metrics["open_orders"] == 0
        shelves = {tid: (t.shelf_id, t.route_distance_m) for tid, t in sim.state.tasks.items()}
        assert all(sid is not None and dist is not None and dist >= 6.0 for sid, dist in shelves.values())
        if reference_shelves is None:
            reference_shelves = shelves
        else:
            assert shelves == reference_shelves, f"CRN shelf mismatch on {pol}:{imode}"
        snap = sim.snapshot()
        assert snap["topology"]["profile_id"] == LARGE_WAREHOUSE_PROFILE
        assert snap["topology"]["rack_count"] == 247
        # Authoritative coordinates in snapshot must sit inside 180x120m hall
        for r in snap["robots"]:
            assert 0.0 <= r["position"][0] <= 180.0 and 0.0 <= r["position"][2] <= 120.0
            assert r["heading"] is not None
        for p in snap["packing"]:
            assert p["physical_id"].startswith("PACK-")
            assert p["world_position"] is not None
        for pkg in snap["packages"]:
            assert pkg["dock_id"] in {"OUTBOUND-1", "OUTBOUND-2"}
            assert pkg["world_position"] is not None


def test_api_supports_large_warehouse_v1_catalog_sessions_and_arena(tmp_path: Path):
    registry = SessionRegistry(tmp_path / "live")

    @asynccontextmanager
    async def lifespan(_app):
        yield
        await registry.close()

    app = FastAPI(lifespan=lifespan)
    app.include_router(create_router(registry))
    with TestClient(app) as client:
        cat = client.get("/api/research/catalog")
        assert cat.status_code == 200
        cdata = cat.json()
        assert "large_multi_zone" in cdata["scenarios"]
        profile_ids = [p["id"] for p in cdata["warehouse_profiles"]]
        assert "large_warehouse_v1" in profile_ids and "benchmark_4zone" in profile_ids

        # Create native large_warehouse_v1 session
        res = client.post(
            "/api/research/sessions",
            json={
                "warehouse_profile": "large_warehouse_v1",
                "scenario": "large_multi_zone",
                "scenario_seed": 4101,
                "policy": "gwo_integrated",
                "search_budget": 4,
                "population_size": 4,
            },
        )
        assert res.status_code == 201, res.text
        frame = res.json()
        sid = frame["session_id"]
        st = frame["state"]
        assert st["topology"]["profile_id"] == "large_warehouse_v1"
        assert st["topology"]["rack_count"] == 247
        assert st["config"]["belt_length_m"] == pytest.approx(523.7, abs=1e-2)
        assert len(st["packing"]) == 5

        # Step 8 ticks and verify authoritative world coordinates & agent orchestration payload
        step_res = client.post(
            f"/api/research/sessions/{sid}/commands",
            json={"command_id": "step-large-1", "action": "STEP", "ticks": 8},
        )
        assert step_res.status_code == 200
        s2 = step_res.json()["state"]
        assert s2["tick"] == 8
        assert any(t["rack_id"] is not None and t["route_distance_m"] >= 6.0 for t in s2["tasks"])

        diag = client.get(f"/api/research/sessions/{sid}/diagnostics")
        assert diag.status_code == 200
        ddata = diag.json()
        z1_obs = ddata["agent_orchestration"]["current_observation"]["zone_observations"]["Z1"]
        assert z1_obs["local_constraints"]["rack_count"] == 60
        assert z1_obs["local_constraints"]["induction_id"] == "IND-A"
        assert z1_obs["local_constraints"]["total_charging_bays"] == 16

        # Reject incompatible benchmark_4zone profile on native large_* scenario
        bad = client.post(
            "/api/research/sessions",
            json={"warehouse_profile": "benchmark_4zone", "scenario": "large_balanced"},
        )
        assert bad.status_code == 400

        # Cleanup session
        assert client.delete(f"/api/research/sessions/{sid}").status_code == 204
