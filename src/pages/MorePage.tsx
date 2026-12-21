import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, Code2, Layers, CalendarDays, CandlestickChart, ChevronRight, LayoutGrid, List, Moon, Newspaper, Settings, StickyNote, Sun, Wallet, Globe2, SlidersHorizontal, UserRound } from 'lucide-react';
import { resolvedDark, useSettings } from '../store/settings';
import { isStandalone } from '../hooks/common';
import { useAuth } from '../store/sync';
import { useAlerts } from '../store/alerts';
import { equityOf, usePaper } from '../store/paper';
import { useNotes } from '../store/notes';
import { useQuotesMap, useQuoteStore, useSubscribe } from '../lib/stream';
import { getRecent } from '../components/SymbolSearch';
import { SymbolLogo } from '../components/SymbolLogo';
import { changeClass, displaySymbol, fmtPct, fmtPrice, timeAgo } from '../lib/format';

const ITEMS = [
  { to: '/watchlist', label: 'Watchlists', icon: List },
  { to: '/markets', label: 'Markets', icon: Globe2 },
  { to: '/chart', label: 'Supercharts', icon: CandlestickChart },
  { to: '/screener', label: 'Screener', icon: SlidersHorizontal },
  { to: '/options', label: 'Options', icon: Layers },
  { to: '/heatmap', label: 'Heatmaps', icon: LayoutGrid },
  { to: '/calendar', label: 'Calendars', icon: CalendarDays },
  { to: '/news', label: 'News', icon: Newspaper },
  { to: '/portfolio', label: 'Paper trading', icon: Wallet },
  { to: '/alerts', label: 'Alerts', icon: Bell },
  { to: '/guide/scripting', label: 'Scripts guide', icon: Code2 },
  { to: '/settings', label: 'Settings', icon: Settings },
];

const usd = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

function Heading({ children, to, action }: { children: ReactNode; to?: string; action?: string }) {
  return (
    <div className="mb-1.5 mt-5 flex items-center justify-between px-1">
      <h2 className="text-[13px] font-semibold uppercase tracking-wide text-muted">{children}</h2>
      {to && (
        <Link to={to} className="text-xs text-accent">
          {action ?? 'See all'}
        </Link>
      )}
    </div>
  );
}

function PaperSummary() {
  const positions = usePaper((s) => s.positions);
  const cash = usePaper((s) => s.cash);
  const start = usePaper((s) => s.startingCash);
  const syms = useMemo(() => Object.keys(positions), [positions]);
  useSubscribe(syms, 'background'); // keep position prices live so equity updates
  useQuoteStore((s) => s.quotes); // subscribe reactively so equity & P&L re-render on live ticks
  const equity = equityOf({ cash, positions });
  const pnl = equity - start;
  return (
    <Link to="/portfolio" className="flex items-center gap-3 rounded-xl border border-line bg-panel px-3 py-2.5 active:bg-hover">
      <Wallet size={20} className="shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <div className="text-[13px] text-muted">Paper account</div>
        <div className="tabular text-[15px] font-semibold">{usd(equity)}</div>
      </div>
      <div className="text-right">
        <div className={`tabular text-[13px] font-medium ${changeClass(pnl)}`}>
          {pnl >= 0 ? '+' : '−'}
          {usd(Math.abs(pnl))} ({fmtPct((pnl / start) * 100)})
        </div>
        <div className="text-[11px] text-muted">
          {syms.length} position{syms.length === 1 ? '' : 's'}
        </div>
      </div>
      <ChevronRight size={16} className="shrink-0 text-muted" />
    </Link>
  );
}

function RecentSymbols() {
  const [recent] = useState(() => getRecent().slice(0, 8));
  const quotes = useQuotesMap(useMemo(() => recent.map((r) => r.symbol), [recent]));
  const nav = useNavigate();
  if (!recent.length) return null;
  return (
    <>
      <Heading>Recently viewed</Heading>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {recent.map((r) => {
          const q = quotes[r.symbol];
          return (
            <button key={r.symbol} className="flex w-[118px] shrink-0 flex-col gap-1 rounded-xl border border-line bg-panel p-2.5 text-left active:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(r.symbol)}`)}>
              <div className="flex items-center gap-1.5">
                <SymbolLogo symbol={r.symbol} size={20} />
                <span className="truncate text-[13px] font-semibold">{displaySymbol(r.symbol)}</span>
              </div>
              <div className="tabular text-[13px]">{q ? fmtPrice(q.price, q.priceHint) : '—'}</div>
              <div className={`tabular text-xs ${changeClass(q?.changePercent)}`}>{q ? fmtPct(q.changePercent) : ' '}</div>
            </button>
          );
        })}
      </div>
    </>
  );
}

