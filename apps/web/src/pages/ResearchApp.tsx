import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useResearch } from '../state/research';
import { researchApi } from '../services/research';
import { AdvancedResearchScene } from '../components/research/scene/AdvancedResearchScene';
import { ResearchToolbar } from '../components/research/ResearchToolbar';
import { OperationsPanel } from '../components/research/OperationsPanel';
import { SelectionInspector } from '../components/research/SelectionInspector';
import { EventDock, type DockTab } from '../components/research/EventDock';
import { GuidedResearchWorkflow, type GuidedStepStatus } from '../components/research/GuidedResearchWorkflow';
import type { SessionDiagnosticsResponse } from '../components/research/diagnosticsTypes';
import { useResearchSession } from '../components/research/useResearchSession';
import { fmt, TRIGGER_NAMES } from '../components/research/presentation';
import { Icon } from '../components/research/Icon';
import '../styles/research-tokens.css';
import '../styles/research.css';

const SessionSetup = lazy(() =>
    import('../components/research/SessionSetup').then(m => ({ default: m.SessionSetup })),
);
const ExperimentComparisonDashboard = lazy(() =>
    import('../components/research/ExperimentComparisonDashboard').then(m => ({ default: m.ExperimentComparisonDashboard })),
);

const FAILURE_EVENT_KINDS = new Set(['ROBOT_FAILED', 'BELT_STOPPED', 'PACKING_FAILED']);

