/**
 * Authoritative 2D Large-Warehouse Plan, Utilization Heatmap & Interactive Mini-Map.
 * Renders the REAL 180 x 120 m warehouse (247 racks, 24 perimeter/induction/exit conveyors,
 * Zone 1..Zone 4 quadrants, SORT-01..05, PACK-01..05, OUTBOUND-1/2, CHG-01..16)
 * strictly from Python ResearchSnapshot (zero legacy state).
 */
import { memo } from 'react';
import type { ResearchSnapshot } from '../../../../../../packages/contracts/research';
import { layout } from '../../../state/store';
import { useResearch } from '../../../state/research';
import { walkInput, type WalkAction } from '../../scene/walking';
import {
    LARGE_DEPTH,
    LARGE_SITE,
    LARGE_WIDTH,
    getZoneBinding,
    largeConsolidationSlot,
    largePackingPosition,
    mapCarrierToLargeWarehouse,
    mapRobotToLargeWarehouse,
    type ResearchHeatmapCell,
} from './researchWarehouseAdapter';

function robotColor(state: string): string {
    if (state === 'FAILED') return '#f43f5e';
    if (state === 'CHARGING') return '#38bdf8';
    if (state === 'IDLE') return '#94a3b8';
    return '#14b8a6';
}

export const Research2DMapView = memo(function Research2DMapView({
    state,
    heatmapCells,
    showHeatmap,
    compact = false,
}: {
    state: ResearchSnapshot;
    heatmapCells: ResearchHeatmapCell[];
    showHeatmap: boolean;
    compact?: boolean;
}) {
    const selection = useResearch(s => s.selection);
    const walkPose = useResearch(s => s.walkPose);
    const mode = useResearch(s => s.camera.mode);
    const pad = 4;
    const vb = `${LARGE_SITE.x0 - pad} ${LARGE_SITE.z0 - pad} ${LARGE_SITE.width + pad * 2} ${LARGE_SITE.depth + pad * 2}`;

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
            aria-label={compact ? 'Canlı büyük depo mini haritası' : 'Yetkili 2B büyük depo planı ve yoğunluk görünümü'}
            onClick={handleMapClick}
        >
            {/* Full 180x120m Warehouse Hall Footprint */}
            <rect
                x={0}
                y={0}
                width={LARGE_WIDTH}
                height={LARGE_DEPTH}
                rx={1.5}
                fill="#14232d"
                stroke="#4d6775"
                strokeWidth={0.9}
            />

            {/* Full-Scale Quadrants: Zone 1 (Z1) .. Zone 4 (Z4) Backgrounds & Borders */}
            {state.config.zones.map((z, idx) => {
                const binding = getZoneBinding(z.id, idx);
                const { x0, z0, width, depth } = binding.bounds;
                const sel = selection?.kind === 'zone' && selection.id === z.id;
                return (
                    <rect
                        key={z.id}
                        x={x0}
                        y={z0}
                        width={width}
                        height={depth}
                        rx={1}
                        fill={binding.color}
                        fillOpacity={sel ? 0.28 : 0.11}
                        stroke={sel ? '#f8fafc' : binding.color}
                        strokeWidth={sel ? 1.1 : 0.65}
                        style={{ cursor: 'pointer' }}
                        onClick={ev => {
                            ev.stopPropagation();
                            useResearch.getState().select({ kind: 'zone', id: z.id });
                        }}
                    />
                );
            })}

            {/* ALL 247 Real Five-Level Industrial Pallet Racks */}
            {layout.racks.map(r => (
                <rect
                    key={r.id}
                    x={r.position[0]}
                    y={r.position[2]}
                    width={r.size[0]}
                    height={r.size[2]}
                    fill="#3c5563"
                    stroke="#5f7e8e"
                    strokeWidth={0.22}
                />
            ))}

            {/* Crisp Zone 1..4 Foreground Header Badges (never obscured by racks) */}
            {state.config.zones.map((z, idx) => {
                const binding = getZoneBinding(z.id, idx);
                const { z0, cx } = binding.bounds;
                const label = compact ? `${binding.displayName} (${z.id})` : `${binding.displayName} · ${z.id} (${binding.layoutZoneId})`;
                const pillW = compact ? 38 : 54;
                const pillH = compact ? 8.2 : 6.4;
                return (
                    <g
                        key={`lbl-${z.id}`}
                        style={{ cursor: 'pointer' }}
                        onClick={ev => {
                            ev.stopPropagation();
                            useResearch.getState().select({ kind: 'zone', id: z.id });
                        }}
                    >
                        <rect
                            x={cx - pillW / 2}
                            y={z0 + 1.2}
                            width={pillW}
                            height={pillH}
                            rx={1.5}
                            fill="#0f1f29"
                            fillOpacity={0.9}
                            stroke={binding.color}
                            strokeWidth={0.55}
                        />
                        <text
                            x={cx}
                            y={z0 + 1.2 + pillH * 0.72}
                            textAnchor="middle"
                            fontSize={compact ? 5.2 : 3.9}
                            fontWeight={800}
                            fill="#f8fafc"
                        >
                            {label}
                        </text>
                    </g>
                );
            })}

            {/* Authoritative Utilization Heatmap Layer */}
            {showHeatmap &&
                heatmapCells.map(cell => {
                    const hue = Math.round((1 - cell.intensity) * 165);
                    return (
                        <g key={cell.id}>
                            <rect
                                x={cell.x - cell.width / 2}
                                y={cell.z - cell.depth / 2}
                                width={cell.width}
                                height={cell.depth}
                                rx={1.2}
                                fill={`hsl(${hue}, 82%, 52%)`}
                                fillOpacity={0.24 + cell.intensity * 0.42}
                                stroke={`hsl(${hue}, 82%, 62%)`}
                                strokeWidth={0.6}
                            >
                                <title>{`${cell.label}: ${cell.metricText} (${Math.round(cell.intensity * 100)}%)`}</title>
                            </rect>
                            {!compact && (
                                <text
                                    x={cell.x}
                                    y={cell.z + 1.5}
                                    textAnchor="middle"
                                    fontSize={4.8}
                                    fontWeight={800}
                                    fill="#ffffff"
                                >
                                    {`${cell.label} · ${Math.round(cell.intensity * 100)}%`}
                                </text>
                            )}
                        </g>
                    );
                })}

            {/* ALL 24 Real Perimeter & Induction/Exit Conveyors */}
            <g
                style={{ cursor: 'pointer' }}
                onClick={ev => {
                    ev.stopPropagation();
                    useResearch.getState().select({ kind: 'belt', id: 'BELT' });
                }}
            >
                {layout.conveyors.map(conv => (
                    <polyline
                        key={conv.id}
                        points={conv.path.map(([x, z]) => `${x},${z}`).join(' ')}
                        fill="none"
                        stroke={state.belt.stopped ? '#fb7185' : conv.role === 'perimeter' ? '#d2ae68' : '#38bdf8'}
                        strokeWidth={conv.role === 'perimeter' ? 1.8 : 1.3}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                ))}
            </g>

            {/* Consolidation (SORT-01..05) Area */}
            <g
                style={{ cursor: 'pointer' }}
                onClick={ev => {
                    ev.stopPropagation();
                    useResearch.getState().select({ kind: 'consolidation', id: 'CONSOLIDATION' });
                }}
            >
                <rect x={3.5} y={101} width={82} height={7} rx={0.8} fill="#1d3944" stroke="#2dd4bf" strokeWidth={0.55} />
                {!compact && (
                    <text x={44.5} y={100} textAnchor="middle" fontSize={3.2} fontWeight={700} fill="#5eead4">
                        {`CONSOLIDATION · SORT-01..05 (${state.consolidation.reserved_slots}/${state.consolidation.capacity_slots})`}
                    </text>
                )}
                {state.topology?.consolidation_slots_coords
                    ? Object.entries(state.topology.consolidation_slots_coords)
                          .slice(0, state.consolidation.capacity_slots)
                          .map(([slotId, p]) => {
                              const occupied = Object.values(state.consolidation.slot_map ?? {}).includes(slotId);
                              return (
                                  <rect
                                      key={slotId}
                                      x={p[0] - 0.8}
                                      y={p[2] - 0.8}
                                      width={1.6}
                                      height={1.6}
                                      rx={0.25}
                                      fill={occupied ? '#14b8a6' : '#354e5a'}
                                  />
                              );
                          })
                    : Array.from({ length: state.consolidation.capacity_slots }, (_, i) => {
                          const p = largeConsolidationSlot(i, state);
                          return (
                              <rect
                                  key={i}
                                  x={p[0] - 0.8}
                                  y={p[2] - 0.8}
                                  width={1.6}
                                  height={1.6}
                                  rx={0.25}
                                  fill={i < state.consolidation.reserved_slots ? '#14b8a6' : '#354e5a'}
                              />
                          );
                      })}
            </g>

            {/* Packing Stations (P1..P5 mapped 1-to-1 onto real PACK-01..05) */}
            {state.packing.map((p, idx) => {
                const pos = largePackingPosition(idx, state);
                const fill = p.failed_until_s != null ? '#be123c' : p.order_id ? '#059669' : '#2d4755';
                return (
                    <g
                        key={p.id}
                        style={{ cursor: 'pointer' }}
                        onClick={ev => {
                            ev.stopPropagation();
                            useResearch.getState().select({ kind: 'packing', id: p.id });
                        }}
                    >
                        <rect x={pos[0] - 5.5} y={pos[2] - 2.6} width={11} height={5.2} rx={0.7} fill={fill} stroke="#94a3b8" strokeWidth={0.45} />
                        <text x={pos[0]} y={pos[2] + 1.1} textAnchor="middle" fontSize={3.1} fontWeight={700} fill="#f8fafc">
                            {p.physical_id ?? p.id}
                        </text>
                    </g>
                );
            })}

            {/* Outbound Dispatch Docks */}
            {layout.docks.map(dock => (
                <rect
                    key={dock.id}
                    x={dock.rect[0]}
                    y={dock.rect[1]}
                    width={dock.rect[2] - dock.rect[0]}
                    height={dock.rect[3] - dock.rect[1]}
                    rx={0.6}
                    fill={dock.kind === 'OUTBOUND' ? '#854d0e' : '#1e3a5f'}
                    fillOpacity={0.45}
                    stroke={dock.kind === 'OUTBOUND' ? '#f59e0b' : '#60a5fa'}
                    strokeWidth={0.45}
                />
            ))}

            {/* 16 Physical Charging Stations (highlighted by exclusive charging_bays ownership) */}
            {layout.charging_stations.map(ch => {
                const occupied = Boolean(state.topology?.charging_bays?.[ch.id]);
                return (
                    <rect
                        key={ch.id}
                        x={ch.position[0] - 1.1}
                        y={ch.position[2] - 0.7}
                        width={2.2}
                        height={1.4}
                        fill={occupied ? '#38bdf8' : '#335c67'}
                        fillOpacity={occupied ? 0.95 : 0.65}
                        stroke={occupied ? '#e0f2fe' : 'none'}
                        strokeWidth={occupied ? 0.35 : 0}
                    >
                        <title>{`${ch.id}${occupied ? ` · Şarjda: ${state.topology?.charging_bays?.[ch.id]}` : ' · Boş'}`}</title>
                    </rect>
                );
            })}

            {/* Live Research Carriers on Induction / Exterior Belt / Consolidation / Packing */}
            {state.carriers
                .filter(car => car.state !== 'CONSUMED')
                .map(car => {
                    const { position: [cx, , cz] } = mapCarrierToLargeWarehouse(car, state);
                    const sel = selection?.kind === 'carrier' && selection.id === car.id;
                    return (
                        <rect
                            key={car.id}
                            x={cx - 1.5}
                            y={cz - 1.2}
                            width={3.0}
                            height={2.4}
                            rx={0.4}
                            fill={sel ? '#f59e0b' : '#2dd4bf'}
                            stroke="#0f172a"
                            strokeWidth={0.35}
                            style={{ cursor: 'pointer' }}
                            onClick={ev => {
                                ev.stopPropagation();
                                useResearch.getState().select({ kind: 'carrier', id: car.id });
                            }}
                        >
                            <title>{`${car.id} (${car.order_id}) · ${car.state}`}</title>
                        </rect>
                    );
                })}

            {/* Authoritative Research Robots Mapped onto Real Open Aisles */}
            {state.robots.map(r => {
                const { position: [rx, , rz] } = mapRobotToLargeWarehouse(r, state);
                const sel = selection?.kind === 'robot' && selection.id === r.id;
                return (
                    <g
                        key={r.id}
                        style={{ cursor: 'pointer' }}
                        onClick={ev => {
                            ev.stopPropagation();
                            useResearch.getState().select({ kind: 'robot', id: r.id });
                        }}
                    >
                        <circle
                            cx={rx}
                            cy={rz}
                            r={sel ? 3.2 : 2.3}
                            fill={robotColor(r.state)}
                            stroke={sel ? '#ffffff' : '#0b1520'}
                            strokeWidth={sel ? 0.85 : 0.45}
                        >
                            <title>{`${r.id} · ${r.zone_id} · ${r.state}${r.task_id ? ` (${r.task_id})` : ''}`}</title>
                        </circle>
                        {!compact && (
                            <text x={rx} y={rz - 3.1} textAnchor="middle" fontSize={2.6} fontWeight={700} fill="#e2e8f0">
                                {r.id}
                            </text>
                        )}
                    </g>
                );
            })}

            {/* Walk Camera Marker */}
            {mode === 'walk' && walkPose && (
                <g transform={`translate(${walkPose.x} ${walkPose.z}) rotate(${(walkPose.yaw * 180) / Math.PI})`}>
                    <path d="M 0 0 L -7 -13 Q 0 -17 7 -13 Z" fill="#5eead4" fillOpacity={0.28} />
                    <circle r={2.5} fill="#0f172a" stroke="#5eead4" strokeWidth={0.85} />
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
