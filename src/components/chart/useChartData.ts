import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HistoryResponse, Tick } from '../../../shared/types';
import { fetchHistory } from '../../lib/api';
import { stream, useQuoteStore, useSubscribe } from '../../lib/stream';
import { parseInterval, resample, tickBarTime, type IntervalDef } from '../../lib/intervals';
import type { Bar } from '../../indicators/registry';

const BASE_TO_ID: Record<string, string> = { '1m': '1m', '2m': '2m', '5m': '5m', '15m': '15m', '30m': '30m', '60m': '1h', '1d': '1D', '1wk': '1W', '1mo': '1M', '3mo': '3M' };

export interface ChartMeta {
  currency?: string;
  timezone?: string;
  gmtOffset: number;
  priceHint?: number;
  dividends: { t: number; amount: number }[];
  splits: { t: number; ratio: string }[];
  sessions?: HistoryResponse['sessions'];
}

export interface ChartData {
  bars: Bar[];
  iv: IntervalDef;
  meta: ChartMeta;
  loading: boolean;
  error?: string;
  noOlder: boolean;
  loadingOlder: boolean;
  loadOlder: () => void;
  reload: () => void;
  /** Increments whenever existing bars may have changed (load, refresh, older history). */
  rev: number;
}

const toBars = (h: HistoryResponse): Bar[] => h.t.map((t, i) => ({ t, o: h.o[i], h: h.h[i], l: h.l[i], c: h.c[i], v: h.v[i] ?? 0 }));

function mergeBars(a: Bar[], b: Bar[]): Bar[] {
  if (!a.length) return b;
  if (!b.length) return a;
  const map = new Map<number, Bar>();
  for (const x of a) map.set(x.t, x);
  for (const x of b) map.set(x.t, x);
  return [...map.values()].sort((x, y) => x.t - y.t);
}

