/**
 * Authoritative Research-to-Large-Warehouse Adapter.
 *
 * Maps every operational entity of the authoritative Python `ResearchSnapshot`
 * (Z1..Z4, robots, carriers, timed reservations, consolidation, packing stations,
 * charging bays, and completed packages) directly onto the REAL full-scale
 * 180 x 120 m industrial warehouse layout (`active_layout.json`, 247 racks,
 * 24 perimeter & induction/exit conveyors, 5 sorting benches, 5 packing benches,
 * 16 charging stations, and 4 dock doors).
 *
 * Zero miniature diorama geometry. Zero legacy operational simulation state.
 */
import type { Carrier, ResearchSnapshot, Robot } from '../../../../../../packages/contracts/research';
import { layout } from '../../../state/store';
import { sceneBounds } from '../../../layout/sceneBounds';
import type { Selection } from '../presentation';

export type Point3 = [number, number, number];

export interface LargeZoneBinding {
    researchZoneId: string;
    displayName: string; // "Zone 1", "Zone 2", "Zone 3", "Zone 4"
    layoutZoneId: string; // "ZONE_A", "ZONE_B", "ZONE_C", "ZONE_D"
    quadrantLabel: string;
    color: string;
    bounds: { x0: number; x1: number; z0: number; z1: number; cx: number; cz: number; width: number; depth: number };
    inductionId: string;
    inductionPoint: [number, number]; // Access point inside wall
    mergeWorldPoint: Point3; // Exact exterior merge onto perimeter belt
    side: 'west' | 'east';
    openAislesZ: number[];
    aisleStartX: number; // near induction wall (distance_m = 0)
    aislePickX: number; // deep in rack aisle (distance_m = pick_distance_m)
    beltPolyline: [number, number][]; // Real exterior conveyor polyline to south packing/consolidation manifold
}

export interface ResearchHeatmapCell {
    id: string;
    label: string;
    x: number;
    z: number;
    width: number;
    depth: number;
    intensity: number;
    metricText: string;
}

export interface SceneParitySnapshot {
    scene_kind: 'large_warehouse_unified';
    mini_scene_removed: true;
    layout_id: string;
    layout_dimensions_m: [number, number, number];
    rack_count: number;
    zone_labels: string[];
    time_s: number;
    tick: number;
    policy: string;
    policy_code: string;
    plan_version: number | null;
    belt_stopped: boolean;
    robot_ids: string[];
    robot_positions: Record<string, [number, number, number]>;
    robot_world_positions: Record<string, [number, number, number]>;
    robot_states: Record<string, string>;
    active_carrier_ids: string[];
    consolidation_reserved: number;
    consolidation_capacity: number;
    packing_orders: Record<string, string | null>;
    completed_orders: number;
    open_orders: number;
}

export const LARGE_SITE = sceneBounds(layout);
export const LARGE_WIDTH = layout.size.width;
export const LARGE_DEPTH = layout.size.depth;
export const LARGE_HEIGHT = layout.size.height;

function zoneBoundsFromLayout(layoutZoneId: string, fallback: [number, number, number, number]) {
    const found = layout.zones.find(z => z.id === layoutZoneId);
    if (!found || !found.polygon.length) {
        const [x0, z0, x1, z1] = fallback;
        return { x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, width: x1 - x0, depth: z1 - z0 };
    }
    const xs = found.polygon.map(p => p[0]);
    const zs = found.polygon.map(p => p[1]);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const z0 = Math.min(...zs);
    const z1 = Math.max(...zs);
    return { x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, width: x1 - x0, depth: z1 - z0 };
}

