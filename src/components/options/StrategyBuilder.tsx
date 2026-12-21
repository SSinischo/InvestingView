import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeftRight, Copy, ExternalLink, Link2, RotateCcw, Save, ShoppingCart, Star, Trash2, X } from 'lucide-react';
import { fetchQuotes } from '../../lib/api';
import { useQuoteStore } from '../../lib/stream';
import { usePaper } from '../../store/paper';
import {
  analyzeStrategy,
  CONTRACT_SIZE,
  daysTo,
  expiryTime,
  fmtExpiryLong,
  fmtExpiryShort,
  fmtStrike,
  bsPrice,
  PRESETS,
  presetWidth,
  strategyGreeks,
  strategyPnl,
  strikeAt,
  type Leg,
  type Outlook,
  type Preset,
} from '../../../shared/options';
import { fmtPrice, isNum, uid } from '../../lib/format';
import { useIsMobile } from '../../hooks/common';
import { useOptions, type StrategyLeg } from '../../store/options';
import { useActiveList, useWatchlists } from '../../store/watchlists';
import { Empty, Spinner, confirmDialog, promptText, toast } from '../ui';
import { useChains, useEnv, useEnrichedChains, useOverview, type EnrichedChain } from './data';
import { Legend, UP, DOWN, XYChart, useSeriesColors } from './charts';
import { fmtIv, fmtSigned, fmtUsd, optPx } from './common';

// ------------------------------------------------------------------ share links

/** Compact URL encoding of a strategy's legs: kind, qty, strike, expiry, price. */
export function encodeLegs(legs: StrategyLeg[]) {
  return btoa(JSON.stringify(legs.map((l) => [l.kind[0], l.qty, l.strike ?? 0, l.expiry ?? 0, +l.price.toFixed(4), l.symbol ?? ''])))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
export function decodeLegs(s: string): StrategyLeg[] | null {
  try {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const arr = JSON.parse(atob(padded));
    if (!Array.isArray(arr) || !arr.length || arr.length > 20) return null;
    const out: StrategyLeg[] = [];
    for (const row of arr) {
      if (!Array.isArray(row) || row.length < 5) return null;
      const [k, qty, strike, expiry, price, symbol] = row;
      if (k !== 'c' && k !== 'p' && k !== 's') return null;
      if (typeof qty !== 'number' || !Number.isFinite(qty) || qty === 0) return null;
      if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) return null;
      if (k !== 's') {
        if (typeof strike !== 'number' || !Number.isFinite(strike) || strike <= 0) return null;
        if (typeof expiry !== 'number' || !Number.isFinite(expiry) || expiry <= 0) return null;
      }
      if (symbol !== undefined && typeof symbol !== 'string') return null;
      out.push({
        id: uid(),
        kind: k === 'c' ? 'call' : k === 'p' ? 'put' : 'stock',
        qty: Math.round(qty),
        ...(k === 's' ? {} : { strike, expiry }),
        price,
        ...(symbol ? { symbol } : {}),
      });
    }
    return out;
  } catch {
    return null;
  }
}

/** Numeric input that lets mobile/desktop users clear or type decimals cleanly before committing. */
function LegNumInput({
  value,
  onCommit,
  min = 0,
  integer = false,
  step,
  className,
  title,
}: {
  value: number;
  onCommit: (n: number) => void;
  min?: number;
  integer?: boolean;
  step?: number;
  className: string;
  title?: string;
}) {
  const [text, setText] = useState(() => String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);
  return (
    <input
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      step={step}
      className={className}
      title={title}
      value={text}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        if (raw.trim() === '' || raw === '.' || raw.endsWith('.')) return;
        const n = Number(raw);
        if (Number.isFinite(n) && n >= min) onCommit(integer ? Math.max(min, Math.round(n)) : n);
      }}
      onBlur={() => {
        setFocused(false);
        const n = Number(text);
        if (text.trim() !== '' && Number.isFinite(n) && n >= min) {
          const next = integer ? Math.max(min, Math.round(n)) : n;
          onCommit(next);
          setText(String(next));
        } else {
          setText(String(value));
        }
      }}
    />
  );
}

// ------------------------------------------------------------------ preset icons

