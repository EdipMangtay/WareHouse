/**
 * Authoritative Rendering-State Adapter: ResearchSnapshot -> Advanced 3D Industrial Warehouse.
 *
 * Maps the validated Python multi-zone research state 1-to-1 onto industrial 3D
 * warehouse geometry (reusing RackInstances, HumanoidRobot, and cameraCollision
 * without ever consuming legacy operational simulation state).
 *
 * Physical coordinates remain strictly faithful to ResearchSnapshot.config:
 * - Conveyor runs along X in [0, belt_length_m] at Z = 0
 * - Zones Z1..Zk extend along -Z from -3 m to -(3 + pick_distance_m)
 * - Consolidation sits at X = belt_length_m + 4.2, Packing at +11, Dispatch at +18.3
 */
import type { ResearchSnapshot } from '../../../../../../packages/contracts/research';
import type { LayoutRack } from '../../../layout/types';
import type { CameraBox } from '../../scene/cameraCollision';
import { consolidationSlot, packingPosition } from './layout';

export interface HallEnvelope {
    x0: number;
    x1: number;
    z0: number;
    z1: number;
    width: number;
    depth: number;
    height: number;
    cx: number;
    cz: number;
}

export interface ChargingBayVisual {
    id: string;
    zoneId: string;
    position: [number, number, number];
    occupied: boolean;
    chargingRobotId: string | null;
}

export interface ResearchColumn {
    x: number;
    z: number;
    w: number;
    d: number;
}

export interface ResearchHeatmapCell {
    id: string;
    label: string;
    x: number;
    z: number;
    width: number;
    depth: number;
    intensity: number; // 0..1 computed strictly from authoritative metrics
    metricText: string;
}

export interface AdaptedResearchWarehouse {
    hall: HallEnvelope;
    racks: LayoutRack[];
    columns: ResearchColumn[];
    chargers: ChargingBayVisual[];
    obstacles: CameraBox[];
    dockDoors: { id: string; label: string; x: number; z: number; yaw: number; kind: 'INBOUND' | 'OUTBOUND' }[];
    trussRowsZ: number[];
}

