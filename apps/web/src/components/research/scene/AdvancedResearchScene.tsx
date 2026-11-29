/**
 * Unified Full-Scale Large Warehouse 3D Research Viewport.
 *
 * Mounts ONLY the REAL 180 x 120 x 14 m industrial large warehouse (`LargeResearchWarehouse`
 * with 247 racks, 24 exterior/induction/exit conveyors, Zone 1..Zone 4 full quadrants,
 * SORT-01..05 consolidation, PACK-01..05 packing, 16 charging stations, and 4 dock doors)
 * directly driven by the authoritative Python ResearchSnapshot.
 *
 * The obsolete miniature 4-zone research diorama has been completely removed.
 */
import { Component, memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import type { ResearchSnapshot } from '../../../../../../packages/contracts/research';
import {
    useResearch,
    type RenderQuality,
    type ResearchCameraMode,
    type ResearchViewTab,
} from '../../../state/research';
import { fmt, relatedOrder, type SceneLayers } from '../presentation';
import { Icon } from '../Icon';
import { Actors } from './Actors';
import { IndustrialLightingAndEnv, LargeResearchWarehouse } from './LargeResearchWarehouse';
import {
    AdvancedCameraRig,
    ResearchExposureSync,
    ResearchPerfCounter,
    ResearchPostProcessing,
    type ResearchRenderStats,
} from './AdvancedCameraRig';
import { Research2DMapView, ResearchWalkPad } from './Research2DMapView';
import {
    LARGE_ZONE_BINDINGS,
    buildLargeResearchHeatmap,
    buildSceneParitySnapshot,
    getZoneBinding,
    type SceneParitySnapshot,
} from './researchWarehouseAdapter';

declare global {
    interface Window {
        __WARETWIN_RESEARCH_SCENE__?: SceneParitySnapshot;
    }
}

const CANVAS_GL = {
    antialias: true,
    powerPreference: 'high-performance' as const,
    toneMapping: THREE.ACESFilmicToneMapping,
};

const INITIAL_CAMERA = {
    position: [148, 128, 206] as [number, number, number],
    fov: 40,
    near: 0.2,
    far: 1800,
};

function useReducedMotion() {
    const [reduced, set] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    useEffect(() => {
        const m = window.matchMedia('(prefers-reduced-motion: reduce)');
        const change = () => set(m.matches);
        m.addEventListener('change', change);
        return () => m.removeEventListener('change', change);
    }, []);
    return reduced;
}

class SceneBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
    state = { error: false };
    static getDerivedStateFromError() {
        return { error: true };
    }
    render() {
        return this.state.error ? (
            <div className="wt-scene-fallback">
                <h2>3D görünüm açılamadı</h2>
                <p>WebGL desteğini kontrol edin. 2B plan, operasyon listeleri ve kontroller kullanılabilir.</p>
                <button onClick={() => this.setState({ error: false })}>3D görünümü yeniden dene</button>
            </div>
        ) : (
            this.props.children
        );
    }
}

const CAMERA_MODES: [ResearchCameraMode, string][] = [
    ['overview', 'Genel Orbit'],
    ['top', 'Üstten Plan'],
    ['isometric', 'İzometrik'],
    ['walk', 'İçeride Gez (WASD)'],
    ['follow', 'Robot Takip (3. Şahıs)'],
    ['first', 'Robot Gözü (1. Şahıs)'],
    ['cinematic', 'Sinematik'],
];

const VIEW_TABS: [ResearchViewTab, string][] = [
    ['3D', '3D Depo'],
    ['MAP', '2B Plan'],
    ['HEATMAP', 'Yoğunluk'],
];

