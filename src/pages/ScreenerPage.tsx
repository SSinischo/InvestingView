import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Columns3, Download, GripVertical, ListPlus, Loader2, Plus, Save, Search, Trash2, X, Zap } from 'lucide-react';
import type { Quote, ScreenerFilter } from '../../shared/types';
import { fetchPredefined, runScreener } from '../lib/api';
import { useQuoteStore, useSubscribe, visibleRef } from '../lib/stream';
import { changeClass, displaySymbol, downloadFile, fmtCompact, fmtNum, fmtPct, fmtPrice, isNum } from '../lib/format';
import { SymbolLogo } from '../components/SymbolLogo';
import { Menu, Popover, Tabs, promptText, toast, useMenu } from '../components/ui';
import { useIsMobile } from '../hooks/common';
import { useWatchlists } from '../store/watchlists';
import { useScreens, type ColumnLayout, type FilterLogic, type FilterVal, type RangeVal } from '../store/screens';
import { B, FIELDS, M, PREDEFINED, REGIONS, describe, toFilters, type Asset } from '../lib/screenerFields';
import { FilterEditor } from '../components/FilterEditor';
import { openDynamicListDialog } from '../components/DynamicListDialog';
import { DYNAMIC_SORTS, blankSpec } from '../lib/dynamicLists';

type ColGroup = 'Price' | 'Volume' | 'Valuation' | 'Dividends' | 'Performance' | 'Technicals' | 'Funds' | 'Info';
const GROUPS: ColGroup[] = ['Price', 'Volume', 'Valuation', 'Dividends', 'Performance', 'Technicals', 'Funds', 'Info'];

interface ColDef {
  id: string;
  label: string;
  group: ColGroup;
  /** Longer explanation, shown as the header tooltip and in the column picker. */
  desc?: string;
  get: (q: Quote) => number | string | undefined;
  fmt: (v: number | string | undefined, q: Quote) => string;
  cls?: (v: number | undefined) => string;
  sort?: string; // yahoo sort field (equities)
  sortEtf?: string;
}
const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
/** Percent distance of `a` from `b`. */
const vs = (a: number | undefined, b: number | undefined) => (isNum(a) && isNum(b) && b !== 0 ? ((a - b) / Math.abs(b)) * 100 : undefined);
const num = (v: number | string | undefined) => fmtNum(n(v));
const pct = (v: number | string | undefined) => fmtPct(n(v));
const pctUnsigned = (v: number | string | undefined) => (isNum(v) ? fmtPct(v, 2, false) : '—');
const compact = (v: number | string | undefined) => fmtCompact(n(v));
const price = (v: number | string | undefined, q: Quote) => fmtPrice(n(v), q.priceHint);
const day = (v: number | string | undefined) => {
  if (!isNum(v)) return '—';
  const d = new Date(v);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
};
/** Pre-market move before the open, after-hours move after the close, nothing during the session. */
const extended = (q: Quote) =>
  q.marketState === 'PRE' || q.marketState === 'PREPRE' ? q.preMarketChangePercent : q.marketState === 'REGULAR' ? undefined : q.postMarketChangePercent;

