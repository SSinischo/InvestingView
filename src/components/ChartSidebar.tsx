import { useEffect, useState } from 'react';
import { secondaryMove, sessionState } from '../lib/session';
import { useNavigate } from 'react-router-dom';
import { Activity, Bell, Eye, EyeOff, Layers, List, Newspaper, StickyNote, Trash2, Wallet, X } from 'lucide-react';
import { useQuote } from '../lib/stream';
import { useAsync } from '../hooks/common';
import { fetchNews, fetchSpark } from '../lib/api';
import { changeClass, displaySymbol, fmtCompact, fmtNum, fmtPct, fmtPrice, fmtChange, isNum, timeAgo, typeLabel } from '../lib/format';
import { SymbolLogo } from './SymbolLogo';
import { Watchlist } from './Watchlist';
import { useAlerts, CONDITION_LABELS, type PriceAlert } from '../store/alerts';
import { openAlertDialog } from './AlertDialog';
import { useDrawings, type Drawing } from '../store/drawings';
import { TOOL_MAP } from './chart/drawingTools';
import { INDICATOR_MAP } from '../indicators/registry';
import type { ChartState } from '../store/charts';
import { contractMultiplier, usePaper, equityOf } from '../store/paper';
import { openOrderTicket } from './OrderTicket';
import { Tabs, Empty } from './ui';
import { TechnicalsSummaryCard } from './TechnicalsWidget';
import { NotesCard } from './symbol/NotesCard';

export type SidebarTab = 'watchlist' | 'alerts' | 'news' | 'notes' | 'objects' | 'trading';

export const SIDEBAR_TABS: { id: SidebarTab; icon: typeof List; label: string }[] = [
  { id: 'watchlist', icon: List, label: 'Watchlist & details' },
  { id: 'alerts', icon: Bell, label: 'Alerts' },
  { id: 'news', icon: Newspaper, label: 'News' },
  { id: 'notes', icon: StickyNote, label: 'Notes' },
  { id: 'objects', icon: Layers, label: 'Object tree' },
  { id: 'trading', icon: Wallet, label: 'Paper trading' },
];

const EMPTY_DRAWINGS: Drawing[] = [];

export function ChartSidebar({ tab, chart, onSymbol, onChange }: { tab: SidebarTab; chart: ChartState; onSymbol: (s: string) => void; onChange: (p: Partial<ChartState>) => void }) {
  const [split, setSplit] = useState(0.55);
  const cleanupRef = useState<{ fn: (() => void) | null }>(() => ({ fn: null }))[0];
  useEffect(() => () => cleanupRef.fn?.(), [cleanupRef]);
  if (tab === 'watchlist')
    return (
      <div className="flex h-full flex-col">
        <div style={{ height: `${split * 100}%` }} className="min-h-[120px]">
          <Watchlist activeSymbol={chart.symbol} onOpen={onSymbol} />
        </div>
        <div
          className="h-1.5 shrink-0 cursor-row-resize border-y border-line bg-panel2 hover:bg-accent/30"
          onPointerDown={(e) => {
            cleanupRef.fn?.();
            const parent = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
            const move = (ev: PointerEvent) => setSplit(Math.min(0.85, Math.max(0.15, (ev.clientY - parent.top) / parent.height)));
            const up = () => {
              window.removeEventListener('pointermove', move);
              window.removeEventListener('pointerup', up);
              window.removeEventListener('pointercancel', up);
              cleanupRef.fn = null;
            };
            cleanupRef.fn = up;
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            window.addEventListener('pointercancel', up);
          }}
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <SymbolDetails symbol={chart.symbol} />
        </div>
      </div>
    );
  if (tab === 'alerts') return <AlertsPanel symbol={chart.symbol} />;
  if (tab === 'news') return <NewsPanel symbols={[chart.symbol]} />;
  if (tab === 'notes')
    return (
      <div className="h-full overflow-y-auto p-3">
        <NotesCard symbol={chart.symbol} compact />
      </div>
    );
  if (tab === 'objects') return <ObjectTree chart={chart} onChange={onChange} />;
  return <TradingPanel symbol={chart.symbol} onSymbol={onSymbol} />;
}

