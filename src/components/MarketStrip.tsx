import { memo, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, EyeOff, LineChart, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { useQuoteStore, useSubscribe, visibleRef } from '../lib/stream';
import { unroll } from '../lib/session';
import { changeClass, displaySymbol, fmtPct, fmtPrice } from '../lib/format';
import { symbolName } from '../lib/symbols';
import { Sparkline } from './Sparkline';
import { Menu, Modal, useMenu, useToasts } from './ui';
import { openSymbolSearch } from './SymbolSearch';
import { DEFAULT_MARKET_STRIP, useSettings } from '../store/settings';

export const INDEX_STRIP = DEFAULT_MARKET_STRIP;
const NAMES: Record<string, string> = {
  '^GSPC': 'S&P 500',
  '^IXIC': 'Nasdaq',
  '^DJI': 'Dow 30',
  '^RUT': 'Russell 2000',
  '^VIX': 'VIX',
  'ES=F': 'S&P Futures',
  'NQ=F': 'Nasdaq Futures',
  'YM=F': 'Dow Futures',
  'RTY=F': 'Russell Futures',
  'CL=F': 'Crude Oil',
  'GC=F': 'Gold',
  'SI=F': 'Silver',
  'BTC-USD': 'Bitcoin',
  'ETH-USD': 'Ethereum',
  '^TNX': '10-Yr Yield',
  'EURUSD=X': 'EUR/USD',
};

/** Quick-add picks offered in the editor (anything else comes from symbol search). */
const SUGGESTIONS = [
  'SPY', 'QQQ', 'DIA', 'IWM', '^GSPC', '^IXIC', '^DJI', '^NDX', '^RUT', '^VIX',
  'ES=F', 'NQ=F', 'YM=F', 'RTY=F', 'CL=F', 'GC=F', 'SI=F', 'BTC-USD', 'ETH-USD', '^TNX', 'DX-Y.NYB', 'EURUSD=X',
];

const cardName = (symbol: string) => NAMES[symbol] ?? displaySymbol(symbol);

/** The user's strip, in order. An empty list stays empty (the strip then offers an "Add" card). */
export const useStripSymbols = () => useSettings((s) => s.marketStripSymbols) ?? INDEX_STRIP;
const setStrip = (list: string[]) => useSettings.getState().set({ marketStripSymbols: [...new Set(list)] });
const currentStrip = () => useSettings.getState().marketStripSymbols ?? INDEX_STRIP;
const addToStrip = (sym: string) => setStrip([...currentStrip(), sym]);
const removeFromStrip = (sym: string) => setStrip(currentStrip().filter((x) => x !== sym));
const moveInStrip = (sym: string, by: number) => {
  const list = [...currentStrip()];
  const i = list.indexOf(sym);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  setStrip(list);
};
/** Hide the whole strip (Watchlist and Markets); the toast's tap and Settings bring it back. */
export const hideStrip = () => {
  useSettings.getState().set({ showMarketStrip: false });
  useToasts.getState().push(
    { title: 'Market strip hidden', body: 'Tap to undo, or turn it back on in Settings › Mobile & layout.', onClick: () => useSettings.getState().set({ showMarketStrip: true }) },
    7000,
  );
};
const searchAndAdd = () =>
  openSymbolSearch({
    title: 'Add to market strip',
    onSelect: (sym) => {
      if (!currentStrip().includes(sym)) addToStrip(sym);
    },
  });

/** Horizontally scrolling cards for major markets (Yahoo Finance app style). */
export function MarketStrip({ symbols, compact = false }: { symbols?: string[]; compact?: boolean }) {
  const show = useSettings((s) => s.showMarketStrip);
  const custom = useStripSymbols();
  const [editing, setEditing] = useState(false);
  const menu = useMenu<{ symbol: string; index: number }>();
  const nav = useNavigate();
  if (!symbols && !show) return null;
  // A fixed `symbols` list is someone else's strip: show it, but don't offer to edit it.
  const editable = !symbols;
  const list = symbols ?? custom;
  useSubscribe(list, 'list');
  const m = menu.data;
  return (
    <>
      <div className={`no-scrollbar flex gap-2 overflow-x-auto px-3 ${compact ? 'py-1.5' : 'py-2'}`}>
        {list.map((s, i) => (
          <MarketCard key={s} symbol={s} compact={compact} onMenu={editable ? (anchor) => menu.show(anchor, { symbol: s, index: i }) : undefined} />
        ))}
        {editable && (
          <button
            onClick={() => setEditing(true)}
            className={`flex shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line text-[11px] text-muted transition-colors hover:bg-hover hover:text-fg ${
              list.length ? (compact ? 'w-14' : 'w-16') : 'px-4'
            }`}
            aria-label="Customize market strip"
            title="Customize market strip"
          >
            {list.length ? <Pencil size={15} /> : <Plus size={15} />}
            <span>{list.length ? 'Edit' : 'Add markets'}</span>
          </button>
        )}
      </div>
      {editable && (
        <Menu
          open={menu.open}
          anchor={menu.anchor}
          onClose={menu.close}
          title={m ? cardName(m.symbol) : undefined}
          items={
            m
              ? [
                  { label: 'Open', icon: <LineChart size={15} />, onClick: () => nav(`/symbol/${encodeURIComponent(m.symbol)}`) },
                  { divider: true },
                  { label: 'Move left', icon: <ArrowLeft size={15} />, disabled: m.index === 0, onClick: () => moveInStrip(m.symbol, -1) },
                  { label: 'Move right', icon: <ArrowRight size={15} />, disabled: m.index === list.length - 1, onClick: () => moveInStrip(m.symbol, 1) },
                  { label: 'Add symbol…', icon: <Plus size={15} />, onClick: searchAndAdd },
                  { label: 'Customize strip…', icon: <Pencil size={15} />, onClick: () => setEditing(true) },
                  { divider: true },
                  { label: 'Remove from strip', icon: <Trash2 size={15} />, danger: true, onClick: () => removeFromStrip(m.symbol) },
                  { label: 'Hide market strip', icon: <EyeOff size={15} />, onClick: hideStrip },
                ]
              : []
          }
        />
      )}
      <MarketStripEditor open={editing} onClose={() => setEditing(false)} />
    </>
  );
}

const MarketCard = memo(function MarketCard({
  symbol,
  compact,
  onMenu,
}: {
  symbol: string;
  compact: boolean;
  onMenu?: (anchor: HTMLElement | { x: number; y: number }) => void;
}) {
  const live = useQuoteStore((s) => s.quotes[symbol]);
  // The regular session's figures, like the watchlist rows below the strip.
  const q = live && unroll(live);
  const nav = useNavigate();
  // Long-press (touch) opens the card's menu; a finger that moves is scrolling the strip, not pressing.
  const press = useRef<{ x: number; y: number; timer: number; fired: boolean } | null>(null);
  const lastLongPress = useRef(0);
  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => cancelPress, []);
  return (
    <button
      ref={visibleRef(symbol)}
      data-stale={q?.stale}
      onClick={(e) => {
        if (press.current?.fired || Date.now() - lastLongPress.current < 500) {
          e.preventDefault();
          press.current = null;
          return;
        }
        nav(`/symbol/${encodeURIComponent(symbol)}`);
      }}
      onContextMenu={
        onMenu &&
        ((e) => {
          e.preventDefault();
          onMenu({ x: e.clientX, y: e.clientY });
        })
      }
      onTouchStart={
        onMenu &&
        ((e) => {
          if (e.touches.length !== 1) return cancelPress();
          const t = e.touches[0];
          const el = e.currentTarget;
          cancelPress();
          const state = { x: t.clientX, y: t.clientY, fired: false, timer: 0 };
          state.timer = window.setTimeout(() => {
            state.fired = true;
            lastLongPress.current = Date.now();
            if (useSettings.getState().haptics) navigator.vibrate?.(10);
            onMenu(el);
          }, 450);
          press.current = state;
        })
      }
      onTouchMove={(e) => {
        const p = press.current;
        if (!p || p.fired) return;
        const t = e.touches[0];
        if (Math.abs(t.clientX - p.x) > 8 || Math.abs(t.clientY - p.y) > 8) cancelPress();
      }}
      onTouchEnd={(e) => {
        const p = press.current;
        if (!p) return;
        clearTimeout(p.timer);
        if (p.fired) {
          // The menu opened under the finger: don't let the release also open the symbol.
          e.preventDefault();
          press.current = null;
        } else press.current = null;
      }}
      onTouchCancel={cancelPress}
      className={`flex shrink-0 select-none flex-col rounded-lg border border-line bg-panel text-left transition-transform [-webkit-touch-callout:none] hover:bg-hover active:scale-[0.98] ${
        compact ? 'px-2.5 py-1.5' : 'px-3 py-2'
      }`}
      style={{ width: compact ? 124 : 150 }}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="truncate text-[11px] font-semibold">{cardName(symbol)}</span>
      </div>
      <div className={`tabular font-semibold ${compact ? 'text-[13px]' : 'mt-0.5 text-sm'}`}>{fmtPrice(q?.price, q?.priceHint)}</div>
      <div className="flex items-center justify-between gap-1">
        <span className={`tabular text-[11px] font-medium ${changeClass(q?.changePercent)}`}>{fmtPct(q?.changePercent)}</span>
        {compact && <Sparkline symbol={symbol} width={44} height={16} livePrice={live?.reg ? undefined : q?.price} />}
      </div>
      {!compact && <Sparkline symbol={symbol} width={124} height={26} className="mt-1" livePrice={live?.reg ? undefined : q?.price} />}
    </button>
  );
});

