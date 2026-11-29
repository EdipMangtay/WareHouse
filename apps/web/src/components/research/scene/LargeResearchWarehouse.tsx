/**
 * Unified Full-Scale Large Warehouse 3D Renderer for the WareTwin Research Lab.
 *
 * Renders the REAL 180 x 120 x 14 m industrial warehouse (`active_layout.json`,
 * 247 five-level pallet racks, 24 perimeter & induction/exit conveyor segments,
 * 5 sorting/consolidation benches, 5 packing stations, 16 charging stations,
 * and 4 dock doors) directly driven by the authoritative Python ResearchSnapshot.
 *
 * - ZERO miniature diorama geometry.
 * - ZERO legacy `useStore` simulation state or legacy robots.
 * - Clear Zone 1 (Z1) .. Zone 4 (Z4) quadrant markings directly on the full-scale depot.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as THREE from 'three';
import type { ResearchSnapshot } from '../../../../../../packages/contracts/research';
import type { LayoutConveyor, P2, Rect } from '../../../layout/types';
import { layout } from '../../../state/store';
import type { RenderQuality } from '../../../state/research';
import { WarehouseShell } from '../../scene/WarehouseShell';
import { RackInstances } from '../../scene/RackInstances';
import { IndustrialDetails } from '../../scene/IndustrialDetails';
import type { SceneLayers, Selection } from '../presentation';
import {
    LARGE_DEPTH,
    LARGE_SITE,
    LARGE_WIDTH,
    LARGE_ZONE_BINDINGS,
    WAREHOUSE_SHELL_ZONE_OVERRIDES,
    getZoneBinding,
    largeConsolidationSlot,
    largeDispatchSlot,
    largePackingPosition,
    type ResearchHeatmapCell,
} from './researchWarehouseAdapter';
import { Block, SceneLabel, Selectable } from './primitives';
import { palette } from './theme';

const DIAGONAL = Math.hypot(LARGE_SITE.width, LARGE_SITE.depth);

type Part = { at: [number, number, number]; size: [number, number, number]; yaw?: number };

/** Instanced architectural fixture helper (1 draw call per material family). */
function FixtureParts({
    parts,
    color,
    metalness = 0.4,
    emissive = false,
    castShadow = true,
}: {
    parts: Part[];
    color: string;
    metalness?: number;
    emissive?: boolean;
    castShadow?: boolean;
}) {
    const ref = useRef<THREE.InstancedMesh>(null!);
    useLayoutEffect(() => {
        if (!ref.current) return;
        const obj = new THREE.Object3D();
        parts.forEach((p, idx) => {
            obj.position.set(...p.at);
            obj.scale.set(...p.size);
            obj.rotation.set(0, p.yaw ?? 0, 0);
            obj.updateMatrix();
            ref.current.setMatrixAt(idx, obj.matrix);
        });
        ref.current.instanceMatrix.needsUpdate = true;
        ref.current.computeBoundingSphere();
    }, [parts]);
    if (!parts.length) return null;
    return (
        <instancedMesh
            ref={ref}
            args={[undefined, undefined, parts.length]}
            castShadow={!emissive && castShadow}
            receiveShadow={!emissive}
        >
            <boxGeometry args={[1, 1, 1]} />
            {emissive ? (
                <meshBasicMaterial color={color} />
            ) : (
                <meshStandardMaterial color={color} roughness={0.65} metalness={metalness} />
            )}
        </instancedMesh>
    );
}

