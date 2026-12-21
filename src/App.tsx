import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  CalendarDays,
  CandlestickChart,
  Globe2,
  Layers,
  LayoutGrid,
  List,
  Menu as MenuIcon,
  Moon,
  Newspaper,
  Search,
  SlidersHorizontal,
  Sun,
  User,
  Wallet,
  WifiOff,
} from 'lucide-react';
import { Toasts, DialogHost, Spinner } from './components/ui';
import { SymbolSearchHost, openSymbolSearch } from './components/SymbolSearch';
import { AlertDialogHost, AlertEngine } from './components/AlertDialog';
import { useIsMobile } from './hooks/common';
import { cleanMobileTabs, resolvedDark, useSettings, type MobileTabId, type UiScale } from './store/settings';
import { useAlerts } from './store/alerts';
import { stream, useQuoteStore } from './lib/stream';
import { SyncManager } from './store/sync';
import { PaperEngine } from './store/paper';
import { IndicatorDialogsHost } from './components/chart/IndicatorDialogs';
import { OrderTicketHost } from './components/OrderTicket';
import { DynamicListDialogHost } from './components/DynamicListDialog';
import { setForcedLandscape } from './lib/forceLandscape';
import { EdgeSwipeBack } from './components/EdgeSwipeBack';
import { logDiag } from './lib/diagLog';

