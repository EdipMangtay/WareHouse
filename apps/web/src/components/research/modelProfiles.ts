import type { InterruptionMode, Policy, PolicyCode } from '../../../../../packages/contracts/research';

export type LeverStatus = 'optimized' | 'rule' | 'fixed_fifo' | 'locked_invariant';

export interface ModelArchitectureProfile {
    id: Policy;
    code: PolicyCode;
    title: string;
    subtitle: string;
    family: 'Kural Tabanlı Referans' | 'Kısmi Meta-Sezgisel' | 'Bütünleşik Arama' | 'Önerilen Bütünleşik Model';
    accent: string;
    hypothesisRole: string;
    decisionVector: string;
    searchMechanism: string;
    howItManagesSteps: {
        stage: string;
        detail: string;
    }[];
    levers: {
        preparation: LeverStatus;
        conveyor: LeverStatus;
        robotAssignment: LeverStatus;
        consolidationAdmission: LeverStatus;
        beltHeadway: LeverStatus;
        packing: LeverStatus;
    };
    strengths: string[];
    tradeoffs: string[];
}

export const MODEL_PROFILES: ModelArchitectureProfile[] = [
    {
        id: 'fifo',
        code: 'B1',
        title: 'B1 — FIFO (İlk Gelen İlk Çıkar)',
        subtitle: 'Deterministik geliş sırası referans politikası',
        family: 'Kural Tabanlı Referans',
        accent: '#64748b',
        hypothesisRole: 'Alt sınır (baseline) referansı — koordinasyonsuz klasik akış davranışı.',
        decisionVector: 'Arama vektörü yok; sipariş geliş zamanı (arrival_s) + deterministik kimlik sıralaması.',
        searchMechanism: '0 aday araması · Tek geçişte ScheduleBuilder üzerinden doğrudan fiziksel çizelge üretir.',
        howItManagesSteps: [
            { stage: '1. Sipariş & Hazırlama Sırası', detail: 'Kabul edilen tüm görevleri siparişin depoya geliş zamanına (arrival_s) göre sıraya koyar; bölge daralması veya son eksik bileşen ayrımı yapmaz.' },
            { stage: '2. Ortak Konveyör Girişi', detail: 'Yerel tamponda hazır olan taşıyıcıları yine geliş sırasına göre en erken çakışmasız konveyör penceresine rezerve eder.' },
            { stage: '3. Birleştirme & Paketleme', detail: 'Tüm politikalarla özdeş olan atomik tüm-sipariş birleştirme kabulü ve %100 bileşen varışı sonrası paketleme kuralını uygular.' },
        ],
        levers: {
            preparation: 'rule',
            conveyor: 'rule',
            robotAssignment: 'locked_invariant',
            consolidationAdmission: 'locked_invariant',
            beltHeadway: 'locked_invariant',
            packing: 'locked_invariant',
        },
        strengths: [
            'Alt milisaniye karar süresi (< 1 ms) ve sıfır arama maliyeti.',
            'Açlık (starvation) riskini azaltan sade adil sıra davranışı.',
        ],
        tradeoffs: [
            'Çok bölgeli siparişlerde tek eksik bileşeni öne çekemediği için birleştirme alanında bekleme biriktirir.',
            'Sıkışık birleşme noktalarında konveyör tıkanıklığını proaktif olarak yeniden sıralamaz.',
        ],
    },
    {
        id: 'order_aware',
        code: 'B2',
        title: 'B2 — Sipariş Odaklı Sezgisel (Order-Oriented)',
        subtitle: 'Son eksik bileşen ve teslim hedefi (due_s) önceliklendirmesi',
        family: 'Kural Tabanlı Referans',
        accent: '#0284c7',
        hypothesisRole: 'H2 karşılaştırma tabanı — güçlü deterministik kural ile arama tabanlı P1 kıyası.',
        decisionVector: 'Arama vektörü yok; (eksik_bileşen_sayısı == 1 ?, due_s, arrival_s, id) leksikografik öncelik anahtarı.',
        searchMechanism: '0 aday araması · Gerçek zamanlı sipariş tamamlanma yakınlığına göre deterministik öncelik üretir.',
        howItManagesSteps: [
            { stage: '1. Son Bileşen Tespiti', detail: 'Birleştirme alanında diğer parçaları bekleyen ve yalnızca 1 eksik bileşeni kalan siparişleri hem hazırlamada hem konveyörde en öne alır.' },
            { stage: '2. Teslim Hedefi Kırılımı', detail: 'Eşitlik durumunda hedef tamamlanma zamanı (due_s) en yakın siparişi, ardından geliş sırasını (arrival_s) seçer.' },
            { stage: '3. Ortak ScheduleBuilder', detail: 'Üretilen öncelik sırası aynı fiziksel robot, yerel tampon, konveyör güvenlik boşluğu ve paketleme kurallarıyla çizelgelenir.' },
        ],
        levers: {
            preparation: 'rule',
            conveyor: 'rule',
            robotAssignment: 'locked_invariant',
            consolidationAdmission: 'locked_invariant',
            beltHeadway: 'locked_invariant',
            packing: 'locked_invariant',
        },
        strengths: [
            'Arama yapmadan (< 1 ms) birleştirme alanındaki kuyruk blokajını önemli ölçüde azaltır.',
            'H2 değerlendirmesinde arama algoritmalarının gerçekten ek değer üretip üretmediğini test eden güçlü referans.',
        ],
        tradeoffs: [
            'İleriye dönük simülasyon rollout değerlendirmesi yapmadığı için konveyör birleşme çakışmalarının zincirleme etkisini göremez.',
            'Dar tampon ve kapasiteye yakın rejimlerde hazırlama ile konveyör giriş zamanlamasını ortak dengeleyemez.',
        ],
    },
    {
        id: 'gwo_conveyor',
        code: 'B3',
        title: 'B3 — Sabit Hazırlamalı GWO (Konveyör-Only)',
        subtitle: 'FIFO sabit hazırlama + yalnızca konveyör girişi için Grey Wolf Optimizer',
        family: 'Kısmi Meta-Sezgisel',
        accent: '#d97706',
        hypothesisRole: 'H1 kontrol grubu — P1 ile karşılaştırılarak hazırlama kararlarını ortak optimize etmenin net katkısını ölçer.',
        decisionVector: 'Hazırlama = FIFO (kilitli) · Konveyör = sürekli random-key vektörü X_conv ∈ [0, 1]^N.',
        searchMechanism: 'Senkron elitist GWO (α, β, δ kurt hiyerarşisi) · Bütçe B=12, popülasyon P=4 · Denklem 1 sıfır-sızıntılı rollout.',
        howItManagesSteps: [
            { stage: '1. Sabit FIFO Hazırlama', detail: 'Bölgelerdeki toplama sırasına müdahale etmez; robotlar görevleri katı FIFO sırasıyla hazırlar.' },
            { stage: '2. GWO Konveyör Araması', detail: 'Yalnızca ortak konveyöre giriş önceliklerini (X_conv) α, β, δ lider kurtlarıyla güncelleyerek aday geçiş planları üretir.' },
            { stage: '3. Denklem 1 Rollout Seçimi', detail: 'Her adayı gelecekten gizlenmiş gözlemlenebilir klon üzerinde simüle eder; tüm fiziksel kısıtları geçen en düşük J(X, t) planını uygular.' },
        ],
        levers: {
            preparation: 'fixed_fifo',
            conveyor: 'optimized',
            robotAssignment: 'locked_invariant',
            consolidationAdmission: 'locked_invariant',
            beltHeadway: 'locked_invariant',
            packing: 'locked_invariant',
        },
        strengths: [
            'Konveyör birleşme noktalarındaki çakışmaları ve bant boşluğu israfını azaltır.',
            'H1 hipotezinde yalnızca konveyör optimizasyonunun sınırlarını izole biçimde gösterir.',
        ],
        tradeoffs: [
            'Yanlış sırayla hazırlanan bileşenler yerel tamponu doldurduğunda konveyör sıralaması tek başına gecikmeyi geri alamaz.',
            'Aynı hesaplama bütçesiyle (B=12) arama yapmasına rağmen hazırlama darboğazını çözemez.',
        ],
    },
    {
        id: 'local_search',
        code: 'B4',
        title: 'B4 — Bütünleşik Yerel Arama (Integrated Local Search)',
        subtitle: 'Ortak hazırlama + konveyör öncelikleri üzerinde komşuluk araması',
        family: 'Bütünleşik Arama',
        accent: '#7c3aed',
        hypothesisRole: 'H2 arama kıyaslayıcısı — aynı ortak karar uzayı ve eşit bütçe altında yerel arama vs GWO.',
        decisionVector: 'Ortak ayrık Priorities(prep, conv) temsili üzerinde relocate / insert / swap komşuluk operatörleri.',
        searchMechanism: 'Eşit aday bütçesi (B=12) · Ortak hazırlama + konveyör permutasyon komşulukları · Denklem 1 rollout.',
        howItManagesSteps: [
            { stage: '1. Başlangıç Referansı', detail: 'Mevcut planı veya deterministik çekirdek çözümü başlangıç noktası olarak alır ve bağlı (committed) rezervasyonları korur.' },
            { stage: '2. Ortak Komşuluk Hareketleri', detail: 'Hem hazırlama hem konveyör listelerinde görev yer değiştirme (relocate), ekleme (insert) ve takas (swap) adayları üretir.' },
            { stage: '3. Eşit Bütçeli Rollout Kabulü', detail: 'P1 ile birebir aynı CandidateEvaluator ve B=12 değerlendirme bütçesiyle fiziksel olarak geçerli en iyi iyileştirmeyi seçer.' },
        ],
        levers: {
            preparation: 'optimized',
            conveyor: 'optimized',
            robotAssignment: 'locked_invariant',
            consolidationAdmission: 'locked_invariant',
            beltHeadway: 'locked_invariant',
            packing: 'locked_invariant',
        },
        strengths: [
            'Hem hazırlama hem konveyörü ortak yönettiği için tek-aşamalı politikalara göre yüksek koordinasyon sağlar.',
            'Sıkı bütçelerde deterministik komşuluk adımlarıyla hızlı karar süresi (düşük compute_ms) sunar.',
        ],
        tradeoffs: [
            'Yerel optimumlara takılma olasılığı popülasyon tabanlı aramaya göre daha yüksektir.',
            'Birden fazla bölge ve darboğazın aynı anda değiştiği senaryolarda küresel sıçrama kabiliyeti sınırlıdır.',
        ],
    },
    {
        id: 'gwo_integrated',
        code: 'P1',
        title: 'P1 — Bütünleşik GWO (Önerilen Model)',
        subtitle: 'Hazırlama ve konveyör akışının çift random-key GWO ile eşzamanlı optimizasyonu',
        family: 'Önerilen Bütünleşik Model',
        accent: '#0f766e',
        hypothesisRole: 'Önerilen tez yöntemi — H1 (vs B3), H2 (vs B4 & B2) ve H3 (replanning vs simple_repair) odak modeli.',
        decisionVector: 'Çift sürekli random-key vektörü X = [X_prep, X_conv] ∈ [0, 1]^(2N) → ortak Priorities kod çözümü.',
        searchMechanism: 'Senkron elitist Grey Wolf Optimizer (α, β, δ) · Doğrusal azalan a ∈ [2→0] · B=12, P=4 · Denklem 1 sıfır-sızıntılı rollout.',
        howItManagesSteps: [
            { stage: '1. Çift Random-Key Kodlama', detail: 'Her kurt adayı hem bölgeler arası hazırlama sırasını (X_prep) hem ortak konveyör giriş sırasını (X_conv) tek vektörde birleştirir.' },
            { stage: '2. Elitist α / β / δ Güncellemesi', detail: 'Her nesilde en iyi 3 fiziksel olarak geçerli plan (α, β, δ) diğer kurtları keşiften (a≈2) sömürüye (a→0) yönlendirir.' },
            { stage: '3. Ortak ScheduleBuilder & Sıfır Sızıntı', detail: 'Her aday, gelecekteki sipariş ve arızalardan arındırılmış klon üzerinde doğrulanır; kısıt ihlali yapan adaylar elenir.' },
            { stage: '4. Kayan Ufuklu Taahhüt Koruma', detail: 'Yakın vadeli bağlı (committed) konveyör geçişlerini bozmadan esnek planı periyodik olarak ve kesintilerde anında yeniler.' },
        ],
        levers: {
            preparation: 'optimized',
            conveyor: 'optimized',
            robotAssignment: 'locked_invariant',
            consolidationAdmission: 'locked_invariant',
            beltHeadway: 'locked_invariant',
            packing: 'locked_invariant',
        },
        strengths: [
            'Çok bölgeli birleştirme senkronizasyonunu hazırlama anından paketleme girişine kadar tek amaç fonksiyonunda (Denklem 1) birleştirir.',
            'Robot arızası, bant duruşu veya darboğaz kaymalarında kayan ufukta (replanning) tüm akışı yeniden dengeler.',
        ],
        tradeoffs: [
            'Kural tabanlı B1/B2 modellerine kıyasla karar başına daha yüksek hesaplama süresi (compute_ms) gerektirir.',
            'Tek bölgeli veya düşük yüklü basit rejimlerde koordinasyon kazancı doğal olarak sınırlı kalır.',
        ],
    },
];

