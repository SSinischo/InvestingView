import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, Download, ListPlus, Loader2, Plus, Save, Trash2, X } from 'lucide-react';
import type { Quote, ScreenerFilter } from '../../shared/types';
import { fetchPredefined, runScreener } from '../lib/api';
import { useQuoteStore, useSubscribe } from '../lib/stream';
import { changeClass, displaySymbol, downloadFile, fmtCompact, fmtNum, fmtPct, fmtPrice, isNum } from '../lib/format';
import { SymbolLogo } from '../components/SymbolLogo';
import { Menu, Popover, Tabs, promptText, toast, useMenu } from '../components/ui';
import { useIsMobile } from '../hooks/common';
import { useWatchlists } from '../store/watchlists';
import { useScreens, type FilterVal, type RangeVal } from '../store/screens';

type Asset = 'EQUITY' | 'ETF' | 'CRYPTO' | 'PREDEFINED';

interface FieldDef {
  id: string;
  label: string;
  field: string;
  kind: 'range' | 'multi';
  unit?: '%' | '$' | '';
  presets?: { label: string; min?: number; max?: number }[];
  options?: { value: string; label: string }[];
  assets: Asset[];
}

const B = 1e9,
  M = 1e6;
const SECTORS = ['Technology', 'Financial Services', 'Healthcare', 'Consumer Cyclical', 'Communication Services', 'Industrials', 'Consumer Defensive', 'Energy', 'Basic Materials', 'Real Estate', 'Utilities'];

