import { memo, useEffect, useState } from 'react';
import type { Policy } from '../../../../../packages/contracts/research';
import {
    batchReportUrl,
    researchApi,
    researchUrl,
    sessionReportUrl,
} from '../../services/research';
import type { BatchJobData, SavedCaseSummary } from './diagnosticsTypes';
import { fmt, POLICY_LIST, SCENARIO_NAMES } from './presentation';
import { Icon } from './Icon';

export const ReportBatchCenter = memo(function ReportBatchCenter({
    sessionId,
    scenario,
    scenarios,
    onBatchComplete,
    onReportExported,
}: {
    sessionId: string | null;
    scenario: string;
    scenarios: string[];
    onBatchComplete?: () => void;
    onReportExported?: () => void;
}) {
    const [caseName, setCaseName] = useState(`Vaka_${scenario}`);
    const [caseNotes, setCaseNotes] = useState('');
    const [savedCases, setSavedCases] = useState<SavedCaseSummary[]>([]);
    const [saveMsg, setSaveMsg] = useState('');
    const [saving, setSaving] = useState(false);

    // Multi-Seed Batch Runner State
    const [batchScenario, setBatchScenario] = useState(scenario);
    const [batchSeeds, setBatchSeeds] = useState(3);
    const [batchBudget, setBatchBudget] = useState(6);
    const [batchPolicies, setBatchPolicies] = useState<Policy[]>(['fifo', 'order_aware', 'gwo_conveyor', 'local_search', 'gwo_integrated']);
    const [includeH3, setIncludeH3] = useState(false);
    const [selectedCaseId, setSelectedCaseId] = useState('');
    const [activeJob, setActiveJob] = useState<BatchJobData | null>(null);
    const [batchError, setBatchError] = useState('');

    useEffect(() => {
        setBatchScenario(scenario);
        setCaseName(`Vaka_${scenario}`);
    }, [scenario]);

    useEffect(() => {
        researchApi.cases().then(r => setSavedCases(r.cases)).catch(() => {});
    }, []);

    useEffect(() => {
        if (!activeJob || activeJob.status !== 'RUNNING') return;
        const timer = setInterval(async () => {
            try {
                const updated = await researchApi.getBatch(activeJob.job_id);
                setActiveJob(updated);
                if (updated.status === 'COMPLETED') {
                    clearInterval(timer);
                    onBatchComplete?.();
                } else if (updated.status === 'FAILED') {
                    clearInterval(timer);
                }
            } catch {
                clearInterval(timer);
            }
        }, 600);
        return () => clearInterval(timer);
    }, [activeJob?.job_id, activeJob?.status, onBatchComplete]);

    async function handleSaveCase() {
        if (!sessionId || !caseName.trim()) return;
        setSaving(true);
        setSaveMsg('');
        try {
            const saved = await researchApi.saveCase(sessionId, { name: caseName.trim(), notes: caseNotes.trim() });
            setSaveMsg(`Kaydedildi: ${saved.case_id}`);
            const list = await researchApi.cases();
            setSavedCases(list.cases);
        } catch (err) {
            setSaveMsg(`Hata: ${(err as Error).message}`);
        } finally {
            setSaving(false);
        }
    }

    async function handleStartBatch() {
        if (!batchPolicies.length) return;
        setBatchError('');
        try {
            const job = await researchApi.startBatch({
                scenario: batchScenario,
                warehouse_profile: batchScenario.startsWith('large_') ? 'large_warehouse_v1' : 'benchmark_4zone',
                policies: batchPolicies,
                seeds: batchSeeds,
                seed_start: 3001,
                algorithm_seed: 7,
                search_budget: batchBudget,
                population_size: Math.min(4, Math.max(3, batchBudget)),
                interruption_mode: 'replanning',
                include_simple_repair_h3: includeH3,
                predictor: 'historical',
                case_id: selectedCaseId || null,
            });
            setActiveJob(job);
        } catch (err) {
            setBatchError((err as Error).message);
        }
    }

    return (
        <div className="lab-report-panel" data-testid="report-batch-center">
            <div className="lab-report-grid">
                {/* Left: Save Live Case & Export Multi-Format Live Session Report */}
                <div className="lab-stress-card">
                    <span className="wt-eyebrow">CANLI VAKA & RAPOR DIŞA AKTARIMI</span>
                    <h3>Tekrarlanabilir Vaka Kaydet & Rapor İndir</h3>
                    {sessionId ? (
                        <>
                            <div className="lab-save-row">
                                <input
                                    aria-label="Vaka adı"
                                    value={caseName}
                                    onChange={e => setCaseName(e.target.value)}
                                    placeholder="Örn. Stres_Vaka_01"
                                />
                                <input
                                    aria-label="Vaka notları"
                                    value={caseNotes}
                                    onChange={e => setCaseNotes(e.target.value)}
                                    placeholder="Kısa araştırma notu…"
                                />
                                <button type="button" className="wt-primary" disabled={saving} onClick={handleSaveCase} data-testid="save-case-btn">
                                    {saving ? 'Kaydediliyor…' : 'Vakayı Kaydet'}
                                </button>
                            </div>
                            {saveMsg && <p className="wt-muted" style={{ marginTop: 6 }}>{saveMsg}</p>}

                            <h3 style={{ marginTop: 14 }}>Canlı Oturum Bilimsel Raporları</h3>
                            <div className="lab-export-buttons">
                                {(['pdf', 'csv', 'json', 'svg'] as const).map(f => (
                                    <a
                                        key={f}
                                        className="wt-download"
                                        data-testid={`export-session-${f}`}
                                        href={sessionReportUrl(sessionId, f)}
                                        onClick={() => onReportExported?.()}
                                    >
                                        <Icon name="download" size={14}/>{f.toUpperCase()} İndir
                                    </a>
                                ))}
                                <a className="wt-download" href={researchUrl(`/sessions/${sessionId}/export`)} onClick={() => onReportExported?.()}>
                                    <Icon name="download" size={14}/>Tam ZIP Arşivi
                                </a>
                            </div>
                        </>
                    ) : (
                        <p className="wt-muted">Canlı rapor dışa aktarımı için önce bir simülasyon oturumu başlatın.</p>
                    )}

                    {savedCases.length > 0 && (
                        <div style={{ marginTop: 14 }}>
                            <h3>Kaydedilmiş Vakalar ({savedCases.length})</h3>
                            <div className="wt-table-scroll" style={{ maxHeight: 140 }}>
                                <table>
                                    <thead><tr><th>Vaka</th><th>Senaryo</th><th>Politika</th><th>Tamamlanan / Ort.</th></tr></thead>
                                    <tbody>
                                        {savedCases.slice(0, 8).map(c => (
                                            <tr key={c.case_id}>
                                                <td><b>{c.name}</b></td>
                                                <td>{SCENARIO_NAMES[c.scenario] ?? c.scenario}</td>
                                                <td><code>{c.policy}</code></td>
                                                <td className="wt-mono">{c.completed_orders ?? 0} · {fmt(c.mean_completion_s, 1)} s</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </div>

                {/* Right: Multi-Seed Batch Experiment Center */}
                <div className="lab-stress-card">
                    <span className="wt-eyebrow">ÇOKLU TOHUM TOPLU DENEY MERKEZİ</span>
                    <h3>CRN-Eşleştirmeli Çoklu Tohum Deneyi Başlat</h3>
                    <div className="lab-stress-form">
                        <label>Senaryo
                            <select value={batchScenario} onChange={e => setBatchScenario(e.target.value)}>
                                {(scenarios.length ? scenarios : Object.keys(SCENARIO_NAMES)).map(sc => (
                                    <option key={sc} value={sc}>{SCENARIO_NAMES[sc] ?? sc}</option>
                                ))}
                            </select>
                        </label>
                        <label>Tohum Sayısı (2–30)
                            <input type="number" min={2} max={30} value={batchSeeds} onChange={e => setBatchSeeds(Math.max(2, Math.min(30, Number(e.target.value) || 3)))}/>
                        </label>
                        <label>Arama Bütçesi (B)
                            <input type="number" min={3} max={64} value={batchBudget} onChange={e => setBatchBudget(Math.max(3, Math.min(64, Number(e.target.value) || 6)))}/>
                        </label>
                        <label>Kayıtlı Vaka (Opsiyonel)
                            <select value={selectedCaseId} onChange={e => setSelectedCaseId(e.target.value)}>
                                <option value="">Standart senaryo</option>
                                {savedCases.map(c => <option key={c.case_id} value={c.case_id}>{c.name}</option>)}
                            </select>
                        </label>
                    </div>
                    <div className="wt-tool-row" style={{ margin: '10px 0' }}>
                        {POLICY_LIST.map(p => (
                            <label key={p.id}>
                                <input
                                    type="checkbox"
                                    checked={batchPolicies.includes(p.id)}
                                    onChange={e => setBatchPolicies(prev => e.target.checked ? [...prev, p.id] : prev.filter(x => x !== p.id))}
                                />
                                {p.code}
                            </label>
                        ))}
                        <label>
                            <input type="checkbox" checked={includeH3} onChange={e => setIncludeH3(e.target.checked)}/>
                            H3 Simple Repair ekle
                        </label>
                    </div>
                    <button
                        type="button"
                        className="wt-primary"
                        data-testid="start-batch-btn"
                        disabled={!batchPolicies.length || activeJob?.status === 'RUNNING'}
                        onClick={handleStartBatch}
                    >
                        {activeJob?.status === 'RUNNING'
                            ? `Çalışıyor (${activeJob.completed_runs}/${activeJob.total_runs})…`
                            : `Toplu Deneyi Başlat (${batchSeeds * (batchPolicies.length + (includeH3 ? 1 : 0))} koşu)`}
                    </button>
                    {batchError && <p className="wt-error-text" style={{ marginTop: 8 }}>{batchError}</p>}

                    {activeJob && (
                        <div className="lab-batch-result" data-testid="batch-job-result">
                            <div className="lab-batch-progress">
                                <span><b>{activeJob.job_id}</b> · {activeJob.status} ({activeJob.completed_runs}/{activeJob.total_runs} koşu)</span>
                                <progress value={activeJob.completed_runs} max={Math.max(1, activeJob.total_runs)}/>
                            </div>
                            {activeJob.status === 'COMPLETED' && (
                                <>
                                    <div className="lab-export-buttons" style={{ margin: '10px 0' }}>
                                        {(['pdf', 'csv', 'json', 'svg'] as const).map(f => (
                                            <a key={f} className="wt-download" href={batchReportUrl(activeJob.job_id, f)} onClick={() => onReportExported?.()}>
                                                <Icon name="download" size={14}/>Batch {f.toUpperCase()}
                                            </a>
                                        ))}
                                    </div>
                                    <div className="wt-table-scroll">
                                        <table>
                                            <thead><tr><th>Politika</th><th>Ort. (s)</th><th>Medyan</th><th>P95</th><th>Karar ms</th><th>Açık Sip.</th></tr></thead>
                                            <tbody>
                                                {Object.entries(activeJob.summary.policies ?? {}).map(([k, p]) => (
                                                    <tr key={k}>
                                                        <td><b>{p.policy_code}</b> ({p.interruption_mode === 'simple_repair' ? 'H3' : 'Replan'})</td>
                                                        <td className="wt-mono"><b>{fmt(p.mean_completion_s, 2)}</b></td>
                                                        <td className="wt-mono">{fmt(p.median_completion_s, 2)}</td>
                                                        <td className="wt-mono">{fmt(p.mean_p95_s, 2)}</td>
                                                        <td className="wt-mono">{fmt(p.mean_decision_ms, 2)}</td>
                                                        <td className="wt-mono">{p.total_open_orders}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                    {(activeJob.summary.paired_comparisons ?? []).length > 0 && (
                                        <div className="lab-constraint-chips" style={{ marginTop: 8 }}>
                                            {activeJob.summary.paired_comparisons!.map(pc => (
                                                <span key={pc.label} className={pc.mean_delta_s <= 0 ? 'chip-ok' : 'chip-warn'}>
                                                    {pc.label}: {pc.mean_delta_s > 0 ? '+' : ''}{pc.mean_delta_s.toFixed(2)} s ({pc.wins}W/{pc.ties}T/{pc.losses}L)
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
});