/** Exact mapping of research zones Z1..Z4 onto the 4 full-scale quadrants of the 180x120m warehouse. */
export const LARGE_ZONE_BINDINGS: readonly LargeZoneBinding[] = [
    {
        researchZoneId: 'Z1',
        displayName: 'Zone 1',
        layoutZoneId: 'ZONE_A',
        quadrantLabel: 'Kuzeybatı · Bölge 1',
        color: '#0d9488',
        bounds: zoneBoundsFromLayout('ZONE_A', [2, 15, 90, 57]),
        inductionId: 'IND-A',
        inductionPoint: [2.5, 20.5],
        mergeWorldPoint: [-4, 1.05, 20.5],
        side: 'west',
        openAislesZ: [22.0, 34.0, 46.0, 28.0, 40.0, 53.5],
        aisleStartX: 3.2,
        aislePickX: 74.0,
        beltPolyline: [
            [-0.8, 20.5],
            [-4, 20.5],
            [-4, 92.5],
            [-4, 124],
            [104, 124],
            [104, 120.8],
        ],
    },
    {
        researchZoneId: 'Z2',
        displayName: 'Zone 2',
        layoutZoneId: 'ZONE_B',
        quadrantLabel: 'Kuzeydoğu · Bölge 2',
        color: '#d97706',
        bounds: zoneBoundsFromLayout('ZONE_B', [90, 15, 178, 57]),
        inductionId: 'IND-B',
        inductionPoint: [177.5, 20.5],
        mergeWorldPoint: [184, 1.05, 20.5],
        side: 'east',
        openAislesZ: [22.0, 34.0, 46.0, 28.0, 40.0, 53.5],
        aisleStartX: 175.0,
        aislePickX: 104.0,
        beltPolyline: [
            [180.8, 20.5],
            [184, 20.5],
            [184, 92.5],
            [184, 124],
            [168, 124],
            [104, 124],
            [104, 120.8],
        ],
    },
    {
        researchZoneId: 'Z3',
        displayName: 'Zone 3',
        layoutZoneId: 'ZONE_C',
        quadrantLabel: 'Güneybatı · Bölge 3',
        color: '#059669',
        bounds: zoneBoundsFromLayout('ZONE_C', [2, 57, 90, 99]),
        inductionId: 'IND-C',
        inductionPoint: [2.5, 92.5],
        mergeWorldPoint: [-4, 1.05, 92.5],
        side: 'west',
        openAislesZ: [88.0, 76.0, 64.0, 82.0, 70.0, 94.0],
        aisleStartX: 3.2,
        aislePickX: 74.0,
        beltPolyline: [
            [-0.8, 92.5],
            [-4, 92.5],
            [-4, 124],
            [104, 124],
            [104, 120.8],
        ],
    },
    {
        researchZoneId: 'Z4',
        displayName: 'Zone 4',
        layoutZoneId: 'ZONE_D',
        quadrantLabel: 'Güneydoğu · Bölge 4',
        color: '#7c3aed',
        bounds: zoneBoundsFromLayout('ZONE_D', [90, 57, 178, 99]),
        inductionId: 'IND-D',
        inductionPoint: [177.5, 92.5],
        mergeWorldPoint: [184, 1.05, 92.5],
        side: 'east',
        openAislesZ: [88.0, 76.0, 64.0, 82.0, 70.0, 94.0],
        aisleStartX: 175.0,
        aislePickX: 104.0,
        beltPolyline: [
            [180.8, 92.5],
            [184, 92.5],
            [184, 124],
            [168, 124],
            [104, 124],
            [104, 120.8],
        ],
    },
];

export const LARGE_ZONE_BY_RESEARCH_ID = new Map(
    LARGE_ZONE_BINDINGS.map(b => [b.researchZoneId, b]),
);

