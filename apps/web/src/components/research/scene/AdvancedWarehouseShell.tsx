/**
 * Unified Advanced Industrial 3D Warehouse Shell & Flow Resources for Research Simulation.
 *
 * Reuses the high-craft industrial architectural patterns (procedural concrete + bump floor,
 * corrugated steel perimeter walls with cutaway mode, structural columns, overhead roof trusses
 * & LED luminaires, dock doors, RackInstances with LOD, laser-arch merge scanners, animated
 * conveyor belt texture, industrial packing workbenches, and robot charging bays) while remaining
 * 100% bound to the authoritative Python ResearchSnapshot.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as THREE from 'three';
import type { Item, Order, ResearchSnapshot, Reservation } from '../../../../../../packages/contracts/research';
import type { SceneLayers, Selection } from '../presentation';
import { fmt } from '../presentation';
import { RackInstances } from '../../scene/RackInstances';
import type { AdaptedResearchWarehouse, ResearchHeatmapCell } from './researchWarehouseAdapter';
import { consolidationSlot, dispatchSlot, packingPosition, type Point } from './layout';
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
import { palette, zoneColor } from './theme';

const ROLLER_SIZE: Point = [0.14, 0.055, 1.12];
const RES_BOX_POINTS: [number, number, number][] = [
    [-0.48, 0, -0.4],
    [0.48, 0, -0.4],
    [0.48, 0, 0.4],
    [-0.48, 0, 0.4],
    [-0.48, 0, -0.4],
];

function makeCanvas(w: number, h: number) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return { canvas, ctx: canvas.getContext('2d')! };
}

function makeTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    return tex;
}

/** RoomEnvironment PMREM IBL + architectural atmospheric fog (100% offline procedural). */
export function IndustrialLightingAndEnv({
    adapted,
    quality,
}: {
    adapted: AdaptedResearchWarehouse;
    quality: 'low' | 'medium' | 'high';
}) {
    const { scene, gl } = useThree();
    const diag = Math.hypot(adapted.hall.width, adapted.hall.depth);

    useEffect(() => {
        scene.background = new THREE.Color('#223340');
        scene.fog = new THREE.Fog('#223340', diag * 1.9, diag * 4.5);
        const pmrem = new THREE.PMREMGenerator(gl);
        const tex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        scene.environment = tex;
        scene.environmentIntensity = 0.68;
        return () => {
            scene.environment = null;
            tex.dispose();
            pmrem.dispose();
        };
    }, [scene, gl, diag]);

    const shadows = quality !== 'low';
    const span = Math.max(adapted.hall.width, adapted.hall.depth) * 0.65;

    return (
        <>
            <ambientLight intensity={0.34} color="#eef4f8" />
            <hemisphereLight args={['#f4f8ff', '#7f8c92', 1.1]} />
            <directionalLight
                position={[adapted.hall.cx - adapted.hall.width * 0.22, diag * 0.68, adapted.hall.cz - adapted.hall.depth * 0.25]}
                intensity={2.2}
                color="#fff3df"
                castShadow={shadows}
                shadow-mapSize={quality === 'high' ? [4096, 4096] : [2048, 2048]}
                shadow-bias={-0.00015}
                shadow-normalBias={0.035}
                shadow-camera-left={-span}
                shadow-camera-right={span}
                shadow-camera-top={span}
                shadow-camera-bottom={-span}
                shadow-camera-near={1}
                shadow-camera-far={diag * 2.5}
            />
            <directionalLight position={[adapted.hall.x1, 28, adapted.hall.z1]} intensity={0.75} color="#d6e8f5" />
        </>
    );
}

