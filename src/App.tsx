import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  CandlestickChart,
  Globe2,
  List,
  Menu as MenuIcon,
  Moon,
  Search,
  SlidersHorizontal,
  Sun,
  User,
} from 'lucide-react';
import { Toasts, DialogHost, Spinner } from './components/ui';
import { SymbolSearchHost, openSymbolSearch } from './components/SymbolSearch';
import { AlertDialogHost, AlertEngine } from './components/AlertDialog';
import { useIsMobile } from './hooks/common';
import { resolvedDark, useSettings } from './store/settings';
import { useAlerts } from './store/alerts';
import { useQuoteStore } from './lib/stream';
import { SyncManager } from './store/sync';
import { PaperEngine } from './store/paper';
import { IndicatorDialogsHost } from './components/chart/IndicatorDialogs';
import { OrderTicketHost } from './components/OrderTicket';
import { DynamicListDialogHost } from './components/DynamicListDialog';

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
const ScriptingGuidePage = lazy(() => import('./pages/ScriptingGuidePage'));

function ThemeSync() {
  const theme = useSettings((s) => s.theme);
  useEffect(() => {
    const apply = () => {
      const dark = resolvedDark(theme);
      document.documentElement.classList.toggle('dark', dark);
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#131722' : '#ffffff');
    };
    apply();
    const m = matchMedia('(prefers-color-scheme: dark)');
    m.addEventListener('change', apply);
    return () => m.removeEventListener('change', apply);
  }, [theme]);
  return null;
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

const TABS = [
  { to: '/', label: 'Watchlist', icon: List, end: true },
  { to: '/markets', label: 'Markets', icon: Globe2 },
  { to: '/chart', label: 'Chart', icon: CandlestickChart },
  { to: '/screener', label: 'Screener', icon: SlidersHorizontal },
  { to: '/more', label: 'Menu', icon: MenuIcon },
];

function MobileTabs() {
  return (
    <nav className="pb-safe flex shrink-0 select-none border-t border-line bg-panel [-webkit-touch-callout:none]">
      {TABS.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end={t.end}
          className={({ isActive }) => `flex flex-1 flex-col items-center gap-0.5 pb-1 pt-2 text-[10px] font-medium ${isActive ? 'text-accent' : 'text-muted'}`}
        >
          <t.icon size={22} strokeWidth={1.75} />
          {t.label}
        </NavLink>
      ))}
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

function Shell() {
  const mobile = useIsMobile();
  const loc = useLocation();
  // The full-screen chart hides the tab bar on mobile for maximum space? Keep tabs for quick nav except on symbol pages.
  const hideTabs = mobile && loc.pathname.startsWith('/symbol/');
  return (
    <div className="flex h-full flex-col overflow-hidden bg-panel">
      {!mobile && <DesktopHeader />}
      <main className="relative min-h-0 flex-1 overflow-hidden">
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center">
              <Spinner />
            </div>
          }
        >
          <Routes>
            <Route path="/" element={mobile ? <WatchlistPage /> : <MarketsPage />} />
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
            <Route path="*" element={<div className="p-8 text-center text-muted">Page not found</div>} />
          </Routes>
        </Suspense>
      </main>
      {mobile && !hideTabs && <MobileTabs />}
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeSync />
      <GlobalKeys />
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
