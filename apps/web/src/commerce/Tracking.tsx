import { PARCEL_STATUS } from '../schema/conveyor';
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { api, money, statuses, type Order } from './api';

const steps = ['received', 'picking', 'packing', 'loading', 'ready'];
const time = (value: string) =>
  new Date(value).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });

const JOURNEY_PREVIEW = [
  { num: '01', title: 'Sipariş Alındı', desc: 'Dijital ikiz kuyruğuna saniyeler içinde işlenir.' },
  { num: '02', title: 'Otonom Toplama', desc: 'Bölge robotları ilgili raf koridoruna yönlendirilir.' },
  { num: '03', title: 'Konveyör & Birleştirme', desc: 'Tüm bileşenler atomik olarak tek siparişte buluşur.' },
  { num: '04', title: 'Paketleme & Sevk', desc: 'İstasyonda paketlenip sevkiyata hazır işaretlenir.' },
];

export default function Tracking({ code }: { code: string }) {
  const [input, setInput] = useState(() => {
    try {
      return code || localStorage.getItem('waretwin.lastTracking') || '';
    } catch {
      return code;
    }
  });
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (code) setInput(code);
    setOrder(null);
    setError('');
    if (!code) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    setLoading(true);
    async function poll() {
      try {
        const next = await api<Order>(`/orders/${encodeURIComponent(code)}`, {
          signal: controller.signal,
        });
        if (stopped) return;
        setOrder(next);
        setError('');
        try {
          localStorage.setItem('waretwin.lastTracking', code);
        } catch {}
      } catch (e) {
        if (!stopped)
          setError(e instanceof Error ? e.message : 'Sipariş bilgisi alınamadı.');
      } finally {
        if (!stopped) {
          setLoading(false);
          timer = setTimeout(poll, 3000);
        }
      }
    }
    void poll();
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [code, retry]);

  return (
    <main className="tracking-page">
      <section className="tracking-hero">
        <div className="tracking-intro">
          <span className="tracking-kicker"><i />HER ADIMI GÖRÜNÜR · CANLI DEPO TELEMETRİSİ</span>
          <h1>Siparişinizin <em>yolculuğu.</em></h1>
          <p>Takip kodunuzla siparişinizin raf, robot, konveyör ve paketleme istasyonlarındaki ilerleyişini canlı izleyin.</p>
        </div>
        <form
          className="tracking-search"
          onSubmit={e => {
            e.preventDefault();
            const value = input.trim();
            if (value) {
              if (value === code) setRetry(x => x + 1);
              else window.location.hash = `track/${encodeURIComponent(value)}`;
            }
          }}
        >
          <label htmlFor="tracking-code">Sipariş takip kodu</label>
          <div>
            <input
              id="tracking-code"
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder="WT-…"
              required
              maxLength={100}
            />
            <button className="c-button c-dark" type="submit">
              Siparişi bul →
            </button>
          </div>
        </form>
      </section>

      {error && (
        <div className="c-error" role="alert">
          <strong>{order ? 'Canlı güncelleme kesildi' : 'Sipariş sorgulanamadı'}</strong>
          <p>{error}</p>
          {order && <p>Aşağıdaki bilgiler son başarılı güncellemeye aittir.</p>}
          <button className="c-button" onClick={() => setRetry(x => x + 1)}>
            Yeniden dene
          </button>
        </div>
      )}

      {loading && (
        <div className="catalog-loading" role="status">
          Siparişiniz aranıyor…
        </div>
      )}

      {order && (
        <>
          <section className="tracking-card">
            <div className="tracking-card-head">
              <div>
                <span className="c-eyebrow">SİPARİŞ {order.tracking_code}</span>
                <h2>{statuses[order.status] || order.status}</h2>
                <p>Merhaba {order.customer_name}, siparişinizin son durumu burada.</p>
              </div>
              <span className={`tracking-live ${error ? 'offline' : ''}`}>
                <i />
                {error ? 'Bağlantı bekleniyor' : '3 saniyede bir güncellenir'}
              </span>
            </div>
            <ol className="tracking-steps">
              {steps.map((step, i) => (
                <li className={i <= steps.indexOf(order.status) ? 'complete' : ''} key={step}>
                  <b>{i < steps.indexOf(order.status) ? '✓' : String(i + 1).padStart(2, '0')}</b>
                  <strong>{statuses[step]}</strong>
                  <small>
                    {[
                      'Depoya iletildi',
                      'Robotlar görevde',
                      'İstasyonda hazırlanır',
                      'Yükleme alanına gider',
                      'Depo süreci tamamlandı',
                    ][i]}
                  </small>
                </li>
              ))}
            </ol>
            <div className="tracking-info">
              <div>
                <small>İLK HAZIRLIK TAHMİNİ (SİM.)</small>
                <strong>
                  {order.status === 'ready'
                    ? 'Hazır'
                    : order.estimated_ready_seconds > 0
                      ? `~${Math.max(1, Math.ceil(order.estimated_ready_seconds / 60))} dakika`
                      : 'Hesaplanıyor'}
                </strong>
              </div>
              <div>
                <small>TESLİMAT TERCİHİ</small>
                <strong>
                  {{ standard: 'Standart', express: 'Öncelikli', pickup: 'Depodan teslim' }[
                    order.delivery_method
                  ] || order.delivery_method}
                </strong>
              </div>
              <div>
                <small>SİPARİŞ ZAMANI</small>
                <strong>{time(order.created_at)}</strong>
              </div>
            </div>
            <div className="tracking-boundary">
              Şu an depo içi süreç simüle edilir. “Sevke hazır” durumu müşteriye teslim edildiği anlamına gelmez; şehir ve drone teslimatı bu sürümde yer almaz.
            </div>
          </section>

          {order.parcels && order.parcels.length > 0 && (
            <section className="tracking-card tracking-parcels">
              <h3>Paket bazında canlı takip</h3>
              <p>Her ürün ayrı kimlikle taşınır. Paketleme, tüm ürünler aynı istasyona ulaştığında başlar.</p>
              {order.parcels.map(p => (
                <div key={p.package_id}>
                  <span>
                    <button
                      onClick={() => {
                        useStore.getState().inspect({ kind: 'package', id: p.package_id });
                        window.location.hash = 'warehouse';
                      }}
                    >
                      {p.package_id} ↗
                    </button>
                    <small>
                      {p.source_zone} → {p.destination_station}
                    </small>
                  </span>
                  <span>
                    {PARCEL_STATUS[p.status]}
                    <small>{p.current_location}</small>
                  </span>
                </div>
              ))}
            </section>
          )}

          <div className="tracking-columns">
            <section className="tracking-card">
              <h3>Sipariş özeti</h3>
              {order.items.map(item => (
                <div className="tracking-order-line" key={item.product_id}>
                  <div>
                    <strong>{item.name}</strong>
                    <small>
                      {item.quantity} adet × {money(item.unit_price_cents)}
                    </small>
                  </div>
                  <strong>{money(item.quantity * item.unit_price_cents)}</strong>
                </div>
              ))}
              <div className="cart-total">
                <span>Teslimat tercihi ücreti</span>
                <strong>{money(order.shipping_cents ?? 0)}</strong>
              </div>
              <div className="cart-total">
                <span>Toplam</span>
                <strong>{money(order.total_cents)}</strong>
              </div>
            </section>

            <section className="tracking-card">
              <h3>Operasyon günlüğü</h3>
              {order.current_location && <p>{order.current_location}</p>}
              {order.dispatch_plan && (
                <p>
                  Sevk önerisi:{' '}
                  <strong>
                    {{
                      motorcycle: 'Motosiklet',
                      car: 'Otomobil',
                      van: 'Kamyonet',
                      truck: 'Kamyon',
                      pickup: 'Depodan teslim',
                    }[order.dispatch_plan.vehicle_type] || order.dispatch_plan.vehicle_type}
                  </strong>{' '}
                  · {order.dispatch_plan.total_weight_kg} kg
                </p>
              )}
              <ol className="tracking-events">
                {[...order.events].reverse().map((event, index) => (
                  <li key={`${event.at}-${index}`}>
                    <i />
                    <div>
                      <strong>{event.message}</strong>
                      <small>{time(event.at)}</small>
                    </div>
                  </li>
                ))}
              </ol>
              {order.robot_ids?.length > 0 && (
                <p className="tracking-robots">Görevli robotlar: {order.robot_ids.join(', ')}</p>
              )}
              <a
                className="tracking-depot-link"
                href="#warehouse"
                onClick={() => {
                  if (order.robot_positions?.[0]) {
                    useStore.getState().select(order.robot_positions[0].id);
                    useStore.getState().setCameraMode('third');
                  } else {
                    useStore.getState().setCameraMode('orbit');
                  }
                }}
              >
                Depo simülasyonunu aç ↗
              </a>
            </section>
          </div>
        </>
      )}

      {!code && (
        <section className="tracking-empty">
          <div className="tracking-empty-head">
            <span className="tracking-empty-icon" aria-hidden="true">◎</span>
            <h2>Siparişiniz bir kod kadar yakın.</h2>
            <p>Mağazadan oluşturduğunuz siparişin takip kodunu yukarıya girerek depo içindeki her adımı canlı izleyin.</p>
          </div>
          <div className="tracking-journey-grid">
            {JOURNEY_PREVIEW.map(item => (
              <div key={item.num} className="tracking-journey-step">
                <span>{item.num}</span>
                <strong>{item.title}</strong>
                <small>{item.desc}</small>
              </div>
            ))}
          </div>
          <a href="#shop" className="c-button c-dark tracking-empty-cta">
            Mağazayı keşfet ↗
          </a>
        </section>
      )}
    </main>
  );
}