export function useChartData(symbol: string, interval: string, extendedHours: boolean, enabled = true): ChartData {
  const iv = useMemo(() => parseInterval(interval), [interval]);
  const baseIv = useMemo(() => parseInterval(BASE_TO_ID[iv.base] ?? '1D'), [iv.base]);
  const intraday = iv.kind === 'intraday';
  const prepost = intraday && extendedHours;
  const [base, setBase] = useState<Bar[]>([]);
  // Which symbol/base interval `base` holds. Right after a switch the old bars are still in state for one render;
  // handing them out under the new interval made the chart apply range presets to the wrong dataset.
  const loadKey = `${symbol}|${iv.base}|${prepost}`;
  const [baseKey, setBaseKey] = useState('');
  const [meta, setMeta] = useState<ChartMeta>({ gmtOffset: 0, dividends: [], splits: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [noOlder, setNoOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [nonce, setNonce] = useState(0);
  const baseRef = useRef<Bar[]>([]);
  const metaRef = useRef(meta);
  const dayVol = useRef<number | undefined>(undefined);
  const reqId = useRef(0);
  const [rev, setRev] = useState(0);

  useSubscribe(enabled ? [symbol] : []);

  // Initial load
  useEffect(() => {
    if (!enabled) return;
    const id = ++reqId.current;
    // Drop the previous dataset so ticks/refreshes can't touch it while the new one loads.
    baseRef.current = [];
    setBase([]);
    setBaseKey('');
    setRev((r) => r + 1);
    setLoading(true);
    loadingOlderRef.current = false;
    setLoadingOlder(false);
    setError(undefined);
    setNoOlder(false);
    dayVol.current = undefined;
    fetchHistory({ symbol, interval: iv.base, prepost })
      .then((h) => {
        if (id !== reqId.current) return;
        const bars = toBars(h);
        baseRef.current = bars;
        const m: ChartMeta = {
          currency: h.currency,
          timezone: h.timezone,
          gmtOffset: h.gmtOffset ?? 0,
          priceHint: h.priceHint,
          dividends: h.dividends,
          splits: h.splits,
          sessions: h.sessions,
        };
        metaRef.current = m;
        setMeta(m);
        setBase(bars);
        setBaseKey(loadKey);
        setRev((r) => r + 1);
        setNoOlder(!!h.noOlder);
        if (!bars.length) setError('No data available for this symbol and interval');
      })
      .catch((e) => id === reqId.current && setError(e.message))
      .finally(() => id === reqId.current && setLoading(false));
  }, [symbol, iv.base, prepost, enabled, nonce]);

  // Live ticks
  useEffect(() => {
    if (!enabled) return;
    let pending: { tick: Tick; hi: number; lo: number; open: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const apply = () => {
      timer = null;
      const batch = pending;
      pending = null;
      const bars = baseRef.current;
      if (!batch || !bars.length) return;
      const { tick: t, hi, lo, open } = batch;
      const last = bars[bars.length - 1];
      const tSec = Math.floor(t.t / 1000);
      const bt = tickBarTime(last, tSec, baseIv, metaRef.current.gmtOffset);
      if (bt === null) return;
      let delta = 0;
      if (t.v !== undefined) {
        if (dayVol.current !== undefined && t.v >= dayVol.current) delta = t.v - dayVol.current;
        dayVol.current = t.v;
      } else if (t.ls !== undefined && t.ls > 0) {
        delta = t.ls;
      }
      let next: Bar[];
      if (bt > last.t) {
        next = [...bars, { t: bt, o: open, h: hi, l: lo, c: t.p, v: baseIv.kind === 'daily' && t.v ? t.v : delta }];
      } else {
        const upd: Bar = { ...last, h: Math.max(last.h, hi), l: Math.min(last.l, lo), c: t.p };
        if (baseIv.kind === 'daily' && t.v) upd.v = t.v;
        else upd.v += delta;
        next = bars.slice(0, -1).concat(upd);
      }
      baseRef.current = next;
      setBase(next);
    };
    const off = stream.onTicks((ticks) => {
      const q = useQuoteStore.getState().quotes[symbol];
      const always = q && ['CRYPTOCURRENCY', 'CURRENCY', 'FUTURE'].includes(q.type);
      for (const t of ticks) {
        if (t.s !== symbol) continue;
        if (!always) {
          const regular = t.mh !== undefined ? t.mh === 1 : !q || q.marketState === 'REGULAR' || !['EQUITY', 'ETF'].includes(q.type);
          const prePost =
            t.mh === 0 ||
            t.mh === 2 ||
            t.mh === 3 ||
            t.mh === 4 ||
            (t.mh === undefined && (q?.marketState === 'PRE' || q?.marketState === 'POST' || q?.marketState === 'PREPRE' || q?.marketState === 'POSTPOST'));
          // Daily+ bars only take regular-session prices; intraday also accepts pre/post/overnight when extended hours are on.
          if (!regular && !(intraday && extendedHours && prePost)) continue;
        }
        if (pending) {
          pending = {
            tick: { ...pending.tick, ...t, v: t.v ?? pending.tick.v, ls: (pending.tick.ls ?? 0) + (t.ls ?? 0) || undefined },
            hi: Math.max(pending.hi, t.p),
            lo: Math.min(pending.lo, t.p),
            open: pending.open,
          };
        } else {
          pending = { tick: t, hi: t.p, lo: t.p, open: t.p };
        }
      }
      if (pending && !timer) timer = setTimeout(apply, 60);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [symbol, baseIv, intraday, extendedHours, enabled]);

  // Periodic refresh of the most recent window to correct bars built from ticks.
  useEffect(() => {
    if (!enabled) return;
    const every = intraday ? 60_000 : 300_000;
    const id = setInterval(() => {
      const bars = baseRef.current;
      if (!bars.length || document.visibilityState !== 'visible') return;
      const from = bars[Math.max(0, bars.length - (intraday ? 120 : 10))].t;
      const gen = reqId.current;
      fetchHistory({ symbol, interval: iv.base, prepost, period1: from })
        .then((h) => {
          if (gen !== reqId.current) return; // dataset changed while the request was in flight
          const fresh = toBars(h);
          if (!fresh.length) return;
          // Replace the refreshed tail rather than merging, so misaligned provisional tick bars are pruned.
          const cutoff = fresh[0].t;
          const merged = baseRef.current.filter((b) => b.t < cutoff).concat(fresh);
          baseRef.current = merged;
          setBase(merged);
          setRev((r) => r + 1);
        })
        .catch(() => {});
    }, every);
    return () => clearInterval(id);
  }, [symbol, iv.base, prepost, intraday, enabled]);

  const loadingOlderRef = useRef(false);
  const loadOlder = useCallback(() => {
    if (noOlder || loadingOlderRef.current || !baseRef.current.length) return;
    const first = baseRef.current[0].t;
    const span =
      iv.base === '1m'
        ? 7 * 86400
        : iv.base === '60m'
          ? 365 * 86400
          : iv.base === '1d'
            ? 5 * 365 * 86400
            : iv.base === '1wk'
              ? 15 * 365 * 86400
              : iv.base === '1mo' || iv.base === '3mo'
                ? 30 * 365 * 86400
                : 60 * 86400;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const gen = reqId.current;
    fetchHistory({ symbol, interval: iv.base, prepost, period1: first - span, period2: first - 1 })
      .then((h) => {
        if (gen !== reqId.current) return;
        const older = toBars(h);
        if (h.noOlder || !older.length) setNoOlder(true);
        if (older.length) {
          const merged = mergeBars(older, baseRef.current);
          baseRef.current = merged;
          setBase(merged);
          setRev((r) => r + 1);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (gen === reqId.current) {
          loadingOlderRef.current = false;
          setLoadingOlder(false);
        }
      });
  }, [symbol, iv.base, prepost, noOlder]);

  const current = baseKey === loadKey;
  const bars = useMemo(() => (current ? resample(base, iv, meta.gmtOffset) : []), [current, base, iv, meta.gmtOffset]);

  return { bars, iv, meta, loading, error, noOlder, loadingOlder, loadOlder, reload: () => setNonce((n) => n + 1), rev };
}

/** Load history for comparison overlays (no live updates beyond periodic refresh). */
export function useCompareData(symbols: string[], interval: string, extendedHours: boolean) {
  const iv = parseInterval(interval);
  const [data, setData] = useState<Record<string, Bar[]>>({});
  const key = symbols.join(',');
  useEffect(() => {
    if (!symbols.length) {
      setData((prev) => (Object.keys(prev).length ? {} : prev));
      return;
    }
    let alive = true;
    const load = () =>
      Promise.all(
        symbols.map((s) =>
          fetchHistory({ symbol: s, interval: iv.base, prepost: iv.kind === 'intraday' && extendedHours })
            .then((h) => [s, resample(toBars(h), iv, h.gmtOffset ?? 0)] as const)
            .catch(() => [s, [] as Bar[]] as const),
        ),
      ).then((res) => alive && setData(Object.fromEntries(res)));
    load();
    const id = setInterval(load, iv.kind === 'intraday' ? 60_000 : 300_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, interval, extendedHours]);
  return data;
}