const FIELDS: FieldDef[] = [
  {
    id: 'mcap',
    label: 'Market cap',
    field: 'intradaymarketcap',
    kind: 'range',
    unit: '$',
    assets: ['EQUITY'],
    presets: [
      { label: 'Mega (>200B)', min: 200 * B },
      { label: 'Large (10B–200B)', min: 10 * B, max: 200 * B },
      { label: 'Mid (2B–10B)', min: 2 * B, max: 10 * B },
      { label: 'Small (300M–2B)', min: 300 * M, max: 2 * B },
      { label: 'Micro (50M–300M)', min: 50 * M, max: 300 * M },
      { label: 'Nano (<50M)', max: 50 * M },
    ],
  },
  { id: 'aum', label: 'Net assets', field: 'fundnetassets', kind: 'range', unit: '$', assets: ['ETF'], presets: [{ label: '>10B', min: 10 * B }, { label: '>1B', min: B }, { label: '>100M', min: 100 * M }, { label: '<100M', max: 100 * M }] },
  { id: 'price', label: 'Price', field: 'intradayprice', kind: 'range', unit: '$', assets: ['EQUITY', 'ETF'], presets: [{ label: 'Under $5', max: 5 }, { label: '$5–$10', min: 5, max: 10 }, { label: '$10–$50', min: 10, max: 50 }, { label: '$50–$100', min: 50, max: 100 }, { label: 'Over $100', min: 100 }] },
  { id: 'chg', label: 'Change %', field: 'percentchange', kind: 'range', unit: '%', assets: ['EQUITY', 'ETF'], presets: [{ label: 'Up > 10%', min: 10 }, { label: 'Up > 5%', min: 5 }, { label: 'Up > 2%', min: 2 }, { label: 'Up', min: 0 }, { label: 'Down', max: 0 }, { label: 'Down > 2%', max: -2 }, { label: 'Down > 5%', max: -5 }, { label: 'Down > 10%', max: -10 }] },
  { id: 'vol', label: 'Volume', field: 'dayvolume', kind: 'range', assets: ['EQUITY', 'ETF'], presets: [{ label: '> 100K', min: 1e5 }, { label: '> 500K', min: 5e5 }, { label: '> 1M', min: M }, { label: '> 5M', min: 5 * M }, { label: '> 20M', min: 20 * M }] },
  { id: 'avgvol', label: 'Avg volume (3M)', field: 'avgdailyvol3m', kind: 'range', assets: ['EQUITY', 'ETF'], presets: [{ label: '> 100K', min: 1e5 }, { label: '> 500K', min: 5e5 }, { label: '> 1M', min: M }, { label: '> 5M', min: 5 * M }] },
  { id: 'pe', label: 'P/E (TTM)', field: 'peratio.lasttwelvemonths', kind: 'range', assets: ['EQUITY'], presets: [{ label: 'Under 15', min: 0, max: 15 }, { label: '15–25', min: 15, max: 25 }, { label: '25–50', min: 25, max: 50 }, { label: 'Over 50', min: 50 }] },
  { id: 'peg', label: 'PEG ratio', field: 'pegratio_5y', kind: 'range', assets: ['EQUITY'], presets: [{ label: 'Under 1', min: 0, max: 1 }, { label: '1–2', min: 1, max: 2 }, { label: 'Over 2', min: 2 }] },
  { id: 'pb', label: 'Price/book', field: 'pricebookratio.quarterly', kind: 'range', assets: ['EQUITY'], presets: [{ label: 'Under 1', min: 0, max: 1 }, { label: '1–3', min: 1, max: 3 }, { label: 'Over 3', min: 3 }] },
  { id: 'dy', label: 'Dividend yield', field: 'forward_dividend_yield', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: '> 1%', min: 1 }, { label: '> 2%', min: 2 }, { label: '> 3%', min: 3 }, { label: '> 5%', min: 5 }, { label: '> 8%', min: 8 }] },
  { id: 'divgrowth', label: 'Dividend growth years', field: 'consecutive_years_of_dividend_growth_count', kind: 'range', assets: ['EQUITY'], presets: [{ label: '5+ years', min: 5 }, { label: '10+ years', min: 10 }, { label: '25+ (aristocrats)', min: 25 }] },
  { id: 'epsg', label: 'EPS growth (TTM)', field: 'epsgrowth.lasttwelvemonths', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: 'Positive', min: 0 }, { label: '> 10%', min: 10 }, { label: '> 25%', min: 25 }, { label: '> 50%', min: 50 }, { label: 'Negative', max: 0 }] },
  { id: 'revg', label: 'Revenue growth (1Y)', field: 'totalrevenues1yrgrowth.lasttwelvemonths', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: 'Positive', min: 0 }, { label: '> 10%', min: 10 }, { label: '> 25%', min: 25 }, { label: '> 50%', min: 50 }] },
  { id: 'qrevg', label: 'Quarterly revenue growth', field: 'quarterlyrevenuegrowth.quarterly', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: 'Positive', min: 0 }, { label: '> 10%', min: 10 }, { label: '> 25%', min: 25 }] },
  { id: 'roe', label: 'Return on equity', field: 'returnonequity.lasttwelvemonths', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: 'Positive', min: 0 }, { label: '> 10%', min: 10 }, { label: '> 20%', min: 20 }, { label: '> 30%', min: 30 }] },
  { id: 'margin', label: 'Net margin', field: 'netincomemargin.lasttwelvemonths', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: 'Positive', min: 0 }, { label: '> 10%', min: 10 }, { label: '> 20%', min: 20 }] },
  { id: 'beta', label: 'Beta', field: 'beta', kind: 'range', assets: ['EQUITY'], presets: [{ label: 'Under 0.5', max: 0.5 }, { label: '0.5–1', min: 0.5, max: 1 }, { label: '1–1.5', min: 1, max: 1.5 }, { label: 'Over 1.5', min: 1.5 }] },
  { id: 'w52', label: '52-week change', field: 'fiftytwowkpercentchange', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: 'Up > 50%', min: 50 }, { label: 'Up > 20%', min: 20 }, { label: 'Up', min: 0 }, { label: 'Down', max: 0 }, { label: 'Down > 20%', max: -20 }, { label: 'Down > 50%', max: -50 }] },
  { id: 'short', label: 'Short % of float', field: 'short_percentage_of_float.value', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: '> 5%', min: 5 }, { label: '> 10%', min: 10 }, { label: '> 20%', min: 20 }, { label: '> 30%', min: 30 }] },
  { id: 'sector', label: 'Sector', field: 'sector', kind: 'multi', assets: ['EQUITY'], options: SECTORS.map((s) => ({ value: s, label: s })) },
  {
    id: 'exchange',
    label: 'Exchange',
    field: 'exchange',
    kind: 'multi',
    assets: ['EQUITY', 'ETF'],
    options: [
      { value: 'NMS', label: 'NASDAQ Global Select' },
      { value: 'NGM', label: 'NASDAQ Global Market' },
      { value: 'NCM', label: 'NASDAQ Capital Market' },
      { value: 'NYQ', label: 'NYSE' },
      { value: 'ASE', label: 'NYSE American' },
      { value: 'PCX', label: 'NYSE Arca' },
      { value: 'BTS', label: 'Cboe BZX' },
      { value: 'PNK', label: 'OTC Markets' },
    ],
  },
];

