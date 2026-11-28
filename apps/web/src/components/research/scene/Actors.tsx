import { memo, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Carrier, ResearchSnapshot, Robot, ZoneConfig } from '../../../../../../packages/contracts/research';
import type { RobotState } from '../../../schema/twin_state';
import { HumanoidRobot, type HumanoidMotion } from '../../../assets/models/HumanoidRobot';
import type { Selection } from '../presentation';
import { ROBOT_NAMES } from '../presentation';
import { carrierPosition } from './layout';
import {
    basicMaterial,
    Block,
    robotRingNormal,
    robotRingSelected,
    SceneLabel,
    Selectable,
    shelfRing,
} from './primitives';
import { palette, zoneColor } from './theme';

export const RobotView = memo(function RobotView({
    robot,
    hasPayload,
    lite,
    timeS,
    paused,
    selected,
    labels,
    reduced,
}: {
    robot: Robot;
    hasPayload: boolean;
    lite: boolean;
    timeS: number;
    paused: boolean;
    selected: boolean;
    labels: boolean;
    reduced: boolean;
}) {
    const group = useRef<THREE.Group>(null!);
    const initial = useRef(robot.position);
    const motion = useRef<HumanoidMotion>({ distance: 0, moving: false, paused });

    useFrame((_, dt) => {
        const g = group.current;
        if (!g) return;
        const before = g.position.z;
        const k = paused || reduced ? 1 : 1 - Math.exp(-Math.min(dt, 0.1) * 18);
        g.position.x += (robot.position[0] - g.position.x) * k;
        g.position.z += (robot.position[2] - g.position.z) * k;
        const distance = Math.abs(g.position.z - before);
        motion.current.paused = paused;
        motion.current.moving = !paused && distance > 0.0001 && (robot.state === 'MOVING_TO_PICK' || robot.state === 'CARRYING');
        if (motion.current.moving) motion.current.distance += distance;
    });

    const visual = useMemo<Pick<RobotState, 'status' | 'fsm' | 'load' | 'payload_package_id'>>(
        () => ({
            status: robot.state === 'FAILED' ? 'ERROR' : robot.state === 'CHARGING' ? 'CHARGING' : robot.state === 'IDLE' ? 'IDLE' : 'ACTIVE',
            fsm: robot.state === 'PICKING' ? 'PICKING' : robot.state === 'DROPPING' ? 'DELIVERING' : robot.state === 'IDLE' ? 'IDLE' : 'NAVIGATING',
            load: { current: hasPayload ? 1 : 0, capacity: 1 },
            payload_package_id: null,
        }),
        [robot.state, hasPayload],
    );

    const ringColor = robot.state === 'FAILED' ? palette.error : selected ? palette.selection : palette.rail;

    return (
        <group ref={group} position={initial.current}>
            <Selectable target={{ kind: 'robot', id: robot.id }}>
                <group rotation-y={robot.state === 'MOVING_TO_PICK' || robot.state === 'PICKING' ? Math.PI / 2 : -Math.PI / 2}>
                    <HumanoidRobot r={visual} motion={motion} lite={lite} simulationTimeS={timeS} phaseStartedS={robot.phase_started_s}/>
                </group>
                <mesh
                    geometry={selected ? robotRingSelected : robotRingNormal}
                    material={basicMaterial(ringColor)}
                    dispose={null}
                    rotation-x={-Math.PI / 2}
                    position={[0, 0.065, 0]}
                />
                {labels && (selected || robot.state === 'FAILED') && (
                    <SceneLabel at={[0, 2.9, 0]} target={{ kind: 'robot', id: robot.id }} active={selected}>
                        <b>{robot.id}</b><span>{ROBOT_NAMES[robot.state]}</span>
                    </SceneLabel>
                )}
            </Selectable>
        </group>
    );
});

