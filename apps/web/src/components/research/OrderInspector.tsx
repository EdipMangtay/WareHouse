import { memo, useMemo } from 'react';
import type { Carrier, Order, ResearchSnapshot, Robot, Task } from '../../../../../packages/contracts/research';
import { useResearch } from '../../state/research';
import { fmt, itemLocation, orderStage, seconds, WAIT_NAMES } from './presentation';
import { Icon } from './Icon';

export const ReservationList = memo(function ReservationList({ state, taskIds }: { state: ResearchSnapshot; taskIds: string[] }) {
    const reservations = useMemo(() => {
        const ids = new Set(taskIds);
        return state.reservations.filter(r => ids.has(r.task_id));
    }, [state.reservations, taskIds]);

    return <div className="wt-reservations">
        <h3>Rezerve konveyör aralıkları</h3>
        {reservations.length ? reservations.map(r => (
            <details key={r.task_id}>
                <summary>
                    <span>{r.zone_id} → ortak bant</span>
                    <b>{fmt(r.entry_s)} – {fmt(r.exit_s)} s</b>
                </summary>
                <p>
                    {r.task_id} · {r.committed ? 'Bağlı taahhüt' : 'Esnek plan'}
                    {r.status ? ` · ${r.status}` : ''}
                    {r.reason ? ` (${r.reason})` : ''}
                </p>
                <dl className="wt-data">
                    <div><dt>Giriş / çıkış</dt><dd>{fmt(r.entry_s)} s / {fmt(r.exit_s)} s</dd></div>
                    {Object.entries(r.crossings).map(([id, time]) => (
                        <div key={id}><dt>Birleşme noktası {id}</dt><dd>{fmt(time)} s</dd></div>
                    ))}
                </dl>
            </details>
        )) : <p className="wt-muted">Etkin konveyör rezervasyonu yok.</p>}
    </div>;
});

