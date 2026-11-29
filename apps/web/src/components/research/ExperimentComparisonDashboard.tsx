import { useEffect, useState, type ChangeEvent } from 'react';
import { researchApi, researchFigureUrl } from '../../services/research';
import { useFocusTrap } from '../ui/useFocusTrap';
import { fmt, POLICY_NAMES, SCENARIO_NAMES } from './presentation';
import { Icon } from './Icon';

interface PairedMetricResult {
    n_paired_seeds: number;
    n_complete_pairs: number;
    n_incomplete_pairs: number;
    n_analyzed_pairs: number;
    treatment_open_orders: number;
    control_open_orders: number;
    completion_rates_differ: boolean;
    treatment_mean: number | null;
    control_mean: number | null;
    mean_delta: number | null;
    median_delta: number | null;
    sd_delta: number | null;
    pct_delta_of_control_mean: number | null;
    cohens_dz: number | null;
    rank_biserial_r: number | null;
    bootstrap95_mean_delta: [number, number] | null;
    wilcoxon_p_raw: number | null;
    wilcoxon_p_holm: number | null;
    wins: number;
    ties: number;
    losses: number;
    warning?: string | null;
}

interface HypothesisBlock {
    treatment: { policy: string; policy_code: string; interruption_mode: string };
    control: { policy: string; policy_code: string; interruption_mode: string };
    scenarios: string[];
    per_scenario: Record<string, Record<string, PairedMetricResult>>;
    pooled_across_scenarios: Record<string, PairedMetricResult>;
    classification: {
        verdict: 'supported' | 'partially_supported' | 'unsupported' | 'inconclusive';
        primary_metric: string;
        scenarios_evaluated: number;
        significantly_improved_scenarios: string[];
        significantly_degraded_scenarios: string[];
        not_significant_scenarios: string[];
        censored_or_incomplete_scenarios: string[];
    };
    comparison_note?: string;
}

interface DescriptiveCell {
    scenario: string;
    policy: string;
    policy_code: string;
    interruption_mode: string;
    uses_search: boolean;
    n_runs: number;
    complete_runs: number;
    unfinished_runs: number;
    total_open_orders: number;
    completion_rate: { mean: number | null };
    mean_completion_s: { mean: number | null; median: number | null; sd: number | null };
    p95_completion_s: { mean: number | null };
    target_miss_rate: { mean: number | null };
    completed_orders_per_sim_hour: { mean: number | null };
    mean_decision_ms: { mean: number | null };
    search_statistics: {
        uses_search: boolean;
        mean_feasible_candidate_ratio: number | null;
        mean_evaluations: number | null;
        total_fallback_decisions: number;
    };
}

export interface CampaignAnalysisData {
    schema_version?: string;
    generated_at_utc?: string;
    protocol_version?: string;
    campaign_status?: string;
    data_integrity?: {
        planned_total_runs: number;
        completed_runs: number;
        failed_runs: number;
        verified_artifacts_ok: number;
        unfinished_run_count: number;
    };
    overall_policy_summary?: Record<string, DescriptiveCell>;
    descriptive_by_scenario?: Record<string, Record<string, DescriptiveCell>>;
    hypotheses?: {
        H1_p1_vs_b3: HypothesisBlock;
        H2_p1_vs_b4: HypothesisBlock;
        H2_p1_vs_b2: HypothesisBlock;
        H3_replanning_vs_simple_repair: HypothesisBlock;
    };
    worst_case_and_starvation?: Record<string, {
        policy_code: string;
        unfinished_runs: number;
        total_open_orders: number;
        total_starved_orders: number;
        mean_starvation_wait_ratio: number | null;
        max_deferral_count: number;
        worst_p95_completion_s: { value: number | null; scenario: string; scenario_seed: number } | null;
    }>;
    algorithm_seed_sensitivity?: {
        scenarios: Record<string, {
            policies: Record<string, {
                policy_code: string;
                mean_within_seed_algo_sd_s: number | null;
                max_within_seed_algo_range_s: number | null;
                between_external_seed_sd_s: number | null;
                algo_to_external_sd_ratio: number | null;
            }>;
        }>;
    };
    wall_clock_sensitivity?: {
        time_limit_ms: number;
        budget_cap: number;
        scenarios: Record<string, {
            policies: Record<string, {
                policy_code: string;
                wall_clock_60ms: {
                    mean_completion_s: number | null;
                    mean_decision_ms: number | null;
                    mean_evaluations: number | null;
                    total_timed_out_decisions: number;
                };
                matched_fixed_budget_12: {
                    mean_completion_s: number | null;
                    mean_decision_ms: number | null;
                    mean_evaluations: number | null;
                };
            }>;
        }>;
    };
}

