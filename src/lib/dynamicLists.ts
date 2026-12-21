import { useEffect, useRef, useState } from 'react';
import { fetchPredefined, runScreener } from './api';
import { B, M, toFilters } from './screenerFields';
import { useWatchlists, type DynamicSpec, type Watchlist } from '../store/watchlists';
import type { SavedScreen } from '../store/screens';

/** Yahoo sort fields a dynamic list can order its matches by. */
export const DYNAMIC_SORTS: { field: string; label: string; assets: DynamicSpec['asset'][] }[] = [
  { field: 'intradaymarketcap', label: 'Market cap', assets: ['EQUITY'] },
  { field: 'fundnetassets', label: 'Net assets', assets: ['ETF'] },
  { field: 'percentchange', label: 'Change %', assets: ['EQUITY', 'ETF'] },
  { field: 'dayvolume', label: 'Volume', assets: ['EQUITY', 'ETF'] },
  { field: 'avgdailyvol3m', label: 'Avg volume (3M)', assets: ['EQUITY', 'ETF'] },
  { field: 'intradayprice', label: 'Price', assets: ['EQUITY', 'ETF'] },
  { field: 'fiftytwowkpercentchange', label: '52-week change', assets: ['EQUITY'] },
  { field: 'forward_dividend_yield', label: 'Dividend yield', assets: ['EQUITY'] },
  { field: 'peratio.lasttwelvemonths', label: 'P/E', assets: ['EQUITY'] },
  { field: 'forward_pe', label: 'Forward P/E', assets: ['EQUITY'] },
  { field: 'pricebookratio.quarterly', label: 'Price / Book', assets: ['EQUITY'] },
];

export const REFRESH_CHOICES = [1, 5, 15, 60];

export function blankSpec(patch: Partial<DynamicSpec> = {}): DynamicSpec {
  return {
    source: 'screen',
    asset: 'EQUITY',
    region: 'us',
    filters: { mcap: { min: 2 * B } },
    logic: 'AND',
    sort: { field: 'percentchange', dir: 'DESC' },
    limit: 25,
    refresh: 5,
    pinned: [],
    hidden: [],
    results: [],
    ...patch,
  };
}

export interface DynamicPreset {
  id: string;
  name: string;
  desc: string;
  spec: Partial<DynamicSpec>;
}

const liquid = { mcap: { min: 2 * B }, avgvol: { min: 500_000 } };

export const DYNAMIC_PRESETS: DynamicPreset[] = [
  { id: 'gainers', name: 'Top gainers', desc: 'Biggest % gains today, $2B+ market cap', spec: { filters: { ...liquid, chg: { min: 0 } }, sort: { field: 'percentchange', dir: 'DESC' } } },
  { id: 'losers', name: 'Top losers', desc: 'Biggest % drops today, $2B+ market cap', spec: { filters: { ...liquid, chg: { max: 0 } }, sort: { field: 'percentchange', dir: 'ASC' } } },
  { id: 'active', name: 'Most active', desc: 'Highest volume today, $2B+ market cap', spec: { filters: { mcap: { min: 2 * B } }, sort: { field: 'dayvolume', dir: 'DESC' } } },
  { id: 'mega', name: 'Mega caps', desc: 'Every US company over $200B', spec: { filters: { mcap: { min: 200 * B } }, sort: { field: 'intradaymarketcap', dir: 'DESC' }, limit: 50 } },
  { id: 'momentum', name: '52-week leaders', desc: 'Up 50%+ over a year, $10B+ market cap', spec: { filters: { mcap: { min: 10 * B }, w52: { min: 50 } }, sort: { field: 'fiftytwowkpercentchange', dir: 'DESC' }, refresh: 15 } },
  { id: 'dividends', name: 'High dividends', desc: 'Yield over 4%, $10B+ market cap', spec: { filters: { mcap: { min: 10 * B }, dy: { min: 4 } }, sort: { field: 'forward_dividend_yield', dir: 'DESC' }, refresh: 60 } },
  { id: 'value', name: 'Value large caps', desc: 'P/E under 15, $10B+ market cap', spec: { filters: { mcap: { min: 10 * B }, pe: { min: 0, max: 15 } }, sort: { field: 'intradaymarketcap', dir: 'DESC' }, refresh: 60 } },
  { id: 'tech', name: 'Tech leaders', desc: 'Largest technology companies', spec: { filters: { mcap: { min: 50 * B }, sector: ['Technology'] }, sort: { field: 'intradaymarketcap', dir: 'DESC' }, refresh: 15 } },
  { id: 'cheap-movers', name: 'Under $10 movers', desc: 'Price under $10, up 5%+, 1M+ volume', spec: { filters: { price: { max: 10 }, chg: { min: 5 }, vol: { min: M } }, sort: { field: 'percentchange', dir: 'DESC' }, refresh: 1 } },
  { id: 'etf-big', name: 'Largest ETFs', desc: 'By net assets', spec: { asset: 'ETF', filters: {}, sort: { field: 'fundnetassets', dir: 'DESC' }, refresh: 60 } },
  { id: 'etf-movers', name: 'ETF movers', desc: 'Biggest ETF gains today, $1B+ in assets', spec: { asset: 'ETF', filters: { aum: { min: B } }, sort: { field: 'percentchange', dir: 'DESC' } } },
  { id: 'shorted', name: 'Most shorted', desc: "Yahoo's most-shorted screen", spec: { source: 'predefined', predefined: 'most_shorted_stocks', refresh: 60 } },
  { id: 'smallcap', name: 'Small-cap gainers', desc: "Yahoo's small-cap gainers screen", spec: { source: 'predefined', predefined: 'small_cap_gainers' } },
  { id: 'growth', name: 'Undervalued growth', desc: "Yahoo's undervalued growth screen", spec: { source: 'predefined', predefined: 'undervalued_growth_stocks', refresh: 60 } },
];