/** Procedural RoomEnvironment IBL, atmospheric fog & full-hall directional sun shadows. */
export function IndustrialLightingAndEnv({
    quality,
    insideCamera,
}: {
    quality: RenderQuality;
    insideCamera: boolean;
}) {
    const { scene, gl } = useThree();
    const shadows = quality !== 'low';
    const keyLight = useRef<THREE.DirectionalLight>(null!);
    const sunTarget = useMemo(() => {
        const t = new THREE.Object3D();
        t.position.set(LARGE_WIDTH / 2, 0, LARGE_DEPTH / 2);
        return t;
    }, []);

    useEffect(() => {
        scene.background = new THREE.Color('#253846');
        scene.fog = new THREE.Fog('#253846', DIAGONAL * 1.9, DIAGONAL * 4.2);
        const pmrem = new THREE.PMREMGenerator(gl);
        const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        scene.environment = envTex;
        scene.environmentIntensity = 0.68;
        return () => {
            scene.environment = null;
            envTex.dispose();
            pmrem.dispose();
        };
    }, [scene, gl]);

    const span = insideCamera ? 34 : Math.max(LARGE_WIDTH, LARGE_DEPTH) * 0.68;

    useFrame(({ camera }) => {
        if (!keyLight.current) return;
        const tx = insideCamera ? Math.round(camera.position.x / 4) * 4 : LARGE_WIDTH / 2;
        const tz = insideCamera ? Math.round(camera.position.z / 4) * 4 : LARGE_DEPTH / 2;
        sunTarget.position.set(tx, 0, tz);
        keyLight.current.position.set(
            tx - (insideCamera ? 20 : LARGE_WIDTH * 0.24),
            insideCamera ? 40 : DIAGONAL * 0.68,
            tz - (insideCamera ? 14 : LARGE_DEPTH * 0.18),
        );
    });

    return (
        <>
            <ambientLight intensity={0.34} color="#eef4f8" />
            <hemisphereLight args={['#f4f8ff', '#8b9290', 1.08]} />
            <directionalLight
                ref={keyLight}
                target={sunTarget}
                position={[LARGE_WIDTH * 0.25, DIAGONAL * 0.68, LARGE_DEPTH * 0.3]}
                intensity={2.15}
                color="#fff3df"
                castShadow={shadows}
                shadow-mapSize={quality === 'high' ? [4096, 4096] : [2048, 2048]}
                shadow-bias={-0.00015}
                shadow-normalBias={0.035}
                shadow-radius={2}
                shadow-camera-left={-span}
                shadow-camera-right={span}
                shadow-camera-top={span}
                shadow-camera-bottom={-span}
                shadow-camera-near={1}
                shadow-camera-far={DIAGONAL * 2.2}
            />
            <primitive object={sunTarget} />
            <directionalLight position={[LARGE_WIDTH, 34, LARGE_DEPTH]} intensity={0.82} color="#d8e8f4" />
        </>
    );
}

