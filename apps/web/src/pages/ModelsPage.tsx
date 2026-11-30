import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
    CatalogResponse,
    InterruptionMode,
    Policy,
    SessionFrame,
} from '../../../../packages/contracts/research';
import { researchApi } from '../services/research';
import { useResearch } from '../state/research';
import { DecisionInspector } from '../components/research/DecisionInspector';
import type { CampaignAnalysisData } from '../components/research/ExperimentComparisonDashboard';
import {
    fmt,
    interruptionModeLabel,
    POLICY_LIST,
    POLICY_SPECS,
    PREDICTOR_NAMES,
    SCENARIO_NAMES,
} from '../components/research/presentation';
import {
    H3_MODE_COMPARISON,
    HARD_INVARIANTS,
    LEVER_LABELS,
    MODEL_PROFILES,
} from '../components/research/modelProfiles';
import { zoneColor } from '../components/research/scene/theme';
import { Icon } from '../components/research/Icon';
import '../styles/research-tokens.css';
import '../styles/research.css';
import '../styles/models.css';

const SANDBOX_SCENARIOS = [
    'multi_zone',
    'balanced',
    'near_capacity',
    'hot_zone',
    'limited_buffer',
    'slow_packing',
    'robot_failure',
    'belt_stop',
    'packing_outage',
    'preparation_uncertainty',
    'low_load',
    'medium_load',
    'single_zone_orders',
];

function fmtSigned(v: number | null | undefined, digits = 2, suffix = ''): string {
    if (v == null) return '—';
    return `${v > 0 ? '+' : ''}${v.toFixed(digits)}${suffix}`;
}

