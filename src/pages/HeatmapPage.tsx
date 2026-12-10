import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { hierarchy, treemap, treemapSquarify } from 'd3-hierarchy';
import { Loader2 } from 'lucide-react';
import { fetchHeatmap, fetchPredefined, fetchQuotes } from '../lib/api';
import { useAsync } from '../hooks/common';
import { useQuoteStore, useSubscribe } from '../lib/stream';
import { displaySymbol, fmtCompact, fmtPct, fmtPrice, isNum } from '../lib/format';
import type { HeatmapItem } from '../../shared/types';
import { Tabs } from '../components/ui';

const ETF_GROUPS: Record<string, string[]> = {
  'US broad market': ['SPY', 'VOO', 'IVV', 'VTI', 'QQQ', 'DIA', 'IWM', 'RSP', 'MDY', 'IJR'],
  Sectors: ['XLK', 'XLF', 'XLV', 'XLY', 'XLC', 'XLI', 'XLP', 'XLE', 'XLB', 'XLRE', 'XLU', 'SMH', 'XBI', 'KRE', 'ITB'],
  International: ['VEA', 'VWO', 'EFA', 'EEM', 'IEFA', 'FXI', 'EWJ', 'INDA', 'EWZ', 'EWG', 'EWU', 'EWT', 'EWY'],
  'Fixed income': ['AGG', 'BND', 'TLT', 'IEF', 'SHY', 'LQD', 'HYG', 'JNK', 'TIP', 'MUB', 'BIL', 'SGOV'],
  Commodities: ['GLD', 'IAU', 'SLV', 'USO', 'UNG', 'DBC', 'PDBC', 'CPER'],
  Thematic: ['ARKK', 'IBIT', 'FBTC', 'ETHA', 'TAN', 'ICLN', 'LIT', 'BOTZ', 'HACK', 'JETS', 'SOXX', 'IGV'],
  'Dividend & factor': ['SCHD', 'VYM', 'DVY', 'NOBL', 'VIG', 'QUAL', 'MTUM', 'USMV', 'VLUE', 'SPLV'],
  Leveraged: ['TQQQ', 'SQQQ', 'SPXL', 'SOXL', 'SOXS', 'UVXY', 'TNA', 'LABU'],
};

type Source = 'stocks' | 'etfs' | 'crypto';
type ColorBy = 'day' | 'w52' | 'hi52';
type SizeBy = 'cap' | 'volume' | 'equal';

const STOPS: [number, string][] = [
  [-3, '#f63538'],
  [-2, '#bf4045'],
  [-1, '#8b444e'],
  [0, '#414554'],
  [1, '#35764e'],
  [2, '#2f9e4f'],
  [3, '#30cc5a'],
];
function heatColor(v: number | undefined, scale = 1) {
  if (!isNum(v)) return '#414554';
  const x = v / scale;
  if (x <= STOPS[0][0]) return STOPS[0][1];
  if (x >= STOPS[STOPS.length - 1][0]) return STOPS[STOPS.length - 1][1];
  for (let i = 0; i < STOPS.length - 1; i++) {
    const [a, ca] = STOPS[i],
      [b, cb] = STOPS[i + 1];
    if (x >= a && x <= b) {
      const t = (x - a) / (b - a);
      const p = (c: string, k: number) => parseInt(c.slice(k, k + 2), 16);
      const mix = (k: number) => Math.round(p(ca, k) + (p(cb, k) - p(ca, k)) * t);
      return `rgb(${mix(1)},${mix(3)},${mix(5)})`;
    }
  }
  return '#414554';
}

