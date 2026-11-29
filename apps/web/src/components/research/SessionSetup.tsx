import { useEffect, useState } from 'react';
import type { InterruptionMode, Policy, PredictorName, StressConfig } from '../../../../../packages/contracts/research';
import type { ResearchSession } from './useResearchSession';
import { useFocusTrap } from '../ui/useFocusTrap';
import { Icon } from './Icon';
import {
    INTERRUPTION_MODE_LIST,
    interruptionModeDescription,
    interruptionModeLabel,
    POLICY_LIST,
    policyDescription,
    policyLabel,
    PREDICTOR_NAMES,
    SCENARIO_NAMES,
} from './presentation';

type WarehouseConfigProfile = 'benchmark_4zone' | 'expanded_4zone' | 'tight_stress_4zone';

const WAREHOUSE_PROFILES: Record<WarehouseConfigProfile, { label: string; note: string; stress?: StressConfig }> = {
    benchmark_4zone: {
        label: 'Doğrulanmış 4-Bölge Bilimsel Kıyaslama Deposu (v1.0.0)',
        note: '2.700 koşuluk dondurulmuş protokol ile birebir aynı fiziksel geometri (4 bölge, senaryo tanımlı kapasiteler).',
    },
    expanded_4zone: {
        label: 'Genişletilmiş 4-Bölge Yüksek Kapasite Deposu (3 robot/bölge · 6 tampon · 16 birl.)',
        note: 'Yapılandırılabilir yüksek kapasiteli varyant. Dondurulmuş 2.700 koşuluk kıyaslama yalnızca v1.0.0 temel topolojisini doğrular.',
        stress: {
            robots_per_zone: 3,
            buffer_slots_per_zone: 6,
            consolidation_slots: 16,
            packing_stations: 3,
        },
    },
    tight_stress_4zone: {
        label: 'Dar Kapasiteli Stres Deposu (2 tampon/bölge · 8 birl. · yoğun talep)',
        note: 'Tampon geri basıncı ve birleştirme darboğazlarını gözlemlemek için sıkılaştırılmış kapasite yapılandırması.',
        stress: {
            buffer_slots_per_zone: 2,
            consolidation_slots: 8,
            multi_zone_ratio: 0.85,
        },
    },
};

