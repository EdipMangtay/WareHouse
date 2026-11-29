import type { Carrier, InterruptionMode, InterruptionModeDescriptor, Order, Policy, PolicyDescriptor, ResearchSnapshot, Robot } from '../../../../../packages/contracts/research';
export type Selection = { kind: 'zone' | 'robot' | 'carrier' | 'order' | 'packing' | 'belt' | 'consolidation' | 'dispatch'; id: string };
export type SceneLayers = { labels: boolean; racks: boolean; gaps: boolean; reservations: boolean };
export const POLICY_LIST: PolicyDescriptor[] = [
    {
        id: 'fifo',
        code: 'B1',
        name: 'B1 — FIFO',
        short_name: 'FIFO',
        description: 'Selects eligible preparation and conveyor tasks by order arrival time with stable ID tie-breaking via the shared ScheduleBuilder.',
        preparation_scope: 'fifo',
        conveyor_scope: 'fifo',
        uses_search: false,
        modifies_preparation: false,
        modifies_conveyor: false,
    },
    {
        id: 'order_aware',
        code: 'B2',
        name: 'B2 — Order-Oriented Heuristic',
        short_name: 'Order-Oriented',
        description: 'Prioritizes the last missing component of an order; resolves ties by target completion time (due_s), arrival order, then stable ID via the shared ScheduleBuilder.',
        preparation_scope: 'order_aware',
        conveyor_scope: 'order_aware',
        uses_search: false,
        modifies_preparation: false,
        modifies_conveyor: false,
    },
    {
        id: 'gwo_conveyor',
        code: 'B3',
        name: 'B3 — GWO with Fixed Preparation',
        short_name: 'GWO Conveyor-Only',
        description: 'Keeps FIFO preparation priorities fixed and optimizes only conveyor-entry priorities using Grey Wolf Optimizer over one continuous random-key sequence via the shared ScheduleBuilder.',
        preparation_scope: 'fifo_fixed',
        conveyor_scope: 'gwo_random_keys',
        uses_search: true,
        modifies_preparation: false,
        modifies_conveyor: true,
    },
    {
        id: 'local_search',
        code: 'B4',
        name: 'B4 — Integrated Local Search',
        short_name: 'Integrated Local Search',
        description: 'Jointly optimizes preparation and conveyor-entry priorities through relocation, insertion, and swap neighborhoods on the common Priorities representation via the shared ScheduleBuilder.',
        preparation_scope: 'local_search',
        conveyor_scope: 'local_search',
        uses_search: true,
        modifies_preparation: true,
        modifies_conveyor: true,
    },
    {
        id: 'gwo_integrated',
        code: 'P1',
        name: 'P1 — Integrated GWO',
        short_name: 'Integrated GWO',
        description: 'Jointly optimizes preparation and conveyor-entry priorities using Grey Wolf Optimizer over two continuous random-key sequences via the shared ScheduleBuilder.',
        preparation_scope: 'gwo_random_keys',
        conveyor_scope: 'gwo_random_keys',
        uses_search: true,
        modifies_preparation: true,
        modifies_conveyor: true,
    },
];
export const POLICY_SPECS: Record<Policy, PolicyDescriptor> = Object.fromEntries(
    POLICY_LIST.map(spec => [spec.id, spec])
) as Record<Policy, PolicyDescriptor>;
export const POLICY_NAMES: Record<Policy, string> = {
    fifo: 'B1 · FIFO',
    order_aware: 'B2 · Sipariş odaklı',
    gwo_conveyor: 'B3 · GWO (konveyör)',
    local_search: 'B4 · Yerel arama (bütünleşik)',
    gwo_integrated: 'P1 · GWO (bütünleşik)',
};
export function policySpec(policy: Policy, details?: PolicyDescriptor[]): PolicyDescriptor {
    return details?.find(d => d.id === policy) ?? POLICY_SPECS[policy];
}
export function policyLabel(policy: Policy, details?: PolicyDescriptor[]): string {
    const spec = policySpec(policy, details);
    return POLICY_NAMES[policy] ?? `${spec.code} · ${spec.short_name}`;
}
export function policyDescription(policy: Policy, details?: PolicyDescriptor[]): string {
    return policySpec(policy, details).description;
}
export const INTERRUPTION_MODE_LIST: InterruptionModeDescriptor[] = [
    {
        id: 'replanning',
        name: 'Full State-Preserving Replanning',
        short_name: 'Replanning',
        description: 'Preserves physical state and valid near-term commitments while rerunning rolling-horizon optimization and integrated scheduling upon interruptions and delays.',
    },
    {
        id: 'simple_repair',
        name: 'Simple Reservation-Shift Repair (H3 Baseline)',
        short_name: 'Simple Repair',
        description: 'Keeps ordinary planning identical outside interruptions, but responds to interruptions and delays by preserving valid decisions and shifting only invalid reservations to the earliest physically feasible opportunities without rerunning joint optimization.',
    },
];
export const INTERRUPTION_MODE_SPECS: Record<InterruptionMode, InterruptionModeDescriptor> = Object.fromEntries(
    INTERRUPTION_MODE_LIST.map(spec => [spec.id, spec])
) as Record<InterruptionMode, InterruptionModeDescriptor>;
export const INTERRUPTION_MODE_NAMES: Record<InterruptionMode, string> = {
    replanning: 'Tam yeniden planlama',
    simple_repair: 'Basit onarım (H3)',
};
export function interruptionModeLabel(mode: InterruptionMode | undefined, details?: InterruptionModeDescriptor[]): string {
    const key: InterruptionMode = mode ?? 'replanning';
    return INTERRUPTION_MODE_NAMES[key] ?? details?.find(d => d.id === key)?.short_name ?? key;
}
export function interruptionModeDescription(mode: InterruptionMode | undefined, details?: InterruptionModeDescriptor[]): string {
    const key: InterruptionMode = mode ?? 'replanning';
    return details?.find(d => d.id === key)?.description ?? INTERRUPTION_MODE_SPECS[key].description;
}
export const PREDICTOR_NAMES: Record<string, string> = {
    historical: 'Gözlenen geçmiş ortalama (historical)',
    physical: 'Fiziksel geometri modeli (physical)',
};
export const TRIGGER_NAMES: Record<string, string> = {
    initial_plan: 'Başlangıç planı',
    new_order: 'Yeni sipariş gelişi',
    periodic: 'Periyodik planlama',
    preparation_delay: 'Hazırlama gecikmesi',
    robot_failure: 'Robot arızası',
    robot_restored: 'Robot kurtarıldı',
    belt_stop: 'Konveyör duruşu',
    belt_restored: 'Konveyör yeniden başladı',
    packing_failure: 'Paketleme arızası',
    packing_restored: 'Paketleme kurtarıldı',
    resource_availability_change: 'Kaynak uygunluk değişimi',
    policy_changed: 'Politika değişimi',
};
export const SCENARIO_NAMES: Record<string, string> = {
    low_load: 'Düşük iş yükü',
    medium_load: 'Orta iş yükü',
    near_capacity: 'Kapasiteye yakın yük',
    balanced: 'Dengeli bölge talebi',
    hot_zone: 'Tek bölgede yoğun talep',
    single_zone_orders: 'Tek bölgeli siparişler',
    multi_zone: 'Çok bölgeli siparişler',
    limited_buffer: 'Sınırlı yerel tampon',
    slow_packing: 'Yavaş paketleme',
    preparation_uncertainty: 'Hazırlama belirsizliği',
    robot_failure: 'Robot arızası',
    belt_stop: 'Konveyör kesintisi',
    packing_outage: 'Paketleme kesintisi',
    large_high_density: 'Büyük Depo v1 · Yüksek Yoğunluk Tam Filo (48 robot · 120 sipariş)',
    large_balanced: 'Büyük Depo v1 · Dengeli 4-Bölge (247 raf)',
    large_multi_zone: 'Büyük Depo v1 · Çok Bölgeli Senkronizasyon (523.7 m bant)',
    large_hot_zone: 'Büyük Depo v1 · Yoğun Z4/Z2 Sıcak Bölge',
    large_near_capacity: 'Büyük Depo v1 · Kapasiteye Yakın Stres + Şarj',
    large_disruptions: 'Büyük Depo v1 · Bileşik Kaynak Kesintileri (H3)',
};
export const ROBOT_NAMES: Record<string, string> = { IDLE: 'Hazır', ASSIGNED: 'Görev atandı', MOVING_TO_PICK: 'Rafa gidiyor', PICKING: 'Ürünü alıyor', CARRYING: 'Tampona taşıyor', DROPPING: 'Bırakıyor', WAITING: 'Bekliyor', CHARGING: 'Şarj oluyor', FAILED: 'Arızalı' };
export const ORDER_NAMES: Record<string, string> = { WAITING_ADMISSION: 'Alan bekliyor', PREPARING: 'Hazırlanıyor', WAITING_PACKING: 'Paketleme sırası', PACKING: 'Paketleniyor', COMPLETED: 'Sevkiyata hazır' };
export const WAIT_NAMES: Record<string, string> = { consolidation_capacity: 'Tüm bileşenler için birleştirme alanı bekleniyor.', packing_capacity_or_outage: 'Paketleme istasyonunun uygun olması bekleniyor.', packing_in_progress: 'Paketleme işlemi devam ediyor.', awaiting_components: 'Siparişin eksik bileşenlerinin ulaşması bekleniyor.' };
export const EVENT_NAMES: Record<string, string> = { ORDER_ARRIVED: 'Sipariş geldi', ORDER_ADMITTED: 'Birleştirme alanı ayrıldı', ORDER_READY_FOR_PACKING: 'Sipariş paketlemeye hazır', PLAN_SELECTED: 'Plan seçildi', TASK_ASSIGNED: 'Görev atandı', ROBOT_PHASE: 'Robot durumu değişti', ITEM_PICKED: 'Ürün alındı', ITEM_READY: 'Ürün tamponda hazır', BELT_ENTERED: 'Konveyöre giriş', COMPONENT_ARRIVED: 'Bileşen birleştirmeye ulaştı', PACKING_STARTED: 'Paketleme başladı', PACKING_COMPLETED: 'Paketleme tamamlandı', TRANSFER_RESERVED: 'Geçiş rezerve edildi', RESERVATION_REVISED: 'Rezervasyon güncellendi', RESERVATION_CANCELLED: 'Rezervasyon iptal edildi', RESERVATION_INVALID: 'Geçiş engellendi', RESOURCE_INTERRUPTED: 'Kaynak kesintisi', RESOURCE_RESTORED: 'Kaynak yeniden kullanılabilir' };
export const fmt = (n: number | null | undefined, digits = 1) => n == null ? '—' : n.toLocaleString('tr-TR', { maximumFractionDigits: digits });
export const seconds = (n: number | null | undefined) => n == null ? 'Henüz gerçekleşmedi' : `${fmt(n)} s`;

