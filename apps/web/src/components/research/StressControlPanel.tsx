import { memo, useState } from 'react';
import type { ResearchSnapshot, ScheduledFault, StressConfig } from '../../../../../packages/contracts/research';
import type { WorkloadTelemetry } from './diagnosticsTypes';
import type { ResearchSession } from './useResearchSession';
import { fmt } from './presentation';

export const StressControlPanel = memo(function StressControlPanel({
    state,
    session,
    workload,
    onStressApplied,
}: {
    state: ResearchSnapshot;
    session: ResearchSession;
    workload: WorkloadTelemetry | null;
    onStressApplied?: () => void;
}) {
    // Physical & demand stress configuration (safely creates a NEW session)
    const [orderCount, setOrderCount] = useState(20);
    const [arrivalInterval, setArrivalInterval] = useState(3.0);
    const [multiZoneRatio, setMultiZoneRatio] = useState(0.75);
    const [z1w, setZ1w] = useState(1.0);
    const [z2w, setZ2w] = useState(1.0);
    const [z3w, setZ3w] = useState(1.0);
    const [z4w, setZ4w] = useState(1.0);
    const [robotsPerZone, setRobotsPerZone] = useState(state.config.zones[0]?.robots ?? 2);
    const [bufferPerZone, setBufferPerZone] = useState(state.config.zones[0]?.buffer_slots ?? 4);
    const [consolidationSlots, setConsolidationSlots] = useState(state.config.consolidation_slots);
    const [packingStations, setPackingStations] = useState(state.config.packing_stations);
    const [packingS, setPackingS] = useState(state.config.packing_s);
    const [beltSpeed, setBeltSpeed] = useState(state.config.belt_speed_mps);
    const [safeGap, setSafeGap] = useState(state.config.safe_gap_m);
    const [prepCv, setPrepCv] = useState(state.config.preparation_cv ?? 0.15);
    const [scheduledFaults, setScheduledFaults] = useState<ScheduledFault[]>([]);
    const [faultKind, setFaultKind] = useState<ScheduledFault['kind']>('ROBOT_FAILURE');
    const [faultTarget, setFaultTarget] = useState('Z1-R1');
    const [faultAt, setFaultAt] = useState(20);
    const [faultDur, setFaultDur] = useState(20);
    const [burstCount, setBurstCount] = useState(3);
    const [burstZones, setBurstZones] = useState<string[]>(['Z1', 'Z2', 'Z3']);

    const arrivalRatePerMin = arrivalInterval > 0 ? 60 / arrivalInterval : 0;

    async function launchStressSession() {
        const stress_config: StressConfig = {
            order_count: orderCount,
            arrival_interval_s: arrivalInterval,
            multi_zone_ratio: multiZoneRatio,
            zone_weights: [z1w, z2w, z3w, z4w],
            robots_per_zone: robotsPerZone,
            buffer_slots_per_zone: bufferPerZone,
            consolidation_slots: consolidationSlots,
            packing_stations: packingStations,
            packing_s: packingS,
            belt_speed_mps: beltSpeed,
            safe_gap_m: safeGap,
            preparation_cv: prepCv,
            scheduled_faults: scheduledFaults.length ? scheduledFaults : undefined,
        };
        const isLargeV1 = state.topology?.profile_id === 'large_warehouse_v1' || state.config.warehouse_profile === 'large_warehouse_v1';
        const ok = await session.create({
            scenario: state.scenario,
            warehouse_profile: isLargeV1 ? 'large_warehouse_v1' : 'benchmark_4zone',
            scenario_seed: state.scenario_seed,
            algorithm_seed: state.algorithm_seed,
            policy: state.policy,
            interruption_mode: state.interruption_mode ?? 'replanning',
            predictor: state.predictor ?? 'historical',
            search_budget: state.search_budget ?? 12,
            population_size: state.population_size ?? 4,
            stress_config: {
                ...stress_config,
                consolidation_slots: isLargeV1 ? Math.min(120, consolidationSlots) : Math.min(48, consolidationSlots),
                packing_stations: isLargeV1 ? Math.min(5, packingStations) : packingStations,
            },
        });
        if (ok) onStressApplied?.();
    }

    async function injectLiveOrderBurst() {
        if (!burstZones.length || session.busy || !session.connected || state.finished) return;
        for (let i = 0; i < burstCount; i++) {
            await session.send({
                action: 'ADD_ORDER',
                order_id: `STRESS-${Date.now().toString(36).slice(-4)}-${i + 1}`,
                zones: burstZones,
                due_after_s: 110,
            });
        }
        onStressApplied?.();
    }

    return (
        <div className="lab-stress-panel" data-testid="stress-control-panel">
            <div className="lab-panel-title">
                <div>
                    <span className="wt-eyebrow">İŞ YÜKÜ & STRES TESTİ KONTROL PANELİ</span>
                    <h2>Açık Kapasite, Doygunluk, Geri Basınç ve Kontrollü Enjeksiyon</h2>
                </div>
                <span className="wt-muted">Yapay birleşik “stres %” üretilmez — her kaynak kendi fiziksel birimiyle ölçülür.</span>
            </div>

            {/* Explicit Workload & Bottleneck Telemetry */}
            {workload && (
                <>
                    <div className="lab-facts">
                        <span>Senaryo Geliş Hızı <b>{fmt(workload.scenario_arrival_rate_per_min, 1)} sip/dk</b></span>
                        <span>Çok Bölgeli Oran <b>{fmt(workload.multi_zone_order_ratio * 100, 1)}%</b></span>
                        <span>Robot Kullanımı <b>{workload.robot_utilization.active}/{workload.robot_utilization.total} ({fmt(workload.robot_utilization.active_ratio * 100, 0)}%)</b></span>
                        <span>Bant Doluluğu <b>{workload.conveyor_occupancy.on_belt_carriers}/{workload.conveyor_occupancy.max_headway_slots} yuva</b></span>
                        <span>Birleştirme Doygunluğu <b>{workload.consolidation_saturation.reserved_slots}/{workload.consolidation_saturation.capacity_slots} ({fmt(workload.consolidation_saturation.utilization_ratio * 100, 0)}%)</b></span>
                        <span>Paketleme & Kuyruk <b>{workload.packing_saturation.busy_stations}/{workload.packing_saturation.total_stations} · {workload.queue_depths.waiting_packing} bekliyor</b></span>
                    </div>

                    {workload.bottlenecks.length > 0 && (
                        <div className="lab-bottlenecks" role="status">
                            {workload.bottlenecks.map((b, idx) => (
                                <div key={idx} className={`lab-bn-chip ${b.severity}`}>
                                    <b>{b.resource}</b> · {b.detail}
                                </div>
                            ))}
                        </div>
                    )}
                </>
            )}

            <div className="lab-stress-grid">
                {/* Left: Physical & Demand Config (Requires New Session) */}
                <div className="lab-stress-card">
                    <h3>A. Fiziksel & Talep Yapılandırması <small>Güvenli fiziksel değişim için yeni oturum başlatır</small></h3>
                    <div className="lab-stress-form">
                        <label>Sipariş Hacmi ({orderCount})
                            <input type="number" min={1} max={300} value={orderCount} onChange={e => setOrderCount(Math.max(1, Math.min(300, Number(e.target.value) || 12)))}/>
                        </label>
                        <label>Geliş Aralığı (s) · {fmt(arrivalRatePerMin, 1)} sip/dk
                            <input type="number" min={0.5} max={120} step={0.5} value={arrivalInterval} onChange={e => setArrivalInterval(Math.max(0.5, Number(e.target.value) || 3))}/>
                        </label>
                        <label>Çok Bölgeli Oran ({fmt(multiZoneRatio * 100, 0)}%)
                            <input type="range" min={0} max={1} step={0.05} value={multiZoneRatio} onChange={e => setMultiZoneRatio(Number(e.target.value))}/>
                        </label>
                        <label>Hazırlama Belirsizliği CV ({prepCv.toFixed(2)})
                            <input type="range" min={0} max={0.8} step={0.05} value={prepCv} onChange={e => setPrepCv(Number(e.target.value))}/>
                        </label>
                        <label>Bölge Başına Robot ({robotsPerZone * state.config.zones.length} toplam)
                            <input type="number" min={1} max={16} value={robotsPerZone} onChange={e => setRobotsPerZone(Math.max(1, Math.min(16, Number(e.target.value) || 4)))}/>
                        </label>
                        <label>Yerel Tampon Yuvası / Bölge
                            <input type="number" min={1} max={16} value={bufferPerZone} onChange={e => setBufferPerZone(Math.max(1, Math.min(16, Number(e.target.value) || 4)))}/>
                        </label>
                        <label>Birleştirme Kapasitesi
                            <input type="number" min={4} max={120} value={consolidationSlots} onChange={e => setConsolidationSlots(Math.max(4, Math.min(120, Number(e.target.value) || 20)))}/>
                        </label>
                        <label>Paketleme İstasyonu
                            <input type="number" min={1} max={8} value={packingStations} onChange={e => setPackingStations(Math.max(1, Math.min(8, Number(e.target.value) || 2)))}/>
                        </label>
                        <label>Paketleme Süresi (s)
                            <input type="number" min={1} max={60} step={0.5} value={packingS} onChange={e => setPackingS(Math.max(1, Number(e.target.value) || 6))}/>
                        </label>
                        <label>Konveyör Hızı (m/s)
                            <input type="number" min={0.5} max={2.4} step={0.1} value={beltSpeed} onChange={e => setBeltSpeed(Math.max(0.5, Math.min(2.4, Number(e.target.value) || 2.0)))}/>
                        </label>
                        <label>Güvenli Takip Boşluğu (m)
                            <input type="number" min={0.2} max={3.0} step={0.1} value={safeGap} onChange={e => setSafeGap(Math.max(0.2, Math.min(3.0, Number(e.target.value) || 0.8)))}/>
                        </label>
                    </div>

                    <div className="lab-zone-weights">
                        <span>Bölge Talep Yoğunluğu (Z1–Z4):</span>
                        {([['Z1', z1w, setZ1w], ['Z2', z2w, setZ2w], ['Z3', z3w, setZ3w], ['Z4', z4w, setZ4w]] as const).map(([lbl, val, setter]) => (
                            <label key={lbl}>{lbl}
                                <input type="number" min={0.1} max={10} step={0.2} value={val} onChange={e => setter(Math.max(0.1, Number(e.target.value) || 1))}/>
                            </label>
                        ))}
                    </div>

                    {/* Scheduled Fault Scenario Builder */}
                    <div className="lab-sched-faults">
                        <span>Zamanlanmış Arıza Senaryosu:</span>
                        <div className="wt-tool-row">
                            <select value={faultKind} onChange={e => setFaultKind(e.target.value as ScheduledFault['kind'])}>
                                <option value="ROBOT_FAILURE">Robot Arızası</option>
                                <option value="BELT_STOP">Konveyör Duruşu</option>
                                <option value="PACKING_FAILURE">Paketleme Kesintisi</option>
                            </select>
                            {faultKind !== 'BELT_STOP' && (
                                <input style={{ width: 80 }} value={faultTarget} onChange={e => setFaultTarget(e.target.value)} placeholder="Z1-R1 / P1"/>
                            )}
                            <input type="number" style={{ width: 64 }} min={0} max={600} value={faultAt} onChange={e => setFaultAt(Number(e.target.value) || 0)} title="Başlangıç (s)"/>
                            <input type="number" style={{ width: 64 }} min={1} max={300} value={faultDur} onChange={e => setFaultDur(Number(e.target.value) || 15)} title="Süre (s)"/>
                            <button type="button" onClick={() => setScheduledFaults(prev => [...prev, { kind: faultKind, target: faultKind === 'BELT_STOP' ? undefined : faultTarget, at_s: faultAt, duration_s: faultDur }])}>
                                + Arıza Ekle
                            </button>
                        </div>
                        {scheduledFaults.length > 0 && (
                            <div className="lab-constraint-chips" style={{ marginTop: 6 }}>
                                {scheduledFaults.map((f, idx) => (
                                    <span key={idx} className="chip-warn">
                                        {f.kind} {f.target ?? ''} @ {f.at_s}s ({f.duration_s}s)
                                        <button type="button" style={{ marginLeft: 5, minHeight: 16, padding: '0 4px' }} onClick={() => setScheduledFaults(prev => prev.filter((_, i) => i !== idx))}>×</button>
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>

                    <button
                        type="button"
                        className="wt-primary wt-wide"
                        data-testid="launch-stress-session-btn"
                        disabled={session.busy}
                        onClick={launchStressSession}
                    >
                        {session.busy ? 'Yeni oturum oluşturuluyor…' : 'Yeni Stres Oturumu Başlat (Fiziksel Değişim)'}
                    </button>
                </div>

                {/* Right: Safe Live Injection on Active Session */}
                <div className="lab-stress-card">
                    <h3>B. Aktif Oturumda Canlı Enjeksiyon <small>Fiziksel geometriyi değiştirmeden anlık yük & arıza uygular</small></h3>
                    <div className="wt-tool-row" style={{ marginBottom: 10 }}>
                        <label>Sipariş Adedi
                            <input type="number" min={1} max={30} style={{ width: 64 }} value={burstCount} onChange={e => setBurstCount(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}/>
                        </label>
                        {state.config.zones.map(z => (
                            <label key={z.id}>
                                <input
                                    type="checkbox"
                                    checked={burstZones.includes(z.id)}
                                    onChange={e => setBurstZones(prev => e.target.checked ? [...prev, z.id] : prev.filter(x => x !== z.id))}
                                />
                                {z.id}
                            </label>
                        ))}
                    </div>
                    <button
                        type="button"
                        data-testid="inject-order-burst-btn"
                        disabled={session.busy || !session.connected || state.finished || !burstZones.length}
                        onClick={injectLiveOrderBurst}
                    >
                        +{burstCount} Çok Bölgeli Sipariş Enjekte Et
                    </button>

                    <h3 style={{ marginTop: 18 }}>Anlık Kaynak Kesintisi</h3>
                    <div className="wt-tool-row">
                        <button
                            type="button"
                            data-testid="quick-robot-fault-btn"
                            disabled={session.busy || !session.connected || state.finished || !state.robots.length}
                            onClick={() => session.send({ action: 'INJECT', kind: 'ROBOT_FAILURE', target: state.robots[0]?.id, duration_s: 20 })}
                        >
                            Robot Arızası ({state.robots[0]?.id ?? 'Z1-R1'} · 20 s)
                        </button>
                        <button
                            type="button"
                            data-testid="quick-belt-stop-btn"
                            disabled={session.busy || !session.connected || state.finished}
                            onClick={() => session.send({ action: 'INJECT', kind: 'BELT_STOP', duration_s: 20 })}
                        >
                            Konveyör Duruşu (20 s)
                        </button>
                        <button
                            type="button"
                            disabled={session.busy || !session.connected || state.finished || !state.packing.length}
                            onClick={() => session.send({ action: 'INJECT', kind: 'PACKING_FAILURE', target: state.packing[0]?.id, duration_s: 20 })}
                        >
                            Paketleme Kesintisi ({state.packing[0]?.id ?? 'P1'} · 20 s)
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
});
