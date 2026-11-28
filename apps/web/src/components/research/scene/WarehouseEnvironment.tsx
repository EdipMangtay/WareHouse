import { memo, useMemo } from 'react';
import type { ResearchSnapshot } from '../../../../../../packages/contracts/research';
import type { SceneLayers, Selection } from '../presentation';
import { ResearchRack } from '../../../assets/models/ResearchRack';
import { palette, zoneColor } from './theme';
import { Block, FloorArrow, FloorText, InstancedBlocks, SceneLabel, Selectable } from './primitives';
import type { Point } from './layout';

export const WarehouseEnvironment = memo(function WarehouseEnvironment({
    state,
    layers,
    selection,
    orderId,
}: {
    state: ResearchSnapshot;
    layers: SceneLayers;
    selection: Selection | null;
    orderId: string | null;
}) {
    const c = state.config;
    const depth = useMemo(
        () => Math.max(20, ...c.zones.map(z => z.pick_distance_m + 12)),
        [c.zones],
    );
    const seams = useMemo(
        () => Array.from({ length: Math.ceil((c.belt_length_m + 28) / 4) }, (_, i) => [-6 + i * 4, 0.005, -3] as Point),
        [c.belt_length_m],
    );
    const seamSize = useMemo<Point>(() => [0.018, 0.006, depth + 13], [depth]);

    const { obsById, orderZoneIds } = useMemo(() => {
        const obsMap = new Map<string, ResearchSnapshot['zones'][number]>();
        for (const z of state.zones) obsMap.set(z.id, z);
        const zoneSet = new Set<string>();
        if (orderId) {
            for (const item of state.items) {
                if (item.order_id === orderId) zoneSet.add(item.zone_id);
            }
        }
        return { obsById: obsMap, orderZoneIds: zoneSet };
    }, [state.zones, state.items, orderId]);

    return <>
        <color attach="background" args={[palette.background]}/>
        <fog attach="fog" args={[palette.background, 95, 240]}/>
        <ambientLight intensity={1.15}/>
        <hemisphereLight args={['#ffffff', '#94a3b8', 1.65]}/>
        <directionalLight
            position={[18, 48, 22]}
            intensity={2.6}
            castShadow
            shadow-mapSize={[2048, 2048]}
            shadow-camera-left={-75}
            shadow-camera-right={75}
            shadow-camera-top={50}
            shadow-camera-bottom={-50}
            shadow-normalBias={0.04}
        />
        <directionalLight position={[-25, 22, -18]} intensity={0.65} color="#dbeafe"/>
        <Block at={[(c.belt_length_m + 14) / 2, -0.23, -3]} size={[c.belt_length_m + 30, 0.4, depth + 14]} color={palette.floor} shadow={false}/>
        <InstancedBlocks positions={seams} size={seamSize} color={palette.grid}/>
        <Block at={[(c.belt_length_m + 14) / 2, 0.007, 6]} size={[c.belt_length_m + 29, 0.01, 2.7]} color={palette.apron} shadow={false}/>
        <FloorText text="ORTAK MALZEME AKIŞI" at={[c.belt_length_m / 2, 0.026, 6]} width={13}/>
        {c.zones.map((z, i) => {
            const center = z.entry_m + (z.robots - 1) * 0.75;
            const width = Math.max(8, z.robots * 1.5 + 3);
            const selected = (selection?.kind === 'zone' && selection.id === z.id) || orderZoneIds.has(z.id);
            const obs = obsById.get(z.id);
            return <group key={z.id}>
                <group position={[center, 0, -4 - z.pick_distance_m / 2]}>
                    <Selectable target={{ kind: 'zone', id: z.id }}>
                        <mesh rotation-x={-Math.PI / 2} position={[0, 0.018, 0]}>
                            <planeGeometry args={[width, z.pick_distance_m + 5.6]}/>
                            <meshStandardMaterial color={zoneColor(i)} transparent opacity={selected ? 0.32 : 0.13} depthWrite={false}/>
                        </mesh>
                    </Selectable>
                </group>
                <Block at={[center - width / 2, 0.027, -4 - z.pick_distance_m / 2]} size={[0.07, 0.012, z.pick_distance_m + 5.6]} color={selected ? palette.selection : zoneColor(i)} shadow={false}/>
                <Block at={[center + width / 2, 0.027, -4 - z.pick_distance_m / 2]} size={[0.07, 0.012, z.pick_distance_m + 5.6]} color={selected ? palette.selection : zoneColor(i)} shadow={false}/>
                {layers.racks && <ResearchRack x={center} z={-4.6 - z.pick_distance_m} width={Math.max(5, z.robots * 1.5 + 1)}/>}
                {Array.from({ length: z.robots }, (_, lane) => (
                    <group key={lane}>
                        <Block at={[z.entry_m + lane * 1.5, 0.03, -3 - z.pick_distance_m / 2]} size={[0.035, 0.01, z.pick_distance_m]} color={palette.line} shadow={false}/>
                        <FloorArrow at={[z.entry_m + lane * 1.5, 0.04, -4.5]} rotation={Math.PI / 2}/>
                    </group>
                ))}
                <FloorText text={`${z.id} / HAZIRLAMA`} at={[center, 0.036, -7.7 - z.pick_distance_m]} color={zoneColor(i)} width={7}/>
                {layers.labels && <SceneLabel at={[center, 5.7, -4.6 - z.pick_distance_m]} target={{ kind: 'zone', id: z.id }} active={selected}><i style={{ background: zoneColor(i) }}/><b>{z.id}</b><span>{obs?.queued ?? 0} görev sırada</span></SceneLabel>}
                {Array.from({ length: z.buffer_slots }, (_, slot) => (
                    <Block key={slot} at={[z.entry_m + (slot % 4) * 1.15, 0.76, -1.75 - Math.floor(slot / 4) * 1.1]} size={[1.05, 0.14, 0.95]} color={slot < (obs?.local_claims ?? 0) ? zoneColor(i) : palette.rail}/>
                ))}
                <FloorText text={`TAMPON ${obs?.buffer_occupancy ?? 0}/${z.buffer_slots}`} at={[center + 1, 0.03, -2.8]} width={4}/>
            </group>;
        })}
    </>;
});
