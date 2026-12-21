import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Columns3, RotateCcw } from 'lucide-react';
import type { ExpirySummary } from '../../../shared/types';
import { daysTo, fmtExpiryLong, isMonthly, type EnrichedContract, type MarketEnv } from '../../../shared/options';
import { changeClass, fmtCompact, fmtPct, fmtPrice, isNum } from '../../lib/format';
import { useIsMobile } from '../../hooks/common';
import { useQuote } from '../../lib/stream';
import { DEFAULT_COLUMNS, DEFAULT_MOBILE_COLUMNS, useOptions, type ChainCol, type ChainLayout } from '../../store/options';
import { Empty, Popover, Spinner, useMenu } from '../ui';
import { enrichChain, useChains, useEnv, useOverview, type EnrichedChain } from './data';
import { addContractLeg, fmtIv, fmtSigned, optPx, useContractMenu } from './common';

interface ColDef {
  label: string;
  title: string;
  group: 'Price' | 'Activity' | 'Greeks' | 'Value';
  render: (c: EnrichedContract) => string;
  cls?: (c: EnrichedContract) => string;
}

const g = (c: EnrichedContract, k: 'delta' | 'gamma' | 'theta' | 'vega' | 'rho', d: number) => (c.greeks ? (Math.abs(c.greeks[k]) < 0.5 * 10 ** -d ? (0).toFixed(d) : c.greeks[k].toFixed(d)) : '—');

export const COLS: Record<ChainCol, ColDef> = {
  last: { label: 'Last', title: 'Last trade price', group: 'Price', render: (c) => optPx(c.last) },
  chg: { label: 'Chg', title: 'Change since the previous close', group: 'Price', render: (c) => fmtSigned(c.change), cls: (c) => changeClass(c.change) },
  chgPct: { label: 'Chg%', title: 'Percent change since the previous close', group: 'Price', render: (c) => fmtPct(c.changePct, 1), cls: (c) => changeClass(c.changePct) },
  bid: { label: 'Bid', title: 'Bid · click to sell in the strategy builder', group: 'Price', render: (c) => optPx(c.bid) },
  ask: { label: 'Ask', title: 'Ask · click to buy in the strategy builder', group: 'Price', render: (c) => optPx(c.ask) },
  mid: { label: 'Mid', title: 'Midpoint of bid and ask (last trade without a quote)', group: 'Price', render: (c) => optPx(c.mid) },
  spread: { label: 'Spread', title: 'Bid/ask spread as % of mid', group: 'Price', render: (c) => (isNum(c.spreadPct) ? `${c.spreadPct.toFixed(0)}%` : '—') },
  vol: { label: 'Vol', title: 'Volume today', group: 'Activity', render: (c) => fmtCompact(c.volume) },
  oi: { label: 'OI', title: 'Open interest', group: 'Activity', render: (c) => fmtCompact(c.oi) },
  volOi: {
    label: 'Vol/OI',
    title: 'Volume ÷ open interest (above 1 = unusual activity)',
    group: 'Activity',
    render: (c) => (c.oi ? ((c.volume ?? 0) / c.oi).toFixed(2) : c.volume ? '∞' : '—'),
    cls: (c) => (c.oi && (c.volume ?? 0) / c.oi > 1 ? 'text-[#e67700] font-semibold' : ''),
  },
  iv: { label: 'IV', title: 'Implied volatility solved from the mid price', group: 'Greeks', render: (c) => fmtIv(c.vol) },
  delta: { label: 'Δ', title: 'Delta: option price change per $1 in the underlying', group: 'Greeks', render: (c) => g(c, 'delta', 2) },
  gamma: { label: 'Γ', title: 'Gamma: change in delta per $1 in the underlying', group: 'Greeks', render: (c) => g(c, 'gamma', 4) },
  theta: { label: 'Θ', title: 'Theta: value lost per calendar day', group: 'Greeks', render: (c) => g(c, 'theta', 3) },
  vega: { label: 'Vega', title: 'Vega: value change per 1 point of IV', group: 'Greeks', render: (c) => g(c, 'vega', 3) },
  rho: { label: 'ρ', title: 'Rho: value change per 1% in interest rates', group: 'Greeks', render: (c) => g(c, 'rho', 3) },
  theo: { label: 'Theo', title: 'Theoretical value from the smoothed volatility smile', group: 'Value', render: (c) => optPx(c.theo) },
  edge: {
    label: 'Edge',
    title: 'Mid minus theoretical value: positive = rich against the smile, negative = cheap',
    group: 'Value',
    render: (c) => (isNum(c.mid) && isNum(c.theo) ? fmtSigned(c.mid - c.theo) : '—'),
    cls: (c) => (isNum(c.mid) && isNum(c.theo) && Math.abs(c.mid - c.theo) > 0.05 ? (c.mid > c.theo ? 'down' : 'up') : 'text-muted'),
  },
  intrinsic: { label: 'Intr.', title: 'Intrinsic value', group: 'Value', render: (c) => optPx(c.intrinsic) },
  extrinsic: { label: 'Extr.', title: 'Extrinsic (time) value', group: 'Value', render: (c) => optPx(c.extrinsic) },
  breakeven: { label: 'B/E', title: 'Breakeven price at expiry when bought at mid', group: 'Value', render: (c) => (isNum(c.breakeven) ? fmtPrice(c.breakeven, 2) : '—') },
  bePct: { label: 'B/E %', title: 'Underlying move needed to break even at expiry', group: 'Value', render: (c) => fmtPct(c.breakevenPct, 1) },
  probItm: { label: 'P(ITM)', title: 'Risk-neutral probability of expiring in the money', group: 'Value', render: (c) => (isNum(c.probItm) ? `${(c.probItm * 100).toFixed(0)}%` : '—') },
  leverage: { label: 'Lev.', title: 'Elasticity: % change in the option per 1% move in the underlying', group: 'Value', render: (c) => (isNum(c.leverage) ? `${Math.abs(c.leverage).toFixed(1)}×` : '—') },
};
const ALL_COLS = Object.keys(COLS) as ChainCol[];
const STRIKE_COUNTS = [8, 12, 20, 30, 50, 0];
const LAYOUTS: { id: ChainLayout; label: string }[] = [
  { id: 'side', label: 'Side by side' },
  { id: 'stacked', label: 'Stacked' },
  { id: 'calls', label: 'Calls' },
  { id: 'puts', label: 'Puts' },
];