const iconCache = new Map<string, string>();
/** Tiny payoff-at-expiry path for a preset on a synthetic $100 underlying. */
function presetPath(p: Preset) {
  const hit = iconCache.get(p.id);
  if (hit) return hit;
  const now = Date.UTC(2030, 0, 1) / 1000 - 30 * 86400;
  const near = Date.UTC(2030, 0, 1) / 1000,
    far = Date.UTC(2030, 1, 1) / 1000;
  const legs: Leg[] = p.legs.map((l) => {
    if (l.kind === 'stock') return { kind: 'stock', qty: l.side * (l.ratio ?? 100), price: 100 };
    const strike = 100 + (l.offset ?? 0) * 5;
    const expiry = l.far ? far : near;
    const t = (expiryTime(expiry) - now) / (365 * 86400);
    return { kind: l.kind, qty: l.side * (l.ratio ?? 1), strike, expiry, vol: 0.3, price: bsPrice({ type: l.kind, spot: 100, strike, t, r: 0.04, q: 0, vol: 0.3 }) };
  });
  const at = expiryTime(near);
  const xs = Array.from({ length: 41 }, (_, i) => 75 + i * 1.25);
  const ys = xs.map((x) => strategyPnl(legs, x, at, { r: 0.04, q: 0 }));
  const lo = Math.min(...ys, 0),
    hi = Math.max(...ys, 0);
  const d = xs.map((x, i) => `${i ? 'L' : 'M'}${(((x - 75) / 50) * 40 + 2).toFixed(1)},${(22 - ((ys[i] - lo) / (hi - lo || 1)) * 20).toFixed(1)}`).join('');
  const zero = (22 - ((0 - lo) / (hi - lo || 1)) * 20).toFixed(1);
  const out = `${d}|${zero}`;
  iconCache.set(p.id, out);
  return out;
}

function PresetIcon({ preset }: { preset: Preset }) {
  const [d, zero] = presetPath(preset).split('|');
  return (
    <svg width={44} height={24} className="shrink-0" aria-hidden>
      <line x1={2} x2={42} y1={zero} y2={zero} stroke="var(--sv-border)" strokeWidth={1} />
      <path d={d} fill="none" stroke="var(--sv-accent)" strokeWidth={1.8} strokeLinejoin="round" />
    </svg>
  );
}

const OUTLOOKS: { id: Outlook | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'bullish', label: 'Bullish' },
  { id: 'bearish', label: 'Bearish' },
  { id: 'neutral', label: 'Neutral' },
  { id: 'volatile', label: 'Volatile' },
];

// ------------------------------------------------------------------ builder

const findContract = (chain: EnrichedChain | undefined, kind: 'call' | 'put', strike: number) => (kind === 'call' ? chain?.calls : chain?.puts)?.find((c) => c.strike === strike);

