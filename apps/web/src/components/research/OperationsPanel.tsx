import { memo, useMemo, useState } from 'react';
import type { ResearchSnapshot } from '../../../../../packages/contracts/research';
import { useResearch } from '../../state/research';
import { Icon } from './Icon';
import { orderStage, ROBOT_NAMES, type Selection } from './presentation';
import { zoneColor } from './scene/theme';

export const OperationsPanel = memo(function OperationsPanel({
    state,
    close,
}: {
    state: ResearchSnapshot;
    close: () => void;
}) {
    const [tab, setTab] = useState('zones');
    const [query, setQuery] = useState('');
    const [status, setStatus] = useState('active');
    const selection = useResearch(s => s.selection);
    const select = (s: Selection) => useResearch.getState().select(s);
    const selected = (kind: Selection['kind'], id: string) => selection?.kind === kind && selection.id === id;

    const activeRobotsByZone = useMemo(() => {
        const counts = new Map<string, number>();
        for (const r of state.robots) {
            if (r.state !== 'IDLE' && r.state !== 'FAILED' && r.state !== 'CHARGING') {
                counts.set(r.zone_id, (counts.get(r.zone_id) ?? 0) + 1);
            }
        }
        return counts;
    }, [state.robots]);

    const onBeltCount = useMemo(() => {
        if (tab !== 'resources') return 0;
        let n = 0;
        for (const c of state.carriers) if (c.state === 'ON_BELT') n++;
        return n;
    }, [tab, state.carriers]);

    const orders = useMemo(() => {
        if (tab !== 'orders') return [];
        const q = query.trim().toLowerCase();
        return state.orders.filter(
            o => (!q || o.id.toLowerCase().includes(q)) && (status === 'all' || (status === 'active' ? o.status !== 'COMPLETED' : status === orderStage(o, state))),
        );
    }, [tab, state, query, status]);

    return <aside className="wt-operations wt-surface" aria-label="Operasyon paneli">
        <div className="wt-panel-heading"><div><span className="wt-eyebrow">DEPO OPERASYONLARI</span><h2>Akışa genel bakış</h2></div><button aria-label="Operasyon panelini daralt" className="wt-icon-button" onClick={close}><Icon name="close" size={15}/></button></div>
        <div className="wt-tabs" role="tablist" aria-label="Operasyon listeleri">{[['zones', 'Bölgeler'], ['robots', 'Robotlar'], ['orders', 'Siparişler'], ['resources', 'Kaynaklar']].map(([id, label]) => <button id={`tab-${id}`} role="tab" key={id} aria-selected={tab === id} aria-controls="operations-list" onClick={() => setTab(id)}>{label}</button>)}</div>
        <div className="wt-operations-content" id="operations-list" role="tabpanel" aria-labelledby={`tab-${tab}`}>
            {tab === 'zones' && <><p className="wt-muted">Görev yükü ve ayrılmış tampon yuvaları</p>{state.zones.map((z, i) => <button className={`wt-zone-card ${selected('zone', z.id) ? 'selected' : ''}`} aria-pressed={selected('zone', z.id)} key={z.id} onClick={() => select({ kind: 'zone', id: z.id })} style={{ '--zone-color': zoneColor(i) } as React.CSSProperties}><div><span className="wt-zone-symbol">{z.id}</span><strong>Bölge {z.id.replace(/^Z/, '')}<small>{z.queued} görev bekliyor</small></strong><Icon name="chevron" size={14}/></div><div className="wt-zone-numbers"><span>{activeRobotsByZone.get(z.id) ?? 0}/{z.robot_ids.length} robot aktif</span><b>{z.local_claims}/{z.buffer_slots} yuva</b></div><progress aria-label={`${z.id} ayrılmış tampon yuvaları`} value={z.local_claims} max={z.buffer_slots}/>{z.local_claims >= z.buffer_slots && <small className="wt-warning-text">Tamponun tüm yuvaları ayrılmış</small>}</button>)}<div className="wt-panel-note"><Icon name="arrow"/><span>Bölge seçerek görevleri ve konveyöre aktarımı inceleyin.</span></div></>}
            {tab === 'robots' && <><p className="wt-muted">{state.robots.length} robot · çekirdek durumları</p>{state.robots.slice(0, 100).map(r => <button className={`wt-list-row ${selected('robot', r.id) ? 'selected' : ''}`} aria-pressed={selected('robot', r.id)} key={r.id} onClick={() => select({ kind: 'robot', id: r.id })}><Icon name="robot"/><span><b>{r.id}</b><small>{r.task_id ?? 'Aktif görev yok'}</small></span><em className={r.state === 'FAILED' ? 'wt-error-text' : ''}>{ROBOT_NAMES[r.state] ?? r.state}</em></button>)}{state.robots.length > 100 && <p className="wt-muted">İlk 100 robot gösteriliyor.</p>}</>}
            {tab === 'orders' && <><label className="wt-search"><Icon name="search"/><input aria-label="Sipariş ara" placeholder="Sipariş kimliği ara…" value={query} onChange={e => setQuery(e.target.value)}/></label><select aria-label="Sipariş durum filtresi" value={status} onChange={e => setStatus(e.target.value)}>{['active', 'all', 'Alan bekliyor', 'Hazırlanıyor', 'Konveyör bekliyor', 'Taşınıyor', 'Birleştirme bekliyor', 'Paketleme sırası', 'Paketleniyor', 'Sevkiyata hazır'].map(s => <option key={s} value={s}>{s === 'active' ? 'Aktif siparişler' : s === 'all' ? 'Tüm siparişler' : s}</option>)}</select><p className="wt-list-count">{orders.length} sipariş</p>{orders.slice(0, 80).map(o => <button key={o.id} aria-pressed={selected('order', o.id)} className={`wt-order-row ${selected('order', o.id) ? 'selected' : ''}`} onClick={() => select({ kind: 'order', id: o.id })}><div><b>{o.id}</b><span>{o.item_ids.length - o.missing_item_ids.length}/{o.item_ids.length} bileşen</span></div><small>{orderStage(o, state)}</small><div className="wt-component-dots">{o.item_ids.map(id => <i key={id} className={!o.missing_item_ids.includes(id) ? 'ready' : ''}/>)}</div></button>)}{!orders.length && <p className="wt-empty-note">Bu filtreye uyan sipariş yok.</p>}{orders.length > 80 && <p className="wt-muted">İlk 80 sonuç. Aramayla listeyi daraltın.</p>}</>}
            {tab === 'resources' && <>{[{ kind: 'belt', id: 'BELT', title: 'Ortak konveyör', text: state.belt.stopped ? 'DURDU · girişler kapalı' : `${onBeltCount} taşıyıcı bantta` }, { kind: 'consolidation', id: 'CONSOLIDATION', title: 'Sipariş birleştirme', text: `${state.consolidation.reserved_slots}/${state.consolidation.capacity_slots} taşıyıcı yuvası ayrılmış` }, ...state.packing.map(p => ({ kind: 'packing', id: p.id, title: p.id, text: p.failed_until_s != null ? 'KESİNTİ' : p.order_id ? `${p.order_id} paketleniyor` : 'Boş · göreve hazır' })), { kind: 'dispatch', id: 'DISPATCH', title: 'Sevkiyata hazır', text: `${state.packages.length} tamamlanmış müşteri paketi` }].map(r => <button key={r.id} className={`wt-list-row ${selected(r.kind as Selection['kind'], r.id) ? 'selected' : ''}`} onClick={() => select({ kind: r.kind as Selection['kind'], id: r.id })}><Icon name={r.kind === 'belt' ? 'belt' : 'cube'}/><span><b>{r.title}</b><small>{r.text}</small></span><Icon name="chevron" size={14}/></button>)}</>}
        </div>
        <div className="wt-operation-footer"><span>{state.config.zones.length} bölge</span><span>{state.robots.length} robot</span><span>{state.packing.length} istasyon</span></div>
    </aside>;
});