/** Overhead steel roof trusses & high-bay industrial LED fixtures (instanced). */
function OverheadTrusses({ adapted, visible }: { adapted: AdaptedResearchWarehouse; visible: boolean }) {
    const steelRef = useRef<THREE.InstancedMesh>(null!);
    const ledRef = useRef<THREE.InstancedMesh>(null!);

    const { steelMatrices, ledMatrices } = useMemo(() => {
        const sMats: THREE.Matrix4[] = [];
        const lMats: THREE.Matrix4[] = [];
        const obj = new THREE.Object3D();
        const roof = adapted.hall.height - 1.15;
        const { x0, x1 } = adapted.hall;
        const spanW = x1 - x0 - 2;
        const segs = Math.max(2, Math.ceil(spanW / 8));
        const segLen = spanW / segs;

        for (const z of adapted.trussRowsZ) {
            for (let i = 0; i < segs; i++) {
                const x = x0 + 1 + (i + 0.5) * segLen;
                for (const y of [roof, roof + 0.55]) {
                    obj.position.set(x, y, z);
                    obj.rotation.set(0, 0, 0);
                    obj.scale.set(segLen, 0.09, 0.12);
                    obj.updateMatrix();
                    sMats.push(obj.matrix.clone());
                }
                const diagLen = Math.hypot(segLen - 0.12, 0.55);
                obj.position.set(x, roof + 0.275, z);
                obj.rotation.set(0, 0, (i % 2 ? -1 : 1) * Math.atan2(0.55, segLen - 0.12));
                obj.scale.set(diagLen, 0.045, 0.06);
                obj.updateMatrix();
                sMats.push(obj.matrix.clone());

                if (i % 2 === 0) {
                    obj.position.set(x, roof - 0.18, z);
                    obj.rotation.set(0, 0, 0);
                    obj.scale.set(2.2, 0.13, 0.34);
                    obj.updateMatrix();
                    sMats.push(obj.matrix.clone());

                    obj.position.set(x, roof - 0.26, z);
                    obj.scale.set(2.05, 0.03, 0.24);
                    obj.updateMatrix();
                    lMats.push(obj.matrix.clone());
                }
            }
        }
        return { steelMatrices: sMats, ledMatrices: lMats };
    }, [adapted]);

    useLayoutEffect(() => {
        if (steelRef.current) {
            steelMatrices.forEach((m, i) => steelRef.current.setMatrixAt(i, m));
            steelRef.current.instanceMatrix.needsUpdate = true;
            steelRef.current.computeBoundingSphere();
        }
        if (ledRef.current) {
            ledMatrices.forEach((m, i) => ledRef.current.setMatrixAt(i, m));
            ledRef.current.instanceMatrix.needsUpdate = true;
            ledRef.current.computeBoundingSphere();
        }
    }, [steelMatrices, ledMatrices]);

    if (!visible) return null;
    return (
        <group>
            <instancedMesh ref={steelRef} args={[undefined, undefined, steelMatrices.length]}>
                <boxGeometry args={[1, 1, 1]} />
                <meshStandardMaterial color="#586c78" roughness={0.55} metalness={0.6} />
            </instancedMesh>
            <instancedMesh ref={ledRef} args={[undefined, undefined, ledMatrices.length]}>
                <boxGeometry args={[1, 1, 1]} />
                <meshBasicMaterial color="#dcf6ff" toneMapped={false} />
            </instancedMesh>
        </group>
    );
}

/** Animated industrial conveyor surface moving strictly at authoritative belt_speed_mps. */
function AnimatedBeltSurface({
    lengthM,
    speedMps,
    stopped,
    paused,
    reduced,
}: {
    lengthM: number;
    speedMps: number;
    stopped: boolean;
    paused: boolean;
    reduced: boolean;
}) {
    const beltMap = useMemo(() => {
        const { canvas, ctx } = makeCanvas(64, 64);
        ctx.fillStyle = '#3c4d56';
        ctx.fillRect(0, 0, 64, 64);
        ctx.fillStyle = '#25333b';
        ctx.fillRect(0, 0, 4, 64);
        ctx.fillStyle = '#536873';
        for (let y = 0; y < 64; y += 6) ctx.fillRect(0, y, 64, 1);
        return makeTexture(canvas, Math.max(4, lengthM), 2);
    }, [lengthM]);

    useEffect(() => () => beltMap.dispose(), [beltMap]);

    useFrame((_, dt) => {
        if (stopped || paused || reduced) return;
        beltMap.offset.x -= Math.min(dt, 0.1) * speedMps;
    });

    return (
        <mesh position={[0, 0.96, 0]} receiveShadow>
            <boxGeometry args={[lengthM + 1, 0.08, 1.18]} />
            <meshStandardMaterial
                map={beltMap}
                color={stopped ? '#b93848' : '#7a909b'}
                roughness={0.62}
                metalness={0.22}
            />
        </mesh>
    );
}