export const OrderInspector = memo(function OrderInspector({ state, order }: { state: ResearchSnapshot; order: Order }) {
    const details = useMemo(() => {
        const tasks = state.tasks.filter(t => t.order_id === order.id);
        const carriers = state.carriers.filter(c => c.order_id === order.id);
        const items = state.items.filter(i => i.order_id === order.id);
        const taskByItemId = new Map<string, Task>();
        for (const t of tasks) taskByItemId.set(t.item_id, t);
        const carrierByItemId = new Map<string, Carrier>();
        for (const c of carriers) carrierByItemId.set(c.item_id, c);
        const robotById = new Map<string, Robot>();
        for (const r of state.robots) robotById.set(r.id, r);
        const missingSet = new Set(order.missing_item_ids);
        return { tasks, carriers, items, taskByItemId, carrierByItemId, robotById, missingSet, taskIds: tasks.map(t => t.id) };
    }, [state.tasks, state.carriers, state.items, state.robots, order.id, order.missing_item_ids]);

    const { tasks, carriers, items, taskByItemId, carrierByItemId, robotById, missingSet, taskIds } = details;
    const ready = order.item_ids.length - order.missing_item_ids.length;
    const first = (values: (number | null)[]) => {
        const actual = values.filter((v): v is number => v != null);
        return actual.length ? Math.min(...actual) : null;
    };
    const allArrived = carriers.length === order.item_ids.length && carriers.every(c => c.arrived_s != null)
        ? Math.max(...carriers.map(c => c.arrived_s!))
        : null;
    const stages: [string, number | null][] = [
        ['Sipariş geldi', order.arrival_s],
        ['Birleştirme alanı ayrıldı', order.admitted_s],
        ['Hazırlama başladı', first(tasks.map(t => t.started_s))],
        ['İlk konveyör girişi', first(carriers.map(c => c.entered_s))],
        ['Tüm bileşenler ulaştı', allArrived],
        ['Paketleme başladı', order.packing_started_s],
        ['Sevkiyata hazır', order.completed_s],
    ];
    const assignedRobots = order.assigned_robot_ids?.length
        ? order.assigned_robot_ids
        : [...new Set(tasks.map(t => t.robot_id).filter((id): id is string => !!id))];
    const waits = order.waiting_durations_s;
    const overdue = order.completed_s != null ? order.completed_s > order.due_s : state.time_s > order.due_s;
    const estDone = order.estimated_completion_s;

    return <>
        <div className="wt-status-row">
            <span className={`wt-status-pill ${order.status === 'COMPLETED' ? 'done' : overdue ? 'error' : ''}`}>{orderStage(order, state)}</span>
            {overdue && <span className="wt-status-pill error">Hedef aşıldı</span>}
            {order.deferral_count ? <span className="wt-status-pill">{order.deferral_count} erteleme</span> : null}
        </div>
        <p className="wt-reason">{order.wait_reason ? WAIT_NAMES[order.wait_reason] ?? order.wait_reason : 'Müşteri paketi tamamlandı.'}</p>

        <div className="wt-detail-stats">
            <div><b>{ready}<small> / {order.item_ids.length}</small></b><span>Ulaşan bileşen</span></div>
            <div><b>{order.missing_item_ids.length}</b><span>Eksik bileşen</span></div>
        </div>

        <dl className="wt-data">
            <div><dt>Ayrılan birleştirme yuvası</dt><dd>{state.consolidation.orders[order.id] ?? 0} yuva</dd></div>
            <div><dt>Hedef tamamlanma (due_s)</dt><dd>{fmt(order.due_s)} s</dd></div>
            <div><dt>Tahmini tamamlanma</dt><dd>{estDone != null ? `${fmt(estDone)} s` : 'Plan bekleniyor'}</dd></div>
            <div><dt>Gerçek tamamlanma</dt><dd>{order.completed_s != null ? `${fmt(order.completed_s)} s (${fmt(order.completed_s - order.arrival_s)} s süre)` : 'Henüz tamamlanmadı'}</dd></div>
            <div>
                <dt>Atanan robotlar</dt>
                <dd>
                    {assignedRobots.length ? assignedRobots.map(rid => (
                        <button key={rid} className="wt-chip-button" onClick={() => {
                            const target = { kind: 'robot' as const, id: rid };
                            useResearch.getState().select(target);
                            useResearch.getState().focus(target);
                        }}>{rid}</button>
                    )) : 'Henüz atanmadı'}
                </dd>
            </div>
            {order.packing_station_id && <div><dt>Paketleme istasyonu</dt><dd>{order.packing_station_id}</dd></div>}
        </dl>

        {order.missing_item_ids.length > 0 && (
            <div className="wt-warning-box">
                <strong>Eksik bileşenler ({order.missing_item_ids.length}):</strong> {order.missing_item_ids.join(', ')}
            </div>
        )}

        {waits && <>
            <h3>Bekleme süreleri <small>çekirdek ölçümü (sim. s)</small></h3>
            <dl className="wt-data">
                <div><dt>Kabul bekleme</dt><dd>{fmt(waits.admission_s)} s</dd></div>
                <div><dt>Yerel tampon (en uzun)</dt><dd>{fmt(waits.local_buffer_max_s)} s</dd></div>
                <div><dt>Birleştirme bekleme</dt><dd>{fmt(waits.consolidation_s)} s</dd></div>
                <div><dt>Paketleme kuyruğu</dt><dd>{fmt(waits.packing_queue_s)} s</dd></div>
                <div><dt>Toplam sistem süresi</dt><dd>{fmt(waits.total_s)} s</dd></div>
            </dl>
        </>}

        <h3>Bileşenler ve gerçek konumları ({items.length})</h3>
        <div className="wt-items">
            {items.map(i => {
                const task = taskByItemId.get(i.id);
                const carrier = carrierByItemId.get(i.id);
                const robot = robotById.get(i.location);
                const target = robot
                    ? { kind: 'robot' as const, id: robot.id }
                    : i.location.startsWith('PACKING:')
                        ? { kind: 'packing' as const, id: i.location.slice(8) }
                        : carrier && carrier.state !== 'CONSUMED'
                            ? { kind: 'carrier' as const, id: carrier.id }
                            : { kind: 'zone' as const, id: i.zone_id };
                const missing = missingSet.has(i.id);
                return (
                    <button key={i.id} className="wt-item" onClick={() => { useResearch.getState().select(target); useResearch.getState().focus(target); }}>
                        <span className={`wt-item-icon ${missing ? '' : 'ready'}`}>
                            <Icon name={missing ? 'cube' : 'check'} size={16}/>
                        </span>
                        <span>
                            <b>{i.id} <small style={{ display: 'inline' }}>({i.sku})</small></b>
                            <small>{i.zone_id} · {itemLocation(i.location, state)}{task?.robot_id ? ` · Robot ${task.robot_id}` : ''}</small>
                        </span>
                        <Icon name="focus" size={14}/>
                    </button>
                );
            })}
        </div>

        <h3>Gerçekleşen aşamalar <small>simülasyon zamanı</small></h3>
        <ol className="wt-timeline">
            {stages.map(([label, time]) => (
                <li key={label} className={time != null ? 'done' : ''}>
                    <i/><span>{label}</span><time>{time == null ? '—' : seconds(time)}</time>
                </li>
            ))}
        </ol>

        <ReservationList state={state} taskIds={taskIds}/>
    </>;
});
