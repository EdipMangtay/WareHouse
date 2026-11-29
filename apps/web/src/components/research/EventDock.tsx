import { memo, useEffect, useMemo, useState } from 'react';
import type { InterruptionMode, Policy, ResearchSnapshot } from '../../../../../packages/contracts/research';
import { useResearch } from '../../state/research';
import { researchUrl } from '../../services/research';
import { DecisionInspector } from './DecisionInspector';
import { AgentOrchestrationPanel } from './AgentOrchestrationPanel';
import { ObjectiveInspector } from './ObjectiveInspector';
import { GwoVisualizer } from './GwoVisualizer';
import { ExplainableDecisionPanel } from './ExplainableDecisionPanel';
import { ReplanningViewer } from './ReplanningViewer';
import { StressControlPanel } from './StressControlPanel';
import { ReportBatchCenter } from './ReportBatchCenter';
import type { SessionDiagnosticsResponse } from './diagnosticsTypes';
import {
    EVENT_NAMES,
    eventLinks,
    eventSelection,
    filterEvents,
    fmt,
    INTERRUPTION_MODE_LIST,
    interruptionModeLabel,
    POLICY_LIST,
    policyLabel,
    PREDICTOR_NAMES,
} from './presentation';
import type { ResearchSession } from './useResearchSession';
import { Icon } from './Icon';

export type DockTab =
    | 'agents'
    | 'objective'
    | 'gwo'
    | 'explain'
    | 'replanning'
    | 'stress'
    | 'reports'
    | 'decisions'
    | 'events'
    | 'tools'
    | 'developer';

export interface EventDockProps {
    state: ResearchSnapshot;
    session: ResearchSession;
    diagnostics?: SessionDiagnosticsResponse | null;
    diagnosticsLoading?: boolean;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    tab?: DockTab;
    onTabChange?: (tab: DockTab) => void;
    onStressApplied?: () => void;
    onBatchComplete?: () => void;
    onReportExported?: () => void;
    onOrderInjected?: () => void;
    onFailureInjected?: () => void;
}

const DOCK_TABS: [DockTab, string][] = [
    ['agents', 'Ajanlar & Koordinatör'],
    ['objective', 'Amaç J(X,t)'],
    ['gwo', 'GWO Merkezi'],
    ['explain', 'Karar & Zone Agents'],
    ['replanning', 'Önce/Sonra Replanning'],
    ['stress', 'Stres & İş Yükü'],
    ['reports', 'Rapor & Toplu Deney'],
    ['decisions', 'Decision Inspector'],
    ['events', 'Olay Akışı'],
    ['tools', 'Kesinti & Canlı Kontrol'],
    ['developer', 'Telemetri & ZIP'],
];

