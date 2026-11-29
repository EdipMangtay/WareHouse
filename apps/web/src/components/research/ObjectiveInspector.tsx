import { memo, useMemo, useState } from 'react';
import type { DecisionDiagnosticRecord } from './diagnosticsTypes';
import { fmt, TRIGGER_NAMES } from './presentation';

export const ObjectiveInspector = memo(function ObjectiveInspector({
    diagnostics,
    realizedMeanS,
}: {
    diagnostics: DecisionDiagnosticRecord[];
    realizedMeanS: number | null | undefined;
}) {
    const [selectedDecisionId, setSelectedDecisionId] = useState<string>('');
    const [candidateIndex, setCandidateIndex] = useState<number>(-1); // -1 => selected plan
    const [compareIndex, setCompareIndex] = useState<number | null>(null);

    const active = useMemo(
        () => diagnostics.find(d => d.decision_id === selectedDecisionId) ?? diagnostics[diagnostics.length - 1] ?? null,
        [diagnostics, selectedDecisionId],
    );

    if (!active) {
        return <p className="wt-muted">İlk karar adımından sonra gerçek Denklem 1 amaç fonksiyonu hesaplaması burada görünür.</p>;
    }

    const obj = active.objective_inspector;
    const candidates = obj.evaluated_candidates;
    const primary = candidateIndex >= 0 && candidateIndex < candidates.length
        ? candidates[candidateIndex]
        : obj.selected_candidate;
    const compare = compareIndex != null && compareIndex >= 0 && compareIndex < candidates.length
        ? candidates[compareIndex]
        : null;

    return (
        <div className="lab-obj-panel" data-testid="objective-inspector">
            <div className="lab-panel-title">
                <div>
                    <span className="wt-eyebrow">DENKLEM 1 · MATEMATİKSEL AMAÇ DENETÇİSİ</span>
                    <h2>{obj.equation}</h2>
                </div>
                <select
                    aria-label="Amaç denetçisi karar seçimi"
                    value={active.decision_id}
                    onChange={e => {
                        setSelectedDecisionId(e.target.value);
                        setCandidateIndex(-1);
                        setCompareIndex(null);
                    }}
                >
                    {[...diagnostics].reverse().map(d => (
                        <option key={d.decision_id} value={d.decision_id}>
                            {d.decision_id} · t={fmt(d.time_s)} s · {d.policy_code} · {TRIGGER_NAMES[d.trigger] ?? d.trigger}
                            {d.objective_inspector.predicted_objective_s != null ? ` · J=${fmt(d.objective_inspector.predicted_objective_s, 2)} s` : ''}
                        </option>
                    ))}
                </select>
            </div>

            {/* Distinct Predicted vs Realized KPI Banner */}
            <div className="lab-facts">
                <span>
                    Tahmini Amaç J(X, t)
                    <b>{obj.predicted_objective_s != null ? `${fmt(obj.predicted_objective_s, 3)} s` : 'Hesaplanmadı'}</b>
                </span>
                <span>
                    Gerçekleşen Ort. Tamamlanma
                    <b>{realizedMeanS != null ? `${fmt(realizedMeanS, 2)} s` : 'Henüz yok'}</b>
                </span>
                <span>
                    Çizelge Tahmini (ScheduleBuilder)
                    <b>{obj.estimated_schedule_mean_s != null ? `${fmt(obj.estimated_schedule_mean_s, 2)} s` : '—'}</b>
                </span>
                <span>
                    Açık Sipariş Kohortu |O_t|
                    <b>{obj.cohort_size} sipariş</b>
                </span>
                <span>
                    Sınıflandırma
                    <b>{obj.objective_classification ?? '—'}</b>
                </span>
                <span>
                    Değerlendirilen Aday
                    <b>{obj.uses_candidate_search ? candidates.length : '0 (Kural / Onarım)'}</b>
                </span>
            </div>

            {!obj.uses_candidate_search ? (
                <div className="wt-warning-box" role="status" data-testid="non-search-notice">
                    <strong>Aday Arama Amacı Üretilmedi:</strong> {obj.non_search_reason}
                    {' '}Deterministik veya basit-onarım politikalarında sahte amaç fonksiyonu hesaplaması gösterilmez.
                </div>
            ) : (
                <>
                    {/* Candidate Selector & Side-by-Side Candidate Comparison */}
                    <div className="lab-obj-selectors">
                        <label>
                            İncelenen Plan
                            <select
                                aria-label="İncelenen aday plan"
                                value={candidateIndex}
                                onChange={e => setCandidateIndex(Number(e.target.value))}
                            >
                                <option value={-1}>Seçilen Plan (J={fmt(obj.selected_candidate?.predicted_objective_s, 3)} s)</option>
                                {candidates.map((c, idx) => (
                                    <option key={idx} value={idx}>
                                        {c.label} · {c.feasible ? `J=${fmt(c.predicted_objective_s ?? c.score, 3)} s` : c.classification}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label>
                            Karşılaştır (Opsiyonel)
                            <select
                                aria-label="Karşılaştırılacak aday plan"
                                value={compareIndex ?? ''}
                                onChange={e => setCompareIndex(e.target.value === '' ? null : Number(e.target.value))}
                            >
                                <option value="">Karşılaştırma kapalı</option>
                                {candidates.map((c, idx) => (
                                    <option key={idx} value={idx}>
                                        {c.label} · {c.feasible ? `J=${fmt(c.predicted_objective_s ?? c.score, 3)} s` : c.classification}
                                    </option>
                                ))}
                            </select>
                        </label>
                    </div>

                    {primary && (
                        <>
                            <div className="lab-obj-status-bar">
                                <span className={`wt-status-pill ${primary.feasible && !primary.has_incomplete_penalty ? 'done' : 'error'}`}>
                                    {primary.classification}
                                </span>
                                {primary.has_incomplete_penalty && (
                                    <span className="wt-status-pill error">Eksik Sipariş Cezası Etkin (predicted_objective_s = null)</span>
                                )}
                                {primary.timed_out && (
                                    <span className="wt-status-pill error">Teknik Zaman Aşımı (TIMEOUT)</span>
                                )}
                                {primary.infeasibility_reason && (
                                    <span className="wt-status-pill error">Red Gerekçesi: {primary.infeasibility_reason}</span>
                                )}
                                <small className="wt-muted">
                                    Ufuk içi: {primary.completed_in_horizon} · Tamamlama kuralı: {primary.completed_by_completion_rule} · Açık kalan: {primary.open_orders_after_rollout}
                                </small>
                            </div>

                            {compare && (
                                <div className="lab-compare-strip">
                                    <span><b>{primary.label}:</b> {primary.predicted_objective_s != null ? `${fmt(primary.predicted_objective_s, 3)} s` : primary.classification}</span>
                                    <span>vs</span>
                                    <span><b>{compare.label}:</b> {compare.predicted_objective_s != null ? `${fmt(compare.predicted_objective_s, 3)} s` : compare.classification}</span>
                                    {primary.predicted_objective_s != null && compare.predicted_objective_s != null && (
                                        <strong className={primary.predicted_objective_s <= compare.predicted_objective_s ? 'wt-good-cell' : 'wt-bad-cell'}>
                                            Δ = {fmt(primary.predicted_objective_s - compare.predicted_objective_s, 3)} s
                                        </strong>
                                    )}
                                </div>
                            )}

                            <div className="wt-table-scroll">
                                <table data-testid="objective-order-table">
                                    <thead>
                                        <tr>
                                            <th>Sipariş</th>
                                            <th>Bölgeler</th>
                                            <th>Geliş r_o (s)</th>
                                            <th>Tahmini Bitiş Ĉ_o(X) (s)</th>
                                            <th>Tahmini Akış (Ĉ_o - r_o)</th>
                                            <th>Amaca Katkı (s)</th>
                                            <th>Kaynak</th>
                                            <th>Gerçekleşen Bitiş / Akış</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {primary.orders.map(row => (
                                            <tr key={row.order_id}>
                                                <td className="wt-mono"><b>{row.order_id}</b></td>
                                                <td>{row.zones.join(', ')}</td>
                                                <td className="wt-mono">{fmt(row.arrival_s, 2)}</td>
                                                <td className="wt-mono">{fmt(row.predicted_completion_s, 2)}</td>
                                                <td className="wt-mono">{fmt(row.predicted_flow_s, 2)}</td>
                                                <td className="wt-mono"><b>{fmt(row.contribution_s, 4)}</b></td>
                                                <td>{row.completion_source}</td>
                                                <td className="wt-mono">
                                                    {row.actual_completed_s != null
                                                        ? `${fmt(row.actual_completed_s, 2)} s (${fmt(row.actual_flow_s, 2)} s)`
                                                        : 'Açık'}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot>
                                        <tr>
                                            <td colSpan={4}><b>Toplam Kohort ({primary.cohort_size} sipariş)</b></td>
                                            <td className="wt-mono"><b>∑ = {fmt(primary.total_predicted_flow_s, 3)} s</b></td>
                                            <td className="wt-mono"><b>J(X,t) = {fmt(primary.predicted_objective_s, 4)} s</b></td>
                                            <td colSpan={2} className="wt-muted">Birimler: simülasyon saniyesi (s)</td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        </>
                    )}
                </>
            )}

            {/* Decision Variables, Mathematical Constraints & Active Parameters */}
            <details className="lab-math-meta">
                <summary>Karar Değişkenleri, Matematiksel Kısıtlar (C1–C7) ve Aktif Parametreler</summary>
                <div className="lab-priorities">
                    <div>
                        <b>Karar Değişkenleri</b>
                        <ul>
                            <li>Hazırlama: {obj.decision_variables.preparation_priority}</li>
                            <li>Konveyör: {obj.decision_variables.conveyor_priority}</li>
                        </ul>
                        <b style={{ display: 'block', marginTop: 10 }}>Aktif Parametreler & Birimler</b>
                        <ul>
                            {Object.entries(obj.parameters)
                                .filter(([k]) => k !== 'units')
                                .map(([k, v]) => <li key={k}>{k}: <b>{String(v ?? '—')}</b></li>)}
                        </ul>
                    </div>
                    <div>
                        <b>Sert Fiziksel Kısıtlar (Yumuşatılamaz)</b>
                        <ul>
                            {obj.constraints.map(con => (
                                <li key={con.id}><b>{con.id} ({con.label}):</b> <code>{con.expression}</code></li>
                            ))}
                        </ul>
                    </div>
                </div>
            </details>
        </div>
    );
});