export const LEVER_LABELS: Record<LeverStatus, { text: string; badgeClass: string }> = {
    optimized: { text: 'Optimize Edilir', badgeClass: 'mp-badge-opt' },
    rule: { text: 'Kural Tabanlı', badgeClass: 'mp-badge-rule' },
    fixed_fifo: { text: 'FIFO Sabit', badgeClass: 'mp-badge-fixed' },
    locked_invariant: { text: 'Özdeş Fiziksel Kural', badgeClass: 'mp-badge-lock' },
};

export const HARD_INVARIANTS: { code: string; title: string; rule: string }[] = [
    {
        code: 'INV-01',
        title: '1-e-1 Nesne Korunumu',
        rule: 'Sipariş ↔ ürün ↔ görev ↔ taşıyıcı ↔ paket ilişkisinde hiçbir bileşen kaybolmaz, kopyalanmaz veya ışınlanmaz.',
    },
    {
        code: 'INV-02',
        title: 'Güvenli Konveyör Takip Aralığı',
        rule: 'Banttaki tüm taşıyıcılar her birleşme noktasında en az carrier_length_m + safe_gap_m mesafesini korur.',
    },
    {
        code: 'INV-03',
        title: 'Yerel Tampon Kapasite Sınırı',
        rule: 'Her bölgedeki yerel talepler (PREPARING + READY) zone.buffer_slots kapasitesini asla aşamaz.',
    },
    {
        code: 'INV-04',
        title: 'Atomik Tüm-Sipariş Birleştirme Kabulü',
        rule: 'Kısmi sipariş kilitlenmesini önlemek için bir siparişin tüm bileşen yuvaları tek hamlede rezerve edilir.',
    },
    {
        code: 'INV-05',
        title: 'Erken Paketleme Yasağı',
        rule: 'Bir siparişin bileşenlerinin %100\'ü birleştirme alanına ulaşmadan paketleme istasyonu başlatılmaz.',
    },
    {
        code: 'INV-06',
        title: 'Münhasır Kaynak Sahipliği',
        rule: 'Her robot aynı anda en fazla 1 görev, her paketleme istasyonu en fazla 1 sipariş yürütür; arızalar durumu korur.',
    },
    {
        code: 'INV-07',
        title: 'Sıfır Gelecek Sızıntısı (Zero Leakage)',
        rule: 'CandidateEvaluator gelecekteki siparişleri, arızaları ve gizli gerçek süreleri siler; tüm adayları eşit gözlemlenebilir bilgiyle değerlendirir.',
    },
];