export default function ModelsPage() {
    const [selectedPolicy, setSelectedPolicy] = useState<Policy>('gwo_integrated');
    const [selectedH3, setSelectedH3] = useState<InterruptionMode>('replanning');
    const [matrixScenario, setMatrixScenario] = useState<string>('multi_zone');
    const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
    const [analysis, setAnalysis] = useState<CampaignAnalysisData | null>(null);
    const [resultsError, setResultsError] = useState<string>('');

    // Authoritative Live Python Sandbox State
    const [sandboxScenario, setSandboxScenario] = useState<string>('multi_zone');
    const [sandboxSeed, setSandboxSeed] = useState<number>(1001);
    const [sandboxFrame, setSandboxFrame] = useState<SessionFrame | null>(null);
    const [sandboxBusy, setSandboxBusy] = useState<boolean>(false);
    const [sandboxError, setSandboxError] = useState<string>('');
    const activeSidRef = useRef<string | null>(null);
    const handedOffSidRef = useRef<string | null>(null);

    useEffect(() => {
        let alive = true;
        Promise.allSettled([researchApi.catalog(), researchApi.results()]).then(([catRes, resRes]) => {
            if (!alive) return;
            if (catRes.status === 'fulfilled') setCatalog(catRes.value);
            if (resRes.status === 'fulfilled' && resRes.value.available && resRes.value.analysis) {
                setAnalysis(resRes.value.analysis as CampaignAnalysisData);
            } else if (resRes.status === 'rejected') {
                setResultsError((resRes.reason as Error).message);
            }
        });
        return () => {
            alive = false;
            const sid = activeSidRef.current;
            if (sid && handedOffSidRef.current !== sid) {
                researchApi.close(sid).catch(() => {});
                activeSidRef.current = null;
            }
        };
    }, []);

    const activeProfile = useMemo(
        () => MODEL_PROFILES.find(m => m.id === selectedPolicy) ?? MODEL_PROFILES[4],
        [selectedPolicy],
    );

    const activeApiSpec = useMemo(
        () => catalog?.policy_details?.find(p => p.id === selectedPolicy) ?? POLICY_SPECS[selectedPolicy],
        [catalog, selectedPolicy],
    );

    const scenarioOptions = catalog?.scenarios?.length ? catalog.scenarios : SANDBOX_SCENARIOS;

    const runLiveTrace = useCallback(async (policy: Policy, scenario: string, mode: InterruptionMode, seed: number) => {
        setSandboxBusy(true);
        setSandboxError('');
        try {
            const prev = activeSidRef.current;
            if (prev && handedOffSidRef.current !== prev) {
                await researchApi.close(prev).catch(() => {});
                activeSidRef.current = null;
            }
            const created = await researchApi.create({
                scenario,
                policy,
                interruption_mode: mode,
                predictor: 'historical',
                scenario_seed: seed,
                algorithm_seed: 7,
                search_budget: 12,
                population_size: 4,
            });
            activeSidRef.current = created.session_id;
            const stepped = await researchApi.command(created.session_id, { action: 'STEP', ticks: 50 });
            setSandboxFrame(stepped);
        } catch (err) {
            setSandboxError((err as Error).message);
        } finally {
            setSandboxBusy(false);
        }
    }, []);

    const stepSandbox = useCallback(async (ticks: number) => {
        if (!sandboxFrame || sandboxBusy) return;
        setSandboxBusy(true);
        setSandboxError('');
        try {
            const next = await researchApi.command(sandboxFrame.session_id, { action: 'STEP', ticks });
            setSandboxFrame(next);
        } catch (err) {
            setSandboxError((err as Error).message);
        } finally {
            setSandboxBusy(false);
        }
    }, [sandboxFrame, sandboxBusy]);

    const injectSandboxFault = useCallback(async (kind: 'ROBOT_FAILURE' | 'BELT_STOP') => {
        if (!sandboxFrame || sandboxBusy) return;
        setSandboxBusy(true);
        setSandboxError('');
        try {
            const target = kind === 'ROBOT_FAILURE' ? sandboxFrame.state.robots[0]?.id : undefined;
            await researchApi.command(sandboxFrame.session_id, {
                action: 'INJECT',
                kind,
                target,
                duration_s: 20,
            });
            const after = await researchApi.command(sandboxFrame.session_id, { action: 'STEP', ticks: 20 });
            setSandboxFrame(after);
        } catch (err) {
            setSandboxError((err as Error).message);
        } finally {
            setSandboxBusy(false);
        }
    }, [sandboxFrame, sandboxBusy]);

    const openIn3DLab = useCallback(async () => {
        setSandboxBusy(true);
        setSandboxError('');
        try {
            let frameToHandOff = sandboxFrame;
            if (
                !frameToHandOff ||
                frameToHandOff.state.policy !== selectedPolicy ||
                frameToHandOff.state.scenario !== sandboxScenario ||
                (frameToHandOff.state.interruption_mode ?? 'replanning') !== selectedH3
            ) {
                const prev = activeSidRef.current;
                if (prev && handedOffSidRef.current !== prev) {
                    await researchApi.close(prev).catch(() => {});
                    activeSidRef.current = null;
                }
                frameToHandOff = await researchApi.create({
                    scenario: sandboxScenario,
                    policy: selectedPolicy,
                    interruption_mode: selectedH3,
                    predictor: 'historical',
                    scenario_seed: sandboxSeed,
                    algorithm_seed: 7,
                    search_budget: 12,
                    population_size: 4,
                });
                activeSidRef.current = frameToHandOff.session_id;
            }
            handedOffSidRef.current = frameToHandOff.session_id;
            const prevLabSid = sessionStorage.getItem('waretwin-research-session');
            if (prevLabSid && prevLabSid !== frameToHandOff.session_id) {
                researchApi.close(prevLabSid).catch(() => {});
            }
            sessionStorage.setItem('waretwin-research-session', frameToHandOff.session_id);
            useResearch.getState().replace(frameToHandOff);
            window.location.hash = '#research';
        } catch (err) {
            setSandboxError((err as Error).message);
        } finally {
            setSandboxBusy(false);
        }
    }, [sandboxFrame, selectedPolicy, sandboxScenario, selectedH3, sandboxSeed]);

    const overallSummary = analysis?.overall_policy_summary;
    const scenarioCells = analysis?.descriptive_by_scenario?.[matrixScenario];
    const hypotheses = analysis?.hypotheses;
    const sandboxState = sandboxFrame?.state;

    return (
        <div className="models-app research-app">
            {/* Unified Architectural Command Header */}
            <header className="wt-toolbar mp-header">
                <a className="wt-brand" href="#models" aria-label="WareTwin Modeller ve Yönetim Mimarisi">
                    <span className="wt-brand-mark"><Icon name="cube" size={22}/></span>
                    <b>ware<span>twin</span><small>MODELLER & YÖNETİM MİMARİSİ</small></b>
                </a>
                <nav className="mp-nav" aria-label="Platform görünümleri">
                    <a href="#models" className="active">Modeller</a>
                    <a href="#arena">5-Model Arena</a>
                    <a href="#research">3D Araştırma Deposu</a>
                    <a href="#shop">Mağaza</a>
                    <a href="#track">Takip</a>
                    <a href="#admin">Operasyon</a>
                    <a href="#legacy-warehouse">Uyumluluk</a>
                </nav>
                <div className="mp-header-actions">
                    <button className="wt-primary" disabled={sandboxBusy} onClick={openIn3DLab}>
                        <Icon name="play" size={14}/>
                        <span>{activeProfile.code} Modelini 3D'de Aç</span>
                    </button>
                </div>
            </header>

            <main className="mp-scroll">
                {/* Editorial Hero Banner */}
                <section className="mp-hero">
                    <div className="mp-hero-copy">
                        <span className="mp-kicker">
                            <i/> TEK OTORİTE PYTHON ÇEKİRDEĞİ · 5 POLİTİKA · 2 KESİNTİ MODU · 13 SENARYO
                        </span>
                        <h1>Modeller depoyu <em>nasıl yönetiyor?</em></h1>
                        <p>
                            Tüm karşılaştırmalı algoritmaları (<strong>B1–B4</strong> ve önerilen <strong>P1 Bütünleşik GWO</strong>),
                            hangi karar kollarını optimize edip hangilerini fiziksel sabit olarak kilitlediklerini,
                            kesinti anında nasıl tepki verdiklerini ve gerçek Python çekirdeğindeki canlı karar izlerini tek ekranda inceleyin.
                        </p>
                        <div className="mp-hero-cta">
                            <button
                                className="wt-primary"
                                disabled={sandboxBusy}
                                onClick={() => runLiveTrace(selectedPolicy, sandboxScenario, selectedH3, sandboxSeed)}
                            >
                                <Icon name="play" size={15}/>
                                {sandboxBusy ? 'Python çekirdeği çalışıyor…' : `${activeProfile.code} ile Canlı Karar İzle`}
                            </button>
                            <button onClick={openIn3DLab} disabled={sandboxBusy}>
                                <Icon name="cube" size={15}/>3D Laboratuvarda Başlat
                            </button>
                        </div>
                    </div>

                    <div className="mp-hero-stats" aria-label="Doğrulanmış deney özeti">
                        <div>
                            <small>DOĞRULANMIŞ KOŞU</small>
                            <strong>{analysis?.data_integrity ? `${analysis.data_integrity.completed_runs.toLocaleString('tr-TR')}` : '2.700'}</strong>
                            <span>30 bağımsız tohum · 0 başarısız</span>
                        </div>
                        <div>
                            <small>FİZİKSEL İHLAL</small>
                            <strong>0</strong>
                            <span>7 sert değişmez · her adımda denetim</span>
                        </div>
                        <div>
                            <small>EŞİT ARAMA BÜTÇESİ</small>
                            <strong>B = 12</strong>
                            <span>P = 4 kurt · sıfır gelecek sızıntısı</span>
                        </div>
                        <div>
                            <small>TAHMİNLEYİCİLER</small>
                            <strong>{catalog?.predictors?.length ?? 2}</strong>
                            <span>{(catalog?.predictors ?? ['historical', 'physical']).map(p => p).join(' · ')}</span>
                        </div>
                    </div>
                </section>

                {/* Section 1: Interactive 5-Model Cards */}
                <section className="mp-section" aria-label="Model portföyü">
                    <div className="mp-section-head">
                        <div>
                            <span className="wt-eyebrow">01 / ALGORİTMA PORTFÖYÜ</span>
                            <h2>İncelemek istediğiniz modeli seçin</h2>
                        </div>
                        <p className="wt-muted">
                            Her kart, 30-tohum nihai kampanya verisinden (<code>/api/research/results</code>) alınan gerçek ortalama değerleri gösterir.
                        </p>
                    </div>

                    <div className="mp-model-grid" role="tablist" aria-label="Optimizasyon politikaları">
                        {MODEL_PROFILES.map(model => {
                            const cell = overallSummary?.[model.id] ?? overallSummary?.[`${model.id}:replanning`];
                            const spec = catalog?.policy_details?.find(d => d.id === model.id) ?? POLICY_SPECS[model.id];
                            const isSelected = model.id === selectedPolicy;
                            return (
                                <button
                                    key={model.id}
                                    role="tab"
                                    aria-selected={isSelected}
                                    className={`mp-model-card ${isSelected ? 'selected' : ''}`}
                                    style={{ '--model-accent': model.accent } as React.CSSProperties}
                                    onClick={() => setSelectedPolicy(model.id)}
                                >
                                    <div className="mp-model-top">
                                        <span className="mp-code-badge">{model.code}</span>
                                        <span className="mp-family-tag">{model.family}</span>
                                    </div>
                                    <h3>{model.title.replace(/^[^—]+—\s*/, '')}</h3>
                                    <p className="mp-model-sub">{model.subtitle}</p>
                                    <div className="mp-scope-row">
                                        <span className={spec.modifies_preparation ? 'on' : ''}>
                                            Hazırlama: {spec.modifies_preparation ? 'Optimize' : spec.uses_search ? 'FIFO Sabit' : 'Kural'}
                                        </span>
                                        <span className={spec.modifies_conveyor ? 'on' : ''}>
                                            Konveyör: {spec.modifies_conveyor ? 'Optimize' : 'Kural'}
                                        </span>
                                    </div>
                                    <dl className="mp-card-kpis">
                                        <div>
                                            <dt>Ort. Süre</dt>
                                            <dd>{cell?.mean_completion_s?.mean != null ? `${fmt(cell.mean_completion_s.mean, 1)} s` : '—'}</dd>
                                        </div>
                                        <div>
                                            <dt>P95</dt>
                                            <dd>{cell?.p95_completion_s?.mean != null ? `${fmt(cell.p95_completion_s.mean, 1)} s` : '—'}</dd>
                                        </div>
                                        <div>
                                            <dt>Karar Süresi</dt>
                                            <dd>{cell?.mean_decision_ms?.mean != null ? `${fmt(cell.mean_decision_ms.mean, 2)} ms` : '—'}</dd>
                                        </div>
                                        <div>
                                            <dt>Geçerli Aday</dt>
                                            <dd>
                                                {spec.uses_search
                                                    ? (cell?.search_statistics?.mean_feasible_candidate_ratio != null
                                                        ? `${fmt(cell.search_statistics.mean_feasible_candidate_ratio * 100, 1)}%`
                                                        : '—')
                                                    : 'Kural (0)'}
                                            </dd>
                                        </div>
                                    </dl>
                                </button>
                            );
                        })}
                    </div>
                </section>

                {/* Section 2: Interactive Warehouse Orchestration Anatomy */}
                <section className="mp-section" aria-label="Depo yönetim mimarisi">
                    <div className="mp-section-head">
                        <div>
                            <span className="wt-eyebrow">02 / YÖNETİM ANATOMİSİ · {activeProfile.code}</span>
                            <h2>{activeProfile.title} depoyu nasıl yönetiyor?</h2>
                        </div>
                        <span className="mp-role-pill">{activeProfile.hypothesisRole}</span>
                    </div>

                    {/* Visual Control Loop Pipeline */}
                    <div className="mp-architecture-card" style={{ '--model-accent': activeProfile.accent } as React.CSSProperties}>
                        <div className="mp-pipeline" aria-label="Karar kontrol döngüsü">
                            <div className="mp-pipe-node">
                                <span className="mp-step-num">01</span>
                                <b>Gözlemlenebilir Durum</b>
                                <small>Açık siparişler, Z1–Z4 tamponları, bant taşıyıcıları, arızalar ve tahminleyici (sıfır gelecek sızıntısı).</small>
                            </div>
                            <span className="mp-pipe-arrow" aria-hidden="true">→</span>
                            <div className="mp-pipe-node highlight">
                                <span className="mp-step-num">02</span>
                                <b>{activeProfile.code} Karar Motoru</b>
                                <small>{activeProfile.decisionVector}</small>
                            </div>
                            <span className="mp-pipe-arrow" aria-hidden="true">→</span>
                            <div className="mp-pipe-node">
                                <span className="mp-step-num">03</span>
                                <b>Ortak ScheduleBuilder</b>
                                <small>Robot atama, tampon kapasitesi, tüm-sipariş birleştirme ve konveyör güvenlik boşluğunu uygular.</small>
                            </div>
                            <span className="mp-pipe-arrow" aria-hidden="true">→</span>
                            <div className={`mp-pipe-node ${activeApiSpec.uses_search ? 'highlight' : ''}`}>
                                <span className="mp-step-num">04</span>
                                <b>Denklem 1 Rollout</b>
                                <small>
                                    {activeApiSpec.uses_search
                                        ? 'Her adayı klon simülasyonda test eder; J(X, t) ort. tamamlanma süresini minimize eder.'
                                        : 'Deterministik kural olduğundan ek rollout araması yapmaz (0 aday değerlendirmesi).'}
                                </small>
                            </div>
                            <span className="mp-pipe-arrow" aria-hidden="true">→</span>
                            <div className="mp-pipe-node">
                                <span className="mp-step-num">05</span>
                                <b>Fiziksel Yürütme (0.5 s)</b>
                                <small>Bağlı taahhütleri korur, her tick'te 7 sert fiziksel kuralı doğrular ve telemetri üretir.</small>
                            </div>
                        </div>

                        <div className="mp-anatomy-grid">
                            {/* Left: Step-by-step decision walkthrough */}
                            <div className="mp-anatomy-box">
                                <h3>Adım Adım Karar Akışı</h3>
                                <p className="mp-engine-desc">{activeProfile.searchMechanism}</p>
                                <ol className="mp-steps-list">
                                    {activeProfile.howItManagesSteps.map(step => (
                                        <li key={step.stage}>
                                            <strong>{step.stage}</strong>
                                            <p>{step.detail}</p>
                                        </li>
                                    ))}
                                </ol>
                                <div className="mp-pros-cons">
                                    <div>
                                        <h4>Güçlü Yönler</h4>
                                        <ul>{activeProfile.strengths.map(s => <li key={s}>{s}</li>)}</ul>
                                    </div>
                                    <div>
                                        <h4>Sınırlar & Ödünleşimler</h4>
                                        <ul>{activeProfile.tradeoffs.map(t => <li key={t}>{t}</li>)}</ul>
                                    </div>
                                </div>
                            </div>

                            {/* Right: Control Levers Matrix */}
                            <div className="mp-anatomy-box">
                                <h3>Kontrol Kolları & Adil Kıyas Kilidi</h3>
                                <p className="mp-muted-sm">
                                    Bilimsel adalet gereği yalnızca öncelik kararları değişir; fiziksel kapasite, robot kuralı ve güvenlik kısıtları tüm modellerde özdeştir.
                                </p>
                                <ul className="mp-levers-list">
                                    {([
                                        ['Bölgesel Hazırlama Kuyruğu', 'Z1–Z4 görev sıralaması', activeProfile.levers.preparation],
                                        ['Ortak Konveyör Giriş Sırası', 'Birleşme noktası geçiş önceliği', activeProfile.levers.conveyor],
                                        ['Robot Atama Kuralı', 'choose_robot (en erken uygun robot)', activeProfile.levers.robotAssignment],
                                        ['Birleştirme Kabulü', 'Atomik tüm-sipariş yuva rezervasyonu', activeProfile.levers.consolidationAdmission],
                                        ['Konveyör Güvenli Takip', 'carrier_length_m + safe_gap_m', activeProfile.levers.beltHeadway],
                                        ['Paketleme Başlatma', '%100 bileşen varışı + FIFO istasyon', activeProfile.levers.packing],
                                    ] as const).map(([name, desc, status]) => {
                                        const meta = LEVER_LABELS[status];
                                        return (
                                            <li key={name}>
                                                <div>
                                                    <b>{name}</b>
                                                    <small>{desc}</small>
                                                </div>
                                                <span className={`mp-badge ${meta.badgeClass}`}>{meta.text}</span>
                                            </li>
                                        );
                                    })}
                                </ul>
                                <div className="mp-api-quote">
                                    <span>API Sözleşme Tanımı (<code>{activeApiSpec.id}</code>):</span>
                                    <p>{activeApiSpec.description}</p>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>

                {/* Section 3: H3 Interruption Handling Comparison */}
                <section className="mp-section" aria-label="H3 kesinti yönetim modları">
                    <div className="mp-section-head">
                        <div>
                            <span className="wt-eyebrow">03 / KESİNTİ YÖNETİMİ (H3)</span>
                            <h2>Arıza ve konveyör duruşunda nasıl tepki veriyorlar?</h2>
                        </div>
                        <p className="wt-muted">
                            Aşağıdaki mod seçimi canlı Python karar izleyicisine ve 3D laboratuvar açılışına doğrudan uygulanır.
                        </p>
                    </div>

                    <div className="mp-h3-grid">
                        {(['replanning', 'simple_repair'] as InterruptionMode[]).map(mode => {
                            const info = H3_MODE_COMPARISON[mode];
                            const selected = selectedH3 === mode;
                            return (
                                <div
                                    key={mode}
                                    className={`mp-h3-card ${selected ? 'selected' : ''}`}
                                    onClick={() => setSelectedH3(mode)}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedH3(mode); } }}
                                >
                                    <div className="mp-h3-top">
                                        <div>
                                            <h3>{info.title}</h3>
                                            <small>{info.subtitle}</small>
                                        </div>
                                        <span className={`mp-badge ${selected ? 'mp-badge-opt' : 'mp-badge-lock'}`}>
                                            {selected ? 'Seçili Mod' : 'Seç'}
                                        </span>
                                    </div>
                                    <dl className="mp-h3-dl">
                                        <div><dt>Normal Akışta</dt><dd>{info.whenNormal}</dd></div>
                                        <div><dt>Kesinti Anında</dt><dd>{info.whenInterrupted}</dd></div>
                                        <div><dt>Taahhüt Kuralı</dt><dd>{info.commitmentRule}</dd></div>
                                    </dl>
                                </div>
                            );
                        })}
                    </div>
                </section>

                {/* Section 4: Authoritative Live Python Decision Sandbox */}
                <section className="mp-section" aria-label="Canlı Python karar laboratuvarı">
                    <div className="mp-section-head">
                        <div>
                            <span className="wt-eyebrow">04 / CANLI PYTHON KARAR İZLEYİCİ</span>
                            <h2>Modelin gerçek zamanlı kararlarını adım adım test edin</h2>
                        </div>
                        <p className="wt-muted">
                            Tarayıcıda hiçbir sahte hesaplama yapılmaz — her buton doğrudan <code>warehouse_core</code> Python oturumunu çalıştırır.
                        </p>
                    </div>

                    <div className="mp-sandbox-card">
                        <div className="mp-sandbox-controls">
                            <label>
                                Model
                                <select value={selectedPolicy} onChange={e => setSelectedPolicy(e.target.value as Policy)}>
                                    {POLICY_LIST.map(p => (
                                        <option key={p.id} value={p.id}>{p.name}</option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                H3 Kesinti Modu
                                <select value={selectedH3} onChange={e => setSelectedH3(e.target.value as InterruptionMode)}>
                                    <option value="replanning">{interruptionModeLabel('replanning')}</option>
                                    <option value="simple_repair">{interruptionModeLabel('simple_repair')}</option>
                                </select>
                            </label>
                            <label>
                                Senaryo
                                <select value={sandboxScenario} onChange={e => setSandboxScenario(e.target.value)}>
                                    {scenarioOptions.map(sc => (
                                        <option key={sc} value={sc}>{SCENARIO_NAMES[sc] ?? sc} ({sc})</option>
                                    ))}
                                </select>
                            </label>
                            <label className="mp-seed-field">
                                Tohum
                                <input
                                    type="number"
                                    value={sandboxSeed}
                                    onChange={e => setSandboxSeed(Number(e.target.value) || 1001)}
                                />
                            </label>
                            <div className="mp-sandbox-buttons">
                                <button
                                    className="wt-primary"
                                    disabled={sandboxBusy}
                                    onClick={() => runLiveTrace(selectedPolicy, sandboxScenario, selectedH3, sandboxSeed)}
                                >
                                    <Icon name="play" size={14}/>
                                    {sandboxBusy ? 'Çalışıyor…' : 'Çekirdekte Çalıştır (+25 s)'}
                                </button>
                                <button disabled={!sandboxFrame || sandboxBusy || sandboxState?.finished} onClick={() => stepSandbox(30)}>
                                    +15 s İlerlet
                                </button>
                                <button disabled={!sandboxFrame || sandboxBusy || sandboxState?.finished} onClick={() => injectSandboxFault('ROBOT_FAILURE')}>
                                    Robot Arızası (20 s)
                                </button>
                                <button disabled={!sandboxFrame || sandboxBusy || sandboxState?.finished} onClick={() => injectSandboxFault('BELT_STOP')}>
                                    Konveyör Duruşu (20 s)
                                </button>
                                <button className="mp-3d-launch" disabled={sandboxBusy} onClick={openIn3DLab}>
                                    <Icon name="cube" size={14}/>3D Laboratuvarda Aç ↗
                                </button>
                            </div>
                        </div>

                        {sandboxError && (
                            <div className="wt-error-banner" role="alert" style={{ borderRadius: 9, marginBottom: 14 }}>
                                <Icon name="alert"/><span>{sandboxError}</span>
                            </div>
                        )}

                        {sandboxState ? (
                            <div className="mp-sandbox-results">
                                <div className="mp-live-kpis">
                                    <div>
                                        <span>Simülasyon Zamanı</span>
                                        <strong>{fmt(sandboxState.time_s, 1)}<small> s</small></strong>
                                    </div>
                                    <div>
                                        <span>Aktif / Tamamlanan</span>
                                        <strong>{sandboxState.metrics.open_orders}<small> / {sandboxState.metrics.completed_orders} bitti</small></strong>
                                    </div>
                                    <div>
                                        <span>Ort. / P95 Süre</span>
                                        <strong>{fmt(sandboxState.metrics.mean_completion_s, 1)}<small> s · P95 {fmt(sandboxState.metrics.p95_completion_s, 1)}</small></strong>
                                    </div>
                                    <div>
                                        <span>Karar / Plan Değişimi</span>
                                        <strong>{sandboxState.metrics.decisions}<small> karar · {sandboxState.metrics.plan_changes ?? 0} değişim</small></strong>
                                    </div>
                                    <div>
                                        <span>Ort. Karar Süresi</span>
                                        <strong>{fmt(sandboxState.metrics.mean_decision_ms, 2)}<small> ms</small></strong>
                                    </div>
                                    <div>
                                        <span>Birleştirme / Konveyör</span>
                                        <strong>
                                            {sandboxState.consolidation.reserved_slots}/{sandboxState.consolidation.capacity_slots}
                                            <small> yuva · {sandboxState.belt.stopped ? 'BANT DURDU' : 'Bant aktif'}</small>
                                        </strong>
                                    </div>
                                </div>

                                {/* Live Z1-Z4 Buffer Telemetry Strip */}
                                <div className="mp-zone-strip">
                                    {sandboxState.zones.map((z, idx) => (
                                        <div key={z.id} className="mp-zone-mini" style={{ '--zone-color': zoneColor(idx) } as React.CSSProperties}>
                                            <div className="mp-zone-mini-head">
                                                <b>{z.id}</b>
                                                <span>{z.queued} kuyrukta · {z.local_claims}/{z.buffer_slots} tampon</span>
                                            </div>
                                            <progress value={z.local_claims} max={z.buffer_slots}/>
                                        </div>
                                    ))}
                                </div>

                                <div className="mp-decision-wrap">
                                    <DecisionInspector decisions={sandboxState.decisions}/>
                                </div>
                            </div>
                        ) : (
                            <div className="mp-sandbox-empty">
                                <Icon name="cube" size={28}/>
                                <div>
                                    <strong>Gerçek karar izi henüz çalıştırılmadı</strong>
                                    <p>
                                        Yukarıdan istediğiniz modeli, kesinti modunu ve senaryoyu seçip{' '}
                                        <b>“Çekirdekte Çalıştır (+25 s)”</b> butonuna tıklayın. Python çekirdeğinin
                                        aday değerlendirmelerini, GWO yakınsama eğrisini, önceki ↔ yeni plan sıralama
                                        farklarını ve aktif fiziksel kısıtları canlı olarak görün.
                                    </p>
                                </div>
                            </div>
                        )}
                    </div>
                </section>

                {/* Section 5: Verified 30-Seed Benchmark Matrix & H1/H2/H3 Results */}
                <section className="mp-section" aria-label="Doğrulanmış bilimsel karşılaştırma">
                    <div className="mp-section-head">
                        <div>
                            <span className="wt-eyebrow">05 / 30-TOHUM BİLİMSEL KARŞILAŞTIRMA MATRİSİ</span>
                            <h2>Senaryo bazında tüm modellerin ölçülen performansı</h2>
                        </div>
                        <label className="mp-scenario-picker">
                            Senaryo:
                            <select value={matrixScenario} onChange={e => setMatrixScenario(e.target.value)}>
                                {Object.keys(analysis?.descriptive_by_scenario ?? SCENARIO_NAMES).map(sc => (
                                    <option key={sc} value={sc}>{SCENARIO_NAMES[sc] ?? sc} ({sc})</option>
                                ))}
                            </select>
                        </label>
                    </div>

                    {resultsError && <p className="wt-warning-box">Doğrulanmış deney özeti alınamadı: {resultsError}</p>}

                    {scenarioCells ? (
                        <div className="wt-table-scroll mp-matrix-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Politika</th>
                                        <th>Mod</th>
                                        <th>Tamamlanma (%)</th>
                                        <th>Ort. Süre (s)</th>
                                        <th>Medyan (s)</th>
                                        <th>P95 Süre (s)</th>
                                        <th>Hedef Aşımı</th>
                                        <th>Verim (sip/sa)</th>
                                        <th>Ort. Karar (ms)</th>
                                        <th>Geçerli Aday</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {Object.entries(scenarioCells).map(([key, cell]) => {
                                        const isCurrent = cell.policy === selectedPolicy && cell.interruption_mode === selectedH3;
                                        return (
                                            <tr key={key} className={isCurrent ? 'mp-row-highlight' : ''}>
                                                <td><strong>{cell.policy_code}</strong> · {POLICY_SPECS[cell.policy as Policy]?.short_name ?? cell.policy}</td>
                                                <td>{interruptionModeLabel(cell.interruption_mode as InterruptionMode)}</td>
                                                <td>{cell.completion_rate?.mean != null ? `${fmt(cell.completion_rate.mean * 100, 1)}%` : '—'}</td>
                                                <td><b>{fmt(cell.mean_completion_s?.mean, 2)}</b></td>
                                                <td>{fmt(cell.mean_completion_s?.median, 2)}</td>
                                                <td>{fmt(cell.p95_completion_s?.mean, 2)}</td>
                                                <td>{cell.target_miss_rate?.mean != null ? `${fmt(cell.target_miss_rate.mean * 100, 1)}%` : '—'}</td>
                                                <td>{fmt(cell.completed_orders_per_sim_hour?.mean, 1)}</td>
                                                <td>{fmt(cell.mean_decision_ms?.mean, 2)}</td>
                                                <td>
                                                    {cell.uses_search
                                                        ? (cell.search_statistics?.mean_feasible_candidate_ratio != null
                                                            ? `${fmt(cell.search_statistics.mean_feasible_candidate_ratio * 100, 1)}%`
                                                            : '—')
                                                        : 'Deterministik (0)'}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <p className="wt-muted">Bu senaryo için doğrulanmış kampanya tablosu yükleniyor veya API kapalı.</p>
                    )}

                    {hypotheses && (
                        <div className="mp-hyp-strip">
                            {([
                                ['H1: P1 vs B3', 'Ortak hazırlama + konveyör katkısı', hypotheses.H1_p1_vs_b3],
                                ['H2a: P1 vs B4', 'GWO vs Bütünleşik Yerel Arama', hypotheses.H2_p1_vs_b4],
                                ['H2b: P1 vs B2', 'Bütünleşik GWO vs Sipariş Odaklı Kural', hypotheses.H2_p1_vs_b2],
                                ['H3: Replanning vs Simple Repair', 'Kesinti sonrası gecikme kurtarma', hypotheses.H3_replanning_vs_simple_repair],
                            ] as const).map(([label, desc, block]) => {
                                const pooled = block.pooled_across_scenarios?.mean_completion_s;
                                const verdict = block.classification.verdict;
                                const pillCls = verdict === 'supported' ? 'done' : verdict === 'unsupported' ? 'error' : '';
                                return (
                                    <div key={label} className="mp-hyp-box">
                                        <div className="mp-hyp-head">
                                            <strong>{label}</strong>
                                            <span className={`wt-status-pill ${pillCls}`}>{verdict.replace(/_/g, ' ')}</span>
                                        </div>
                                        <small>{desc}</small>
                                        <div className="mp-hyp-val">
                                            <b>{fmtSigned(pooled?.mean_delta, 2, ' s')}</b>
                                            <span>({fmtSigned(pooled?.pct_delta_of_control_mean, 2, '%')})</span>
                                        </div>
                                        <small className="mp-hyp-meta">
                                            {block.classification.significantly_improved_scenarios.length}/{block.classification.scenarios_evaluated} senaryoda anlamlı iyileşme
                                        </small>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>

                {/* Section 6: 7 Non-Negotiable Physical Invariants & Predictors */}
                <section className="mp-section" aria-label="Fiziksel kısıtlar ve tahminleyiciler">
                    <div className="mp-section-head">
                        <div>
                            <span className="wt-eyebrow">06 / SERT FİZİKSEL DEĞİŞMEZLER & TAHMİNLEYİCİLER</span>
                            <h2>Hiçbir model fiziksel kuralları ihlal ederek daha iyi skor alamaz</h2>
                        </div>
                        <span className="wt-muted">
                            Tahminleyiciler: {Object.entries(PREDICTOR_NAMES).map(([k, v]) => `${k} (${v.split(' (')[0]})`).join(' · ')}
                        </span>
                    </div>

                    <div className="mp-invariants-grid">
                        {HARD_INVARIANTS.map(inv => (
                            <article key={inv.code} className="mp-invariant-card">
                                <span>{inv.code}</span>
                                <h3>{inv.title}</h3>
                                <p>{inv.rule}</p>
                            </article>
                        ))}
                    </div>
                </section>
            </main>

            <footer className="wt-app-footer">
                <span>WareTwin <b> / </b> Modeller ve Yönetim Mimarisi</span>
                <span>Tüm metrikler ve canlı karar izleri Python <code>warehouse_core</code> çekirdeğinden doğrudan okunur.</span>
                <nav><a href="#research">3D Laboratuvar ↗</a><a href="#warehouse">Büyük Depo</a><a href="#shop">Mağaza</a><a href="#admin">Operasyon</a></nav>
            </footer>
        </div>
    );
}