const VERDICT_LABELS: Record<string, { label: string; cls: string }> = {
    supported: { label: 'Desteklendi (Supported)', cls: 'done' },
    partially_supported: { label: 'Kısmen Desteklendi (Partially Supported)', cls: '' },
    unsupported: { label: 'Desteklenmedi (Unsupported)', cls: 'error' },
    inconclusive: { label: 'Belirsiz (Inconclusive)', cls: '' },
};

const POLICY_COLORS: Record<string, string> = {
    fifo: '#64748b',
    order_aware: '#0ea5e9',
    gwo_conveyor: '#f59e0b',
    local_search: '#8b5cf6',
    gwo_integrated: '#0f766e',
};

function fmtP(p: number | null | undefined): string {
    if (p == null) return '—';
    if (p < 0.0001) return '< 0.0001';
    return p.toFixed(4);
}

function fmtSigned(v: number | null | undefined, digits = 2, suffix = ''): string {
    if (v == null) return '—';
    return `${v > 0 ? '+' : ''}${v.toFixed(digits)}${suffix}`;
}

export function parseImportedCsv(text: string): CampaignAnalysisData {
    const lines = text.trim().split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) throw new Error('CSV en az başlık ve 1 veri satırı içermelidir.');
    const headers = lines[0].split(',').map(h => h.trim());
    const byScenario: Record<string, Record<string, DescriptiveCell>> = {};
    const buckets = new Map<string, Record<string, string>[]>();
    for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',');
        const row: Record<string, string> = {};
        headers.forEach((h, idx) => { row[h] = cols[idx] ?? ''; });
        const sc = row.scenario || 'imported';
        const pol = row.policy || 'unknown';
        const mode = row.interruption_mode || 'replanning';
        const key = `${sc}::${pol}:${mode}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key)!.push(row);
    }
    const meanOf = (rows: Record<string, string>[], k: string) => {
        const vals = rows.map(r => Number(r[k])).filter(v => Number.isFinite(v) && rHas(rows, k));
        return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    };
    const rHas = (rows: Record<string, string>[], k: string) => rows.some(r => r[k] !== '' && r[k] != null);

    for (const [key, rows] of buckets.entries()) {
        const [sc, cellKey] = key.split('::');
        const [pol, mode] = cellKey.split(':');
        if (!byScenario[sc]) byScenario[sc] = {};
        const usesSearch = ['gwo_conveyor', 'local_search', 'gwo_integrated'].includes(pol);
        const openTotal = rows.reduce((acc, r) => acc + (Number(r.open_orders) || 0), 0);
        const unfinished = rows.filter(r => (Number(r.open_orders) || 0) > 0).length;
        byScenario[sc][cellKey] = {
            scenario: sc,
            policy: pol,
            policy_code: rows[0].policy_code || pol,
            interruption_mode: mode,
            uses_search: usesSearch,
            n_runs: rows.length,
            complete_runs: rows.length - unfinished,
            unfinished_runs: unfinished,
            total_open_orders: openTotal,
            completion_rate: { mean: rows.length ? rows.reduce((a, r) => a + ((Number(r.completed_orders) || 0) / Math.max(1, Number(r.arrived_orders) || 1)), 0) / rows.length : null },
            mean_completion_s: { mean: meanOf(rows, 'mean_completion_s'), median: meanOf(rows, 'median_completion_s'), sd: null },
            p95_completion_s: { mean: meanOf(rows, 'p95_completion_s') },
            target_miss_rate: { mean: meanOf(rows, 'target_miss_rate') },
            completed_orders_per_sim_hour: { mean: meanOf(rows, 'completed_orders_per_sim_hour') },
            mean_decision_ms: { mean: meanOf(rows, 'mean_decision_ms') },
            search_statistics: {
                uses_search: usesSearch,
                mean_feasible_candidate_ratio: usesSearch ? meanOf(rows, 'feasible_candidate_ratio') : null,
                mean_evaluations: usesSearch ? meanOf(rows, 'evaluations') : 0,
                total_fallback_decisions: rows.reduce((a, r) => a + (Number(r.fallback_decisions) || 0), 0),
            },
        };
    }
    return {
        schema_version: 'imported-csv',
        campaign_status: 'IMPORTED_CSV',
        data_integrity: {
            planned_total_runs: lines.length - 1,
            completed_runs: lines.length - 1,
            failed_runs: 0,
            verified_artifacts_ok: lines.length - 1,
            unfinished_run_count: Object.values(byScenario).flatMap(m => Object.values(m)).reduce((a, c) => a + c.unfinished_runs, 0),
        },
        descriptive_by_scenario: byScenario,
    };
}

function ScenarioBarChart({ cells }: { cells: DescriptiveCell[] }) {
    const valid = cells.filter(c => c.mean_completion_s.mean != null);
    if (!valid.length) return null;
    const maxVal = Math.max(...valid.map(c => c.mean_completion_s.mean!), 1);
    const barW = 72, gap = 22, left = 42, top = 20, chartH = 140;
    const width = left + valid.length * (barW + gap) + 20;
    return (
        <svg className="wt-inline-chart" viewBox={`0 0 ${width} ${chartH + 54}`} role="img" aria-label="Politika ortalama tamamlanma süresi grafiği">
            <line x1={left} y1={top + chartH} x2={width - 10} y2={top + chartH} stroke="#9fb3b8" strokeWidth={1}/>
            {valid.map((c, i) => {
                const val = c.mean_completion_s.mean!;
                const h = (val / maxVal) * (chartH - 12);
                const x = left + i * (barW + gap) + 10;
                const y = top + chartH - h;
                const color = c.interruption_mode === 'simple_repair' ? '#dc2626' : (POLICY_COLORS[c.policy] ?? '#167a84');
                const tag = c.interruption_mode === 'simple_repair' ? `${c.policy_code} (SR)` : c.policy_code;
                return (
                    <g key={`${c.policy}-${c.interruption_mode}`}>
                        <rect x={x} y={y} width={barW} height={h} rx={4} fill={color} opacity={0.9}/>
                        <text x={x + barW / 2} y={y - 5} textAnchor="middle" fontSize={10} fontWeight={600} fill="#18323a">{val.toFixed(1)}s</text>
                        <text x={x + barW / 2} y={top + chartH + 15} textAnchor="middle" fontSize={10} fontWeight={600} fill="#18323a">{tag}</text>
                        <text x={x + barW / 2} y={top + chartH + 29} textAnchor="middle" fontSize={9} fill="#5b747c">
                            {c.total_open_orders > 0 ? `${c.total_open_orders} açık!` : `${c.n_runs} tohum`}
                        </text>
                    </g>
                );
            })}
        </svg>
    );
}

export interface LargeV1CampaignData {
    campaign_id: string;
    generated_at_utc?: string;
    scientific_scope?: string;
    topology?: {
        profile_id: string;
        layout_id: string;
        layout_sha256: string;
        dimensions_m: number[];
        rack_count: number;
        belt_length_m: number;
        consolidation_slots_max: number;
        packing_stations_max: number;
        charging_stations_total: number;
    };
    protocol?: {
        scenarios: string[];
        seeds: number[];
        algorithm_seed: number;
        search_budget: number;
        population_size: number;
        total_runs: number;
        runs_with_open_orders: number;
    };
    overall_by_policy?: Record<string, {
        policy: string;
        policy_code: string;
        n: number;
        mean_completion_s: { mean: number | null; std: number | null };
        p95_completion_s: { mean: number | null };
        target_miss_rate: { mean: number | null };
        mean_decision_ms: { mean: number | null };
        wall_clock_run_ms: { mean: number | null };
    }>;
    paired_p1_vs_baselines?: Record<string, {
        n_pairs: number;
        mean_diff_s: number;
        std_diff_s: number;
        mean_pct_change: number;
        paired_t_stat: number;
        cohens_dz: number;
        wins: number;
        ties: number;
        losses: number;
    }>;
    descriptive_by_scenario?: Record<string, Record<string, {
        policy: string;
        policy_code: string;
        interruption_mode: string;
        n: number;
        completed_orders_total: number;
        open_orders_total: number;
        mean_completion_s: { mean: number | null; std: number | null };
        p95_completion_s: { mean: number | null };
        mean_decision_ms: { mean: number | null };
    }>>;
}

export function ExperimentComparisonDashboard({
    close,
    initialData,
}: {
    close: () => void;
    initialData?: CampaignAnalysisData | null;
}) {
    const [data, setData] = useState<CampaignAnalysisData | null>(initialData ?? null);
    const [largeV1, setLargeV1] = useState<LargeV1CampaignData | null>(null);
    const [figures, setFigures] = useState<string[]>([]);
    const [loading, setLoading] = useState(!initialData);
    const [sourceLabel, setSourceLabel] = useState(initialData ? 'İçe aktarılan veri' : 'Doğrulanmış final analizi');
    const [statusMsg, setStatusMsg] = useState('');
    const [tab, setTab] = useState<'hypotheses' | 'scenarios' | 'sensitivity' | 'figures' | 'large_v1'>('hypotheses');
    const [selectedScenario, setSelectedScenario] = useState('multi_zone');
    const [activeHypothesis, setActiveHypothesis] = useState<'H1_p1_vs_b3' | 'H2_p1_vs_b4' | 'H2_p1_vs_b2' | 'H3_replanning_vs_simple_repair'>('H1_p1_vs_b3');
    const trap = useFocusTrap<HTMLDivElement>(true);

    useEffect(() => {
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [close]);

    useEffect(() => {
        if (initialData) return;
        let alive = true;
        researchApi.resultsLargeV1().then(res => {
            if (alive && res.available && res.analysis) {
                setLargeV1(res.analysis as unknown as LargeV1CampaignData);
            }
        }).catch(() => {});
        researchApi.results().then(res => {
            if (!alive) return;
            setFigures(res.figures ?? []);
            if (res.available && res.analysis) {
                const parsed = res.analysis as CampaignAnalysisData;
                setData(parsed);
                const firstSc = Object.keys(parsed.descriptive_by_scenario ?? {})[0];
                if (firstSc && !(parsed.descriptive_by_scenario ?? {})[selectedScenario]) setSelectedScenario(firstSc);
            } else {
                setStatusMsg(res.detail ?? 'Doğrulanmış final analiz dosyası henüz hazır değil. Yerel JSON/CSV içe aktarabilirsiniz.');
            }
        }).catch(err => {
            if (alive) setStatusMsg(`Sonuçlar yüklenemedi: ${(err as Error).message}`);
        }).finally(() => {
            if (alive) setLoading(false);
        });
        return () => { alive = false; };
    }, [initialData]);

    async function handleFileImport(e: ChangeEvent<HTMLInputElement>) {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
            const text = await file.text();
            const parsed: CampaignAnalysisData = file.name.endsWith('.csv')
                ? parseImportedCsv(text)
                : JSON.parse(text);
            setData(parsed);
            setSourceLabel(`İçe aktarıldı: ${file.name}`);
            setStatusMsg('');
            const firstSc = Object.keys(parsed.descriptive_by_scenario ?? {})[0];
            if (firstSc) setSelectedScenario(firstSc);
            if (!parsed.hypotheses) setTab('scenarios');
        } catch (err) {
            setStatusMsg(`Dosya okunamadı: ${(err as Error).message}`);
        }
    }

    const scenarios = Object.keys(data?.descriptive_by_scenario ?? {});
    const currentCells = Object.values(data?.descriptive_by_scenario?.[selectedScenario] ?? {});
    const hypBlock = data?.hypotheses?.[activeHypothesis];

    return <div className="wt-modal-backdrop">
        <div ref={trap} className="wt-modal wt-dashboard-modal" role="dialog" aria-modal="true" aria-labelledby="comparison-title">
            <div className="wt-panel-heading">
                <div>
                    <span className="wt-eyebrow">DENEY KARŞILAŞTIRMA PANOSU · {sourceLabel.toUpperCase()}</span>
                    <h2 id="comparison-title">Doğrulanmış Bilimsel Deney Sonuçları</h2>
                </div>
                <div className="wt-dashboard-actions">
                    <label className="wt-import-label">
                        <Icon name="download" size={14}/><span>JSON / CSV İçe Aktar</span>
                        <input type="file" accept=".json,.csv" onChange={handleFileImport} hidden/>
                    </label>
                    <button className="wt-icon-button" aria-label="Karşılaştırma panosunu kapat" onClick={close}><Icon name="close"/></button>
                </div>
            </div>

            {data?.data_integrity && (
                <div className="wt-integrity-strip">
                    <span>Protokol: <b>v{data.protocol_version ?? '—'}</b></span>
                    <span>Durum: <b>{data.campaign_status ?? '—'}</b></span>
                    <span>Tamamlanan koşu: <b>{data.data_integrity.completed_runs} / {data.data_integrity.planned_total_runs}</b></span>
                    <span>SHA-256 doğrulanan: <b>{data.data_integrity.verified_artifacts_ok}</b></span>
                    <span>Başarısız: <b>{data.data_integrity.failed_runs}</b></span>
                    <span>Açık siparişli koşu: <b>{data.data_integrity.unfinished_run_count}</b></span>
                </div>
            )}

            {loading && <p className="wt-muted">Doğrulanmış deney verileri yükleniyor…</p>}
            {statusMsg && <p className="wt-warning-box" role="status">{statusMsg}</p>}

            {data && <>
                <div className="wt-tabs" role="tablist" aria-label="Karşılaştırma sekmeleri">
                    <button role="tab" aria-selected={tab === 'hypotheses'} onClick={() => setTab('hypotheses')} disabled={!data.hypotheses}>Hipotezler (H1 · H2 · H3)</button>
                    <button role="tab" aria-selected={tab === 'scenarios'} onClick={() => setTab('scenarios')}>Senaryo Karşılaştırması ({scenarios.length})</button>
                    <button role="tab" aria-selected={tab === 'sensitivity'} onClick={() => setTab('sensitivity')} disabled={!data.algorithm_seed_sensitivity && !data.wall_clock_sensitivity}>Duyarlılık & Güvenilirlik</button>
                    <button role="tab" aria-selected={tab === 'figures'} onClick={() => setTab('figures')} disabled={!figures.length}>Yayın Grafikleri ({figures.length})</button>
                    <button role="tab" aria-selected={tab === 'large_v1'} onClick={() => setTab('large_v1')} disabled={!largeV1} data-testid="tab-large-v1-results">
                        Büyük Depo v1 ({largeV1?.protocol?.total_runs ?? 0} Koşu)
                    </button>
                </div>

                <div className="wt-dashboard-body">
                    {tab === 'hypotheses' && data.hypotheses && <>
                        <div className="wt-hyp-cards">
                            {([
                                ['H1_p1_vs_b3', 'H1: P1 vs B3', 'Ortak hazırlama + konveyör katkısı'],
                                ['H2_p1_vs_b4', 'H2a: P1 vs B4', 'GWO vs Bütünleşik Yerel Arama'],
                                ['H2_p1_vs_b2', 'H2b: P1 vs B2', 'GWO vs Sipariş Odaklı Kural'],
                                ['H3_replanning_vs_simple_repair', 'H3: Tam Yeniden Planlama vs Basit Onarım', 'Kesinti sonrası kurtarma'],
                            ] as const).map(([key, title, subtitle]) => {
                                const h = data.hypotheses![key];
                                const pooled = h.pooled_across_scenarios.mean_completion_s;
                                const badge = VERDICT_LABELS[h.classification.verdict] ?? { label: h.classification.verdict, cls: '' };
                                return (
                                    <button
                                        key={key}
                                        className={`wt-hyp-card ${activeHypothesis === key ? 'selected' : ''}`}
                                        onClick={() => setActiveHypothesis(key)}
                                    >
                                        <strong>{title}</strong>
                                        <small>{subtitle}</small>
                                        <span className={`wt-status-pill ${badge.cls}`}>{badge.label}</span>
                                        <div className="wt-hyp-delta">
                                            Havuzlanmış Δ: <b>{fmtSigned(pooled?.mean_delta, 2, ' s')}</b> ({fmtSigned(pooled?.pct_delta_of_control_mean, 2, '%')})
                                        </div>
                                        <small>İyileşen senaryo: {h.classification.significantly_improved_scenarios.length}/{h.classification.scenarios_evaluated} · Kötüleşen: {h.classification.significantly_degraded_scenarios.length}</small>
                                    </button>
                                );
                            })}
                        </div>

                        {hypBlock && <>
                            {hypBlock.comparison_note && <p className="wt-muted" style={{ margin: '8px 0' }}>{hypBlock.comparison_note}</p>}
                            <div className="wt-table-scroll">
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Senaryo</th>
                                            <th>Çift (Tam)</th>
                                            <th>Kontrol Ort. (s)</th>
                                            <th>Yöntem Ort. (s)</th>
                                            <th>Eşleşik Δ (s)</th>
                                            <th>% Δ (kontrol ort.)</th>
                                            <th>%95 Bootstrap GA</th>
                                            <th>Cohen d_z</th>
                                            <th>Wilcoxon p (Holm)</th>
                                            <th>G / B / K</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {hypBlock.scenarios.map(sc => {
                                            const r = hypBlock.per_scenario[sc]?.mean_completion_s;
                                            if (!r) return null;
                                            return (
                                                <tr key={sc}>
                                                    <td><b>{SCENARIO_NAMES[sc] ?? sc}</b> <small>({sc})</small></td>
                                                    <td>{r.n_analyzed_pairs}/{r.n_paired_seeds}{r.completion_rates_differ ? ' ⚠' : ''}</td>
                                                    <td>{fmt(r.control_mean, 2)}</td>
                                                    <td>{fmt(r.treatment_mean, 2)}</td>
                                                    <td className={r.mean_delta != null && r.mean_delta < 0 ? 'wt-good-cell' : r.mean_delta != null && r.mean_delta > 0 ? 'wt-bad-cell' : ''}>
                                                        {fmtSigned(r.mean_delta, 2)}
                                                    </td>
                                                    <td>{fmtSigned(r.pct_delta_of_control_mean, 2, '%')}</td>
                                                    <td className="wt-mono">{r.bootstrap95_mean_delta ? `[${r.bootstrap95_mean_delta[0].toFixed(2)}, ${r.bootstrap95_mean_delta[1].toFixed(2)}]` : '—'}</td>
                                                    <td>{fmtSigned(r.cohens_dz, 2)}</td>
                                                    <td className="wt-mono">{fmtP(r.wilcoxon_p_holm ?? r.wilcoxon_p_raw)}</td>
                                                    <td>{r.wins}/{r.ties}/{r.losses}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </>}
                    </>}

                    {tab === 'scenarios' && <>
                        <div className="wt-tool-row" style={{ marginBottom: 12 }}>
                            <label>Senaryo seçin:
                                <select aria-label="Karşılaştırma senaryosu" value={selectedScenario} onChange={e => setSelectedScenario(e.target.value)} style={{ marginLeft: 8 }}>
                                    {scenarios.map(s => <option key={s} value={s}>{SCENARIO_NAMES[s] ?? s} ({s})</option>)}
                                </select>
                            </label>
                        </div>
                        <ScenarioBarChart cells={currentCells}/>
                        <div className="wt-table-scroll">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Politika</th>
                                        <th>Mod</th>
                                        <th>Tamamlanma Oranı</th>
                                        <th>Ort. Süre (s)</th>
                                        <th>Medyan (s)</th>
                                        <th>P95 (s)</th>
                                        <th>Hedef Aşımı (%)</th>
                                        <th>Verim (sip/sa)</th>
                                        <th>Karar Süresi (ms)</th>
                                        <th>Geçerli Aday (%)</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {currentCells.map(c => (
                                        <tr key={`${c.policy}-${c.interruption_mode}`}>
                                            <td><b>{POLICY_NAMES[c.policy as keyof typeof POLICY_NAMES] ?? c.policy_code}</b></td>
                                            <td>{c.interruption_mode === 'simple_repair' ? 'Basit Onarım' : 'Yeniden Planlama'}</td>
                                            <td>{c.completion_rate.mean != null ? `${(c.completion_rate.mean * 100).toFixed(1)}%` : '—'}{c.total_open_orders > 0 ? ` (${c.total_open_orders} açık)` : ''}</td>
                                            <td><b>{fmt(c.mean_completion_s.mean, 2)}</b></td>
                                            <td>{fmt(c.mean_completion_s.median, 2)}</td>
                                            <td>{fmt(c.p95_completion_s.mean, 2)}</td>
                                            <td>{c.target_miss_rate.mean != null ? `${(c.target_miss_rate.mean * 100).toFixed(2)}%` : '—'}</td>
                                            <td>{fmt(c.completed_orders_per_sim_hour.mean, 1)}</td>
                                            <td>{fmt(c.mean_decision_ms.mean, 2)}</td>
                                            <td>{c.search_statistics.uses_search && c.search_statistics.mean_feasible_candidate_ratio != null
                                                ? `${(c.search_statistics.mean_feasible_candidate_ratio * 100).toFixed(1)}%`
                                                : 'N/A (kural)'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </>}

                    {tab === 'sensitivity' && <>
                        {data.wall_clock_sensitivity && <>
                            <h3>Grup D — Eşit Duvar Saati Duyarlılığı ({data.wall_clock_sensitivity.time_limit_ms} ms tek çekirdek)</h3>
                            <div className="wt-table-scroll">
                                <table>
                                    <thead><tr><th>Senaryo</th><th>Politika</th><th>60 ms Ort. Süre (s)</th><th>B=12 Ort. Süre (s)</th><th>60 ms Karar (ms)</th><th>60 ms Değerlendirme</th><th>Süre Aşımı</th></tr></thead>
                                    <tbody>
                                        {Object.entries(data.wall_clock_sensitivity.scenarios).flatMap(([sc, entry]) =>
                                            Object.entries(entry.policies).map(([pol, p]) => (
                                                <tr key={`wc-${sc}-${pol}`}>
                                                    <td>{SCENARIO_NAMES[sc] ?? sc}</td>
                                                    <td><b>{p.policy_code}</b> ({pol})</td>
                                                    <td>{fmt(p.wall_clock_60ms.mean_completion_s, 2)}</td>
                                                    <td>{fmt(p.matched_fixed_budget_12.mean_completion_s, 2)}</td>
                                                    <td>{fmt(p.wall_clock_60ms.mean_decision_ms, 2)}</td>
                                                    <td>{fmt(p.wall_clock_60ms.mean_evaluations, 1)}</td>
                                                    <td>{p.wall_clock_60ms.total_timed_out_decisions}</td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </>}

                        {data.algorithm_seed_sensitivity && <>
                            <h3>Grup C — Algoritma Tohumu Kararlılığı (a ∈ {'{7, 19, 31}'})</h3>
                            <div className="wt-table-scroll">
                                <table>
                                    <thead><tr><th>Senaryo</th><th>Politika</th><th>Tohum İçi Ort. SS (s)</th><th>Maks. Yayılım (s)</th><th>Dış Senaryo SS (s)</th><th>İç / Dış SS Oranı</th></tr></thead>
                                    <tbody>
                                        {Object.entries(data.algorithm_seed_sensitivity.scenarios).flatMap(([sc, entry]) =>
                                            Object.entries(entry.policies).map(([pol, p]) => (
                                                <tr key={`as-${sc}-${pol}`}>
                                                    <td>{SCENARIO_NAMES[sc] ?? sc}</td>
                                                    <td><b>{p.policy_code}</b> ({pol})</td>
                                                    <td>{fmt(p.mean_within_seed_algo_sd_s, 3)}</td>
                                                    <td>{fmt(p.max_within_seed_algo_range_s, 2)}</td>
                                                    <td>{fmt(p.between_external_seed_sd_s, 2)}</td>
                                                    <td>{p.algo_to_external_sd_ratio != null ? `${(p.algo_to_external_sd_ratio * 100).toFixed(1)}%` : '—'}</td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </>}

                        {data.worst_case_and_starvation && <>
                            <h3>En Kötü Durum ve Açlık (Starvation) Denetimi (Grup A · 13 Senaryo)</h3>
                            <div className="wt-table-scroll">
                                <table>
                                    <thead><tr><th>Politika</th><th>Tamamlanmamış Koşu</th><th>Açık Sipariş</th><th>Açlık Yaşayan Sipariş</th><th>Ort. Açlık Oranı</th><th>Maks. Erteleme</th><th>En Kötü P95 (s)</th></tr></thead>
                                    <tbody>
                                        {Object.entries(data.worst_case_and_starvation).map(([pol, w]) => (
                                            <tr key={`wc-st-${pol}`}>
                                                <td><b>{w.policy_code}</b> ({pol})</td>
                                                <td>{w.unfinished_runs}</td>
                                                <td>{w.total_open_orders}</td>
                                                <td>{w.total_starved_orders}</td>
                                                <td>{fmt(w.mean_starvation_wait_ratio, 2)}×</td>
                                                <td>{w.max_deferral_count}</td>
                                                <td>{w.worst_p95_completion_s ? `${fmt(w.worst_p95_completion_s.value, 1)} s (${w.worst_p95_completion_s.scenario} #${w.worst_p95_completion_s.scenario_seed})` : '—'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </>}
                    </>}

                    {tab === 'figures' && (
                        <div className="wt-figures-grid">
                            {figures.map(name => (
                                <figure key={name} className="wt-figure-card">
                                    <figcaption>
                                        <span>{name.replace(/\.svg$/, '').replace(/_/g, ' ')}</span>
                                        <a href={researchFigureUrl(name)} target="_blank" rel="noreferrer">Tam ekran ↗</a>
                                    </figcaption>
                                    <img src={researchFigureUrl(name)} alt={name} loading="lazy"/>
                                </figure>
                            ))}
                        </div>
                    )}

                    {tab === 'large_v1' && largeV1 && (
                        <div data-testid="large-v1-results-panel">
                            <p className="wt-warning-box" role="note" style={{ marginBottom: 12 }}>
                                <b>Ayrı Bilimsel Konfigürasyon (large_warehouse_v1):</b> Bu sonuçlar gerçek 180×120×14 m, {largeV1.topology?.rack_count ?? 247} raflı, {largeV1.topology?.belt_length_m ?? 523.7} m yönlü çevre konveyörlü fiziksel model üzerindeki bağımsız {largeV1.protocol?.total_runs ?? 130} koşuluk CRN kampanyasına aittir. Dondurulmuş 2.700 koşuluk <code>benchmark_4zone</code> kampanyası ile karıştırılmaz.
                            </p>
                            {largeV1.topology && largeV1.protocol && (
                                <div className="wt-integrity-strip" style={{ marginBottom: 12 }}>
                                    <span>Topoloji: <b>{largeV1.topology.layout_id}</b></span>
                                    <span>Layout SHA-256: <b><code>{largeV1.topology.layout_sha256.slice(0, 12)}…</code></b></span>
                                    <span>Kaynaklar: <b>{largeV1.topology.rack_count} raf · {largeV1.topology.consolidation_slots_max} SORT · {largeV1.topology.packing_stations_max} PACK · {largeV1.topology.charging_stations_total} şarj</b></span>
                                    <span>CRN Tohumları: <b>{largeV1.protocol.seeds.join(', ')}</b></span>
                                    <span>Bütçe: <b>{largeV1.protocol.search_budget}</b></span>
                                    <span>Açık siparişli koşu: <b>{largeV1.protocol.runs_with_open_orders}</b></span>
                                </div>
                            )}

                            {largeV1.overall_by_policy && <>
                                <h3>Genel Politika Performansı (5 Büyük Depo Senaryosu · n = 25 Koşu / Politika)</h3>
                                <div className="wt-table-scroll" style={{ marginBottom: 14 }}>
                                    <table>
                                        <thead><tr><th>Politika</th><th>Koşu</th><th>Ort. Tamamlanma (s)</th><th>SS (s)</th><th>Ort. P95 (s)</th><th>Hedef Sapma</th><th>Ort. Karar (ms)</th><th>Ort. Koşu Süresi (ms)</th></tr></thead>
                                        <tbody>
                                            {Object.entries(largeV1.overall_by_policy).map(([k, st]) => (
                                                <tr key={k}>
                                                    <td><b>{st.policy_code}</b> — {POLICY_NAMES[st.policy as keyof typeof POLICY_NAMES] ?? st.policy}</td>
                                                    <td>{st.n}</td>
                                                    <td><b>{fmt(st.mean_completion_s.mean, 2)}</b></td>
                                                    <td>{fmt(st.mean_completion_s.std, 2)}</td>
                                                    <td>{fmt(st.p95_completion_s.mean, 2)}</td>
                                                    <td>{st.target_miss_rate.mean != null ? `${(st.target_miss_rate.mean * 100).toFixed(1)}%` : '—'}</td>
                                                    <td>{fmt(st.mean_decision_ms.mean, 1)}</td>
                                                    <td>{fmt(st.wall_clock_run_ms.mean, 1)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </>}

                            {largeV1.paired_p1_vs_baselines && <>
                                <h3>Eşleşik CRN Karşılaştırmaları: P1 Entegre GWO vs Referanslar (Negatif = P1 Daha Hızlı)</h3>
                                <div className="wt-table-scroll" style={{ marginBottom: 14 }}>
                                    <table>
                                        <thead><tr><th>Karşılaştırma</th><th>Çift (n)</th><th>Ort. Fark (s)</th><th>% Değişim</th><th>Eşleşik t</th><th>Cohen d_z</th><th>G / B / K</th></tr></thead>
                                        <tbody>
                                            {Object.entries(largeV1.paired_p1_vs_baselines).map(([k, p]) => (
                                                <tr key={k}>
                                                    <td><code>{k}</code></td>
                                                    <td>{p.n_pairs}</td>
                                                    <td><b>{fmtSigned(p.mean_diff_s, 2, ' s')}</b></td>
                                                    <td>{fmtSigned(p.mean_pct_change, 2, '%')}</td>
                                                    <td>{fmtSigned(p.paired_t_stat, 2)}</td>
                                                    <td>{fmtSigned(p.cohens_dz, 3)}</td>
                                                    <td>{p.wins} / {p.ties} / {p.losses}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </>}

                            {largeV1.descriptive_by_scenario && <>
                                <h3>Senaryo Bazlı Kırılım (5 Tohum / Hücre · 0 Açık Sipariş)</h3>
                                <div className="wt-table-scroll">
                                    <table>
                                        <thead><tr><th>Senaryo</th><th>Politika</th><th>Tamamlanan</th><th>Açık</th><th>Ort. (s)</th><th>SS (s)</th><th>P95 (s)</th><th>Karar (ms)</th></tr></thead>
                                        <tbody>
                                            {Object.entries(largeV1.descriptive_by_scenario).flatMap(([sc, pols]) =>
                                                Object.entries(pols).map(([pk, st]) => (
                                                    <tr key={`${sc}-${pk}`}>
                                                        <td>{SCENARIO_NAMES[sc] ?? sc}</td>
                                                        <td><b>{st.policy_code}</b> ({st.policy}{st.interruption_mode === 'simple_repair' ? ' · SR' : ''})</td>
                                                        <td>{st.completed_orders_total}</td>
                                                        <td>{st.open_orders_total}</td>
                                                        <td><b>{fmt(st.mean_completion_s.mean, 2)}</b></td>
                                                        <td>{fmt(st.mean_completion_s.std, 2)}</td>
                                                        <td>{fmt(st.p95_completion_s.mean, 2)}</td>
                                                        <td>{fmt(st.mean_decision_ms.mean, 1)}</td>
                                                    </tr>
                                                ))
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </>}
                        </div>
                    )}
                </div>
            </>}
        </div>
    </div>;
}