export const WAREHOUSE_SHELL_ZONE_OVERRIDES: Record<string, { code: string; title: string; subtitle: string; color?: string }> = {
    ZONE_A: { code: 'ZONE 1', title: 'Bölge 1 · Z1', subtitle: 'KUZEYBATI HAZIRLAMA · IND-A', color: '#0d9488' },
    ZONE_B: { code: 'ZONE 2', title: 'Bölge 2 · Z2', subtitle: 'KUZEYDOĞU HAZIRLAMA · IND-B', color: '#d97706' },
    ZONE_C: { code: 'ZONE 3', title: 'Bölge 3 · Z3', subtitle: 'GÜNEYBATI HAZIRLAMA · IND-C', color: '#059669' },
    ZONE_D: { code: 'ZONE 4', title: 'Bölge 4 · Z4', subtitle: 'GÜNEYDOĞU HAZIRLAMA · IND-D', color: '#7c3aed' },
};

export function getZoneBinding(zoneId: string, fallbackIdx = 0): LargeZoneBinding {
    return LARGE_ZONE_BY_RESEARCH_ID.get(zoneId) ?? LARGE_ZONE_BINDINGS[fallbackIdx % LARGE_ZONE_BINDINGS.length];
}

function samplePolyline(pts: [number, number][], uRaw: number): { x: number; z: number; yaw: number } {
    const u = Math.max(0, Math.min(1, uRaw));
    let total = 0;
    const segs: { ax: number; az: number; bx: number; bz: number; len: number; start: number }[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i];
        const [bx, bz] = pts[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        segs.push({ ax, az, bx, bz, len, start: total });
        total += len;
    }
    const target = u * total;
    const seg = segs.find(s => target <= s.start + s.len) ?? segs[segs.length - 1];
    const t = seg.len > 1e-6 ? (target - seg.start) / seg.len : 0;
    const x = seg.ax + (seg.bx - seg.ax) * t;
    const z = seg.az + (seg.bz - seg.az) * t;
    const yaw = -Math.atan2(seg.bz - seg.az, seg.bx - seg.ax);
    return { x, z, yaw };
}

const SORTING_STATIONS = layout.stations.filter(s => s.kind === 'SORTING');
const PACKING_STATIONS = layout.stations.filter(s => s.kind === 'PACKING');
const OUTBOUND_DOCKS = layout.docks.filter(d => d.kind === 'OUTBOUND');
const CHARGING_BAYS = layout.charging_stations;

/** Real large-warehouse position for packing station P1..Pk (mapped onto PACK-01..PACK-05). */
export function largePackingPosition(index: number): Point3 {
    const st = PACKING_STATIONS[index % Math.max(1, PACKING_STATIONS.length)];
    if (!st) return [104 + index * 16, 0, 104];
    const [x0, z0, x1, z1] = st.rect;
    return [(x0 + x1) / 2, 0, (z0 + z1) / 2];
}

/** Real large-warehouse position for consolidation slot index (mapped onto SORT-01..SORT-05 benches). */
export function largeConsolidationSlot(index: number): Point3 {
    const st = SORTING_STATIONS[Math.floor(index / 4) % Math.max(1, SORTING_STATIONS.length)];
    if (!st) return [10 + (index % 12) * 2.5, 1.08, 104];
    const [x0, z0, x1, z1] = st.rect;
    const local = index % 4;
    const sx = x0 + 1.6 + local * ((x1 - x0 - 3.2) / 3);
    const sz = (z0 + z1) / 2;
    return [sx, 1.12, sz];
}

/** Real large-warehouse position for completed package in Outbound Dispatch (OUTBOUND-1 / OUTBOUND-2). */
export function largeDispatchSlot(index: number): Point3 {
    const dock = OUTBOUND_DOCKS[index % Math.max(1, OUTBOUND_DOCKS.length)];
    const [x0, z0, x1, z1] = dock ? dock.rect : [100, 2, 172, 12];
    const local = Math.floor(index / Math.max(1, OUTBOUND_DOCKS.length));
    const cols = 4;
    const sx = x0 + 1.2 + (local % cols) * ((x1 - x0 - 2.4) / Math.max(1, cols - 1));
    const sz = z0 + 1.5 + Math.floor(local / cols) * 1.4;
    return [sx, 0.58, Math.min(z1 - 0.8, sz)];
}

