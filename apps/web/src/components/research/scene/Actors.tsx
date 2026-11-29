import { memo, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Carrier, ResearchSnapshot, Robot } from '../../../../../../packages/contracts/research';
import type { RobotState } from '../../../schema/twin_state';
import { HumanoidRobot, type HumanoidMotion } from '../../../assets/models/HumanoidRobot';
import type { Selection } from '../presentation';
import { ROBOT_NAMES } from '../presentation';
import {
    getZoneBinding,
    mapCarrierToLargeWarehouse,
    mapRobotToLargeWarehouse,
} from './researchWarehouseAdapter';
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
    state,
    hasPayload,
    lite,
    timeS,
    paused,
    selected,
    labels,
    reduced,
}: {
    robot: Robot;
    state: ResearchSnapshot;
    hasPayload: boolean;
    lite: boolean;
    timeS: number;
    paused: boolean;
    selected: boolean;
    labels: boolean;
    reduced: boolean;
}) {
    const group = useRef<THREE.Group>(null!);
    const body = useRef<THREE.Group>(null!);
    const pose = mapRobotToLargeWarehouse(robot, state);
    const initial = useRef(pose.position);
    const headingRef = useRef(-pose.heading);
    const motion = useRef<HumanoidMotion>({ distance: 0, moving: false, paused });

    useFrame((_, dt) => {
        const g = group.current;
        if (!g) return;
        const bx = g.position.x;
        const bz = g.position.z;
        const k = paused || reduced ? 1 : 1 - Math.exp(-Math.min(dt, 0.1) * 14);
        g.position.x += (pose.position[0] - g.position.x) * k;
        g.position.z += (pose.position[2] - g.position.z) * k;

        const targetYaw = -pose.heading;
        const diff = Math.atan2(Math.sin(targetYaw - headingRef.current), Math.cos(targetYaw - headingRef.current));
        headingRef.current += diff * k;
        if (body.current) body.current.rotation.y = headingRef.current;

        const distance = Math.hypot(g.position.x - bx, g.position.z - bz);
        motion.current.paused = paused;
        motion.current.moving =
            !paused &&
            distance > 0.0005 &&
            (robot.state === 'MOVING_TO_PICK' || robot.state === 'CARRYING');
        if (motion.current.moving) motion.current.distance += distance;
    });

    const visual = useMemo<Pick<RobotState, 'status' | 'fsm' | 'load' | 'payload_package_id'>>(
        () => ({
            status:
                robot.state === 'FAILED'
                    ? 'ERROR'
                    : robot.state === 'CHARGING'
                        ? 'CHARGING'
                        : robot.state === 'IDLE'
                            ? 'IDLE'
                            : 'ACTIVE',
            fsm:
                robot.state === 'PICKING'
                    ? 'PICKING'
                    : robot.state === 'DROPPING'
                        ? 'DELIVERING'
                        : robot.state === 'IDLE'
                            ? 'IDLE'
                            : 'NAVIGATING',
            load: { current: hasPayload ? 1 : 0, capacity: 1 },
            payload_package_id: null,
        }),
        [robot.state, hasPayload],
    );

    const ringColor =
        robot.state === 'FAILED'
            ? palette.error
            : selected
                ? palette.selection
                : robot.state === 'CHARGING'
                    ? '#38bdf8'
                    : '#14b8a6';

    return (
        <group ref={group} position={initial.current}>
            <Selectable target={{ kind: 'robot', id: robot.id }}>
                <group ref={body} rotation-y={-pose.heading}>
                    <HumanoidRobot
                        r={visual}
                        motion={motion}
                        lite={lite}
                        simulationTimeS={timeS}
                        phaseStartedS={robot.phase_started_s}
                    />
                </group>
                {/* Ground status ring scaled for full-warehouse readability */}
                <mesh
                    geometry={selected ? robotRingSelected : robotRingNormal}
                    material={basicMaterial(ringColor)}
                    dispose={null}
                    rotation-x={-Math.PI / 2}
                    position={[0, 0.08, 0]}
                    scale={selected ? [1.75, 1.75, 1] : [1.45, 1.45, 1]}
                />
                {/* Overhead visibility beacon for failed or selected robot across 180x120m hall */}
                {(selected || robot.state === 'FAILED') && (
                    <mesh position={[0, 2.55, 0]}>
                        <sphereGeometry args={[0.28, 12, 12]} />
                        <meshBasicMaterial color={ringColor} />
                    </mesh>
                )}
                {labels && (selected || robot.state === 'FAILED') && (
                    <SceneLabel at={[0, 3.25, 0]} target={{ kind: 'robot', id: robot.id }} active={selected}>
                        <b>{robot.id}</b>
                        <span>{ROBOT_NAMES[robot.state]}</span>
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
    const pose = mapCarrierToLargeWarehouse(carrier, state);
    const initial = useRef(pose.position);

    useFrame((_, dt) => {
        const g = group.current;
        if (!g) return;
        // Only smooth observed belt motion; resource transitions remain exact.
        const k =
            paused || reduced || previous.current !== carrier.state || carrier.state !== 'ON_BELT'
                ? 1
                : 1 - Math.exp(-Math.min(dt, 0.1) * 18);
        g.position.x += (pose.position[0] - g.position.x) * k;
        g.position.y += (pose.position[1] - g.position.y) * k;
        g.position.z += (pose.position[2] - g.position.z) * k;
        g.rotation.y = pose.yaw;
        previous.current = carrier.state;
    });

    const color = zoneColor(zoneIndex);
    const len = Math.max(1.05, state.config.carrier_length_m * 1.15);

    return (
        <group ref={group} position={initial.current} rotation-y={pose.yaw}>
            <Selectable target={{ kind: 'carrier', id: carrier.id }}>
                <Block at={[0, 0, 0]} size={[len, 0.52, 0.85]} color={selected ? palette.selection : color} />
                <Block at={[0, 0.28, 0]} size={[len * 0.78, 0.04, 0.6]} color={palette.dark} shadow={false} />
                <Block at={[0, 0.36, 0]} size={[len * 0.58, 0.24, 0.48]} color={palette.carton} />
                <Block at={[0, 0.04, 0.43]} size={[0.32, 0.16, 0.02]} color={palette.label} shadow={false} />
                {selected && (
                    <mesh>
                        <boxGeometry args={[len + 0.25, 0.82, 1.05]} />
                        <meshBasicMaterial color={palette.selection} wireframe />
                    </mesh>
                )}
                {gaps && carrier.state === 'ON_BELT' && (
                    <mesh position={[0, -0.34, 0]}>
                        <boxGeometry args={[len + state.config.safe_gap_m, 0.03, 1.55]} />
                        <meshBasicMaterial color={palette.good} wireframe />
                    </mesh>
                )}
                {labels && selected && (
                    <SceneLabel at={[0, 1.45, 0]} target={{ kind: 'carrier', id: carrier.id }} active>
                        <b>{carrier.order_id}</b>
                        <span>{carrier.zone_id} · taşıyıcı</span>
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
            if (
                item.location !== 'SHELF' &&
                item.location !== 'CONSOLIDATION' &&
                item.location !== 'PACKAGE' &&
                !item.location.startsWith('PACKING:')
            ) {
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
        state.config.zones.forEach((z, idx) => {
            zoneIndexById.set(z.id, idx);
        });
        const activeCarriers = state.carriers.filter(c => c.state !== 'CONSUMED');
        const shelfItems = orderId
            ? state.items.filter(i => i.order_id === orderId && i.location === 'SHELF')
            : [];
        return { carryingRobots, selectedOrderTaskIds, zoneIndexById, activeCarriers, shelfItems };
    }, [state.items, state.tasks, state.carriers, state.config.zones, orderId]);

    const lite = state.robots.length > 24;

    return (
        <>
            {state.robots.map(r => (
                <RobotView
                    key={r.id}
                    robot={r}
                    state={state}
                    hasPayload={indexed.carryingRobots.has(r.id)}
                    lite={lite}
                    timeS={state.time_s}
                    paused={paused}
                    selected={
                        (selection?.kind === 'robot' && selection.id === r.id) ||
                        (!!r.task_id && indexed.selectedOrderTaskIds.has(r.task_id))
                    }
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
                const binding = getZoneBinding(item.zone_id, indexed.zoneIndexById.get(item.zone_id) ?? 0);
                const sx = item.shelf_position ? item.shelf_position[0] : binding.aislePickX;
                const sz = item.shelf_position ? item.shelf_position[1] : binding.openAislesZ[i % binding.openAislesZ.length];
                return (
                    <group key={item.id} position={[sx, 0, sz]}>
                        <mesh
                            geometry={shelfRing}
                            material={basicMaterial(palette.selection)}
                            dispose={null}
                            position={[0, 0.08, 0]}
                            rotation-x={-Math.PI / 2}
                            scale={[2.2, 2.2, 1]}
                        />
                        {labels && (
                            <SceneLabel at={[0, 2.2, 0]} target={{ kind: 'zone', id: item.zone_id }} active>
                                <b>{item.id}</b>
                                <span>{item.rack_id ? `${item.rack_id} · rafta` : `${binding.displayName} · rafta`}</span>
                            </SceneLabel>
                        )}
                    </group>
                );
            })}
        </>
    );
});