/** Single real large-warehouse conveyor segment driven purely by authoritative ResearchSnapshot belt state. */
const ResearchConveyorSegment = memo(function ResearchConveyorSegment({
    conveyor,
    stopped,
    beltSpeed,
    selected,
    paused,
    reduced,
    lite,
}: {
    conveyor: LayoutConveyor;
    stopped: boolean;
    beltSpeed: number;
    selected: boolean;
    paused: boolean;
    reduced: boolean;
    lite: boolean;
}) {
    const beltTexture = useMemo(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#9aa7ab';
        ctx.fillRect(0, 0, 64, 64);
        ctx.fillStyle = '#68777b';
        ctx.fillRect(0, 0, 3, 64);
        ctx.fillStyle = '#839296';
        for (let y = 0; y < 64; y += 4) ctx.fillRect(0, y, 64, 1);
        const map = new THREE.CanvasTexture(canvas);
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
        map.repeat.set(conveyor.length_m ?? 4, 2);
        return map;
    }, [conveyor]);
    useEffect(() => () => beltTexture.dispose(), [beltTexture]);

    const geom = useMemo(() => {
        const segments: { ax: number; az: number; angle: number; length: number }[] = [];
        const belt: Part[] = [];
        const steel: Part[] = [];
        const legs: Part[] = [];
        const rollers: Part[] = [];
        const indicators: Part[] = [];
        let total = 0;
        for (let i = 0; i < conveyor.path.length - 1; i++) {
            const [ax, az] = conveyor.path[i];
            const [bx, bz] = conveyor.path[i + 1];
            const length = Math.hypot(bx - ax, bz - az);
            if (length < 0.01) continue;
            const angle = Math.atan2(bz - az, bx - ax);
            const x = (ax + bx) / 2;
            const z = (az + bz) / 2;
            const w = conveyor.width;
            segments.push({ ax, az, angle, length });
            total += length;
            belt.push({ at: [x, 0.82, z], size: [length, 0.1, w * 0.88], yaw: -angle });
            for (const side of [-1, 1]) {
                const d = side * (w / 2 - 0.035);
                steel.push({ at: [x - Math.sin(angle) * d, 0.77, z + Math.cos(angle) * d], size: [length, 0.24, 0.06], yaw: -angle });
                steel.push({ at: [x - Math.sin(angle) * d, 1.0, z + Math.cos(angle) * d], size: [length, 0.055, 0.045], yaw: -angle });
            }
            const supportCount = Math.max(2, Math.ceil(length / 3.5));
            for (let s = 0; s < supportCount; s++) {
                const dist = (length * (s + 0.5)) / supportCount;
                const sx = ax + Math.cos(angle) * dist;
                const sz = az + Math.sin(angle) * dist;
                for (const side of [-1, 1]) {
                    legs.push({ at: [sx - Math.sin(angle) * side * w * 0.38, 0.38, sz + Math.cos(angle) * side * w * 0.38], size: [0.1, 0.76, 0.1], yaw: -angle });
                    legs.push({ at: [sx - Math.sin(angle) * side * w * 0.38, 0.035, sz + Math.cos(angle) * side * w * 0.38], size: [0.3, 0.07, 0.22], yaw: -angle });
                }
                legs.push({ at: [sx, 0.24, sz], size: [0.1, 0.09, w * 0.8], yaw: -angle });
            }
            if (!lite) {
                const count = Math.min(44, Math.ceil(length / 0.85));
                for (let r = 0; r < count; r++) {
                    const dist = (length * (r + 0.5)) / count;
                    rollers.push({ at: [ax + Math.cos(angle) * dist, 0.877, az + Math.sin(angle) * dist], size: [0.035, 0.015, w * 0.82], yaw: -angle });
                }
            }
            const inset = Math.min(0.25, length / 3);
            indicators.push({ at: [ax + Math.cos(angle) * inset, 0.92, az + Math.sin(angle) * inset], size: [0.09, 0.045, w * 0.72], yaw: -angle });
        }
        return { segments, total, belt, steel, legs, rollers, indicators };
    }, [conveyor, lite]);

    const beltMaps = useMemo(
        () =>
            geom.segments.map(seg => {
                const m = beltTexture.clone();
                m.repeat.set(seg.length, 2);
                return m;
            }),
        [geom, beltTexture],
    );
    useEffect(() => () => beltMaps.forEach(m => m.dispose()), [beltMaps]);

    useFrame((_, dt) => {
        if (paused || reduced || stopped) return;
        const step = Math.min(dt, 0.08) * beltSpeed * (conveyor.direction === 'REVERSE' ? -1 : 1);
        for (const map of beltMaps) {
            map.offset.x = (map.offset.x - step) % 1;
        }
    });

    if (!geom.total) return null;
    const indicatorColor = stopped ? '#f43f5e' : '#34d399';
    const beltTint = selected ? '#5ca4b3' : stopped ? '#6e2835' : '#34434a';
    const start = conveyor.path[0];

    return (
        <group>
            {geom.belt.map((part, idx) => (
                <mesh key={idx} position={part.at} scale={part.size} rotation-y={part.yaw ?? 0} receiveShadow>
                    <boxGeometry />
                    <meshStandardMaterial map={beltMaps[idx]} color={beltTint} metalness={0.22} roughness={0.66} />
                </mesh>
            ))}
            <FixtureParts parts={geom.steel} color={conveyor.role === 'perimeter' ? '#d2ae68' : '#94a7ae'} metalness={0.75} castShadow={!lite} />
            <FixtureParts parts={geom.legs} color="#405761" metalness={0.65} castShadow={!lite} />
            <FixtureParts parts={geom.rollers} color="#697e89" metalness={0.7} castShadow={false} />
            <FixtureParts parts={geom.indicators} color={indicatorColor} emissive />
            {!lite && (
                <group position={[start[0], 0, start[1]]} rotation-y={-geom.segments[0].angle}>
                    <mesh position={[Math.min(0.65, geom.total / 2), 0.56, conveyor.width * 0.28]} castShadow>
                        <boxGeometry args={[0.38, 0.26, 0.3]} />
                        <meshStandardMaterial color="#436c7e" metalness={0.65} roughness={0.4} />
                    </mesh>
                    {(conveyor.id.startsWith('IND-') || conveyor.id.startsWith('EXIT-')) && (
                        <group position-x={Math.min(0.6, geom.total / 2)}>
                            {[-1, 1].map(side => (
                                <mesh key={side} position={[0, 1.28, side * conveyor.width * 0.46]}>
                                    <boxGeometry args={[0.065, 0.85, 0.06]} />
                                    <meshStandardMaterial color="#e2b760" metalness={0.4} />
                                </mesh>
                            ))}
                            <mesh position={[0, 1.72, 0]}>
                                <boxGeometry args={[0.09, 0.08, conveyor.width]} />
                                <meshStandardMaterial color="#d8ae5d" metalness={0.4} />
                            </mesh>
                            <mesh position={[0, 1.66, 0]}>
                                <boxGeometry args={[0.12, 0.05, 0.22]} />
                                <meshStandardMaterial color="#293a47" />
                            </mesh>
                            <mesh position={[0, 1.62, 0]}>
                                <boxGeometry args={[0.035, 0.008, conveyor.width * 0.75]} />
                                <meshBasicMaterial color={stopped ? '#f43f5e' : '#2dd4bf'} transparent opacity={0.78} />
                            </mesh>
                        </group>
                    )}
                </group>
            )}
        </group>
    );
});

