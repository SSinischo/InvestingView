import type { Bar } from '../indicators/registry';

export interface IntervalDef {
  id: string; // canonical e.g. "5m", "4h", "1D", "1W", "3M"
  label: string;
  seconds: number; // nominal length
  base: string; // provider interval to fetch
  mult: number; // number of base bars per bar
  kind: 'intraday' | 'daily' | 'weekly' | 'monthly';
  unit: 'm' | 'h' | 'D' | 'W' | 'M';
  count: number;
}

const MIN_BASES = [60, 30, 15, 5, 2, 1];

export function parseInterval(id: string): IntervalDef {
  const m = /^(\d+)?\s*([mhDWM])$/.exec(id.trim()) ?? /^(\d+)?\s*(min|hour|day|week|month)s?$/i.exec(id.trim());
  let count = Math.max(1, Number(m?.[1] ?? 1));
  let unit = (m?.[2] ?? 'D') as IntervalDef['unit'] | string;
  unit = ({ min: 'm', hour: 'h', day: 'D', week: 'W', month: 'M' } as Record<string, string>)[unit.toLowerCase()] ?? unit;
  if (unit === 'm' && count >= 60 && count % 60 === 0) {
    count = count / 60;
    unit = 'h';
  }
  const label = `${count}${unit}`;
  switch (unit) {
    case 'm': {
      const b = MIN_BASES.find((x) => count % x === 0) ?? 1;
      return { id: label, label, seconds: count * 60, base: b === 60 ? '60m' : `${b}m`, mult: count / b, kind: 'intraday', unit: 'm', count };
    }
    case 'h':
      return { id: label, label, seconds: count * 3600, base: '60m', mult: count, kind: 'intraday', unit: 'h', count };
    case 'W':
      return { id: label, label, seconds: count * 7 * 86400, base: '1wk', mult: count, kind: 'weekly', unit: 'W', count };
    case 'M':
      return count % 3 === 0
        ? { id: label, label, seconds: count * 30 * 86400, base: '3mo', mult: count / 3, kind: 'monthly', unit: 'M', count }
        : { id: label, label, seconds: count * 30 * 86400, base: '1mo', mult: count, kind: 'monthly', unit: 'M', count };
    default:
      return { id: label, label, seconds: count * 86400, base: '1d', mult: count, kind: 'daily', unit: 'D', count };
  }
}