/** A dynamic spec from a screen saved in the screener. */
export function specFromScreen(s: SavedScreen): DynamicSpec {
  const asset = s.asset === 'ETF' ? 'ETF' : 'EQUITY';
  const sortField = {
    mcap: asset === 'ETF' ? 'fundnetassets' : 'intradaymarketcap',
    chg: 'percentchange',
    vol: 'dayvolume',
    avgvol: 'avgdailyvol3m',
    price: 'intradayprice',
    w52: 'fiftytwowkpercentchange',
    dy: 'forward_dividend_yield',
    pe: 'peratio.lasttwelvemonths',
    fpe: 'forward_pe',
    pb: 'pricebookratio.quarterly',
  }[s.sort?.col ?? 'mcap'];
  return blankSpec({
    asset,
    region: s.region,
    filters: s.filters,
    logic: s.logic ?? 'AND',
    sort: { field: sortField ?? (asset === 'ETF' ? 'fundnetassets' : 'intradaymarketcap'), dir: s.sort?.dir ?? 'DESC' },
  });
}

/** The query part of a spec: when it changes, the matches are fetched again. */
export const queryKey = (d: DynamicSpec) =>
  JSON.stringify(
    d.source === 'predefined'
      ? [d.predefined, d.limit, d.hidden.length, d.pinned.length]
      : [d.asset, d.region, d.filters, d.logic, d.sort, d.limit, d.hidden.length, d.pinned.length],
  );

/** Fetch a spec's matches, enough of them to fill `limit` after hidden symbols drop out. */
export async function runDynamic(d: DynamicSpec): Promise<{ symbols: string[]; total: number }> {
  const size = Math.min(250, d.limit + d.hidden.length + d.pinned.length);
  const res =
    d.source === 'predefined'
      ? await fetchPredefined(d.predefined ?? 'day_gainers', size)
      : await runScreener({
          quoteType: d.asset,
          region: d.region,
          filters: toFilters(d.filters, d.asset),
          logic: d.logic === 'OR' ? 'or' : 'and',
          sortField: d.sort.field,
          sortType: d.sort.dir,
          size,
        });
  return { symbols: res.quotes.map((q) => q.symbol), total: res.total };
}

export interface DynamicStatus {
  loading: boolean;
  error?: string;
  total?: number;
  refresh: () => void;
}

/** Keeps a dynamic list's matches fresh while it's on screen: on open, when its query changes, and on its timer. */
export function useDynamicRefresh(list: Watchlist): DynamicStatus {
  const d = list.dynamic;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [total, setTotal] = useState<number>();
  const [tick, setTick] = useState(0);
  const lastTick = useRef(0);
  const req = useRef(0);
  const key = d ? queryKey(d) : '';
  const lastKey = useRef('');

  useEffect(() => {
    setTotal(undefined);
    setError(undefined);
    if (!d) return;
    const run = async () => {
      const id = ++req.current;
      setLoading(true);
      try {
        const spec = useWatchlists.getState().lists.find((l) => l.id === list.id)?.dynamic;
        if (!spec) return;
        const r = await runDynamic(spec);
        if (id !== req.current) return;
        useWatchlists.getState().setDynamicResults(list.id, r.symbols);
        setTotal(r.total);
        setError(undefined);
      } catch (e) {
        if (id === req.current) setError((e as Error).message);
      } finally {
        if (id === req.current) setLoading(false);
      }
    };
    // Fetch now unless these matches are fresh (e.g. the list was just reopened).
    const age = Date.now() - (d.refreshed ?? 0);
    const sig = `${list.id}|${key}`;
    // A changed query on the same list; switching lists alone isn't a change.
    const changed = lastKey.current.startsWith(`${list.id}|`) && lastKey.current !== sig;
    const forced = tick !== lastTick.current;
    lastTick.current = tick;
    const due = d.refresh * 60_000;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.visibilityState === 'visible') run();
        schedule(due);
      }, ms);
    };
    if (forced || age >= due || changed || !d.refreshed) {
      run();
      schedule(due);
    } else schedule(due - age);
    lastKey.current = sig;
    const onVisible = () => {
      const spec = useWatchlists.getState().lists.find((l) => l.id === list.id)?.dynamic;
      if (document.visibilityState === 'visible' && spec && Date.now() - (spec.refreshed ?? 0) >= due) {
        run();
        schedule(due);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      req.current++;
      setLoading(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.id, key, d?.refresh, tick, !!d]);

  return { loading, error, total, refresh: () => setTick((t) => t + 1) };
}
