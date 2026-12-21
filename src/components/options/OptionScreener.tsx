import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check, Play, Plus, Star } from 'lucide-react';
import { daysTo, enrichContract, fmtExpiryShort, parseOcc, type EnrichedContract } from '../../../shared/options';
import { fetchOptions } from '../../lib/api';
import { downloadFile, fmtCompact, fmtPct, fmtPrice, isNum } from '../../lib/format';
import { isSection, useActiveList, useWatchlists } from '../../store/watchlists';
import { Spinner, toast } from '../ui';
import { addContractLeg, fmtIv, optPx } from './common';

interface Filters {
  symbols: string;
  type: 'both' | 'call' | 'put';
  dteMin: number;
  dteMax: number;
  deltaMin: number;
  deltaMax: number;
  otmMin: number;
  otmMax: number;
  minVolume: number;
  minOi: number;
  ivMin: number;
  ivMax: number;
  maxSpread: number;
  unusual: boolean;
}

const BASE: Omit<Filters, 'symbols'> = { type: 'both', dteMin: 0, dteMax: 60, deltaMin: 0, deltaMax: 1, otmMin: -100, otmMax: 100, minVolume: 0, minOi: 0, ivMin: 0, ivMax: 500, maxSpread: 100, unusual: false };

type SortKey = 'symbol' | 'strike' | 'dte' | 'mid' | 'volume' | 'oi' | 'volOi' | 'iv' | 'delta' | 'theta' | 'probItm' | 'yield' | 'otm';

const PRESETS: { id: string; label: string; f: Partial<Filters>; sort: SortKey; hint: string }[] = [
  { id: 'unusual', label: 'Unusual activity', f: { unusual: true, minVolume: 100 }, sort: 'volOi', hint: 'Volume above open interest: new positions opening today' },
  { id: 'active', label: 'Most active', f: { minVolume: 1 }, sort: 'volume', hint: 'Highest volume today' },
  { id: 'cc', label: 'Covered calls', f: { type: 'call', dteMin: 14, dteMax: 50, deltaMin: 0.15, deltaMax: 0.35, minOi: 50 }, sort: 'yield', hint: 'OTM calls to sell against shares, by annualised premium yield' },
  { id: 'csp', label: 'Cash-secured puts', f: { type: 'put', dteMin: 14, dteMax: 50, deltaMin: 0.15, deltaMax: 0.35, minOi: 50 }, sort: 'yield', hint: 'OTM puts to sell, by annualised premium yield on the cash secured' },
  { id: 'lotto', label: 'Cheap OTM', f: { dteMin: 7, dteMax: 60, deltaMin: 0.05, deltaMax: 0.2, minVolume: 10 }, sort: 'volume', hint: 'Low-delta contracts with some activity' },
  { id: 'leaps', label: 'LEAPS', f: { type: 'call', dteMin: 270, dteMax: 1200, deltaMin: 0.6, deltaMax: 0.9 }, sort: 'dte', hint: 'Long-dated in-the-money calls as a stock replacement' },
  { id: 'highiv', label: 'Highest IV', f: { minVolume: 10, dteMin: 7 }, sort: 'iv', hint: 'Richest premiums by implied volatility' },
];

type Row = EnrichedContract & { underlying: string; otm: number; yield?: number };

const sortVal = (r: Row, k: SortKey): number | string | undefined =>
  k === 'symbol'
    ? r.underlying
    : k === 'volOi'
      ? r.oi
        ? (r.volume ?? 0) / r.oi
        : r.volume
          ? 1e9
          : 0
      : k === 'delta'
        ? r.greeks
          ? Math.abs(r.greeks.delta)
          : undefined
        : k === 'theta'
          ? r.greeks?.theta
          : k === 'iv'
            ? r.vol
            : k === 'mid'
              ? r.mid
              : (r as unknown as Record<string, number | undefined>)[k];

function DraftNumInput({ value, onChange, step = 1 }: { value: number; onChange: (n: number) => void; step?: number }) {
  const [text, setText] = useState(() => String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);
  return (
    <input
      type="text"
      inputMode="decimal"
      step={step}
      className="input mt-0.5 h-8 w-full text-[13px] text-fg"
      value={text}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        if (raw.trim() === '' || raw === '-' || raw === '.' || raw === '-.' || raw.endsWith('.')) return;
        const n = Number(raw);
        if (Number.isFinite(n)) onChange(n);
      }}
      onBlur={() => {
        setFocused(false);
        const n = Number(text);
        if (text.trim() !== '' && Number.isFinite(n)) {
          onChange(n);
          setText(String(n));
        } else {
          setText(String(value));
        }
      }}
    />
  );
}