const WatchlistPage = lazy(() => import('./pages/WatchlistPage'));
const MarketsPage = lazy(() => import('./pages/MarketsPage'));
const ChartPage = lazy(() => import('./pages/ChartPage'));
const SymbolPage = lazy(() => import('./pages/SymbolPage'));
const ScreenerPage = lazy(() => import('./pages/ScreenerPage'));
const HeatmapPage = lazy(() => import('./pages/HeatmapPage'));
const CalendarPage = lazy(() => import('./pages/CalendarPage'));
const NewsPage = lazy(() => import('./pages/NewsPage'));
const PortfolioPage = lazy(() => import('./pages/PortfolioPage'));
const AlertsPage = lazy(() => import('./pages/AlertsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const MorePage = lazy(() => import('./pages/MorePage'));
const OptionsPage = lazy(() => import('./pages/OptionsPage'));
const DiagPage = lazy(() => import('./pages/DiagPage'));
const ScriptingGuidePage = lazy(() => import('./pages/ScriptingGuidePage'));

const UI_SCALE_PX: Record<UiScale, string> = { sm: '13px', md: '14px', lg: '15px', xl: '16px' };

function ThemeSync() {
  const theme = useSettings((s) => s.theme);
  const oledBlack = useSettings((s) => s.oledBlack);
  const upColor = useSettings((s) => s.upColor);
  const downColor = useSettings((s) => s.downColor);
  const accentColor = useSettings((s) => s.accentColor);
  const uiScale = useSettings((s) => s.uiScale);
  const uiDensity = useSettings((s) => s.uiDensity);
  const standaloneTopGap = useSettings((s) => s.standaloneTopGap);
  useEffect(() => {
    const apply = () => {
      const dark = resolvedDark(theme);
      const r = document.documentElement;
      r.classList.toggle('dark', dark);
      r.classList.toggle('oled', !!(dark && oledBlack));
      r.classList.toggle('ui-compact', uiDensity === 'compact');
      r.style.setProperty('--sv-up', upColor || '#089981');
      r.style.setProperty('--sv-down', downColor || '#f23645');
      r.style.setProperty('--sv-accent', accentColor || '#2962ff');
      r.style.setProperty('--sv-font-size', UI_SCALE_PX[uiScale] ?? '14px');
      if (typeof standaloneTopGap === 'number') r.style.setProperty('--standalone-top-gap', `${standaloneTopGap}px`);
      else r.style.removeProperty('--standalone-top-gap');
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? (oledBlack ? '#000000' : '#131722') : '#ffffff');
    };
    apply();
    const m = matchMedia('(prefers-color-scheme: dark)');
    m.addEventListener('change', apply);
    return () => m.removeEventListener('change', apply);
  }, [theme, oledBlack, upColor, downColor, accentColor, uiScale, uiDensity, standaloneTopGap]);
  return null;
}

function OfflineBanner() {
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  useEffect(() => {
    const on = () => setOffline(false);
    const off = () => setOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  if (!offline) return null;
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-down/15 px-3 py-1.5 text-xs text-fg">
      <span className="flex items-center gap-1.5">
        <WifiOff size={14} className="text-down" /> Offline — showing cached data
      </span>
      <button className="font-medium text-accent" onClick={() => stream.reconnect()}>
        Retry
      </button>
    </div>
  );
}

const NAV = [
  { to: '/', label: 'Markets', end: true },
  { to: '/chart', label: 'Supercharts' },
  { to: '/watchlist', label: 'Watchlists' },
  { to: '/screener', label: 'Screener' },
  { to: '/options', label: 'Options' },
  { to: '/heatmap', label: 'Heatmaps' },
  { to: '/calendar', label: 'Calendars' },
  { to: '/news', label: 'News' },
  { to: '/portfolio', label: 'Paper Trading' },
];

function DesktopHeader() {
  const nav = useNavigate();
  const theme = useSettings((s) => s.theme);
  const set = useSettings((s) => s.set);
  const alertCount = useAlerts((s) => s.alerts.filter((a) => a.active).length);
  const connected = useQuoteStore((s) => s.connected);
  const transport = useQuoteStore((s) => s.transport);
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
      <NavLink to="/" className="flex items-center gap-2 font-bold">
        <img src="/icon.svg" className="h-7 w-7" alt="" />
        <span className="hidden text-[17px] lg:inline">StonksView</span>
      </NavLink>
      <button
        className="flex h-8 w-56 items-center gap-2 rounded-full bg-panel2 px-3 text-muted hover:bg-hover"
        onClick={() => openSymbolSearch({ onSelect: (s) => nav(`/symbol/${encodeURIComponent(s)}`) })}
      >
        <Search size={16} /> <span className="text-sm">Search (Ctrl+K)</span>
      </button>
      <nav className="no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            className={({ isActive }) =>
              `whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors ${isActive ? 'bg-hover text-fg' : 'text-muted hover:text-fg'}`
            }
          >
            {n.label}
          </NavLink>
        ))}
      </nav>
      <span title={!connected ? 'Connecting to live data…' : transport === 'poll' ? 'Live data (refreshed every few seconds)' : transport === 'browser' ? 'Live data streaming from the sources in Settings' : 'Live data streaming'} className={`h-2 w-2 rounded-full ${connected ? 'bg-up' : 'bg-down animate-pulse'}`} />
      <NavLink to="/alerts" className="icon-btn relative" title="Alerts">
        <Bell size={18} />
        {alertCount > 0 && <span className="absolute -right-0.5 -top-0.5 rounded-full bg-accent px-1 text-[10px] text-white">{alertCount}</span>}
      </NavLink>
      <button className="icon-btn" title="Toggle theme" onClick={() => set({ theme: resolvedDark(theme) ? 'light' : 'dark' })}>
        {resolvedDark(theme) ? <Sun size={18} /> : <Moon size={18} />}
      </button>
      <NavLink to="/settings" className="icon-btn" title="Settings & account">
        <User size={18} />
      </NavLink>
    </header>
  );
}

export const MOBILE_TAB_META: Record<MobileTabId, { to: MobileTabId; label: string; icon: typeof List; end?: boolean }> = {
  '/': { to: '/', label: 'Watchlist', icon: List, end: true },
  '/markets': { to: '/markets', label: 'Markets', icon: Globe2 },
  '/chart': { to: '/chart', label: 'Chart', icon: CandlestickChart },
  '/screener': { to: '/screener', label: 'Screener', icon: SlidersHorizontal },
  '/options': { to: '/options', label: 'Options', icon: Layers },
  '/portfolio': { to: '/portfolio', label: 'Paper', icon: Wallet },
  '/alerts': { to: '/alerts', label: 'Alerts', icon: Bell },
  '/heatmap': { to: '/heatmap', label: 'Heatmap', icon: LayoutGrid },
  '/news': { to: '/news', label: 'News', icon: Newspaper },
  '/calendar': { to: '/calendar', label: 'Calendar', icon: CalendarDays },
};