export function StrategyBuilder({ symbol }: { symbol: string }) {
  const mobile = useIsMobile();
  const nav = useNavigate();
  const colors = useSeriesColors();
  const legs = useOptions((s) => s.drafts[symbol]) ?? [];
  const setDraft = useOptions((s) => s.setDraft);
  const saved = useOptions((s) => s.saved);
  const saveStrategy = useOptions((s) => s.saveStrategy);
  const deleteStrategy = useOptions((s) => s.deleteStrategy);
  const ov = useOverview(symbol);
  const base = useChains(symbol);
  const expirations = useMemo(() => base.data?.expirations ?? ov.data?.expirations.map((e) => e.expiration) ?? [], [base.data, ov.data]);
  const [exp, setExp] = useState<number | undefined>();
  const [outlook, setOutlook] = useState<Outlook | 'all'>('all');
  const [widthMult, setWidthMult] = useState(1);
  const [daysAhead, setDaysAhead] = useState(0);
  const [ivShift, setIvShift] = useState(0);
  const [zoom, setZoom] = useState(0); // 0 = auto
  const [savedId, setSavedId] = useState<string | undefined>();
  const [showPresets, setShowPresets] = useState(() => !(useOptions.getState().drafts[symbol]?.length));

  // Default preset expiry: the first one at least ~3 weeks out.
  useEffect(() => {
    if (!expirations.length) return;
    setExp((cur) => (cur && expirations.includes(cur) ? cur : (expirations.find((e) => daysTo(e) >= 21) ?? expirations[expirations.length - 1])));
  }, [expirations]);
  const pendingExpirySync = useRef(new Set<string>());
  useEffect(() => {
    setSavedId(undefined);
    pendingExpirySync.current.clear();
  }, [symbol]);

  const farExp = exp !== undefined ? expirations[expirations.indexOf(exp) + 1] : undefined;
  const dates = useMemo(() => {
    const s = new Set<number>();
    for (const l of legs) if (l.kind !== 'stock' && l.expiry) s.add(l.expiry);
    if (exp) s.add(exp);
    if (farExp) s.add(farExp);
    return [...s].filter((d) => expirations.includes(d)).sort((a, b) => a - b);
  }, [legs, exp, farExp, expirations]);
  const data = useChains(symbol, dates.length ? dates : undefined);
  const env = useEnv(symbol, data.data ?? base.data);
  const chains = useEnrichedChains(data.data?.chains, env);
  const chainOf = (e?: number) => chains.find((c) => c.expiration === e);

  // Backfill strike, symbol, vol (and refreshed mid when expiry changed) once a newly selected chain finishes loading.
  useEffect(() => {
    if (!chains.length || !legs.length) return;
    let changed = false;
    const next = legs.map((l) => {
      if (l.kind === 'stock' || (l.symbol && !pendingExpirySync.current.has(l.id))) return l;
      const ch = chains.find((x) => x.expiration === l.expiry);
      if (!ch || !ch.strikes.length) return l;
      let strike = l.strike ?? ch.strikes[0];
      if (!ch.strikes.includes(strike)) strike = ch.strikes.reduce((b, k) => (Math.abs(k - strike) < Math.abs(b - strike) ? k : b), ch.strikes[0]);
      const c = findContract(ch, l.kind, strike);
      const refreshPrice = pendingExpirySync.current.delete(l.id);
      if (!c) return l;
      changed = true;
      return { ...l, strike, symbol: c.symbol, vol: c.vol ?? l.vol, ...(refreshPrice && isNum(c.mid) ? { price: c.mid } : {}) };
    });
    if (changed) setDraft(symbol, next);
  }, [chains, legs, setDraft, symbol]);

  // Live IV and mid for each leg from the current chain.
  const live = useMemo(
    () =>
      legs.map((l) => {
        if (l.kind === 'stock') return { mid: env?.spot, vol: undefined };
        const c = findContract(chainOf(l.expiry), l.kind, l.strike ?? NaN);
        return { mid: c?.mid, vol: c?.vol, greeks: c?.greeks, contract: c };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [legs, chains, env],
  );
  const active: Leg[] = useMemo(
    () => legs.map((l, i) => ({ ...l, vol: live[i].vol ?? l.vol })).filter((_, i) => !legs[i].off),
    [legs, live],
  );
  const firstExp = active.filter((l) => l.kind !== 'stock' && l.expiry).map((l) => l.expiry!).sort((a, b) => a - b)[0];
  const lastExp = active.filter((l) => l.kind !== 'stock' && l.expiry).map((l) => l.expiry!).sort((a, b) => b - a)[0];
  const atmVol = useMemo(() => {
    const ex = ov.data?.expirations.find((e) => e.expiration === (firstExp ?? exp));
    const vols = active.map((l) => l.vol).filter((v): v is number => isNum(v));
    return ex?.atmIv ?? (vols.length ? vols.reduce((a, b) => a + b, 0) / vols.length : 0.3);
  }, [ov.data, firstExp, exp, active]);

  const nowSec = Date.now() / 1000;
  const maxDays = lastExp ? Math.max(0, Math.ceil((expiryTime(lastExp) - nowSec) / 86400)) : 0;
  const targetSec = Math.min(nowSec + daysAhead * 86400, lastExp ? expiryTime(lastExp) : nowSec);
  useEffect(() => setDaysAhead((d) => Math.min(d, maxDays)), [maxDays]);

  const scen = env ? { r: env.r, q: env.q, ivShift: ivShift / 100 } : undefined;
  const analysis = useMemo(() => (env && scen && active.length ? analyzeStrategy(active, env.spot, { ...scen, vol: atmVol * (1 + ivShift / 100) }) : undefined), [active, env, atmVol, ivShift]); // eslint-disable-line react-hooks/exhaustive-deps
  const greeks = useMemo(() => (env && scen && active.length ? strategyGreeks(active, env.spot, targetSec, scen) : undefined), [active, env, targetSec, ivShift]); // eslint-disable-line react-hooks/exhaustive-deps

  const range = useMemo(() => {
    if (!env) return [0, 1] as [number, number];
    const strikes = active.map((l) => l.strike).filter((k): k is number => !!k);
    const sig = analysis?.sigmaMove ?? env.spot * 0.1;
    const z = zoom || Math.max(0.04, Math.min(0.8, ((Math.max(sig * 2.5, ...strikes.map((k) => Math.abs(k - env.spot) * 1.3)) || env.spot * 0.1) / env.spot)));
    return [Math.max(0, env.spot * (1 - z)), env.spot * (1 + z)] as [number, number];
  }, [env, active, analysis, zoom]);

  const series = useMemo(() => {
    if (!env || !scen || !active.length || !analysis) return null;
    const [lo, hi] = range;
    const xs = new Set<number>();
    for (let i = 0; i <= 300; i++) xs.add(lo + ((hi - lo) * i) / 300);
    for (const l of active) if (l.strike && l.strike > lo && l.strike < hi) xs.add(l.strike);
    const grid = [...xs].sort((a, b) => a - b);
    const atExp = grid.map((x) => [x, strategyPnl(active, x, analysis.at, scen)] as [number, number]);
    const atT = grid.map((x) => [x, strategyPnl(active, x, targetSec, scen)] as [number, number]);
    return { atExp, atT };
  }, [active, env, range, analysis, targetSec, ivShift]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (id: string, patch: Partial<StrategyLeg>) => setDraft(symbol, legs.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const remove = (id: string) => setDraft(symbol, legs.filter((l) => l.id !== id));

  const applyPreset = (p: Preset) => {
    const near = chainOf(exp),
      far = chainOf(farExp);
    if (!env || !near) return toast('Chain still loading', 'Try again in a moment.');
    const width = presetWidth(near.strikes, env.spot) * widthMult;
    const next: StrategyLeg[] = [];
    for (const pl of p.legs) {
      if (pl.kind === 'stock') {
        next.push({ id: uid(), kind: 'stock', qty: pl.side * (pl.ratio ?? 100), price: env.spot });
        continue;
      }
      const ch = pl.far ? (far ?? near) : near;
      const strike = strikeAt(ch.strikes, env.spot, pl.offset ?? 0, width);
      const c = findContract(ch, pl.kind, strike);
      next.push({ id: uid(), kind: pl.kind, qty: pl.side * (pl.ratio ?? 1), strike, expiry: ch.expiration, price: c?.mid ?? 0, vol: c?.vol, symbol: c?.symbol });
    }
    setDraft(symbol, next);
    setSavedId(undefined);
    setDaysAhead(0);
    setShowPresets(false);
  };

  const setLegContract = (l: StrategyLeg, patch: { kind?: 'call' | 'put'; strike?: number; expiry?: number }) => {
    const kind = patch.kind ?? (l.kind as 'call' | 'put');
    const expiry = patch.expiry ?? l.expiry;
    const ch = chainOf(expiry);
    let strike = patch.strike ?? l.strike ?? 0;
    if (ch && ch.strikes.length && !ch.strikes.includes(strike)) strike = ch.strikes.reduce((b, k) => (Math.abs(k - strike) < Math.abs(b - strike) ? k : b), ch.strikes[0]);
    const c = findContract(ch, kind, strike);
    if (!ch && patch.expiry !== undefined) pendingExpirySync.current.add(l.id);
    else pendingExpirySync.current.delete(l.id);
    update(l.id, { kind, strike, expiry, symbol: c?.symbol, price: c?.mid ?? l.price, vol: c?.vol ?? l.vol });
  };

  const markPnl = legs.reduce((a, l, i) => (l.off || !isNum(live[i].mid) ? a : a + l.qty * (l.kind === 'stock' ? 1 : CONTRACT_SIZE) * (live[i].mid! - l.price)), 0);

  const save = async () => {
    const cur = saved.find((s) => s.id === savedId);
    const name = await promptText('Save strategy as', cur?.name ?? `${symbol} ${describeLegs(legs)}`);
    if (!name) return;
    setSavedId(saveStrategy({ name, underlying: symbol, legs, spot: env?.spot }, cur && cur.name === name ? cur.id : undefined));
    toast('Strategy saved', name, 'success');
  };

  const list = useActiveList();
  const addToWatchlist = () => {
    const syms = legs.map((l) => l.symbol).filter((s): s is string => !!s);
    if (!syms.length) return toast('No listed option contracts to add');
    const { addSymbol } = useWatchlists.getState();
    for (const s of syms) addSymbol(s);
    toast(`Added ${syms.length} contract${syms.length === 1 ? '' : 's'} to ${list.name}`, undefined, 'success');
  };

  const paperTrade = async () => {
    const orders = legs.filter((l) => !l.off).map((l) => ({ symbol: l.kind === 'stock' ? symbol : l.symbol, side: l.qty > 0 ? ('buy' as const) : ('sell' as const), qty: Math.abs(l.qty) }));
    const missing = orders.filter((o) => !o.symbol).length;
    const valid = orders.filter((o): o is { symbol: string; side: 'buy' | 'sell'; qty: number } => !!o.symbol);
    if (!valid.length) return toast('No listed contracts to trade');
    if (!(await confirmDialog(`Place ${valid.length} paper market order${valid.length === 1 ? '' : 's'} for this strategy?${missing ? ` (${missing} leg${missing === 1 ? '' : 's'} without a listed contract will be skipped)` : ''}`))) return;
    // Fresh quotes first: market orders fill at the live bid/ask.
    useQuoteStore.getState().applyQuotes(await fetchQuotes(valid.map((o) => o.symbol)).catch(() => []));
    const placed = valid.map((o) => usePaper.getState().placeOrder({ ...o, type: 'market' }));
    const rejected = placed.filter((o) => o.status === 'rejected');
    if (rejected.length) toast(`${rejected.length} order${rejected.length === 1 ? '' : 's'} rejected`, rejected[0].reason, 'error');
    else toast('Strategy opened in paper trading', undefined, 'success');
  };

  if (base.loading && !base.data) return <Spinner className="m-6" />;
  if (!expirations.length) return <Empty>No options are listed for {symbol}.</Empty>;
  const mySaved = saved.filter((s) => s.underlying === symbol);

  return (
    <div className="space-y-4">
      {/* Presets */}
      <section>
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <h3 className="mr-1 text-base font-semibold">Strategies</h3>
          {legs.length > 0 && (
            <button className="chip" onClick={() => setShowPresets((v) => !v)}>
              {showPresets ? 'Hide' : 'Show presets'}
            </button>
          )}
          {showPresets && OUTLOOKS.map((o) => (
            <button key={o.id} className={`chip ${outlook === o.id ? 'active' : ''}`} onClick={() => setOutlook(o.id)}>
              {o.label}
            </button>
          ))}
          <span className="flex-1" />
          <label className="flex items-center gap-1 text-xs text-muted">
            Expiry
            <select className="input h-7 text-xs" value={exp ?? ''} onChange={(e) => setExp(Number(e.target.value))}>
              {expirations.map((e) => (
                <option key={e} value={e}>
                  {fmtExpiryLong(e)} ({daysTo(e)}d)
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1 text-xs text-muted" title="Distance between strikes (1× ≈ 2.5% of the price)">
            Width
            <select className="input h-7 text-xs" value={widthMult} onChange={(e) => setWidthMult(Number(e.target.value))}>
              {[0.5, 1, 2, 3, 4].map((w) => (
                <option key={w} value={w}>
                  {w}×
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className={`grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5 ${showPresets || !legs.length ? '' : 'hidden'}`}>
          {PRESETS.filter((p) => outlook === 'all' || p.outlook === outlook).map((p) => (
            <button key={p.id} className="flex items-center gap-2 rounded-md border border-line px-2 py-1.5 text-left hover:border-accent hover:bg-hover" title={p.hint} onClick={() => applyPreset(p)}>
              <PresetIcon preset={p} />
              <span className="min-w-0 text-[12px] font-medium leading-tight">{p.name}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Legs */}
      <section>
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <h3 className="mr-1 text-base font-semibold">Legs</h3>
          <button
            className="chip"
            onClick={() => {
              const ch = chainOf(exp);
              if (!ch || !env) return;
              const k = strikeAt(ch.strikes, env.spot, 0, 1);
              const c = findContract(ch, 'call', k);
              setDraft(symbol, [...legs, { id: uid(), kind: 'call', qty: 1, strike: k, expiry: ch.expiration, price: c?.mid ?? 0, vol: c?.vol, symbol: c?.symbol }]);
            }}
          >
            + Option
          </button>
          <button className="chip" onClick={() => env && setDraft(symbol, [...legs, { id: uid(), kind: 'stock', qty: 100, price: env.spot }])}>
            + Shares
          </button>
          <span className="flex-1" />
          {legs.length > 0 && (
            <>
              <button
                className="chip"
                title="Set every entry price to the current mid"
                onClick={() => setDraft(symbol, legs.map((l, i) => (isNum(live[i].mid) ? { ...l, price: live[i].mid! } : l)))}
              >
                <RotateCcw size={12} /> Prices to market
              </button>
              <button className="chip" title="Flip every leg: buys become sells" onClick={() => setDraft(symbol, legs.map((l) => ({ ...l, qty: -l.qty })))}>
                <ArrowLeftRight size={12} /> Invert
              </button>
              <button className="chip" onClick={addToWatchlist} title={`Add the contracts to ${list.name}`}>
                <Star size={12} /> Watchlist
              </button>
              <button
                className="chip"
                title="Copy a link to this strategy"
                onClick={() => {
                  const url = `${location.origin}/options/${encodeURIComponent(symbol)}?tab=builder&s=${encodeLegs(legs)}`;
                  if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(url).then(
                      () => toast('Link copied'),
                      () => toast('Could not copy link', undefined, 'error'),
                    );
                  } else toast('Clipboard unavailable', undefined, 'error');
                }}
              >
                <Link2 size={12} /> Share
              </button>
              <button className="chip" onClick={save}>
                <Save size={12} /> Save
              </button>
              <button className="chip" onClick={paperTrade} title="Open these legs as paper trades">
                <ShoppingCart size={12} /> Paper trade
              </button>
              <button
                className="chip"
                onClick={async () => {
                  if (await confirmDialog('Remove all legs?')) {
                    setDraft(symbol, []);
                    setSavedId(undefined);
                  }
                }}
              >
                <Trash2 size={12} /> Clear
              </button>
            </>
          )}
        </div>
        {!legs.length ? (
          <div className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
            Pick a strategy above, add legs here, or {mobile ? 'tap' : 'click'} <b>Bid</b>/<b>Ask</b> in the chain.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[720px] text-[12px]">
              <thead className="bg-panel2/60 text-muted">
                <tr>
                  <th className="w-8" />
                  <th className="px-1.5 py-1.5 text-left font-medium">Side</th>
                  <th className="px-1.5 text-left font-medium">Qty</th>
                  <th className="px-1.5 text-left font-medium">Type</th>
                  <th className="px-1.5 text-left font-medium">Expiry</th>
                  <th className="px-1.5 text-left font-medium">Strike</th>
                  <th className="px-1.5 text-right font-medium">Entry</th>
                  <th className="px-1.5 text-right font-medium">Mid</th>
                  <th className="px-1.5 text-right font-medium">IV</th>
                  <th className="px-1.5 text-right font-medium" title="Position delta in shares">
                    Δ
                  </th>
                  <th className="px-1.5 text-right font-medium" title="Position theta, $ per day">
                    Θ/day
                  </th>
                  <th className="px-1.5 text-right font-medium">P&L</th>
                  <th className="w-16" />
                </tr>
              </thead>
              <tbody>
                {legs.map((l, i) => {
                  const lv = live[i];
                  const mult = l.kind === 'stock' ? 1 : CONTRACT_SIZE;
                  const ch = chainOf(l.expiry);
                  const pnl = isNum(lv.mid) ? l.qty * mult * (lv.mid - l.price) : undefined;
                  return (
                    <tr key={l.id} className={`border-t border-line ${l.off ? 'opacity-45' : ''}`}>
                      <td className="text-center">
                        <input type="checkbox" checked={!l.off} onChange={(e) => update(l.id, { off: !e.target.checked })} title="Include in the analysis" />
                      </td>
                      <td className="px-1.5 py-1">
                        <button className={`w-12 rounded px-1.5 py-0.5 text-[11px] font-bold text-white ${l.qty > 0 ? 'bg-up' : 'bg-down'}`} onClick={() => update(l.id, { qty: -l.qty })}>
                          {l.qty > 0 ? 'BUY' : 'SELL'}
                        </button>
                      </td>
                      <td className="px-1.5">
                        <LegNumInput
                          integer
                          min={1}
                          className="input h-7 w-16 text-xs"
                          value={Math.abs(l.qty)}
                          onCommit={(n) => update(l.id, { qty: Math.sign(l.qty || 1) * n })}
                        />
                      </td>
                      <td className="px-1.5">
                        {l.kind === 'stock' ? (
                          <span className="font-medium">Shares</span>
                        ) : (
                          <select className="input h-7 text-xs" value={l.kind} onChange={(e) => setLegContract(l, { kind: e.target.value as 'call' | 'put' })}>
                            <option value="call">Call</option>
                            <option value="put">Put</option>
                          </select>
                        )}
                      </td>
                      <td className="px-1.5">
                        {l.kind !== 'stock' && (
                          <select className="input h-7 text-xs" value={l.expiry} onChange={(e) => setLegContract(l, { expiry: Number(e.target.value) })}>
                            {expirations.map((e) => (
                              <option key={e} value={e}>
                                {fmtExpiryShort(e)} ({daysTo(e)}d)
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className="px-1.5">
                        {l.kind !== 'stock' &&
                          (ch ? (
                            <select className="input h-7 text-xs" value={l.strike} onChange={(e) => setLegContract(l, { strike: Number(e.target.value) })}>
                              {ch.strikes.map((k) => (
                                <option key={k} value={k}>
                                  {fmtStrike(k)}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="tabular">{fmtStrike(l.strike ?? 0)}</span>
                          ))}
                      </td>
                      <td className="px-1.5 text-right">
                        <LegNumInput
                          min={0}
                          step={0.01}
                          className="input tabular h-7 w-20 text-right text-xs"
                          value={+l.price.toFixed(l.kind === 'stock' ? 2 : 4)}
                          onCommit={(price) => update(l.id, { price })}
                          title="Entry price per share"
                        />
                      </td>
                      <td className="tabular px-1.5 text-right">{l.kind === 'stock' ? fmtPrice(lv.mid, 2) : optPx(lv.mid)}</td>
                      <td className="tabular px-1.5 text-right text-muted">{l.kind === 'stock' ? '' : fmtIv(lv.vol ?? l.vol)}</td>
                      <td className="tabular px-1.5 text-right text-muted">{l.kind === 'stock' ? l.qty.toFixed(0) : lv.greeks ? (lv.greeks.delta * l.qty * mult).toFixed(1) : '—'}</td>
                      <td className="tabular px-1.5 text-right text-muted">{l.kind === 'stock' ? '0' : lv.greeks ? fmtSigned(lv.greeks.theta * l.qty * mult) : '—'}</td>
                      <td className={`tabular px-1.5 text-right font-medium ${isNum(pnl) ? (pnl >= 0 ? 'up' : 'down') : ''}`}>{fmtUsd(pnl)}</td>
                      <td className="whitespace-nowrap px-1 text-right">
                        {l.symbol && (
                          <button className="icon-btn h-7 min-w-7" title="Contract details" onClick={() => nav(`/symbol/${encodeURIComponent(l.symbol!)}`)}>
                            <ExternalLink size={13} />
                          </button>
                        )}
                        <button className="icon-btn h-7 min-w-7" title="Duplicate" onClick={() => setDraft(symbol, [...legs.slice(0, i + 1), { ...l, id: uid() }, ...legs.slice(i + 1)])}>
                          <Copy size={13} />
                        </button>
                        <button className="icon-btn h-7 min-w-7" title="Remove" onClick={() => remove(l.id)}>
                          <X size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {legs.length > 0 && env && analysis && series && (
        <>
          {/* Stats */}
          <section className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            {(
              [
                [analysis.cost >= 0 ? 'Net debit' : 'Net credit', fmtUsd(Math.abs(analysis.cost)), ''],
                ['Max profit', fmtUsd(analysis.maxProfit), 'up'],
                ['Max loss', fmtUsd(analysis.maxLoss), 'down'],
                ['Breakeven', analysis.breakevens.length ? analysis.breakevens.map((b) => fmtPrice(b, 2)).join(' · ') : 'None', ''],
                ['Prob. of profit', `${(analysis.pop * 100).toFixed(1)}%`, ''],
                ['Risk / reward', isFinite(analysis.maxProfit) && isFinite(analysis.maxLoss) && analysis.maxLoss < 0 ? `1 : ${(analysis.maxProfit / -analysis.maxLoss).toFixed(2)}` : '—', ''],
                ['Expected value', fmtUsd(analysis.expectedValue), analysis.expectedValue >= 0 ? 'up' : 'down'],
                ['Marked P&L', fmtUsd(markPnl), markPnl >= 0 ? 'up' : 'down'],
              ] as [string, string, string][]
            ).map(([k, v, cls]) => (
              <div key={k} className="rounded-lg bg-panel2 px-2.5 py-2">
                <div className="text-[11px] text-muted">{k}</div>
                <div className={`tabular truncate text-[13.5px] font-semibold ${cls}`} title={v}>
                  {v}
                </div>
              </div>
            ))}
          </section>

          {/* Payoff */}
          <section>
            <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-2">
              <h3 className="text-base font-semibold">Profit & loss</h3>
              <Legend
                items={[
                  { label: `At expiry (${fmtExpiryShort(firstExp ?? exp ?? 0)})`, color: colors[0] },
                  { label: daysAhead ? `In ${daysAhead}d` : 'Today', color: colors[1], dashed: true },
                ]}
              />
            </div>
            <XYChart
              height={mobile ? 260 : 340}
              lines={[
                { id: 'exp', label: 'At expiry', color: colors[0], points: series.atExp },
                { id: 't', label: daysAhead ? `In ${daysAhead}d` : 'Today', color: colors[1], points: series.atT, dashed: true },
              ]}
              plFill="exp"
              zero
              xDomain={range}
              bands={[
                { x0: env.spot - analysis.sigmaMove * 2, x1: env.spot + analysis.sigmaMove * 2, opacity: 0.04 },
                { x0: env.spot - analysis.sigmaMove, x1: env.spot + analysis.sigmaMove, opacity: 0.07, label: '±1σ' },
              ]}
              refLines={[
                { x: env.spot, label: `Spot ${fmtPrice(env.spot, 2)}`, color: 'var(--sv-accent)', dashed: false },
                ...analysis.breakevens.filter((b) => b > range[0] && b < range[1]).map((b) => ({ x: b, label: `B/E ${fmtPrice(b, 2)}`, color: 'var(--sv-muted)' })),
              ]}
              xFmt={(v) => fmtPrice(v, v >= 1000 ? 0 : 2)}
              yFmt={(v) => fmtUsd(v)}
              xLabel="Price"
              tooltipExtra={(x) => <div className="mt-0.5 text-[11px] text-muted">{(((x - env.spot) / env.spot) * 100).toFixed(1)}% from spot</div>}
            />
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              <label className="text-xs text-muted">
                <div className="mb-1 flex justify-between">
                  <span>Date</span>
                  <span className="text-fg">
                    {daysAhead ? `${new Date(targetSec * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} (+${daysAhead}d)` : 'Today'}
                  </span>
                </div>
                <input type="range" min={0} max={maxDays} value={daysAhead} onChange={(e) => setDaysAhead(Number(e.target.value))} className="w-full accent-[var(--sv-accent)]" />
              </label>
              <label className="text-xs text-muted">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span>Implied volatility</span>
                  <span className="flex items-center gap-1.5 text-fg">
                    {ivShift !== 0 && (
                      <button
                        type="button"
                        className="text-[11px] text-accent hover:underline"
                        onClick={(e) => {
                          e.preventDefault();
                          setIvShift(0);
                        }}
                      >
                        Reset
                      </button>
                    )}
                    {ivShift > 0 ? '+' : ''}{ivShift}%
                  </span>
                </div>
                <input type="range" min={-60} max={100} step={5} value={ivShift} onChange={(e) => setIvShift(Number(e.target.value))} onDoubleClick={() => setIvShift(0)} className="w-full accent-[var(--sv-accent)]" />
              </label>
              <label className="text-xs text-muted">
                <div className="mb-1 flex justify-between">
                  <span>Price range</span>
                  <span className="text-fg">{zoom ? `±${Math.round(zoom * 100)}%` : 'Auto'}</span>
                </div>
                <input type="range" min={0} max={60} value={Math.round(zoom * 100)} onChange={(e) => setZoom(Number(e.target.value) / 100)} className="w-full accent-[var(--sv-accent)]" />
              </label>
            </div>
          </section>

          {/* Greeks */}
          {greeks && (
            <section className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {(
                [
                  ['Delta', `${greeks.delta.toFixed(1)} sh`, 'Share-equivalent exposure'],
                  ['Gamma', greeks.gamma.toFixed(3), 'Delta change per $1'],
                  ['Theta', `${fmtUsd(greeks.theta, 2)}/day`, 'Time decay per calendar day'],
                  ['Vega', `${fmtUsd(greeks.vega, 2)}/pt`, 'Value change per 1 IV point'],
                  ['Rho', `${fmtUsd(greeks.rho, 2)}/1%`, 'Value change per 1% rates'],
                ] as [string, string, string][]
              ).map(([k, v, t]) => (
                <div key={k} className="rounded-lg border border-line px-2.5 py-2" title={t}>
                  <div className="text-[11px] text-muted">
                    Position {k.toLowerCase()} {daysAhead ? `(+${daysAhead}d)` : ''}
                  </div>
                  <div className="tabular text-[13.5px] font-semibold">{v}</div>
                </div>
              ))}
            </section>
          )}

          <PnlTable legs={active} spot={env.spot} range={range} until={analysis.at} scen={scen!} />
        </>
      )}

      {/* Saved */}
      {mySaved.length > 0 && (
        <section>
          <h3 className="mb-2 text-base font-semibold">Saved {symbol} strategies</h3>
          <div className="space-y-1">
            {mySaved.map((s) => (
              <div key={s.id} className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[13px] ${s.id === savedId ? 'border-accent' : 'border-line'}`}>
                <button
                  className="min-w-0 flex-1 text-left"
                  onClick={async () => {
                    if (legs.length && !(await confirmDialog(`Replace the current legs with "${s.name}"?`))) return;
                    setDraft(symbol, s.legs.map((l) => ({ ...l, id: uid() })));
                    setSavedId(s.id);
                  }}
                >
                  <div className="truncate font-medium">{s.name}</div>
                  <div className="truncate text-[11px] text-muted">
                    {describeLegs(s.legs)} · saved {new Date(s.updated).toLocaleDateString()} {isNum(s.spot) ? `at ${fmtPrice(s.spot, 2)}` : ''}
                  </div>
                </button>
                <button
                  className="icon-btn"
                  title="Delete"
                  onClick={async () => {
                    if (await confirmDialog(`Delete "${s.name}"?`)) deleteStrategy(s.id);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      {saved.length > mySaved.length && (
        <div className="text-xs text-muted">
          Other saved strategies:{' '}
          {[...new Set(saved.filter((s) => s.underlying !== symbol).map((s) => s.underlying))].map((u) => (
            <button key={u} className="mr-2 text-accent" onClick={() => nav(`/options/${encodeURIComponent(u)}?tab=builder`)}>
              {u}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function describeLegs(legs: StrategyLeg[]) {
  return legs
    .map((l) =>
      l.kind === 'stock' ? `${l.qty > 0 ? '+' : ''}${l.qty} sh` : `${l.qty > 0 ? '+' : ''}${l.qty} ${fmtStrike(l.strike ?? 0)}${l.kind === 'call' ? 'C' : 'P'} ${l.expiry ? fmtExpiryShort(l.expiry) : ''}`,
    )
    .join(', ');
}

/** P&L grid: underlying price (rows) × date (columns), coloured by sign and size. */
function PnlTable({ legs, spot, range, until, scen }: { legs: Leg[]; spot: number; range: [number, number]; until: number; scen: { r: number; q: number; ivShift: number } }) {
  const mobile = useIsMobile();
  const now = Date.now() / 1000;
  const nCols = mobile ? 4 : 7;
  const span = Math.max(0, until - now);
  const times = Array.from({ length: nCols }, (_, i) => (i === nCols - 1 ? until : now + (span * i) / (nCols - 1)));
  const [lo, hi] = range;
  const rows = 13;
  const prices = Array.from({ length: rows }, (_, i) => hi - ((hi - lo) * i) / (rows - 1));
  const grid = prices.map((p) => times.map((t) => strategyPnl(legs, p, t, scen)));
  const maxAbs = Math.max(1, ...grid.flat().map(Math.abs).filter(isFinite));
  return (
    <section>
      <h3 className="mb-2 text-base font-semibold">P&L by price and date</h3>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-[11.5px]">
          <thead className="bg-panel2/60 text-muted">
            <tr>
              <th className="px-2 py-1.5 text-left font-medium">Price</th>
              {times.map((t, i) => (
                <th key={i} className="px-1.5 text-right font-medium">
                  {i === 0 ? 'Today' : i === times.length - 1 ? 'Expiry' : new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {prices.map((p, i) => (
              <tr key={i} className="border-t border-line">
                <td className="tabular whitespace-nowrap px-2 py-1 font-medium">
                  {fmtPrice(p, 2)} <span className="text-[10px] text-muted">{fmtSigned(((p - spot) / spot) * 100, 1)}%</span>
                </td>
                {grid[i].map((v, j) => {
                  const a = Math.min(0.55, (Math.abs(v) / maxAbs) * 0.55 + 0.05);
                  return (
                    <td
                      key={j}
                      className="tabular px-1.5 text-right"
                      style={{ background: `color-mix(in srgb, ${v >= 0 ? UP : DOWN} ${(a * 100).toFixed(0)}%, transparent)` }}
                      title={`${fmtPrice(p, 2)} · ${fmtUsd(v)}`}
                    >
                      {fmtUsd(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-1 text-[11px] text-muted">
        Black–Scholes values with each leg's current IV{scen.ivShift ? ` shifted ${scen.ivShift > 0 ? '+' : ''}${Math.round(scen.ivShift * 100)}%` : ''}; the expiry column uses intrinsic value for legs
        expiring then.
      </div>
    </section>
  );
}
