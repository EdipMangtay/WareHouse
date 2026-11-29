/**
 * Authoritative 2D Research Warehouse Plan, Utilization Heatmap & Interactive Mini-Map.
 * Renders strictly from Python ResearchSnapshot (zero legacy state).
 */
import { memo } from 'react';
import type { ResearchSnapshot } from '../../../../../../packages/contracts/research';
import { useResearch } from '../../../state/research';
import { walkInput, type WalkAction } from '../../scene/walking';
import type { AdaptedResearchWarehouse, ResearchHeatmapCell } from './researchWarehouseAdapter';
import { consolidationSlot, packingPosition } from './layout';
import { zoneColor } from './theme';

function robotColor(state: string): string {
    if (state === 'FAILED') return '#f43f5e';
    if (state === 'CHARGING') return '#38bdf8';
    if (state === 'IDLE') return '#94a3b8';
    return '#14b8a6';
}

export const Research2DMapView = memo(function Research2DMapView({
    state,
    adapted,
    heatmapCells,
    showHeatmap,
    compact = false,
}: {
    state: ResearchSnapshot;
    adapted: AdaptedResearchWarehouse;
    heatmapCells: ResearchHeatmapCell[];
    showHeatmap: boolean;
    compact?: boolean;
}) {
    const selection = useResearch(s => s.selection);
    const walkPose = useResearch(s => s.walkPose);
    const mode = useResearch(s => s.camera.mode);
    const { hall } = adapted;
    const pad = 3;
    const vb = `${hall.x0 - pad} ${hall.z0 - pad} ${hall.width + pad * 2} ${hall.depth + pad * 2}`;
    const c = state.config;

    const handleMapClick = (e: React.MouseEvent<SVGSVGElement>) => {
        if (mode !== 'walk') return;
        const svg = e.currentTarget;
        const ctm = svg.getScreenCTM();
        if (!ctm) return;
        const pt = svg.createSVGPoint();
        pt.x = e.clientX;
        pt.y = e.clientY;
        const w = pt.matrixTransform(ctm.inverse());
        useResearch.getState().setWalkPose({ x: w.x, z: w.y, yaw: walkPose?.yaw ?? 0 });
        useResearch.getState().setCameraMode('walk');
    };

    return (
        <svg
            className={compact ? 'wt-minimap-svg' : 'wt-map2d-svg'}
            viewBox={vb}
            role="img"
            aria-label={compact ? 'Canlı depo mini haritası' : 'Yetkili 2B depo planı ve yoğunluk görünümü'}
            onClick={handleMapClick}
        >
            {/* Hall Floor Envelope */}
            <rect
                x={hall.x0}
                y={hall.z0}
                width={hall.width}
                height={hall.depth}
                rx={1}
                fill="#14232d"
                stroke="#47606d"
                strokeWidth={0.45}
            />

            {/* Zones Z1..Zk */}
            {c.zones.map((z, idx) => {
                const center = z.entry_m + (z.robots - 1) * 0.75;
                const w = Math.max(8, z.robots * 1.5 + 3);
                const h = z.pick_distance_m + 5.6;
                const x = center - w / 2;
                const y = -4 - z.pick_distance_m / 2 - h / 2;
                const sel = selection?.kind === 'zone' && selection.id === z.id;
                return (
                    <g key={z.id} style={{ cursor: 'pointer' }} onClick={ev => { ev.stopPropagation(); useResearch.getState().select({ kind: 'zone', id: z.id }); }}>
                        <rect
                            x={x}
                            y={y}
                            width={w}
                            height={h}
                            rx={0.5}
                            fill={zoneColor(idx)}
                            fillOpacity={sel ? 0.34 : 0.14}
                            stroke={sel ? '#f8fafc' : zoneColor(idx)}
                            strokeWidth={sel ? 0.35 : 0.22}
                        />
                        <text x={center} y={y + 1.8} textAnchor="middle" fontSize={compact ? 2.1 : 1.7} fontWeight={700} fill="#e2e8f0">
                            {z.id}
                        </text>
                    </g>
                );
            })}

            {/* Industrial Pallet Racks */}
            {adapted.racks.map(r => (
                <rect
                    key={r.id}
                    x={r.position[0]}
                    y={r.position[2]}
                    width={r.size[0]}
                    height={r.size[2]}
                    fill="#4b6472"
                    stroke="#7592a0"
                    strokeWidth={0.14}
                />
            ))}

            {/* Authoritative Heatmap Cells */}
            {showHeatmap && heatmapCells.map(cell => {
                const hue = Math.round((1 - cell.intensity) * 165);
                return (
                    <g key={cell.id}>
                        <rect
                            x={cell.x - cell.width / 2}
                            y={cell.z - cell.depth / 2}
                            width={cell.width}
                            height={cell.depth}
                            rx={0.6}
                            fill={`hsl(${hue}, 82%, 52%)`}
                            fillOpacity={0.22 + cell.intensity * 0.4}
                            stroke={`hsl(${hue}, 82%, 62%)`}
                            strokeWidth={0.2}
                        >
                            <title>{`${cell.label}: ${cell.metricText} (${Math.round(cell.intensity * 100)}%)`}</title>
                        </rect>
                        {!compact && (
                            <text x={cell.x} y={cell.z + 0.5} textAnchor="middle" fontSize={1.35} fontWeight={700} fill="#ffffff">
                                {Math.round(cell.intensity * 100)}%
                            </text>
                        )}
                    </g>
                );
            })}

            {/* Shared Conveyor Track */}
            <rect
                x={-0.5}
                y={-0.7}
                width={c.belt_length_m + 1}
                height={1.4}
                rx={0.3}
                fill={state.belt.stopped ? '#9f1239' : '#334c5a'}
                stroke={state.belt.stopped ? '#fb7185' : '#80a6b3'}
                strokeWidth={0.25}
                style={{ cursor: 'pointer' }}
                onClick={ev => { ev.stopPropagation(); useResearch.getState().select({ kind: 'belt', id: 'BELT' }); }}
            />

            {/* Consolidation Area */}
            <rect
                x={c.belt_length_m + 0.8}
                y={-3.6}
                width={6.8}
                height={7.2}
                rx={0.5}
                fill="#223a46"
                stroke="#5eead4"
                strokeWidth={0.22}
                style={{ cursor: 'pointer' }}
                onClick={ev => { ev.stopPropagation(); useResearch.getState().select({ kind: 'consolidation', id: 'CONSOLIDATION' }); }}
            />
            {Array.from({ length: c.consolidation_slots }, (_, i) => {
                const p = consolidationSlot(state, i);
                return <rect key={i} x={p[0] - 0.42} y={p[2] - 0.42} width={0.84} height={0.84} rx={0.12} fill={i < state.consolidation.reserved_slots ? '#14b8a6' : '#354e5a'} />;
            })}

            {/* Packing Stations */}
            {state.packing.map((p, idx) => {
                const pos = packingPosition(state, idx);
                const fill = p.failed_until_s != null ? '#be123c' : p.order_id ? '#047857' : '#334c5a';
                return (
                    <g key={p.id} style={{ cursor: 'pointer' }} onClick={ev => { ev.stopPropagation(); useResearch.getState().select({ kind: 'packing', id: p.id }); }}>
                        <rect x={pos[0] - 1.5} y={pos[2] - 1.15} width={3.0} height={2.3} rx={0.35} fill={fill} stroke="#94a3b8" strokeWidth={0.2} />
                        <text x={pos[0]} y={pos[2] + 0.45} textAnchor="middle" fontSize={1.25} fontWeight={700} fill="#f8fafc">{p.id}</text>
                    </g>
                );
            })}

            {/* Live Carriers on Belt */}
            {state.carriers.filter(car => car.state === 'ON_BELT').map(car => (
                <rect
                    key={car.id}
                    x={car.position_m - c.carrier_length_m / 2}
                    y={-0.38}
                    width={Math.max(0.7, c.carrier_length_m)}
                    height={0.76}
                    rx={0.15}
                    fill={selection?.kind === 'carrier' && selection.id === car.id ? '#f59e0b' : '#2dd4bf'}
                    stroke="#0f172a"
                    strokeWidth={0.12}
                    style={{ cursor: 'pointer' }}
                    onClick={ev => { ev.stopPropagation(); useResearch.getState().select({ kind: 'carrier', id: car.id }); }}
                >
                    <title>{`${car.id} (${car.order_id}) @ ${car.position_m.toFixed(1)}m`}</title>
                </rect>
            ))}

            {/* Authoritative Robots */}
            {state.robots.map(r => {
                const sel = selection?.kind === 'robot' && selection.id === r.id;
                return (
                    <g key={r.id} style={{ cursor: 'pointer' }} onClick={ev => { ev.stopPropagation(); useResearch.getState().select({ kind: 'robot', id: r.id }); }}>
                        <circle
                            cx={r.position[0]}
                            cy={r.position[2]}
                            r={sel ? 1.15 : 0.85}
                            fill={robotColor(r.state)}
                            stroke={sel ? '#ffffff' : '#0b1520'}
                            strokeWidth={sel ? 0.35 : 0.2}
                        >
                            <title>{`${r.id} · ${r.state}${r.task_id ? ` (${r.task_id})` : ''}`}</title>
                        </circle>
                        {!compact && (
                            <text x={r.position[0]} y={r.position[2] - 1.25} textAnchor="middle" fontSize={1.05} fontWeight={600} fill="#e2e8f0">
                                {r.id}
                            </text>
                        )}
                    </g>
                );
            })}

            {/* Walk Camera Marker */}
            {mode === 'walk' && walkPose && (
                <g transform={`translate(${walkPose.x} ${walkPose.z}) rotate(${(walkPose.yaw * 180) / Math.PI})`}>
                    <path d="M 0 0 L -3.5 -6.5 Q 0 -8.5 3.5 -6.5 Z" fill="#5eead4" fillOpacity={0.25} />
                    <circle r={1.3} fill="#0f172a" stroke="#5eead4" strokeWidth={0.45} />
                </g>
            )}
        </svg>
    );
});