export function SymbolDetails({ symbol }: { symbol: string }) {
  const q = useQuote(symbol);
  const nav = useNavigate();
  const perf = useAsync(() => fetchSpark([symbol], '1y', '1d'), [symbol], 300_000);
  const spark = perf.data?.[symbol];
  const perfAt = (days: number | 'ytd') => {
    if (!spark?.c.length || !q?.price) return undefined;
    const latestT = spark.t[spark.t.length - 1] ?? Date.now() / 1000;
    const target = days === 'ytd' ? Date.UTC(new Date(latestT * 1000).getUTCFullYear(), 0, 1) / 1000 : Date.now() / 1000 - days * 86400;
    let i = spark.t.findIndex((t) => t >= target);
    if (i < 0) return undefined;
    if (days === 'ytd' && i > 0) i -= 1;
    return ((q.price - spark.c[i]) / spark.c[i]) * 100;
  };
  if (!q) return <div className="p-4 text-sm text-muted">Loading…</div>;
  const ext = secondaryMove(q);
  const range = (lo?: number, hi?: number, v?: number) =>
    isNum(lo) && isNum(hi) && isNum(v) && hi > lo ? (
      <div className="mt-1">
        <div className="relative h-1 rounded bg-line">
          <div className="absolute -top-1 h-3 w-1 -translate-x-1/2 rounded-full bg-fg" style={{ left: `${Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100))}%` }} />
        </div>
        <div className="tabular mt-1 flex justify-between text-[11px] text-muted">
          <span>{fmtPrice(lo, q.priceHint)}</span>
          <span>{fmtPrice(hi, q.priceHint)}</span>
        </div>
      </div>
    ) : null;
  return (
    <div className="space-y-3 p-3 text-[13px]">
      <button className="flex items-center gap-2 text-left" onClick={() => nav(`/symbol/${encodeURIComponent(symbol)}`)}>
        <SymbolLogo symbol={symbol} size={28} />
        <div>
          <div className="font-semibold">{displaySymbol(symbol)}</div>
          <div className="text-xs text-muted">
            {q.name} · {q.exchangeName} · {typeLabel(q.type)}
          </div>
        </div>
      </button>
      <div>
        <span className="tabular text-2xl font-semibold">{fmtPrice(q.price, q.priceHint)}</span>
        <span className="ml-1 text-xs text-muted">{q.currency}</span>
        <span className={`tabular ml-2 ${changeClass(q.change)}`}>
          {fmtChange(q.change, q.priceHint, q.price)} ({fmtPct(q.changePercent)})
        </span>
        <div className="mt-0.5 text-[11px] text-muted">
          {(() => {
            const st = sessionState(q);
            return <span className={st.tone === 'up' ? 'text-up' : st.tone === 'pre' ? 'text-[#ff9800]' : st.tone === 'accent' ? 'text-accent' : ''}>● {st.label}</span>;
          })()}
          {q.delay ? ` · Delayed ${q.delay} min` : ' · Real-time'}
        </div>
        {ext && (
          <div className="tabular mt-1 text-xs">
            <span className="text-muted">{ext.label}:</span> {fmtPrice(ext.price, q.priceHint)} <span className={changeClass(ext.change)}>{fmtChange(ext.change, q.priceHint, ext.price)} ({fmtPct(ext.pct)})</span>
          </div>
        )}
      </div>
      <div>
        <div className="text-xs text-muted">Day's range</div>
        {range(q.low, q.high, q.price)}
      </div>
      <div>
        <div className="text-xs text-muted">52-week range</div>
        {range(q.fiftyTwoWeekLow, q.fiftyTwoWeekHigh, q.price)}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
        {[
          ['Volume', fmtCompact(q.volume)],
          ['Avg volume', fmtCompact(q.avgVolume)],
          ['Market cap', fmtCompact(q.marketCap)],
          ['Div yield', isNum(q.dividendYield) ? fmtPct(q.dividendYield, 2, false) : '—'],
          ['P/E (TTM)', fmtNum(q.pe)],
          ['Fwd P/E', fmtNum(q.forwardPe)],
          ['Open', fmtPrice(q.open, q.priceHint)],
          ['Prev close', fmtPrice(q.prevClose, q.priceHint)],
          ['EPS (TTM)', fmtNum(q.eps)],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2">
            <span className="text-muted">{k}</span>
            <span className="tabular">{v}</span>
          </div>
        ))}
      </div>
      <div>
        <div className="mb-1 text-xs text-muted">Technicals</div>
        <TechnicalsSummaryCard symbol={symbol} onDetails={() => nav(`/symbol/${encodeURIComponent(symbol)}`)} />
      </div>
      <div>
        <div className="mb-1 text-xs text-muted">Performance</div>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              ['1W', 7],
              ['1M', 30],
              ['3M', 91],
              ['6M', 182],
              ['YTD', 'ytd'],
              ['1Y', 365],
            ] as const
          ).map(([l, d]) => {
            const v = perfAt(d);
            return (
              <div key={l} className={`rounded px-2 py-1 text-center ${!isNum(v) ? 'bg-panel2' : v >= 0 ? 'bg-up/15' : 'bg-down/15'}`}>
                <div className={`tabular text-xs font-semibold ${changeClass(v)}`}>{fmtPct(v)}</div>
                <div className="text-[10px] text-muted">{l}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** How far the live price is from an alert's trigger level (price-level conditions only). */
function alertDistance(a: PriceAlert, price?: number): string | null {
  if (!isNum(price) || !price) return null;
  if (['pct_up', 'pct_down', 'volume_above'].includes(a.condition)) return null;
  const levels = a.value2 !== undefined ? [a.value, a.value2] : [a.value];
  const nearest = levels.reduce((b, l) => (Math.abs(l - price) < Math.abs(b - price) ? l : b), levels[0]);
  const pct = ((nearest - price) / price) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(Math.abs(pct) < 1 ? 2 : 1)}% away`;
}

function AlertRow({ a }: { a: PriceAlert }) {
  const { update, remove } = useAlerts.getState();
  const q = useQuote(a.symbol);
  const dist = a.active ? alertDistance(a, q?.price) : null;
  // A one-shot alert that fired switches itself off: say so instead of looking manually paused.
  const fired = !a.active && a.trigger === 'once' && !!a.triggeredAt;
  const fmtV = (x: number) => (a.condition === 'volume_above' ? fmtCompact(x) : a.condition.startsWith('pct') ? `${x}%` : fmtPrice(x, q?.priceHint));
  return (
    <div className={`group flex items-center gap-2.5 border-b border-line px-3 py-2 text-[13px] ${a.active ? '' : 'opacity-60'}`}>
      <SymbolLogo symbol={a.symbol} size={26} />
      <button className="min-w-0 flex-1 text-left" onClick={() => openAlertDialog({ symbol: a.symbol, editId: a.id })}>
        <div className="flex items-baseline gap-1.5">
          <span className="font-semibold">{displaySymbol(a.symbol)}</span>
          <span className="tabular text-xs text-muted">{fmtPrice(q?.price, q?.priceHint)}</span>
          {dist && <span className="tabular text-[11px] text-accent">{dist}</span>}
        </div>
        <div className="truncate text-xs text-muted">
          {CONDITION_LABELS[a.condition]} {fmtV(a.value)}
          {a.value2 !== undefined ? ` – ${fmtV(a.value2)}` : ''} · {a.trigger === 'once' ? 'Once' : 'Every time'}
          {a.message ? ` · ${a.message}` : ''}
        </div>
      </button>
      <button
        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${a.active ? 'bg-up/15 text-up' : fired ? 'bg-accent/15 text-accent' : 'bg-panel2 text-muted'}`}
        title={a.active ? 'Active — tap to pause' : fired ? `Triggered ${timeAgo(a.triggeredAt!)} — tap to re-arm` : 'Paused — tap to resume'}
        onClick={() => update(a.id, a.active ? { active: false } : { active: true, triggeredAt: undefined })}
      >
        {a.active ? 'Active' : fired ? 'Triggered' : 'Paused'}
      </button>
      <button className="icon-btn h-8 w-8 shrink-0 text-muted md:opacity-60 md:group-hover:opacity-100" aria-label="Delete alert" title="Delete alert" onClick={() => remove(a.id)}>
        <Trash2 size={15} />
      </button>
    </div>
  );
}