const COL_LIST: ColDef[] = [
  // Price
  { id: 'price', label: 'Price', group: 'Price', get: (q) => q.price, fmt: price, sort: 'intradayprice', sortEtf: 'intradayprice' },
  { id: 'chg', label: 'Chg %', group: 'Price', desc: 'Change % today', get: (q) => q.changePercent, fmt: pct, cls: changeClass, sort: 'percentchange', sortEtf: 'percentchange' },
  { id: 'chgAbs', label: 'Chg', group: 'Price', desc: 'Price change today', get: (q) => q.change, fmt: price, cls: changeClass },
  { id: 'ext', label: 'Ext hrs %', group: 'Price', desc: 'Pre-market or after-hours change %', get: extended, fmt: pct, cls: changeClass },
  { id: 'open', label: 'Open', group: 'Price', get: (q) => q.open, fmt: price },
  { id: 'high', label: 'Day high', group: 'Price', get: (q) => q.high, fmt: price },
  { id: 'low', label: 'Day low', group: 'Price', get: (q) => q.low, fmt: price },
  { id: 'prev', label: 'Prev close', group: 'Price', get: (q) => q.prevClose, fmt: price },
  { id: 'gap', label: 'Gap %', group: 'Price', desc: 'Open vs previous close', get: (q) => vs(q.open, q.prevClose), fmt: pct, cls: changeClass },
  { id: 'fromOpen', label: 'From open', group: 'Price', desc: 'Price vs today\'s open', get: (q) => vs(q.price, q.open), fmt: pct, cls: changeClass },
  { id: 'range', label: 'Day range %', group: 'Price', desc: 'Day high vs day low', get: (q) => vs(q.high, q.low), fmt: pctUnsigned },
  { id: 'bid', label: 'Bid', group: 'Price', get: (q) => q.bid || undefined, fmt: price },
  { id: 'ask', label: 'Ask', group: 'Price', get: (q) => q.ask || undefined, fmt: price },
  { id: 'spread', label: 'Spread %', group: 'Price', desc: 'Bid/ask spread as a % of the midpoint', get: (q) => (q.bid && q.ask ? ((q.ask - q.bid) / ((q.ask + q.bid) / 2)) * 100 : undefined), fmt: pctUnsigned },
  // Volume
  { id: 'vol', label: 'Volume', group: 'Volume', get: (q) => q.volume, fmt: compact, sort: 'dayvolume', sortEtf: 'dayvolume' },
  { id: 'avgvol', label: 'Avg vol', group: 'Volume', desc: 'Average daily volume, 3 months', get: (q) => q.avgVolume, fmt: compact, sort: 'avgdailyvol3m', sortEtf: 'avgdailyvol3m' },
  { id: 'avgvol10', label: 'Avg vol 10D', group: 'Volume', desc: 'Average daily volume, 10 days', get: (q) => q.avgVolume10d, fmt: compact },
  { id: 'relvol', label: 'Rel vol', group: 'Volume', desc: 'Volume today vs 3-month average', get: (q) => (q.volume && q.avgVolume ? q.volume / q.avgVolume : undefined), fmt: (v) => (isNum(v) ? v.toFixed(2) : '—') },
  { id: 'dollarVol', label: '$ Volume', group: 'Volume', desc: 'Volume × price', get: (q) => (q.volume && q.price ? q.volume * q.price : undefined), fmt: compact },
  // Valuation
  { id: 'mcap', label: 'Mkt cap', group: 'Valuation', desc: 'Market cap (net assets for funds)', get: (q) => q.marketCap ?? q.netAssets, fmt: compact, sort: 'intradaymarketcap', sortEtf: 'fundnetassets' },
  { id: 'pe', label: 'P/E', group: 'Valuation', desc: 'Price / earnings, trailing 12 months', get: (q) => q.pe, fmt: num, sort: 'peratio.lasttwelvemonths' },
  { id: 'fpe', label: 'Fwd P/E', group: 'Valuation', desc: 'Price / forward earnings (next fiscal year estimate)', get: (q) => q.forwardPe, fmt: num, sort: 'forward_pe' },
  { id: 'pb', label: 'P/B', group: 'Valuation', desc: 'Price / book', get: (q) => q.priceToBook, fmt: num, sort: 'pricebookratio.quarterly' },
  { id: 'eps', label: 'EPS', group: 'Valuation', desc: 'Earnings per share, trailing 12 months', get: (q) => q.eps, fmt: num },
  { id: 'epsf', label: 'Fwd EPS', group: 'Valuation', desc: 'Forward earnings per share', get: (q) => q.epsForward, fmt: num },
  { id: 'epsg', label: 'Fwd EPS gr.', group: 'Valuation', desc: 'Forward EPS vs trailing EPS', get: (q) => vs(q.epsForward, q.eps), fmt: pct, cls: changeClass },
  { id: 'bv', label: 'Book/share', group: 'Valuation', get: (q) => q.bookValue, fmt: num },
  { id: 'shares', label: 'Shares out', group: 'Valuation', get: (q) => q.sharesOutstanding, fmt: compact },
  // Dividends
  { id: 'dy', label: 'Div yield', group: 'Dividends', get: (q) => q.dividendYield, fmt: pctUnsigned, sort: 'forward_dividend_yield' },
  { id: 'drate', label: 'Div rate', group: 'Dividends', desc: 'Annual dividend per share', get: (q) => q.dividendRate, fmt: num },
  { id: 'payout', label: 'Payout ratio', group: 'Dividends', desc: 'Annual dividend / trailing EPS', get: (q) => (q.dividendRate && q.eps && q.eps > 0 ? (q.dividendRate / q.eps) * 100 : undefined), fmt: pctUnsigned },
  { id: 'divDate', label: 'Div date', group: 'Dividends', desc: 'Next or most recent dividend date', get: (q) => q.dividendDate, fmt: day },
  // Performance
  { id: 'w52', label: '52W chg', group: 'Performance', desc: '52-week change %', get: (q) => q.fiftyTwoWeekChangePercent, fmt: pct, cls: changeClass, sort: 'fiftytwowkpercentchange' },
  { id: 'hi52', label: 'From 52W high', group: 'Performance', get: (q) => vs(q.price, q.fiftyTwoWeekHigh), fmt: pct, cls: changeClass },
  { id: 'lo52', label: 'From 52W low', group: 'Performance', get: (q) => vs(q.price, q.fiftyTwoWeekLow), fmt: pct, cls: changeClass },
  { id: 'pos52', label: '52W position', group: 'Performance', desc: 'Where the price sits in its 52-week range (0% = low, 100% = high)', get: (q) => (isNum(q.fiftyTwoWeekHigh) && isNum(q.fiftyTwoWeekLow) && q.fiftyTwoWeekHigh > q.fiftyTwoWeekLow ? ((q.price - q.fiftyTwoWeekLow) / (q.fiftyTwoWeekHigh - q.fiftyTwoWeekLow)) * 100 : undefined), fmt: (v) => (isNum(v) ? `${v.toFixed(0)}%` : '—') },
  { id: 'ytd', label: 'YTD return', group: 'Performance', desc: 'Year-to-date return (funds)', get: (q) => q.ytdReturn, fmt: pct, cls: changeClass },
  { id: 'ret3m', label: '3M return', group: 'Performance', desc: 'Trailing 3-month return (funds)', get: (q) => q.threeMonthReturn, fmt: pct, cls: changeClass },
  // Technicals
  { id: 'sma50', label: 'vs SMA50', group: 'Technicals', desc: 'Price vs 50-day moving average', get: (q) => vs(q.price, q.fiftyDayAverage), fmt: pct, cls: changeClass },
  { id: 'sma200', label: 'vs SMA200', group: 'Technicals', desc: 'Price vs 200-day moving average', get: (q) => vs(q.price, q.twoHundredDayAverage), fmt: pct, cls: changeClass },
  { id: 'smaCross', label: 'SMA50 vs 200', group: 'Technicals', desc: '50-day vs 200-day moving average (above 0 = golden-cross side)', get: (q) => vs(q.fiftyDayAverage, q.twoHundredDayAverage), fmt: pct, cls: changeClass },
  { id: 'sma50v', label: 'SMA50', group: 'Technicals', desc: '50-day moving average', get: (q) => q.fiftyDayAverage, fmt: price },
  { id: 'sma200v', label: 'SMA200', group: 'Technicals', desc: '200-day moving average', get: (q) => q.twoHundredDayAverage, fmt: price },
  { id: 'hi52v', label: '52W high', group: 'Technicals', get: (q) => q.fiftyTwoWeekHigh, fmt: price },
  { id: 'lo52v', label: '52W low', group: 'Technicals', get: (q) => q.fiftyTwoWeekLow, fmt: price },
  // Funds
  { id: 'aum', label: 'Net assets', group: 'Funds', desc: 'Fund net assets', get: (q) => q.netAssets, fmt: compact, sortEtf: 'fundnetassets' },
  { id: 'expense', label: 'Expense ratio', group: 'Funds', desc: 'Net expense ratio', get: (q) => q.expenseRatio, fmt: pctUnsigned },
  // Info
  { id: 'rating', label: 'Analyst', group: 'Info', desc: 'Average analyst rating', get: (q) => q.analystRating, fmt: (v) => (typeof v === 'string' ? v.replace(/^[\d.]+ - /, '') : '—') },
  { id: 'exch', label: 'Exchange', group: 'Info', get: (q) => q.exchangeName, fmt: (v) => String(v ?? '—') },
  { id: 'earn', label: 'Earnings', group: 'Info', desc: 'Earnings date', get: (q) => q.earningsTimestamp, fmt: day },
  { id: 'listed', label: 'First trade', group: 'Info', desc: 'First trading day', get: (q) => q.firstTradeDate, fmt: day },
  { id: 'ccy', label: 'Currency', group: 'Info', get: (q) => q.currency, fmt: (v) => String(v ?? '—') },
];
const COLS: Record<string, ColDef> = Object.fromEntries(COL_LIST.map((c) => [c.id, c]));

