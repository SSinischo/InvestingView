// When a new trading day starts, and the day's move once it has.
//
// US stocks and ETFs trade overnight from 20:00 exchange time (Sunday to Thursday), so the next trading day starts
// then, the way TradingView counts it: at 1 AM Monday SPY's change is the overnight price against Friday's close,
// not Friday's move. Pre-market (04:00) belongs to the same day. After hours (16:00-20:00) still belongs to the day
// that just closed, shown beside it as an extended-hours move. Weekends and holidays keep the last session's move.
import { tzOffset } from '../../shared/tz';
import type { Quote } from '../../shared/types';

/** A trading day starts this long before exchange-local midnight (20:00). */
export const DAY_SHIFT = 4 * 3600;

const offAt = (t: number, tz: string | undefined, gmt: number) => (tz ? tzOffset(t, tz) : gmt);

/** Trading-day number for a time in seconds: exchange-local days since 1970, rolling over at 20:00. */
export function tradingDay(t: number, tz: string | undefined, gmt = 0): number {
  return Math.floor((t + offAt(t, tz, gmt) + DAY_SHIFT) / 86400);
}

/** When trading day `d` starts, in UTC seconds: 20:00 exchange time the evening before. */
export function tradingDayStart(d: number, tz: string | undefined, gmt = 0): number {
  const local = d * 86400 - DAY_SHIFT;
  let u = local - offAt(local, tz, gmt);
  u = local - offAt(u, tz, gmt);
  return u;
}

/** Start of the trading day containing `t` (seconds). */
export const tradingDayStartOf = (t: number, tz: string | undefined, gmt = 0) => tradingDayStart(tradingDay(t, tz, gmt), tz, gmt);

/** The regular session's figures, kept while a quote shows the next day's extended-hours move instead. */
export interface RegularFigures {
  price: number;
  change: number;
  changePercent: number;
  prevClose?: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
}

export type Rolled = {
  /** Set while the quote's price and change are the new trading day's (overnight or pre-market) move. */
  reg?: RegularFigures;
  /** Which extended session the rolled price comes from, or 'none' when nothing has traded yet. */
  rolled?: 'overnight' | 'pre' | 'none';
};

const ROLLS = new Set(['EQUITY', 'ETF']);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The quote with its regular-session figures back in place. */
export function unroll<T extends Quote & Rolled>(q: T): T {
  if (!q.reg) return q.rolled ? { ...q, rolled: undefined } : q;
  const { reg } = q;
  return { ...q, ...reg, reg: undefined, rolled: undefined };
}

/**
 * The quote as it should be shown at `nowMs`: once the next trading day has started, its price is the newest
 * overnight or pre-market trade and its change is measured from the last regular close (0 in pre-market until
 * something trades; overnight, the last session's move stays until a trade arrives).
 * The regular session's figures move to `reg`. Accepts a quote that is already rolled.
 */
export function roll<T extends Quote & Rolled>(input: T, nowMs = Date.now()): T {
  const q = unroll(input);
  if (!ROLLS.has(q.type) || q.marketState === 'REGULAR' || !q.time || !isNum(q.price) || !q.price) return q;
  const tz = q.timezone;
  const gmt = (q.gmtOffset ?? 0) / 1000;
  if (!tz && q.gmtOffset === undefined) return q;
  const today = tradingDay(nowMs / 1000, tz, gmt);
  if (today <= tradingDay(q.time / 1000, tz, gmt)) return q;
  // Saturday and Sunday (before the overnight open) belong to no trading day: keep Friday's move.
  const weekday = (today + 4) % 7; // 1970-01-01 was a Thursday; 0 = Sunday
  if (weekday === 0 || weekday === 6) return q;
  const start = tradingDayStart(today, tz, gmt) * 1000;
  const ext = [
    { s: 'pre' as const, p: q.preMarketPrice, t: q.preMarketTime },
    { s: 'overnight' as const, p: q.postMarketPrice, t: q.postMarketTime },
  ]
    .filter((c) => isNum(c.p) && isNum(c.t) && c.t >= start)
    .sort((a, b) => b.t! - a.t!)[0];
  // Without a trade there's nothing to measure yet: keep the last move. Only once pre-market has opened (PRE,
  // 04:00) does a quiet quote count as unchanged on the day. Overnight Yahoo reports PREPRE but carries no
  // overnight trades, so rolling then would show a made-up 0.00% (and no volume) for stocks that are trading.
  if (!ext && q.marketState !== 'PRE') return q;
  const base = q.price;
  const price = ext ? ext.p! : base;
  return {
    ...q,
    reg: { price: q.price, change: q.change, changePercent: q.changePercent, prevClose: q.prevClose, open: q.open, high: q.high, low: q.low, volume: q.volume },
    rolled: ext?.s ?? 'none',
    price,
    change: price - base,
    changePercent: ((price - base) / base) * 100,
    prevClose: base,
    open: undefined,
    high: undefined,
    low: undefined,
    volume: undefined,
  };
}

/** The session a quote's price belongs to, for status lines. */
export function sessionState(q: Quote & Rolled): { label: string; tone: 'up' | 'pre' | 'accent' | 'muted' } {
  if (q.type === 'CRYPTOCURRENCY') return { label: '24/7 market', tone: 'up' };
  if (q.rolled === 'pre' || (q.rolled && q.marketState === 'PRE')) return { label: 'Pre-market', tone: 'pre' };
  if (q.rolled) return { label: 'Overnight', tone: 'accent' };
  if (q.marketState === 'REGULAR') return { label: 'Market open', tone: 'up' };
  if (q.marketState?.startsWith('PRE')) return { label: 'Pre-market', tone: 'pre' };
  if (q.marketState === 'POST') return { label: 'After hours', tone: 'accent' };
  if (q.marketState === 'POSTPOST') return { label: 'Overnight', tone: 'accent' };
  return { label: 'At close', tone: 'muted' };
}

/** When the shown price traded (ms): the extended-hours trade once the day has rolled, else the regular one. */
export function priceTime(q: Quote & Rolled): number | undefined {
  if (q.rolled === 'pre') return q.preMarketTime;
  if (q.rolled === 'overnight') return q.postMarketTime;
  return q.time;
}

/**
 * The secondary move shown under a quote's price: the extended-hours move beside the regular session's, or, once
 * the next day has rolled, the last regular session's close and move it is measured from.
 */
export function secondaryMove(q: Quote & Rolled): { label: string; p: number; c?: number; cp?: number } | null {
  if (q.type === 'CRYPTOCURRENCY') return null;
  if (q.reg) return { label: 'At close', p: q.reg.price, c: q.reg.change, cp: q.reg.changePercent };
  if (q.marketState?.startsWith('PRE') && isNum(q.preMarketPrice)) return { label: 'Pre-market', p: q.preMarketPrice, c: q.preMarketChange, cp: q.preMarketChangePercent };
  if (q.marketState !== 'REGULAR' && isNum(q.postMarketPrice))
    return { label: q.marketState === 'POST' ? 'After hours' : 'Overnight', p: q.postMarketPrice, c: q.postMarketChange, cp: q.postMarketChangePercent };
  return null;
}