export const AdvancedResearchScene = memo(function AdvancedResearchScene({
    state,
    paused,
    generation,
}: {
    state: ResearchSnapshot;
    paused: boolean;
    generation: number;
}) {
    const containerRef = useRef<HTMLElement>(null);
    const selection = useResearch(s => s.selection);
    const layers = useResearch(s => s.layers);
    const camera = useResearch(s => s.camera);
    const viewTab = useResearch(s => s.viewTab);
    const quality = useResearch(s => s.quality);
    const cutaway = useResearch(s => s.cutaway);
    const exposure = useResearch(s => s.exposure);
    const walkSpeed = useResearch(s => s.walkSpeed);
    const showMiniMap = useResearch(s => s.showMiniMap);
    const immersive = useResearch(s => s.immersive);

    const [showLayers, setShowLayers] = useState(false);
    const [showCamSettings, setShowCamSettings] = useState(false);
    const [showHeatmap3D, setShowHeatmap3D] = useState(false);
    const [fullscreen, setFullscreen] = useState(false);
    const [renderStats, setRenderStats] = useState<ResearchRenderStats>({ fps: 0, calls: 0, triangles: 0 });

    const reduced = useReducedMotion();
    const orderId = useMemo(() => relatedOrder(selection, state), [selection, state]);
    const heatmapCells = useMemo(() => buildLargeResearchHeatmap(state), [state]);
    const parity = useMemo(() => buildSceneParitySnapshot(state), [state]);

    // Publish exact backend-to-large-warehouse parity snapshot for live inspection & E2E verification
    useEffect(() => {
        window.__WARETWIN_RESEARCH_SCENE__ = parity;
        return () => {
            if (window.__WARETWIN_RESEARCH_SCENE__ === parity) {
                delete window.__WARETWIN_RESEARCH_SCENE__;
            }
        };
    }, [parity]);

    // Track browser Fullscreen state cleanly without disturbing simulation
    useEffect(() => {
        const onFs = () => setFullscreen(document.fullscreenElement === containerRef.current);
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !document.fullscreenElement && useResearch.getState().immersive) {
                useResearch.getState().setImmersive(false);
            }
        };
        document.addEventListener('fullscreenchange', onFs);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('fullscreenchange', onFs);
            document.removeEventListener('keydown', onKey);
        };
    }, []);

    async function toggleFullscreen() {
        try {
            if (document.fullscreenElement) {
                await document.exitFullscreen();
            } else if (containerRef.current?.requestFullscreen && document.fullscreenEnabled) {
                await containerRef.current.requestFullscreen();
            } else {
                useResearch.getState().setImmersive(!immersive);
            }
        } catch {
            useResearch.getState().setImmersive(!immersive);
        }
    }

    const dpr: [number, number] | number = quality === 'high' ? [1, 1.5] : quality === 'medium' ? [1, 1.25] : 1;
    const insideCamera = camera.mode === 'walk' || camera.mode === 'follow' || camera.mode === 'first';
    const focus = useResearch.getState().focus;
    const selectedRobotId = selection?.kind === 'robot' ? selection.id : camera.target?.kind === 'robot' ? camera.target.id : '';

    return (
        <section
            ref={containerRef}
            className={`wt-scene wt-advanced-scene ${immersive ? 'immersive' : ''} ${fullscreen ? 'fullscreen' : ''}`}
            aria-label="Birleşik büyük 3D araştırma deposu"
            data-testid="advanced-research-scene"
            data-scene-kind={parity.scene_kind}
            data-warehouse-profile={parity.warehouse_profile}
            data-coordinate-source={parity.coordinate_source}
            data-rack-count={parity.rack_count}
            data-parity-time={parity.time_s}
            data-parity-tick={parity.tick}
            data-parity-plan={parity.plan_version ?? ''}
            data-parity-robots={parity.robot_ids.join(',')}
            data-parity-belt-stopped={String(parity.belt_stopped)}
            data-parity-completed={parity.completed_orders}
        >
            {/* Unified Large-Warehouse Research Toolbar */}
            <div className="wt-scene-tools wt-adv-tools">
                <div className="wt-view-tabs" role="group" aria-label="Görünüm modu">
                    {VIEW_TABS.map(([id, label]) => (
                        <button
                            key={id}
                            type="button"
                            data-testid={`view-tab-${id}`}
                            className={viewTab === id ? 'active' : ''}
                            aria-pressed={viewTab === id}
                            onClick={() => useResearch.getState().setViewTab(id)}
                        >
                            {label}
                        </button>
                    ))}
                </div>

                <div className="wt-camera-buttons" aria-label="Gelişmiş kamera ve sahne kontrolleri">
                    <select
                        aria-label="Kamera modu"
                        data-testid="camera-mode-select"
                        value={camera.mode}
                        onChange={e => {
                            const next = e.target.value as ResearchCameraMode;
                            if ((next === 'follow' || next === 'first') && !selectedRobotId && state.robots[0]) {
                                useResearch.getState().select({ kind: 'robot', id: state.robots[0].id });
                                focus({ kind: 'robot', id: state.robots[0].id }, next);
                            } else {
                                useResearch.getState().setCameraMode(next);
                            }
                            if (viewTab !== '3D') useResearch.getState().setViewTab('3D');
                        }}
                    >
                        {CAMERA_MODES.map(([m, label]) => (
                            <option key={m} value={m}>{label}</option>
                        ))}
                    </select>

                    <select
                        aria-label="Robot takip et"
                        data-testid="robot-follow-select"
                        value={selectedRobotId}
                        onChange={e => {
                            const rid = e.target.value;
                            if (!rid) return;
                            useResearch.getState().select({ kind: 'robot', id: rid });
                            focus({ kind: 'robot', id: rid }, camera.mode === 'first' ? 'first' : 'follow');
                            if (viewTab !== '3D') useResearch.getState().setViewTab('3D');
                        }}
                    >
                        <option value="">Robot takip…</option>
                        {state.robots.map(r => (
                            <option key={r.id} value={r.id}>{r.id} ({r.zone_id} · {r.state})</option>
                        ))}
                    </select>

                    <select
                        aria-label="Kamera odağı"
                        value=""
                        onChange={e => {
                            const v = e.target.value;
                            if (v.startsWith('zone:')) focus({ kind: 'zone', id: v.slice(5) });
                            else if (v === 'belt') focus({ kind: 'belt', id: 'BELT' });
                            else if (v === 'consolidation') focus({ kind: 'consolidation', id: 'CONSOLIDATION' });
                            else if (v === 'packing') focus({ kind: 'packing', id: state.packing[0]?.id ?? 'P1' });
                            else if (v === 'dispatch') focus({ kind: 'dispatch', id: 'DISPATCH' });
                            else if (v === 'overview') focus(null, 'overview');
                            if (viewTab !== '3D') useResearch.getState().setViewTab('3D');
                        }}
                    >
                        <option value="">Odaklan…</option>
                        <option value="overview">Tüm büyük depo (180×120 m)</option>
                        {state.config.zones.map((z, i) => {
                            const b = getZoneBinding(z.id, i);
                            return (
                                <option key={z.id} value={`zone:${z.id}`}>
                                    {`${b.displayName} (${z.id}) · ${b.quadrantLabel}`}
                                </option>
                            );
                        })}
                        <option value="belt">Çevre konveyör hattı</option>
                        <option value="consolidation">Consolidation · SORT-01..05</option>
                        <option value="packing">Packing · PACK-01..05</option>
                        <option value="dispatch">Outbound · Docks</option>
                    </select>

                    <select
                        aria-label="Görüntü kalitesi"
                        data-testid="quality-preset-select"
                        value={quality}
                        onChange={e => useResearch.getState().setQuality(e.target.value as RenderQuality)}
                    >
                        <option value="low">Ekonomik</option>
                        <option value="medium">Dengeli</option>
                        <option value="high">Yüksek</option>
                    </select>

                    <button
                        type="button"
                        aria-expanded={showLayers}
                        aria-label="Görünüm katmanları"
                        onClick={() => { setShowLayers(v => !v); setShowCamSettings(false); }}
                    >
                        <Icon name="layers" size={14} /><span>Katmanlar</span>
                    </button>

                    <button
                        type="button"
                        aria-expanded={showCamSettings}
                        aria-label="Sahne ve kamera ayarları"
                        title="Kesit, aydınlık, yürüyüş hızı ve mini harita"
                        onClick={() => { setShowCamSettings(v => !v); setShowLayers(false); }}
                    >
                        <Icon name="settings" size={14} />
                    </button>

                    <button
                        type="button"
                        data-testid="scene-immersive-btn"
                        aria-pressed={immersive}
                        title={immersive ? 'Panellere dön' : 'Sahneyi genişlet (CSS tam görünüm)'}
                        onClick={() => useResearch.getState().setImmersive(!immersive)}
                    >
                        <span>{immersive ? 'Paneller' : 'Genişlet'}</span>
                    </button>

                    <button
                        type="button"
                        data-testid="scene-fullscreen-btn"
                        aria-pressed={fullscreen}
                        title={fullscreen ? 'Tam ekrandan çık' : 'Tarayıcı tam ekranı'}
                        onClick={toggleFullscreen}
                    >
                        <Icon name="focus" size={14} /><span>{fullscreen ? 'Çık' : 'Tam Ekran'}</span>
                    </button>
                </div>
            </div>

            {/* Layers Popover */}
            {showLayers && (
                <div className="wt-layer-menu wt-surface">
                    <div className="wt-panel-heading">
                        <b>Görünüm katmanları</b>
                        <button className="wt-icon-button" aria-label="Katmanları kapat" onClick={() => setShowLayers(false)}>
                            <Icon name="close" size={14} />
                        </button>
                    </div>
                    {([
                        ['labels', 'Zone 1–4 ve istasyon etiketleri'],
                        ['racks', '247 endüstriyel raf (LOD)'],
                        ['gaps', 'Güvenli takip aralığı'],
                        ['reservations', 'Gelecek geçiş rezervasyonları'],
                    ] as [keyof SceneLayers, string][]).map(([key, label]) => (
                        <label key={key}>
                            <input
                                type="checkbox"
                                checked={layers[key]}
                                onChange={e => useResearch.getState().setLayer(key, e.target.checked)}
                            />
                            {label}
                        </label>
                    ))}
                    <label>
                        <input type="checkbox" checked={showHeatmap3D} onChange={e => setShowHeatmap3D(e.target.checked)} />
                        3D canlı yoğunluk katmanı
                    </label>
                    <label>
                        <input type="checkbox" checked={showMiniMap} onChange={e => useResearch.getState().setShowMiniMap(e.target.checked)} />
                        Mini harita göster
                    </label>
                    <p>Büyük depo (180×120 m, 247 raf) doğrudan yetkili Python araştırma çekirdeğiyle sürülür.</p>
                </div>
            )}

            {/* Camera & Render Settings Popover */}
            {showCamSettings && (
                <div className="wt-layer-menu wt-surface">
                    <div className="wt-panel-heading">
                        <b>Sahne &amp; Kamera Ayarları</b>
                        <button className="wt-icon-button" aria-label="Ayarları kapat" onClick={() => setShowCamSettings(false)}>
                            <Icon name="close" size={14} />
                        </button>
                    </div>
                    <label>
                        <input type="checkbox" checked={cutaway} onChange={e => useResearch.getState().setCutaway(e.target.checked)} />
                        Duvar &amp; tavan kesit modu (orbitte net görüş)
                    </label>
                    <label style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                        <span>Aydınlık (Exposure): {Math.round(exposure * 100)}%</span>
                        <input type="range" min={0.7} max={1.55} step={0.05} value={exposure} onChange={e => useResearch.getState().setExposure(Number(e.target.value))} />
                    </label>
                    <label style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                        <span>Yürüyüş hızı: {walkSpeed.toFixed(1)} m/s</span>
                        <input type="range" min={1.5} max={12} step={0.5} value={walkSpeed} onChange={e => useResearch.getState().setWalkSpeed(Number(e.target.value))} />
                    </label>
                    <p>Görsel ayarlar simülasyon durumunu veya optimizasyon sonuçlarını asla değiştirmez.</p>
                </div>
            )}

            {/* Main Viewport Stage: REAL 180x120m Large Warehouse 3D Canvas OR Authoritative 2D / Heatmap View */}
            <div className="wt-canvas">
                {viewTab === '3D' ? (
                    <SceneBoundary>
                        <Canvas
                            resize={{ offsetSize: true }}
                            shadows={quality !== 'low' ? 'soft' : false}
                            dpr={dpr}
                            gl={CANVAS_GL}
                            camera={INITIAL_CAMERA}
                            onPointerMissed={() => {
                                if (camera.mode !== 'walk') useResearch.getState().select(null);
                            }}
                            fallback={
                                <div className="wt-scene-fallback">
                                    WebGL kullanılamıyor. Üstten "2B Plan" görünümünü kullanabilirsiniz.
                                </div>
                            }
                        >
                            <IndustrialLightingAndEnv quality={quality} insideCamera={insideCamera} />
                            <ResearchExposureSync />
                            <group key={`${generation}-${state.scenario_seed}`}>
                                <LargeResearchWarehouse
                                    state={state}
                                    layers={layers}
                                    selection={selection}
                                    orderId={orderId}
                                    quality={quality}
                                    cutaway={cutaway}
                                    insideCamera={insideCamera}
                                    paused={paused}
                                    reduced={reduced}
                                    showHeatmap={showHeatmap3D}
                                    heatmapCells={heatmapCells}
                                />
                                <Actors
                                    state={state}
                                    selection={selection}
                                    orderId={orderId}
                                    paused={paused}
                                    labels={layers.labels}
                                    gaps={layers.gaps}
                                    reduced={reduced}
                                />
                            </group>
                            <AdvancedCameraRig state={state} reduced={reduced} />
                            <ResearchPerfCounter onStats={setRenderStats} />
                            <ResearchPostProcessing quality={quality} />
                        </Canvas>
                    </SceneBoundary>
                ) : (
                    <div className="wt-map2d-stage" data-testid={`research-${viewTab.toLowerCase()}-view`}>
                        <Research2DMapView
                            state={state}
                            heatmapCells={heatmapCells}
                            showHeatmap={viewTab === 'HEATMAP'}
                        />
                    </div>
                )}

                {/* Live Performance + Facility + Plan Version HUD */}
                <div className="wt-perf-hud" data-testid="scene-perf-hud">
                    <span className="wt-mono">
                        {viewTab === '3D' ? `${renderStats.fps} FPS · ${renderStats.calls} DC` : viewTab === 'HEATMAP' ? 'CANLI YOĞUNLUK' : '2B BÜYÜK DEPO'}
                    </span>
                    <span className="wt-hud-sep">·</span>
                    <span className="wt-mono">
                        {parity.warehouse_profile === 'large_warehouse_v1'
                            ? `large_warehouse_v1 (Gerçek Fizik) · 180×120 m · ${parity.rack_count} raf · ${parity.belt_length_m} m bant`
                            : `benchmark_4zone (v1.0.0) · ${parity.belt_length_m} m bant`}{' '}
                        · {state.policy_code} · Plan v{parity.plan_version ?? 0} · t={fmt(state.time_s)}s
                    </span>
                </div>

                {/* Interactive Large-Warehouse Mini-Map & Walk HUD */}
                {viewTab === '3D' && (showMiniMap || camera.mode === 'walk') && (
                    <aside className="wt-minimap-dock" aria-label="Canlı büyük depo mini haritası" data-testid="scene-minimap">
                        <header>
                            <b>MİNİ HARİTA · 180×120 m</b>
                            <span>{state.robots.length} robot · {parity.active_carrier_ids.length} taşıyıcı</span>
                        </header>
                        <Research2DMapView
                            state={state}
                            heatmapCells={heatmapCells}
                            showHeatmap={showHeatmap3D}
                            compact
                        />
                        {camera.mode === 'walk' && <ResearchWalkPad />}
                    </aside>
                )}
            </div>

            {state.belt.stopped && (
                <div className="wt-belt-alert" role="status">
                    <Icon name="alert" />
                    <b>Çevre konveyörü durdu</b>
                    <span>Mevcut taşıyıcılar bekliyor · IND-A..D girişleri kapalı</span>
                </div>
            )}

            <div className="wt-scene-legend">
                {LARGE_ZONE_BINDINGS.map(b => (
                    <span key={b.researchZoneId} style={{ cursor: 'pointer' }} onClick={() => focus({ kind: 'zone', id: b.researchZoneId })}>
                        <i style={{ background: b.color }} />
                        {b.displayName} ({b.researchZoneId})
                    </span>
                ))}
                <span><i className="carrier" />Taşıyıcı</span>
                <span><i className="package" />Paket</span>
                {orderId && <strong>{orderId} vurgulanıyor</strong>}
            </div>
            <div className="wt-scene-help">
                {camera.mode === 'walk'
                    ? 'WASD / Oklar: yürü · Sürükle / Q-E: bak · Mini haritaya tıkla: ışınlan'
                    : 'Sürükle: döndür · Sağ tuş: kaydır · Tekerlek: yaklaş · Bölge/Nesne: incele'}
            </div>
        </section>
    );
});