/** Map an authoritative Python research robot 1-to-1 onto a collision-free aisle or charging bay of the 180x120m warehouse. */
export function mapRobotToLargeWarehouse(
    robot: Robot,
    state: ResearchSnapshot,
): { position: Point3; heading: number } {
    const zoneCfg = state.config.zones.find(z => z.id === robot.zone_id);
    const zoneIdx = Math.max(0, state.config.zones.findIndex(z => z.id === robot.zone_id));
    const binding = getZoneBinding(robot.zone_id, zoneIdx);

    if (robot.state === 'CHARGING') {
        const allRobotsIdx = Math.max(0, state.robots.findIndex(r => r.id === robot.id));
        const bay = CHARGING_BAYS[allRobotsIdx % Math.max(1, CHARGING_BAYS.length)];
        if (bay) {
            return { position: [bay.access_point[0], 0, bay.access_point[1]], heading: Math.PI / 2 };
        }
    }

    const pickDist = Math.max(0.5, zoneCfg?.pick_distance_m ?? 6.0);
    const progress = Math.max(0, Math.min(1, robot.distance_m / pickDist));
    const laneIdx = robot.lane % binding.openAislesZ.length;
    const aisleZ = binding.openAislesZ[laneIdx];
    const x = binding.aisleStartX + (binding.aislePickX - binding.aisleStartX) * progress;

    // Orient humanoid robot along aisle travel direction (+X or -X)
    const movingIntoRacks = robot.state === 'MOVING_TO_PICK' || robot.state === 'PICKING';
    const goingEast = binding.side === 'west' ? movingIntoRacks : !movingIntoRacks;
    const heading = goingEast ? 0 : Math.PI;

    return { position: [x, 0, aisleZ], heading };
}

/** Map an authoritative Python research carrier 1-to-1 onto the real 180x120m induction chute, exterior perimeter belt, sorting bench, or packing workbench. */
export function mapCarrierToLargeWarehouse(
    carrier: Carrier,
    state: ResearchSnapshot,
): { position: Point3; yaw: number } {
    const zoneCfg = state.config.zones.find(z => z.id === carrier.zone_id);
    const zoneIdx = Math.max(0, state.config.zones.findIndex(z => z.id === carrier.zone_id));
    const binding = getZoneBinding(carrier.zone_id, zoneIdx);

    if (carrier.state === 'LOCAL_BUFFER') {
        const siblings = state.carriers.filter(c => c.zone_id === carrier.zone_id && c.state === 'LOCAL_BUFFER');
        const idx = Math.max(0, siblings.findIndex(c => c.id === carrier.id));
        const sign = binding.side === 'west' ? 1 : -1;
        return {
            position: [binding.inductionPoint[0] + sign * (0.4 + idx * 1.15), 1.05, binding.inductionPoint[1]],
            yaw: 0,
        };
    }

    if (carrier.state === 'ON_BELT') {
        const entryM = zoneCfg?.entry_m ?? 0;
        const span = Math.max(1, state.config.belt_length_m - entryM);
        const u = Math.max(0, Math.min(1, (carrier.position_m - entryM) / span));
        const sample = samplePolyline(binding.beltPolyline, u);
        return { position: [sample.x, 1.18, sample.z], yaw: sample.yaw };
    }

    if (carrier.state === 'PACKING') {
        const stIdx = Math.max(0, state.packing.findIndex(p => p.order_id === carrier.order_id));
        const [px, , pz] = largePackingPosition(stIdx);
        const siblings = state.carriers.filter(c => c.order_id === carrier.order_id && c.state === 'PACKING');
        const idx = Math.max(0, siblings.findIndex(c => c.id === carrier.id));
        return { position: [px - 1.2 + (idx % 3) * 1.2, 1.32, pz], yaw: 0 };
    }

    if (carrier.state === 'CONSUMED') {
        const pkgIdx = Math.max(0, state.packages.slice(-24).findIndex(p => p.order_id === carrier.order_id));
        return { position: largeDispatchSlot(pkgIdx), yaw: 0 };
    }

    // CONSOLIDATION -> mapped onto real SORT-01..SORT-05 benches
    const ordered = Object.keys(state.consolidation.orders).flatMap(
        id => state.orders.find(o => o.id === id)?.item_ids ?? [],
    );
    const slotIdx = Math.max(0, ordered.indexOf(carrier.item_id));
    return { position: largeConsolidationSlot(slotIdx), yaw: 0 };
}