export const EventDock = memo(function EventDock({
    state,
    session,
    diagnostics = null,
    diagnosticsLoading = false,
    open: controlledOpen,
    onOpenChange,
    tab: controlledTab,
    onTabChange,
    onStressApplied,
    onBatchComplete,
    onReportExported,
    onOrderInjected,
    onFailureInjected,
}: EventDockProps) {
    const [internalOpen, setInternalOpen] = useState(false);
    const [internalTab, setInternalTab] = useState<DockTab>('events');
    const open = controlledOpen ?? internalOpen;
    const tab = controlledTab ?? internalTab;
    const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
        const value = typeof next === 'function' ? next(open) : next;
        if (onOpenChange) onOpenChange(value);
        else setInternalOpen(value);
    };
    const setTab = (next: DockTab) => {
        if (onTabChange) onTabChange(next);
        else setInternalTab(next);
    };

    const [order, setOrder] = useState('');
    const [robot, setRobot] = useState('');
    const [kind, setKind] = useState('');
    const events = useMemo(
        () => (open && tab === 'events' ? filterEvents(state.events, state, { order, robot, kind }) : []),
        [open, tab, state, order, robot, kind],
    );
    const eventKinds = useMemo(
        () => (open && tab === 'events' ? [...new Set(state.events.map(e => e.kind))].sort() : []),
        [open, tab, state.events],
    );
    const latestDecision = state.decisions[state.decisions.length - 1];
    const diagDecisions = diagnostics?.decisions ?? [];

    const openTab = (target: DockTab) => {
        setOpen(true);
        setTab(target);
    };
    const dockHeight = useResearch(s => s.dockHeight);

    const startDockResize = (e: React.PointerEvent<HTMLDivElement>) => {
        e.preventDefault();
        const startY = e.clientY;
        const startH = useResearch.getState().dockHeight;
        const onMove = (ev: PointerEvent) => {
            const next = Math.max(220, Math.min(620, startH + (startY - ev.clientY)));
            useResearch.getState().setLayoutSizes({ dockHeight: next });
        };
        const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
    };

    return <section className={`wt-event-dock ${open ? 'open' : ''}`} aria-label="Optimizasyon denetim merkezi ve kayıtlar" data-testid="control-center-dock">
        {open && (
            <div
                className="wt-resize-handle-h"
                role="separator"
                aria-orientation="horizontal"
                aria-label="Denetim merkezi yüksekliğini ayarla"
                data-testid="dock-resize-handle"
                onPointerDown={startDockResize}
            />
        )}
        <div className="wt-dock-bar">
            <button onClick={() => setOpen(v => !v)} aria-expanded={open} data-testid="dock-toggle">
                <Icon name="list"/><b>Optimizasyon Denetim Merkezi</b><span>{state.events.length}</span>
                <Icon name="chevron" size={14} style={{ transform: open ? 'rotate(90deg)' : 'rotate(-90deg)' }}/>
            </button>
            <button className={`wt-dock-shortcut ${open && tab === 'agents' ? 'active' : ''}`} data-testid="dock-shortcut-agents" onClick={() => openTab('agents')}>
                Ajanlar
            </button>
            <button className={`wt-dock-shortcut ${open && tab === 'objective' ? 'active' : ''}`} data-testid="dock-shortcut-objective" onClick={() => openTab('objective')}>
                Amaç J(X,t)
            </button>
            <button className={`wt-dock-shortcut ${open && tab === 'gwo' ? 'active' : ''}`} data-testid="dock-shortcut-gwo" onClick={() => openTab('gwo')}>
                GWO İzi
            </button>
            <button className={`wt-dock-shortcut ${open && tab === 'explain' ? 'active' : ''}`} data-testid="dock-shortcut-explain" onClick={() => openTab('explain')}>
                Karar &amp; Zone ({state.decisions.length}{latestDecision?.plan_version ? ` · v${latestDecision.plan_version}` : ''})
            </button>
            <button className={`wt-dock-shortcut ${open && tab === 'replanning' ? 'active' : ''}`} data-testid="dock-shortcut-replanning" onClick={() => openTab('replanning')}>
                Replanning
            </button>
            <button className={`wt-dock-shortcut ${open && tab === 'stress' ? 'active' : ''}`} data-testid="dock-shortcut-stress" onClick={() => openTab('stress')}>
                Stres Paneli
            </button>
            <button className={`wt-dock-shortcut ${open && tab === 'reports' ? 'active' : ''}`} data-testid="dock-shortcut-reports" onClick={() => openTab('reports')}>
                Rapor &amp; Batch
            </button>
            <span className="wt-last-event">
                {diagnosticsLoading && open ? 'Tanılama senkronize ediliyor…' : state.events.length
                    ? `${fmt(state.events[state.events.length - 1].time_s)} s · ${EVENT_NAMES[state.events[state.events.length - 1].kind] ?? state.events[state.events.length - 1].kind}`
                    : 'İlk simülasyon adımı bekleniyor'}
            </span>
            <div className="wt-connection">
                <i className={session.connected ? 'online' : ''}/>
                {session.connected ? 'Python çekirdeği bağlı' : 'Son kayıt · çevrimdışı'}
            </div>
        </div>

        {open && <div className="wt-dock-content" style={{ height: dockHeight, maxHeight: '62dvh' }}>
            <div className="wt-tabs wt-dock-tabs" role="tablist" aria-label="Optimizasyon denetim panelleri">
                {DOCK_TABS.map(([id, label]) => (
                    <button
                        key={id}
                        role="tab"
                        data-testid={`dock-tab-${id}`}
                        aria-selected={tab === id}
                        onClick={() => setTab(id)}
                    >
                        {label}
                    </button>
                ))}
            </div>

            {tab === 'agents' && (
                <div className="lab-dock-pane">
                    <AgentOrchestrationPanel orchestration={diagnostics?.agent_orchestration} />
                </div>
            )}

            {tab === 'objective' && (
                <div className="lab-dock-pane">
                    <ObjectiveInspector
                        diagnostics={diagDecisions}
                        realizedMeanS={state.metrics.mean_completion_s}
                    />
                </div>
            )}

            {tab === 'gwo' && (
                <div className="lab-dock-pane">
                    <GwoVisualizer diagnostics={diagDecisions}/>
                </div>
            )}

            {tab === 'explain' && (
                <div className="lab-dock-pane">
                    <ExplainableDecisionPanel diagnostics={diagDecisions}/>
                </div>
            )}

            {tab === 'replanning' && (
                <div className="lab-dock-pane">
                    <ReplanningViewer diagnostics={diagDecisions}/>
                </div>
            )}

            {tab === 'stress' && (
                <div className="lab-dock-pane">
                    <StressControlPanel
                        state={state}
                        session={session}
                        workload={diagnostics?.workload ?? null}
                        onStressApplied={onStressApplied}
                    />
                </div>
            )}

            {tab === 'reports' && (
                <div className="lab-dock-pane">
                    <ReportBatchCenter
                        sessionId={session.frame?.session_id ?? null}
                        scenario={state.scenario}
                        scenarios={session.scenarios}
                        onBatchComplete={onBatchComplete}
                        onReportExported={onReportExported}
                    />
                </div>
            )}

            {tab === 'events' && <>
                <div className="wt-event-filters">
                    <select aria-label="Olay sipariş filtresi" value={order} onChange={e => setOrder(e.target.value)}>
                        <option value="">Tüm siparişler</option>
                        {state.orders.map(o => <option key={o.id}>{o.id}</option>)}
                    </select>
                    <select aria-label="Olay robot filtresi" value={robot} onChange={e => setRobot(e.target.value)}>
                        <option value="">Tüm robotlar</option>
                        {state.robots.map(r => <option key={r.id}>{r.id}</option>)}
                    </select>
                    <select aria-label="Olay türü filtresi" value={kind} onChange={e => setKind(e.target.value)}>
                        <option value="">Tüm olay türleri</option>
                        {eventKinds.map(k => (
                            <option value={k} key={k}>{EVENT_NAMES[k] ?? k}</option>
                        ))}
                    </select>
                    <span>{events.length} sonuç · son 100 olay</span>
                </div>
                <div className="wt-event-table">
                    <table>
                        <thead><tr><th>Zaman (s)</th><th>Olay</th><th>Sipariş / kaynak</th><th>Kayıt ayrıntısı</th><th>Odak</th></tr></thead>
                        <tbody>
                            {events.map(e => {
                                const links = eventLinks(e, state);
                                const selection = eventSelection(e, state);
                                return <tr key={e.seq}>
                                    <td className="wt-mono">{fmt(e.time_s)}</td>
                                    <td>{EVENT_NAMES[e.kind] ?? e.kind}</td>
                                    <td>{links.order || String(e.resource ?? '—')}{links.robot && <small> · {links.robot}</small>}</td>
                                    <td>{String(e.phase ?? e.reason ?? e.trigger ?? e.task_id ?? e.station_id ?? '—')}</td>
                                    <td>
                                        <button
                                            aria-label={`Olay ${e.seq} nesnesine odaklan`}
                                            className="wt-icon-button"
                                            disabled={!selection}
                                            onClick={() => { if (selection) { useResearch.getState().select(selection); useResearch.getState().focus(selection); } }}
                                        >
                                            <Icon name="focus" size={14}/>
                                        </button>
                                    </td>
                                </tr>;
                            })}
                        </tbody>
                    </table>
                    {!events.length && <p className="wt-empty-note">Bu filtrelere uyan olay yok.</p>}
                </div>
            </>}

            {tab === 'decisions' && <DecisionInspector decisions={state.decisions}/>}
            {tab === 'tools' && (
                <ExperimentTools
                    state={state}
                    session={session}
                    onOrderInjected={onOrderInjected}
                    onFailureInjected={onFailureInjected}
                />
            )}

            {tab === 'developer' && <div className="wt-developer">
                <dl className="wt-data">
                    <div><dt>Oturum / sözleşme</dt><dd>{session.frame?.session_id} / v{state.schema_version}</dd></div>
                    <div><dt>Revizyon / adım / faz</dt><dd>{session.frame?.revision} / {state.tick} / {state.metrics.sim_phase ?? 'RUNNING'}</dd></div>
                    <div><dt>Çekirdek SHA-256</dt><dd className="wt-mono">{diagnostics?.core_source_sha256 ? diagnostics.core_source_sha256.slice(0, 16) + '…' : '—'}</dd></div>
                    <div><dt>Tahminleyici / bütçe / pop.</dt><dd>{PREDICTOR_NAMES[state.predictor ?? 'historical'] ?? state.predictor} · B={state.search_budget ?? '—'} · P={state.population_size ?? 'auto'}</dd></div>
                    <div><dt>Karar süresi (ort. / P95)</dt><dd>{fmt(state.metrics.mean_decision_ms, 2)} / {fmt(state.metrics.p95_decision_ms, 2)} ms</dd></div>
                    <div><dt>Geçerli aday oranı</dt><dd>{state.metrics.feasible_candidate_ratio != null ? `${fmt(state.metrics.feasible_candidate_ratio * 100, 1)}% (${state.metrics.evaluations} değerlendirme)` : 'Kural tabanlı (0 arama)'}</dd></div>
                    <div><dt>Rezervasyon revizyonu / kaçırma</dt><dd>{state.metrics.reservation_revisions} / {state.metrics.reservation_misses}</dd></div>
                    <div><dt>Plan değişimi / karar</dt><dd>{state.metrics.plan_changes ?? 0} / {state.metrics.decisions}</dd></div>
                    <div><dt>Hedef aşımı (tüm gelenler)</dt><dd>{state.metrics.target_miss_rate != null ? `${fmt(state.metrics.target_miss_rate * 100, 1)}% (${state.metrics.overdue_open_orders} açık gecikmiş)` : '—'}</dd></div>
                </dl>
                <div>
                    <p className="wt-muted">
                        Tüm operasyonel durum Python <code>warehouse_core</code> çekirdeği tarafından üretilir. Oynatma hızı operasyonel ölçümleri değiştirmez. Canlı akış son 100 olay ve son 10 kararı taşır; tam tekrarlanabilir kayıt paketi (JSON/JSONL + SHA-256) için ZIP arşivini indirin.
                    </p>
                    <a className="wt-download" style={{ marginTop: 12 }} href={researchUrl(`/sessions/${session.frame!.session_id}/export`)} onClick={onReportExported}>
                        <Icon name="download"/>Tam kayıt paketini indir (.zip)
                    </a>
                </div>
            </div>}
        </div>}
    </section>;
});

