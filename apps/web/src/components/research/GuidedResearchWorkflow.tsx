import { memo } from 'react';
import { Icon } from './Icon';

export interface GuidedStepStatus {
    hasSession: boolean;
    inspectedConfig: boolean;
    selectedModel: boolean;
    viewedObjective: boolean;
    startedSimulation: boolean;
    inspectedDecisions: boolean;
    increasedWorkload: boolean;
    injectedFailure: boolean;
    observedReplanning: boolean;
    comparedArena: boolean;
    ranBatch: boolean;
    exportedReport: boolean;
}

export const GuidedResearchWorkflow = memo(function GuidedResearchWorkflow({
    status,
    onAction,
    close,
}: {
    status: GuidedStepStatus;
    onAction: (stepNumber: number) => void;
    close: () => void;
}) {
    const steps: { num: number; title: string; desc: string; done: boolean; cta: string }[] = [
        { num: 1, title: 'Depo vakası seç', desc: '13 dondurulmuş senaryodan birini ve tohumları seçin.', done: status.hasSession, cta: 'Vaka Seç' },
        { num: 2, title: 'Fiziksel yapılandırmayı incele', desc: '4 bölge, robotlar, tamponlar, birleştirme ve konveyör parametrelerini görün.', done: status.inspectedConfig, cta: 'Yapıyı Gör' },
        { num: 3, title: 'Optimizasyon modeli seç', desc: 'B1–B4 veya P1 Bütünleşik GWO politikasını etkinleştirin.', done: status.selectedModel, cta: 'Model Seç' },
        { num: 4, title: 'Matematiksel amacı izle', desc: 'Denklem 1 J(X,t) sipariş bazlı hesaplama tablosunu açın.', done: status.viewedObjective, cta: 'J(X,t) Aç' },
        { num: 5, title: 'Simülasyonu başlat', desc: 'Python çekirdeğini başlatın veya adım ilerletin.', done: status.startedSimulation, cta: 'Adım İlerlet' },
        { num: 6, title: 'Robot ve koordinatör kararlarını incele', desc: 'Global Coordinator, Zone Agent ve GWO/LS izlerini inceleyin.', done: status.inspectedDecisions, cta: 'Kararları Gör' },
        { num: 7, title: 'İş yükünü artır', desc: 'Stres panelinden canlı sipariş ekleyin veya yeni yoğun oturum açın.', done: status.increasedWorkload, cta: 'Stres Paneli' },
        { num: 8, title: 'Kaynak arızası enjekte et', desc: 'Gerçek bir robot arızası veya konveyör duruşu tetikleyin.', done: status.injectedFailure, cta: 'Arıza Enjekte Et' },
        { num: 9, title: 'Yeniden planlamayı izle', desc: 'Önce/Sonra kaynak farkını, korunan taahhütleri ve H3 farkını görün.', done: status.observedReplanning, cta: 'Replanning Gör' },
        { num: 10, title: '5 politikayı arenada kıyasla', desc: 'Aynı tohumda 5 modeli senkronize Çoklu Model Arenasında çalıştırın.', done: status.comparedArena, cta: 'Arenayı Aç ↗' },
        { num: 11, title: 'Çoklu tohum toplu deney çalıştır', desc: 'CRN-eşleştirmeli çoklu tohum toplu deneyini başlatın.', done: status.ranBatch, cta: 'Toplu Deney' },
        { num: 12, title: 'Bilimsel rapor dışa aktar', desc: 'PDF, CSV, JSON veya SVG raporu indirin.', done: status.exportedReport, cta: 'Rapor İndir' },
    ];

    const completedCount = steps.filter(s => s.done).length;

    return (
        <section className="lab-guided-bar wt-surface" aria-label="Rehberli Araştırma Akışı" data-testid="guided-research-workflow">
            <div className="lab-guided-head">
                <div>
                    <span className="wt-eyebrow">REHBERLİ ARAŞTIRMA AKIŞI · {completedCount}/12 TAMAMLANDI</span>
                    <h2>Adım Adım Optimizasyon Laboratuvarı Kılavuzu</h2>
                </div>
                <progress value={completedCount} max={12} style={{ maxWidth: 220 }}/>
                <button className="wt-icon-button" aria-label="Kılavuzu kapat" onClick={close}>
                    <Icon name="close" size={15}/>
                </button>
            </div>
            <ol className="lab-guided-steps">
                {steps.map(step => (
                    <li key={step.num} className={step.done ? 'done' : ''}>
                        <span className="lab-guided-num">{step.done ? '✓' : step.num}</span>
                        <div>
                            <b>{step.title}</b>
                            <small>{step.desc}</small>
                        </div>
                        <button
                            type="button"
                            data-testid={`guided-step-${step.num}`}
                            onClick={() => onAction(step.num)}
                        >
                            {step.cta}
                        </button>
                    </li>
                ))}
            </ol>
        </section>
    );
});