function FloorArea({ rect, color, opacity = 0.11, slots = 0 }: { rect: Rect; color: string; opacity?: number; slots?: number }) {
    const [x0, z0, x1, z1] = rect;
    const outline = useMemo(() => {
        const lines: THREE.Vector3[] = [];
        const add = (ax: number, az: number, bx: number, bz: number) =>
            lines.push(new THREE.Vector3(ax, 0.025, az), new THREE.Vector3(bx, 0.025, bz));
        add(x0, z0, x1, z0);
        add(x1, z0, x1, z1);
        add(x1, z1, x0, z1);
        add(x0, z1, x0, z0);
        for (let i = 1; i < slots; i++) {
            const x = x0 + ((x1 - x0) * i) / slots;
            add(x, z0, x, z1);
        }
        return new THREE.BufferGeometry().setFromPoints(lines);
    }, [x0, z0, x1, z1, slots]);
    useEffect(() => () => outline.dispose(), [outline]);
    return (
        <group>
            <mesh position={[(x0 + x1) / 2, 0.014, (z0 + z1) / 2]} rotation-x={-Math.PI / 2}>
                <planeGeometry args={[x1 - x0, z1 - z0]} />
                <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
            </mesh>
            <lineSegments geometry={outline}>
                <lineBasicMaterial color={color} transparent opacity={0.55} />
            </lineSegments>
        </group>
    );
}

function Walkway({ polygon }: { polygon: P2[] }) {
    const geometry = useMemo(() => {
        const shape = new THREE.Shape(polygon.map(([x, z]) => new THREE.Vector2(x, -z)));
        return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
    }, [polygon]);
    const outline = useMemo(
        () => new THREE.BufferGeometry().setFromPoints([...polygon, polygon[0]].map(([x, z]) => new THREE.Vector3(x, 0.02, z))),
        [polygon],
    );
    useEffect(() => () => { geometry.dispose(); outline.dispose(); }, [geometry, outline]);
    return (
        <group>
            <mesh geometry={geometry} position={[0, 0.012, 0]}>
                <meshBasicMaterial color="#eed081" transparent opacity={0.08} depthWrite={false} side={THREE.DoubleSide} />
            </mesh>
            <lineLoop geometry={outline}>
                <lineBasicMaterial color="#e2bd60" transparent opacity={0.62} />
            </lineLoop>
        </group>
    );
}

