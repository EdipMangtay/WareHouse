import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CommandPayload, StressConfig } from '../../../../packages/contracts/research';
import { researchApi } from '../services/research';
import type {
    ArenaFrame,
    ArenaLaneFrame,
    DecisionDiagnosticRecord,
    WorkloadTelemetry,
} from '../components/research/diagnosticsTypes';
import { AgentOrchestrationPanel } from '../components/research/AgentOrchestrationPanel';
import { ObjectiveInspector } from '../components/research/ObjectiveInspector';
import { GwoVisualizer } from '../components/research/GwoVisualizer';
import { ExplainableDecisionPanel } from '../components/research/ExplainableDecisionPanel';
import { ReplanningViewer } from '../components/research/ReplanningViewer';
import { fmt, interruptionModeLabel, SCENARIO_NAMES, TRIGGER_NAMES } from '../components/research/presentation';
import { Icon } from '../components/research/Icon';
import '../styles/research-tokens.css';
import '../styles/research.css';
import '../styles/arena.css';

const DEFAULT_SCENARIOS = [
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

const STRESS_PRESETS: Record<string, { label: string; config?: StressConfig }> = {
    standard: { label: 'Standart senaryo' },
    heavy_load: {
        label: 'Yoğun talep (26 sip · %85 çok bölgeli)',
        config: { order_count: 26, arrival_interval_s: 2.2, multi_zone_ratio: 0.85 },
    },
    tight_buffers: {
        label: 'Dar tampon & birleştirme (2 tampon / 8 birl.)',
        config: { buffer_slots_per_zone: 2, consolidation_slots: 8 },
    },
};

function policyLaneAccent(policy: string, isH3Repair: boolean): string {
    if (isH3Repair) return '#e11d48';
    switch (policy) {
        case 'fifo': return '#64748b';
        case 'order_aware': return '#0284c7';
        case 'gwo_conveyor': return '#d97706';
        case 'local_search': return '#7c3aed';
        case 'gwo_integrated': return '#0f766e';
        default: return '#0f766e';
    }
}

function robotDotColor(state: string): string {
    if (state === 'FAILED') return '#fb7185';
    if (state === 'CHARGING') return '#fbbf24';
    if (state === 'IDLE') return '#64748b';
    return '#2dd4bf';
}

const ArenaWarehouse2D = memo(function ArenaWarehouse2D({
    lane,
    zones,
    beltLength,
}: {
    lane: ArenaLaneFrame;
    zones: ArenaFrame['config']['zones'];
    beltLength: number;
}) {
    const svgW = 360;
    const svgH = 152;
    const beltY = 94;
    const beltX0 = 14;
    const beltW = 248;
    const safeBeltLen = Math.max(1, beltLength);
    const mapBeltX = (posM: number) => beltX0 + Math.min(1, Math.max(0, posM / safeBeltLen)) * beltW;

    const zaMap = new Map(lane.workload.zone_agents.map(z => [z.zone_id, z]));
    const onBeltCarriers = lane.carriers_2d.filter(c => c.state === 'ON_BELT');
    const readyByZone = new Map<string, number>();
    for (const c of lane.carriers_2d) {
        if (c.state === 'READY') readyByZone.set(c.zone_id, (readyByZone.get(c.zone_id) ?? 0) + 1);
    }

    const consRatio = lane.consolidation.capacity_slots > 0
        ? lane.consolidation.reserved_slots / lane.consolidation.capacity_slots
        : 0;
    const gridId = `arena-grid-${lane.key.replace(/[^a-zA-Z0-9_-]/g, '')}`;

    return (
        <svg
            className="arena-svg-map"
            viewBox={`0 0 ${svgW} ${svgH}`}
            role="img"
            aria-label={`${lane.policy_code} 2B depo durumu`}
        >
            <defs>
                <pattern id={gridId} width="16" height="16" patternUnits="userSpaceOnUse">
                    <path d="M 16 0 L 0 0 0 16" fill="none" stroke="rgba(148, 163, 184, 0.08)" strokeWidth="0.7" />
                </pattern>
            </defs>
            <rect x={0} y={0} width={svgW} height={svgH} fill="#0a1522" />
            <rect x={0} y={0} width={svgW} height={svgH} fill={`url(#${gridId})`} />

            {/* 4 Zone Boxes above belt */}
            {zones.map((z, idx) => {
                const bx = beltX0 + idx * 62;
                const za = zaMap.get(z.id);
                const occ = za?.buffer_claims ?? 0;
                const cap = Math.max(1, za?.buffer_slots ?? z.buffer_slots);
                const ratio = Math.min(1, occ / cap);
                const zoneRobots = lane.robots_2d.filter(r => r.zone_id === z.id);
                const readyCount = readyByZone.get(z.id) ?? 0;
                const mergeX = mapBeltX(z.entry_m);

                return (
                    <g key={z.id}>
                        <rect
                            x={bx}
                            y={9}
                            width={56}
                            height={66}
                            rx={7}
                            fill={za?.backpressure_active ? 'rgba(245, 158, 11, 0.12)' : 'rgba(255, 255, 255, 0.04)'}
                            stroke={za?.robots_failed ? '#fb7185' : za?.backpressure_active ? '#f59e0b' : 'rgba(148, 163, 184, 0.22)'}
                            strokeWidth={1.1}
                        />
                        <text x={bx + 6} y={21} fontSize={9} fontWeight={700} fill="#f1f5f9">
                            {z.id}
                        </text>
                        <text x={bx + 50} y={21} fontSize={8} textAnchor="end" fill="#94a3b8">
                            {occ}/{cap}
                        </text>
                        {/* Buffer fill bar */}
                        <rect x={bx + 5} y={26} width={46} height={4.5} rx={2.25} fill="rgba(148, 163, 184, 0.18)" />
                        <rect
                            x={bx + 5}
                            y={26}
                            width={Math.round(46 * ratio)}
                            height={4.5}
                            rx={2.25}
                            fill={ratio >= 0.99 ? '#fbbf24' : '#2dd4bf'}
                        />
                        {/* Live robot positions inside zone */}
                        {zoneRobots.map((r, rIdx) => {
                            const maxDist = Math.max(1, z.pick_distance_m);
                            const normDist = Math.min(1, Math.max(0, r.distance_m / maxDist));
                            const count = Math.max(1, zoneRobots.length);
                            const stepX = count > 1 ? 38 / (count - 1) : 0;
                            const rx = count === 1 ? bx + 28 : bx + 9 + rIdx * stepX;
                            const ry = 62 - normDist * 20;
                            const color = robotDotColor(r.state);
                            return (
                                <g key={r.id}>
                                    {r.state !== 'IDLE' && (
                                        <circle cx={rx} cy={ry} r={count > 3 ? 6.4 : 7.4} fill={color} opacity={0.22} />
                                    )}
                                    <circle
                                        cx={rx}
                                        cy={ry}
                                        r={count > 3 ? 3.9 : 4.6}
                                        fill={color}
                                        stroke="#0a1522"
                                        strokeWidth={1.2}
                                    >
                                        <title>{`${r.id}: ${r.state}${r.task_id ? ` (${r.task_id})` : ''}`}</title>
                                    </circle>
                                </g>
                            );
                        })}
                        {/* Ready carriers indicator at zone output */}
                        {readyCount > 0 && (
                            <text x={bx + 28} y={71} fontSize={7.2} textAnchor="middle" fill="#5eead4" fontWeight={700}>
                                {readyCount} hazır
                            </text>
                        )}
                        {/* Merge chute connector */}
                        <line x1={mergeX} y1={75} x2={mergeX} y2={beltY} stroke="rgba(94, 234, 212, 0.42)" strokeDasharray="2 2" strokeWidth={1.1} />
                        <circle cx={mergeX} cy={beltY} r={2.4} fill="#5eead4" />
                    </g>
                );
            })}

            {/* Conveyor Belt Track */}
            <rect
                x={beltX0}
                y={beltY}
                width={beltW}
                height={18}
                rx={5}
                fill={lane.belt.stopped ? 'rgba(225, 29, 72, 0.24)' : 'rgba(30, 41, 59, 0.92)'}
                stroke={lane.belt.stopped ? '#fb7185' : 'rgba(94, 234, 212, 0.35)'}
                strokeWidth={1.2}
            />
            <line
                x1={beltX0 + 8}
                y1={beltY + 9}
                x2={beltX0 + beltW - 8}
                y2={beltY + 9}
                stroke={lane.belt.stopped ? 'rgba(251, 113, 133, 0.45)' : 'rgba(94, 234, 212, 0.24)'}
                strokeDasharray="6 6"
                strokeWidth={1}
            />
            <text x={beltX0 + 4} y={beltY + 32} fontSize={8} fill={lane.belt.stopped ? '#fda4af' : '#94a3b8'} fontWeight={600}>
                {lane.belt.stopped
                    ? `KONVEYÖR DURDU (${fmt(lane.belt.restore_at_s)} s)`
                    : `Ortak Konveyör · ${onBeltCarriers.length} taşıyıcı hat üzerinde`}
            </text>

            {/* Live Moving Carriers on Belt */}
            {onBeltCarriers.map(car => {
                const cx = mapBeltX(car.position_m);
                const xPos = Math.max(beltX0 + 3, Math.min(beltX0 + beltW - 11, cx - 4));
                return (
                    <g key={car.id}>
                        <rect
                            x={xPos - 1.5}
                            y={beltY + 2.5}
                            width={11}
                            height={13}
                            rx={3}
                            fill="#2dd4bf"
                            opacity={0.22}
                        />
                        <rect
                            x={xPos}
                            y={beltY + 4}
                            width={8}
                            height={10}
                            rx={2}
                            fill="#5eead4"
                            stroke="#062a27"
                            strokeWidth={0.9}
                        >
                            <title>{`${car.id} (${car.order_id}) @ ${car.position_m} m`}</title>
                        </rect>
                    </g>
                );
            })}

            {/* Consolidation Area Box */}
            <rect
                x={270}
                y={9}
                width={82}
                height={57}
                rx={7}
                fill={consRatio >= 0.99 ? 'rgba(245, 158, 11, 0.14)' : 'rgba(255, 255, 255, 0.045)'}
                stroke={consRatio >= 0.99 ? '#f59e0b' : 'rgba(148, 163, 184, 0.24)'}
                strokeWidth={1.1}
            />
            <text x={276} y={21} fontSize={8.5} fontWeight={700} fill="#e2e8f0">
                Birleştirme
            </text>
            <text x={276} y={35} fontSize={11} fontWeight={700} fill="#5eead4">
                {lane.consolidation.reserved_slots}/{lane.consolidation.capacity_slots}
            </text>
            <rect x={276} y={41} width={70} height={5} rx={2.5} fill="rgba(148, 163, 184, 0.2)" />
            <rect
                x={276}
                y={41}
                width={Math.round(70 * Math.min(1, consRatio))}
                height={5}
                rx={2.5}
                fill={consRatio >= 0.99 ? '#fbbf24' : '#2dd4bf'}
            />
            <text x={276} y={58} fontSize={7.5} fill="#94a3b8">
                {lane.consolidation.active_orders} aktif sipariş
            </text>

            {/* Packing Stations (supports all 1..5 physical PACK-01..05 stations without truncation) */}
            <g>
                <text x={270} y={80} fontSize={8.5} fontWeight={700} fill="#cbd5e1">
                    Paketleme ({lane.packing.length})
                </text>
                {lane.packing.map((p, idx) => {
                    const cols = lane.packing.length > 4 ? 3 : 2;
                    const cellW = cols === 3 ? 25.5 : 39;
                    const gapX = cols === 3 ? 2.5 : 4;
                    const px = 270 + (idx % cols) * (cellW + gapX);
                    const py = 86 + Math.floor(idx / cols) * 29;
                    const fill = p.failed
                        ? 'rgba(225, 29, 72, 0.22)'
                        : p.order_id
                            ? 'rgba(20, 184, 166, 0.2)'
                            : 'rgba(255, 255, 255, 0.04)';
                    const stroke = p.failed ? '#fb7185' : p.order_id ? '#2dd4bf' : 'rgba(148, 163, 184, 0.22)';
                    const labelColor = p.failed ? '#fda4af' : p.order_id ? '#5eead4' : '#94a3b8';
                    return (
                        <g key={p.id}>
                            <rect x={px} y={py} width={cellW} height={25} rx={5} fill={fill} stroke={stroke} strokeWidth={1} />
                            <text x={px + cellW / 2} y={py + 11.5} fontSize={cols === 3 ? 7 : 8} fontWeight={700} textAnchor="middle" fill="#f8fafc">
                                {p.id}
                            </text>
                            <text x={px + cellW / 2} y={py + 21} fontSize={cols === 3 ? 6.2 : 6.8} fontWeight={600} textAnchor="middle" fill={labelColor}>
                                {p.failed ? 'ARIZA' : p.order_id ? `${fmt(p.remaining_s, 0)}s` : 'BOŞ'}
                            </text>
                        </g>
                    );
                })}
            </g>
        </svg>
    );
});

export default function ArenaPage() {
    const [scenarios, setScenarios] = useState<string[]>(DEFAULT_SCENARIOS);
    const [scenario, setScenario] = useState('multi_zone');
    const [scenarioSeed, setScenarioSeed] = useState(1001);
    const [algorithmSeed, setAlgorithmSeed] = useState(101);
    const [searchBudget, setSearchBudget] = useState(8);
    const [includeH3, setIncludeH3] = useState(true);
    const [stressPreset, setStressPreset] = useState('standard');

    const [arena, setArena] = useState<ArenaFrame | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    // Synchronized fault & order injection state
    const [faultRobot, setFaultRobot] = useState('Z1-R1');
    const [faultStation, setFaultStation] = useState('P1');
    const [faultDur, setFaultDur] = useState(20);
    const [orderZones, setOrderZones] = useState<string[]>(['Z1', 'Z2', 'Z3']);

    // Selected lane deep diagnostics drawer
    const [selectedLaneKey, setSelectedLaneKey] = useState<string | null>(null);
    const [laneDiagTab, setLaneDiagTab] = useState<'agents' | 'objective' | 'gwo' | 'explain' | 'replanning'>('objective');
    const [laneDiag, setLaneDiag] = useState<{
        lane_key: string;
        policy: string;
        interruption_mode: string;
        workload: WorkloadTelemetry;
        agent_orchestration?: import('../components/research/diagnosticsTypes').AgentOrchestrationPayload;
        decisions: DecisionDiagnosticRecord[];
    } | null>(null);
    const [laneDiagLoading, setLaneDiagLoading] = useState(false);

    const activeArenaIdRef = useRef<string | null>(null);

    useEffect(() => {
        sessionStorage.setItem('wt-g-arena', '1');
        researchApi
            .catalog()
            .then(cat => {
                if (cat.scenarios?.length) setScenarios(cat.scenarios);
            })
            .catch(() => {});
        return () => {
            if (activeArenaIdRef.current) {
                researchApi.deleteArena(activeArenaIdRef.current).catch(() => {});
                activeArenaIdRef.current = null;
            }
        };
    }, []);

    // Live polling when Arena playback is running
    useEffect(() => {
        if (!arena || arena.paused || arena.finished) return;
        const timer = setInterval(() => {
            researchApi
                .arenaState(arena.arena_id)
                .then(next => setArena(next))
                .catch(e => setError((e as Error).message));
        }, 350);
        return () => clearInterval(timer);
    }, [arena?.arena_id, arena?.paused, arena?.finished]);

    // Fetch deep diagnostics for the selected lane whenever arena revision advances
    useEffect(() => {
        if (!arena || !selectedLaneKey) return;
        let cancelled = false;
        setLaneDiagLoading(true);
        researchApi
            .arenaLaneDiagnostics(arena.arena_id, selectedLaneKey)
            .then(data => {
                if (!cancelled) setLaneDiag(data);
            })
            .catch(() => {})
            .finally(() => {
                if (!cancelled) setLaneDiagLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [arena?.arena_id, arena?.revision, selectedLaneKey]);

    const launchArena = useCallback(async () => {
        setBusy(true);
        setError('');
        const prevId = activeArenaIdRef.current;
        try {
            const preset = STRESS_PRESETS[stressPreset];
            const created = await researchApi.createArena({
                scenario,
                warehouse_profile: scenario.startsWith('large_') ? 'large_warehouse_v1' : 'benchmark_4zone',
                scenario_seed: scenarioSeed,
                algorithm_seed: algorithmSeed,
                search_budget: searchBudget,
                include_simple_repair: includeH3,
                stress_config: preset?.config,
            });
            if (prevId && prevId !== created.arena_id) {
                researchApi.deleteArena(prevId).catch(() => {});
            }
            activeArenaIdRef.current = created.arena_id;
            setArena(created);
            setSelectedLaneKey(null);
            setLaneDiag(null);
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }, [scenario, scenarioSeed, algorithmSeed, searchBudget, includeH3, stressPreset]);

    const sendArenaCommand = useCallback(
        async (cmd: CommandPayload) => {
            if (!arena || busy) return;
            setBusy(true);
            setError('');
            try {
                const updated = await researchApi.arenaCommand(arena.arena_id, cmd);
                setArena(updated);
            } catch (e) {
                setError((e as Error).message);
            } finally {
                setBusy(false);
            }
        },
        [arena, busy],
    );

    const bestMeanCompleted = useMemo(() => {
        if (!arena) return null;
        const vals = arena.lanes
            .map(l => l.metrics.mean_completion_s)
            .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
        return vals.length ? Math.min(...vals) : null;
    }, [arena]);

    const completionCountsDiffer = useMemo(() => {
        if (!arena || arena.lanes.length < 2) return false;
        const counts = new Set(arena.lanes.map(l => l.metrics.completed_orders ?? 0));
        return counts.size > 1;
    }, [arena]);

    const selectedLane = arena?.lanes.find(l => l.key === selectedLaneKey) ?? null;

    return (
        <div className="arena-app research-app" data-testid="arena-page">
            <header className="wt-toolbar arena-header">
                <a className="wt-brand" href="#arena" aria-label="WareTwin Çoklu Model Arenası">
                    <span className="wt-brand-mark"><Icon name="cube" size={22}/></span>
                    <b>ware<span>twin</span><small>ÇOKLU MODEL ARENASI</small></b>
                </a>
                <nav className="arena-nav" aria-label="Platform görünümleri">
                    <a href="#arena" className="active">5-Model Arena</a>
                    <a href="#research">3D Araştırma Deposu</a>
                    <a href="#models">Modeller</a>
                    <a href="#shop">Mağaza</a>
                    <a href="#track">Takip</a>
                    <a href="#admin">Operasyon</a>
                    <a href="#legacy-warehouse">Uyumluluk</a>
                </nav>
                <div className="arena-header-meta">
                    {arena && (
                        <span className="wt-badge ok" data-testid="arena-clock">
                            t = {fmt(arena.time_s)} s · {arena.lanes.length} senkronize model
                        </span>
                    )}
                </div>
            </header>

            <main className="arena-scroll">
                {/* Scientific Scope Banner */}
                <section className="arena-scope-banner" role="note" data-testid="arena-scope-banner">
                    <div className="arena-banner-copy">
                        <span className="arena-kicker"><i/> SENKRONİZE CANLI KARŞILAŞTIRMA ARENASI · TEK TOHUM GÖSTERİMİ</span>
                        <h1>Aynı depo, aynı siparişler, aynı kesintiler — <em>5 algoritma eş zamanlı.</em></h1>
                        <p>
                            {arena?.statistical_note ??
                                'Tüm politika şeritleri özdeş senaryo gerçekleşimini, ortak rastgele sayı akışlarını (CRN), fiziksel kuralları ve eş zamanlı enjekte edilen arızaları paylaşır. İstatistiksel olarak geçerli politika sıralaması için 30-tohum toplu deneyini (Rapor & Batch) kullanın.'}
                        </p>
                    </div>
                    <div className="arena-banner-pills" aria-hidden="true">
                        <div>
                            <small>ADİL KIYAS</small>
                            <strong>CRN Kilitli</strong>
                            <span>Özdeş dış olay akışı</span>
                        </div>
                        <div>
                            <small>FİZİK MOTORU</small>
                            <strong>7 Değişmez</strong>
                            <span>Tek otorite Python</span>
                        </div>
                        <div>
                            <small>ARAMA BÜTÇESİ</small>
                            <strong>B = {searchBudget}</strong>
                            <span>{includeH3 ? '5 politika + H3' : '5 ana politika'}</span>
                        </div>
                    </div>
                </section>

                {error && (
                    <div className="wt-error-banner" role="alert">
                        <Icon name="alert"/>
                        <span>{error}</span>
                        <button className="wt-icon-button" aria-label="Hatayı kapat" onClick={() => setError('')}><Icon name="close" size={14}/></button>
                    </div>
                )}

                {/* Arena Configuration & Launch Bar */}
                <section className="arena-setup-bar wt-surface" aria-label="Arena yapılandırması">
                    <div className="arena-config-grid">
                        <label>
                            <span>Senaryo</span>
                            <select value={scenario} onChange={e => setScenario(e.target.value)} data-testid="arena-scenario-select">
                                {scenarios.map(s => (
                                    <option key={s} value={s}>{SCENARIO_NAMES[s] ?? s}</option>
                                ))}
                            </select>
                        </label>
                        <label>
                            <span>Stres Profili</span>
                            <select value={stressPreset} onChange={e => setStressPreset(e.target.value)}>
                                {Object.entries(STRESS_PRESETS).map(([k, v]) => (
                                    <option key={k} value={k}>{v.label}</option>
                                ))}
                            </select>
                        </label>
                        <label>
                            <span>Senaryo Tohumu</span>
                            <input type="number" value={scenarioSeed} onChange={e => setScenarioSeed(Number(e.target.value) || 1001)} />
                        </label>
                        <label>
                            <span>Algoritma Tohumu</span>
                            <input type="number" value={algorithmSeed} onChange={e => setAlgorithmSeed(Number(e.target.value) || 101)} />
                        </label>
                        <label>
                            <span>Arama Bütçesi</span>
                            <input type="number" min={2} max={40} value={searchBudget} onChange={e => setSearchBudget(Math.max(2, Number(e.target.value) || 8))} />
                        </label>
                        <label className="arena-check-field">
                            <input type="checkbox" checked={includeH3} onChange={e => setIncludeH3(e.target.checked)} data-testid="arena-h3-toggle" />
                            <span>6. şerit: H3 Basit Onarım (simple_repair)</span>
                        </label>
                        <button className="wt-primary" disabled={busy} onClick={launchArena} data-testid="arena-launch-btn">
                            <Icon name="play" size={14}/>
                            {arena ? 'Arenayı Yeniden Kur' : 'Arenayı Başlat'}
                        </button>
                    </div>

                    {arena && (
                        <div className="arena-sync-controls" data-testid="arena-sync-controls">
                            <div className="arena-ctrl-group">
                                <span className="wt-eyebrow">ORTAK ZAMAN KONTROLÜ</span>
                                <div className="arena-btn-row">
                                    <button
                                        className="wt-primary"
                                        disabled={busy || arena.finished}
                                        data-testid="arena-play-btn"
                                        onClick={() => sendArenaCommand(arena.paused ? { action: 'PLAY', speed: 2 } : { action: 'PAUSE' })}
                                    >
                                        <Icon name={arena.paused ? 'play' : 'pause'} size={14}/>
                                        {arena.paused ? 'Tümünü Başlat' : 'Duraklat'}
                                    </button>
                                    <button
                                        disabled={busy || !arena.paused || arena.finished}
                                        data-testid="arena-step1-btn"
                                        onClick={() => sendArenaCommand({ action: 'STEP', ticks: 1 })}
                                    >
                                        +1 Adım
                                    </button>
                                    <button
                                        disabled={busy || !arena.paused || arena.finished}
                                        data-testid="arena-step20-btn"
                                        onClick={() => sendArenaCommand({ action: 'STEP', ticks: 20 })}
                                    >
                                        +20 Adım (+10 s)
                                    </button>
                                    <button disabled={busy} data-testid="arena-reset-btn" onClick={() => sendArenaCommand({ action: 'RESET' })}>
                                        <Icon name="reset" size={14}/>Sıfırla
                                    </button>
                                </div>
                            </div>

                            <div className="arena-ctrl-group">
                                <span className="wt-eyebrow">SENKRONİZE ARIZA ENJEKSİYONU (TÜM ŞERİTLERE AYNI ANDA)</span>
                                <div className="arena-btn-row">
                                    <input
                                        type="number"
                                        min={1}
                                        max={180}
                                        style={{ width: 58 }}
                                        aria-label="Arıza süresi"
                                        value={faultDur}
                                        onChange={e => setFaultDur(Math.max(1, Number(e.target.value) || 20))}
                                    />
                                    <select aria-label="Arıza robotu" value={faultRobot} onChange={e => setFaultRobot(e.target.value)}>
                                        {(arena.lanes[0]?.robots_2d ?? []).map(r => (
                                            <option key={r.id} value={r.id}>{r.id}</option>
                                        ))}
                                    </select>
                                    <button
                                        disabled={busy || arena.finished}
                                        data-testid="arena-inject-robot-btn"
                                        onClick={() => sendArenaCommand({ action: 'INJECT', kind: 'ROBOT_FAILURE', target: faultRobot, duration_s: faultDur })}
                                    >
                                        Robot Arızası ({faultDur}s)
                                    </button>
                                    <button
                                        disabled={busy || arena.finished}
                                        data-testid="arena-inject-belt-btn"
                                        onClick={() => sendArenaCommand({ action: 'INJECT', kind: 'BELT_STOP', duration_s: faultDur })}
                                    >
                                        Konveyör Duruşu ({faultDur}s)
                                    </button>
                                    <select aria-label="Arıza istasyonu" value={faultStation} onChange={e => setFaultStation(e.target.value)}>
                                        {(arena.lanes[0]?.packing ?? []).map(p => (
                                            <option key={p.id} value={p.id}>{p.id}</option>
                                        ))}
                                    </select>
                                    <button
                                        disabled={busy || arena.finished}
                                        data-testid="arena-inject-packing-btn"
                                        onClick={() => sendArenaCommand({ action: 'INJECT', kind: 'PACKING_FAILURE', target: faultStation, duration_s: faultDur })}
                                    >
                                        Paketleme Arızası
                                    </button>
                                </div>
                            </div>

                            <div className="arena-ctrl-group">
                                <span className="wt-eyebrow">SENKRONİZE ÇOK BÖLGELİ SİPARİŞ</span>
                                <div className="arena-btn-row">
                                    {arena.config.zones.map(z => (
                                        <label key={z.id} className="arena-zone-chk">
                                            <input
                                                type="checkbox"
                                                checked={orderZones.includes(z.id)}
                                                onChange={e =>
                                                    setOrderZones(prev => (e.target.checked ? [...prev, z.id] : prev.filter(id => id !== z.id)))
                                                }
                                            />
                                            {z.id}
                                        </label>
                                    ))}
                                    <button
                                        disabled={busy || arena.finished || !orderZones.length}
                                        data-testid="arena-add-order-btn"
                                        onClick={() =>
                                            sendArenaCommand({
                                                action: 'ADD_ORDER',
                                                order_id: `ARENA-${Math.round(arena.time_s)}-${Math.floor(Math.random() * 90 + 10)}`,
                                                zones: orderZones,
                                                due_after_s: 120,
                                            })
                                        }
                                    >
                                        Tümüne Sipariş Ekle
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </section>

                {/* Synchronized Model Lane Grid */}
                {arena ? (
                    <>
                        <section className="arena-lanes-grid" aria-label="Senkronize model şeritleri" data-testid="arena-lanes-grid">
                            {arena.lanes.map(lane => {
                                const isSelected = selectedLaneKey === lane.key;
                                const isH3Repair = lane.interruption_mode === 'simple_repair';
                                const meanS = lane.metrics.mean_completion_s;
                                const isBestMean =
                                    !completionCountsDiffer &&
                                    bestMeanCompleted != null &&
                                    typeof meanS === 'number' &&
                                    Math.abs(meanS - bestMeanCompleted) < 1e-6;

                                return (
                                    <article
                                        key={lane.key}
                                        className={`arena-lane-card wt-surface ${isSelected ? 'selected' : ''} ${lane.policy === 'gwo_integrated' && !isH3Repair ? 'featured' : ''}`}
                                        style={{ '--lane-accent': policyLaneAccent(lane.policy, isH3Repair) } as React.CSSProperties}
                                        data-testid={`arena-lane-${lane.key}`}
                                    >
                                        <div className="arena-lane-head">
                                            <div>
                                                <div className="arena-lane-badges">
                                                    <span className="arena-code-pill">{lane.policy_code}</span>
                                                    <span className="wt-badge">
                                                        {lane.uses_search ? 'Arama tabanlı' : 'Kural tabanlı'}
                                                    </span>
                                                    {isH3Repair && <span className="wt-badge warn">H3 Basit Onarım</span>}
                                                    {isBestMean && <span className="wt-badge ok">En düşük ort.</span>}
                                                </div>
                                                <h2>{lane.policy_name}{isH3Repair ? ' (Basit Onarım)' : ''}</h2>
                                            </div>
                                            <div className="arena-lane-time">
                                                <span className="wt-mono">t={fmt(lane.time_s)}s</span>
                                                <button
                                                    type="button"
                                                    data-testid={`arena-inspect-${lane.key}`}
                                                    onClick={() => setSelectedLaneKey(isSelected ? null : lane.key)}
                                                >
                                                    {isSelected ? 'Kapat' : 'Tanılama İncele'}
                                                </button>
                                            </div>
                                        </div>

                                        {/* Lightweight 2D Warehouse SVG */}
                                        <ArenaWarehouse2D
                                            lane={lane}
                                            zones={arena.config.zones}
                                            beltLength={arena.config.belt_length_m}
                                        />

                                        {/* Live KPI Strip */}
                                        <dl className="arena-lane-kpis">
                                            <div>
                                                <dt>Gelen / Açık / Biten</dt>
                                                <dd className="wt-mono">
                                                    {lane.workload.arrived_orders} / {lane.metrics.open_orders ?? 0} / {lane.metrics.completed_orders ?? 0}
                                                </dd>
                                            </div>
                                            <div>
                                                <dt>Ort. / P95 Süre</dt>
                                                <dd className="wt-mono">
                                                    {fmt(lane.metrics.mean_completion_s)} / {fmt(lane.metrics.p95_completion_s)} s
                                                </dd>
                                            </div>
                                            <div>
                                                <dt>Hedef Aşımı</dt>
                                                <dd className="wt-mono">
                                                    {lane.metrics.target_miss_rate != null ? `${fmt(lane.metrics.target_miss_rate * 100, 1)}%` : '—'}
                                                </dd>
                                            </div>
                                            <div>
                                                <dt>Karar Süresi / J(X,t)</dt>
                                                <dd className="wt-mono">
                                                    {fmt(lane.metrics.mean_decision_ms, 2)} ms ·{' '}
                                                    {lane.latest_decision?.predicted_objective_s != null
                                                        ? `${fmt(lane.latest_decision.predicted_objective_s, 1)}s`
                                                        : 'Kural'}
                                                </dd>
                                            </div>
                                        </dl>

                                        {/* Active Bottlenecks */}
                                        {lane.workload.bottlenecks.length > 0 && (
                                            <div className="arena-lane-bnecks">
                                                {lane.workload.bottlenecks.slice(0, 2).map((b, i) => (
                                                    <span key={i} className={`wt-badge ${b.severity === 'critical' ? 'err' : 'warn'}`}>
                                                        {b.resource}: {b.kind}
                                                    </span>
                                                ))}
                                            </div>
                                        )}

                                        {/* Parallel Preparation & Conveyor Queues + Latest Decision Explanation */}
                                        <div className="arena-lane-decision">
                                            {lane.latest_decision ? (
                                                <>
                                                    <div className="arena-dec-meta">
                                                        <b>Plan v{lane.latest_decision.plan_version ?? '—'}</b>
                                                        <span>{TRIGGER_NAMES[lane.latest_decision.trigger] ?? lane.latest_decision.trigger}</span>
                                                        <span className="wt-mono">{lane.latest_decision.evaluations} aday</span>
                                                    </div>
                                                    <p className="arena-dec-exp">{lane.latest_decision.explanation}</p>
                                                    <div className="arena-queues">
                                                        <div>
                                                            <small>Hazırlama sırası:</small>
                                                            <span className="wt-mono">
                                                                {lane.latest_decision.preparation.slice(0, 5).join(' → ') || '—'}
                                                            </span>
                                                        </div>
                                                        <div>
                                                            <small>Konveyör sırası:</small>
                                                            <span className="wt-mono">
                                                                {lane.latest_decision.conveyor.slice(0, 5).join(' → ') || '—'}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </>
                                            ) : (
                                                <p className="wt-muted">İlk koordinasyon adımı için "+1 Adım" veya "Tümünü Başlat" kullanın.</p>
                                            )}
                                        </div>
                                    </article>
                                );
                            })}
                        </section>

                        {/* Deep Lane Diagnostics Drawer */}
                        {selectedLane && (
                            <section className="arena-detail-drawer wt-surface" data-testid="arena-detail-drawer">
                                <div className="arena-drawer-head">
                                    <div>
                                        <span className="wt-eyebrow">ŞERİT DERİN TANILAMA · {selectedLane.policy_code}</span>
                                        <h2>
                                            {selectedLane.policy_name} ({interruptionModeLabel(selectedLane.interruption_mode)})
                                        </h2>
                                    </div>
                                    <div className="wt-tabs" role="tablist">
                                        {[
                                            ['agents', 'Ajanlar & Koordinatör'],
                                            ['objective', 'Amaç J(X,t)'],
                                            ['gwo', 'GWO İzi'],
                                            ['explain', 'Açıklanabilir Kararlar'],
                                            ['replanning', 'Önce/Sonra Replanning'],
                                        ].map(([id, label]) => (
                                            <button
                                                key={id}
                                                role="tab"
                                                aria-selected={laneDiagTab === id}
                                                onClick={() => setLaneDiagTab(id as typeof laneDiagTab)}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                    <button className="wt-icon-button" aria-label="Tanılama panelini kapat" onClick={() => setSelectedLaneKey(null)}>
                                        <Icon name="close" size={16}/>
                                    </button>
                                </div>

                                {laneDiagLoading && !laneDiag ? (
                                    <p className="wt-muted">Şerit tanılaması yükleniyor…</p>
                                ) : laneDiag ? (
                                    <div className="arena-drawer-body">
                                        {laneDiagTab === 'agents' && <AgentOrchestrationPanel orchestration={laneDiag.agent_orchestration} />}
                                        {laneDiagTab === 'objective' && (
                                            <ObjectiveInspector
                                                diagnostics={laneDiag.decisions}
                                                realizedMeanS={selectedLane.metrics.mean_completion_s}
                                            />
                                        )}
                                        {laneDiagTab === 'gwo' && <GwoVisualizer diagnostics={laneDiag.decisions} />}
                                        {laneDiagTab === 'explain' && <ExplainableDecisionPanel diagnostics={laneDiag.decisions} />}
                                        {laneDiagTab === 'replanning' && <ReplanningViewer diagnostics={laneDiag.decisions} />}
                                    </div>
                                ) : null}
                            </section>
                        )}

                        {/* Unified KPI Comparison Table */}
                        <section className="arena-kpi-table wt-surface" aria-label="Senkronize KPI karşılaştırma tablosu">
                            <div className="arena-table-head">
                                <div>
                                    <span className="wt-eyebrow">YAN YANA CANLI KPI KARŞILAŞTIRMASI</span>
                                    <h2>Tüm Politikalar · t = {fmt(arena.time_s)} s (Tohum s{arena.scenario_seed} / a{arena.algorithm_seed})</h2>
                                </div>
                                {completionCountsDiffer && (
                                    <span className="wt-badge warn">
                                        Tamamlanan sipariş sayıları farklı — yalnızca ort. süreye göre sıralama yapılmaz!
                                    </span>
                                )}
                            </div>
                            <div className="lab-table-scroll">
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Kod</th>
                                            <th>Model / H3 Modu</th>
                                            <th>Tamamlanan</th>
                                            <th>Açık (Gecikmiş)</th>
                                            <th>Ort. Süre (s)</th>
                                            <th>P95 (s)</th>
                                            <th>Hedef Aşımı</th>
                                            <th>Rezervasyon Rev.</th>
                                            <th>Ort. Karar (ms)</th>
                                            <th>Son J(X,t)</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {arena.lanes.map(l => (
                                            <tr key={l.key}>
                                                <td><b>{l.policy_code}</b></td>
                                                <td>{l.policy_name} <small>({interruptionModeLabel(l.interruption_mode)})</small></td>
                                                <td className="wt-mono">{l.metrics.completed_orders ?? 0}</td>
                                                <td className="wt-mono">{l.metrics.open_orders ?? 0} ({l.metrics.overdue_open_orders ?? 0})</td>
                                                <td className="wt-mono">{fmt(l.metrics.mean_completion_s, 2)}</td>
                                                <td className="wt-mono">{fmt(l.metrics.p95_completion_s, 2)}</td>
                                                <td className="wt-mono">
                                                    {l.metrics.target_miss_rate != null ? `${fmt(l.metrics.target_miss_rate * 100, 1)}%` : '—'}
                                                </td>
                                                <td className="wt-mono">{l.metrics.reservation_revisions ?? 0}</td>
                                                <td className="wt-mono">{fmt(l.metrics.mean_decision_ms, 2)}</td>
                                                <td className="wt-mono">
                                                    {l.latest_decision?.predicted_objective_s != null
                                                        ? `${fmt(l.latest_decision.predicted_objective_s, 2)} s`
                                                        : 'Kural tabanlı'}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </section>
                    </>
                ) : (
                    <section className="arena-empty wt-surface">
                        <Icon name="layers" size={32}/>
                        <h2>Senkronize 5-Model Karşılaştırma Arenasını Başlatın</h2>
                        <p>
                            Yukarıdan senaryo, tohum ve bütçeyi seçip <b>Arenayı Başlat</b> düğmesine basın. B1 FIFO, B2 Sipariş Odaklı, B3 Konveyör GWO, B4 Yerel Arama ve P1 Bütünleşik GWO (ve isteğe bağlı H3 Basit Onarım) birbirinden bağımsız Python simülasyon motorlarında aynı dış senaryo üzerinde eş zamanlı çalışır.
                        </p>
                    </section>
                )}
            </main>
        </div>
    );
}