const COLUMN_SETS: Record<string, string[]> = {
  Overview: ['price', 'chg', 'vol', 'relvol', 'mcap', 'pe', 'eps', 'rating'],
  Performance: ['price', 'chg', 'chgAbs', 'w52', 'hi52', 'lo52', 'vol'],
  Valuation: ['price', 'mcap', 'pe', 'fpe', 'pb', 'eps', 'epsf'],
  Dividends: ['price', 'dy', 'drate', 'payout', 'divDate', 'pe', 'mcap'],
  Technicals: ['price', 'chg', 'sma50', 'sma200', 'smaCross', 'hi52', 'lo52', 'relvol'],
  Trading: ['price', 'chg', 'gap', 'vol', 'avgvol', 'relvol', 'dollarVol', 'exch', 'earn'],
  Funds: ['price', 'chg', 'aum', 'ytd', 'ret3m', 'expense', 'dy', 'vol'],
};

/** Known column ids only, each once; null when nothing usable is left. */
function cleanCols(cols: unknown): string[] | null {
  if (!Array.isArray(cols)) return null;
  const out = [...new Set(cols.filter((c): c is string => typeof c === 'string' && c in COLS))];
  return out.length ? out : null;
}
const sameCols = (a: string[], b: string[]) => a.length === b.length && a.every((c, i) => c === b[i]);
/** Moves `id` next to `target` (before it, or after it when `after`). */
function moveCol(cols: string[], id: string, target: string, after: boolean): string[] {
  if (id === target) return cols;
  const rest = cols.filter((c) => c !== id);
  const i = rest.indexOf(target);
  if (i < 0) return cols;
  rest.splice(after ? i + 1 : i, 0, id);
  return rest;
}

const PAGE = 100;