export const CarrierView = memo(function CarrierView({
    carrier,
    state,
    zoneIndex,
    selected,
    labels,
    gaps,
    paused,
    reduced,
}: {
    carrier: Carrier;
    state: ResearchSnapshot;
    zoneIndex: number;
    selected: boolean;
    labels: boolean;
    gaps: boolean;
    paused: boolean;
    reduced: boolean;
}) {
    const group = useRef<THREE.Group>(null!);
    const previous = useRef(carrier.state);
    const target = carrierPosition(carrier, state);
    const initial = useRef(target);

    useFrame((_, dt) => {
        const g = group.current;
        if (!g) return;
        // Only smooth observed belt movement. Resource transitions have no invented travel path.
        const k = paused || reduced || previous.current !== carrier.state || carrier.state !== 'ON_BELT'
            ? 1
            : 1 - Math.exp(-Math.min(dt, 0.1) * 20);
        g.position.x += (target[0] - g.position.x) * k;
        g.position.y += (target[1] - g.position.y) * k;
        g.position.z += (target[2] - g.position.z) * k;
        previous.current = carrier.state;
    });

    const color = zoneColor(zoneIndex);
    const len = state.config.carrier_length_m;

    return (
        <group ref={group} position={initial.current}>
            <Selectable target={{ kind: 'carrier', id: carrier.id }}>
                <Block at={[0, 0, 0]} size={[len, 0.43, 0.65]} color={selected ? palette.selection : color}/>
                <Block at={[0, 0.23, 0]} size={[len * 0.76, 0.035, 0.45]} color={palette.dark} shadow={false}/>
                <Block at={[0, 0.27, 0]} size={[len * 0.55, 0.16, 0.33]} color={palette.carton}/>
                <Block at={[0, 0.03, 0.33]} size={[0.26, 0.14, 0.018]} color={palette.label} shadow={false}/>
                {selected && <mesh><boxGeometry args={[len + 0.16, 0.65, 0.8]}/><meshBasicMaterial color={palette.selection} wireframe/></mesh>}
                {gaps && carrier.state === 'ON_BELT' && <mesh position={[0, -0.32, 0]}><boxGeometry args={[len + state.config.safe_gap_m, 0.025, 1.45]}/><meshBasicMaterial color={palette.good} wireframe/></mesh>}
                {labels && selected && (
                    <SceneLabel at={[0, 1.2, 0]} target={{ kind: 'carrier', id: carrier.id }} active>
                        <b>{carrier.order_id}</b><span>{carrier.zone_id} · taşıyıcı</span>
                    </SceneLabel>
                )}
            </Selectable>
        </group>
    );
});

export const Actors = memo(function Actors({
    state,
    selection,
    orderId,
    paused,
    labels,
    gaps,
    reduced,
}: {
    state: ResearchSnapshot;
    selection: Selection | null;
    orderId: string | null;
    paused: boolean;
    labels: boolean;
    gaps: boolean;
    reduced: boolean;
}) {
    const indexed = useMemo(() => {
        const carryingRobots = new Set<string>();
        for (const item of state.items) {
            if (item.location !== 'SHELF' && item.location !== 'CONSOLIDATION' && item.location !== 'PACKAGE' && !item.location.startsWith('PACKING:')) {
                carryingRobots.add(item.location);
            }
        }
        const selectedOrderTaskIds = new Set<string>();
        if (orderId) {
            for (const t of state.tasks) {
                if (t.order_id === orderId) selectedOrderTaskIds.add(t.id);
            }
        }
        const zoneIndexById = new Map<string, number>();
        const zoneById = new Map<string, ZoneConfig>();
        state.config.zones.forEach((z, idx) => {
            zoneIndexById.set(z.id, idx);
            zoneById.set(z.id, z);
        });
        const activeCarriers = state.carriers.filter(c => c.state !== 'CONSUMED');
        const shelfItems = orderId
            ? state.items.filter(i => i.order_id === orderId && i.location === 'SHELF')
            : [];
        return { carryingRobots, selectedOrderTaskIds, zoneIndexById, zoneById, activeCarriers, shelfItems };
    }, [state.items, state.tasks, state.carriers, state.config.zones, orderId]);

    const lite = state.robots.length > 24;

    return <>
        {state.robots.map(r => (
            <RobotView
                key={r.id}
                robot={r}
                hasPayload={indexed.carryingRobots.has(r.id)}
                lite={lite}
                timeS={state.time_s}
                paused={paused}
                selected={(selection?.kind === 'robot' && selection.id === r.id) || (!!r.task_id && indexed.selectedOrderTaskIds.has(r.task_id))}
                labels={labels}
                reduced={reduced}
            />
        ))}
        {indexed.activeCarriers.map(c => (
            <CarrierView
                key={c.id}
                carrier={c}
                state={state}
                zoneIndex={indexed.zoneIndexById.get(c.zone_id) ?? 0}
                selected={(selection?.kind === 'carrier' && selection.id === c.id) || c.order_id === orderId}
                labels={labels}
                gaps={gaps}
                paused={paused}
                reduced={reduced}
            />
        ))}
        {indexed.shelfItems.map((item, i) => {
            const z = indexed.zoneById.get(item.zone_id);
            if (!z) return null;
            return (
                <group key={item.id} position={[z.entry_m + (i % Math.max(1, z.robots)) * 1.5, 0, -3 - z.pick_distance_m]}>
                    <mesh geometry={shelfRing} material={basicMaterial(palette.selection)} dispose={null} position={[0, 0.05, 0]} rotation-x={-Math.PI / 2}/>
                    {labels && (
                        <SceneLabel at={[0, 1, 0]} target={{ kind: 'zone', id: z.id }} active>
                            <b>{item.id}</b><span>Rafta · bekliyor</span>
                        </SceneLabel>
                    )}
                </group>
            );
        })}
    </>;
});