function ColumnPicker({ mobile }: { mobile: boolean }) {
  const menu = useMenu();
  const cols = useOptions((s) => (mobile ? s.mobileColumns : s.columns));
  const setPrefs = useOptions((s) => s.setPrefs);
  const set = (next: ChainCol[]) => setPrefs(mobile ? { mobileColumns: next } : { columns: next });
  const toggle = (c: ChainCol) => {
    if (cols.includes(c) && cols.length <= 1) return;
    set(cols.includes(c) ? cols.filter((x) => x !== c) : ALL_COLS.filter((x) => x === c || cols.includes(x)));
  };
  return (
    <>
      <button className="chip" onClick={(e) => menu.show(e.currentTarget)} title="Choose columns">
        <Columns3 size={13} /> Columns
      </button>
      <Popover anchor={menu.anchor} open={menu.open} onClose={menu.close} align="right" title="Columns">
        <div className="w-full p-2 md:w-[300px]">
          {(['Price', 'Activity', 'Greeks', 'Value'] as const).map((grp) => (
            <div key={grp} className="mb-1">
              <div className="px-1 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{grp}</div>
              <div className="flex flex-wrap gap-1">
                {ALL_COLS.filter((c) => COLS[c].group === grp).map((c) => (
                  <button key={c} className={`chip ${cols.includes(c) ? 'active' : ''}`} title={COLS[c].title} onClick={() => toggle(c)}>
                    {COLS[c].label}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <button className="mt-2 flex items-center gap-1 px-1 text-xs text-accent" onClick={() => set(mobile ? DEFAULT_MOBILE_COLUMNS : DEFAULT_COLUMNS)}>
            <RotateCcw size={12} /> Reset to default
          </button>
        </div>
      </Popover>
    </>
  );
}

/** Full options chain for an underlying: every expiration as a collapsible section. */
export function OptionChainView({ symbol, initialExp, onBuilder }: { symbol: string; initialExp?: number; onBuilder?: () => void }) {
  const mobile = useIsMobile();
  const ov = useOverview(symbol);
  // The nearest chain doubles as the expiration list when the overview is slow or unavailable.
  const base = useChains(symbol);
  const prefs = useOptions();
  const [filter, setFilter] = useState<'all' | 'weekly' | 'monthly'>('all');
  const [open, setOpen] = useState<Set<number>>(new Set());
  const exps: ExpirySummary[] = useMemo(
    () =>
      ov.data?.expirations.length
        ? ov.data.expirations
        : (base.data?.expirations ?? []).map((e) => ({ expiration: e, callVolume: 0, putVolume: 0, callOI: 0, putOI: 0, contracts: 0 })),
    [ov.data, base.data],
  );
  useEffect(() => {
    if (!exps.length) return;
    setOpen((cur) => (cur.size ? cur : new Set([initialExp && exps.some((e) => e.expiration === initialExp) ? initialExp : exps[0].expiration])));
  }, [exps, initialExp]);

  const spot = useQuote(symbol)?.price ?? ov.data?.underlying?.price ?? base.data?.underlying?.price;
  if ((ov.loading && base.loading) || (!exps.length && (ov.loading || base.loading))) return <Spinner className="m-6" />;
  if (!exps.length) return <Empty>No options are listed for {symbol}.</Empty>;
  const shown = exps.filter((e) => filter === 'all' || (filter === 'monthly') === isMonthly(e.expiration));
  const cols = mobile ? prefs.mobileColumns : prefs.columns;

  return (
    <div>
      <div className="no-scrollbar mb-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
        <select className="input h-7 shrink-0 text-xs" value={prefs.layout} onChange={(e) => prefs.setPrefs({ layout: e.target.value as ChainLayout })} title="Layout">
          {LAYOUTS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
        <select className="input h-7 shrink-0 text-xs" value={prefs.strikes} onChange={(e) => prefs.setPrefs({ strikes: Number(e.target.value) })} title="Strikes around the money">
          {STRIKE_COUNTS.map((n) => (
            <option key={n} value={n}>
              {n ? `${n} strikes` : 'All strikes'}
            </option>
          ))}
        </select>
        {(['all', 'weekly', 'monthly'] as const).map((f) => (
          <button key={f} className={`chip shrink-0 ${filter === f ? 'active' : ''}`} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All expirations' : f === 'weekly' ? 'Weeklies' : 'Monthlies'}
          </button>
        ))}
        <button className={`chip shrink-0 ${prefs.bars ? 'active' : ''}`} onClick={() => prefs.setPrefs({ bars: !prefs.bars })} title="Bars behind volume and open interest">
          Vol/OI bars
        </button>
        <span className="flex-1" />
        <ColumnPicker mobile={mobile} />
      </div>
      <div className="mb-2 text-[11px] text-muted">
        {mobile ? 'Tap' : 'Click'} <b>Bid</b> to sell or <b>Ask</b> to buy into the strategy builder; {mobile ? 'tap' : 'click'} any other cell for the contract menu. Shaded = in the money. Greeks use IV solved from the mid
        price. Option quotes are delayed about 15 minutes.
      </div>
      {shown.length === 0 ? (
        <Empty>No {filter === 'weekly' ? 'weekly' : 'monthly'} expirations listed.</Empty>
      ) : (
        <div className="overflow-hidden rounded-lg border border-line">
          {shown.map((e) => (
            <ExpirySection
              key={e.expiration}
              symbol={symbol}
              sum={e}
              spot={spot}
              open={open.has(e.expiration)}
              onToggle={() =>
                setOpen((cur) => {
                  const n = new Set(cur);
                  if (n.has(e.expiration)) n.delete(e.expiration);
                  else n.add(e.expiration);
                  return n;
                })
              }
              cols={cols}
              layout={prefs.layout}
              strikes={prefs.strikes}
              bars={prefs.bars}
              onBuilder={onBuilder}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ExpirySection(p: {
  symbol: string;
  sum: ExpirySummary;
  spot?: number;
  open: boolean;
  onToggle: () => void;
  cols: ChainCol[];
  layout: ChainLayout;
  strikes: number;
  bars: boolean;
  onBuilder?: () => void;
}) {
  const { sum: e, spot } = p;
  const dte = daysTo(e.expiration);
  const move = e.straddle;
  const pc = e.callOI ? e.putOI / e.callOI : undefined;
  return (
    <div className="border-b border-line last:border-b-0">
      <button className="flex w-full items-center gap-2 bg-panel2/60 px-2.5 py-2 text-left text-[12.5px] hover:bg-hover" onClick={p.onToggle}>
        {p.open ? <ChevronDown size={15} className="shrink-0 text-muted" /> : <ChevronRight size={15} className="shrink-0 text-muted" />}
        <span className="shrink-0 font-semibold">{fmtExpiryLong(e.expiration)}</span>
        <span className={`shrink-0 rounded px-1 text-[10px] font-semibold ${isMonthly(e.expiration) ? 'bg-accent/15 text-accent' : 'bg-hover text-muted'}`}>{isMonthly(e.expiration) ? 'M' : 'W'}</span>
        <span className="shrink-0 text-muted">{dte}d</span>
        <span className="flex-1" />
        <span className="hidden gap-4 text-muted sm:flex">
          {isNum(e.atmIv) && (
            <span title="At-the-money implied volatility">
              IV <span className="tabular text-fg">{fmtIv(e.atmIv)}</span>
            </span>
          )}
          {isNum(move) && isNum(spot) && (
            <span title="Expected move: price of the at-the-money straddle">
              ± <span className="tabular text-fg">{move.toFixed(2)}</span> ({((move / spot) * 100).toFixed(1)}%)
            </span>
          )}
          {isNum(pc) && (
            <span title="Put/call open-interest ratio" className="hidden md:inline">
              P/C <span className="tabular text-fg">{pc.toFixed(2)}</span>
            </span>
          )}
          {isNum(e.maxPain) && (
            <span title="Max pain: strike where option holders' payout is smallest" className="hidden lg:inline">
              Max pain <span className="tabular text-fg">{fmtPrice(e.maxPain, 2)}</span>
            </span>
          )}
          {e.callVolume + e.putVolume > 0 && (
            <span title="Contracts traded today" className="hidden lg:inline">
              Vol <span className="tabular text-fg">{fmtCompact(e.callVolume + e.putVolume)}</span>
            </span>
          )}
        </span>
        {isNum(e.atmIv) && <span className="tabular text-muted sm:hidden">{fmtIv(e.atmIv)}</span>}
      </button>
      {p.open && <ExpiryChain {...p} />}
    </div>
  );
}

function ExpiryChain(p: { symbol: string; sum: ExpirySummary; cols: ChainCol[]; layout: ChainLayout; strikes: number; bars: boolean; onBuilder?: () => void }) {
  const data = useChains(p.symbol, [p.sum.expiration]);
  const env = useEnv(p.symbol, data.data);
  const chain = useMemo(() => (data.data?.chains[0] && env ? enrichChain(data.data.chains[0], env) : undefined), [data.data, env]);
  if (data.loading && !data.data) return <Spinner className="m-4" />;
  if (!chain || !env) return <Empty>{data.error ?? 'No contracts for this expiration.'}</Empty>;
  return <ChainTable underlying={p.symbol} chain={chain} env={env} cols={p.cols} layout={p.layout} strikes={p.strikes} bars={p.bars} onBuilder={p.onBuilder} />;
}

export function ChainTable(p: {
  underlying: string;
  chain: EnrichedChain;
  env: MarketEnv;
  cols: ChainCol[];
  layout: ChainLayout;
  strikes: number;
  bars: boolean;
  onBuilder?: () => void;
}) {
  const { chain, env, cols, layout } = p;
  const menu = useContractMenu(p.underlying, p.onBuilder);
  const legs = useOptions((s) => s.drafts[p.underlying]);
  const legSide = useMemo(() => new Map((legs ?? []).filter((l) => l.symbol).map((l) => [l.symbol!, Math.sign(l.qty)])), [legs]);
  const rows = useMemo(() => {
    const cm = new Map(chain.calls.map((c) => [c.strike, c]));
    const pm = new Map(chain.puts.map((c) => [c.strike, c]));
    let list = chain.strikes.map((k) => ({ k, c: cm.get(k), p: pm.get(k) }));
    if (p.strikes && list.length > p.strikes) {
      const atm = list.findIndex((r) => r.k >= env.spot);
      const mid = atm < 0 ? list.length - 1 : atm;
      const half = Math.floor(p.strikes / 2);
      const start = Math.max(0, Math.min(mid - half, list.length - p.strikes));
      list = list.slice(start, start + p.strikes);
    }
    return list;
  }, [chain, env.spot, p.strikes]);
  const maxOf = (k: 'volume' | 'oi') => Math.max(1, ...[...chain.calls, ...chain.puts].map((c) => c[k] ?? 0));
  const maxVol = maxOf('volume'),
    maxOi = maxOf('oi');
  const atmIdx = rows.findIndex((r) => r.k >= env.spot);

  const cell = (o: EnrichedContract | undefined, col: ChainCol, itm: boolean) => {
    const def = COLS[col];
    const bg = itm ? 'bg-accent/[0.07]' : '';
    if (!o) return <td key={col} className={`px-1.5 text-right text-muted ${bg}`} />;
    const side = legSide.get(o.symbol);
    const clickable = col === 'bid' || col === 'ask';
    const barPct = p.bars && (col === 'vol' || col === 'oi') ? ((col === 'vol' ? (o.volume ?? 0) / maxVol : (o.oi ?? 0) / maxOi) * 100).toFixed(1) : null;
    return (
      <td
        key={col}
        title={clickable ? `${col === 'bid' ? 'Sell' : 'Buy'} ${o.type} ${o.strike}` : undefined}
        className={`tabular relative cursor-pointer whitespace-nowrap px-1.5 py-1.5 text-right ${bg} ${def.cls?.(o) ?? ''} ${
          clickable ? (col === 'bid' ? 'hover:bg-down/20' : 'hover:bg-up/20') : 'hover:bg-hover'
        } ${col === 'delta' || col === 'gamma' || col === 'theta' || col === 'vega' || col === 'rho' ? 'text-muted' : ''}`}
        onClick={(e) => {
          if (col === 'bid') {
            addContractLeg(p.underlying, o, -1);
            p.onBuilder?.();
          } else if (col === 'ask') {
            addContractLeg(p.underlying, o, 1);
            p.onBuilder?.();
          } else menu.show(e.currentTarget, o);
        }}
      >
        {barPct && <span className="absolute inset-y-1 right-0 rounded-l-sm bg-accent/15" style={{ width: `${barPct}%` }} />}
        <span className="relative">
          {clickable && side === (col === 'ask' ? 1 : -1) && <span className={`mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle ${col === 'ask' ? 'bg-up' : 'bg-down'}`} />}
          {def.render(o)}
        </span>
      </td>
    );
  };

  const head = (
    <>
      {cols.map((c) => (
        <th key={c} className="whitespace-nowrap px-1.5 py-1.5 text-right font-medium" title={COLS[c].title}>
          {COLS[c].label}
        </th>
      ))}
    </>
  );
  const strikeCell = (k: number) => <td className="tabular bg-panel2 px-2 py-1.5 text-center font-semibold">{fmtPrice(k, k % 1 ? 2 : 0)}</td>;
  const spotRow = (span: number) => (
    <tr>
      <td colSpan={span} className="border-y border-accent bg-accent/10 py-0.5 text-center text-[11px] font-semibold text-accent">
        Underlying {fmtPrice(env.spot, 2)}
      </td>
    </tr>
  );

  const single = (kind: 'call' | 'put') => {
    const span = cols.length + 1;
    return (
      <table className="w-full text-[12px]">
        <thead className="sticky top-0 z-[1] bg-panel text-muted">
          <tr className="border-b border-line">
            <th className="bg-panel2 px-2 text-center font-medium">
              <span className={kind === 'call' ? 'text-up' : 'text-down'}>{kind === 'call' ? 'CALLS' : 'PUTS'}</span>
            </th>
            {head}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ k, c, p: put }, i) => {
            const o = kind === 'call' ? c : put;
            const itm = kind === 'call' ? k < env.spot : k > env.spot;
            return (
              <Fragment key={k}>
                {i === atmIdx && spotRow(span)}
                <tr className="border-b border-line">
                  {strikeCell(k)}
                  {cols.map((col) => cell(o, col, itm))}
                </tr>
              </Fragment>
            );
          })}
          {atmIdx === -1 && rows.length > 0 && spotRow(span)}
        </tbody>
      </table>
    );
  };

  return (
    <div className="max-h-[70vh] overflow-auto">
      {layout === 'side' ? (
        <table className="w-full text-[12px]">
          <thead className="sticky top-0 z-[1] bg-panel text-muted">
            <tr className="text-[11px]">
              <th colSpan={cols.length} className="pt-1 text-center font-semibold text-up">
                CALLS
              </th>
              <th className="bg-panel2" />
              <th colSpan={cols.length} className="pt-1 text-center font-semibold text-down">
                PUTS
              </th>
            </tr>
            <tr className="border-b border-line">
              {head}
              <th className="bg-panel2 px-2 text-center font-medium">Strike</th>
              {head}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ k, c, p: put }, i) => (
              <Fragment key={k}>
                {i === atmIdx && spotRow(cols.length * 2 + 1)}
                <tr className="border-b border-line">
                  {cols.map((col) => cell(c, col, k < env.spot))}
                  {strikeCell(k)}
                  {cols.map((col) => cell(put, col, k > env.spot))}
                </tr>
              </Fragment>
            ))}
            {atmIdx === -1 && rows.length > 0 && spotRow(cols.length * 2 + 1)}
          </tbody>
        </table>
      ) : layout === 'stacked' ? (
        <>
          {single('call')}
          <div className="h-2 bg-panel2" />
          {single('put')}
        </>
      ) : (
        single(layout === 'calls' ? 'call' : 'put')
      )}
      {menu.element}
    </div>
  );
}