/** Resolve focus point in real 180x120m coordinates for any selectable research entity. */
export function largeFocusPoint(selection: Selection | null, state: ResearchSnapshot): Point3 {
    const center: Point3 = [LARGE_WIDTH / 2, 0, LARGE_DEPTH / 2];
    if (!selection) return center;
    const { kind, id } = selection;
    if (kind === 'zone') {
        const b = getZoneBinding(id);
        return [b.bounds.cx, 0, b.bounds.cz];
    }
    if (kind === 'robot') {
        const r = state.robots.find(x => x.id === id);
        return r ? mapRobotToLargeWarehouse(r, state).position : center;
    }
    if (kind === 'carrier') {
        const c = state.carriers.find(x => x.id === id);
        return c ? mapCarrierToLargeWarehouse(c, state).position : center;
    }
    if (kind === 'belt') return [LARGE_WIDTH / 2, 0, LARGE_DEPTH + 4];
    if (kind === 'consolidation') return [44, 0, 104];
    if (kind === 'packing') {
        const idx = Math.max(0, state.packing.findIndex(p => p.id === id));
        return largePackingPosition(idx);
    }
    if (kind === 'dispatch') return [136, 0, 8];
    // Order focus: centroid of active items/robots/carriers belonging to that order
    const ord = state.orders.find(o => o.id === id);
    if (ord?.status === 'COMPLETED') {
        return largeDispatchSlot(Math.max(0, state.packages.slice(-24).findIndex(p => p.order_id === id)));
    }
    const stIdx = state.packing.findIndex(p => p.order_id === id);
    if (stIdx >= 0) return largePackingPosition(stIdx);
    const pts: Point3[] = [];
    for (const item of state.items) {
        if (item.order_id !== id) continue;
        const r = state.robots.find(x => x.id === item.location);
        if (r) {
            pts.push(mapRobotToLargeWarehouse(r, state).position);
            continue;
        }
        const car = state.carriers.find(c => c.item_id === item.id);
        if (car) {
            pts.push(mapCarrierToLargeWarehouse(car, state).position);
            continue;
        }
        const b = getZoneBinding(item.zone_id);
        pts.push([b.bounds.cx, 0, b.bounds.cz]);
    }
    if (!pts.length) return center;
    return [
        pts.reduce((s, p) => s + p[0], 0) / pts.length,
        0,
        pts.reduce((s, p) => s + p[2], 0) / pts.length,
    ];
}