function ExperimentTools({
    state,
    session,
    onOrderInjected,
    onFailureInjected,
}: {
    state: ResearchSnapshot;
    session: ResearchSession;
    onOrderInjected?: () => void;
    onFailureInjected?: () => void;
}) {
    const [robot, setRobot] = useState(state.robots[0]?.id ?? '');
    const [station, setStation] = useState(state.packing[0]?.id ?? '');
    const [durationS, setDurationS] = useState(20);
    const [zones, setZones] = useState(state.config.zones.map(z => z.id));
    const [livePolicy, setLivePolicy] = useState<Policy>(state.policy);
    const [liveMode, setLiveMode] = useState<InterruptionMode>(state.interruption_mode ?? 'replanning');
    useEffect(() => {
        setLivePolicy(state.policy);
        setLiveMode(state.interruption_mode ?? 'replanning');
    }, [state.policy, state.interruption_mode]);

    const policies = session.policyDetails.length ? session.policyDetails : POLICY_LIST;
    const modes = session.interruptionModes.length ? session.interruptionModes : INTERRUPTION_MODE_LIST;
    const disabled = session.busy || !session.connected || state.finished;

    return <div className="wt-experiment-tools">
        <div>
            <h3>Kaynak kesintisi enjekte et</h3>
            <div className="wt-tool-row">
                <label style={{ fontSize: 10 }}>Süre (s)
                    <input type="number" min={1} max={300} style={{ width: 64 }} value={durationS} onChange={e => setDurationS(Math.max(1, Number(e.target.value) || 20))}/>
                </label>
                <select aria-label="Arıza uygulanacak robot" value={robot} onChange={e => setRobot(e.target.value)}>
                    {state.robots.map(r => <option key={r.id}>{r.id}</option>)}
                </select>
                <button
                    disabled={disabled || !robot}
                    onClick={async () => {
                        if (await session.send({ action: 'INJECT', kind: 'ROBOT_FAILURE', target: robot, duration_s: durationS })) {
                            onFailureInjected?.();
                        }
                    }}
                >
                    Robot arızası · {durationS} s
                </button>
                <button
                    disabled={disabled}
                    onClick={async () => {
                        if (await session.send({ action: 'INJECT', kind: 'BELT_STOP', duration_s: durationS })) {
                            onFailureInjected?.();
                        }
                    }}
                >
                    Konveyör duruşu · {durationS} s
                </button>
                <select aria-label="Kesinti uygulanacak istasyon" value={station} onChange={e => setStation(e.target.value)}>
                    {state.packing.map(p => <option key={p.id}>{p.id}</option>)}
                </select>
                <button
                    disabled={disabled || !station}
                    onClick={async () => {
                        if (await session.send({ action: 'INJECT', kind: 'PACKING_FAILURE', target: station, duration_s: durationS })) {
                            onFailureInjected?.();
                        }
                    }}
                >
                    Paketleme kesintisi · {durationS} s
                </button>
            </div>
            <h3>Canlı algoritma / H3 modu değiştir</h3>
            <div className="wt-tool-row">
                <select aria-label="Canlı politika" value={livePolicy} onChange={e => setLivePolicy(e.target.value as Policy)}>
                    {policies.map(p => <option key={p.id} value={p.id}>{policyLabel(p.id, policies)}</option>)}
                </select>
                <select aria-label="Canlı H3 kesinti modu" value={liveMode} onChange={e => setLiveMode(e.target.value as InterruptionMode)}>
                    {modes.map(m => <option key={m.id} value={m.id}>{interruptionModeLabel(m.id, modes)}</option>)}
                </select>
                <button disabled={disabled} onClick={() => session.send({ action: 'SET_POLICY', policy: livePolicy, interruption_mode: liveMode })}>
                    Uygula ve yeniden planla
                </button>
            </div>
        </div>
        <div>
            <h3>Çok bölgeli canlı sipariş ekle</h3>
            <div className="wt-tool-row">
                {state.config.zones.map(z => (
                    <label key={z.id}>
                        <input
                            type="checkbox"
                            checked={zones.includes(z.id)}
                            onChange={e => setZones(v => e.target.checked ? [...v, z.id] : v.filter(id => id !== z.id))}
                        />
                        {z.id}
                    </label>
                ))}
                <button
                    disabled={disabled || !zones.length}
                    onClick={async () => {
                        if (await session.send({ action: 'ADD_ORDER', order_id: `LIVE-${crypto.randomUUID().slice(0, 8)}`, zones, due_after_s: 120 })) {
                            onOrderInjected?.();
                        }
                    }}
                >
                    Sipariş ekle
                </button>
            </div>
            <p className="wt-muted">Seçili her bölgeden bir bileşen oluşturulur. Kesintiler, politika değişiklikleri ve yeni siparişler doğrudan Python çekirdeğine gönderilir.</p>
        </div>
    </div>;
}