export function AlertsPanel({ symbol, hideHeader, view }: { symbol?: string; hideHeader?: boolean; view?: 'alerts' | 'log' }) {
  const { alerts, log, clearLog } = useAlerts();
  const nav = useNavigate();
  const [internalTab, setInternalTab] = useState<'alerts' | 'log'>('alerts');
  const tab = view ?? internalTab;
  const sorted = [...alerts].sort((x, y) => Number(y.active) - Number(x.active) || x.symbol.localeCompare(y.symbol));
  return (
    <div className="flex h-full flex-col">
      {!hideHeader && (
        <div className="flex items-center justify-between px-3 py-2">
          <span className="font-semibold">Alerts</span>
          <button className="btn-outline h-7 text-xs" onClick={() => openAlertDialog({ symbol: symbol ?? 'AAPL' })}>
            + Create
          </button>
        </div>
      )}
      {!view && <Tabs className="px-1" value={tab} onChange={setInternalTab} tabs={[{ id: 'alerts', label: `Alerts (${alerts.length})` }, { id: 'log', label: `Log (${log.length})` }]} />}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'alerts' &&
          (alerts.length ? (
            sorted.map((a) => <AlertRow key={a.id} a={a} />)
          ) : (
            <Empty>No alerts yet. Create one from any chart, symbol page or watchlist row — there is no limit.</Empty>
          ))}
        {tab === 'log' && (
          <>
            {log.length > 0 && (
              <button className="m-2 text-xs text-accent" onClick={clearLog}>
                Clear log
              </button>
            )}
            {log.map((l) => (
              <button key={l.id} className="block w-full border-b border-line px-3 py-2 text-left text-[13px] hover:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(l.symbol)}`)}>
                <div className="flex justify-between">
                  <span className="font-medium">{displaySymbol(l.symbol)}</span>
                  <span className="text-xs text-muted">{timeAgo(l.time)}</span>
                </div>
                <div className="text-xs text-muted">
                  {l.message} @ {fmtPrice(l.price)}
                </div>
              </button>
            ))}
            {!log.length && <Empty>No alerts have fired yet.</Empty>}
          </>
        )}
      </div>
    </div>
  );
}

