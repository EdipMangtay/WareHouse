import { useState } from 'react';
import type { ConvergenceRecord, Decision } from '../../../../../packages/contracts/research';
import { fmt, interruptionModeLabel, POLICY_SPECS, TRIGGER_NAMES } from './presentation';

function ConvergenceSparkline({ records }: { records: ConvergenceRecord[] }) {
    const pts = records.filter(r => r.best_score != null);
    if (pts.length < 2) return null;
    const ys = pts.map(p => p.best_score!);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const span = Math.max(1e-6, maxY - minY);
    const w = 260, h = 64, pad = 8;
    const coords = pts.map((p, idx) => {
        const x = pad + (idx / (pts.length - 1)) * (w - 2 * pad);
        const y = h - pad - ((p.best_score! - minY) / span) * (h - 2 * pad);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    return (
        <div className="lab-convergence-chart">
            <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" aria-label="GWO yakınsama eğrisi">
                <rect x={0} y={0} width={w} height={h} rx={4} fill="#f4f8f7" stroke="#d5e1e3"/>
                <polyline fill="none" stroke="#167a84" strokeWidth={2} points={coords}/>
                {pts.map((p, idx) => {
                    const x = pad + (idx / (pts.length - 1)) * (w - 2 * pad);
                    const y = h - pad - ((p.best_score! - minY) / span) * (h - 2 * pad);
                    return <circle key={p.generation} cx={x} cy={y} r={2.5} fill="#167a84"/>;
                })}
            </svg>
            <small className="lab-muted">En iyi J(X,t): {fmt(ys[0], 2)} s → {fmt(ys[ys.length - 1], 2)} s ({pts.length} nesil)</small>
        </div>
    );
}

export function DecisionInspector({ decisions }: { decisions: Decision[] }) {
    const [id, setId] = useState('');
    const decision = decisions.find(d => d.id === id) ?? decisions[decisions.length - 1];
    const policySpec = decision ? POLICY_SPECS[decision.policy] : null;
    const constraints = decision?.active_constraints;
    const triggers = decision?.triggers?.length ? decision.triggers : decision ? [decision.trigger] : [];

    return <section className="lab-panel lab-decisions" aria-label="Decision Inspector">
        <div className="lab-panel-title">
            <h2>Decision Inspector</h2>
            <select aria-label="Karar kaydı" value={decision?.id ?? ''} onChange={e => setId(e.target.value)}>
                {[...decisions].reverse().map(d => (
                    <option key={d.id} value={d.id}>
                        {d.id} · v{d.plan_version ?? '?'} · {d.time_s.toFixed(1)} s · {d.policy_code ?? POLICY_SPECS[d.policy].code} · {TRIGGER_NAMES[d.trigger] ?? d.trigger}
                    </option>
                ))}
            </select>
        </div>

        {decision ? <>
            <p>
                <strong>{decision.policy_name ?? policySpec?.name ?? decision.policy}</strong>{' '}
                (<code>{decision.policy}</code> · Plan <b>v{decision.plan_version ?? '—'}</b> · {interruptionModeLabel(decision.interruption_mode)} · <code>{decision.response_type ?? 'full_replan'}</code>)
                {' — '}{decision.explanation}
            </p>

            <div className="lab-facts">
                <span>Tetikleyici <b>{triggers.map(t => TRIGGER_NAMES[t] ?? t).join(', ')}</b></span>
                <span>Plan sürümü <b>v{decision.plan_version ?? '—'}</b></span>
                <span>Tahmini amaç J(X,t) <b>{decision.predicted_objective_s != null ? `${decision.predicted_objective_s.toFixed(2)} s` : '—'}</b></span>
                <span>Çizelge tahmini ort. <b>{decision.estimated_mean_completion_s != null ? `${decision.estimated_mean_completion_s.toFixed(2)} s` : '—'}</b></span>
                <span>Hesaplama süresi <b>{decision.compute_ms.toFixed(2)} ms{decision.time_limit_ms ? ` / ${decision.time_limit_ms} ms` : ''}</b></span>
                <span>Aday değerlendirme <b>{decision.evaluations} / {decision.budget}</b></span>
                <span>Algoritma tohumu <b>{decision.algorithm_seed ?? '—'}</b></span>
                <span>Bağlılık aralığı <b>{decision.commitment_s} s</b></span>
                <span>Korunan bağlılık <b>{decision.preserved_commitments?.length ?? 0}</b></span>
                <span>Geçersiz / toplam revizyon <b>{decision.invalidated_reservations?.length ?? 0} / {decision.reservation_revisions_cumulative ?? '—'}</b></span>
                <span>Öncelik değişimi <b>{decision.changed_priorities?.any_changed ? `${decision.changed_priorities.preparation_changed_count}H / ${decision.changed_priorities.conveyor_changed_count}K` : 'Yok'}</b></span>
                {decision.recovery_duration_s != null && <span>Kurtarma süresi <b>{decision.recovery_duration_s.toFixed(1)} s</b></span>}
            </div>

            {decision.fallback && (
                <div className="wt-warning-box" role="status">
                    <strong>Fallback etkin:</strong> {decision.fallback_reason ?? 'Arama uygulanabilir aday bulamadı; ortak fiziksel denetimden geçen referans plan kullanılıyor.'}
                </div>
            )}

            {decision.timed_out && (
                <div className="wt-warning-box" role="status">
                    <strong>Süre sınırına ulaşıldı:</strong> Hesaplama {decision.time_limit_ms} ms limitini aştığı için arama erken durduruldu; bulunan en iyi geçerli aday uygulandı.
                </div>
            )}

            {constraints && (
                <div className="lab-constraints" aria-label="Aktif fiziksel kısıtlar">
                    <strong>Aktif fiziksel kısıtlar (t = {decision.time_s.toFixed(1)} s):</strong>
                    <div className="lab-constraint-chips">
                        <span className={constraints.belt_stopped ? 'chip-alert' : 'chip-ok'}>
                            Konveyör: {constraints.belt_stopped ? `DURDU (geri dönüş ${fmt(constraints.belt_restore_at_s)} s)` : 'Aktif'}
                        </span>
                        <span className={constraints.failed_robots.length ? 'chip-alert' : 'chip-ok'}>
                            Arızalı robotlar: {constraints.failed_robots.length ? constraints.failed_robots.join(', ') : 'Yok'}
                        </span>
                        {constraints.charging_robots.length > 0 && (
                            <span className="chip-warn">Şarjda: {constraints.charging_robots.join(', ')}</span>
                        )}
                        <span className={constraints.failed_packing_stations.length ? 'chip-alert' : 'chip-ok'}>
                            Arızalı paketleme: {constraints.failed_packing_stations.length ? constraints.failed_packing_stations.join(', ') : 'Yok'}
                        </span>
                        <span className={constraints.consolidation_saturated ? 'chip-warn' : 'chip-ok'}>
                            Birleştirme: {constraints.consolidation_reserved}/{constraints.consolidation_capacity} yuva{constraints.consolidation_saturated ? ' (DOLU)' : ''}
                        </span>
                        <span className={constraints.saturated_local_buffers.length ? 'chip-warn' : 'chip-ok'}>
                            Dolu yerel tampon: {constraints.saturated_local_buffers.length ? constraints.saturated_local_buffers.join(', ') : 'Yok'}
                        </span>
                        <span className="chip-neutral">
                            Tamponlar: {Object.entries(constraints.local_buffer_claims).map(([z, v]) => `${z} ${v}/${constraints.local_buffer_capacities[z]}`).join(' · ')}
                        </span>
                        <span className="chip-neutral">Açık sipariş kohortu: {constraints.open_orders_in_cohort}</span>
                    </div>
                </div>
            )}

            <p className="lab-muted">
                Robot atama kuralı: {decision.robot_rule}. Kohort: {decision.cohort.join(', ') || '—'}. Planlama ufku: {decision.planning_horizon_s ?? '—'} s · tamamlama kuralı: {decision.completion_rule ?? 'fifo'}.
                {decision.search_stats?.feasible_ratio != null && ` · Geçerli aday oranı: ${(decision.search_stats.feasible_ratio * 100).toFixed(1)}% (benzersiz ${decision.search_stats.unique_candidates}, tekrar ${decision.search_stats.duplicate_candidates}).`}
            </p>

            <details>
                <summary>Önceki plan ↔ Seçilen plan karşılaştırması ({decision.changed_priorities?.any_changed ? 'Değişti' : 'Aynı'})</summary>
                <div className="lab-priorities">
                    <div>
                        <b>Önceki hazırlama ({decision.original_plan?.preparation.length ?? 0})</b>
                        <ol>{(decision.original_plan?.preparation ?? []).slice(0, 20).map(t => <li key={`op-${t}`}>{t}</li>)}</ol>
                    </div>
                    <div>
                        <b>Seçilen hazırlama ({decision.preparation.length})</b>
                        <ol>{decision.preparation.slice(0, 20).map(t => {
                            const shift = decision.changed_priorities?.preparation_rank_shifts?.[t];
                            return <li key={`np-${t}`}>{t}{shift ? <em className="lab-shift"> ({shift > 0 ? `+${shift}` : shift})</em> : null}</li>;
                        })}</ol>
                    </div>
                    <div>
                        <b>Önceki konveyör ({decision.original_plan?.conveyor.length ?? 0})</b>
                        <ol>{(decision.original_plan?.conveyor ?? []).slice(0, 20).map(t => <li key={`oc-${t}`}>{t}</li>)}</ol>
                    </div>
                    <div>
                        <b>Seçilen konveyör ({decision.conveyor.length})</b>
                        <ol>{decision.conveyor.slice(0, 20).map(t => {
                            const shift = decision.changed_priorities?.conveyor_rank_shifts?.[t];
                            return <li key={`nc-${t}`}>{t}{shift ? <em className="lab-shift"> ({shift > 0 ? `+${shift}` : shift})</em> : null}</li>;
                        })}</ol>
                    </div>
                </div>
            </details>

            {((decision.preserved_commitments?.length ?? 0) > 0 || (decision.invalidated_reservations?.length ?? 0) > 0) && (
                <details>
                    <summary>Korunan bağlılıklar ({decision.preserved_commitments?.length ?? 0}) ve geçersiz/revize rezervasyonlar ({decision.invalidated_reservations?.length ?? 0})</summary>
                    <div className="lab-priorities">
                        <div>
                            <b>Korunan bağlılıklar</b>
                            {decision.preserved_commitments?.length ? (
                                <ul>{decision.preserved_commitments.map(c => (
                                    <li key={c.task_id}>{c.task_id} ({c.zone_id} · {c.order_id}): giriş {fmt(c.entry_s)} s → çıkış {fmt(c.exit_s)} s</li>
                                ))}</ul>
                            ) : <p className="lab-muted">Yok</p>}
                        </div>
                        <div>
                            <b>Geçersiz kılınan rezervasyonlar</b>
                            {decision.invalidated_reservations?.length ? (
                                <ul>{decision.invalidated_reservations.map((inv, idx) => (
                                    <li key={`${inv.task_id}-${idx}`}>{inv.task_id} ({inv.zone_id} · {inv.order_id}): eski giriş {fmt(inv.old_entry_s)} s — <code>{inv.reason}</code></li>
                                ))}</ul>
                            ) : <p className="lab-muted">Yok</p>}
                        </div>
                    </div>
                </details>
            )}

            {decision.convergence && decision.convergence.length > 0 && (
                <details open>
                    <summary>Optimizasyon yakınsaması ({decision.convergence.length} nesil · popülasyon {decision.population_size ?? '—'})</summary>
                    <ConvergenceSparkline records={decision.convergence}/>
                    <div className="lab-table-wrap">
                        <table>
                            <thead>
                                <tr><th>Nesil</th><th>Aşama</th><th>a</th><th>En iyi J(X,t)</th><th>Nesil ort.</th><th>Geçerli</th><th>Benzersiz/Tekrar</th></tr>
                            </thead>
                            <tbody>
                                {decision.convergence.map(g => (
                                    <tr key={`${g.generation}-${g.phase}`}>
                                        <td>{g.generation}</td>
                                        <td>{g.phase}</td>
                                        <td>{g.a != null ? g.a.toFixed(2) : '—'}</td>
                                        <td>{g.best_score != null ? `${g.best_score.toFixed(2)} s` : '—'}</td>
                                        <td>{g.generation_mean_score != null ? `${g.generation_mean_score.toFixed(2)} s` : '—'}</td>
                                        <td>{g.feasible_in_generation}/{g.evaluated_in_generation}</td>
                                        <td>{g.unique_candidates}/{g.duplicate_candidates}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </details>
            )}

            {decision.candidates.length ? (
                <div className="lab-table-wrap">
                    <table>
                        <thead>
                            <tr><th>Aday</th><th>Operatör / Kurt</th><th>Tahmini J(X,t) (s)</th><th>Sınıf</th><th>Açık sipariş</th><th>Fiziksel uygunluk</th></tr>
                        </thead>
                        <tbody>
                            {decision.candidates.map(c => (
                                <tr key={c.evaluation}>
                                    <td>{c.evaluation}{c.duplicate ? ' (tekrar)' : ''}</td>
                                    <td>{c.operator ?? (c.generation != null ? `G${c.generation}·W${c.wolf_index ?? '?'}` : '—')}</td>
                                    <td>{(c.predicted_objective_s ?? c.score)?.toFixed(2) ?? '—'}{c.has_incomplete_penalty ? ' (cezalı)' : ''}</td>
                                    <td>{c.classification ?? '—'}</td>
                                    <td>{c.open_orders}</td>
                                    <td>{c.feasible ? 'Geçerli' : `Geçersiz${c.infeasibility_reason ? ` (${c.infeasibility_reason})` : ''}`}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <p className="lab-muted">Bu kararda alternatif aday araması yapılmadı ({decision.policy_code ?? decision.policy} kural/onarım modu).</p>
            )}
        </> : <p className="lab-muted">İlk simülasyon adımıyla birlikte gerçek karar kayıtları burada görünür.</p>}
    </section>;
}
