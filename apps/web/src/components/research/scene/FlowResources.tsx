import { memo, useMemo } from 'react';
import { Line } from '@react-three/drei';
import type { Item, Order, ResearchSnapshot, Reservation } from '../../../../../../packages/contracts/research';
import type { SceneLayers, Selection } from '../presentation';
import { fmt } from '../presentation';
import {
    basicMaterial,
    Block,
    FloorArrow,
    FloorText,
    InstancedBlocks,
    mergeRing,
    SceneLabel,
    Selectable,
    slotRing,
} from './primitives';
import { consolidationSlot, dispatchSlot, packingPosition, type Point } from './layout';
import { palette, zoneColor } from './theme';

const ROLLER_SIZE: Point = [0.14, 0.06, 1.14];
const RES_BOX_POINTS: [number, number, number][] = [
    [-0.48, 0, -0.4],
    [0.48, 0, -0.4],
    [0.48, 0, 0.4],
    [-0.48, 0, 0.4],
    [-0.48, 0, -0.4],
];

export const FlowResources = memo(function FlowResources({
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
    const rollers = useMemo(
        () => Array.from({ length: Math.ceil(c.belt_length_m / 0.45) }, (_, i) => [i * 0.45, 1.005, 0] as Point),
        [c.belt_length_m],
    );
    const beltSupportIndices = useMemo(
        () => Array.from({ length: Math.floor(c.belt_length_m / 4) }, (_, i) => i),
        [c.belt_length_m],
    );

    const indexed = useMemo(() => {
        const ordersById = new Map<string, Order>();
        for (const o of state.orders) ordersById.set(o.id, o);

        const itemsById = new Map<string, Item>();
        for (const item of state.items) itemsById.set(item.id, item);

        const futureByZone = new Map<string, Reservation[]>();
        const totalResByZone = new Map<string, number>();
        for (const r of state.reservations) {
            if (r.entry_s >= state.time_s) {
                totalResByZone.set(r.zone_id, (totalResByZone.get(r.zone_id) ?? 0) + 1);
            }
            if (r.entry_s > state.time_s && (!orderId || r.order_id === orderId)) {
                let list = futureByZone.get(r.zone_id);
                if (!list) {
                    list = [];
                    futureByZone.set(r.zone_id, list);
                }
                if (list.length < 3) list.push(r);
            }
        }

        const waitingByZone = new Map<string, number>();
        let onBeltCount = 0;
        for (const p of state.carriers) {
            if (p.state === 'ON_BELT') onBeltCount++;
            else if (p.state === 'LOCAL_BUFFER') {
                waitingByZone.set(p.zone_id, (waitingByZone.get(p.zone_id) ?? 0) + 1);
            }
        }

        const slots: string[] = [];
        for (const id of Object.keys(state.consolidation.orders)) {
            const ord = ordersById.get(id);
            if (ord) slots.push(...ord.item_ids);
        }

        return { itemsById, futureByZone, totalResByZone, waitingByZone, onBeltCount, slots };
    }, [state.orders, state.items, state.reservations, state.carriers, state.consolidation.orders, state.time_s, orderId]);

    return <>
        <group position={[c.belt_length_m / 2, 0, 0]}>
            <Selectable target={{ kind: 'belt', id: 'BELT' }}>
                <Block at={[0, 0.79, 0]} size={[c.belt_length_m + 1, 0.36, 1.25]} color={state.belt.stopped ? palette.error : palette.belt}/>
                <Block at={[0, 0.97, -0.72]} size={[c.belt_length_m + 1, 0.12, 0.1]} color={palette.rail}/>
                <Block at={[0, 0.97, 0.72]} size={[c.belt_length_m + 1, 0.12, 0.1]} color={palette.rail}/>
            </Selectable>
        </group>
        <InstancedBlocks positions={rollers} size={ROLLER_SIZE} color={palette.rail}/>
        {beltSupportIndices.map(i => (
            <group key={i}>
                <Block at={[i * 4 + 1, 0.38, 0]} size={[0.15, 0.76, 1.1]} color={palette.steel}/>
                <FloorArrow at={[i * 4 + 2, 0.04, 2]} color={state.belt.stopped ? palette.error : palette.steel}/>
            </group>
        ))}
        {c.zones.map((z, i) => {
            const entries = indexed.futureByZone.get(z.id) ?? [];
            const totalZoneRes = indexed.totalResByZone.get(z.id) ?? 0;
            const waiting = indexed.waitingByZone.get(z.id) ?? 0;
            const ringColor = state.belt.stopped ? palette.error : totalZoneRes > 0 ? palette.ghost : zoneColor(i);
            return <group key={z.id}>
                <Block at={[z.entry_m, 0.82, -0.9]} size={[1, 0.25, 0.9]} color={zoneColor(i)}/>
                <Block at={[z.entry_m - 0.7, 1.15, -1]} size={[0.1, 2.3, 0.1]} color={palette.steel}/>
                <Block at={[z.entry_m - 0.7, 2.35, -1]} size={[0.2, 0.22, 0.2]} color={state.belt.stopped ? palette.error : totalZoneRes > 0 ? palette.ghost : palette.good}/>
                <mesh geometry={mergeRing} material={basicMaterial(ringColor)} dispose={null} position={[z.entry_m, 1.03, 0]} rotation-x={-Math.PI / 2}/>
                <FloorText text={`${z.id} BİRLEŞME →`} at={[z.entry_m + 1.5, 0.04, 3.2]} width={4}/>
                {layers.labels && state.belt.stopped && waiting > 0 && <SceneLabel at={[z.entry_m + 1.5, 2.5, -1.7]} target={{ kind: 'zone', id: z.id }}><b>DURDU</b><span>{waiting} taşıyıcı bekliyor</span></SceneLabel>}
                {layers.labels && !state.belt.stopped && totalZoneRes > 0 && <SceneLabel at={[z.entry_m, 2.1, 1.65]} target={{ kind: 'belt', id: 'BELT' }}><b>{z.id} MERGE</b><span>{totalZoneRes} rezervasyon</span></SceneLabel>}
                {layers.reservations && entries.map((r, index) => <group key={r.task_id} position={[z.entry_m, 2.5 + index * 0.9, 0]}>
                    <Line points={RES_BOX_POINTS} dashed dashSize={0.16} gapSize={0.1} color={palette.ghost} lineWidth={1.7}/>
                    <SceneLabel at={[1.7, 0.15, 0]} target={{ kind: 'order', id: r.order_id }}><b>{r.committed ? 'BAĞLI' : 'PLAN'} · {fmt(r.entry_s)} s</b><span>{r.order_id}</span></SceneLabel>
                </group>)}
            </group>;
        })}
        {layers.labels && <SceneLabel at={[c.belt_length_m / 2, 0.2, 4.6]} target={{ kind: 'belt', id: 'BELT' }} active={selection?.kind === 'belt'}><b>ORTAK KONVEYÖR</b><span>{state.belt.stopped ? 'DURDU' : `${c.belt_speed_mps} m/s`} · {indexed.onBeltCount} taşıyıcı</span></SceneLabel>}
        <group position={[c.belt_length_m + 4.2, 0, 0]}><Selectable target={{ kind: 'consolidation', id: 'CONSOLIDATION' }}><Block at={[0, 0.02, 0]} size={[6.8, 0.04, Math.max(6.8, Math.ceil(c.consolidation_slots / 4) * 1.25 + 1)]} color={palette.apron}/></Selectable></group>
        {Array.from({ length: c.consolidation_slots }, (_, i) => {
            const p = consolidationSlot(state, i);
            const slotItemId = indexed.slots[i];
            const item = slotItemId ? indexed.itemsById.get(slotItemId) : undefined;
            const loc = item?.location ?? '';
            return <group key={i}>
                <Block at={[p[0], 0.65, p[2]]} size={[1.14, 0.16, 1.13]} color={item?.order_id === orderId ? palette.selection : slotItemId ? palette.rail : palette.floor}/>
                {slotItemId && loc !== 'CONSOLIDATION' && loc !== 'PACKAGE' && !loc.startsWith('PACKING:') && (
                    <mesh geometry={slotRing} material={basicMaterial(palette.ghost)} dispose={null} position={[p[0], 0.76, p[2]]} rotation-x={-Math.PI / 2}/>
                )}
            </group>;
        })}
        {layers.labels && <SceneLabel at={[c.belt_length_m + 4.2, 3.8, -3.7]} target={{ kind: 'consolidation', id: 'CONSOLIDATION' }} active={selection?.kind === 'consolidation'}><b>BİRLEŞTİRME</b><span>{state.consolidation.reserved_slots}/{c.consolidation_slots} yuva ayrıldı</span></SceneLabel>}
        <FloorText text="01 / BİRLEŞTİRME" at={[c.belt_length_m + 4.2, 0.05, 4.5]} width={6}/>
        {state.packing.map((p, i) => <group key={p.id} position={packingPosition(state, i)}><Selectable target={{ kind: 'packing', id: p.id }}>
            <Block at={[0, 0.8, 0]} size={[3.1, 0.24, 2.4]} color={p.order_id === orderId || selection?.id === p.id ? palette.selection : palette.steel}/>
            <Block at={[-1.3, 0.4, 0]} size={[0.13, 0.8, 2]} color={palette.rail}/>
            <Block at={[1.3, 0.4, 0]} size={[0.13, 0.8, 2]} color={palette.rail}/>
            <Block at={[0, 1.8, -1]} size={[3.1, 2.3, 0.18]} color={palette.rail}/>
            <Block at={[0, 2, -0.86]} size={[1.6, 0.7, 0.07]} color={p.failed_until_s != null ? palette.error : p.order_id ? palette.good : palette.dark}/>
            <Block at={[1.2, 2.1, -0.7]} size={[0.16, 0.25, 0.16]} color={p.failed_until_s != null ? palette.error : palette.good}/>
            {layers.labels && <SceneLabel at={[0, 3.4, 0]} target={{ kind: 'packing', id: p.id }} active={selection?.id === p.id}><b>{p.id}</b><span>{p.failed_until_s != null ? 'KESİNTİ' : p.order_id ?? 'BOŞ · HAZIR'}</span></SceneLabel>}
        </Selectable></group>)}
        <FloorText text="02 / PAKETLEME" at={[c.belt_length_m + 11, 0.05, Math.max(5, state.packing.length * 4 - 1)]} width={6}/>
        <group position={[c.belt_length_m + 18.3, 0, 1]}><Selectable target={{ kind: 'dispatch', id: 'DISPATCH' }}><Block at={[0, 0.045, 0]} size={[5.5, 0.06, 11]} color={palette.apron}/></Selectable></group>
        {state.packages.slice(-24).map((p, i) => <group key={p.id} position={dispatchSlot(state, i)}><Selectable target={{ kind: 'order', id: p.order_id }}><Block at={[0, 0, 0]} size={[1.05, 1.1, 0.95]} color={p.order_id === orderId ? palette.selection : palette.carton}/><Block at={[0, 0.56, 0]} size={[0.15, 0.018, 0.98]} color={palette.label} shadow={false}/><Block at={[0, 0, 0.48]} size={[0.43, 0.28, 0.01]} color={palette.label} shadow={false}/></Selectable></group>)}
        {layers.labels && <SceneLabel at={[c.belt_length_m + 18.3, 3.8, -3.7]} target={{ kind: 'dispatch', id: 'DISPATCH' }} active={selection?.kind === 'dispatch'}><b>SEVKİYATA HAZIR</b><span>{state.packages.length} müşteri paketi</span></SceneLabel>}
        <FloorText text="03 / ÇIKIŞ" at={[c.belt_length_m + 18.3, 0.1, 7.7]} width={5}/>
    </>;
});