/** Read-only presentation mappings; these never decide or mutate operations. */
export function orderStage(order: Order, state: ResearchSnapshot) {
    if (order.status !== 'PREPARING') return ORDER_NAMES[order.status] ?? order.status;
    const items = state.items.filter(i => i.order_id === order.id);
    if (items.some(i => i.location === 'CONSOLIDATION')) return 'Birleştirme bekliyor';
    if (state.carriers.some(c => c.order_id === order.id && c.state === 'ON_BELT')) return 'Taşınıyor';
    if (items.length && items.every(i => i.location.startsWith('BUFFER:'))) return 'Konveyör bekliyor';
    return 'Hazırlanıyor';
}
export function relatedOrder(selection: Selection | null, state: ResearchSnapshot): string | null {
    if (!selection) return null;
    if (selection.kind === 'order') return selection.id;
    if (selection.kind === 'carrier') return state.carriers.find(c => c.id === selection.id)?.order_id ?? null;
    if (selection.kind === 'packing') return state.packing.find(p => p.id === selection.id)?.order_id ?? null;
    if (selection.kind === 'robot') {
        const r = state.robots.find(r => r.id === selection.id);
        return state.tasks.find(t => t.id === r?.task_id)?.order_id ?? null;
    }
    return null;
}
export function itemLocation(location: string, state: ResearchSnapshot) {
    if (location === 'SHELF') return 'Rafta · hazırlama bekliyor';
    if (location === 'CONSOLIDATION') return 'Birleştirme alanında';
    if (location.startsWith('PACKING:')) return `${location.slice(8)} · paketleme istasyonunda`;
    if (location === 'PACKAGE') return 'Tamamlanmış pakette';
    if (location.startsWith('BUFFER:')) return `${location.slice(7)} · yerel tampon`;
    const c = state.carriers.find(c => c.id === location);
    if (c) return `Konveyör · ${fmt(c.position_m)} m`;
    const r = state.robots.find(r => r.id === location);
    return r ? `${r.id} üzerinde` : location;
}
export function carrierWait(carrier: Carrier, state: ResearchSnapshot) {
    if (carrier.state !== 'LOCAL_BUFFER') return null;
    if (state.belt.stopped) return 'Bant duruşu';
    const reservation = state.reservations.find(r => r.task_id === carrier.task_id);
    if (reservation && reservation.entry_s > state.time_s) return `Rezerve giriş zamanı: ${fmt(reservation.entry_s)} s`;
    const event = [...state.events].reverse().find(e => e.task_id === carrier.task_id && ['RESERVATION_INVALID', 'RESERVATION_CANCELLED', 'RESERVATION_REVISED'].includes(e.kind));
    if (event) return `${EVENT_NAMES[event.kind]}${event.reason ? ` · ${String(event.reason)}` : ''}`;
    return 'Ayrıntılı bekleme nedeni çekirdek tarafından sağlanmadı.';
}
export function robotTarget(robot: Robot) {
    if (['MOVING_TO_PICK', 'PICKING'].includes(robot.state)) return `${robot.zone_id} · toplama rafı`;
    if (['CARRYING', 'DROPPING'].includes(robot.state)) return `${robot.zone_id} · yerel tampon`;
    return robot.state === 'ASSIGNED' ? `${robot.zone_id} · toplama rafı` : 'Aktif hareket hedefi yok';
}
export type SimEvent = ResearchSnapshot['events'][number];
export function eventLinks(event: SimEvent, state: ResearchSnapshot) {
    const task = state.tasks.find(t => t.id === event.task_id);
    const item = state.items.find(i => i.id === event.item_id);
    const carrier = state.carriers.find(c => c.id === event.carrier_id);
    return { order: String(event.order_id ?? task?.order_id ?? item?.order_id ?? carrier?.order_id ?? ''), robot: String(event.robot_id ?? task?.robot_id ?? (state.robots.some(r => r.id === event.resource) ? event.resource : '') ?? '') };
}
export function eventSelection(event: SimEvent, state: ResearchSnapshot): Selection | null {
    const links = eventLinks(event, state);
    if (event.carrier_id) return { kind: 'carrier', id: String(event.carrier_id) };
    if (event.station_id || state.packing.some(p => p.id === event.resource)) return { kind: 'packing', id: String(event.station_id ?? event.resource) };
    if (links.robot) return { kind: 'robot', id: links.robot };
    if (links.order) return { kind: 'order', id: links.order };
    if (event.resource === 'BELT') return { kind: 'belt', id: 'BELT' };
    return null;
}
export function filterEvents(events: SimEvent[], state: ResearchSnapshot, filters: { order: string; robot: string; kind: string }) {
    return events.filter(e => { const links = eventLinks(e, state); return (!filters.order || links.order === filters.order) && (!filters.robot || links.robot === filters.robot) && (!filters.kind || e.kind === filters.kind); }).reverse();
}