export const H3_MODE_COMPARISON: Record<InterruptionMode, {
    title: string;
    subtitle: string;
    whenNormal: string;
    whenInterrupted: string;
    commitmentRule: string;
}> = {
    replanning: {
        title: 'Tam Durum-Koruyucu Yeniden Planlama',
        subtitle: 'Full Rolling-Horizon Replanning (Önerilen H3 Politikası)',
        whenNormal: 'Periyodik aralıkta (replan_s) ve yeni sipariş gelişlerinde kayan ufuklu bütünleşik optimizasyon çalıştırır.',
        whenInterrupted: 'Robot arızası, konveyör duruşu, paketleme kesintisi veya hazırlama gecikmesinde fiziksel durumu koruyup tüm hazırlama + konveyör önceliklerini yeniden optimize eder.',
        commitmentRule: 'Geçerli yakın vadeli taahhütleri (commitment_s) korur; geçersiz kalan rezervasyonları temizleyip tüm açık kohortu yeniden dengeler.',
    },
    simple_repair: {
        title: 'Basit Rezervasyon Kaydırmalı Onarım',
        subtitle: 'Simple Reservation-Shift Repair (H3 Kontrol Grubu)',
        whenNormal: 'Kesinti dışı olağan anlarda tam yeniden planlama ile birebir aynı başlangıç kararını üretir.',
        whenInterrupted: 'Kesinti veya gecikmede ortak optimizasyonu yeniden çalıştırmaz; yalnızca geçersiz hale gelen konveyör rezervasyonlarını en erken fiziksel boşluğa kaydırır.',
        commitmentRule: 'Mevcut hazırlama/konveyör öncelik sırasını sabit tutar; kesinti sonrası biriken gecikmenin zincirleme etkisini ölçmeye yarar.',
    },
};