/** Authoritative utilization heatmap mapped across the full 180x120m warehouse regions. */
export function buildLargeResearchHeatmap(state: ResearchSnapshot): ResearchHeatmapCell[] {
    const cells: ResearchHeatmapCell[] = [];
    const zoneObs = new Map(state.zones.map(z => [z.id, z]));

    state.config.zones.forEach((z, idx) => {
        const binding = getZoneBinding(z.id, idx);
        const obs = zoneObs.get(z.id);
        const robots = state.robots.filter(r => r.zone_id === z.id);
        const activeR = robots.filter(r => !['IDLE', 'FAILED', 'CHARGING'].includes(r.state)).length;
        const failedR = robots.filter(r => r.state === 'FAILED').length;
        const bufRatio = z.buffer_slots > 0 ? (obs?.local_claims ?? 0) / z.buffer_slots : 0;
        const robRatio = robots.length > 0 ? activeR / robots.length : 0;
        const intensity = Math.min(1, Math.max(bufRatio, robRatio, failedR > 0 ? 0.95 : 0));
        cells.push({
            id: `heat-${z.id}`,
            label: `${binding.displayName} (${z.id})`,
            x: binding.bounds.cx,
            z: binding.bounds.cz,
            width: binding.bounds.width - 2,
            depth: binding.bounds.depth - 2,
            intensity,
            metricText: `Robot ${activeR}/${robots.length} · Tampon ${obs?.local_claims ?? 0}/${z.buffer_slots}${failedR ? ` · ${failedR} arıza` : ''}`,
        });
    });

    const consRatio = state.consolidation.capacity_slots > 0
        ? state.consolidation.reserved_slots / state.consolidation.capacity_slots
        : 0;
    cells.push({
        id: 'heat-consolidation',
        label: 'Ayrıştırma & Birleştirme',
        x: 44.5,
        z: 104.5,
        width: 82,
        depth: 7,
        intensity: Math.min(1, consRatio),
        metricText: `${state.consolidation.reserved_slots}/${state.consolidation.capacity_slots} yuva`,
    });

    const busyPack = state.packing.filter(p => p.order_id != null).length;
    const failPack = state.packing.filter(p => p.failed_until_s != null).length;
    cells.push({
        id: 'heat-packing',
        label: 'Paketleme İstasyonları',
        x: 135.5,
        z: 104.5,
        width: 82,
        depth: 7,
        intensity: state.packing.length > 0 ? Math.min(1, (busyPack + failPack) / state.packing.length) : 0,
        metricText: `${busyPack}/${state.packing.length} dolu${failPack ? ` · ${failPack} arızalı` : ''}`,
    });

    return cells;
}

/** Exposes exact rendered backend identities & large-warehouse coordinates for E2E parity verification. */
export function buildSceneParitySnapshot(state: ResearchSnapshot): SceneParitySnapshot {
    const latestDec = state.decisions[state.decisions.length - 1];
    const robot_positions: Record<string, [number, number, number]> = {};
    const robot_world_positions: Record<string, [number, number, number]> = {};
    const robot_states: Record<string, string> = {};
    for (const r of state.robots) {
        robot_positions[r.id] = r.position;
        robot_world_positions[r.id] = mapRobotToLargeWarehouse(r, state).position;
        robot_states[r.id] = r.state;
    }
    const packing_orders: Record<string, string | null> = {};
    for (const p of state.packing) {
        packing_orders[p.id] = p.order_id;
    }
    const rawPlanVersion =
        (state.schedule as { plan_version?: number } | null | undefined)?.plan_version ??
        latestDec?.plan_version ??
        null;
    const plan_version = typeof rawPlanVersion === 'number' ? rawPlanVersion : null;

    return {
        scene_kind: 'large_warehouse_unified',
        mini_scene_removed: true,
        layout_id: layout.id,
        layout_dimensions_m: [LARGE_WIDTH, LARGE_DEPTH, LARGE_HEIGHT],
        rack_count: layout.racks.length,
        zone_labels: state.config.zones.map((z, i) => `${getZoneBinding(z.id, i).displayName} (${z.id})`),
        time_s: state.time_s,
        tick: state.tick,
        policy: state.policy,
        policy_code: state.policy_code,
        plan_version,
        belt_stopped: state.belt.stopped,
        robot_ids: state.robots.map(r => r.id),
        robot_positions,
        robot_world_positions,
        robot_states,
        active_carrier_ids: state.carriers.filter(c => c.state !== 'CONSUMED').map(c => c.id),
        consolidation_reserved: state.consolidation.reserved_slots,
        consolidation_capacity: state.consolidation.capacity_slots,
        packing_orders,
        completed_orders: state.metrics.completed_orders,
        open_orders: state.metrics.open_orders,
    };
}