export function adaptResearchWarehouse(state: ResearchSnapshot): AdaptedResearchWarehouse {
    const c = state.config;
    const maxPick = Math.max(6, ...c.zones.map(z => z.pick_distance_m));
    const x0 = -10;
    const x1 = c.belt_length_m + 26;
    const z0 = -(maxPick + 14);
    const z1 = Math.max(14, state.packing.length * 3.8 + 8);
    const height = 10.2;

    const hall: HallEnvelope = {
        x0,
        x1,
        z0,
        z1,
        width: x1 - x0,
        depth: z1 - z0,
        height,
        cx: (x0 + x1) / 2,
        cz: (z0 + z1) / 2,
    };

    // Industrial multi-level pallet racks aligned with each real zone's pick line (strictly behind pick_distance_m)
    const racks: LayoutRack[] = [];
    const obstacles: CameraBox[] = [];
    const addBox = (bx0: number, by0: number, bz0: number, bx1: number, by1: number, bz1: number) => {
        obstacles.push({
            min: [bx0 - 0.15, by0 - 0.05, bz0 - 0.15],
            max: [bx1 + 0.15, by1 + 0.1, bz1 + 0.15],
        });
    };

    for (const z of c.zones) {
        const center = z.entry_m + (z.robots - 1) * 0.75;
        const rackW = Math.max(5.4, z.robots * 1.5 + 2.2);
        const rackD = 1.65;
        const rackH = 4.6;
        const rx = center - rackW / 2;
        const rz = -4.8 - z.pick_distance_m - rackD / 2;
        racks.push({
            id: `RACK-${z.id}-PRIMARY`,
            position: [rx, 0, rz],
            size: [rackW, rackH, rackD],
            rotation: 0,
            levels: 3,
            floor: 1,
            zone: z.id,
            model: 'RACK_INDUSTRIAL',
            blocks_grid: true,
        });
        addBox(rx, 0, rz, rx + rackW, rackH, rz + rackD);

        // Secondary rear bulk reserve rack behind the primary pick rack (inside hall envelope, outside robot lanes)
        const rearZ = rz - 3.6;
        if (rearZ > z0 + 1.5) {
            racks.push({
                id: `RACK-${z.id}-RESERVE`,
                position: [rx, 0, rearZ],
                size: [rackW, 5.2, 1.5],
                rotation: 0,
                levels: 3,
                floor: 1,
                zone: z.id,
                model: 'RACK_INDUSTRIAL',
                blocks_grid: true,
            });
            addBox(rx, 0, rearZ, rx + rackW, 5.2, rearZ + 1.5);
        }
    }

    // Charging bays mapped strictly to real robots in each zone
    const chargers: ChargingBayVisual[] = c.zones.map(z => {
        const chargingRobot = state.robots.find(r => r.zone_id === z.id && r.state === 'CHARGING') ?? null;
        const cx = z.entry_m - 1.35;
        const cz = -2.45;
        addBox(cx - 0.45, 0, cz - 0.35, cx + 0.45, 1.4, cz + 0.35);
        return {
            id: `CHG-${z.id}`,
            zoneId: z.id,
            position: [cx, 0, cz],
            occupied: chargingRobot != null,
            chargingRobotId: chargingRobot?.id ?? null,
        };
    });

    // Structural perimeter steel columns (strictly outside operational lanes)
    const columns: ResearchColumn[] = [];
    for (let x = x0 + 2; x <= x1 - 2; x += 14) {
        columns.push({ x, z: z0 + 0.55, w: 0.48, d: 0.48 });
        columns.push({ x, z: z1 - 0.55, w: 0.48, d: 0.48 });
        addBox(x - 0.3, 0, z0 + 0.25, x + 0.3, height, z0 + 0.85);
        addBox(x - 0.3, 0, z1 - 0.85, x + 0.3, height, z1 - 0.25);
    }

    // Conveyor, consolidation, packing station, and hall wall collision boxes
    addBox(-0.6, 0, -0.85, c.belt_length_m + 0.6, 1.4, 0.85);
    state.packing.forEach((_, idx) => {
        const [px, , pz] = packingPosition(state, idx);
        addBox(px - 1.6, 0, pz - 1.25, px + 1.6, 2.5, pz + 1.25);
    });
    const consLast = consolidationSlot(state, Math.max(0, c.consolidation_slots - 1));
    addBox(c.belt_length_m + 1.2, 0, -3.5, Math.max(c.belt_length_m + 7.2, consLast[0] + 1), 1.4, Math.max(3.5, consLast[2] + 1));

    // Hall perimeter walls as camera obstacles
    addBox(x0 - 0.5, 0, z0, x0 + 0.1, height, z1);
    addBox(x1 - 0.1, 0, z0, x1 + 0.5, height, z1);
    addBox(x0, 0, z0 - 0.5, x1, height, z0 + 0.1);
    addBox(x0, 0, z1 - 0.1, x1, height, z1 + 0.5);

    // Outbound dispatch bay doors on the east wall & inbound replenishment dock on the west wall
    const dockDoors: AdaptedResearchWarehouse['dockDoors'] = [
        { id: 'DOCK-IN-01', label: 'TEDARİK KABUL', x: x0 + 0.25, z: -4, yaw: Math.PI / 2, kind: 'INBOUND' },
        { id: 'DOCK-OUT-01', label: 'SEVKİYAT KAPISI 1', x: x1 - 0.25, z: -2.2, yaw: -Math.PI / 2, kind: 'OUTBOUND' },
        { id: 'DOCK-OUT-02', label: 'SEVKİYAT KAPISI 2', x: x1 - 0.25, z: 4.2, yaw: -Math.PI / 2, kind: 'OUTBOUND' },
    ];

    // Roof steel trusses spaced cleanly across hall depth
    const trussRowsZ: number[] = [];
    for (let z = z0 + 5; z <= z1 - 4; z += 9.5) {
        trussRowsZ.push(z);
    }

    return { hall, racks, columns, chargers, obstacles, dockDoors, trussRowsZ };
}

/** Clamp first-person walking coordinates inside the research warehouse and outside solid obstacles. */
export function clampResearchWalkPoint(
    current: [number, number],
    delta: [number, number],
    adapted: AdaptedResearchWarehouse,
): [number, number] {
    const pad = 0.65;
    const { x0, x1, z0, z1 } = adapted.hall;
    const isBlocked = (x: number, z: number) => {
        if (x < x0 + pad || x > x1 - pad || z < z0 + pad || z > z1 - pad) return true;
        for (const box of adapted.obstacles) {
            // Only collide against ground-level obstacles (skip perimeter walls already checked above)
            if (box.min[1] > 1.8) continue;
            if (box.min[0] <= x0 + 0.15 || box.max[0] >= x1 - 0.15 || box.min[2] <= z0 + 0.15 || box.max[2] >= z1 - 0.15) continue;
            if (x >= box.min[0] - 0.35 && x <= box.max[0] + 0.35 && z >= box.min[2] - 0.35 && z <= box.max[2] + 0.35) {
                return true;
            }
        }
        return false;
    };
    const nx = current[0] + delta[0];
    const nz = current[1] + delta[1];
    if (!isBlocked(nx, nz)) return [nx, nz];
    if (!isBlocked(nx, current[1])) return [nx, current[1]];
    if (!isBlocked(current[0], nz)) return [current[0], nz];
    return current;
}

