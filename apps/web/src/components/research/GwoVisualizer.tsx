import { memo, useMemo, useState } from 'react';
import type { DecisionDiagnosticRecord } from './diagnosticsTypes';
import { fmt, TRIGGER_NAMES } from './presentation';

export const GwoVisualizer = memo(function GwoVisualizer({
    diagnostics,
}: {
    diagnostics: DecisionDiagnosticRecord[];
}) {
    const gwoDecisions = useMemo(
        () => diagnostics.filter(d => d.gwo_trace != null),
        [diagnostics],
    );
    const [selectedId, setSelectedId] = useState<string>('');
    const [selectedGen, setSelectedGen] = useState<number>(-1);

    const active = useMemo(
        () => gwoDecisions.find(d => d.decision_id === selectedId) ?? gwoDecisions[gwoDecisions.length - 1] ?? null,
        [gwoDecisions, selectedId],
    );

    if (!active || !active.gwo_trace) {
        return (
            <div className="wt-warning-box" role="status" data-testid="gwo-inactive-notice">
                <strong>Grey Wolf Optimizer İzi Yok:</strong> Aktif oturumda GWO tabanlı aday araması (`B3` veya `P1`) henüz çalışmadı veya deterministik/yerel arama politikası seçili. Sahte kurt veya sentetik yakınsama grafiği üretilmez.
            </div>
        );
    }

    const trace = active.gwo_trace;
    const gens = trace.generations;
    const activeGen = selectedGen >= 0 && selectedGen < gens.length
        ? gens[selectedGen]
        : gens[gens.length - 1];
    const wolvesInGen = activeGen
        ? trace.wolf_evaluations.filter(w => w.generation === activeGen.generation)
        : trace.wolf_evaluations;

    // SVG convergence points (alpha, beta, delta)
    const convPts = gens.filter(g => g.alpha != null);
    const allScores = convPts.flatMap(g => [g.alpha?.score, g.beta?.score, g.delta?.score].filter((v): v is number => v != null));
    const minY = allScores.length ? Math.min(...allScores) : 0;
    const maxY = allScores.length ? Math.max(...allScores) : 1;
    const spanY = Math.max(1e-6, maxY - minY);
    const svgW = 460;
    const svgH = 120;
    const pad = 18;
    const toCoords = (getter: (g: typeof convPts[number]) => number | null | undefined) =>
        convPts
            .map((g, idx) => {
                const v = getter(g);
                if (v == null) return null;
                const x = pad + (convPts.length > 1 ? (idx / (convPts.length - 1)) * (svgW - 2 * pad) : (svgW - 2 * pad) / 2);
                const y = svgH - pad - ((v - minY) / spanY) * (svgH - 2 * pad);
                return `${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .filter(Boolean)
            .join(' ');

    return (
        <div className="lab-gwo-panel" data-testid="gwo-visualizer">
            <div className="lab-panel-title">
                <div>
                    <span className="wt-eyebrow">GREY WOLF OPTIMIZER · GERÇEK SÜRÜ YÜRÜTME İZİ</span>
                    <h2>
                        {trace.conveyor_only ? 'B3 · Konveyör-Only GWO' : 'P1 · Bütünleşik GWO'} · {trace.population_size} Kurt · {trace.dimensions} Boyut
                    </h2>
                </div>
                <select
                    aria-label="GWO karar seçimi"
                    value={active.decision_id}
                    onChange={e => {
                        setSelectedId(e.target.value);
                        setSelectedGen(-1);
                    }}
                >
                    {[...gwoDecisions].reverse().map(d => (
                        <option key={d.decision_id} value={d.decision_id}>
                            {d.decision_id} · t={fmt(d.time_s)} s · {TRIGGER_NAMES[d.trigger] ?? d.trigger} · B={d.gwo_trace?.wolf_evaluations.length}/{d.gwo_trace?.budget}
                        </option>
                    ))}
                </select>
            </div>

            {/* GWO Equations & Actual Parameters */}
            <div className="lab-eq-grid">
                <div><small>Keşif/Sömürü Katsayısı</small><code>{trace.equations.coefficient}</code></div>
                <div><small>Çevreleme & Vektörler</small><code>{trace.equations.encircling}</code></div>
                <div><small>Konum Güncelleme</small><code>{trace.equations.position_update}</code></div>
                <div><small>Random-Key Kod Çözme</small><code>{trace.equations.decoding}</code></div>
            </div>

            <div className="lab-facts">
                <span>Popülasyon (P) <b>{trace.population_size} kurt</b></span>
                <span>Değerlendirme <b>{trace.wolf_evaluations.length} / {trace.budget}</b></span>
                <span>Nesil Sayısı <b>{trace.completed_generations} / {trace.max_generations}</b></span>
                <span>Aktif a(t) <b>{activeGen?.a != null ? activeGen.a.toFixed(4) : 'Başlatma (Gen 0)'}</b></span>
                <span>Warm-Start Tohumu <b>{trace.warm_start_seeds.map(s => s.source.replace('seed:', '')).join(', ') || 'Yok'}</b></span>
                <span>Fallback <b>{trace.fallback ? (trace.fallback_reason ?? 'Etkin') : 'Yok'}</b></span>
            </div>

            {/* Convergence Chart + Generation Stepper */}
            <div className="lab-gwo-top-grid">
                <div className="lab-gwo-chart-box">
                    <div className="lab-gwo-box-head">
                        <b>α / β / δ Lider Yakınsaması (J(X, t))</b>
                        <div className="lab-gwo-legend">
                            <span><i style={{ background: '#0f766e' }}/>α (en iyi)</span>
                            <span><i style={{ background: '#2563eb' }}/>β (2.)</span>
                            <span><i style={{ background: '#d97706' }}/>δ (3.)</span>
                        </div>
                    </div>
                    {convPts.length >= 1 ? (
                        <svg viewBox={`0 0 ${svgW} ${svgH}`} width="100%" height={svgH} role="img" aria-label="GWO lider yakınsama grafiği">
                            <rect x={0} y={0} width={svgW} height={svgH} rx={8} fill="#f8fafc" stroke="#dce5ee"/>
                            {toCoords(g => g.delta?.score) && <polyline fill="none" stroke="#d97706" strokeWidth={1.6} strokeDasharray="4 3" points={toCoords(g => g.delta?.score)}/>}
                            {toCoords(g => g.beta?.score) && <polyline fill="none" stroke="#2563eb" strokeWidth={1.8} points={toCoords(g => g.beta?.score)}/>}
                            {toCoords(g => g.alpha?.score) && <polyline fill="none" stroke="#0f766e" strokeWidth={2.4} points={toCoords(g => g.alpha?.score)}/>}
                            {convPts.map((g, idx) => {
                                const v = g.alpha?.score;
                                if (v == null) return null;
                                const x = pad + (convPts.length > 1 ? (idx / (convPts.length - 1)) * (svgW - 2 * pad) : (svgW - 2 * pad) / 2);
                                const y = svgH - pad - ((v - minY) / spanY) * (svgH - 2 * pad);
                                return <circle key={g.generation} cx={x} cy={y} r={3.5} fill="#0f766e"/>;
                            })}
                        </svg>
                    ) : <p className="wt-muted">Geçerli lider bulunamadı.</p>}
                </div>

                {/* Leaders Alpha / Beta / Delta Cards */}
                <div className="lab-gwo-leaders">
                    {([
                        ['α (Alpha)', activeGen?.alpha, '#0f766e'],
                        ['β (Beta)', activeGen?.beta, '#2563eb'],
                        ['δ (Delta)', activeGen?.delta, '#d97706'],
                    ] as const).map(([label, leader, color]) => (
                        <div key={label} className="lab-leader-card" style={{ borderLeftColor: color }}>
                            <div>
                                <b style={{ color }}>{label}</b>
                                <span>{leader ? `J = ${fmt(leader.score, 3)} s (W${leader.wolf_index})` : 'Henüz yok'}</span>
                            </div>
                            {leader && (
                                <small className="wt-mono">
                                    Konv: [{leader.conveyor_keys.slice(0, 6).map(v => v.toFixed(2)).join(', ')}{leader.conveyor_keys.length > 6 ? '…' : ''}]
                                </small>
                            )}
                        </div>
                    ))}
                </div>
            </div>

            {/* Step-by-step Generation Tabs */}
            <div className="lab-gen-tabs" role="tablist" aria-label="GWO nesilleri">
                {gens.map((g, idx) => (
                    <button
                        key={g.generation}
                        role="tab"
                        aria-selected={activeGen?.generation === g.generation}
                        onClick={() => setSelectedGen(idx)}
                    >
                        {g.phase === 'init' ? 'Gen 0 (Init / Warm-Start)' : `Gen ${g.generation} (a=${g.a?.toFixed(2)})`}
                    </button>
                ))}
            </div>

            {/* Wolf Random-Key Vectors & Decoded Priorities Table */}
            <div className="wt-table-scroll">
                <table data-testid="gwo-wolf-table">
                    <thead>
                        <tr>
                            <th>Eval</th>
                            <th>Kurt</th>
                            <th>Operatör</th>
                            <th>Hazırlama Anahtarları X_prep</th>
                            <th>Konveyör Anahtarları X_conv</th>
                            <th>Kod Çözülen Öncelik (İlk 4)</th>
                            <th>Skor / J(X,t)</th>
                            <th>Durum</th>
                        </tr>
                    </thead>
                    <tbody>
                        {wolvesInGen.map(w => (
                            <tr key={w.evaluation} className={w.incumbent_improved ? 'mp-row-highlight' : ''}>
                                <td className="wt-mono">#{w.evaluation}{w.duplicate ? ' (tekrar)' : ''}</td>
                                <td className="wt-mono">W{w.wolf_index}</td>
                                <td><code>{w.operator}</code></td>
                                <td className="wt-mono">
                                    {w.preparation_keys
                                        ? `[${w.preparation_keys.slice(0, 5).map(v => v.toFixed(2)).join(', ')}${w.preparation_keys.length > 5 ? '…' : ''}]`
                                        : 'FIFO Sabit'}
                                </td>
                                <td className="wt-mono">
                                    [{w.conveyor_keys.slice(0, 5).map(v => v.toFixed(2)).join(', ')}{w.conveyor_keys.length > 5 ? '…' : ''}]
                                </td>
                                <td className="wt-mono">
                                    H: {w.decoded_preparation.slice(0, 3).join(' → ')}<br/>
                                    <small>K: {w.decoded_conveyor.slice(0, 3).join(' → ')}</small>
                                </td>
                                <td className="wt-mono">
                                    <b>{w.score != null ? `${fmt(w.score, 3)} s` : '—'}</b>
                                    {w.incumbent_improved && <small className="wt-good-cell"> ★ yeni en iyi</small>}
                                </td>
                                <td>
                                    <span className={`wt-status-pill ${w.feasible ? 'done' : 'error'}`}>
                                        {w.feasible ? 'Geçerli' : (w.classification ?? 'Geçersiz')}
                                    </span>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
});
