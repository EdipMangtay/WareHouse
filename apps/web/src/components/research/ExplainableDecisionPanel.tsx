import { memo, useMemo, useState } from 'react';
import type { DecisionDiagnosticRecord } from './diagnosticsTypes';
import { fmt, TRIGGER_NAMES } from './presentation';

export const ExplainableDecisionPanel = memo(function ExplainableDecisionPanel({
    diagnostics,
}: {
    diagnostics: DecisionDiagnosticRecord[];
}) {
    const [selectedId, setSelectedId] = useState<string>('');
    const active = useMemo(
        () => diagnostics.find(d => d.decision_id === selectedId) ?? diagnostics[diagnostics.length - 1] ?? null,
        [diagnostics, selectedId],
    );

    if (!active) {
        return <p className="wt-muted">Karar kaydı henüz oluşmadı. Simülasyonu başlatın veya adım ilerletin.</p>;
    }

    const exp = active.explainability;

    return (
        <div className="lab-explain-panel" data-testid="explainable-decision-panel">
            <div className="lab-panel-title">
                <div>
                    <span className="wt-eyebrow">AÇIKLANABİLİR KARAR DENETÇİSİ · {exp.policy_code}</span>
                    <h2>{exp.policy_name}</h2>
                </div>
                <select
                    aria-label="Açıklanabilir karar seçimi"
                    value={active.decision_id}
                    onChange={e => setSelectedId(e.target.value)}
                >
                    {[...diagnostics].reverse().map(d => (
                        <option key={d.decision_id} value={d.decision_id}>
                            {d.decision_id} · v{d.plan_version ?? '?'} · t={fmt(d.time_s)} s · {d.policy_code} · {TRIGGER_NAMES[d.trigger] ?? d.trigger}
                        </option>
                    ))}
                </select>
            </div>

            <p className="mp-engine-desc">{exp.rule_summary}</p>

            {/* Controlled vs Fixed Decision Variables */}
            <div className="lab-priorities">
                <div>
                    <b>Bu Modelin Yönettiği Değişkenler</b>
                    {exp.controlled_variables.length ? (
                        <ul>{exp.controlled_variables.map(v => <li key={v}>{v}</li>)}</ul>
                    ) : (
                        <p className="wt-muted">Aday araması yok — öncelikler deterministik kuralla belirlenir.</p>
                    )}
                </div>
                <div>
                    <b>Sabit Kalan Fiziksel Kurallar (Tüm Modellerde Özdeş)</b>
                    <ul>{exp.fixed_variables.map(v => <li key={v}>{v}</li>)}</ul>
                </div>
            </div>

            {/* Zone Agent Decisions & Robot Assignments */}
            <h3>Bölge Ajanı (Zone Agent) Kararları & Robot Atamaları</h3>
            <div className="lab-zone-agents-grid">
                {exp.zone_agent_decisions.map(z => (
                    <div key={z.zone_id} className={`lab-za-card ${z.backpressure_active ? 'backpressure' : ''}`}>
                        <div className="lab-za-head">
                            <b>{z.zone_id}</b>
                            <span>Tampon {z.buffer_claims}/{z.buffer_slots} · Kuyruk {z.queued_tasks}</span>
                        </div>
                        {z.backpressure_active && <small className="wt-error-text">Geri basınç etkin (tampon dolu)</small>}
                        <ul className="lab-za-robots">
                            {z.robot_assignments.map(ra => (
                                <li key={ra.robot_id}>
                                    <code>{ra.robot_id}</code>
                                    <span>{ra.state}</span>
                                    <b>{ra.task_id ?? '—'}</b>
                                </li>
                            ))}
                        </ul>
                    </div>
                ))}
            </div>

            {/* Local Search Neighborhood Visualization (B4) */}
            {exp.local_search_moves.length > 0 && (
                <>
                    <h3>Yerel Arama (B4) Komşuluk Hareketleri (Relocation · Insertion · Swap)</h3>
                    <div className="wt-table-scroll">
                        <table data-testid="local-search-moves-table">
                            <thead>
                                <tr>
                                    <th>Eval</th>
                                    <th>Operatör</th>
                                    <th>Kapsam</th>
                                    <th>Değişen Görevler (İndeks Kayması)</th>
                                    <th>Önceki / Aday Skor</th>
                                    <th>Δ (s)</th>
                                    <th>Sonuç</th>
                                </tr>
                            </thead>
                            <tbody>
                                {exp.local_search_moves.map(m => (
                                    <tr key={m.evaluation} className={m.accepted ? 'mp-row-highlight' : ''}>
                                        <td className="wt-mono">#{m.evaluation}</td>
                                        <td><code>{m.operator}</code></td>
                                        <td>{m.scope}</td>
                                        <td className="wt-mono">
                                            {[...m.changed_preparation.slice(0, 3).map(c => `H:${c.task_id}(${c.from_index}→${c.to_index})`),
                                              ...m.changed_conveyor.slice(0, 3).map(c => `K:${c.task_id}(${c.from_index}→${c.to_index})`)].join(' · ') || 'Tohum / değişim yok'}
                                        </td>
                                        <td className="wt-mono">{fmt(m.incumbent_score_before, 2)} / {fmt(m.candidate_score, 2)} s</td>
                                        <td className="wt-mono">{m.delta_s != null ? `${m.delta_s > 0 ? '+' : ''}${m.delta_s.toFixed(2)}` : '—'}</td>
                                        <td>
                                            <span className={`wt-status-pill ${m.accepted ? 'done' : ''}`}>
                                                {m.accepted ? 'Kabul edildi' : m.duplicate ? 'Tekrar' : 'Reddedildi'}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>
            )}

            {/* Eligible vs Deferred Tasks with Exact Rule Keys */}
            <h3>Seçilen & Uygun Görev Sıralaması ({exp.eligible_tasks.length})</h3>
            <div className="wt-table-scroll">
                <table>
                    <thead>
                        <tr>
                            <th>Sıra (H/K)</th>
                            <th>Görev / Sipariş</th>
                            <th>Bölge</th>
                            <th>Durum / Robot</th>
                            <th>Son Eksik?</th>
                            <th>due_s / arrival_s</th>
                            <th>Planlı Başlangıç → Bant Girişi</th>
                        </tr>
                    </thead>
                    <tbody>
                        {exp.eligible_tasks.slice(0, 20).map(t => (
                            <tr key={t.task_id}>
                                <td className="wt-mono">#{t.prep_rank} / #{t.conveyor_rank}</td>
                                <td className="wt-mono"><b>{t.task_id}</b> <small>{t.order_id}</small></td>
                                <td>{t.zone_id}</td>
                                <td>{t.status}{t.robot_id ? ` · ${t.robot_id}` : ''}</td>
                                <td>{t.is_last_missing ? 'Evet (1 eksik)' : `${t.missing_components} eksik`}</td>
                                <td className="wt-mono">{fmt(t.due_s, 1)} / {fmt(t.arrival_s, 1)} s</td>
                                <td className="wt-mono">{fmt(t.planned_start_s, 1)} → {fmt(t.planned_entry_s, 1)} s</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {exp.deferred_tasks.length > 0 && (
                <>
                    <h3>Ertelenen / Engellenen Görevler ({exp.deferred_tasks.length})</h3>
                    <div className="wt-table-scroll">
                        <table>
                            <thead><tr><th>Görev</th><th>Sipariş</th><th>Bölge</th><th>Fiziksel Erteleme Gerekçesi</th></tr></thead>
                            <tbody>
                                {exp.deferred_tasks.slice(0, 15).map(t => (
                                    <tr key={t.task_id}>
                                        <td className="wt-mono">{t.task_id}</td>
                                        <td className="wt-mono">{t.order_id}</td>
                                        <td>{t.zone_id}</td>
                                        <td><code>{t.reason}</code></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>
            )}

            {/* 7 Hard Constraint Checks */}
            <div className="lab-constraint-chips" style={{ marginTop: 12 }}>
                {exp.constraint_checks.map(cc => (
                    <span key={cc.code} className={cc.passed ? 'chip-ok' : 'chip-alert'}>
                        ✓ {cc.code}: {cc.name}
                    </span>
                ))}
            </div>
        </div>
    );
});