/** Authoritative utilization heatmap derived strictly from live ResearchSnapshot telemetry. */
export function buildResearchHeatmap(state: ResearchSnapshot): ResearchHeatmapCell[] {
    const cells: ResearchHeatmapCell[] = [];
    const zoneObs = new Map(state.zones.map(z => [z.id, z]));

    for (const z of state.config.zones) {
        const obs = zoneObs.get(z.id);
        const robots = state.robots.filter(r => r.zone_id === z.id);
        const activeR = robots.filter(r => !['IDLE', 'FAILED', 'CHARGING'].includes(r.state)).length;
        const failedR = robots.filter(r => r.state === 'FAILED').length;
        const bufRatio = z.buffer_slots > 0 ? (obs?.local_claims ?? 0) / z.buffer_slots : 0;
        const robRatio = robots.length > 0 ? activeR / robots.length : 0;
        const intensity = Math.min(1, Math.max(bufRatio, robRatio, failedR > 0 ? 0.95 : 0));
        const center = z.entry_m + (z.robots - 1) * 0.75;
        const width = Math.max(8, z.robots * 1.5 + 3);
        cells.push({
            id: `heat-${z.id}`,
            label: z.id,
            x: center,
            z: -4 - z.pick_distance_m / 2,
            width,
            depth: z.pick_distance_m + 5.2,
            intensity,
            metricText: `Robot ${activeR}/${robots.length} · Tampon ${obs?.local_claims ?? 0}/${z.buffer_slots}${failedR ? ` · ${failedR} arıza` : ''}`,
        });
    }

    const onBelt = state.carriers.filter(c => c.state === 'ON_BELT').length;
    const headway = state.config.carrier_length_m + state.config.safe_gap_m;
    const beltCap = Math.max(1, Math.floor(state.config.belt_length_m / Math.max(0.1, headway)));
    cells.push({
        id: 'heat-belt',
        label: 'Konveyör',
        x: state.config.belt_length_m / 2,
        z: 0,
        width: state.config.belt_length_m + 1,
        depth: 2.2,
        intensity: state.belt.stopped ? 1 : Math.min(1, onBelt / beltCap),
        metricText: state.belt.stopped ? 'KONVEYÖR DURDU' : `${onBelt}/${beltCap} taşıyıcı`,
    });

    const consRatio = state.consolidation.capacity_slots > 0
        ? state.consolidation.reserved_slots / state.consolidation.capacity_slots
        : 0;
    cells.push({
        id: 'heat-consolidation',
        label: 'Birleştirme',
        x: state.config.belt_length_m + 4.2,
        z: 0,
        width: 6.8,
        depth: Math.max(6.8, Math.ceil(state.config.consolidation_slots / 4) * 1.25 + 1),
        intensity: Math.min(1, consRatio),
        metricText: `${state.consolidation.reserved_slots}/${state.consolidation.capacity_slots} yuva`,
    });

    const busyPack = state.packing.filter(p => p.order_id != null).length;
    const failPack = state.packing.filter(p => p.failed_until_s != null).length;
    const packIntensity = state.packing.length > 0 ? Math.min(1, (busyPack + failPack) / state.packing.length) : 0;
    cells.push({
        id: 'heat-packing',
        label: 'Paketleme',
        x: state.config.belt_length_m + 11,
        z: Math.max(0, (state.packing.length - 1) * 2 - 2),
        width: 5.5,
        depth: Math.max(5.5, state.packing.length * 4),
        intensity: packIntensity,
        metricText: `${busyPack}/${state.packing.length} dolu${failPack ? ` · ${failPack} arızalı` : ''}`,
    });

    return cells;
}

export interface SceneParitySnapshot {
    time_s: number;
    tick: number;
    policy: string;
    policy_code: string;
    plan_version: number | null;
    belt_stopped: boolean;
    robot_ids: string[];
    robot_positions: Record<string, [number, number, number]>;
    robot_states: Record<string, string>;
    active_carrier_ids: string[];
    consolidation_reserved: number;
    consolidation_capacity: number;
    packing_orders: Record<string, string | null>;
    completed_orders: number;
    open_orders: number;
}

/** Exposes exact rendered backend identities for E2E backend-to-3D parity verification. */
export function buildSceneParitySnapshot(state: ResearchSnapshot): SceneParitySnapshot {
    const latestDec = state.decisions[state.decisions.length - 1];
    const robot_positions: Record<string, [number, number, number]> = {};
    const robot_states: Record<string, string> = {};
    for (const r of state.robots) {
        robot_positions[r.id] = r.position;
        robot_states[r.id] = r.state;
    }
    const packing_orders: Record<string, string | null> = {};
    for (const p of state.packing) {
        packing_orders[p.id] = p.order_id;
    }
    const rawPlanVersion = (state.schedule as { plan_version?: number } | null | undefined)?.plan_version ?? latestDec?.plan_version ?? null;
    const plan_version = typeof rawPlanVersion === 'number' ? rawPlanVersion : null;
    return {
        time_s: state.time_s,
        tick: state.tick,
        policy: state.policy,
        policy_code: state.policy_code,
        plan_version,
        belt_stopped: state.belt.stopped,
        robot_ids: state.robots.map(r => r.id),
        robot_positions,
        robot_states,
        active_carrier_ids: state.carriers.filter(c => c.state !== 'CONSUMED').map(c => c.id),
        consolidation_reserved: state.consolidation.reserved_slots,
        consolidation_capacity: state.consolidation.capacity_slots,
        packing_orders,
        completed_orders: state.metrics.completed_orders,
        open_orders: state.metrics.open_orders,
    };
}
