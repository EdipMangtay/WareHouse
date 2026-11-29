import { memo, useEffect, useState } from 'react';
import type { ResearchSession } from './useResearchSession';
import { useResearch } from '../../state/research';
import { fmt, interruptionModeLabel, policyDescription, policyLabel, SCENARIO_NAMES } from './presentation';
import { Icon } from './Icon';

export const ResearchToolbar = memo(function ResearchToolbar({
    session,
    setup,
    openComparison,
    toggleGuide,
    guideOpen = false,
}: {
    session: ResearchSession;
    setup: () => void;
    openComparison: () => void;
    toggleGuide?: () => void;
    guideOpen?: boolean;
}) {
    const { frame, busy, connected, send, policyDetails, interruptionModes } = session;
    const [speed, setSpeed] = useState(frame?.speed ?? 1);
    useEffect(() => { if (frame) setSpeed(frame.speed); }, [frame?.speed, frame?.session_id, frame?.generation]);
    const state = frame?.state;
    const disabled = busy || !connected || !frame;

    return <header className="wt-toolbar">
        <a
            className="wt-brand"
            href="#research"
            aria-label="WareTwin Araştırma Laboratuvarı"
            onClick={() => useResearch.getState().focus(null, 'overview')}
        >
            <span className="wt-brand-mark"><Icon name="cube" size={22}/></span>
            <b>ware<span>twin</span><small>ARAŞTIRMA LABORATUVARI</small></b>
        </a>
        <div className="wt-scenario">
            <strong>{state ? SCENARIO_NAMES[state.scenario] ?? state.scenario : 'Çok bölgeli optimizasyon'}</strong>
            <span title={state ? policyDescription(state.policy, policyDetails) : undefined}>
                {state
                    ? `${policyLabel(state.policy, policyDetails)} · ${interruptionModeLabel(state.interruption_mode, interruptionModes)} · s${state.scenario_seed}/a${state.algorithm_seed}`
                    : 'Hazırlama · konveyör · birleştirme · paketleme'}
            </span>
        </div>
        <div className="wt-playback" aria-label="Simülasyon kontrolleri">
            <div className="wt-time">
                <b>{fmt(state?.time_s ?? 0)}<small> s</small></b>
                <span>
                    <i className={frame && !frame.paused && !state?.finished ? 'running' : ''}/>
                    {!frame ? 'Oturum yok' : state?.finished ? 'Tamamlandı' : frame.paused ? 'Duraklatıldı' : 'Çalışıyor'}
                </span>
            </div>
            <button className="wt-primary" disabled={disabled || state?.finished} onClick={() => send(frame?.paused ? { action: 'PLAY', speed } : { action: 'PAUSE' })}>
                <Icon name={frame?.paused !== false ? 'play' : 'pause'} size={15}/>
                {frame?.paused !== false ? state?.tick ? 'Devam et' : 'Başlat' : 'Duraklat'}
            </button>
            <button className="wt-icon-button" title={`Bir adım · ${state?.tick_s ?? '—'} s`} aria-label="Bir adım" disabled={disabled || !frame?.paused || state?.finished} onClick={() => send({ action: 'STEP', ticks: 1 })}>
                <Icon name="step"/>
            </button>
            <button className="wt-skip" disabled={disabled || !frame?.paused || state?.finished} onClick={() => send({ action: 'STEP', ticks: 20 })}>
                +{fmt((state?.tick_s ?? 0.5) * 20)} s
            </button>
            <select
                aria-label="Simülasyon hızı"
                title="Yalnızca oynatma hızını değiştirir"
                value={speed}
                disabled={disabled || state?.finished}
                onChange={async e => {
                    const next = Number(e.target.value);
                    if (frame?.paused) setSpeed(next);
                    else if (await send({ action: 'PLAY', speed: next })) setSpeed(next);
                }}
            >
                {[0.5, 1, 2, 5, 10, 20].map(n => <option key={n} value={n}>{n}×</option>)}
            </select>
            <button className="wt-icon-button" title="Oturumu sıfırla" aria-label="Sıfırla" disabled={disabled} onClick={() => send({ action: 'RESET' })}>
                <Icon name="reset"/>
            </button>
        </div>
        <div className="wt-toolbar-end">
            <button className="wt-icon-button" title="Genel depo görünümü" aria-label="Genel depo görünümü" onClick={() => useResearch.getState().focus(null, 'overview')}>
                <Icon name="home"/>
            </button>
            {toggleGuide && (
                <button
                    onClick={toggleGuide}
                    data-testid="toolbar-guide-btn"
                    className={`wt-config-button ${guideOpen ? 'active' : ''}`}
                    title="12 adımlı rehberli araştırma akışı"
                >
                    <Icon name="check"/><span>Rehber (12)</span>
                </button>
            )}
            <a href="#arena" className="wt-toolbar-link wt-config-button" data-testid="toolbar-arena-link" title="5 modeli aynı tohumda senkronize kıyasla">
                <Icon name="play"/><span>Arena</span>
            </a>
            <a href="#models" className="wt-toolbar-link wt-config-button" title="Modelleri ve depoyu nasıl yönettiklerini incele">
                <Icon name="layers"/><span>Modeller</span>
            </a>
            <button onClick={openComparison} className="wt-config-button" title="Doğrulanmış 30-tohum deney karşılaştırma panosu">
                <Icon name="list"/><span>Deney Sonuçları</span>
            </button>
            <button onClick={setup} className="wt-config-button" data-testid="toolbar-setup-btn">
                <Icon name="settings"/><span>Yapılandır</span>
            </button>
        </div>
    </header>;
});
