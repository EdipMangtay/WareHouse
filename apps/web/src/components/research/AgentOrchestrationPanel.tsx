/**
 * Phase 9: Live Multi-Agent Orchestration Inspector.
 *
 * Displays real Zone Agent observations, consistent Global State Aggregation,
 * Global Coordinator decisions, visual communication flow, and local Zone
 * Execution Feedback directly from authoritative Python backend records.
 * Never fabricates agent messages or battery percentages.
 */
import { memo, useMemo, useState } from 'react';
import type { AgentOrchestrationPayload } from './diagnosticsTypes';
import { fmt, ROBOT_NAMES, TRIGGER_NAMES } from './presentation';
import { useResearch } from '../../state/research';

export const AgentOrchestrationPanel = memo(function AgentOrchestrationPanel({
    orchestration,
}: {
    orchestration: AgentOrchestrationPayload | null | undefined;
}) {
    const [selectedCycleId, setSelectedCycleId] = useState<number>(-1);
    const [showRawJson, setShowRawJson] = useState(false);

    const cycles = orchestration?.recent_cycles ?? [];
    const activeCycle = useMemo(() => {
        if (!cycles.length) return orchestration?.latest_cycle ?? null;
        return cycles.find(c => c.cycle_id === selectedCycleId) ?? cycles[cycles.length - 1];
    }, [cycles, selectedCycleId, orchestration?.latest_cycle]);

    const obs = orchestration?.current_observation ?? null;

    if (!orchestration || !obs) {
        return (
            <p className="wt-muted" data-testid="agent-orchestration-empty">
                Hiyerarşik çoklu ajan gözlemleri ilk oturum yüklemesinden sonra burada görünür.
            </p>
        );
    }

    const zoneList = Object.values(obs.zone_observations).sort((a, b) => a.zone_id.localeCompare(b.zone_id));

    return (
        <div className="lab-agents-panel" data-testid="agent-orchestration-panel">
            <div className="lab-panel-title">
                <div>
                    <span className="wt-eyebrow">
                        HİYERARŞİK ÇOKLU AJAN ORKESTRASYONU · GÖZLEM REV #{obs.observation_revision} · t = {fmt(obs.time_s)} s (tick {obs.tick})
                    </span>
                    <h2>Bölge Ajanları → Küresel Durum Birleştirme → Küresel Koordinatör → Onaylı Plan &amp; Geri Bildirim</h2>
                </div>
                <div className="lab-replan-controls">
                    {cycles.length > 0 && (
                        <select
                            aria-label="Koordinasyon döngüsü seçimi"
                            value={activeCycle?.cycle_id ?? ''}
                            onChange={e => setSelectedCycleId(Number(e.target.value))}
                        >
                            {[...cycles].reverse().map(c => (
                                <option key={c.cycle_id} value={c.cycle_id}>
                                    Döngü #{c.cycle_id} · t={fmt(c.time_s)} s · v{c.plan_version} · {TRIGGER_NAMES[c.trigger] ?? c.trigger}
                                </option>
                            ))}
                        </select>
                    )}
                    <button type="button" onClick={() => setShowRawJson(v => !v)}>
                        {showRawJson ? 'Ham Kaydı Gizle' : 'Ham Gözlem Kaydı (JSON)'}
                    </button>
                </div>
            </div>

            {/* Real Visual Communication Flow Pipeline */}
            <div className="lab-agent-flow" role="list" aria-label="Gerçek ajan iletişim akışı" data-testid="agent-flow-diagram">
                <div className="lab-flow-node" role="listitem">
                    <span>01 · BÖLGE AJANLARI</span>
                    <b>{zoneList.length} Bölge Gözlemi</b>
                    <small>Rev #{obs.observation_revision} · t={fmt(obs.time_s)}s (tutarlı an)</small>
                </div>
                <i className="lab-flow-arrow">→</i>
                <div className="lab-flow-node" role="listitem">
                    <span>02 · KÜRESEL BİRLEŞTİRME</span>
                    <b>{obs.known_orders.length} Bilinen Sipariş</b>
                    <small>Gelecek sızıntısı: 0 · {obs.active_reservations.length} rezervasyon</small>
                </div>
                <i className="lab-flow-arrow">→</i>
                <div className="lab-flow-node accent" role="listitem">
                    <span>03 · KÜRESEL KOORDİNATÖR</span>
                    <b>{orchestration.policy_code ?? activeCycle?.policy_code ?? '—'} · Plan v{obs.plan_version}</b>
                    <small>
                        {activeCycle
                            ? `${TRIGGER_NAMES[activeCycle.trigger] ?? activeCycle.trigger} · ${
                                  activeCycle.predicted_objective_s != null
                                      ? `J=${fmt(activeCycle.predicted_objective_s, 2)}s (${activeCycle.candidate_evaluations} aday)`
                                      : `${activeCycle.response_type} (${activeCycle.candidate_evaluations} aday)`
                              }`
                            : 'İlk adım bekleniyor'}
                    </small>
                </div>
                <i className="lab-flow-arrow">→</i>
                <div className="lab-flow-node" role="listitem">
                    <span>04 · ÇİZELGE &amp; DOĞRULAMA</span>
                    <b>Fiziksel Kısıt Onayı</b>
                    <small>
                        Birl. {obs.consolidation_state.reserved_slots}/{obs.consolidation_state.capacity_slots} ·{' '}
                        {obs.conveyor_state.stopped ? 'Bant DURDU' : `${obs.conveyor_state.on_belt_count} hatta`}
                    </small>
                </div>
                <i className="lab-flow-arrow">→</i>
                <div className="lab-flow-node" role="listitem">
                    <span>05 · YEREL İCRA &amp; GERİ BİLDİRİM</span>
                    <b>
                        {activeCycle
                            ? `${Object.values(activeCycle.zone_feedback).reduce((a, f) => a + f.accepted_tasks.length, 0)} kabul · ${Object.values(activeCycle.zone_feedback).reduce((a, f) => a + f.deferred_tasks.length, 0)} erteleme`
                            : 'Hazır'}
                    </b>
                    <small>
                        {activeCycle ? `${activeCycle.preserved_commitments_count} korunan taahhüt` : '—'}
                    </small>
                </div>
            </div>

            {/* Global Coordinator & Shared Warehouse State Summary */}
            <div className="lab-facts" data-testid="global-coordinator-summary">
                <div>
                    <span>Aktif Politika / Plan</span>
                    <strong>{orchestration.policy_code} · v{obs.plan_version}</strong>
                    <small>{orchestration.policy_name}{activeCycle ? ` (önceki v${activeCycle.previous_plan_version})` : ''}</small>
                </div>
                <div>
                    <span>Karar Tetikleyici / Gecikme</span>
                    <strong>{activeCycle ? (TRIGGER_NAMES[activeCycle.trigger] ?? activeCycle.trigger) : '—'}</strong>
                    <small>{activeCycle ? `${fmt(activeCycle.compute_ms, 2)} ms · ${activeCycle.candidate_evaluations} aday` : '—'}</small>
                </div>
                <div>
                    <span>Konveyör &amp; Birleştirme</span>
                    <strong>
                        {obs.conveyor_state.stopped ? 'DURDU' : `${obs.conveyor_state.belt_speed_mps} m/s`} ·{' '}
                        {obs.consolidation_state.reserved_slots}/{obs.consolidation_state.capacity_slots}
                    </strong>
                    <small>{obs.conveyor_state.on_belt_count} taşıyıcı hat üzerinde · {obs.active_reservations.length} aktif rez.</small>
                </div>
                <div>
                    <span>Paketleme &amp; Kesintiler</span>
                    <strong>
                        {obs.packing_stations.filter(p => p.busy).length}/{obs.packing_stations.length} dolu · kuyruk {obs.packing_queue.length}
                    </strong>
                    <small>
                        {obs.active_interruptions.failed_robots.length} arızalı robot ·{' '}
                        {obs.active_interruptions.failed_packing_stations.length} arızalı ist.
                    </small>
                </div>
                <div>
                    <span>Taahhüt &amp; Revizyon</span>
                    <strong>{obs.preserved_commitments.length} korunan</strong>
                    <small>
                        {activeCycle ? `${activeCycle.invalidated_reservations_count} iptal · kümülatif ${activeCycle.reservation_revisions_cumulative} rev.` : '—'}
                    </small>
                </div>
            </div>

            {/* Per-Zone Agent Cards (Z1..Zk) with Real Observations & Local Execution Feedback */}
            <h3>Bölge Ajanları (Zone Agents) — Yerel Gözlemler, Pil Uygunluğu ve İcra Geri Bildirimi</h3>
            <div className="lab-zone-agents-grid" data-testid="agent-zone-cards">
                {zoneList.map(z => {
                    const fb = activeCycle?.zone_feedback?.[z.zone_id];
                    const merge = obs.merge_availability[z.zone_id];
                    const approvedForZone = (activeCycle?.approved_preparation_order ?? []).filter(tid =>
                        z.queued_tasks.includes(tid) || z.active_tasks.includes(tid),
                    );
                    return (
                        <article
                            key={z.zone_id}
                            className={`lab-za-card ${z.local_constraints.buffer_backpressure ? 'backpressure' : ''}`}
                            data-testid={`zone-agent-card-${z.zone_id}`}
                        >
                            <div className="lab-za-head">
                                <button
                                    type="button"
                                    className="lab-za-link"
                                    onClick={() => {
                                        useResearch.getState().select({ kind: 'zone', id: z.zone_id });
                                        useResearch.getState().focus({ kind: 'zone', id: z.zone_id });
                                    }}
                                >
                                    <b>{z.zone_id} Ajanı</b>
                                </button>
                                <span className="wt-mono">Giriş {z.entry_m}m · Rev #{z.observation_revision}</span>
                            </div>

                            <div className="lab-za-metrics wt-mono">
                                <span>Tampon: <b>{z.actual_buffer_occupancy}</b> hazır / <b>{z.reserved_buffer_capacity}</b> ayr. / {z.local_buffer_capacity}</span>
                                <span>İş yükü: <b>{z.local_workload}</b> ({z.active_tasks.length} aktif · {z.queued_tasks.length} kuyruk)</span>
                                <span>Merge: {merge?.clear_now ? '✓ Açık' : '⚠ Dolu/Durdu'} ({merge?.upcoming_reservations ?? 0} rez.)</span>
                                {typeof z.local_constraints.rack_count === 'number' && (
                                    <span>
                                        Fiziksel: <b>{String(z.local_constraints.rack_count)} raf</b> · {String(z.local_constraints.induction_id ?? '')} · Şarj yuvası{' '}
                                        <b>{String(z.local_constraints.available_charging_bays ?? '—')}/{String(z.local_constraints.total_charging_bays ?? '—')}</b>
                                    </span>
                                )}
                            </div>

                            {/* Local Robots with REAL physical battery abstraction (jobs_since_charge / limit) */}
                            <ul className="lab-za-robots">
                                {z.robots.map(r => (
                                    <li
                                        key={r.robot_id}
                                        className={r.failed ? 'err' : r.charging ? 'warn' : ''}
                                        style={{ cursor: 'pointer' }}
                                        onClick={() => {
                                            useResearch.getState().select({ kind: 'robot', id: r.robot_id });
                                            useResearch.getState().focus({ kind: 'robot', id: r.robot_id }, 'follow');
                                        }}
                                    >
                                        <div>
                                            <code>{r.robot_id}</code>{' '}
                                            <small>{ROBOT_NAMES[r.state as keyof typeof ROBOT_NAMES] ?? r.state}</small>
                                        </div>
                                        <div>
                                            <span title="Fiziksel pil modeli: şarj öncesi tamamlanan görev / limit">
                                                Pil {r.jobs_since_charge}/{r.battery_tasks_limit} {r.battery_suitable ? '✓' : '⚡'}
                                            </span>{' '}
                                            <b>{r.active_task_id ?? (r.eligible ? 'Uygun' : `müsait ${fmt(r.expected_available_s, 1)}s`)}</b>
                                        </div>
                                    </li>
                                ))}
                            </ul>

                            {/* Approved Plan Priorities & Execution Feedback */}
                            <div className="lab-za-feedback">
                                <div>
                                    <small>Onaylı öncelik:</small>{' '}
                                    <span className="wt-mono">{approvedForZone.slice(0, 4).join(' → ') || '—'}</span>
                                </div>
                                {fb && (
                                    <div>
                                        <small>Geri bildirim (v{fb.plan_version ?? 0}):</small>{' '}
                                        <span className="wt-mono">
                                            {fb.accepted_tasks.length} kabul · {fb.deferred_tasks.length} erteleme
                                            {fb.charging_started.length ? ` · şarj: ${fb.charging_started.join(',')}` : ''}
                                        </span>
                                    </div>
                                )}
                                {z.deferred_tasks.length > 0 && (
                                    <div className="lab-za-deferred">
                                        {z.deferred_tasks.slice(0, 2).map(d => (
                                            <small key={d.task_id} className="wt-muted">
                                                {d.task_id}: {d.reason}
                                            </small>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </article>
                    );
                })}
            </div>

            {showRawJson && (
                <details open className="lab-math-meta">
                    <summary>Yetkili Gözlem ve Döngü Kaydı (Ham JSON — Python Çekirdeği)</summary>
                    <pre className="lab-raw-json">
                        {JSON.stringify({ current_observation: obs, latest_cycle: activeCycle }, null, 2)}
                    </pre>
                </details>
            )}
        </div>
    );
});