export function NewsPanel({ symbols }: { symbols: string[] }) {
  const news = useAsync(() => fetchNews({ symbols, count: 30 }), [symbols.join(',')], 120_000);
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-3 py-2 font-semibold">News</div>
      {news.loading && !news.data && <div className="px-3 text-sm text-muted">Loading…</div>}
      {news.data?.map((n) => (
        <a key={n.id} href={n.link} target="_blank" rel="noreferrer" className="flex gap-2 border-b border-line px-3 py-2 hover:bg-hover">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] text-muted">
              {n.publisher} · {timeAgo(n.time)}
            </div>
            <div className="line-clamp-3 text-[13px] font-medium">{n.title}</div>
          </div>
          {n.thumbnail && <img src={n.thumbnail} alt="" className="h-14 w-14 shrink-0 rounded object-cover" loading="lazy" />}
        </a>
      ))}
      {news.data && !news.data.length && <Empty>No news found.</Empty>}
    </div>
  );
}

function ObjectTree({ chart, onChange }: { chart: ChartState; onChange: (p: Partial<ChartState>) => void }) {
  const drawings = useDrawings((s) => s.bySymbol[chart.symbol] ?? EMPTY_DRAWINGS);
  const { update, remove } = useDrawings.getState();
  return (
    <div className="h-full overflow-y-auto text-[13px]">
      <div className="px-3 py-2 font-semibold">Object tree</div>
      <div className="px-3 pb-1 text-xs font-semibold uppercase text-muted">Indicators ({chart.indicators.length})</div>
      {chart.indicators.map((i) => (
        <div key={i.id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-hover">
          <Activity size={14} className="text-muted" />
          <span className="flex-1">{INDICATOR_MAP[i.type]?.name ?? String(i.inputs.name ?? 'Script')}</span>
          <button className="icon-btn h-6" onClick={() => onChange({ indicators: chart.indicators.map((x) => (x.id === i.id ? { ...x, visible: !x.visible } : x)) })}>
            {i.visible ? <Eye size={14} /> : <EyeOff size={14} />}
          </button>
          <button className="icon-btn h-6" onClick={() => onChange({ indicators: chart.indicators.filter((x) => x.id !== i.id) })}>
            <X size={14} />
          </button>
        </div>
      ))}
      <div className="px-3 pb-1 pt-3 text-xs font-semibold uppercase text-muted">Drawings ({drawings.length})</div>
      {drawings.map((d) => {
        const def = TOOL_MAP[d.type];
        return (
          <div key={d.id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-hover">
            {def && <def.icon size={14} style={{ color: d.style.color }} />}
            <span className="flex-1">{def?.label ?? d.type}</span>
            <button className="icon-btn h-6" onClick={() => update(chart.symbol, d.id, { hidden: !d.hidden })}>
              {d.hidden ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
            <button className="icon-btn h-6" onClick={() => remove(chart.symbol, d.id)}>
              <X size={14} />
            </button>
          </div>
        );
      })}
      {!drawings.length && <div className="px-3 text-xs text-muted">No drawings on {displaySymbol(chart.symbol)}</div>}
    </div>
  );
}

function TradingPanel({ symbol, onSymbol }: { symbol: string; onSymbol: (s: string) => void }) {
  const paper = usePaper();
  const positions = Object.values(paper.positions);
  const open = paper.orders.filter((o) => o.status === 'open');
  const nav = useNavigate();
  const equity = equityOf(paper);
  return (
    <div className="h-full overflow-y-auto text-[13px]">
      <div className="flex items-center justify-between px-3 py-2">
        <span className="font-semibold">Paper trading</span>
        <button className="text-xs text-accent" onClick={() => nav('/portfolio')}>
          Open account →
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2 px-3 pb-2">
        <div className="rounded bg-panel2 p-2">
          <div className="text-[11px] text-muted">Equity</div>
          <div className="tabular font-semibold">${fmtNum(equity)}</div>
        </div>
        <div className="rounded bg-panel2 p-2">
          <div className="text-[11px] text-muted">Total P&L</div>
          <div className={`tabular font-semibold ${changeClass(equity - paper.startingCash)}`}>{fmtNum(equity - paper.startingCash)}</div>
        </div>
      </div>
      <div className="flex gap-2 px-3 pb-2">
        <button className="btn-primary flex-1" onClick={() => openOrderTicket({ symbol, side: 'buy' })}>
          Buy {displaySymbol(symbol)}
        </button>
        <button className="btn flex-1 bg-down text-white" onClick={() => openOrderTicket({ symbol, side: 'sell' })}>
          Sell
        </button>
      </div>
      <div className="px-3 pb-1 pt-2 text-xs font-semibold uppercase text-muted">Positions</div>
      {positions.map((p) => (
        <PositionRow key={p.symbol} symbol={p.symbol} qty={p.qty} avg={p.avgPrice} onClick={() => onSymbol(p.symbol)} onClose={() => paper.closePosition(p.symbol)} />
      ))}
      {!positions.length && <div className="px-3 text-xs text-muted">No open positions</div>}
      <div className="px-3 pb-1 pt-3 text-xs font-semibold uppercase text-muted">Working orders</div>
      {open.map((o) => (
        <div key={o.id} className="flex items-center gap-2 px-3 py-1.5">
          <span className={o.side === 'buy' ? 'text-accent' : 'text-down'}>{o.side.toUpperCase()}</span>
          <span className="flex-1">
            {o.qty} {displaySymbol(o.symbol)} {o.type.replace('_', ' ')} @ {fmtPrice(o.limitPrice ?? o.stopPrice)}
          </span>
          <button className="icon-btn h-6" onClick={() => paper.cancelOrder(o.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
      {!open.length && <div className="px-3 text-xs text-muted">No working orders</div>}
    </div>
  );
}

function PositionRow({ symbol, qty, avg, onClick, onClose }: { symbol: string; qty: number; avg: number; onClick: () => void; onClose: () => void }) {
  const q = useQuote(symbol);
  const pnl = q?.price ? (q.price - avg) * qty * contractMultiplier(symbol) : 0;
  return (
    <div className="flex items-center gap-2 px-3 py-1.5 hover:bg-hover">
      <button className="flex flex-1 items-center gap-2 text-left" onClick={onClick}>
        <SymbolLogo symbol={symbol} size={18} />
        <span className="font-medium">{displaySymbol(symbol)}</span>
        <span className="text-muted">
          {qty} @ {fmtPrice(avg)}
        </span>
      </button>
      <span className={`tabular ${changeClass(pnl)}`}>{fmtNum(pnl)}</span>
      <button className="icon-btn h-6" title="Close position" onClick={onClose}>
        <X size={14} />
      </button>
    </div>
  );
}