export const AdvancedWarehouseShell = memo(function AdvancedWarehouseShell({
    state,
    adapted,
    layers,
    selection,
    orderId,
    quality,
    cutaway,
    insideCamera,
    paused,
    reduced,
    showHeatmap,
    heatmapCells,
}: {
    state: ResearchSnapshot;
    adapted: AdaptedResearchWarehouse;
    layers: SceneLayers;
    selection: Selection | null;
    orderId: string | null;
    quality: 'low' | 'medium' | 'high';
    cutaway: boolean;
    insideCamera: boolean;
    paused: boolean;
    reduced: boolean;
    showHeatmap: boolean;
    heatmapCells: ResearchHeatmapCell[];
}) {
    const c = state.config;
    const { hall } = adapted;
    const wallHeight = cutaway && !insideCamera ? 2.4 : hall.height;

    const textures = useMemo(() => {
        // Procedural industrial concrete floor with expansion joints & subtle aggregate grain
        const fl = makeCanvas(512, 512);
        const f = fl.ctx;
        f.fillStyle = '#9aa6aa';
        f.fillRect(0, 0, 512, 512);
        for (let i = 0; i < 4200; i++) {
            f.fillStyle = i % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(28,44,52,0.03)';
            f.fillRect((i * 127) % 512, (i * 61 + Math.floor(i / 512) * 23) % 512, 2, 2);
        }
        f.strokeStyle = 'rgba(38,56,66,0.16)';
        f.lineWidth = 1.5;
        for (let p = 0; p <= 512; p += 256) {
            f.beginPath();
            f.moveTo(p, 0);
            f.lineTo(p, 512);
            f.moveTo(0, p);
            f.lineTo(512, p);
            f.stroke();
        }
        const floorMap = makeTexture(fl.canvas, hall.width / 8, hall.depth / 8);

        const gr = makeCanvas(128, 128);
        const g = gr.ctx;
        g.fillStyle = '#808080';
        g.fillRect(0, 0, 128, 128);
        for (let i = 0; i < 5000; i++) {
            const n = 116 + ((i * 31) % 24);
            g.fillStyle = `rgb(${n},${n},${n})`;
            g.fillRect((i * 73) % 128, (i * 37 + Math.floor(i / 128) * 19) % 128, 1, 1);
        }
        const bumpMap = makeTexture(gr.canvas, hall.width / 8, hall.depth / 8);
        bumpMap.colorSpace = THREE.NoColorSpace;

        // Corrugated industrial steel wall panels with slate dado & teal safety stripe
        const wl = makeCanvas(256, 512);
        const w = wl.ctx;
        w.fillStyle = '#d7dfde';
        w.fillRect(0, 0, 256, 512);
        for (let x = 0; x < 256; x += 32) {
            w.fillStyle = 'rgba(65,86,96,0.16)';
            w.fillRect(x, 0, 2, 512);
            w.fillStyle = 'rgba(255,255,255,0.32)';
            w.fillRect(x + 2, 0, 1, 512);
        }
        w.fillStyle = '#627580';
        w.fillRect(0, 428, 256, 84);
        w.fillStyle = '#14b8a6';
        w.fillRect(0, 424, 256, 5);
        const wallX = makeTexture(wl.canvas, hall.width / 8, 1);
        const wallZ = makeTexture(wl.canvas, hall.depth / 8, 1);

        // Industrial bay door texture
        const dr = makeCanvas(256, 256);
        const d = dr.ctx;
        d.fillStyle = '#4c616c';
        d.fillRect(0, 0, 256, 256);
        for (let y = 0; y < 256; y += 20) {
            d.fillStyle = '#364954';
            d.fillRect(0, y, 256, 2);
            d.fillStyle = '#7c8f98';
            d.fillRect(0, y + 2, 256, 1);
        }
        d.fillStyle = '#1e303a';
        d.fillRect(14, 14, 228, 52);
        d.fillStyle = '#5eead4';
        d.font = '700 18px sans-serif';
        d.textAlign = 'center';
        d.fillText('WARETWIN DOCK', 128, 46);
        const doorTex = makeTexture(dr.canvas, 1, 1);
        doorTex.wrapS = doorTex.wrapT = THREE.ClampToEdgeWrapping;

        return { floorMap, bumpMap, wallX, wallZ, doorTex };
    }, [hall.width, hall.depth]);

    useEffect(() => () => {
        Object.values(textures).forEach(t => t.dispose());
    }, [textures]);

    const rollers = useMemo(
        () => Array.from({ length: Math.ceil(c.belt_length_m / 0.45) }, (_, i) => [i * 0.45, 0.995, 0] as Point),
        [c.belt_length_m],
    );
    const beltSupportIndices = useMemo(
        () => Array.from({ length: Math.max(2, Math.floor(c.belt_length_m / 3.5)) }, (_, i) => i),
        [c.belt_length_m],
    );

    const indexed = useMemo(() => {
        const obsMap = new Map(state.zones.map(z => [z.id, z]));
        const ordersById = new Map<string, Order>(state.orders.map(o => [o.id, o]));
        const itemsById = new Map<string, Item>(state.items.map(i => [i.id, i]));
        const orderZoneIds = new Set<string>();
        if (orderId) {
            for (const item of state.items) {
                if (item.order_id === orderId) orderZoneIds.add(item.zone_id);
            }
        }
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
        const consSlots: string[] = [];
        for (const id of Object.keys(state.consolidation.orders)) {
            const ord = ordersById.get(id);
            if (ord) consSlots.push(...ord.item_ids);
        }
        return { obsMap, itemsById, orderZoneIds, futureByZone, totalResByZone, waitingByZone, onBeltCount, consSlots };
    }, [state, orderId]);

    return (
        <group>
            {/* Industrial Concrete Hall Floor */}
            <mesh rotation-x={-Math.PI / 2} position={[hall.cx, 0, hall.cz]} receiveShadow>
                <planeGeometry args={[hall.width, hall.depth]} />
                <meshStandardMaterial
                    map={textures.floorMap}
                    bumpMap={quality === 'low' ? undefined : textures.bumpMap}
                    bumpScale={0.016}
                    roughness={0.78}
                    metalness={0.06}
                />
            </mesh>

            {/* Exterior industrial tarmac pad surrounding the hall */}
            <mesh rotation-x={-Math.PI / 2} position={[hall.cx, -0.04, hall.cz]}>
                <planeGeometry args={[hall.width + 44, hall.depth + 44]} />
                <meshStandardMaterial color="#384952" roughness={0.95} />
            </mesh>

            {/* Industrial Ceiling (visible during Walk / 1st / 3rd-person interior views) */}
            {insideCamera && (
                <mesh rotation-x={Math.PI / 2} position={[hall.cx, hall.height, hall.cz]}>
                    <planeGeometry args={[hall.width, hall.depth]} />
                    <meshStandardMaterial color="#96a5ab" roughness={0.85} metalness={0.12} />
                </mesh>
            )}

            {/* Architectural Corrugated Perimeter Walls (supports Cutaway mode) */}
            <mesh position={[hall.cx, wallHeight / 2, hall.z0]} receiveShadow>
                <boxGeometry args={[hall.width, wallHeight, 0.35]} />
                <meshStandardMaterial map={textures.wallX} roughness={0.82} metalness={0.12} />
            </mesh>
            <mesh position={[hall.cx, wallHeight / 2, hall.z1]} receiveShadow>
                <boxGeometry args={[hall.width, wallHeight, 0.35]} />
                <meshStandardMaterial map={textures.wallX} roughness={0.82} metalness={0.12} />
            </mesh>
            <mesh position={[hall.x0, wallHeight / 2, hall.cz]} receiveShadow>
                <boxGeometry args={[0.35, wallHeight, hall.depth]} />
                <meshStandardMaterial map={textures.wallZ} roughness={0.82} metalness={0.12} />
            </mesh>
            <mesh position={[hall.x1, wallHeight / 2, hall.cz]} receiveShadow>
                <boxGeometry args={[0.35, wallHeight, hall.depth]} />
                <meshStandardMaterial map={textures.wallZ} roughness={0.82} metalness={0.12} />
            </mesh>

            {/* Structural Steel Perimeter Columns */}
            {adapted.columns.map((col, idx) => (
                <mesh key={idx} position={[col.x, wallHeight / 2, col.z]} castShadow={quality !== 'low'} receiveShadow>
                    <boxGeometry args={[col.w, wallHeight, col.d]} />
                    <meshStandardMaterial color="#7d8f99" roughness={0.52} metalness={0.42} />
                </mesh>
            ))}

            {/* Overhead Roof Steel Trusses & High-Bay LED Luminaires */}
            <OverheadTrusses adapted={adapted} visible={!cutaway || insideCamera} />

            {/* Dock Doors (Inbound & Outbound) */}
            {adapted.dockDoors.map(door => (
                <group key={door.id} position={[door.x, 0, door.z]} rotation-y={door.yaw}>
                    <mesh position={[0, Math.min(2.1, wallHeight * 0.85), 0]}>
                        <boxGeometry args={[4.4, Math.min(4.2, wallHeight * 0.92), 0.14]} />
                        <meshStandardMaterial map={textures.doorTex} roughness={0.62} metalness={0.32} />
                    </mesh>
                    <mesh position={[0, Math.min(4.3, wallHeight * 0.96), 0]}>
                        <boxGeometry args={[4.7, 0.22, 0.26]} />
                        <meshStandardMaterial color={door.kind === 'INBOUND' ? '#d7ad55' : '#14b8a6'} roughness={0.5} metalness={0.35} />
                    </mesh>
                </group>
            ))}

            {/* Shared Industrial Multi-Level Barcoded Pallet Racks (Reused RackInstances!) */}
            {layers.racks && <RackInstances racks={adapted.racks} castShadow={quality !== 'low'} floor={1} />}

            {/* Safety Flow Corridor Apron */}
            <Block at={[(c.belt_length_m + 14) / 2, 0.008, 4.8]} size={[c.belt_length_m + 28, 0.01, 2.5]} color="#495b66" shadow={false} />
            <FloorText text="ORTAK KONVEYÖR VE BİRLEŞTİRME KORİDORU" at={[c.belt_length_m / 2, 0.024, 4.8]} width={15} color="#cbd5e1" />

            {/* Authoritative Multi-Zone Areas (Z1..Zk), Lanes, Charging Bays & Local Buffers */}
            {c.zones.map((z, i) => {
                const center = z.entry_m + (z.robots - 1) * 0.75;
                const width = Math.max(8, z.robots * 1.5 + 3);
                const selected = (selection?.kind === 'zone' && selection.id === z.id) || indexed.orderZoneIds.has(z.id);
                const obs = indexed.obsMap.get(z.id);
                const backpressure = (obs?.local_claims ?? 0) >= z.buffer_slots;
                const charger = adapted.chargers[i];

                return (
                    <group key={z.id}>
                        <group position={[center, 0, -4 - z.pick_distance_m / 2]}>
                            <Selectable target={{ kind: 'zone', id: z.id }}>
                                <mesh rotation-x={-Math.PI / 2} position={[0, 0.015, 0]}>
                                    <planeGeometry args={[width, z.pick_distance_m + 5.6]} />
                                    <meshStandardMaterial
                                        color={backpressure ? '#f59e0b' : zoneColor(i)}
                                        transparent
                                        opacity={selected ? 0.32 : 0.16}
                                        depthWrite={false}
                                    />
                                </mesh>
                            </Selectable>
                        </group>
                        {/* Zone Safety Perimeter Stripes */}
                        <Block at={[center - width / 2, 0.025, -4 - z.pick_distance_m / 2]} size={[0.08, 0.012, z.pick_distance_m + 5.6]} color={selected ? palette.selection : zoneColor(i)} shadow={false} />
                        <Block at={[center + width / 2, 0.025, -4 - z.pick_distance_m / 2]} size={[0.08, 0.012, z.pick_distance_m + 5.6]} color={selected ? palette.selection : zoneColor(i)} shadow={false} />

                        {/* Dedicated Authoritative Robot Service Lanes */}
                        {Array.from({ length: z.robots }, (_, lane) => (
                            <group key={lane}>
                                <Block at={[z.entry_m + lane * 1.5, 0.028, -3 - z.pick_distance_m / 2]} size={[0.045, 0.01, z.pick_distance_m]} color="#cbd5e1" shadow={false} />
                                <FloorArrow at={[z.entry_m + lane * 1.5, 0.036, -4.4]} rotation={Math.PI / 2} color={zoneColor(i)} />
                            </group>
                        ))}

                        {/* Industrial Robot Charging Bay (reflects live CHARGING state) */}
                        {charger && (
                            <group position={charger.position}>
                                <mesh position={[0, 0.62, 0]} castShadow={quality !== 'low'}>
                                    <boxGeometry args={[0.72, 1.24, 0.42]} />
                                    <meshStandardMaterial color="#334a56" metalness={0.55} roughness={0.45} />
                                </mesh>
                                <mesh position={[0, 0.9, 0.22]}>
                                    <planeGeometry args={[0.42, 0.2]} />
                                    <meshBasicMaterial color={charger.occupied ? '#38bdf8' : '#34d399'} />
                                </mesh>
                                <mesh position={[0, 0.08, 0.1]}>
                                    <boxGeometry args={[0.84, 0.14, 0.6]} />
                                    <meshStandardMaterial color="#253640" metalness={0.6} roughness={0.5} />
                                </mesh>
                            </group>
                        )}

                        <FloorText text={`${z.id} / HAZIRLAMA AJANI`} at={[center, 0.032, -7.8 - z.pick_distance_m]} color={zoneColor(i)} width={7.5} />
                        {layers.labels && (
                            <SceneLabel at={[center, 5.4, -4.6 - z.pick_distance_m]} target={{ kind: 'zone', id: z.id }} active={selected}>
                                <i style={{ background: zoneColor(i) }} />
                                <b>{z.id}</b>
                                <span>{obs?.queued ?? 0} kuyruk · {obs?.local_claims ?? 0}/{z.buffer_slots} tampon</span>
                            </SceneLabel>
                        )}

                        {/* Local Buffer Staging Table & Slots */}
                        {Array.from({ length: z.buffer_slots }, (_, slot) => {
                            const sx = z.entry_m + (slot % 4) * 1.15;
                            const sz = -1.75 - Math.floor(slot / 4) * 1.1;
                            const claimed = slot < (obs?.local_claims ?? 0);
                            return (
                                <group key={slot} position={[sx, 0, sz]}>
                                    <Block at={[0, 0.38, 0]} size={[0.1, 0.72, 0.1]} color="#405761" />
                                    <Block at={[0, 0.76, 0]} size={[1.05, 0.14, 0.95]} color={claimed ? zoneColor(i) : '#64748b'} />
                                </group>
                            );
                        })}
                        <FloorText text={`TAMPON ${obs?.buffer_occupancy ?? 0}/${z.buffer_slots}`} at={[center + 1, 0.028, -2.85]} width={4.2} color="#e2e8f0" />
                    </group>
                );
            })}

            {/* Live Authoritative Heatmap Overlay */}
            {showHeatmap && heatmapCells.map(cell => {
                const hue = Math.round((1 - cell.intensity) * 165); // teal (low) -> amber -> crimson (high)
                const color = `hsl(${hue}, 82%, 52%)`;
                return (
                    <mesh key={cell.id} position={[cell.x, 0.055, cell.z]} rotation-x={-Math.PI / 2}>
                        <planeGeometry args={[cell.width, cell.depth]} />
                        <meshBasicMaterial color={color} transparent opacity={0.18 + cell.intensity * 0.36} depthWrite={false} />
                    </mesh>
                );
            })}

            {/* Industrial Shared Conveyor Belt Assembly */}
            <group position={[c.belt_length_m / 2, 0, 0]}>
                <Selectable target={{ kind: 'belt', id: 'BELT' }}>
                    <Block at={[0, 0.78, 0]} size={[c.belt_length_m + 1, 0.28, 1.24]} color="#324652" />
                    <AnimatedBeltSurface
                        lengthM={c.belt_length_m}
                        speedMps={c.belt_speed_mps}
                        stopped={state.belt.stopped}
                        paused={paused}
                        reduced={reduced}
                    />
                    {/* Dual Steel Guide Rails */}
                    <Block at={[0, 1.0, -0.68]} size={[c.belt_length_m + 1.1, 0.14, 0.08]} color="#94a7ae" />
                    <Block at={[0, 1.0, 0.68]} size={[c.belt_length_m + 1.1, 0.14, 0.08]} color="#94a7ae" />
                </Selectable>
            </group>
            <InstancedBlocks positions={rollers} size={ROLLER_SIZE} color="#6d818c" />
            {beltSupportIndices.map(i => (
                <group key={i}>
                    <Block at={[i * 3.5 + 1, 0.38, -0.52]} size={[0.12, 0.76, 0.12]} color="#405761" />
                    <Block at={[i * 3.5 + 1, 0.38, 0.52]} size={[0.12, 0.76, 0.12]} color="#405761" />
                    <Block at={[i * 3.5 + 1, 0.24, 0]} size={[0.1, 0.09, 1.04]} color="#405761" />
                    <FloorArrow at={[i * 3.5 + 2, 0.036, 1.9]} color={state.belt.stopped ? palette.error : '#94a3b8'} />
                </group>
            ))}

            {/* Zone Induction Merge Points + Laser Scanner Arches + Timed Reservations */}
            {c.zones.map((z, i) => {
                const entries = indexed.futureByZone.get(z.id) ?? [];
                const totalZoneRes = indexed.totalResByZone.get(z.id) ?? 0;
                const waiting = indexed.waitingByZone.get(z.id) ?? 0;
                const ringColor = state.belt.stopped ? palette.error : totalZoneRes > 0 ? palette.ghost : zoneColor(i);
                return (
                    <group key={z.id}>
                        {/* Chute & Laser Scanner Arch (adapted from Fixtures.tsx) */}
                        <Block at={[z.entry_m, 0.82, -0.92]} size={[1.05, 0.24, 0.92]} color={zoneColor(i)} />
                        <Block at={[z.entry_m, 1.42, -0.68]} size={[0.09, 1.05, 0.09]} color="#e2b760" />
                        <Block at={[z.entry_m, 1.42, 0.68]} size={[0.09, 1.05, 0.09]} color="#e2b760" />
                        <Block at={[z.entry_m, 1.96, 0]} size={[0.14, 0.1, 1.46]} color="#d8ae5d" />
                        {/* Status Beacon & Laser Scan Beam */}
                        <mesh position={[z.entry_m, 1.86, 0]}>
                            <boxGeometry args={[0.04, 0.015, 1.1]} />
                            <meshBasicMaterial color={state.belt.stopped ? '#f43f5e' : totalZoneRes > 0 ? '#818cf8' : '#34d399'} transparent opacity={0.85} />
                        </mesh>
                        <mesh geometry={mergeRing} material={basicMaterial(ringColor)} dispose={null} position={[z.entry_m, 1.03, 0]} rotation-x={-Math.PI / 2} />
                        <FloorText text={`${z.id} GİRİŞ →`} at={[z.entry_m + 1.5, 0.036, 2.9]} width={4} color="#cbd5e1" />
                        {layers.labels && state.belt.stopped && waiting > 0 && (
                            <SceneLabel at={[z.entry_m + 1.5, 2.6, -1.7]} target={{ kind: 'zone', id: z.id }}>
                                <b>DURDU</b><span>{waiting} taşıyıcı bekliyor</span>
                            </SceneLabel>
                        )}
                        {layers.labels && !state.belt.stopped && totalZoneRes > 0 && (
                            <SceneLabel at={[z.entry_m, 2.35, 1.65]} target={{ kind: 'belt', id: 'BELT' }}>
                                <b>{z.id} MERGE</b><span>{totalZoneRes} rezervasyon</span>
                            </SceneLabel>
                        )}
                        {layers.reservations && entries.map((r, index) => (
                            <group key={r.task_id} position={[z.entry_m, 2.6 + index * 0.9, 0]}>
                                <Line points={RES_BOX_POINTS} dashed dashSize={0.16} gapSize={0.1} color={palette.ghost} lineWidth={1.8} />
                                <SceneLabel at={[1.7, 0.15, 0]} target={{ kind: 'order', id: r.order_id }}>
                                    <b>{r.committed ? 'BAĞLI' : 'PLAN'} · {fmt(r.entry_s)} s</b>
                                    <span>{r.order_id}</span>
                                </SceneLabel>
                            </group>
                        ))}
                    </group>
                );
            })}
            {layers.labels && (
                <SceneLabel at={[c.belt_length_m / 2, 0.25, 4.1]} target={{ kind: 'belt', id: 'BELT' }} active={selection?.kind === 'belt'}>
                    <b>ORTAK KONVEYÖR</b>
                    <span>{state.belt.stopped ? 'DURDU' : `${c.belt_speed_mps} m/s`} · {indexed.onBeltCount} taşıyıcı</span>
                </SceneLabel>
            )}

            {/* Consolidation Accumulation Grid */}
            <group position={[c.belt_length_m + 4.2, 0, 0]}>
                <Selectable target={{ kind: 'consolidation', id: 'CONSOLIDATION' }}>
                    <Block at={[0, 0.025, 0]} size={[6.8, 0.05, Math.max(6.8, Math.ceil(c.consolidation_slots / 4) * 1.25 + 1)]} color="#475b66" />
                </Selectable>
            </group>
            {Array.from({ length: c.consolidation_slots }, (_, i) => {
                const p = consolidationSlot(state, i);
                const slotItemId = indexed.consSlots[i];
                const item = slotItemId ? indexed.itemsById.get(slotItemId) : undefined;
                const loc = item?.location ?? '';
                return (
                    <group key={i}>
                        <Block at={[p[0], 0.34, p[2]]} size={[0.1, 0.64, 0.1]} color="#405761" />
                        <Block at={[p[0], 0.68, p[2]]} size={[1.14, 0.15, 1.13]} color={item?.order_id === orderId ? palette.selection : slotItemId ? '#64748b' : '#cbd5e1'} />
                        {slotItemId && loc !== 'CONSOLIDATION' && loc !== 'PACKAGE' && !loc.startsWith('PACKING:') && (
                            <mesh geometry={slotRing} material={basicMaterial(palette.ghost)} dispose={null} position={[p[0], 0.78, p[2]]} rotation-x={-Math.PI / 2} />
                        )}
                    </group>
                );
            })}
            {layers.labels && (
                <SceneLabel at={[c.belt_length_m + 4.2, 3.8, -3.7]} target={{ kind: 'consolidation', id: 'CONSOLIDATION' }} active={selection?.kind === 'consolidation'}>
                    <b>BİRLEŞTİRME</b>
                    <span>{state.consolidation.reserved_slots}/{c.consolidation_slots} yuva ayrıldı</span>
                </SceneLabel>
            )}
            <FloorText text="01 / BİRLEŞTİRME" at={[c.belt_length_m + 4.2, 0.04, 4.5]} width={6} color="#e2e8f0" />

            {/* Detailed Industrial Packing Workbenches (adapted from Fixtures.tsx) */}
            {state.packing.map((p, i) => {
                const isSelected = p.order_id === orderId || selection?.id === p.id;
                const failed = p.failed_until_s != null;
                const busy = p.order_id != null;
                const statusColor = failed ? '#f43f5e' : busy ? '#10b981' : '#64748b';
                return (
                    <group key={p.id} position={packingPosition(state, i)}>
                        <Selectable target={{ kind: 'packing', id: p.id }}>
                            {/* Stainless worktop & lower cabinet */}
                            <Block at={[0, 0.96, 0]} size={[3.1, 0.14, 2.3]} color={isSelected ? palette.selection : '#b8c5c4'} />
                            <Block at={[0, 0.44, 0]} size={[2.2, 0.74, 1.8]} color="#365564" />
                            <Block at={[-1.35, 0.48, 0]} size={[0.12, 0.96, 1.9]} color="#506670" />
                            <Block at={[1.35, 0.48, 0]} size={[0.12, 0.96, 1.9]} color="#506670" />
                            {/* Overhead industrial light gantry */}
                            <Block at={[-1.32, 1.72, -0.92]} size={[0.08, 1.45, 0.08]} color="#506670" />
                            <Block at={[1.32, 1.72, -0.92]} size={[0.08, 1.45, 0.08]} color="#506670" />
                            <Block at={[0, 2.42, -0.92]} size={[2.76, 0.08, 0.22]} color="#506670" />
                            <mesh position={[0, 2.37, -0.92]}>
                                <boxGeometry args={[2.3, 0.03, 0.14]} />
                                <meshBasicMaterial color={failed ? '#fda4af' : '#e0f7fa'} />
                            </mesh>
                            {/* Live Workstation Monitor Screen */}
                            <Block at={[-0.75, 1.45, -0.82]} size={[0.92, 0.54, 0.07]} color="#1e293b" />
                            <mesh position={[-0.75, 1.45, -0.78]}>
                                <planeGeometry args={[0.82, 0.44]} />
                                <meshBasicMaterial color={statusColor} />
                            </mesh>
                            {/* Status Stack Light */}
                            <mesh position={[1.25, 2.58, -0.92]}>
                                <cylinderGeometry args={[0.08, 0.08, 0.28, 12]} />
                                <meshBasicMaterial color={statusColor} />
                            </mesh>
                            {layers.labels && (
                                <SceneLabel at={[0, 3.3, 0]} target={{ kind: 'packing', id: p.id }} active={selection?.id === p.id}>
                                    <b>{p.id}</b>
                                    <span>{failed ? 'KESİNTİ' : p.order_id ? `${p.order_id} (${fmt(p.remaining_s, 1)}s)` : 'BOŞ · HAZIR'}</span>
                                </SceneLabel>
                            )}
                        </Selectable>
                    </group>
                );
            })}
            <FloorText text="02 / PAKETLEME" at={[c.belt_length_m + 11, 0.04, Math.max(5, state.packing.length * 4 - 1)]} width={6} color="#e2e8f0" />

            {/* Outbound Dispatch Staging & Completed Packages (strictly real state.packages) */}
            <group position={[c.belt_length_m + 18.3, 0, 1]}>
                <Selectable target={{ kind: 'dispatch', id: 'DISPATCH' }}>
                    <Block at={[0, 0.04, 0]} size={[5.6, 0.06, 11.2]} color="#475b66" />
                </Selectable>
            </group>
            {state.packages.slice(-24).map((p, i) => (
                <group key={p.id} position={dispatchSlot(state, i)}>
                    <Selectable target={{ kind: 'order', id: p.order_id }}>
                        <Block at={[0, 0, 0]} size={[1.05, 1.1, 0.95]} color={p.order_id === orderId ? palette.selection : palette.carton} />
                        <Block at={[0, 0.56, 0]} size={[0.15, 0.018, 0.98]} color={palette.label} shadow={false} />
                        <Block at={[0, 0, 0.48]} size={[0.43, 0.28, 0.01]} color={palette.label} shadow={false} />
                    </Selectable>
                </group>
            ))}
            {layers.labels && (
                <SceneLabel at={[c.belt_length_m + 18.3, 3.8, -3.7]} target={{ kind: 'dispatch', id: 'DISPATCH' }} active={selection?.kind === 'dispatch'}>
                    <b>SEVKİYATA HAZIR</b>
                    <span>{state.packages.length} müşteri paketi</span>
                </SceneLabel>
            )}
            <FloorText text="03 / SEVKİYAT" at={[c.belt_length_m + 18.3, 0.06, 7.6]} width={5.5} color="#e2e8f0" />
        </group>
    );
});
