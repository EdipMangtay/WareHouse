import { memo, useMemo, useState } from 'react';
import type { DecisionDiagnosticRecord } from './diagnosticsTypes';
import { fmt, interruptionModeLabel, TRIGGER_NAMES } from './presentation';

const INTERRUPTION_SET = new Set([
    'robot_failure',
    'belt_stop',
    'packing_failure',
    'robot_restored',
    'belt_restarted',
    'packing_restored',
    'preparation_delay',
    'physical_repair',
]);

export const ReplanningViewer = memo(function ReplanningViewer({
    diagnostics,
}: {
    diagnostics: DecisionDiagnosticRecord[];
}) {
    const [onlyInterruptions, setOnlyInterruptions] = useState(false);
    const [selectedId, setSelectedId] = useState<string>('');

    const filtered = useMemo(
        () =>
            onlyInterruptions
                ? diagnostics.filter(d => d.replanning_diff.triggers.some(t => INTERRUPTION_SET.has(t)))
                : diagnostics,
        [diagnostics, onlyInterruptions],
    );

    const active = useMemo(
        () => filtered.find(d => d.decision_id === selectedId) ?? filtered[filtered.length - 1] ?? null,
        [filtered, selectedId],
    );

    if (!diagnostics.length) {
        return <p className="wt-muted">Yeniden planlama olayı henüz oluşmadı. Bir arıza enjekte edip adım ilerletin.</p>;
    }

    const rd = active?.replanning_diff;
    const before = rd?.resource_state_before;
    const after = rd?.resource_state_after;
    const comp = rd?.comparable_objective;

    return (
        <div className="lab-replan-panel" data-testid="replanning-viewer">
            <div className="lab-panel-title">
                <div>
                    <span className="wt-eyebrow">ÖNCE / SONRA YENİDEN PLANLAMA İNCELEYİCİSİ · H3</span>
                    <h2>Kesinti, Taahhüt Koruma ve Plan Geçişi</h2>
                </div>
                <div className="lab-replan-controls">
                    <label className="lab-inline-check">
                        <input
                            type="checkbox"
                            checked={onlyInterruptions}
                            onChange={e => setOnlyInterruptions(e.target.checked)}
                        />
                        Yalnızca kesintiler
                    </label>
                    <select
                        aria-label="Yeniden planlama olayı seç"
                        value={active?.decision_id ?? ''}
                        onChange={e => setSelectedId(e.target.value)}
                    >
                        {[...filtered].reverse().map(d => (
                            <option key={d.decision_id} value={d.decision_id}>
                                {d.decision_id} · v{d.plan_version ?? '?'} · t={fmt(d.time_s)} s · {d.replanning_diff.triggers.map(t => TRIGGER_NAMES[t] ?? t).join('+')}
                            </option>
                        ))}
                    </select>
                </div>
            </div>

            {!rd || !before || !after ? (
                <p className="wt-muted">Bu filtreye uyan kesinti tetikli yeniden planlama olayı henüz kaydedilmedi.</p>
            ) : (
                <>
                    <div className="lab-facts">
                        <span>Tetikleyici <b>{rd.triggers.map(t => TRIGGER_NAMES[t] ?? t).join(', ')}</b></span>
                        <span>Plan Sürümü <b>v{rd.plan_version ?? '—'}</b></span>
                        <span>H3 Modu / Tepki <b>{interruptionModeLabel(rd.interruption_mode)} ({rd.response_type})</b></span>
                        <span>Geçersiz Rezervasyon <b>{rd.invalidated_reservations.length}</b></span>
                        <span>Korunan Taahhüt <b>{rd.preserved_commitments.length}</b></span>
                        <span>Kurtarma Süresi <b>{rd.recovery_metrics.recovery_duration_s != null ? `${fmt(rd.recovery_metrics.recovery_duration_s, 1)} s` : 'Aktif / yok'}</b></span>
                    </div>

                    {/* Comparable-State Objective & H3 Simple-Repair Counterfactual */}
                    {comp && (
                        <div className="lab-replan-compare">
                            <h3>Karşılaştırılabilir Durumda Denklem 1 Farkı & H3 Kıyaslaması (Kohort |O_t| = {comp.cohort_size})</h3>
                            <div className="lab-facts">
                                <span>
                                    Eski Plan (Olay Sonrası)
                                    <b>{comp.original_plan_objective_s != null ? `${fmt(comp.original_plan_objective_s, 2)} s` : comp.original_plan_feasible === false ? 'Geçersiz' : '—'}</b>
                                </span>
                                <span>
                                    Yeni Plan ({interruptionModeLabel(rd.interruption_mode)})
                                    <b>{comp.revised_plan_objective_s != null ? `${fmt(comp.revised_plan_objective_s, 2)} s` : comp.revised_plan_feasible === false ? 'Geçersiz' : '—'}</b>
                                </span>
                                <span>
                                    Δ (Yeni − Eski)
                                    <b className={(comp.delta_revised_minus_original_s ?? 0) <= 0 ? 'wt-good-cell' : 'wt-bad-cell'}>
                                        {comp.delta_revised_minus_original_s != null
                                            ? `${comp.delta_revised_minus_original_s > 0 ? '+' : ''}${comp.delta_revised_minus_original_s.toFixed(2)} s`
                                            : '—'}
                                    </b>
                                </span>
                                <span>
                                    H3 Basit Onarım (Karşı-Olgusal)
                                    <b>{comp.simple_repair_counterfactual_objective_s != null ? `${fmt(comp.simple_repair_counterfactual_objective_s, 2)} s` : '—'}</b>
                                </span>
                                <span>
                                    Δ (Yeniden Plan − Basit Onarım)
                                    <b className={(comp.delta_replan_minus_simple_repair_s ?? 0) <= 0 ? 'wt-good-cell' : 'wt-bad-cell'}>
                                        {comp.delta_replan_minus_simple_repair_s != null
                                            ? `${comp.delta_replan_minus_simple_repair_s > 0 ? '+' : ''}${comp.delta_replan_minus_simple_repair_s.toFixed(2)} s`
                                            : '—'}
                                    </b>
                                </span>
                            </div>
                            {comp.note && <p className="wt-muted">{comp.note}</p>}
                        </div>
                    )}

                    {/* Before vs After Resource State */}
                    <h3>Kaynak Durumu (Olay Öncesi ↔ Olay Sonrası)</h3>
                    <div className="wt-table-scroll">
                        <table>
                            <thead><tr><th>Kaynak</th><th>Olay Öncesi (t={fmt(before.time_s)} s)</th><th>Olay Sonrası (t={fmt(after.time_s)} s)</th></tr></thead>
                            <tbody>
                                <tr>
                                    <td>Ortak Konveyör</td>
                                    <td>{before.belt_stopped ? `DURDU (${fmt(before.belt_restore_at_s)} s)` : `Aktif (${before.on_belt_carriers} taşıyıcı)`}</td>
                                    <td className={after.belt_stopped ? 'wt-bad-cell' : ''}>{after.belt_stopped ? `DURDU (${fmt(after.belt_restore_at_s)} s)` : `Aktif (${after.on_belt_carriers} taşıyıcı)`}</td>
                                </tr>
                                <tr>
                                    <td>Arızalı Robotlar</td>
                                    <td>{before.failed_robots.join(', ') || 'Yok'}</td>
                                    <td className={after.failed_robots.length ? 'wt-bad-cell' : ''}>{after.failed_robots.join(', ') || 'Yok'}</td>
                                </tr>
                                <tr>
                                    <td>Arızalı Paketleme</td>
                                    <td>{before.failed_packing_stations.join(', ') || 'Yok'}</td>
                                    <td className={after.failed_packing_stations.length ? 'wt-bad-cell' : ''}>{after.failed_packing_stations.join(', ') || 'Yok'}</td>
                                </tr>
                                <tr>
                                    <td>Birleştirme Yuvaları</td>
                                    <td className="wt-mono">{before.consolidation_reserved}/{before.consolidation_capacity}</td>
                                    <td className="wt-mono">{after.consolidation_reserved}/{after.consolidation_capacity}</td>
                                </tr>
                                <tr>
                                    <td>Yerel Tamponlar</td>
                                    <td className="wt-mono">{Object.entries(before.local_buffer_claims).map(([z, v]) => `${z}:${v}/${before.local_buffer_capacities[z]}`).join(' · ')}</td>
                                    <td className="wt-mono">{Object.entries(after.local_buffer_claims).map(([z, v]) => `${z}:${v}/${after.local_buffer_capacities[z]}`).join(' · ')}</td>
                                </tr>
                                <tr>
                                    <td>Açık / Paketleme Kuyruğu</td>
                                    <td className="wt-mono">{before.open_orders} açık · {before.waiting_packing} paket bekliyor</td>
                                    <td className="wt-mono">{after.open_orders} açık · {after.waiting_packing} paket bekliyor</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    {/* Old vs New Preparation & Conveyor Priority Shifts */}
                    <div className="lab-priorities">
                        <div>
                            <b>Değişen Hazırlama Öncelikleri ({rd.changed_priorities?.preparation_changed_count ?? 0})</b>
                            <ol>
                                {(rd.revised_plan?.preparation ?? []).slice(0, 12).map(tid => {
                                    const sh = rd.changed_priorities?.preparation_rank_shifts?.[tid];
                                    return <li key={`rp-${tid}`}>{tid}{sh ? <em className="lab-shift"> ({sh > 0 ? `+${sh}` : sh})</em> : null}</li>;
                                })}
                            </ol>
                        </div>
                        <div>
                            <b>Değişen Konveyör Öncelikleri ({rd.changed_priorities?.conveyor_changed_count ?? 0})</b>
                            <ol>
                                {(rd.revised_plan?.conveyor ?? []).slice(0, 12).map(tid => {
                                    const sh = rd.changed_priorities?.conveyor_rank_shifts?.[tid];
                                    return <li key={`rc-${tid}`}>{tid}{sh ? <em className="lab-shift"> ({sh > 0 ? `+${sh}` : sh})</em> : null}</li>;
                                })}
                            </ol>
                        </div>
                        <div>
                            <b>Geçersiz Rezervasyonlar ({rd.invalidated_reservations.length})</b>
                            {rd.invalidated_reservations.length ? (
                                <ul>
                                    {rd.invalidated_reservations.map((inv, idx) => (
                                        <li key={idx}>{inv.task_id} ({inv.zone_id}) eski {fmt(inv.old_entry_s)} s — <code>{inv.reason}</code></li>
                                    ))}
                                </ul>
                            ) : <p className="wt-muted">Geçersiz kalan rezervasyon yok.</p>}
                        </div>
                        <div>
                            <b>Korunan Bağlı Taahhütler ({rd.preserved_commitments.length})</b>
                            {rd.preserved_commitments.length ? (
                                <ul>
                                    {rd.preserved_commitments.map(c => (
                                        <li key={c.task_id}>{c.task_id} ({c.zone_id}): {fmt(c.entry_s)}–{fmt(c.exit_s)} s</li>
                                    ))}
                                </ul>
                            ) : <p className="wt-muted">Yakın vadeli bağlı taahhüt yok.</p>}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
});
