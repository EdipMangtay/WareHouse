import { lazy, Suspense, useEffect, useState } from 'react';
import './commerce/commerce.css';

const Storefront = lazy(() => import('./commerce/Storefront'));
const Tracking = lazy(() => import('./commerce/Tracking'));
const WarehouseApp = lazy(() => import('./pages/WarehouseApp'));
const Admin = lazy(() => import('./commerce/Admin'));
const ResearchApp = lazy(() => import('./pages/ResearchApp'));
const ModelsPage = lazy(() => import('./pages/ModelsPage'));

function getRoute() {
    const raw = window.location.hash.slice(1) || 'shop';
    const [view, ...parts] = raw.split('/');
    let code = '';
    try { code = decodeURIComponent(parts.join('/')); } catch {}
    return {
        view: ['shop', 'track', 'admin', 'warehouse', 'research', 'models'].includes(view) ? view : 'shop',
        code,
    };
}

function RouteFallback({ label, subtitle }: { label: string; subtitle: string }) {
    return (
        <div className="app-loading" role="status" aria-live="polite">
            <div className="app-loader-card">
                <span className="app-spinner" aria-hidden="true" />
                <strong>{label}</strong>
                <small>{subtitle}</small>
            </div>
        </div>
    );
}

export default function App() {
    const [route, setRoute] = useState(getRoute);

    useEffect(() => {
        const change = () => setRoute(getRoute());
        window.addEventListener('hashchange', change);
        return () => window.removeEventListener('hashchange', change);
    }, []);

    useEffect(() => {
        document.title = `WareTwin | ${{
            shop: 'Mağaza',
            track: 'Sipariş takibi',
            admin: 'Operasyon merkezi',
            warehouse: 'Depo simülasyonu',
            research: 'Koordinasyon laboratuvarı',
            models: 'Modeller ve yönetim mimarisi',
        }[route.view] || 'Dijital ikiz'}`;
        document.documentElement.lang = 'tr';
    }, [route.view]);

    if (route.view === 'models') {
        return (
            <Suspense fallback={<RouteFallback label="Model mimarisi yükleniyor…" subtitle="Algoritma karşılaştırma ve canlı karar izleyicisi hazırlanıyor" />}>
                <ModelsPage />
            </Suspense>
        );
    }

    if (route.view === 'research') {
        return (
            <Suspense fallback={<RouteFallback label="Koordinasyon laboratuvarı yükleniyor…" subtitle="Python çekirdeği ve 3D sahne hazırlanıyor" />}>
                <ResearchApp />
            </Suspense>
        );
    }

    if (route.view === 'warehouse') {
        return (
            <div className="warehouse-route">
                <Suspense fallback={<RouteFallback label="Depo simülasyonu yükleniyor…" subtitle="Çok katlı 3D dijital ikiz hazırlanıyor" />}>
                    <WarehouseApp />
                </Suspense>
            </div>
        );
    }

    return (
        <div className="commerce-app">
            <div className="c-announcement">
                Akıllı alışveriş, görünür operasyonlar. <span>WareTwin dijital ikiz platformu ↗</span>
            </div>
            <header className="commerce-header">
                <a className="commerce-brand" href="#shop" aria-label="WareTwin ana sayfa">
                    <span className="brand-symbol">w<span>•</span></span>
                    <div>ware<span>twin</span><small>COMMERCE & OPERATIONS</small></div>
                </a>
                <nav aria-label="Ana gezinme">
                    <a href="#models">Modeller</a>
                    <a href="#research">Deney laboratuvarı</a>
                    <a className={route.view === 'shop' ? 'active' : ''} href="#shop">Mağaza</a>
                    <a className={route.view === 'track' ? 'active' : ''} href="#track">Sipariş takibi</a>
                    <a className={route.view === 'admin' ? 'active' : ''} href="#admin">Operasyon merkezi</a>
                </nav>
                <a className="header-warehouse" href="#warehouse">
                    <span className="c-dot" /> Canlı depo <span>↗</span>
                </a>
            </header>
            <Suspense fallback={<RouteFallback label="Sayfa yükleniyor…" subtitle="WareTwin modülü hazırlanıyor" />}>
                {route.view === 'admin' ? <Admin /> : route.view === 'track' ? <Tracking code={route.code} /> : <Storefront />}
            </Suspense>
        </div>
    );
}