/** Add, remove and reorder the market strip's symbols. */
export function MarketStripEditor({ open, onClose }: { open: boolean; onClose: () => void }) {
  const list = useStripSymbols();
  const show = useSettings((s) => s.showMarketStrip);
  const suggestions = SUGGESTIONS.filter((s) => !list.includes(s));
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Customize market strip"
      width={460}
      footer={
        <>
          <button className="btn-ghost gap-1.5" onClick={() => setStrip([...DEFAULT_MARKET_STRIP])}>
            <RotateCcw size={14} /> Reset
          </button>
          {show && (
            <button
              className="btn-ghost gap-1.5"
              onClick={() => {
                onClose();
                hideStrip();
              }}
            >
              <EyeOff size={14} /> Hide strip
            </button>
          )}
          <span className="flex-1" />
          <button className="btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="p-3">
        {!show && (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-xs text-muted">
            <span>The strip is hidden.</span>
            <button className="text-accent" onClick={() => useSettings.getState().set({ showMarketStrip: true })}>
              Show it
            </button>
          </div>
        )}
        {list.length === 0 ? (
          <div className="py-6 text-center text-sm text-muted">No symbols yet. Add some below.</div>
        ) : (
          <ul className="divide-y divide-line rounded-md border border-line">
            {list.map((sym, i) => (
              <li key={sym} className="flex items-center gap-2 py-1 pl-3 pr-1">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{cardName(sym)}</div>
                  <div className="truncate text-[11px] text-muted">
                    {sym}
                    {symbolName(sym) ? ` · ${symbolName(sym)}` : ''}
                  </div>
                </div>
                <button className="icon-btn h-8 w-8" disabled={i === 0} onClick={() => moveInStrip(sym, -1)} aria-label={`Move ${sym} up`} title="Move up">
                  <ArrowUp size={15} className={i === 0 ? 'opacity-30' : ''} />
                </button>
                <button
                  className="icon-btn h-8 w-8"
                  disabled={i === list.length - 1}
                  onClick={() => moveInStrip(sym, 1)}
                  aria-label={`Move ${sym} down`}
                  title="Move down"
                >
                  <ArrowDown size={15} className={i === list.length - 1 ? 'opacity-30' : ''} />
                </button>
                <button className="icon-btn h-8 w-8 hover:text-down" onClick={() => removeFromStrip(sym)} aria-label={`Remove ${sym}`} title="Remove">
                  <X size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <button className="btn-outline mt-3 w-full justify-center gap-1.5" onClick={searchAndAdd}>
          <Plus size={14} /> Search for a symbol…
        </button>
        {suggestions.length > 0 && (
          <>
            <div className="mb-1.5 mt-4 text-xs text-muted">Quick add</div>
            <div className="flex flex-wrap gap-1.5">
              {suggestions.map((sym) => (
                <button key={sym} className="chip h-7 gap-1" onClick={() => addToStrip(sym)} title={symbolName(sym) ?? sym}>
                  <Plus size={11} className="text-muted" />
                  {cardName(sym)}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