const REGIONS: [string, string][] = [
  ['us', 'United States'],
  ['ca', 'Canada'],
  ['gb', 'United Kingdom'],
  ['de', 'Germany'],
  ['fr', 'France'],
  ['it', 'Italy'],
  ['es', 'Spain'],
  ['nl', 'Netherlands'],
  ['ch', 'Switzerland'],
  ['se', 'Sweden'],
  ['jp', 'Japan'],
  ['hk', 'Hong Kong'],
  ['cn', 'China'],
  ['tw', 'Taiwan'],
  ['kr', 'South Korea'],
  ['in', 'India'],
  ['sg', 'Singapore'],
  ['au', 'Australia'],
  ['br', 'Brazil'],
  ['mx', 'Mexico'],
];

const PREDEFINED: [string, string][] = [
  ['day_gainers', 'Day gainers'],
  ['day_losers', 'Day losers'],
  ['most_actives', 'Most active'],
  ['small_cap_gainers', 'Small cap gainers'],
  ['aggressive_small_caps', 'Aggressive small caps'],
  ['growth_technology_stocks', 'Growth tech'],
  ['undervalued_growth_stocks', 'Undervalued growth'],
  ['undervalued_large_caps', 'Undervalued large caps'],
  ['most_shorted_stocks', 'Most shorted'],
  ['portfolio_anchors', 'Portfolio anchors'],
  ['solid_large_growth_funds', 'Large growth funds'],
  ['solid_midcap_growth_funds', 'Mid-cap growth funds'],
  ['conservative_foreign_funds', 'Conservative foreign funds'],
  ['high_yield_bond', 'High yield bond funds'],
  ['top_mutual_funds', 'Top mutual funds'],
];