export const LargeResearchWarehouse = memo(function LargeResearchWarehouse({
    state,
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
    layers: SceneLayers;
    selection: Selection | null;
    orderId: string | null;
    quality: RenderQuality;
    cutaway: boolean;
    insideCamera: boolean;
    paused: boolean;
    reduced: boolean;
    showHeatmap: boolean;
    heatmapCells: ResearchHeatmapCell[];
}) {
    const lite = quality === 'low';

    // Static industrial workbench geometry for all real layout stations (SORT-01..05, PACK-01..05)
    const benchParts = useMemo(() => {
        const steel: Part[] = [];
        const worktops: Part[] = [];
        const cabinets: Part[] = [];
        const screens: Part[] = [];
        for (const station of layout.stations) {
            const [x0, z0, x1, z1] = station.rect;
            const width = x1 - x0;
            const depth = z1 - z0;
            const count = Math.max(1, Math.floor(width / 4));
            const bw = Math.min(2.7, width / count - 0.4);
            const bd = Math.min(1.3, depth - 0.4);
            if (bw <= 0 || bd <= 0) continue;
            for (let i = 0; i < count; i++) {
                const x = x0 + (width * (i + 0.5)) / count;
                const z = (z0 + z1) / 2;
                worktops.push({ at: [x, 1, z], size: [bw, 0.12, bd] });
                cabinets.push({ at: [x, 0.42, z], size: [bw * 0.72, 0.65, bd * 0.84] });
                for (const side of [-1, 1]) {
                    steel.push({ at: [x + side * bw * 0.42, 0.48, z], size: [0.1, 0.96, bd * 0.8] });
                    if (!lite) steel.push({ at: [x + side * bw * 0.42, 1.62, z + bd * 0.37], size: [0.05, 1.15, 0.05] });
                }
                if (!lite) {
                    steel.push({ at: [x, 2.17, z + bd * 0.37], size: [bw * 0.88, 0.05, 0.15] });
                    worktops.push({ at: [x, 2.14, z + bd * 0.37], size: [bw * 0.72, 0.025, 0.09] });
                    screens.push({ at: [x - bw * 0.3, 1.33, z + bd * 0.22], size: [Math.min(0.43, bw * 0.2), 0.33, 0.06] });
                }
            }
        }
        return { steel, worktops, cabinets, screens };
    }, [lite]);

    const zoneObsById = useMemo(() => new Map(state.zones.map(z => [z.id, z])), [state.zones]);
    const occupiedChargerIds = useMemo(() => {
        if (state.topology?.charging_bays) {
            return new Set(Object.keys(state.topology.charging_bays));
        }
        // Fallback for benchmark_4zone projection mode (unique bay per charging robot, no modulo wrap)
        const occupied = new Set<string>();
        let nextBay = 0;
        for (const r of state.robots) {
            if (r.state === 'CHARGING' && nextBay < layout.charging_stations.length) {
                occupied.add(layout.charging_stations[nextBay].id);
                nextBay += 1;
            }
        }
        return occupied;
    }, [state.topology, state.robots]);

    const occupiedConsSlotIds = useMemo(
        () => new Set(Object.values(state.consolidation.slot_map ?? {})),
        [state.consolidation.slot_map],
    );

    const futureReservations = useMemo(() => {
        const currentTime = state.time_s;
        return state.reservations
            .filter(res => res.entry_s >= currentTime)
            .slice(0, 12);
    }, [state.reservations, state.time_s]);

    const busyPackCount = state.packing.filter(p => p.order_id != null).length;
    const failedPackCount = state.packing.filter(p => p.failed_until_s != null).length;

    return (
        <group>
            {/* 1. REAL 180x120x14m Warehouse Building Shell (Walls, Concrete Floor, Zone 1-4 Floor Banners, Docks) */}
            <WarehouseShell
                lite={lite}
                cutaway={cutaway && !insideCamera}
                ceiling={insideCamera}
                zoneOverrides={WAREHOUSE_SHELL_ZONE_OVERRIDES}
            />

            {/* 2. ALL 247 REAL Five-Level Industrial Pallet Racks (with automatic LOD) */}
            {layers.racks && <RackInstances castShadow={!lite} floor={1} />}

            {/* 3. Overhead Structural Steel Trusses, High-Bay LEDs & Floor Markings (zero legacy useStore) */}
            <IndustrialDetails lite={lite} overhead={!cutaway || insideCamera} showSigns={false} />

            {/* 4. REAL 24-Segment Perimeter & Induction/Exit Conveyor Network driven by Python belt state */}
            <Selectable target={{ kind: 'belt', id: 'BELT' }}>
                {layout.conveyors.map(conveyor => (
                    <ResearchConveyorSegment
                        key={conveyor.id}
                        conveyor={conveyor}
                        stopped={state.belt.stopped}
                        beltSpeed={state.config.belt_speed_mps}
                        selected={selection?.kind === 'belt'}
                        paused={paused}
                        reduced={reduced}
                        lite={lite}
                    />
                ))}
            </Selectable>

            {/* 5. REAL Industrial Workbenches (SORT-01..05 Consolidation + PACK-01..05 Packing) */}
            <FixtureParts parts={benchParts.steel} color="#506670" metalness={0.65} castShadow={!lite} />
            <FixtureParts parts={benchParts.worktops} color="#b8c5c4" metalness={0.45} castShadow={!lite} />
            <FixtureParts parts={benchParts.cabinets} color="#365564" metalness={0.35} castShadow={!lite} />
            <FixtureParts parts={benchParts.screens} color="#5eead4" emissive />

            {layout.stations.map(st => (
                <FloorArea
                    key={st.id}
                    rect={st.rect}
                    color={st.kind === 'PACKING' ? '#38bdf8' : '#2dd4bf'}
                    opacity={0.1}
                />
            ))}

            {/* 6. Authoritative Consolidation (SORT-01..05) Slots & Live Tag */}
            <Selectable target={{ kind: 'consolidation', id: 'CONSOLIDATION' }}>
                <mesh position={[44.5, 0.04, 104.5]} rotation-x={-Math.PI / 2}>
                    <planeGeometry args={[82, 7.5]} />
                    <meshBasicMaterial
                        color={selection?.kind === 'consolidation' ? palette.selection : '#14b8a6'}
                        transparent
                        opacity={selection?.kind === 'consolidation' ? 0.22 : 0.05}
                        depthWrite={false}
                    />
                </mesh>
                {state.topology?.consolidation_slots_coords
                    ? Object.entries(state.topology.consolidation_slots_coords)
                          .slice(0, state.consolidation.capacity_slots)
                          .map(([slotId, pos]) => {
                              const occupied = occupiedConsSlotIds.has(slotId);
                              return (
                                  <Block
                                      key={slotId}
                                      at={[pos[0], pos[1], pos[2]]}
                                      size={[1.0, 0.14, 0.9]}
                                      color={occupied ? '#14b8a6' : '#334c5a'}
                                      shadow={false}
                                  />
                              );
                          })
                    : Array.from({ length: state.consolidation.capacity_slots }, (_, i) => {
                          const pos = largeConsolidationSlot(i, state);
                          const reserved = i < state.consolidation.reserved_slots;
                          return (
                              <Block
                                  key={i}
                                  at={[pos[0], 1.12, pos[2]]}
                                  size={[1.0, 0.14, 0.9]}
                                  color={reserved ? '#14b8a6' : '#334c5a'}
                                  shadow={false}
                              />
                          );
                      })}
                {layers.labels && (
                    <SceneLabel
                        at={[44, 5.8, 104]}
                        target={{ kind: 'consolidation', id: 'CONSOLIDATION' }}
                        active={selection?.kind === 'consolidation'}
                    >
                        <b>Consolidation · SORT-01..05</b>
                        <span>{state.consolidation.reserved_slots}/{state.consolidation.capacity_slots} yuva</span>
                    </SceneLabel>
                )}
            </Selectable>

            {/* 7. Authoritative Packing Stations (P1..P5 mapped 1-to-1 onto real PACK-01..05 benches) */}
            {state.packing.map((st, idx) => {
                const pos = largePackingPosition(idx, state);
                const failed = st.failed_until_s != null;
                const busy = st.order_id != null;
                const sel = (selection?.kind === 'packing' && selection.id === st.id) || (!!orderId && st.order_id === orderId);
                const statusColor = failed ? '#f43f5e' : busy ? '#10b981' : '#64748b';
                return (
                    <Selectable key={st.id} target={{ kind: 'packing', id: st.id }}>
                        <group position={[pos[0], 0, pos[2]]}>
                            {/* Status stack-light mast above real workbench */}
                            <mesh position={[4.2, 2.2, 0]} castShadow={!lite}>
                                <cylinderGeometry args={[0.09, 0.12, 4.4, 8]} />
                                <meshStandardMaterial color="#334155" metalness={0.65} roughness={0.4} />
                            </mesh>
                            <mesh position={[4.2, 4.55, 0]}>
                                <cylinderGeometry args={[0.26, 0.26, 0.55, 12]} />
                                <meshBasicMaterial color={statusColor} />
                            </mesh>
                            {sel && (
                                <mesh position={[0, 0.08, 0]} rotation-x={-Math.PI / 2}>
                                    <planeGeometry args={[12.5, 6.2]} />
                                    <meshBasicMaterial color={palette.selection} transparent opacity={0.25} depthWrite={false} />
                                </mesh>
                            )}
                            {busy && (
                                <Block
                                    at={[0, 1.38, 0]}
                                    size={[1.45, 0.65, 1.1]}
                                    color={sel ? palette.selection : palette.carton}
                                    shadow={!lite}
                                />
                            )}
                        </group>
                    </Selectable>
                );
            })}
            {layers.labels && (
                <SceneLabel
                    at={[136, 5.8, 104]}
                    target={{ kind: 'packing', id: state.packing[0]?.id ?? 'P1' }}
                    active={selection?.kind === 'packing'}
                >
                    <b>Packing · PACK-01..05</b>
                    <span>{busyPackCount}/{state.packing.length} aktif{failedPackCount ? ` · ${failedPackCount} arıza` : ''}</span>
                </SceneLabel>
            )}

            {/* 8. Completed Packages Stacked at Real Outbound Docks (OUTBOUND-1 / OUTBOUND-2) */}
            {state.packages.slice(-24).map((pkg, idx) => {
                const absIdx = Math.max(0, state.packages.length - 24) + idx;
                const pos = largeDispatchSlot(absIdx, state);
                const sel = orderId === pkg.order_id;
                return (
                    <Selectable key={pkg.id} target={{ kind: 'order', id: pkg.order_id }}>
                        <Block
                            at={pos}
                            size={[1.25, 0.85, 1.05]}
                            color={sel ? palette.selection : '#d99b43'}
                            shadow={!lite}
                        />
                    </Selectable>
                );
            })}
            {layers.labels && (
                <SceneLabel
                    at={[136, 5.8, 6.5]}
                    target={{ kind: 'dispatch', id: 'DISPATCH' }}
                    active={selection?.kind === 'dispatch'}
                >
                    <b>Outbound · Docks</b>
                    <span>{state.packages.length} paket tamamlandı</span>
                </SceneLabel>
            )}

            {/* 9. ALL 16 Real Charging Stations (CHG-01..12, CHG-ZA..ZD) with exclusive bay ownership */}
            {layout.charging_stations.map(charger => {
                const [x, , z] = charger.position;
                const occupied = occupiedChargerIds.has(charger.id);
                return (
                    <group key={charger.id} position={[x, 0, z]} rotation-y={charger.heading}>
                        <mesh position={[0, 0.59, 0]} castShadow={!lite}>
                            <boxGeometry args={[0.7, 1.18, 0.38]} />
                            <meshStandardMaterial color="#3f5965" metalness={0.55} roughness={0.5} />
                        </mesh>
                        <mesh position={[0, 0.85, 0.195]}>
                            <planeGeometry args={[0.38, 0.19]} />
                            <meshBasicMaterial color={occupied ? '#38bdf8' : '#78c4a4'} />
                        </mesh>
                        <mesh position={[0, 0.1, 0.09]}>
                            <boxGeometry args={[0.78, 0.14, 0.58]} />
                            <meshStandardMaterial color="#354954" metalness={0.65} roughness={0.55} />
                        </mesh>
                    </group>
                );
            })}

            {/* 10. Real Walkways, Parking & Restricted Safety Markings */}
            {layout.parking.map(pk => (
                <FloorArea key={pk.id} rect={pk.rect} color="#b5c5c8" slots={pk.slots} opacity={0.055} />
            ))}
            {layout.restricted_areas.map(area => (
                <FloorArea key={area.id} rect={area.rect} color="#d1966e" opacity={0.11} />
            ))}
            {layout.walkways
                .filter(w => w.polygon.length >= 3)
                .map(w => (
                    <Walkway key={w.id} polygon={w.polygon} />
                ))}

            {/* 11. CLEAR FULL-WAREHOUSE ZONE 1 / ZONE 2 / ZONE 3 / ZONE 4 OVERLAYS & QUADRANT TAGS */}
            {state.config.zones.map((zCfg, idx) => {
                const binding = getZoneBinding(zCfg.id, idx);
                const obs = zoneObsById.get(zCfg.id);
                const robots = state.robots.filter(r => r.zone_id === zCfg.id);
                const activeCount = robots.filter(r => !['IDLE', 'FAILED', 'CHARGING'].includes(r.state)).length;
                const failedCount = robots.filter(r => r.state === 'FAILED').length;
                const claims = obs?.local_claims ?? 0;
                const fullBuffer = zCfg.buffer_slots > 0 && claims >= zCfg.buffer_slots;
                const sel = selection?.kind === 'zone' && selection.id === zCfg.id;
                const { x0, x1, z0, z1, cx, cz, width, depth } = binding.bounds;

                const borderPoints: [number, number, number][] = [
                    [x0, 0.16, z0],
                    [x1, 0.16, z0],
                    [x1, 0.16, z1],
                    [x0, 0.16, z1],
                    [x0, 0.16, z0],
                ];
                const tintColor = failedCount > 0 ? '#f43f5e' : sel ? '#f8fafc' : binding.color;
                const tintOpacity = failedCount > 0 ? 0.18 : sel ? 0.16 : fullBuffer ? 0.14 : 0.06;

                // Corner tag placed cleanly near the outer quadrant corner for instant Zone 1..4 readability
                const tagX = binding.side === 'west' ? x0 + 11 : x1 - 11;
                const tagZ = z0 + 5.5;

                return (
                    <group key={zCfg.id}>
                        <Selectable target={{ kind: 'zone', id: zCfg.id }}>
                            <mesh position={[cx, 0.03, cz]} rotation-x={-Math.PI / 2}>
                                <planeGeometry args={[width, depth]} />
                                <meshBasicMaterial color={tintColor} transparent opacity={tintOpacity} depthWrite={false} />
                            </mesh>
                        </Selectable>
                        <Line
                            points={borderPoints}
                            color={failedCount > 0 ? '#fb7185' : sel ? '#ffffff' : binding.color}
                            lineWidth={sel || failedCount > 0 ? 3.2 : 2.1}
                            transparent
                            opacity={0.92}
                        />
                        {layers.labels && (
                            <SceneLabel
                                at={[tagX, 8.2, tagZ]}
                                target={{ kind: 'zone', id: zCfg.id }}
                                active={sel}
                            >
                                <b style={{ color: binding.color }}>{binding.displayName} ({zCfg.id})</b>
                                <span>
                                    {activeCount}/{robots.length} robot · {claims}/{zCfg.buffer_slots}
                                    {failedCount > 0 ? ` · ${failedCount} arıza` : ''}
                                </span>
                            </SceneLabel>
                        )}
                    </group>
                );
            })}

            {/* 12. Timed Future Belt Merge Reservations projected onto real IND-A..D perimeter portals */}
            {layers.reservations && (() => {
                const perZoneCount: Record<string, number> = {};
                return futureReservations.map(res => {
                    const binding = LARGE_ZONE_BINDINGS.find(b => b.researchZoneId === res.zone_id) ?? LARGE_ZONE_BINDINGS[0];
                    const [mx, my, mz] = binding.mergeWorldPoint;
                    const zIdx = perZoneCount[res.zone_id] ?? 0;
                    perZoneCount[res.zone_id] = zIdx + 1;
                    const col = zIdx % 3;
                    const tier = Math.floor(zIdx / 3);
                    const offsetY = my + 1.1 + col * 0.65;
                    const offsetZ = mz + (tier === 0 ? 0 : (tier % 2 === 1 ? 1 : -1) * Math.ceil(tier / 2) * 1.35);
                    return (
                        <group key={`${res.task_id}-${res.entry_s}`} position={[mx, offsetY, offsetZ]}>
                            <mesh>
                                <boxGeometry args={[1.15, 0.42, 1.15]} />
                                <meshBasicMaterial color={binding.color} wireframe />
                            </mesh>
                        </group>
                    );
                });
            })()}

            {/* 13. Optional 3D Authoritative Utilization Heatmap Layer over the Full 180x120m Hall */}
            {showHeatmap &&
                heatmapCells.map(cell => {
                    const hue = Math.round((1 - cell.intensity) * 165);
                    return (
                        <mesh
                            key={cell.id}
                            position={[cell.x, 0.12, cell.z]}
                            rotation-x={-Math.PI / 2}
                        >
                            <planeGeometry args={[cell.width, cell.depth]} />
                            <meshBasicMaterial
                                color={`hsl(${hue}, 84%, 52%)`}
                                transparent
                                opacity={0.18 + cell.intensity * 0.34}
                                depthWrite={false}
                            />
                        </mesh>
                    );
                })}
        </group>
    );
});