export function OptionScreener({ symbol }: { symbol: string }) {
  const nav = useNavigate();
  const list = useActiveList();
  const { addSymbol, removeSymbol } = useWatchlists.getState();
  const [f, setF] = useState<Filters>({ ...BASE, symbols: symbol });
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sort, setSort] = useState<{ k: SortKey; desc: boolean }>({ k: 'volume', desc: true });
  const reqId = useRef(0);
  const set = (p: Partial<Filters>) => setF((cur) => ({ ...cur, ...p }));

  const run = async (filters = f) => {
    const syms = [...new Set(filters.symbols.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(0, 12);
    if (!syms.length) return;
    const id = ++reqId.current;
    const out: Row[] = [];
    for (const sym of syms) {
      if (id !== reqId.current) return;
      setBusy(sym);
      try {
        const base = await fetchOptions(sym);
        if (id !== reqId.current) return;
        const dates = base.expirations.filter((d) => daysTo(d) >= filters.dteMin && daysTo(d) <= filters.dteMax).slice(0, 40);
        if (!dates.length) continue;
        const res = await fetchOptions(sym, dates);
        if (id !== reqId.current) return;
        const spot = res.underlying?.price;
        if (!spot) continue;
        const env = { spot, r: res.rate, q: res.divYield };
        for (const ch of res.chains)
          for (const raw of [...(filters.type !== 'put' ? ch.calls : []), ...(filters.type !== 'call' ? ch.puts : [])]) {
            const c = enrichContract(raw, env);
            const otm = ((c.type === 'call' ? c.strike - spot : spot - c.strike) / spot) * 100;
            const d = Math.abs(c.greeks?.delta ?? NaN);
            if (filters.deltaMin > 0 || filters.deltaMax < 1) if (!(d >= filters.deltaMin && d <= filters.deltaMax)) continue;
            if (otm < filters.otmMin || otm > filters.otmMax) continue;
            if ((c.volume ?? 0) < filters.minVolume || (c.oi ?? 0) < filters.minOi) continue;
            const iv = (c.vol ?? 0) * 100;
            if ((filters.ivMin > 0 || filters.ivMax < 500) && !(iv >= filters.ivMin && iv <= filters.ivMax)) continue;
            if (filters.maxSpread < 100 && !(isNum(c.spreadPct) && c.spreadPct <= filters.maxSpread)) continue;
            if (filters.unusual && !((c.volume ?? 0) > (c.oi ?? 0))) continue;
            const capital = c.type === 'put' ? c.strike : spot;
            const yld = c.mid && c.dte > 0 ? (c.mid / capital) * (365 / c.dte) * 100 : undefined;
            out.push({ ...c, underlying: sym, otm, yield: yld });
          }
      } catch {
        /* skip symbols without options */
      }
    }
    if (id !== reqId.current) return;
    setBusy(null);
    setRows(out);
  };

  const sorted = useMemo(() => {
    if (!rows) return [];
    const dir = sort.desc ? -1 : 1;
    return [...rows].sort((a, b) => {
      const x = sortVal(a, sort.k),
        y = sortVal(b, sort.k);
      const xm = x === undefined || (typeof x === 'number' && !Number.isFinite(x));
      const ym = y === undefined || (typeof y === 'number' && !Number.isFinite(y));
      if (xm && ym) return 0;
      if (xm) return 1;
      if (ym) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
  }, [rows, sort]);

  const num = (k: keyof Filters, label: string, step = 1, title?: string) => (
    <label className="flex flex-col text-[11px] text-muted" title={title}>
      {label}
      <DraftNumInput value={f[k] as number} step={step} onChange={(n) => set({ [k]: n } as Partial<Filters>)} />
    </label>
  );
  const th = (k: SortKey, label: string, cls = 'text-right') => (
    <th className={`cursor-pointer whitespace-nowrap px-1.5 py-1.5 font-medium hover:text-fg ${cls}`} onClick={() => setSort((s) => ({ k, desc: s.k === k ? !s.desc : true }))}>
      {label}
      {sort.k === k && (sort.desc ? <ArrowDown size={11} className="ml-0.5 inline" /> : <ArrowUp size={11} className="ml-0.5 inline" />)}
    </th>
  );

  return (
    <div className="space-y-3">
      <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            className="chip shrink-0"
            title={p.hint}
            onClick={() => {
              const next = { ...BASE, symbols: f.symbols, ...p.f };
              setF(next);
              setSort({ k: p.sort, desc: p.sort !== 'dte' });
              run(next);
            }}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        <label className="col-span-2 flex flex-col text-[11px] text-muted">
          Underlyings (up to 12)
          <div className="mt-0.5 flex gap-1">
            <input className="input h-8 min-w-0 flex-1 text-[13px] uppercase text-fg" value={f.symbols} onChange={(e) => set({ symbols: e.target.value })} placeholder="AAPL, MSFT, SPY" />
            <button
              className="btn-outline h-8 shrink-0 px-2 text-xs"
              title={`Use the stocks and ETFs in ${list.name}`}
              onClick={() =>
                set({
                  symbols: list.items
                    .filter((i) => !isSection(i) && !parseOcc(i) && /^(?:\^[A-Z]{2,5}|[A-Z]{1,5}(?:-[A-Z])?)$/.test(i))
                    .slice(0, 12)
                    .join(', '),
                })
              }
            >
              Watchlist
            </button>
          </div>
        </label>
        <label className="flex flex-col text-[11px] text-muted">
          Type
          <select className="input mt-0.5 h-8 text-[13px] text-fg" value={f.type} onChange={(e) => set({ type: e.target.value as Filters['type'] })}>
            <option value="both">Calls & puts</option>
            <option value="call">Calls</option>
            <option value="put">Puts</option>
          </select>
        </label>
        {num('dteMin', 'Min DTE')}
        {num('dteMax', 'Max DTE')}
        {num('deltaMin', 'Min |Δ|', 0.05)}
        {num('deltaMax', 'Max |Δ|', 0.05)}
        {num('otmMin', 'Min % OTM', 1, 'Negative = in the money')}
        {num('otmMax', 'Max % OTM', 1)}
        {num('minVolume', 'Min volume')}
        {num('minOi', 'Min open int.')}
        {num('ivMin', 'Min IV %')}
        {num('ivMax', 'Max IV %')}
        {num('maxSpread', 'Max spread %', 1, 'Bid/ask spread as % of mid')}
        <label className="flex items-end gap-1.5 pb-1.5 text-[12px]">
          <input type="checkbox" checked={f.unusual} onChange={(e) => set({ unusual: e.target.checked })} />
          Volume &gt; OI
        </label>
        <div className="flex items-end gap-1">
          <button className="btn-primary h-8 w-full" onClick={() => run()} disabled={!!busy}>
            <Play size={14} /> Scan
          </button>
        </div>
      </div>
      {busy && (
        <div className="flex items-center gap-2 text-sm text-muted">
          <Spinner /> Scanning {busy}…
        </div>
      )}
      {rows && !busy && (
        <>
          <div className="flex items-center justify-between text-xs text-muted">
            <span>
              {rows.length.toLocaleString()} contract{rows.length === 1 ? '' : 's'}
              {rows.length > 500 ? ' · showing the first 500' : ''}
            </span>
            {rows.length > 0 && (
              <button
                className="text-accent"
                onClick={() =>
                  downloadFile(
                    'options-scan.csv',
                    ['symbol,underlying,type,strike,expiry,dte,bid,ask,mid,volume,oi,iv,delta,theta,prob_itm,otm_pct,ann_yield_pct']
                      .concat(
                        sorted.map((r) =>
                          [r.symbol, r.underlying, r.type, r.strike, fmtExpiryShort(r.expiration), r.dte, r.bid, r.ask, r.mid?.toFixed(3), r.volume, r.oi, r.vol?.toFixed(4), r.greeks?.delta.toFixed(4), r.greeks?.theta.toFixed(4), r.probItm?.toFixed(4), r.otm.toFixed(2), r.yield?.toFixed(2)]
                            .map((v) => v ?? '')
                            .join(','),
                        ),
                      )
                      .join('\n'),
                    'text/csv',
                  )
                }
              >
                Export CSV
              </button>
            )}
          </div>
          <div className="max-h-[70vh] overflow-auto rounded-lg border border-line">
            <table className="w-full min-w-[980px] text-[12px]">
              <thead className="sticky top-0 z-[1] bg-panel text-muted">
                <tr className="border-b border-line">
                  {th('symbol', 'Contract', 'text-left')}
                  {th('strike', 'Strike')}
                  {th('dte', 'Expiry')}
                  {th('otm', '% OTM')}
                  {th('mid', 'Bid / Ask')}
                  {th('volume', 'Vol')}
                  {th('oi', 'OI')}
                  {th('volOi', 'Vol/OI')}
                  {th('iv', 'IV')}
                  {th('delta', 'Δ')}
                  {th('theta', 'Θ')}
                  {th('probItm', 'P(ITM)')}
                  {th('yield', 'Ann. yield')}
                  <th className="w-20" />
                </tr>
              </thead>
              <tbody>
                {sorted.slice(0, 500).map((r) => {
                  const inList = list.items.includes(r.symbol);
                  return (
                    <tr key={r.symbol} className="cursor-pointer border-b border-line hover:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(r.symbol)}`)}>
                      <td className="whitespace-nowrap px-1.5 py-1.5 font-medium">
                        {r.underlying} <span className={r.type === 'call' ? 'up' : 'down'}>{r.type === 'call' ? 'Call' : 'Put'}</span>
                      </td>
                      <td className="tabular px-1.5 text-right">{fmtPrice(r.strike, r.strike % 1 ? 2 : 0)}</td>
                      <td className="tabular whitespace-nowrap px-1.5 text-right">
                        {fmtExpiryShort(r.expiration)} <span className="text-muted">{r.dte}d</span>
                      </td>
                      <td className="tabular px-1.5 text-right">{fmtPct(r.otm, 1, false)}</td>
                      <td className="tabular whitespace-nowrap px-1.5 text-right">
                        {optPx(r.bid)} / {optPx(r.ask)}
                      </td>
                      <td className="tabular px-1.5 text-right">{fmtCompact(r.volume)}</td>
                      <td className="tabular px-1.5 text-right">{fmtCompact(r.oi)}</td>
                      <td className={`tabular px-1.5 text-right ${r.oi && (r.volume ?? 0) > r.oi ? 'font-semibold text-[#e67700]' : ''}`}>{r.oi ? ((r.volume ?? 0) / r.oi).toFixed(2) : r.volume ? '∞' : '—'}</td>
                      <td className="tabular px-1.5 text-right">{fmtIv(r.vol)}</td>
                      <td className="tabular px-1.5 text-right text-muted">{r.greeks ? r.greeks.delta.toFixed(2) : '—'}</td>
                      <td className="tabular px-1.5 text-right text-muted">{r.greeks ? r.greeks.theta.toFixed(3) : '—'}</td>
                      <td className="tabular px-1.5 text-right">{isNum(r.probItm) ? `${(r.probItm * 100).toFixed(0)}%` : '—'}</td>
                      <td className="tabular px-1.5 text-right">{isNum(r.yield) ? `${r.yield.toFixed(1)}%` : '—'}</td>
                      <td className="whitespace-nowrap px-1 text-right" onClick={(e) => e.stopPropagation()}>
                        <button
                          className={`icon-btn h-7 min-w-7 ${inList ? 'text-accent' : ''}`}
                          title={inList ? `Remove from ${list.name}` : `Add to ${list.name}`}
                          onClick={() => {
                            if (inList) removeSymbol(r.symbol);
                            else {
                              addSymbol(r.symbol);
                              toast(`Added to ${list.name}`, undefined, 'success', 2000);
                            }
                          }}
                        >
                          {inList ? <Check size={14} /> : <Star size={14} />}
                        </button>
                        <button className="icon-btn h-7 min-w-7" title="Buy in the strategy builder" onClick={() => addContractLeg(r.underlying, r, 1)}>
                          <Plus size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {!rows && !busy && <div className="py-6 text-center text-sm text-muted">Pick a preset or set filters and press Scan.</div>}
    </div>
  );
}