export default function HeatmapPage() {
  const nav = useNavigate();
  const [source, setSource] = useState<Source>('stocks');
  const [perSector, setPerSector] = useState(60);
  const [colorBy, setColorBy] = useState<ColorBy>('day');
  const [sizeBy, setSizeBy] = useState<SizeBy>('cap');
  const [hover, setHover] = useState<{ item: HeatmapItem; x: number; y: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  const data = useAsync<HeatmapItem[]>(
    async () => {
      if (source === 'stocks') return fetchHeatmap(perSector);
      if (source === 'crypto') {
        const r = await fetchPredefined('all_cryptocurrencies_us', 100);
        return r.quotes
          .filter((q) => q.marketCap && !/USD[TC]-/.test(q.symbol) && !['USDT-USD', 'USDC-USD', 'DAI-USD'].includes(q.symbol))
          .map((q) => ({ symbol: q.symbol, name: q.shortName ?? q.name, sector: (q.marketCap ?? 0) > 50e9 ? 'Large caps' : (q.marketCap ?? 0) > 5e9 ? 'Mid caps' : 'Small caps', marketCap: q.marketCap ?? 0, changePercent: q.changePercent, price: q.price }));
      }
      const all = Object.entries(ETF_GROUPS).flatMap(([g, syms]) => syms.map((s) => [g, s] as const));
      const qs = await fetchQuotes(all.map((x) => x[1]));
      const m = new Map(qs.map((q) => [q.symbol, q]));
      return all
        .map(([g, s]) => {
          const q = m.get(s);
          return q ? { symbol: s, name: q.shortName ?? q.name, sector: g, marketCap: q.marketCap || (q.avgVolume ?? 1) * q.price, changePercent: q.changePercent, price: q.price } : null;
        })
        .filter(Boolean) as HeatmapItem[];
    },
    [source, perSector],
    60_000,
  );

  const items = data.data ?? [];
  useSubscribe(items.map((i) => i.symbol));
  const quotes = useQuoteStore((s) => s.quotes);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const metric = (it: HeatmapItem) => {
    const q = quotes[it.symbol];
    if (colorBy === 'w52') return q?.fiftyTwoWeekChangePercent;
    if (colorBy === 'hi52') return q?.fiftyTwoWeekHigh ? (((q.price ?? it.price) - q.fiftyTwoWeekHigh) / q.fiftyTwoWeekHigh) * 100 : undefined;
    return q?.changePercent ?? it.changePercent;
  };
  const colorScale = colorBy === 'day' ? 1 : colorBy === 'w52' ? 10 : 8;

  const layout = useMemo(() => {
    if (!items.length || !size.w || !size.h) return null;
    const groups = new Map<string, HeatmapItem[]>();
    for (const it of items) {
      if (!groups.has(it.sector)) groups.set(it.sector, []);
      groups.get(it.sector)!.push(it);
    }
    const weight = (it: HeatmapItem) => (sizeBy === 'equal' ? 1 : sizeBy === 'volume' ? (quotes[it.symbol]?.volume ?? 0) * (quotes[it.symbol]?.price ?? it.price) : it.marketCap);
    type Node = { name: string; children?: Node[]; item?: HeatmapItem; value?: number };
    const root = hierarchy<Node>({ name: 'root', children: [...groups].map(([name, list]) => ({ name, children: list.map((item) => ({ name: item.symbol, item, value: Math.max(weight(item), 1) })) })) })
      .sum((d) => d.value ?? 0)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    return treemap<Node>().tile(treemapSquarify.ratio(1.2)).size([size.w, size.h]).paddingOuter(1).paddingTop((d) => (d.depth === 1 ? 17 : 0)).paddingInner(1).round(true)(root);
    // quotes intentionally excluded for size-by-cap so tiles don't jitter on every tick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, size, sizeBy, sizeBy === 'volume' ? quotes : null]);

  const sectorStats = useMemo(() => {
    const m = new Map<string, { cap: number; w: number }>();
    for (const it of items) {
      const s = m.get(it.sector) ?? { cap: 0, w: 0 };
      const cp = quotes[it.symbol]?.changePercent ?? it.changePercent;
      s.cap += it.marketCap;
      s.w += it.marketCap * (cp ?? 0);
      m.set(it.sector, s);
    }
    return m;
  }, [items, quotes]);

  return (
    <div className="flex h-full flex-col">
      <div className="pt-safe shrink-0 border-b border-line">
        <div className="flex flex-wrap items-center gap-2 px-3 pt-2">
          <h1 className="text-lg font-bold">Heatmaps</h1>
          {data.loading && <Loader2 size={14} className="animate-spin text-muted" />}
        </div>
        <Tabs
          className="px-1"
          value={source}
          onChange={setSource}
          tabs={[
            { id: 'stocks', label: 'Stocks' },
            { id: 'etfs', label: 'ETFs' },
            { id: 'crypto', label: 'Crypto' },
          ]}
        />
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto px-3 py-2 text-xs">
          <span className="text-muted">Color:</span>
          {(
            [
              ['day', 'Day change'],
              ['w52', '52W change'],
              ['hi52', 'From 52W high'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} className={`chip ${colorBy === k ? 'active' : ''}`} onClick={() => setColorBy(k)}>
              {l}
            </button>
          ))}
          <span className="ml-2 text-muted">Size:</span>
          {(
            [
              ['cap', source === 'etfs' ? 'Assets' : 'Market cap'],
              ['volume', '$ Volume'],
              ['equal', 'Equal'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} className={`chip ${sizeBy === k ? 'active' : ''}`} onClick={() => setSizeBy(k)}>
              {l}
            </button>
          ))}
          {source === 'stocks' && (
            <>
              <span className="ml-2 text-muted">Per sector:</span>
              <select className="chip bg-panel" value={perSector} onChange={(e) => setPerSector(Number(e.target.value))}>
                {[20, 40, 60, 100, 150, 250].map((n) => (
                  <option key={n} value={n}>
                    {n} ({n * 11} stocks)
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>
      <div ref={boxRef} className="relative min-h-0 flex-1 overflow-hidden bg-[#1e222d]" onMouseLeave={() => setHover(null)}>
        {layout?.children?.map((sector) => {
          const st = sectorStats.get(sector.data.name);
          const avg = st && st.cap ? st.w / st.cap : undefined;
          return (
            <div key={sector.data.name}>
              <div
                className="absolute truncate px-1 text-[11px] font-semibold uppercase text-white/90"
                style={{ left: sector.x0, top: sector.y0, width: sector.x1 - sector.x0, height: 16, lineHeight: '16px' }}
              >
                {sector.data.name} {isNum(avg) && colorBy === 'day' && <span className={avg >= 0 ? 'text-[#30cc5a]' : 'text-[#f63538]'}>{fmtPct(avg)}</span>}
              </div>
              {sector.leaves().map((leaf) => {
                const it = leaf.data.item!;
                const w = leaf.x1 - leaf.x0,
                  h = leaf.y1 - leaf.y0;
                const m = metric(it);
                const fs = Math.max(8, Math.min(28, Math.sqrt(w * h) / 5));
                const showText = w > 28 && h > 18;
                return (
                  <button
                    key={it.symbol}
                    className="absolute flex flex-col items-center justify-center overflow-hidden text-white transition-[filter] hover:brightness-125"
                    style={{ left: leaf.x0, top: leaf.y0, width: w, height: h, background: heatColor(m, colorScale) }}
                    onClick={() => nav(`/symbol/${encodeURIComponent(it.symbol)}`)}
                    onMouseMove={(e) => setHover({ item: it, x: e.clientX, y: e.clientY })}
                  >
                    {showText && (
                      <>
                        <span className="font-semibold leading-tight" style={{ fontSize: fs }}>
                          {displaySymbol(it.symbol).replace(/USD$/, '')}
                        </span>
                        {h > fs * 2.2 && (
                          <span className="tabular leading-tight opacity-90" style={{ fontSize: fs * 0.7 }}>
                            {fmtPct(m)}
                          </span>
                        )}
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
        {data.error && <div className="absolute inset-0 flex items-center justify-center text-sm text-white/70">{data.error}</div>}
      </div>
      <div className="flex shrink-0 items-center justify-center gap-0 py-1.5">
        {STOPS.map(([v, c]) => (
          <span key={v} className="px-2 py-0.5 text-[11px] text-white" style={{ background: c }}>
            {v > 0 ? '+' : ''}
            {v * colorScale}%
          </span>
        ))}
      </div>
      {hover && (
        <div className="pointer-events-none fixed z-50 w-56 rounded-lg border border-line bg-panel p-3 text-sm shadow-xl" style={{ left: Math.min(hover.x + 14, innerWidth - 240), top: Math.min(hover.y + 14, innerHeight - 140) }}>
          <div className="font-semibold">{displaySymbol(hover.item.symbol)}</div>
          <div className="truncate text-xs text-muted">{hover.item.name}</div>
          <div className="mt-1 flex justify-between">
            <span className="tabular">{fmtPrice(quotes[hover.item.symbol]?.price ?? hover.item.price)}</span>
            <span className={`tabular ${(metric(hover.item) ?? 0) >= 0 ? 'up' : 'down'}`}>{fmtPct(metric(hover.item))}</span>
          </div>
          <div className="text-xs text-muted">
            {hover.item.sector} · {source === 'etfs' ? 'Assets' : 'Mkt cap'} {fmtCompact(hover.item.marketCap)}
          </div>
        </div>
      )}
    </div>
  );
}