/**
 * Tapping the tab you're already on scrolls its page back to the top, as in iOS apps. (iOS's own tap-the-status-
 * bar shortcut only scrolls the document, which never scrolls here.)
 */
function scrollMainToTop() {
  document.querySelectorAll<HTMLElement>('main .overflow-y-auto, main .overflow-auto').forEach((el) => {
    if (el.scrollTop > 0) el.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

function MobileTabs() {
  const loc = useLocation();
  const rawTabs = useSettings((s) => s.mobileTabs);
  const startTab = useSettings((s) => s.mobileStartTab);
  const alertCount = useAlerts((s) => s.alerts.filter((a) => a.active).length);
  const tabIds = cleanMobileTabs(rawTabs);
  const hasAlertsTab = tabIds.includes('/alerts');
  const isTabActive = (id: MobileTabId) => {
    if (id === '/') return loc.pathname === '/watchlist' || (loc.pathname === '/' && startTab === '/');
    return loc.pathname === id || loc.pathname.startsWith(`${id}/`) || (loc.pathname === '/' && startTab === id);
  };
  const anyMainActive = tabIds.some(isTabActive);
  const menuActive = loc.pathname === '/more' || (!anyMainActive && !loc.pathname.startsWith('/symbol/'));
  return (
    <nav className="pb-safe px-safe flex shrink-0 select-none border-t border-line bg-panel [-webkit-touch-callout:none]">
      {tabIds.map((id) => {
        const t = MOBILE_TAB_META[id];
        const active = isTabActive(id);
        const target = t.to === '/' ? '/watchlist' : t.to;
        const alreadyOnRoot = loc.pathname === '/' && startTab === id;
        const exactHere = alreadyOnRoot || loc.pathname === target;
        return (
          <NavLink
            key={t.to}
            to={target}
            onClick={(e) => {
              if (!active) return;
              if (exactHere) e.preventDefault();
              scrollMainToTop();
            }}
            className={`relative flex flex-1 flex-col items-center gap-0.5 pb-1 pt-2 text-[10px] font-medium ${active ? 'text-accent' : 'text-muted'}`}
          >
            <t.icon size={22} strokeWidth={1.75} />
            {t.label}
            {id === '/alerts' && alertCount > 0 && (
              <span className="absolute right-1/4 top-1 rounded-full bg-accent px-1 text-[9px] leading-tight text-white">{alertCount}</span>
            )}
          </NavLink>
        );
      })}
      <NavLink
        to="/more"
        onClick={(e) => {
          if (loc.pathname === '/more') {
            e.preventDefault();
            scrollMainToTop();
          }
        }}
        className={`relative flex flex-1 flex-col items-center gap-0.5 pb-1 pt-2 text-[10px] font-medium ${menuActive ? 'text-accent' : 'text-muted'}`}
      >
        <MenuIcon size={22} strokeWidth={1.75} />
        Menu
        {!hasAlertsTab && alertCount > 0 && (
          <span className="absolute right-1/4 top-1 rounded-full bg-accent px-1 text-[9px] leading-tight text-white">{alertCount}</span>
        )}
      </NavLink>
    </nav>
  );
}

function GlobalKeys() {
  const nav = useNavigate();
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openSymbolSearch({ onSelect: (s) => nav(`/symbol/${encodeURIComponent(s)}`) });
      }
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [nav]);
  return null;
}

/** Records the current page, and when the app was last left, so main.tsx can reopen it after iOS relaunches the app. */
function RouteMemory() {
  const loc = useLocation();
  const path = loc.pathname + loc.search;
  useEffect(() => logDiag('route'), [path]);
  useEffect(() => {
    const save = () => {
      try {
        localStorage.setItem('sv-last-route', JSON.stringify({ path, t: Date.now() }));
      } catch {
        /* storage unavailable or full */
      }
    };
    save();
    const onHide = () => document.visibilityState === 'hidden' && save();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', save);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', save);
    };
  }, [path]);
  return null;
}

