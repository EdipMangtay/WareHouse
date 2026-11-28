# Mimari ve durum sahipliği

## Bağımlılık yönü

```mermaid
flowchart LR
  Web[apps/web: görünüm ve komutlar] --> API[apps/api: oturum ve taşıma]
  API --> Core[warehouse_core: Simulation]
  Runner[apps/runner] --> Core
  API --> Contracts[contracts v2]
  Web --> Contracts
  Core --> Domain[domain: saf veri]
  Core --> Resources[resources + planning: fiziksel kurallar]
  Core --> Coordinator[coordination]
  Coordinator --> Policies[policies + optimization]
  Policies --> Prediction[prediction]
  Core --> Telemetry[telemetry]
```

Domain `dataclass` modelleri yalnızca standart Python kullanır. Çekirdek FastAPI,
Pydantic, React, Three.js veya tarayıcı saatine bağımlı değildir. API iş kuralları
uygulamaz; komutu doğrular, oturum kilidi altında çekirdeği çağırır, snapshot yayınlar.
CLI aynı sınıfı çağırır. Web'deki Zustand durumu yalnızca son snapshot, bağlantı
ve seçimdir. Ekrandaki interpolasyon dünya durumunu geri yazmaz.

## Kavramlar ve birimler

- `Order`: geliş, teslim hedefi, gerekli ürün kimlikleri, paketleme ve bitiş zamanı.
- `Item`: bir fiziksel ürün birimi; tek yetkili konum alanı vardır.
- `PickTask`: ürün toplama görevi, robot ataması ve tamamlanma zamanı.
- `Carrier`: bu ürünü ortak banda taşıyan tek taşıyıcı. Müşteri paketi değildir.
- `CustomerPackage`: tüm bileşenler geldikten ve paketleme bittikten sonra oluşur.
- `Robot`, `PackingStation`: bir anda en çok bir işe sahip kaynaklar.
- Zaman: simülasyon saniyesi (`*_s`), ayrık adım sayısı (`tick`). Mesafe metre;
  hız m/s; kapasite taşıyıcı/ürün birimi yuvası. Karar hesaplama `compute_ms`
  bilgisayar duvar zamanıdır ve sipariş tamamlanma süresine eklenmez.

Her ürün için bir görev, en çok bir taşıyıcı ve tam bir son paket üyeliği korunur.
Bütün sipariş için birleştirme yuvaları kabul anında atomik ayrılır; sipariş eksiksiz
şekilde paketleme istasyonuna aktarıldığında (`PACKING:<istasyon>` sahipliğine geçince)
serbest bırakılır. Böylece yarım siparişler alanı karşılıklı kilitlemez ve paketleme
sırasındaki siparişler birleştirme yuvalarını gereksiz tutmaz.
Toplama başlamadan yerel tampon yuvası atomik ayrılır; taşıyıcı banda girince serbest kalır.

## Adım sırası

1. O ana kadar gelen siparişler ve senaryo kesintileri uygulanır; süresi biten
   kesintiler kaldırılır.
2. Eksiksiz siparişler hazır olma sırasına göre ilk uygun paketleme istasyonuna
   aktarılır (`PACKING:<istasyon>` sahipliği); ilgili birleştirme yuvaları serbest kalır.
3. Gerekirse global öncelikler yeniden hesaplanır. Sipariş kabulü ve bölge
   agent'larının görev ataması (en erken beklenen bitiş süresi ve batarya uygunluğu)
   gerçekleştirilir; geçerli bant rezervasyonları hazırlanır.
4. Hazır ürünler bağımsız fiziksel giriş ve çıkış açıklığı denetiminden geçerek banda girer.
5. Saat bir adım ilerler. Robot, bant ve paketleme kaynaklarının işlemleri ilerler.
   Bitiş olayları aralığın sonuna damgalanır.
6. Korunum, kapasite, mesafe, çıkış açıklığı, robot/paketleme sahipliği ve işlem
   sırası invariant'ları doğrulanır. Kuyruk/doluluk örnekleri kaydedilir.

Robot akışı: IDLE → ASSIGNED → MOVING_TO_PICK → PICKING → CARRYING → DROPPING
→ IDLE/CHARGING. FAILED mevcut aşama, kalan işlem ve yükü korur. Onarımda aynı
işe devam edilir; ikinci bir kopya görev oluşturulmaz. Şarj, görev sayısı eşiğiyle
başlayan basit bir servis süresidir. İlk araştırma modelinde robotlara ayrılmış
bağımsız koridorlar vardır; genel çok robotlu yol bulma bu modelin parçası değildir.

## Konveyör çizelgeleme ve bütünleşik ScheduleBuilder

Ortak `ScheduleBuilder` (`planning/schedule_builder.py`), tüm politikalar (`fifo`, `order_aware`,
`gwo_conveyor`, `local_search`, `gwo_integrated`) için aynı fiziksel kurallarla hazırlama
önceliklerini, öngörülen robot/şarj uygunluğunu, ürün hazır olma zamanını, yerel tampon
aralıklarını, çoklu birleşme ve çıkış açıklığı konveyör rezervasyonlarını, eksiksiz sipariş
birleştirme kapasitesini ve paketleme istasyonu uygunluğunu birlikte çizelgeler.

- **Geciktirilmiş hazırlama başlangıcı:** Bir görevin erken bitip sınırlı yerel tamponu veya
  bant duruşu sırasında bekleme alanını gereksiz doldurması yerine, güvenli bir zamanlama
  aralığı varsa `planned_start_s` ileri kaydırılır (`delayed_for_conveyor_window` /
  `delayed_for_buffer_capacity`).