export const INTERVAL_GROUPS: { title: string; items: string[] }[] = [
  { title: 'Minutes', items: ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m'] },
  { title: 'Hours', items: ['1h', '2h', '3h', '4h', '6h', '8h', '12h'] },
  { title: 'Days', items: ['1D', '2D', '3D'] },
  { title: 'Weeks', items: ['1W', '2W'] },
  { title: 'Months', items: ['1M', '3M', '6M', '12M'] },
];

export function intervalLongLabel(id: string): string {
  const d = parseInterval(id);
  const names: Record<string, string> = { m: 'minute', h: 'hour', D: 'day', W: 'week', M: 'month' };
  return `${d.count} ${names[d.unit]}${d.count > 1 ? 's' : ''}`;
}

/** Provider-imposed history limits, used to explain why older data isn't available. */
export function providerLimitNote(base: string): string | null {
  if (base === '1m') return 'Yahoo provides 1-minute data for the last 30 days';
  if (['2m', '5m', '15m', '30m', '90m'].includes(base)) return 'Yahoo provides intraday data below 1h for the last 60 days';
  if (base === '60m') return 'Yahoo provides hourly data for the last 2 years';
  return null;
}

const dayOf = (t: number, off: number) => Math.floor((t + off) / 86400);

/** Aggregate base bars into the requested interval. `gmtOffset` is the exchange offset in seconds. */
export function resample(bars: Bar[], iv: IntervalDef, gmtOffset: number): Bar[] {
  if (iv.mult === 1 || !bars.length) return bars;
  const out: Bar[] = [];
  let cur: Bar | null = null;
  let curKey = NaN;
  let curDay = NaN,
    dayStart = NaN;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    let key: number;
    let t: number;
    if (iv.kind === 'intraday') {
      const d = dayOf(b.t, gmtOffset);
      if (d !== curDay) {
        curDay = d;
        dayStart = b.t;
      }
      const bucket = Math.floor((b.t - dayStart) / iv.seconds);
      key = d * 100000 + bucket;
      t = dayStart + bucket * iv.seconds;
    } else if (iv.kind === 'monthly') {
      const dt = new Date(b.t * 1000);
      const mIdx = dt.getUTCFullYear() * 12 + dt.getUTCMonth();
      const months = iv.base === '3mo' ? iv.mult * 3 : iv.mult;
      const g = Math.floor(mIdx / months) * months;
      key = g;
      t = Date.UTC(Math.floor(g / 12), g % 12, 1) / 1000;
    } else {
      // N days / N weeks: group consecutive bars from the start of history
      key = Math.floor(i / iv.mult);
      t = b.t;
    }
    if (!cur || key !== curKey) {
      if (cur) out.push(cur);
      cur = { t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v };
      curKey = key;
    } else {
      cur.h = Math.max(cur.h, b.h);
      cur.l = Math.min(cur.l, b.l);
      cur.c = b.c;
      cur.v += b.v;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** Bar start time (seconds) a tick at `tSec` belongs to, given the last known bar. Returns null if before it. */
export function tickBarTime(lastBar: Bar, tSec: number, iv: IntervalDef, gmtOffset: number): number | null {
  if (iv.kind === 'intraday') {
    if (tSec < lastBar.t) return null;
    const sameDay = dayOf(tSec, gmtOffset) === dayOf(lastBar.t, gmtOffset);
    if (!sameDay && iv.mult > 1) return Math.floor(tSec / 60) * 60; // new session: provisional, corrected on refresh
    return lastBar.t + Math.floor((tSec - lastBar.t) / iv.seconds) * iv.seconds;
  }
  const day = dayOf(tSec, gmtOffset) * 86400;
  if (day < lastBar.t) return null;
  if (iv.kind === 'daily') return day - lastBar.t >= iv.count * 86400 ? day : lastBar.t;
  if (iv.kind === 'weekly') {
    const dow = (new Date(day * 1000).getUTCDay() + 6) % 7; // Monday=0
    const week = day - dow * 86400;
    return week - lastBar.t >= iv.count * 7 * 86400 ? week : lastBar.t;
  }
  const d = new Date(day * 1000);
  const month = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
  const lb = new Date(lastBar.t * 1000);
  const diff = (d.getUTCFullYear() - lb.getUTCFullYear()) * 12 + d.getUTCMonth() - lb.getUTCMonth();
  const months = iv.base === '3mo' ? iv.mult * 3 : iv.mult;
  return diff >= months ? month : lastBar.t;
}

/** Timezone offset (seconds) of `tz` at UTC time `t` (seconds). Cached per hour. */
const tzCache = new Map<string, number>();
const fmtCache = new Map<string, Intl.DateTimeFormat>();
export function tzOffset(t: number, tz: string): number {
  if (!tz || tz === 'UTC' || tz === 'Etc/UTC') return 0;
  const hourKey = `${tz}|${Math.floor(t / 3600)}`;
  const hit = tzCache.get(hourKey);
  if (hit !== undefined) return hit;
  let f = fmtCache.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    } catch {
      return 0;
    }
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(t * 1000)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) / 1000;
  const off = Math.round((asUtc - t) / 60) * 60;
  if (tzCache.size > 50000) tzCache.clear();
  tzCache.set(hourKey, off);
  return off;
}

export function heikinAshi(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const c = (b.o + b.h + b.l + b.c) / 4;
    const o = i === 0 ? (b.o + b.c) / 2 : (out[i - 1].o + out[i - 1].c) / 2;
    out.push({ t: b.t, o, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c), c, v: b.v });
  }
  return out;
}

export const RANGE_PRESETS: { id: string; label: string; interval: string; seconds?: number; ytd?: boolean; all?: boolean }[] = [
  { id: '1D', label: '1D', interval: '1m', seconds: 86400 },
  { id: '5D', label: '5D', interval: '5m', seconds: 5 * 86400 },
  { id: '1M', label: '1M', interval: '30m', seconds: 30 * 86400 },
  { id: '3M', label: '3M', interval: '1h', seconds: 91 * 86400 },
  { id: '6M', label: '6M', interval: '2h', seconds: 182 * 86400 },
  { id: 'YTD', label: 'YTD', interval: '1D', ytd: true },
  { id: '1Y', label: '1Y', interval: '1D', seconds: 365 * 86400 },
  { id: '5Y', label: '5Y', interval: '1W', seconds: 5 * 365 * 86400 },
  { id: 'All', label: 'All', interval: '1M', all: true },
];
