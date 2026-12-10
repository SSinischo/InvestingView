import { Link } from 'react-router-dom';
import { Bell, CalendarDays, CandlestickChart, LayoutGrid, List, Moon, Newspaper, Settings, Sun, Wallet, Globe2, SlidersHorizontal } from 'lucide-react';
import { resolvedDark, useSettings } from '../store/settings';
import { useAuth } from '../store/sync';
import { useAlerts } from '../store/alerts';

const ITEMS = [
  { to: '/watchlist', label: 'Watchlists', icon: List },
  { to: '/markets', label: 'Markets', icon: Globe2 },
  { to: '/chart', label: 'Supercharts', icon: CandlestickChart },
  { to: '/screener', label: 'Screener', icon: SlidersHorizontal },
  { to: '/heatmap', label: 'Heatmaps', icon: LayoutGrid },
  { to: '/calendar', label: 'Calendars', icon: CalendarDays },
  { to: '/news', label: 'News', icon: Newspaper },
  { to: '/portfolio', label: 'Paper trading', icon: Wallet },
  { to: '/alerts', label: 'Alerts', icon: Bell },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export default function MorePage() {
  const theme = useSettings((s) => s.theme);
  const set = useSettings((s) => s.set);
  const user = useAuth((s) => s.user);
  const alerts = useAlerts((s) => s.alerts.filter((a) => a.active).length);
  const dark = resolvedDark(theme);
  return (
    <div className="h-full overflow-y-auto">
      <div className="pt-safe mx-auto max-w-xl p-4">
        <div className="mb-4 flex items-center gap-3">
          <img src="/icon.svg" className="h-10 w-10" alt="" />
          <div className="flex-1">
            <div className="text-lg font-bold">StockView</div>
            <div className="text-xs text-muted">{user ? `Signed in as ${user.username} · syncing` : 'Not signed in · data saved on this device'}</div>
          </div>
          <button className="icon-btn h-10 w-10" onClick={() => set({ theme: dark ? 'light' : 'dark' })}>
            {dark ? <Sun size={20} /> : <Moon size={20} />}
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {ITEMS.map((it) => (
            <Link key={it.to} to={it.to} className="relative flex flex-col items-center gap-2 rounded-xl border border-line bg-panel p-4 text-center text-[13px] active:bg-hover">
              <it.icon size={24} className="text-accent" />
              {it.label}
              {it.to === '/alerts' && alerts > 0 && <span className="absolute right-2 top-2 rounded-full bg-accent px-1.5 text-[10px] text-white">{alerts}</span>}
            </Link>
          ))}
        </div>
        <p className="mt-6 text-center text-xs text-muted">Tip: install StockView to your home screen from your browser’s share menu for a full-screen app experience.</p>
      </div>
    </div>
  );
}