- **Konveyör fırsatıyla öne alma:** Geciktirilmiş bir görevin serbest bıraktığı robot ve
  tampon penceresinde daha erken çakışmasız bir bant fırsatı yakalayabilen uygun görevler,
  hiçbir mevcut görevi ertelemeden öne alınır (`advanced_for_conveyor_gap`).
- **Açık 6 durumlu karar/rezervasyon yaşam döngüsü:** `PLANNED`, `COMMITTED`, `EXECUTING`,
  `COMPLETED`, `INVALIDATED`, `REVISED` durumları `plan_timeline`, `reservation_timeline` ve
  aday uygunluk kayıtlarında saklanır.

Bant konumu `0..belt_length_m`, bölge girişi `entry_m` olarak tanımlanır. Her
rezervasyon, giriş ve bütün sonraki birleşme/çıkış noktalarındaki geçiş zamanını
saklar. Minimum baş mesafesi `(carrier_length_m + safe_gap_m) / belt_speed_mps`
saniyedir. Aday giriş zamanı, herhangi bir ortak noktadaki çatışma ve sabit adımlı
çıkış açıklığı (`discrete_exit_s`) giderilene kadar ileri taşınır. Hedef sipariş için
birleştirme kapasitesi yoksa rezervasyon oluşmaz. Bütün noktalar doğrulanmadan rezervasyon
defteri değiştirilmez; ufuk aşımında kısmi rezervasyon kalmaz. Girişte bağımsız gerçek
konum, çıkış açıklığı ve transfer bağımlılığı denetimi uygulanır.

Bant durunca bekleyen rezervasyonlar iptal edilir; aktif taşıyıcılar durur. Yeniden
başlamada aktif rezervasyonlar gerçek konumlardan hesaplanır. Tahmini hazırlama
giriş zamanını aşarsa ilgili rezervasyon bağlı olsa da düzeltilir. Gelecekteki
revizyon sayısı ve zamanı geldiğinde gerçekten kaçırılan rezervasyon sayısı ayrı
tutulur.

## Koordinasyon ve arama

Bölge agent'ı görev kuyruğu, robotlar, tampon doluluğu ve hazır olma tahminini
sunar. Global koordinatör sipariş kabulü, hazırlama ve bant önceliklerini yönetir.
Robot seçimi bütün politikalarda sabittir: uygun (boşta, arızasız, yüksüz ve batarya
uygun) robotlar arasında en erken beklenen tamamlanma süresi, ardından kalan raf mesafesi,
şarj döngüsündeki görev sayısı ve robot kimliği. Hazırlama sırası ve robot seçimi ayrı işlemlerdir.

Yeni sipariş, bileşen gelişi, kapasite açılması, gecikme veya kesinti yeniden
planlamayı tetikler; ayrıca yapılandırılabilir periyodik kontrol vardır. Başlamış
robot işleri değişmez. Bantta kabul edilmiş taşıyıcılar değişmez. Yakın gelecekteki
geçerli girişler `commitment_s` içinde korunur; fiziksel uygunsuzluk üstün gelir.
Atama o anda uygulanır; ayrıca ileri zamanlı robot atama rezervasyonu yoktur.

Çözüm `Priorities(preparation, conveyor)` şeklindedir. GWO'nun rastgele anahtar
kodlaması ayrı `representation` modülündedir. FIFO ve sipariş odaklı kural aynı
çizelgeleyiciyi kullanır. Konveyör GWO hazırlamayı FIFO sabitler. Yerel arama iki
sırada takas komşuluklarını, bütünleşik GWO iki sıranın rastgele anahtarlarını arar.
Önceki planın hâlâ ilgili görevleri yeni görevlerle tamamlanarak başlangıç adayıdır.
En iyi fiziksel uygun aday ayrıca tutulur. Aday bulunamazsa referans öncelikleri
aynı güvenlik denetiminden geçirilerek uygulanır.

Aday değerlendirmesi canlı motoru kopyalar; olay/karar kayıtlarını taşımaz,
gelecek sipariş ve kesintileri çıkarır, henüz gözlenmemiş toplama süresini
fiziksel/geçmiş tahminle değiştirir. O anda açık olan aynı sipariş kümesi bütün
adaylarda kullanılır. Tamamlanmamış siparişler yaş + ufuk cezası alır; çıkarılmaz.
Durum veya rastgelelik akışı gerçek simülasyona geri yazılmaz.

## API ve uyumluluk

REST komutları kimlik taşır; aynı kimlik/aynı içerik tekrar uygulanmaz. Farklı
aynı kimlikli içerik reddedilir. STEP yalnızca duraklatılmış oturumda geçerlidir.
WebSocket tam, sürümlenmiş snapshot gönderir; revision eski yanıtların yeni durumu
ezmesini engeller. RESET generation artırır. Oturum kilidi API, arka plan adımlama
ve dışa aktarmayı seri hale getirir. Arama/adımlama worker thread'inde çalışır;
web olay döngüsü iş kurallarını içermez.

`legacy` eski 100 ms navigasyon modelidir. 1.725 satırlık motor; başlangıç/adımlama,
fleet, lifts, navigation, monitoring ve runtime modüllerine bölündü. Eski mağaza
operasyon geçişleri `legacy/order_flow.py` içine taşındı; SQLite katalog ve kalıcılık
adaptörü API'de kaldı. Eski TypeScript motoru yalnızca korunmuş regresyon karşılığıdır;
üretim arayüzü onu çağırmaz. Araştırma modeliyle legacy KPI'ları eşdeğer sayılmaz.