/** Phones show one value column: whatever the list is sorted by (price & change are always visible). */
const MOBILE_SORTS = ['mcap', 'chg', 'vol', 'relvol', 'price', 'pe', 'fpe', 'dy', 'w52', 'hi52', 'sma200', 'eps'];

export default function ScreenerPage() {
  const nav = useNavigate();
  const mobile = useIsMobile();
  const [asset, setAsset] = useState<Asset>('EQUITY');
  const [region, setRegion] = useState('us');
  const [filters, setFilters] = useState<Record<string, FilterVal>>({ mcap: { min: 300 * M } });
  const [logic, setLogic] = useState<FilterLogic>('AND');
  const [predef, setPredef] = useState('day_gainers');
  const [sort, setSort] = useState<{ col: string; dir: 'ASC' | 'DESC' }>({ col: 'mcap', dir: 'DESC' });
  const [userSorted, setUserSorted] = useState(false);
  const [rows, setRows] = useState<Quote[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [scanLimit, setScanLimit] = useState<number>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const reqId = useRef(0);
  const [editing, setEditing] = useState<{ id: string; el: HTMLElement } | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const addMenu = useMenu();
  const savedMenu = useMenu();
  const logicMenu = useMenu();
  const colMenu = useMenu<string>();
  const [colEditor, setColEditor] = useState<HTMLElement | { x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ id: string; over?: string; after?: boolean } | null>(null);
  const screens = useScreens();
  const quotes = useQuoteStore((s) => s.quotes);
  const addSymbols = useWatchlists((s) => s.addSymbols);
  const activeList = useWatchlists((s) => s.lists.find((l) => l.id === s.activeId));

  const columns = cleanCols(screens.activeColumns) ?? COLUMN_SETS.Overview;
  const setColumns = (cols: string[]) => screens.setActiveColumns(cols.length ? cols : COLUMN_SETS.Overview);
  const layouts = screens.layouts ?? [];
  const activeSet = Object.keys(COLUMN_SETS).find((k) => sameCols(COLUMN_SETS[k], columns));
  const activeLayout = activeSet ? undefined : layouts.find((l) => sameCols(cleanCols(l.cols) ?? [], columns));

  const sortCol = COLS[sort.col] ?? COLS.mcap;
  const serverSort = asset === 'ETF' ? sortCol.sortEtf : sortCol.sort;
  const activeFilterCount = FIELDS.filter((f) => f.assets.includes(asset) && filters[f.id] !== undefined).length;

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
            logic: logic === 'OR' ? 'or' : 'and',
            sortField: serverSort ?? (asset === 'ETF' ? 'fundnetassets' : 'intradaymarketcap'),
            sortType: sort.dir,
            offset,
            size: PAGE,
          });
        if (id !== reqId.current) return;
        setTotal(res.total);
        setScanLimit(res.scanLimit);
        setRows((prev) => {
          const next = offset === 0 ? res.quotes : [...prev, ...res.quotes.filter((q) => !prev.some((p) => p.symbol === q.symbol))];
          setHasMore(res.quotes.length >= PAGE && next.length < res.total && (offset === 0 || next.length > prev.length));
          return next;
        });
      } catch (e) {
        if (id !== reqId.current) return;
        setError((e as Error).message);
        if (offset === 0) setRows([]);
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [asset, region, filters, logic, predef, serverSort, sort.dir],
  );

  useEffect(() => {
    load(0);
  }, [load]);

  // Live updates for loaded rows
  useSubscribe(rows.slice(0, 300).map((r) => r.symbol));

  const display = useMemo(() => {
    const merged = rows.map((r) => {
      const live = quotes[r.symbol];
      if (!live) return r;
      // Use regular-session figures when rolled overnight so Day Losers / filters don't collapse to 0.00%.
      const reg = live.reg ?? live;
      return { ...r, price: reg.price, change: reg.change, changePercent: reg.changePercent, volume: reg.volume ?? r.volume };
    });
    // Preserve Yahoo's server order for Pre-built screens (e.g. Day losers, Most active) until the user picks a sort.
    if ((!serverSort && asset !== 'PREDEFINED') || (asset === 'PREDEFINED' && userSorted) || asset === 'CRYPTO') {
      const get = sortCol.get;
      const dir = sort.dir === 'ASC' ? 1 : -1;
      merged.sort((a, b) => {
        const va = get(a),
          vb = get(b);
        // Missing values always sink to the bottom.
        const ma = va === undefined || va === '',
          mb = vb === undefined || vb === '';
        if (ma || mb) return ma === mb ? 0 : ma ? 1 : -1;
        if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
        return String(va).localeCompare(String(vb)) * dir;
      });
    }
    return merged;
  }, [rows, quotes, serverSort, sortCol, sort.dir, asset, userSorted]);

  const cols = columns.map((c) => COLS[c]);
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
    const cell = (v: unknown) => (typeof v === 'string' ? `"${v.replace(/"/g, '""')}"` : String(v ?? ''));
    const lines = display.map((q) => [q.symbol, cell(q.name ?? ''), ...cols.map((c) => cell(c.get(q)))].join(','));
    downloadFile(`screener-${new Date().toISOString().slice(0, 10)}.csv`, [head.join(','), ...lines].join('\n'), 'text/csv');
  };

  const saveScreen = async () => {
    const cur = screens.screens.find((s) => s.id === savedId);
    const name = await promptText('Screen name', cur?.name ?? 'My screen');
    if (!name) return;
    const id = screens.save({ name, asset, region, filters, logic, sort, columns }, cur?.name === name ? cur.id : undefined);
    setSavedId(id);
    toast('Screen saved', name, 'success');
  };

  const saveDynamic = () => {
    const name = screens.screens.find((s) => s.id === savedId)?.name ?? (asset === 'PREDEFINED' ? (PREDEFINED.find(([id]) => id === predef)?.[1] ?? 'Screen') : 'My screen');
    if (asset === 'PREDEFINED') return openDynamicListDialog({ seed: { name, spec: blankSpec({ source: 'predefined', predefined: predef }) } });
    const a = asset === 'ETF' ? 'ETF' : 'EQUITY';
    const known = DYNAMIC_SORTS.some((x) => x.field === serverSort && x.assets.includes(a));
    openDynamicListDialog({
      seed: {
        name,
        spec: blankSpec({ asset: a, region, filters, logic, sort: { field: known ? serverSort! : a === 'ETF' ? 'fundnetassets' : 'intradaymarketcap', dir: sort.dir } }),
      },
    });
  };

  const saveLayout = async () => {
    const name = await promptText('Column layout name', activeLayout?.name ?? 'My columns');
    if (!name?.trim()) return;
    screens.saveLayout(name.trim(), columns);
    toast('Column layout saved', name.trim(), 'success');
  };

  return (
    <div className="flex h-full flex-col">
      <div className="pt-safe shrink-0 border-b border-line">
        <div className="flex items-center gap-1 px-3 pt-1.5">
          <h1 className="text-lg font-bold">Screener</h1>
          <button className="flex min-w-0 items-center gap-1 rounded px-2 py-1 text-sm text-muted hover:bg-hover" onClick={(e) => savedMenu.show(e.currentTarget)}>
            <span className="truncate">{screens.screens.find((s) => s.id === savedId)?.name ?? 'Unsaved screen'}</span> <ChevronDown size={14} className="shrink-0" />
          </button>
          {mobile && (
            <span className="shrink-0 whitespace-nowrap text-xs text-muted">
              {loading && <Loader2 size={12} className="mr-1 inline animate-spin" />}
              {fmtNum(total, 0)}
            </span>
          )}
          <div className="flex-1" />
          <button className="icon-btn" title="Save screen" onClick={saveScreen}>
            <Save size={17} />
          </button>
          <button className="icon-btn" title="Export CSV" onClick={exportCsv}>
            <Download size={17} />
          </button>
          {asset !== 'CRYPTO' && (
            <button className="icon-btn" title="Save as a dynamic watchlist (refreshes on its own)" onClick={saveDynamic}>
              <Zap size={17} />
            </button>
          )}
          <button
            className="icon-btn"
            title="Add all results to the active watchlist"
            onClick={() => {
              if (activeList?.dynamic) {
                toast('The active watchlist is dynamic', 'Switch to a regular list to add these symbols, or save this screen as a dynamic list.', 'error');
                return;
              }
              if (!display.length) {
                toast('No results to add', undefined, 'info');
                return;
              }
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
            setUserSorted(false);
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
              <button
                key={id}
                className={`chip shrink-0 ${predef === id ? 'active' : ''}`}
                onClick={() => {
                  setPredef(id);
                  setUserSorted(false);
                }}
              >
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
              {activeFilterCount > 1 && (
                <button className="chip shrink-0" title="How the filters combine" onClick={(e) => logicMenu.show(e.currentTarget)}>
                  Match {logic === 'AND' ? 'all' : 'any'} <ChevronDown size={12} />
                </button>
              )}
              {activeFields
                .filter((f) => filters[f.id] !== undefined)
                .map((f, i) => (
                  <Fragment key={f.id}>
                    {i > 0 && (
                      <button
                        className="shrink-0 rounded px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted hover:bg-hover hover:text-fg"
                        title={logic === 'AND' ? 'Every filter must match. Click to match any filter instead.' : 'Any one filter can match. Click to require every filter instead.'}
                        onClick={() => setLogic((l) => (l === 'AND' ? 'OR' : 'AND'))}
                      >
                        {logic === 'AND' ? 'and' : 'or'}
                      </button>
                    )}
                    <span className="chip active shrink-0 !pr-1">
                      <button onClick={(e) => setEditing({ id: f.id, el: e.currentTarget.parentElement as HTMLElement })}>
                        {f.label}: {describe(f, filters[f.id])}
                      </button>
                      <button className="inline-flex h-5 w-5 items-center justify-center rounded-full hover:bg-accent/20" aria-label={`Remove ${f.label}`} onClick={() => setFilter(f.id, null)}>
                        <X size={12} />
                      </button>
                    </span>
                  </Fragment>
                ))}
              <button className="chip shrink-0" onClick={(e) => addMenu.show(e.currentTarget)}>
                <Plus size={13} /> Filter
              </button>
              {activeFilterCount > 0 && (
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
            MOBILE_SORTS.filter(
              (c) =>
                !(asset === 'CRYPTO' && ['pe', 'fpe', 'dy', 'eps', 'sma200'].includes(c)) &&
                !(asset === 'ETF' && ['pe', 'fpe', 'eps'].includes(c)),
            ).map((c) => {
              const active = !(asset === 'PREDEFINED' && !userSorted) && sort.col === c;
              return (
                <button
                  key={c}
                  className={`shrink-0 whitespace-nowrap rounded px-2 py-1 text-xs font-medium ${active ? 'bg-accent/15 text-accent' : 'text-muted'}`}
                  onClick={() => {
                    setUserSorted(true);
                    setSort((st) => ({ col: c, dir: active && st.dir === 'DESC' ? 'ASC' : 'DESC' }));
                  }}
                >
                  {asset === 'ETF' && c === 'mcap' ? 'Net assets' : COLS[c].label}
                  {active ? (sort.dir === 'DESC' ? ' ↓' : ' ↑') : ''}
                </button>
              );
            })}
          {!mobile && (
            <>
              {Object.keys(COLUMN_SETS).map((k) => (
                <button key={k} className={`shrink-0 rounded px-2 py-1 text-xs font-medium ${activeSet === k ? 'bg-hover text-fg' : 'text-muted hover:text-fg'}`} onClick={() => setColumns(COLUMN_SETS[k])}>
                  {k}
                </button>
              ))}
              {layouts.length > 0 && <span className="mx-1 h-4 shrink-0 border-l border-line" />}
              {layouts.map((l) => (
                <button
                  key={l.id}
                  className={`shrink-0 rounded px-2 py-1 text-xs font-medium ${activeLayout?.id === l.id ? 'bg-hover text-fg' : 'text-muted hover:text-fg'}`}
                  title="Your saved layout"
                  onClick={() => setColumns(cleanCols(l.cols) ?? COLUMN_SETS.Overview)}
                >
                  {l.name}
                </button>
              ))}
              {!activeSet && !activeLayout && <span className="shrink-0 rounded bg-hover px-2 py-1 text-xs font-medium text-fg">Custom</span>}
              <button className="ml-1 flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs font-medium text-muted hover:bg-hover hover:text-fg" title="Add, remove and reorder columns" onClick={(e) => setColEditor(e.currentTarget)}>
                <Columns3 size={13} /> Columns
              </button>
            </>
          )}
          {!mobile && (
            <>
              <span className="flex-1" />
              <span
                className="shrink-0 whitespace-nowrap pl-2 text-xs text-muted"
                title={scanLimit ? `Forward P/E isn't screenable at the source, so it is checked across the ${fmtNum(scanLimit, 0)} largest matches by market cap` : undefined}
              >
                {loading && <Loader2 size={12} className="mr-1 inline animate-spin" />}
                {fmtNum(total, 0)} matches
                {scanLimit ? ` in the top ${fmtCompact(scanLimit)}` : ''}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {error && <div className="m-3 rounded bg-down/10 p-3 text-sm text-down">{error}</div>}
        {mobile ? (
          <div>
            {display.map((q) => {
              const second = (sort.col === 'price' || sort.col === 'chg' ? undefined : COLS[sort.col]) ?? COLS.vol;
              return (
                <button key={q.symbol} ref={visibleRef(q.symbol)} className="flex w-full items-center gap-2.5 border-b border-line px-3 py-2 text-left active:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(q.symbol)}`)}>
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
                  <th
                    key={c.id}
                    draggable
                    title={`${c.desc ?? c.label}\nClick to sort, drag to move, right-click for options`}
                    className={`cursor-pointer select-none whitespace-nowrap px-3 py-2 text-right font-medium hover:text-fg ${drag?.id === c.id ? 'opacity-40' : ''} ${
                      drag?.over === c.id && drag.id !== c.id ? (drag.after ? 'shadow-[inset_-2px_0_0_var(--color-accent)]' : 'shadow-[inset_2px_0_0_var(--color-accent)]') : ''
                    }`}
                    onClick={() => setSort((s) => ({ col: c.id, dir: s.col === c.id && s.dir === 'DESC' ? 'ASC' : 'DESC' }))}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      colMenu.show({ x: e.clientX, y: e.clientY }, c.id);
                    }}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', c.id);
                      setDrag({ id: c.id });
                    }}
                    onDragOver={(e) => {
                      if (!drag) return;
                      e.preventDefault();
                      const r = e.currentTarget.getBoundingClientRect();
                      const after = e.clientX > r.left + r.width / 2;
                      if (drag.over !== c.id || drag.after !== after) setDrag({ id: drag.id, over: c.id, after });
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (drag?.over) setColumns(moveCol(columns, drag.id, drag.over, !!drag.after));
                      setDrag(null);
                    }}
                    onDragEnd={() => setDrag(null)}
                  >
                    {c.label}
                    {sort.col === c.id && <span className="ml-0.5 text-accent">{sort.dir === 'DESC' ? '↓' : '↑'}</span>}
                  </th>
                ))}
                <th className="w-10 px-1 py-1 text-right">
                  <button className="icon-btn h-6 min-w-6 text-muted" title="Add or remove columns" onClick={(e) => setColEditor(e.currentTarget)}>
                    <Plus size={14} />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {display.map((q) => (
                <tr key={q.symbol} ref={visibleRef(q.symbol)} className="cursor-pointer border-b border-line hover:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(q.symbol)}`)}>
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
                  <td />
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {hasMore && (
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
            right: (
              <span
                role="button"
                tabIndex={0}
                aria-label={`Delete ${s.name}`}
                className="inline-flex h-8 w-8 items-center justify-center rounded hover:bg-hover hover:text-down"
                onClick={(e) => {
                  e.stopPropagation();
                  screens.remove(s.id);
                  if (savedId === s.id) setSavedId(null);
                }}
              >
                <Trash2 size={15} />
              </span>
            ),
            onClick: () => {
              setSavedId(s.id);
              setAsset(s.asset as Asset);
              setRegion(s.region);
              setFilters(s.filters);
              setLogic(s.logic ?? 'AND');
              if (s.sort && COLS[s.sort.col]) setSort(s.sort);
              setColumns((Array.isArray(s.columns) ? cleanCols(s.columns) : COLUMN_SETS[s.columns]) ?? COLUMN_SETS.Overview);
            },
          })),
          ...(screens.screens.length ? [] : [{ label: 'No saved screens yet', disabled: true }]),
          { divider: true },
          { label: 'New screen', icon: <Plus size={14} />, onClick: () => { setSavedId(null); setFilters({}); setLogic('AND'); } },
        ]}
      />
      <Menu
        {...logicMenu}
        title="Combine filters"
        minWidth={260}
        items={[
          ...(mobile ? [] : [{ header: true, label: 'Combine filters' }]),
          { label: 'Match all filters (AND)', checked: logic === 'AND', onClick: () => setLogic('AND') },
          { label: 'Match any filter (OR)', checked: logic === 'OR', onClick: () => setLogic('OR') },
          { render: () => <div className="px-3 pb-2 pt-1 text-xs text-muted md:max-w-[260px]">The region applies either way.</div> },
        ]}
      />
      <Menu
        {...colMenu}
        items={(() => {
          const id = colMenu.data;
          if (!id || !COLS[id]) return [];
          const i = columns.indexOf(id);
          return [
            { header: true, label: COLS[id].label },
            { label: 'Sort descending', icon: <ArrowDown size={14} />, checked: sort.col === id && sort.dir === 'DESC', onClick: () => setSort({ col: id, dir: 'DESC' }) },
            { label: 'Sort ascending', icon: <ArrowUp size={14} />, checked: sort.col === id && sort.dir === 'ASC', onClick: () => setSort({ col: id, dir: 'ASC' }) },
            { divider: true },
            { label: 'Move left', icon: <ChevronLeft size={14} />, disabled: i <= 0, onClick: () => setColumns(moveCol(columns, id, columns[i - 1], false)) },
            { label: 'Move right', icon: <ChevronRight size={14} />, disabled: i >= columns.length - 1, onClick: () => setColumns(moveCol(columns, id, columns[i + 1], true)) },
            { label: 'Remove column', icon: <X size={14} />, disabled: columns.length <= 1, onClick: () => setColumns(columns.filter((c) => c !== id)) },
            { divider: true },
            {
              label: 'Edit columns…',
              icon: <Columns3 size={14} />,
              onClick: () => {
                const at = colMenu.anchor;
                setTimeout(() => setColEditor(at), 0);
              },
            },
          ];
        })()}
      />
      {colEditor && (
        <ColumnEditor
          anchor={colEditor}
          columns={columns}
          onChange={setColumns}
          onClose={() => setColEditor(null)}
          layouts={layouts}
          onSaveLayout={saveLayout}
          onRemoveLayout={(l) => screens.removeLayout(l.id)}
        />
      )}
      {editing && (
        <FilterEditor
          key={editing.id}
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

function ColumnEditor({
  anchor,
  columns,
  onChange,
  onClose,
  layouts,
  onSaveLayout,
  onRemoveLayout,
}: {
  anchor: HTMLElement | { x: number; y: number };
  columns: string[];
  onChange: (cols: string[]) => void;
  onClose: () => void;
  layouts: ColumnLayout[];
  onSaveLayout: () => void;
  onRemoveLayout: (l: ColumnLayout) => void;
}) {
  const [query, setQuery] = useState('');
  const [drag, setDrag] = useState<{ id: string; over?: string; after?: boolean } | null>(null);
  const term = query.trim().toLowerCase();
  const groups = GROUPS.map((g) => ({
    g,
    list: COL_LIST.filter((c) => c.group === g && (!term || `${c.label} ${c.desc ?? ''} ${c.group}`.toLowerCase().includes(term))),
  })).filter((x) => x.list.length);
  const toggle = (id: string) => onChange(columns.includes(id) ? columns.filter((c) => c !== id) : [...columns, id]);

  return (
    <Popover anchor={anchor} open onClose={onClose} align="right" sheet={false}>
      <div className="flex w-[min(620px,calc(100vw-16px))] flex-col">
        <div className="flex items-center border-b border-line px-3 py-2">
          <span className="text-sm font-semibold">Columns</span>
          <span className="ml-2 text-xs text-muted">{columns.length} shown</span>
        </div>
        <div className="flex h-[min(60vh,460px)] min-h-0">
          <div className="flex w-[44%] min-h-0 flex-col border-r border-line">
            <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Shown · drag to reorder</div>
            <div className="min-h-0 flex-1 overflow-auto px-1 pb-2">
              {columns.map((id, i) => (
                <div
                  key={id}
                  draggable
                  className={`flex items-center gap-1 rounded py-0.5 pl-1.5 pr-0.5 text-sm hover:bg-hover ${drag?.id === id ? 'opacity-40' : ''} ${
                    drag?.over === id && drag.id !== id ? (drag.after ? 'shadow-[inset_0_-2px_0_var(--color-accent)]' : 'shadow-[inset_0_2px_0_var(--color-accent)]') : ''
                  }`}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', id);
                    setDrag({ id });
                  }}
                  onDragOver={(e) => {
                    if (!drag) return;
                    e.preventDefault();
                    const r = e.currentTarget.getBoundingClientRect();
                    const after = e.clientY > r.top + r.height / 2;
                    if (drag.over !== id || drag.after !== after) setDrag({ id: drag.id, over: id, after });
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (drag?.over) onChange(moveCol(columns, drag.id, drag.over, !!drag.after));
                    setDrag(null);
                  }}
                  onDragEnd={() => setDrag(null)}
                >
                  <GripVertical size={14} className="shrink-0 cursor-grab text-muted" />
                  <span className="min-w-0 flex-1 truncate" title={COLS[id].desc}>
                    {COLS[id].label}
                  </span>
                  <button className="icon-btn h-6 min-w-6 text-muted disabled:opacity-30" title="Move up" disabled={i === 0} onClick={() => onChange(moveCol(columns, id, columns[i - 1], false))}>
                    <ChevronUp size={14} />
                  </button>
                  <button className="icon-btn h-6 min-w-6 text-muted disabled:opacity-30" title="Move down" disabled={i === columns.length - 1} onClick={() => onChange(moveCol(columns, id, columns[i + 1], true))}>
                    <ChevronDown size={14} />
                  </button>
                  <button className="icon-btn h-6 min-w-6 text-muted disabled:opacity-30" title="Remove" disabled={columns.length <= 1} onClick={() => onChange(columns.filter((c) => c !== id))}>
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="p-2">
              <div className="relative">
                <Search size={14} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
                <input className="input w-full pl-7" placeholder="Find a column" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto px-1 pb-2">
              {groups.map(({ g, list }) => (
                <div key={g}>
                  <div className="px-2 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted">{g}</div>
                  {list.map((c) => {
                    const on = columns.includes(c.id);
                    return (
                      <label key={c.id} className="flex cursor-pointer items-start gap-2 rounded px-2 py-1 text-sm hover:bg-hover">
                        <input type="checkbox" className="mt-[3px]" checked={on} disabled={on && columns.length <= 1} onChange={() => toggle(c.id)} />
                        <span className="min-w-0">
                          {c.label}
                          {c.desc && <span className="block truncate text-xs text-muted">{c.desc}</span>}
                        </span>
                      </label>
                    );
                  })}
                </div>
              ))}
              {!groups.length && <div className="p-4 text-center text-sm text-muted">No columns match “{query}”</div>}
            </div>
          </div>
        </div>
        {layouts.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-line px-3 py-2">
            <span className="text-xs text-muted">Saved layouts</span>
            {layouts.map((l) => (
              <span key={l.id} className="chip h-6 px-2">
                <button onClick={() => onChange(cleanCols(l.cols) ?? COLUMN_SETS.Overview)}>{l.name}</button>
                <button title={`Delete “${l.name}”`} onClick={() => onRemoveLayout(l)}>
                  <Trash2 size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2 border-t border-line p-2">
          <button className="btn-outline h-7 text-xs" onClick={onSaveLayout}>
            <Save size={13} /> Save layout…
          </button>
          <button className="btn-ghost h-7 text-xs" onClick={() => onChange(COLUMN_SETS.Overview)}>
            Reset
          </button>
          <span className="flex-1" />
          <button className="btn-primary h-7 text-xs" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Popover>
  );
}