export default function ResearchApp() {
    const session = useResearchSession();
    const { frame, connected, loading, error } = session;
    const selection = useResearch(s => s.selection);
    const immersive = useResearch(s => s.immersive);
    const leftWidth = useResearch(s => s.leftWidth);
    const rightWidth = useResearch(s => s.rightWidth);
    const [setup, setSetup] = useState(false);
    const [comparison, setComparison] = useState(false);
    const [guideOpen, setGuideOpen] = useState(false);
    const [operations, setOperations] = useState(() => window.innerWidth > 760);
    const [dockOpen, setDockOpen] = useState(false);
    const [dockTab, setDockTab] = useState<DockTab>('objective');
    const [diagnostics, setDiagnostics] = useState<SessionDiagnosticsResponse | null>(null);
    const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
    const diagReqRef = useRef(0);
    const lastDiagFetchAtRef = useRef(0);

    // Persistent guided workflow milestones
    const [guidedFlags, setGuidedFlags] = useState(() => ({
        inspectedConfig: sessionStorage.getItem('wt-g-config') === '1',
        selectedModel: sessionStorage.getItem('wt-g-model') === '1',
        viewedObjective: sessionStorage.getItem('wt-g-obj') === '1',
        inspectedDecisions: sessionStorage.getItem('wt-g-dec') === '1',
        increasedWorkload: sessionStorage.getItem('wt-g-load') === '1',
        injectedFailure: sessionStorage.getItem('wt-g-fail') === '1',
        observedReplanning: sessionStorage.getItem('wt-g-replan') === '1',
        comparedArena: sessionStorage.getItem('wt-g-arena') === '1',
        ranBatch: sessionStorage.getItem('wt-g-batch') === '1',
        exportedReport: sessionStorage.getItem('wt-g-report') === '1',
    }));

    const markGuided = useCallback((key: keyof typeof guidedFlags, storageKey: string) => {
        sessionStorage.setItem(storageKey, '1');
        setGuidedFlags(prev => (prev[key] ? prev : { ...prev, [key]: true }));
    }, []);

    const state = frame?.state;
    const metrics = state?.metrics;

    // Fetch authoritative backend diagnostics whenever session/revision/generation updates
    useEffect(() => {
        const sid = frame?.session_id;
        if (!sid) {
            setDiagnostics(null);
            return;
        }
        const now = Date.now();
        const isPlaying = frame && !frame.paused && !frame.state.finished;
        const minInterval = isPlaying ? 650 : 0;
        const waitMs = Math.max(0, minInterval - (now - lastDiagFetchAtRef.current));

        let cancelled = false;
        const timer = setTimeout(() => {
            if (cancelled) return;
            const reqId = ++diagReqRef.current;
            lastDiagFetchAtRef.current = Date.now();
            setDiagnosticsLoading(true);
            researchApi
                .diagnostics(sid)
                .then(data => {
                    if (!cancelled && reqId === diagReqRef.current) {
                        setDiagnostics(data);
                    }
                })
                .catch(() => {
                    // Preserve last known diagnostics on transient disconnect
                })
                .finally(() => {
                    if (!cancelled && reqId === diagReqRef.current) {
                        setDiagnosticsLoading(false);
                    }
                });
        }, waitMs);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [frame?.session_id, frame?.revision, frame?.generation, frame?.paused, frame?.state.finished]);

    const openSetup = useCallback(() => {
        markGuided('inspectedConfig', 'wt-g-config');
        setSetup(true);
    }, [markGuided]);
    const closeSetup = useCallback(() => setSetup(false), []);
    const openComparison = useCallback(() => setComparison(true), []);
    const closeComparison = useCallback(() => setComparison(false), []);
    const closeOperations = useCallback(() => setOperations(false), []);
    const openOperations = useCallback(() => setOperations(true), []);
    const toggleGuide = useCallback(() => setGuideOpen(v => !v), []);

    const handleTabChange = useCallback(
        (nextTab: DockTab) => {
            setDockTab(nextTab);
            if (nextTab === 'objective') markGuided('viewedObjective', 'wt-g-obj');
            if (nextTab === 'agents' || nextTab === 'gwo' || nextTab === 'explain' || nextTab === 'decisions') {
                markGuided('inspectedDecisions', 'wt-g-dec');
            }
            if (nextTab === 'replanning') markGuided('observedReplanning', 'wt-g-replan');
            if (nextTab === 'stress') markGuided('inspectedConfig', 'wt-g-config');
        },
        [markGuided],
    );

    const startSideResize = useCallback((side: 'left' | 'right', e: React.PointerEvent<HTMLDivElement>) => {
        e.preventDefault();
        const startX = e.clientX;
        const startSize = side === 'left' ? useResearch.getState().leftWidth : useResearch.getState().rightWidth;
        const onMove = (ev: PointerEvent) => {
            const dx = ev.clientX - startX;
            if (side === 'left') {
                useResearch.getState().setLayoutSizes({ leftWidth: Math.max(210, Math.min(440, startSize + dx)) });
            } else {
                useResearch.getState().setLayoutSizes({ rightWidth: Math.max(260, Math.min(500, startSize - dx)) });
            }
        };
        const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
    }, []);

    const openDockTo = useCallback(
        (target: DockTab) => {
            setDockOpen(true);
            handleTabChange(target);
        },
        [handleTabChange],
    );

    const summary = useMemo(() => {
        if (!state) {
            return { working: 0, idle: 0, failed: 0, charging: 0, bufferReady: 0, waitingPacking: 0, failedPacking: 0 };
        }
        let working = 0;
        let idle = 0;
        let failed = 0;
        let charging = 0;
        for (const r of state.robots) {
            if (r.state === 'IDLE') idle++;
            else if (r.state === 'FAILED') failed++;
            else if (r.state === 'CHARGING') charging++;
            else working++;
        }
        let bufferReady = 0;
        for (const z of state.zones) bufferReady += z.buffer_occupancy;
        let waitingPacking = 0;
        for (const o of state.orders) {
            if (o.status === 'WAITING_PACKING') waitingPacking++;
        }
        let failedPacking = 0;
        for (const p of state.packing) {
            if (p.failed_until_s != null) failedPacking++;
        }
        return { working, idle, failed, charging, bufferReady, waitingPacking, failedPacking };
    }, [state]);

    const hasObservedFailure = useMemo(
        () => Boolean(state?.events.some(e => FAILURE_EVENT_KINDS.has(e.kind))),
        [state?.events],
    );

    const guidedStatus: GuidedStepStatus = useMemo(
        () => ({
            hasSession: Boolean(frame),
            inspectedConfig: guidedFlags.inspectedConfig || Boolean(frame && (dockTab === 'stress' || setup)),
            selectedModel: guidedFlags.selectedModel || Boolean(frame?.state.policy),
            viewedObjective: guidedFlags.viewedObjective,
            startedSimulation: Boolean((state?.tick ?? 0) > 0),
            inspectedDecisions: guidedFlags.inspectedDecisions,
            increasedWorkload: guidedFlags.increasedWorkload,
            injectedFailure: guidedFlags.injectedFailure || hasObservedFailure,
            observedReplanning: guidedFlags.observedReplanning,
            comparedArena: guidedFlags.comparedArena,
            ranBatch: guidedFlags.ranBatch,
            exportedReport: guidedFlags.exportedReport,
        }),
        [frame, state?.tick, dockTab, setup, guidedFlags, hasObservedFailure],
    );

    const handleGuidedAction = useCallback(
        async (stepNumber: number) => {
            if (stepNumber === 1) {
                setSetup(true);
                return;
            }
            if (stepNumber === 2) {
                markGuided('inspectedConfig', 'wt-g-config');
                if (frame) openDockTo('stress');
                else setSetup(true);
                return;
            }
            if (stepNumber === 3) {
                markGuided('selectedModel', 'wt-g-model');
                if (frame) openDockTo('tools');
                else setSetup(true);
                return;
            }
            if (stepNumber === 4) {
                if (!frame) {
                    setSetup(true);
                    return;
                }
                if (frame.state.tick === 0 && connected && frame.paused && !frame.state.finished) {
                    await session.send({ action: 'STEP', ticks: 1 });
                }
                openDockTo('objective');
                return;
            }
            if (stepNumber === 5) {
                if (!frame) {
                    setSetup(true);
                    return;
                }
                if (connected && !frame.state.finished) {
                    if (frame.paused) await session.send({ action: 'STEP', ticks: 10 });
                }
                return;
            }
            if (stepNumber === 6) {
                if (!frame) {
                    setSetup(true);
                    return;
                }
                openDockTo(
                    frame.state.policy === 'gwo_integrated' || frame.state.policy === 'gwo_conveyor'
                        ? 'gwo'
                        : 'explain',
                );
                return;
            }
            if (stepNumber === 7) {
                if (!frame) {
                    setSetup(true);
                    return;
                }
                openDockTo('stress');
                return;
            }
            if (stepNumber === 8) {
                if (!frame) {
                    setSetup(true);
                    return;
                }
                const targetRobot = frame.state.robots[0]?.id;
                if (connected && !frame.state.finished && targetRobot) {
                    const ok = await session.send({
                        action: 'INJECT',
                        kind: 'ROBOT_FAILURE',
                        target: targetRobot,
                        duration_s: 20,
                    });
                    if (ok) {
                        markGuided('injectedFailure', 'wt-g-fail');
                        if (frame.paused) {
                            await session.send({ action: 'STEP', ticks: 2 });
                        }
                    }
                }
                openDockTo('replanning');
                return;
            }
            if (stepNumber === 9) {
                if (!frame) {
                    setSetup(true);
                    return;
                }
                openDockTo('replanning');
                return;
            }
            if (stepNumber === 10) {
                markGuided('comparedArena', 'wt-g-arena');
                window.location.hash = '#arena';
                return;
            }
            if (stepNumber === 11 || stepNumber === 12) {
                if (!frame) {
                    setSetup(true);
                    return;
                }
                openDockTo('reports');
            }
        },
        [frame, connected, session, openDockTo, markGuided],
    );

    const latestDecision = state?.decisions[state.decisions.length - 1] ?? null;
    const prevDecision = state && state.decisions.length > 1 ? state.decisions[state.decisions.length - 2] : null;
    const latestDiag = diagnostics?.decisions[diagnostics.decisions.length - 1] ?? null;
    const workload = diagnostics?.workload ?? null;

    const workspaceStyle = useMemo(
        () => ({ '--wt-left': `${leftWidth}px`, '--wt-right': `${rightWidth}px` }) as CSSProperties,
        [leftWidth, rightWidth],
    );

    return <div className={`research-app ${immersive ? 'wt-immersive-app' : ''}`} style={workspaceStyle}>
        <ResearchToolbar
            session={session}
            setup={openSetup}
            openComparison={openComparison}
            toggleGuide={toggleGuide}
            guideOpen={guideOpen}
        />
        {(error || frame?.error) && (
            <div className="wt-error-banner" role="alert">
                <Icon name="alert"/>
                <span>{error || frame?.error}</span>
                <button className="wt-icon-button" aria-label="Hata mesajını kapat" onClick={() => session.setError('')}><Icon name="close" size={15}/></button>
            </div>
        )}
        {frame && !connected && (
            <div className="wt-offline-banner" role="status">
                <Icon name="alert"/>
                <span>Bağlantı kesildi veya yenileniyor. Son kayıt: {fmt(state!.time_s)} s. Görüntü güncel değil; komutlar kapalı.</span>
            </div>
        )}
        {guideOpen && !immersive && (
            <GuidedResearchWorkflow
                status={guidedStatus}
                onAction={handleGuidedAction}
                close={() => setGuideOpen(false)}
            />
        )}
        {frame && state && metrics ? <>
            {!immersive && <section className="wt-metrics" aria-label="Operasyonel ölçümler">
                <div className="wt-metric-title">
                    <span className="wt-eyebrow">BİRLEŞİK 3D ARAŞTIRMA DEPOSU</span>
                    <h1>{metrics.sim_phase === 'COMPLETED' ? 'Tüm siparişler tamamlandı.' : 'Siparişten sevkiyata.'}</h1>
                </div>
                <div title={metrics.overdue_open_orders > 0 ? `${metrics.overdue_open_orders} açık sipariş hedef süreyi aştı` : 'Aktif açık siparişler'}>
                    <span>Aktif / tamamlanan</span>
                    <strong>{metrics.open_orders}<small>/ {metrics.completed_orders} bitti</small></strong>
                    {metrics.overdue_open_orders > 0 && <small className="wt-error-text">{metrics.overdue_open_orders} açık gecikmiş</small>}
                </div>
                <div title="Tamamlanan siparişler için ortalama ve P95 tamamlanma süresi">
                    <span>Ort. / P95 süre</span>
                    <strong>{fmt(metrics.mean_completion_s)}<small>s · P95 {fmt(metrics.p95_completion_s)}</small></strong>
                </div>
                <div title="Gecikmiş tamamlanan + hedefi aşmış açık sipariş oranı">
                    <span>Hedef aşımı / verim</span>
                    <strong>{metrics.target_miss_rate != null ? `${fmt(metrics.target_miss_rate * 100, 1)}%` : '—'}<small>{fmt(metrics.completed_orders_per_sim_hour, 0)} sip/sa</small></strong>
                </div>
                <div>
                    <span>Yerel / birleştirme</span>
                    <strong>{summary.bufferReady}<small>hazır · {state.consolidation.reserved_slots}/{state.consolidation.capacity_slots} birl.</small></strong>
                </div>
                <div>
                    <span>Paketleme kuyruğu</span>
                    <strong>{summary.waitingPacking}<small>sipariş · {summary.failedPacking} arızalı</small></strong>
                </div>
                <div className="wt-robot-summary">
                    <span>Robotlar</span>
                    <strong>{summary.working}<small>çalışıyor / {state.robots.length}</small></strong>
                    <small>{summary.idle} hazır · {summary.failed} arızalı · {summary.charging} şarj</small>
                </div>
            </section>}

            {/* Live Coordinator, Zone Agents & Capacity Bottleneck Strip */}
            {!immersive && <section className="wt-control-strip" aria-label="Canlı koordinatör ve darboğaz özeti" data-testid="control-center-strip">
                <div className="wt-cs-item">
                    <span className="wt-cs-label">Global Coordinator</span>
                    <strong>
                        {latestDecision
                            ? `v${latestDecision.plan_version ?? '—'}${prevDecision?.plan_version ? ` ← v${prevDecision.plan_version}` : ''}`
                            : 'Başlangıç bekleniyor'}
                    </strong>
                    <small>
                        {latestDecision
                            ? `${TRIGGER_NAMES[latestDecision.trigger] ?? latestDecision.trigger}${
                                  latestDiag?.objective_inspector.predicted_objective_s != null
                                      ? ` · J=${fmt(latestDiag.objective_inspector.predicted_objective_s, 2)} s`
                                      : latestDiag && !latestDiag.objective_inspector.uses_candidate_search
                                          ? ' · Kural tabanlı'
                                          : ''
                              }`
                            : 'Python çekirdeği hazır'}
                    </small>
                </div>

                <div className="wt-cs-zones" aria-label="Bölge ajanları özeti">
                    {(workload?.zone_agents ?? state.zones.map(z => ({
                        zone_id: z.id,
                        robots_active: state.robots.filter(r => r.zone_id === z.id && !['IDLE', 'FAILED', 'CHARGING'].includes(r.state)).length,
                        robots_total: state.robots.filter(r => r.zone_id === z.id).length,
                        robots_failed: state.robots.filter(r => r.zone_id === z.id && r.state === 'FAILED').length,
                        buffer_claims: z.buffer_occupancy,
                        buffer_slots: z.buffer_slots,
                        backpressure_active: z.buffer_occupancy >= z.buffer_slots,
                    }))).map(za => (
                        <span
                            key={za.zone_id}
                            className={`wt-cs-zone-pill ${za.backpressure_active ? 'warn' : ''} ${za.robots_failed > 0 ? 'err' : ''}`}
                            title={`${za.zone_id}: ${za.robots_active}/${za.robots_total} robot aktif · tampon ${za.buffer_claims}/${za.buffer_slots}`}
                            style={{ cursor: 'pointer' }}
                            onClick={() => openDockTo('agents')}
                        >
                            <b>{za.zone_id}</b> R:{za.robots_active}/{za.robots_total} · T:{za.buffer_claims}/{za.buffer_slots}
                        </span>
                    ))}
                </div>

                <div className="wt-cs-bottlenecks">
                    {workload && workload.bottlenecks.length > 0 ? (
                        workload.bottlenecks.slice(0, 3).map((b, i) => (
                            <span key={`${b.resource}-${i}`} className={`wt-cs-bneck ${b.severity}`} title={b.detail}>
                                ⚠ {b.resource}: {b.kind}
                            </span>
                        ))
                    ) : (
                        <span className="wt-cs-ok">✓ Aktif darboğaz yok</span>
                    )}
                </div>

                <div className="wt-cs-actions">
                    <button type="button" onClick={() => openDockTo('agents')}>Ajanlar</button>
                    <button type="button" onClick={() => openDockTo('objective')}>J(X,t)</button>
                    <button type="button" onClick={() => openDockTo('gwo')}>GWO</button>
                    <button type="button" onClick={() => openDockTo('explain')}>Kararlar</button>
                    <button type="button" onClick={() => openDockTo('replanning')}>Replanning</button>
                    <button type="button" onClick={() => openDockTo('stress')}>Stres</button>
                    <button type="button" onClick={() => openDockTo('reports')}>Rapor/Batch</button>
                </div>
            </section>}

            <main className={`wt-workspace ${!immersive && operations ? 'has-operations' : ''} ${!immersive && selection ? 'has-inspector' : ''}`}>
                {!immersive && (operations
                    ? (
                        <>
                            <OperationsPanel state={state} close={closeOperations}/>
                            <div
                                className="wt-resize-handle-v left"
                                role="separator"
                                aria-orientation="vertical"
                                aria-label="Sol panel genişliğini ayarla"
                                data-testid="left-resize-handle"
                                onPointerDown={e => startSideResize('left', e)}
                            />
                        </>
                    )
                    : <button className="wt-open-operations" aria-label="Operasyon panelini aç" onClick={openOperations}><Icon name="list"/><span>Operasyonlar</span></button>)}
                <AdvancedResearchScene key={frame.session_id} state={state} paused={frame.paused || !connected} generation={frame.generation}/>
                {!immersive && selection && (
                    <div
                        className="wt-resize-handle-v right"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Sağ panel genişliğini ayarla"
                        data-testid="right-resize-handle"
                        onPointerDown={e => startSideResize('right', e)}
                    />
                )}
                {!immersive && <SelectionInspector state={state}/>}
            </main>
            {!immersive && <div className="wt-flow-strip" aria-label="Depo akışı">
                <span className="wt-eyebrow">SİPARİŞ AKIŞI</span>
                {['Hazırlama', 'Yerel tampon', 'Konveyöre giriş', 'Ortak konveyör', 'Birleştirme', 'Paketleme', 'Sevkiyata hazır'].map((name, i) => (
                    <span className="wt-flow-step" key={name}>
                        <i>{String(i + 1).padStart(2, '0')}</i>{name}{i < 6 && <Icon name="chevron" size={12}/>}
                    </span>
                ))}
            </div>}
            {!immersive && <EventDock
                state={state}
                session={session}
                diagnostics={diagnostics}
                diagnosticsLoading={diagnosticsLoading}
                open={dockOpen}
                onOpenChange={setDockOpen}
                tab={dockTab}
                onTabChange={handleTabChange}
                onStressApplied={() => markGuided('increasedWorkload', 'wt-g-load')}
                onOrderInjected={() => markGuided('increasedWorkload', 'wt-g-load')}
                onFailureInjected={() => markGuided('injectedFailure', 'wt-g-fail')}
                onBatchComplete={() => markGuided('ranBatch', 'wt-g-batch')}
                onReportExported={() => markGuided('exportedReport', 'wt-g-report')}
            />}
        </> : (
            <main className="wt-welcome">
                <div className="wt-welcome-stage" aria-hidden="true">
                    <div className="wt-welcome-stage-head">
                        <span><i/>WARETWIN CORE · TEK OTORİTE PYTHON</span>
                        <b>4 BÖLGE · ORTAK KONVEYÖR</b>
                    </div>
                    <div className="wt-welcome-graphic">
                        <div>01<span>Z1</span><small>Hazırlama</small></div>
                        <div>02<span>Z2</span><small>Hazırlama</small></div>
                        <div>03<span>Z3</span><small>Hazırlama</small></div>
                        <div>04<span>Z4</span><small>Hazırlama</small></div>
                        <i/>
                        <b><Icon name="cube" size={22}/>TEK MÜŞTERİ PAKETİ · ATOMİK BİRLEŞTİRME</b>
                    </div>
                    <div className="wt-welcome-specs">
                        <div><span>RAF TOPOLOJİSİ</span><strong>247 Raf</strong></div>
                        <div><span>KONVEYÖR AĞI</span><strong>523.7 m</strong></div>
                        <div><span>ROBOT FİLOSU</span><strong>48–64 AMR</strong></div>
                        <div><span>DOĞRULANMIŞ KOŞU</span><strong>2.830+</strong></div>
                    </div>
                </div>
                <section>
                    <span className="wt-welcome-kicker"><i/>WARETWIN / BİRLEŞİK 3D ARAŞTIRMA LABORATUVARI</span>
                    <h1>Farklı bölgeler.<br/><em>Bütünleşik optimizasyon.</em></h1>
                    <p>Çok bölgeli depolarda Bölge Ajanları, Küresel Koordinatör ve B1–P1 politikalarını gelişmiş endüstriyel 3D depo ortamında gerçek Python simülasyon çekirdeğiyle izleyin. Denklem 1 amaç denetçisi, canlı GWO kurt izi, ajan iletişim akışı, 5-model arena ve 30-tohum bilimsel deney bulguları tek laboratuvarda.</p>
                    <div className="wt-welcome-actions">
                        <button className="wt-primary wt-welcome-cta" disabled={loading} onClick={openSetup} data-testid="welcome-start-btn">
                            {loading ? 'Oturum yükleniyor…' : 'Depo oturumunu hazırla'}<Icon name="arrow"/>
                        </button>
                        <div className="wt-welcome-subgrid">
                            <button onClick={toggleGuide} data-testid="welcome-guide-btn">
                                <Icon name="check"/>Rehberli akış (12 adım)
                            </button>
                            <a className="wt-welcome-link-btn" href="#arena">
                                <Icon name="play"/>5-Model Arena ↗
                            </a>
                            <button onClick={openComparison}>
                                <Icon name="list"/>Doğrulanmış deney sonuçları
                            </button>
                            <a className="wt-welcome-link-btn" href="#models">
                                <Icon name="layers"/>Modeller &amp; yönetim mimarisi ↗
                            </a>
                        </div>
                    </div>
                    <a className="wt-welcome-legacy" href="#legacy-warehouse">Ticari / çok katlı uyumluluk görünümü (izole) ↗</a>
                </section>
            </main>
        )}
        {!immersive && <footer className="wt-app-footer">
            <span>WareTwin <b> / </b> Hiyerarşik çok bölgeli sipariş hazırlama &amp; konveyör koordinasyonu</span>
            <span>Tüm operasyon süreleri simülasyon saniyesidir; tek otorite Python çekirdeğidir.</span>
            <nav><a href="#arena">Arena</a><a href="#models">Modeller</a><a href="#shop">Mağaza</a><a href="#track">Takip</a><a href="#admin">Yönetim</a><a href="#legacy-warehouse">Uyumluluk ↗</a></nav>
        </footer>}
        <Suspense fallback={null}>
            {setup && <SessionSetup session={session} close={closeSetup}/>}
            {comparison && <ExperimentComparisonDashboard close={closeComparison}/>}
        </Suspense>
    </div>;
}