export function SessionSetup({ session, close }: { session: ResearchSession; close: () => void }) {
    const state = session.frame?.state;
    const [warehouseProfile, setWarehouseProfile] = useState<WarehouseConfigProfile>('benchmark_4zone');
    const [scenario, setScenario] = useState(state?.scenario ?? 'multi_zone');
    const [policy, setPolicy] = useState<Policy>(state?.policy ?? 'gwo_integrated');
    const [interruptionMode, setInterruptionMode] = useState<InterruptionMode>(state?.interruption_mode ?? 'replanning');
    const [predictor, setPredictor] = useState<PredictorName>(state?.predictor ?? 'historical');
    const [seed, setSeed] = useState(state?.scenario_seed ?? 42);
    const [algorithmSeed, setAlgorithmSeed] = useState(state?.algorithm_seed ?? 7);
    const [budget, setBudget] = useState(state?.search_budget ?? 12);
    const [populationSize, setPopulationSize] = useState<string>(state?.population_size != null ? String(state.population_size) : '4');
    const [timeLimitMs, setTimeLimitMs] = useState<string>(state?.time_limit_ms != null ? String(state.time_limit_ms) : '');
    const [planningHorizon, setPlanningHorizon] = useState<string>(state?.config.planning_horizon_s != null ? String(state.config.planning_horizon_s) : '');
    const [replanInterval, setReplanInterval] = useState<string>(state?.config.replan_s != null ? String(state.config.replan_s) : '');
    const [commitmentS, setCommitmentS] = useState<string>(state?.config.commitment_s != null ? String(state.config.commitment_s) : '');

    const policies = session.policyDetails.length ? session.policyDetails : POLICY_LIST;
    const modes = session.interruptionModes.length ? session.interruptionModes : INTERRUPTION_MODE_LIST;
    const predictorList = session.predictors.length ? session.predictors : (['historical', 'physical'] as PredictorName[]);
    const trap = useFocusTrap<HTMLDivElement>(true);

    useEffect(() => {
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !session.busy) close(); };
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [close, session.busy]);

    const optNum = (raw: string) => {
        const trimmed = raw.trim();
        if (!trimmed) return undefined;
        const parsed = Number(trimmed);
        return Number.isFinite(parsed) ? parsed : undefined;
    };

    return <div className="wt-modal-backdrop"><div ref={trap} className="wt-modal" role="dialog" aria-modal="true" aria-labelledby="setup-title">
        <div className="wt-panel-heading">
            <span className="wt-eyebrow">DENEY YAPILANDIRMASI</span>
            <button className="wt-icon-button" aria-label="Yapılandırmayı kapat" disabled={session.busy} onClick={close}><Icon name="close"/></button>
        </div>
        <h2 id="setup-title">Operasyonu hazırla.</h2>
        <p>Aynı fiziksel depo kuralları altında senaryo, algoritma, tahminleyici ve arama parametrelerini yapılandırın.</p>
        <form onSubmit={async e => {
            e.preventDefault();
            const profileStress = WAREHOUSE_PROFILES[warehouseProfile].stress;
            const payload = {
                scenario,
                policy,
                interruption_mode: interruptionMode,
                predictor,
                scenario_seed: seed,
                algorithm_seed: algorithmSeed,
                search_budget: budget,
                ...(optNum(populationSize) !== undefined ? { population_size: Math.round(optNum(populationSize)!) } : {}),
                ...(optNum(timeLimitMs) !== undefined ? { time_limit_ms: optNum(timeLimitMs) } : {}),
                ...(optNum(planningHorizon) !== undefined ? { planning_horizon_s: optNum(planningHorizon) } : {}),
                ...(optNum(replanInterval) !== undefined ? { replan_s: optNum(replanInterval) } : {}),
                ...(optNum(commitmentS) !== undefined ? { commitment_s: optNum(commitmentS) } : {}),
                ...(profileStress ? { stress_config: profileStress } : {}),
            };
            if (await session.create(payload)) close();
        }}>
            <label>Depo yapılandırması
                <select
                    data-testid="setup-warehouse-profile"
                    value={warehouseProfile}
                    onChange={e => setWarehouseProfile(e.target.value as WarehouseConfigProfile)}
                >
                    {Object.entries(WAREHOUSE_PROFILES).map(([id, p]) => (
                        <option key={id} value={id}>{p.label}</option>
                    ))}
                </select>
            </label>
            <p className="wt-muted">{WAREHOUSE_PROFILES[warehouseProfile].note}</p>

            <label>Senaryo
                <select value={scenario} onChange={e => setScenario(e.target.value)}>
                    {(session.scenarios.length ? session.scenarios : Object.keys(SCENARIO_NAMES)).map(s => (
                        <option key={s} value={s}>{SCENARIO_NAMES[s] ?? s} ({s})</option>
                    ))}
                </select>
            </label>
            <label>Karar yöntemi (B1–P1)
                <select value={policy} onChange={e => setPolicy(e.target.value as Policy)}>
                    {policies.map(spec => (
                        <option key={spec.id} value={spec.id}>{policyLabel(spec.id, policies)} ({spec.id})</option>
                    ))}
                </select>
            </label>
            <p className="wt-muted">{policyDescription(policy, policies)}</p>

            <label>Kesinti yönetimi (H3)
                <select value={interruptionMode} onChange={e => setInterruptionMode(e.target.value as InterruptionMode)}>
                    {modes.map(spec => (
                        <option key={spec.id} value={spec.id}>{interruptionModeLabel(spec.id, modes)} ({spec.id})</option>
                    ))}
                </select>
            </label>
            <p className="wt-muted">{interruptionModeDescription(interruptionMode, modes)}</p>

            <label>Süre tahminleyici
                <select value={predictor} onChange={e => setPredictor(e.target.value as PredictorName)}>
                    {predictorList.map(p => (
                        <option key={p} value={p}>{PREDICTOR_NAMES[p] ?? p}</option>
                    ))}
                </select>
            </label>

            <div className="wt-form-grid">
                <label>Dış senaryo tohumu<input type="number" required value={seed} onChange={e => setSeed(Number(e.target.value))}/></label>
                <label>Algoritma tohumu<input type="number" required value={algorithmSeed} onChange={e => setAlgorithmSeed(Number(e.target.value))}/></label>
                <label>Aday bütçesi<input type="number" min={1} max={128} required value={budget} onChange={e => setBudget(Number(e.target.value))}/></label>
            </div>

            <details className="wt-advanced-params">
                <summary>Gelişmiş araştırma parametreleri (isteğe bağlı)</summary>
                <div className="wt-form-grid" style={{ marginTop: 10 }}>
                    <label>GWO popülasyonu<input type="number" min={3} max={256} placeholder="4" value={populationSize} onChange={e => setPopulationSize(e.target.value)}/></label>
                    <label>Süre limiti (ms)<input type="number" min={1} max={2000} step="any" placeholder="Sınırsız" value={timeLimitMs} onChange={e => setTimeLimitMs(e.target.value)}/></label>
                    <label>Planlama ufku (s)<input type="number" min={10} max={3600} step="any" placeholder="120" value={planningHorizon} onChange={e => setPlanningHorizon(e.target.value)}/></label>
                    <label>Yeniden planlama (s)<input type="number" min={1} max={600} step="any" placeholder="15" value={replanInterval} onChange={e => setReplanInterval(e.target.value)}/></label>
                    <label>Bağlılık aralığı (s)<input type="number" min={0} max={60} step="any" placeholder="2" value={commitmentS} onChange={e => setCommitmentS(e.target.value)}/></label>
                </div>
            </details>

            {session.error && <p role="alert" className="wt-error-text">{session.error}</p>}
            <p className="wt-muted">{state ? 'Önceki oturum arşivlenir. ' : ''}Yeni oturum duraklatılmış olarak açılır; tüm operasyon süreleri simülasyon saniyesidir.</p>
            <button className="wt-primary wt-wide" disabled={session.busy}>{session.busy ? 'Oturum hazırlanıyor…' : 'Oturum oluştur'}<Icon name="arrow"/></button>
        </form>
    </div></div>;
}