type ColId = 'price' | 'chg' | 'chgAbs' | 'vol' | 'relvol' | 'avgvol' | 'mcap' | 'pe' | 'fpe' | 'eps' | 'epsf' | 'pb' | 'dy' | 'drate' | 'w52' | 'hi52' | 'lo52' | 'sma50' | 'sma200' | 'rating' | 'exch' | 'earn';
interface ColDef {
  id: ColId;
  label: string;
  get: (q: Quote) => number | string | undefined;
  fmt: (v: number | string | undefined, q: Quote) => string;
  cls?: (v: number | undefined) => string;
  sort?: string; // yahoo sort field (equities)
  sortEtf?: string;
}
const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
const COLS: Record<ColId, ColDef> = {
  price: { id: 'price', label: 'Price', get: (q) => q.price, fmt: (v, q) => fmtPrice(n(v), q.priceHint), sort: 'intradayprice', sortEtf: 'intradayprice' },
  chg: { id: 'chg', label: 'Chg %', get: (q) => q.changePercent, fmt: (v) => fmtPct(n(v)), cls: changeClass, sort: 'percentchange', sortEtf: 'percentchange' },
  chgAbs: { id: 'chgAbs', label: 'Chg', get: (q) => q.change, fmt: (v, q) => fmtPrice(n(v), q.priceHint), cls: changeClass },
  vol: { id: 'vol', label: 'Volume', get: (q) => q.volume, fmt: (v) => fmtCompact(n(v)), sort: 'dayvolume', sortEtf: 'dayvolume' },
  relvol: { id: 'relvol', label: 'Rel vol', get: (q) => (q.volume && q.avgVolume ? q.volume / q.avgVolume : undefined), fmt: (v) => (isNum(v) ? v.toFixed(2) : '—') },
  avgvol: { id: 'avgvol', label: 'Avg vol', get: (q) => q.avgVolume, fmt: (v) => fmtCompact(n(v)), sort: 'avgdailyvol3m', sortEtf: 'avgdailyvol3m' },
  mcap: { id: 'mcap', label: 'Mkt cap', get: (q) => q.marketCap, fmt: (v) => fmtCompact(n(v)), sort: 'intradaymarketcap', sortEtf: 'fundnetassets' },
  pe: { id: 'pe', label: 'P/E', get: (q) => q.pe, fmt: (v) => fmtNum(n(v)), sort: 'peratio.lasttwelvemonths' },
  fpe: { id: 'fpe', label: 'Fwd P/E', get: (q) => q.forwardPe, fmt: (v) => fmtNum(n(v)) },
  eps: { id: 'eps', label: 'EPS', get: (q) => q.eps, fmt: (v) => fmtNum(n(v)) },
  epsf: { id: 'epsf', label: 'Fwd EPS', get: (q) => q.epsForward, fmt: (v) => fmtNum(n(v)) },
  pb: { id: 'pb', label: 'P/B', get: (q) => q.priceToBook, fmt: (v) => fmtNum(n(v)), sort: 'pricebookratio.quarterly' },
  dy: { id: 'dy', label: 'Div yield', get: (q) => q.dividendYield, fmt: (v) => (isNum(v) ? fmtPct(v, 2, false) : '—'), sort: 'forward_dividend_yield' },
  drate: { id: 'drate', label: 'Div rate', get: (q) => q.dividendRate, fmt: (v) => fmtNum(n(v)) },
  w52: { id: 'w52', label: '52W chg', get: (q) => q.fiftyTwoWeekChangePercent, fmt: (v) => fmtPct(n(v)), cls: changeClass, sort: 'fiftytwowkpercentchange' },
  hi52: { id: 'hi52', label: 'From 52W high', get: (q) => (q.fiftyTwoWeekHigh ? ((q.price - q.fiftyTwoWeekHigh) / q.fiftyTwoWeekHigh) * 100 : undefined), fmt: (v) => fmtPct(n(v)), cls: changeClass },
  lo52: { id: 'lo52', label: 'From 52W low', get: (q) => (q.fiftyTwoWeekLow ? ((q.price - q.fiftyTwoWeekLow) / q.fiftyTwoWeekLow) * 100 : undefined), fmt: (v) => fmtPct(n(v)), cls: changeClass },
  sma50: { id: 'sma50', label: 'vs SMA50', get: (q) => (q.fiftyDayAverage ? ((q.price - q.fiftyDayAverage) / q.fiftyDayAverage) * 100 : undefined), fmt: (v) => fmtPct(n(v)), cls: changeClass },
  sma200: { id: 'sma200', label: 'vs SMA200', get: (q) => (q.twoHundredDayAverage ? ((q.price - q.twoHundredDayAverage) / q.twoHundredDayAverage) * 100 : undefined), fmt: (v) => fmtPct(n(v)), cls: changeClass },
  rating: { id: 'rating', label: 'Analyst', get: (q) => q.analystRating, fmt: (v) => (typeof v === 'string' ? v.replace(/^[\d.]+ - /, '') : '—') },
  exch: { id: 'exch', label: 'Exchange', get: (q) => q.exchangeName, fmt: (v) => String(v ?? '—') },
  earn: { id: 'earn', label: 'Earnings', get: (q) => q.earningsTimestamp, fmt: (v) => (isNum(v) ? new Date(v).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—') },
};

const COLUMN_SETS: Record<string, ColId[]> = {
  Overview: ['price', 'chg', 'vol', 'relvol', 'mcap', 'pe', 'eps', 'rating'],
  Performance: ['price', 'chg', 'chgAbs', 'w52', 'hi52', 'lo52', 'vol'],
  Valuation: ['price', 'mcap', 'pe', 'fpe', 'pb', 'eps', 'epsf'],
  Dividends: ['price', 'dy', 'drate', 'pe', 'mcap'],
  Technicals: ['price', 'chg', 'sma50', 'sma200', 'hi52', 'lo52', 'relvol'],
  Trading: ['price', 'chg', 'vol', 'avgvol', 'relvol', 'exch', 'earn'],
};

const PAGE = 100;

/** Phones show one value column: whatever the list is sorted by (price & change are always visible). */
const MOBILE_SORTS: ColId[] = ['mcap', 'chg', 'vol', 'relvol', 'price', 'pe', 'dy', 'w52', 'hi52', 'sma200', 'eps'];

function toFilters(vals: Record<string, FilterVal>, asset: Asset): ScreenerFilter[] {
  const out: ScreenerFilter[] = [];
  for (const [id, val] of Object.entries(vals)) {
    const def = FIELDS.find((f) => f.id === id);
    if (!def || !def.assets.includes(asset)) continue;
    if (Array.isArray(val)) {
      if (val.length) out.push({ field: def.field, op: 'in', value: val });
    } else {
      const { min, max } = val as RangeVal;
      if (isNum(min) && isNum(max)) out.push({ field: def.field, op: 'btwn', value: [min, max] });
      else if (isNum(min)) out.push({ field: def.field, op: 'gt', value: min });
      else if (isNum(max)) out.push({ field: def.field, op: 'lt', value: max });
    }
  }
  return out;
}

function describe(def: FieldDef, val: FilterVal): string {
  if (Array.isArray(val)) return val.length === 1 ? (def.options?.find((o) => o.value === val[0])?.label ?? val[0]) : `${val.length} selected`;
  const preset = def.presets?.find((p) => p.min === val.min && p.max === val.max);
  if (preset) return preset.label;
  const f = (x: number) => (def.unit === '%' ? `${x}%` : def.unit === '$' && x >= 1e6 ? `$${fmtCompact(x)}` : def.unit === '$' ? `$${x}` : fmtCompact(x));
  if (isNum(val.min) && isNum(val.max)) return `${f(val.min)}–${f(val.max)}`;
  if (isNum(val.min)) return `> ${f(val.min)}`;
  if (isNum(val.max)) return `< ${f(val.max)}`;
  return 'Any';
}

export default function ScreenerPage() {
  const nav = useNavigate();
  const mobile = useIsMobile();
  const [asset, setAsset] = useState<Asset>('EQUITY');
  const [region, setRegion] = useState('us');
  const [filters, setFilters] = useState<Record<string, FilterVal>>({ mcap: { min: 300 * M } });
  const [predef, setPredef] = useState('day_gainers');
  const [colSet, setColSet] = useState('Overview');
  const [sort, setSort] = useState<{ col: ColId; dir: 'ASC' | 'DESC' }>({ col: 'mcap', dir: 'DESC' });
  const [rows, setRows] = useState<Quote[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const reqId = useRef(0);
  const [editing, setEditing] = useState<{ id: string; el: HTMLElement } | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const addMenu = useMenu();
  const savedMenu = useMenu();
  const screens = useScreens();
  const quotes = useQuoteStore((s) => s.quotes);
  const addSymbols = useWatchlists((s) => s.addSymbols);

  const serverSort = asset === 'ETF' ? COLS[sort.col].sortEtf : COLS[sort.col].sort;

  const load = useCallback(
    async (offset: number) => {
      const id = ++reqId.current;
      setLoading(true);
      setError(undefined);
      try {
        let res;
        if (asset === 'PREDEFINED') res = await fetchPredefined(predef, PAGE, offset);
        else if (asset === 'CRYPTO') res = await fetchPredefined('all_cryptocurrencies_us', PAGE, offset);
        else
          res = await runScreener({
            quoteType: asset,
            region,
            filters: toFilters(filters, asset),
            sortField: serverSort ?? (asset === 'ETF' ? 'fundnetassets' : 'intradaymarketcap'),
            sortType: sort.dir,
            offset,
            size: PAGE,
          });
        if (id !== reqId.current) return;
        setTotal(res.total);
        setRows((prev) => (offset === 0 ? res.quotes : [...prev, ...res.quotes.filter((q) => !prev.some((p) => p.symbol === q.symbol))]));
      } catch (e) {
        if (id !== reqId.current) return;
        setError((e as Error).message);
        if (offset === 0) setRows([]);
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [asset, region, filters, predef, serverSort, sort.dir],
  );

  useEffect(() => {
    load(0);
  }, [load]);

  // Live updates for loaded rows
  useSubscribe(rows.slice(0, 300).map((r) => r.symbol));

  const display = useMemo(() => {
    const merged = rows.map((r) => {
      const live = quotes[r.symbol];
      return live ? { ...r, price: live.price, change: live.change, changePercent: live.changePercent, volume: live.volume ?? r.volume } : r;
    });
    // Columns without a server sort field are sorted client-side.
    if (!serverSort || asset === 'PREDEFINED' || asset === 'CRYPTO') {
      const get = COLS[sort.col].get;
      merged.sort((a, b) => {
        const va = get(a),
          vb = get(b);
        const x = typeof va === 'number' ? va : -Infinity,
          y = typeof vb === 'number' ? vb : -Infinity;
        return sort.dir === 'ASC' ? x - y : y - x;
      });
    }
    return merged;
  }, [rows, quotes, serverSort, sort, asset]);

  const cols = COLUMN_SETS[colSet].map((c) => COLS[c]);
  const activeFields = FIELDS.filter((f) => f.assets.includes(asset));
  const setFilter = (id: string, v: FilterVal | null) =>
    setFilters((f) => {
      const n2 = { ...f };
      if (v === null) delete n2[id];
      else n2[id] = v;
      return n2;
    });

  const exportCsv = () => {
    const head = ['Symbol', 'Name', ...cols.map((c) => c.label)];
    const lines = display.map((q) => [q.symbol, `"${(q.name ?? '').replace(/"/g, "'")}"`, ...cols.map((c) => String(c.get(q) ?? ''))].join(','));
    downloadFile(`screener-${new Date().toISOString().slice(0, 10)}.csv`, [head.join(','), ...lines].join('\n'), 'text/csv');
  };

  const saveScreen = async () => {
    const cur = screens.screens.find((s) => s.id === savedId);
    const name = await promptText('Screen name', cur?.name ?? 'My screen');
    if (!name) return;
    const id = screens.save({ name, asset, region, filters, sort, columns: colSet }, cur?.name === name ? cur.id : undefined);
    setSavedId(id);
    toast('Screen saved', name, 'success');
  };

  return (
    <div className="flex h-full flex-col">
      <div className="pt-safe shrink-0 border-b border-line">
        <div className="flex items-center gap-1 px-3 pt-1.5">
          <h1 className="text-lg font-bold">Screener</h1>
          <button className="flex min-w-0 items-center gap-1 rounded px-2 py-1 text-sm text-muted hover:bg-hover" onClick={(e) => savedMenu.show(e.currentTarget)}>
            {screens.screens.find((s) => s.id === savedId)?.name ?? 'Unsaved screen'} <ChevronDown size={14} />
          </button>
          <div className="flex-1" />
          <button className="icon-btn" title="Save screen" onClick={saveScreen}>
            <Save size={17} />
          </button>
          <button className="icon-btn" title="Export CSV" onClick={exportCsv}>
            <Download size={17} />
          </button>
          <button
            className="icon-btn"
            title="Add all results to the active watchlist"
            onClick={() => {
              addSymbols(display.map((q) => q.symbol));
              toast(`Added ${display.length} symbols to watchlist`, undefined, 'success');
            }}
          >
            <ListPlus size={17} />
          </button>
        </div>
        <Tabs
          className="px-1"
          value={asset}
          onChange={(a) => {
            setAsset(a);
            setSort({ col: a === 'PREDEFINED' ? 'chg' : 'mcap', dir: 'DESC' });
          }}
          tabs={[
            { id: 'EQUITY', label: 'Stocks' },
            { id: 'ETF', label: 'ETFs' },
            { id: 'CRYPTO', label: 'Crypto' },
            { id: 'PREDEFINED', label: 'Pre-built screens' },
          ]}
        />
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto px-3 py-1.5">
          {asset === 'PREDEFINED' ? (
            PREDEFINED.map(([id, label]) => (
              <button key={id} className={`chip shrink-0 ${predef === id ? 'active' : ''}`} onClick={() => setPredef(id)}>
                {label}
              </button>
            ))
          ) : asset === 'CRYPTO' ? (
            <span className="text-xs text-muted">All cryptocurrencies priced in USD, sortable by any column</span>
          ) : (
            <>
              <select className="chip shrink-0 bg-panel pr-1" value={region} onChange={(e) => setRegion(e.target.value)}>
                {REGIONS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              {activeFields
                .filter((f) => filters[f.id] !== undefined)
                .map((f) => (
                  <span key={f.id} className="chip active shrink-0">
                    <button onClick={(e) => setEditing({ id: f.id, el: e.currentTarget.parentElement as HTMLElement })}>
                      {f.label}: {describe(f, filters[f.id])}
                    </button>
                    <button onClick={() => setFilter(f.id, null)}>
                      <X size={12} />
                    </button>
                  </span>
                ))}
              <button className="chip shrink-0" onClick={(e) => addMenu.show(e.currentTarget)}>
                <Plus size={13} /> Filter
              </button>
              {Object.keys(filters).length > 0 && (
                <button className="chip" onClick={() => setFilters({})}>
                  Reset
                </button>
              )}
            </>
          )}
        </div>
        <div className="no-scrollbar flex items-center gap-1 overflow-x-auto px-3 pb-1.5">
          {mobile && <span className="shrink-0 text-xs text-muted">Sort</span>}
          {mobile &&
            MOBILE_SORTS.filter((c) => !(asset === 'CRYPTO' && ['pe', 'dy', 'eps', 'sma200'].includes(c))).map((c) => (
              <button
                key={c}
                className={`shrink-0 whitespace-nowrap rounded px-2 py-1 text-xs font-medium ${sort.col === c ? 'bg-accent/15 text-accent' : 'text-muted'}`}
                onClick={() => setSort((st) => ({ col: c, dir: st.col === c && st.dir === 'DESC' ? 'ASC' : 'DESC' }))}
              >
                {asset === 'ETF' && c === 'mcap' ? 'Net assets' : COLS[c].label}
                {sort.col === c ? (sort.dir === 'DESC' ? ' ↓' : ' ↑') : ''}
              </button>
            ))}
          {!mobile && Object.keys(COLUMN_SETS).map((k) => (
            <button key={k} className={`rounded px-2 py-1 text-xs font-medium ${colSet === k ? 'bg-hover text-fg' : 'text-muted hover:text-fg'}`} onClick={() => setColSet(k)}>
              {k}
            </button>
          ))}
          <span className="flex-1" />
          <span className="shrink-0 whitespace-nowrap pl-2 text-xs text-muted">
            {loading && <Loader2 size={12} className="mr-1 inline animate-spin" />}
            {fmtNum(total, 0)} {mobile ? '' : 'matches'}
          </span>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {error && <div className="m-3 rounded bg-down/10 p-3 text-sm text-down">{error}</div>}
        {mobile ? (
          <div>
            {display.map((q) => {
              const second = COLS[sort.col === 'price' || sort.col === 'chg' ? 'vol' : sort.col];
              return (
                <button key={q.symbol} className="flex w-full items-center gap-2.5 border-b border-line px-3 py-2 text-left active:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(q.symbol)}`)}>
                  <SymbolLogo symbol={q.symbol} size={28} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-semibold leading-tight">{displaySymbol(q.symbol)}</div>
                    <div className="truncate text-xs text-muted">{q.shortName ?? q.name}</div>
                  </div>
                  <div className="w-[72px] shrink-0 text-right text-[11px] leading-tight text-muted">
                    <div className="truncate">{asset === 'ETF' && second.id === 'mcap' ? 'Net assets' : second.label}</div>
                    <div className={`tabular text-[13px] text-fg ${second.cls?.(n(second.get(q))) ?? ''}`}>{second.fmt(second.get(q), q)}</div>
                  </div>
                  <div className="w-[84px] shrink-0 text-right leading-tight">
                    <div className="tabular text-[14px] font-medium">{fmtPrice(q.price, q.priceHint)}</div>
                    <div className={`tabular text-[12px] ${changeClass(q.changePercent)}`}>{fmtPct(q.changePercent)}</div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <table className="w-full min-w-[900px] text-[13px]">
            <thead className="sticky top-0 z-[1] bg-panel">
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-3 py-2 font-medium">Symbol</th>
                {cols.map((c) => (
                  <th key={c.id} className="cursor-pointer select-none px-3 py-2 text-right font-medium hover:text-fg" onClick={() => setSort((s) => ({ col: c.id, dir: s.col === c.id && s.dir === 'DESC' ? 'ASC' : 'DESC' }))}>
                    {c.label}
                    {sort.col === c.id && <span className="ml-0.5 text-accent">{sort.dir === 'DESC' ? '↓' : '↑'}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {display.map((q) => (
                <tr key={q.symbol} className="cursor-pointer border-b border-line hover:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(q.symbol)}`)}>
                  <td className="px-3 py-1.5">
                    <div className="flex items-center gap-2.5">
                      <SymbolLogo symbol={q.symbol} size={24} />
                      <div className="min-w-0">
                        <div className="font-semibold">{displaySymbol(q.symbol)}</div>
                        <div className="max-w-[260px] truncate text-xs text-muted">{q.shortName ?? q.name}</div>
                      </div>
                    </div>
                  </td>
                  {cols.map((c) => {
                    const val = c.get(q);
                    return (
                      <td key={c.id} className={`tabular px-3 py-1.5 text-right ${c.cls?.(n(val)) ?? ''}`}>
                        {c.fmt(val, q)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {rows.length < total && (
          <div className="flex justify-center p-4">
            <button className="btn-outline" disabled={loading} onClick={() => load(rows.length)}>
              {loading ? <Loader2 size={14} className="animate-spin" /> : null} Load more ({fmtNum(total - rows.length, 0)} remaining)
            </button>
          </div>
        )}
        {!loading && !rows.length && !error && <div className="p-10 text-center text-muted">No matches. Try loosening your filters.</div>}
      </div>

      <Menu
        {...addMenu}
        title="Add filter"
        items={activeFields
          .filter((f) => filters[f.id] === undefined)
          .map((f) => ({
            label: f.label,
            onClick: () => {
              const anchor = addMenu.anchor as HTMLElement;
              setFilter(f.id, f.kind === 'multi' ? [] : {});
              setTimeout(() => setEditing({ id: f.id, el: anchor }), 0);
            },
          }))}
      />
      <Menu
        {...savedMenu}
        items={[
          { header: true, label: 'Saved screens' },
          ...screens.screens.map((s) => ({
            label: s.name,
            checked: s.id === savedId,
            right: <Trash2 size={13} onClick={(e) => { e.stopPropagation(); screens.remove(s.id); }} />,
            onClick: () => {
              setSavedId(s.id);
              setAsset(s.asset as Asset);
              setRegion(s.region);
              setFilters(s.filters);
              if (s.sort) setSort(s.sort as never);
              setColSet(s.columns);
            },
          })),
          ...(screens.screens.length ? [] : [{ label: 'No saved screens yet', disabled: true }]),
          { divider: true },
          { label: 'New screen', icon: <Plus size={14} />, onClick: () => { setSavedId(null); setFilters({}); } },
        ]}
      />
      {editing && (
        <FilterEditor
          def={FIELDS.find((f) => f.id === editing.id)!}
          anchor={editing.el}
          value={filters[editing.id]}
          onChange={(v) => setFilter(editing.id, v)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function FilterEditor({ def, anchor, value, onChange, onClose }: { def: FieldDef; anchor: HTMLElement; value: FilterVal | undefined; onChange: (v: FilterVal | null) => void; onClose: () => void }) {
  const range = (value && !Array.isArray(value) ? value : {}) as RangeVal;
  const [min, setMin] = useState(isNum(range.min) ? String(range.min) : '');
  const [max, setMax] = useState(isNum(range.max) ? String(range.max) : '');
  const multi = Array.isArray(value) ? value : [];
  return (
    <Popover anchor={anchor} open onClose={onClose} title={def.label}>
      <div className="w-64 p-3 pt-1 md:pt-3">
        <div className="mb-2 hidden text-sm font-semibold md:block">{def.label}</div>
        {def.kind === 'multi' ? (
          <div className="max-h-72 space-y-1 overflow-auto">
            {def.options!.map((o) => (
              <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-hover">
                <input type="checkbox" checked={multi.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...multi, o.value] : multi.filter((x) => x !== o.value))} />
                {o.label}
              </label>
            ))}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-1">
              {def.presets?.map((p) => (
                <button
                  key={p.label}
                  className={`chip ${range.min === p.min && range.max === p.max ? 'active' : ''}`}
                  onClick={() => {
                    onChange({ min: p.min, max: p.max });
                    setMin(p.min !== undefined ? String(p.min) : '');
                    setMax(p.max !== undefined ? String(p.max) : '');
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="mt-3 text-xs text-muted">Custom range {def.unit === '%' ? '(%)' : def.unit === '$' ? '($)' : ''}</div>
            <div className="mt-1 flex gap-2">
              <input className="input w-full" placeholder="Min" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} />
              <input className="input w-full" placeholder="Max" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} />
            </div>
            <button
              className="btn-primary mt-2 w-full"
              onClick={() => {
                const parse = (s: string) => {
                  const m = /^([-\d.]+)\s*([kmbt])?$/i.exec(s.trim());
                  if (!m) return undefined;
                  const mult = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[(m[2] ?? '').toLowerCase()] ?? 1;
                  return Number(m[1]) * mult;
                };
                onChange({ min: parse(min), max: parse(max) });
                onClose();
              }}
            >
              Apply
            </button>
          </>
        )}
      </div>
    </Popover>
  );
}