/** A tapped push notification (public/sw.js) opens its page in the app that's already open. */
function NotificationTaps() {
  const nav = useNavigate();
  useEffect(() => {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    if (!sw) return;
    const fn = (e: MessageEvent) => {
      const path = e.data?.type === 'sv-open' ? e.data.path : null;
      if (typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')) nav(path);
    };
    sw.addEventListener('message', fn);
    return () => sw.removeEventListener('message', fn);
  }, [nav]);
  return null;
}

function MobileStartPage() {
  const start = useSettings((s) => s.mobileStartTab);
  switch (start) {
    case '/markets':
      return <MarketsPage />;
    case '/chart':
      return <ChartPage />;
    case '/screener':
      return <ScreenerPage />;
    case '/options':
      return <OptionsPage />;
    case '/portfolio':
      return <PortfolioPage />;
    case '/alerts':
      return <AlertsPage />;
    case '/heatmap':
      return <HeatmapPage />;
    case '/news':
      return <NewsPage />;
    case '/calendar':
      return <CalendarPage />;
    default:
      return <WatchlistPage />;
  }
}

function Shell() {
  const mobile = useIsMobile();
  const loc = useLocation();
  const hideTabsOnChart = useSettings((s) => s.hideTabsOnChart);
  const startTab = useSettings((s) => s.mobileStartTab);
  const onChart = loc.pathname === '/chart' || loc.pathname.startsWith('/chart/') || (loc.pathname === '/' && startTab === '/chart');
  const hideTabs = mobile && (loc.pathname.startsWith('/symbol/') || (hideTabsOnChart && onChart));
  const chartLandscape = useSettings((s) => s.chartLandscape);
  const landscape = mobile && onChart && chartLandscape !== 'off' ? chartLandscape : null;
  useEffect(() => setForcedLandscape(landscape), [landscape]);
  return (
    <div className="flex h-full flex-col overflow-hidden bg-panel">
      {!mobile && <DesktopHeader />}
      <OfflineBanner />
      <main className="px-safe relative min-h-0 flex-1 overflow-hidden">
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center">
              <Spinner />
            </div>
          }
        >
          <Routes>
            <Route path="/" element={mobile ? <MobileStartPage /> : <MarketsPage />} />
            <Route path="/watchlist" element={<WatchlistPage />} />
            <Route path="/markets" element={<MarketsPage />} />
            <Route path="/chart" element={<ChartPage />} />
            <Route path="/chart/:symbol" element={<ChartPage />} />
            <Route path="/symbol/:symbol" element={<SymbolPage />} />
            <Route path="/screener" element={<ScreenerPage />} />
            <Route path="/options" element={<OptionsPage />} />
            <Route path="/options/:symbol" element={<OptionsPage />} />
            <Route path="/heatmap" element={<HeatmapPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/news" element={<NewsPage />} />
            <Route path="/portfolio" element={<PortfolioPage />} />
            <Route path="/alerts" element={<AlertsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/more" element={<MorePage />} />
            <Route path="/guide/scripting" element={<ScriptingGuidePage />} />
            <Route path="/diag" element={<DiagPage />} />
            <Route path="*" element={<div className="p-8 text-center text-muted">Page not found</div>} />
          </Routes>
        </Suspense>
      </main>
      {mobile && !hideTabs && <MobileTabs />}
      {mobile && <EdgeSwipeBack />}
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeSync />
      <GlobalKeys />
      <NotificationTaps />
      <RouteMemory />
      <AlertEngine />
      <PaperEngine />
      <SyncManager />
      <Shell />
      <SymbolSearchHost />
      <AlertDialogHost />
      <IndicatorDialogsHost />
      <OrderTicketHost />
      <DynamicListDialogHost />
      <DialogHost />
      <Toasts />
    </BrowserRouter>
  );
}
