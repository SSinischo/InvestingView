import { memo, useEffect, useId, useState } from 'react';
import { fetchSpark, type SparkData } from '../lib/api';

// Batches spark requests from many components into a few network calls.
type Entry = SparkData[string];
const cache = new Map<string, { data?: Entry; at: number }>();
const listeners = new Map<string, Set<() => void>>();
const queue = new Map<string, Set<string>>(); // range|interval -> symbols
let timer: ReturnType<typeof setTimeout> | null = null;

const RANGE_INTERVAL: Record<string, string> = { '1d': '5m', '5d': '30m', '1mo': '1d', '3mo': '1d', '1y': '1wk' };

function flushQueue() {
  timer = null;
  for (const [key, syms] of queue) {
    const [range, interval] = key.split('|');
    const list = [...syms];
    queue.delete(key);
    for (let i = 0; i < list.length; i += 40) {
      const chunk = list.slice(i, i + 40);
      fetchSpark(chunk, range, interval)
        .then((data) => {
          for (const s of chunk) {
            cache.set(`${s}|${range}`, { data: data[s], at: Date.now() });
            listeners.get(`${s}|${range}`)?.forEach((fn) => fn());
          }
        })
        .catch(() => {
          for (const s of chunk) {
            const prev = cache.get(`${s}|${range}`);
            cache.set(`${s}|${range}`, { data: prev?.data, at: Date.now() - 50_000 });
          }
        });
    }
  }
}

function request(symbol: string, range: string) {
  const interval = RANGE_INTERVAL[range] ?? '5m';
  const key = `${range}|${interval}`;
  if (!queue.has(key)) queue.set(key, new Set());
  queue.get(key)!.add(symbol);
  if (!timer) timer = setTimeout(flushQueue, 30);
}

export function useSpark(symbol: string, range = '1d', enabled = true): Entry | undefined {
  const key = `${symbol}|${range}`;
  const [, force] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const fn = () => force((n) => n + 1);
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key)!.add(fn);
    const check = (forceVisible = false) => {
      if (!forceVisible && typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const c = cache.get(key);
      if (!c || Date.now() - c.at > 60_000) {
        cache.set(key, { data: c?.data, at: Date.now() });
        request(symbol, range);
      }
    };
    check(true);
    const id = setInterval(() => check(false), 30_000);
    return () => {
      listeners.get(key)?.delete(fn);
      clearInterval(id);
    };
  }, [key, symbol, range, enabled]);
  return cache.get(key)?.data;
}

export const Sparkline = memo(function Sparkline({
  symbol,
  range = '1d',
  width = 64,
  height = 28,
  livePrice,
  className = '',
  fill = true,
  baseline = true,
  maxMove = 0,
}: {
  symbol: string;
  range?: string;
  width?: number;
  height?: number;
  livePrice?: number;
  className?: string;
  /** Shade the area under the line. */
  fill?: boolean;
  /** Dashed reference line at the previous close (1D) or the first price. */
  baseline?: boolean;
  /**
   * Fixed scale: the chart's full height spans maxMove% of the baseline price (0 = fit the data). The window slides to
   * show as much of the move as fits, centred on it when it all fits, and always keeps the latest price in view; moves
   * beyond it pin to the edge with a marker.
   */
  maxMove?: number;
}) {
  const data = useSpark(symbol, range);
  const gid = useId();
  if (!data || data.c.length < 2) return <div style={{ width, height }} className={className} />;
  const closes = livePrice !== undefined ? [...data.c, livePrice] : data.c;
  const base = range === '1d' ? (data.prevClose ?? closes[0]) : closes[0];
  const last = closes[closes.length - 1];
  const limit = maxMove > 0 ? (Math.abs(base) * maxMove) / 100 : 0;
  const dataHi = Math.max(...closes);
  const dataLo = Math.min(...closes);
  const hi = Math.max(dataHi, base);
  const lo = Math.min(dataLo, base);
  let min = lo;
  let max = hi;
  if (limit) {
    min = (lo + hi - limit) / 2;
    max = min + limit;
    // When the move is larger than the window, slide it so the latest price stays on the chart.
    if (last > max) [min, max] = [last - limit, last];
    else if (last < min) [min, max] = [last, last + limit];
  }
  const over = limit > 0 && dataHi > max;
  const under = limit > 0 && dataLo < min;
  const showBaseline = baseline && base >= min && base <= max;
  const span = max - min || 1;
  const pad = 2;
  const y = (v: number) => pad + (height - pad * 2) * (1 - (Math.min(max, Math.max(min, v)) - min) / span);
  // For the 1-day view, scale x across the full session so partial days look partial (like Yahoo).
  let xs: number[];
  if (range === '1d' && data.t.length > 1) {
    const start = data.t[0];
    const sessionLen = Math.max(6.5 * 3600, data.t[data.t.length - 1] - start);
    const full = Math.max(sessionLen, 6.5 * 3600);
    xs = closes.map((_, i) => ((Math.min(data.t[i] ?? data.t[data.t.length - 1], start + full) - start) / full) * width);
    if (livePrice !== undefined) xs[xs.length - 1] = xs[xs.length - 2];
  } else xs = closes.map((_, i) => (i / (closes.length - 1)) * width);
  const up = last >= base;
  const color = up ? 'var(--sv-up)' : 'var(--sv-down)';
  const pts = closes.map((c, i) => `${xs[i].toFixed(1)},${y(c).toFixed(1)}`).join(' ');
  return (
    <svg width={width} height={height} className={className} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      <defs>
        <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.25" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {showBaseline && <line x1="0" x2={width} y1={y(base)} y2={y(base)} stroke="var(--sv-muted)" strokeWidth="0.75" strokeDasharray="2 2" opacity="0.6" />}
      {fill && <polygon points={`${xs[0]},${height} ${pts} ${xs[xs.length - 1]},${height}`} fill={`url(#${gid})`} />}
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.25" strokeLinejoin="round" />
      {over && <EdgeMarker x={xs[closes.indexOf(dataHi)]} width={width} height={height} dir="up" />}
      {under && <EdgeMarker x={xs[closes.indexOf(dataLo)]} width={width} height={height} dir="down" />}
    </svg>
  );
});

/** Small arrowhead on the top or bottom edge where a fixed-scale preview runs off the chart. */
function EdgeMarker({ x, width, height, dir }: { x: number; width: number; height: number; dir: 'up' | 'down' }) {
  const r = 3.5;
  const cx = Math.min(width - r, Math.max(r, x));
  const pts = dir === 'up' ? `${cx - r},${r + 1} ${cx + r},${r + 1} ${cx},0` : `${cx - r},${height - r - 1} ${cx + r},${height - r - 1} ${cx},${height}`;
  return (
    <polygon points={pts} fill={dir === 'up' ? 'var(--sv-up)' : 'var(--sv-down)'}>
      <title>{dir === 'up' ? 'Moved above the chart scale' : 'Moved below the chart scale'}</title>
    </polygon>
  );
}