function NotesList() {
  const notes = useNotes((s) => s.notes);
  const nav = useNavigate();
  const list = Object.entries(notes)
    .filter(([, n]) => n.text.trim())
    .sort((a, b) => b[1].updated - a[1].updated);
  if (!list.length) return null;
  return (
    <>
      <Heading>My notes</Heading>
      <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
        {list.slice(0, 6).map(([sym, n]) => (
          <button key={sym} className="flex w-full items-start gap-2.5 px-3 py-2 text-left active:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(sym)}`)}>
            <SymbolLogo symbol={sym} size={22} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-semibold">{displaySymbol(sym)}</span>
                <span className="shrink-0 text-[11px] text-muted">{timeAgo(n.updated)}</span>
              </div>
              <div className="line-clamp-2 text-xs text-muted">{n.text}</div>
            </div>
          </button>
        ))}
      </div>
    </>
  );
}

export default function MorePage() {
  const theme = useSettings((s) => s.theme);
  const set = useSettings((s) => s.set);
  const user = useAuth((s) => s.user);
  const alerts = useAlerts((s) => s.alerts.filter((a) => a.active).length);
  const noteCount = useNotes((s) => Object.values(s.notes).filter((n) => n.text.trim()).length);
  const dark = resolvedDark(theme);
  return (
    <div className="flex h-full flex-col">
      <div className="pt-safe shrink-0 border-b border-line bg-panel">
        <div className="mx-auto flex max-w-xl items-center gap-3 px-4 py-2">
          <img src="/icon.svg" className="h-8 w-8" alt="" />
          <div className="min-w-0 flex-1">
            <div className="text-[17px] font-bold leading-tight">StonksView</div>
            <div className="truncate text-xs text-muted">{user ? `Signed in as ${user.username} · synced` : 'Saved on this device only'}</div>
          </div>
          <button className="icon-btn h-10 w-10" title={dark ? 'Light theme' : 'Dark theme'} onClick={() => set({ theme: dark ? 'light' : 'dark' })}>
            {dark ? <Sun size={20} /> : <Moon size={20} />}
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-xl px-4 pb-6 pt-3">
          {!user && (
            <Link to="/settings" className="flex items-center gap-2.5 rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-[13px] active:bg-hover">
              <UserRound size={18} className="shrink-0 text-accent" />
              <span className="flex-1">Sign in to sync watchlists, alerts, charts and notes across devices</span>
              <ChevronRight size={16} className="shrink-0 text-muted" />
            </Link>
          )}
          <div className={`${!user ? 'mt-3' : ''} grid grid-cols-4 gap-2`}>
            {ITEMS.map((it) => (
              <Link key={it.to} to={it.to} className="relative flex flex-col items-center gap-1.5 rounded-xl border border-line bg-panel px-1 py-3 text-center text-[11.5px] leading-tight active:bg-hover">
                <it.icon size={21} className="text-accent" />
                {it.label}
                {it.to === '/alerts' && alerts > 0 && <span className="absolute right-1.5 top-1.5 rounded-full bg-accent px-1.5 text-[10px] text-white">{alerts}</span>}
              </Link>
            ))}
          </div>
          <div className="mt-3">
            <PaperSummary />
          </div>
          <RecentSymbols />
          <NotesList />
          {noteCount === 0 && (
            <p className="mt-4 flex items-center gap-1.5 px-1 text-xs text-muted">
              <StickyNote size={13} /> Add notes to any symbol from its overview; they show up here.
            </p>
          )}
          {!isStandalone() && (
            <p className="mt-6 text-center text-xs text-muted">Tip: add StonksView to your home screen from the browser’s share menu for a full-screen app.</p>
          )}
        </div>
      </div>
    </div>
  );
}