function WalkHoldBtn({ action, label, children }: { action: WalkAction; label: string; children: React.ReactNode }) {
    const release = () => walkInput.held.delete(action);
    return (
        <button
            type="button"
            aria-label={label}
            title={label}
            onPointerDown={e => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                walkInput.held.add(action);
            }}
            onPointerUp={release}
            onPointerCancel={release}
            onLostPointerCapture={release}
            onBlur={release}
        >
            {children}
        </button>
    );
}

export const ResearchWalkPad = memo(function ResearchWalkPad() {
    const walkPose = useResearch(s => s.walkPose);
    return (
        <div className="wt-walk-pad-box" aria-label="Serbest yürüyüş kontrolleri">
            <div className="wt-walk-coords wt-mono">
                <span>X {walkPose?.x.toFixed(1) ?? '—'} m</span>
                <span>Z {walkPose?.z.toFixed(1) ?? '—'} m</span>
                <span>{walkPose ? Math.round(((walkPose.yaw * 180) / Math.PI + 360) % 360) : 0}°</span>
            </div>
            <div className="wt-walk-pad" role="group" aria-label="Hareket tuşları">
                <WalkHoldBtn action="turnLeft" label="Sola dön">↶</WalkHoldBtn>
                <WalkHoldBtn action="forward" label="İleri yürü">↑</WalkHoldBtn>
                <WalkHoldBtn action="turnRight" label="Sağa dön">↷</WalkHoldBtn>
                <WalkHoldBtn action="left" label="Sola yürü">←</WalkHoldBtn>
                <WalkHoldBtn action="back" label="Geri yürü">↓</WalkHoldBtn>
                <WalkHoldBtn action="right" label="Sağa yürü">→</WalkHoldBtn>
            </div>
        </div>
    );
});
