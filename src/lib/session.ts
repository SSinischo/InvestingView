// Which trading day and session a quote belongs to.
//
// A quote's price and change are always the regular session's: after the close they stay the closing price and that
// day's move until the next open, as Yahoo and TradingView show them. A pre-market, after-hours or overnight trade is a
// separate quote shown beside them (extMove). US stocks and ETFs trade overnight from 20:00 exchange time (Sunday to
// Thursday), so the next trading day starts then; charts and alerts measure its trades from the last close.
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

const FULL_SESSION = 6.5 * 3600;

/**
 * Seconds a 1-day preview's width stands for: a full session, or the day's own hours when they are shorter, so a half
 * day fills the chart too. Longer data (crypto, currencies) always fits.
 */
export function previewSpan(t: number[], sessionLen?: number): number {
  return Math.max(Math.min(FULL_SESSION, sessionLen || FULL_SESSION), t[t.length - 1] - t[0]);
}

export type NextDay = {
  /**
   * Set from the start of the next trading day until its regular session opens: the extended session its newest trade
   * comes from, or 'none' when nothing has traded yet. The quote's price and change stay the last session's.
   */
  nextDay?: 'overnight' | 'pre' | 'none';
};

const EXTENDED = new Set(['EQUITY', 'ETF']);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The quote with `nextDay` set for `nowMs`. Its figures don't change. */
export function markNextDay<T extends Quote & NextDay>(input: T, nowMs = Date.now()): T {
  const nextDay = nextDayOf(input, nowMs);
  return input.nextDay === nextDay ? input : { ...input, nextDay };
}

function nextDayOf(q: Quote, nowMs: number): NextDay['nextDay'] {
  if (!EXTENDED.has(q.type) || q.marketState === 'REGULAR' || !q.time || !isNum(q.price) || !q.price) return undefined;
  const tz = q.timezone;
  const gmt = (q.gmtOffset ?? 0) / 1000;
  if (!tz && q.gmtOffset === undefined) return undefined;
  const today = tradingDay(nowMs / 1000, tz, gmt);
  if (today <= tradingDay(q.time / 1000, tz, gmt)) return undefined;
  // Saturday and Sunday (before the overnight open) belong to no trading day.
  const weekday = (today + 4) % 7; // 1970-01-01 was a Thursday; 0 = Sunday
  if (weekday === 0 || weekday === 6) return undefined;
  const start = tradingDayStart(today, tz, gmt) * 1000;
  const newest = [
    { s: 'pre' as const, p: q.preMarketPrice, t: q.preMarketTime },
    { s: 'overnight' as const, p: q.postMarketPrice, t: q.postMarketTime },
  ]
    .filter((c) => isNum(c.p) && isNum(c.t) && c.t >= start)
    .sort((a, b) => b.t! - a.t!)[0];
  // Without a trade, only an open pre-market (PRE, 04:00) shows the new day has started: overnight Yahoo reports
  // PREPRE but carries no overnight trades, and a holiday has no session at all.
  return newest?.s ?? (q.marketState === 'PRE' ? 'none' : undefined);
}

export interface ExtMove {
  session: 'pre' | 'post' | 'overnight';
  price: number;
  /** Measured from the last regular close. */
  change?: number;
  pct?: number;
  /** When it traded, ms. */
  time?: number;
}

/** The newest pre-market, after-hours or overnight trade since the last regular close; null while the market is open. */
export function extMove(q: Quote & NextDay): ExtMove | null {
  if (q.type === 'CRYPTOCURRENCY' || q.marketState === 'REGULAR') return null;
  // A price from before the last regular trade is an earlier day's, or this morning's once the market has closed.
  const current = (t: number | undefined) => !t || !q.time || t >= q.time;
  const pre: ExtMove | null =
    isNum(q.preMarketPrice) && current(q.preMarketTime)
      ? { session: 'pre', price: q.preMarketPrice, change: q.preMarketChange, pct: q.preMarketChangePercent, time: q.preMarketTime }
      : null;
  const post: ExtMove | null =
    isNum(q.postMarketPrice) && current(q.postMarketTime)
      ? { session: 'post', price: q.postMarketPrice, change: q.postMarketChange, pct: q.postMarketChangePercent, time: q.postMarketTime }
      : null;
  if (q.nextDay === 'pre') return pre;
  if (q.nextDay === 'overnight') return post && { ...post, session: 'overnight' };
  // Before the new day's first trade, last evening's after-hours move is still the newest there is.
  return q.marketState?.startsWith('PRE') ? (pre ?? post) : post;
}

/**
 * The price, % move and volume an alert checks. With extended hours on, the extended session's trade counts while one
 * is running, and the next trading day starts from 0% so the last session's move can't trigger again.
 */
export function alertFigures(q: Quote & NextDay, extended: boolean): { price: number; pct?: number; volume?: number } {
  const regular = { price: q.price, pct: q.changePercent, volume: q.volume };
  if (!extended) return regular;
  const m = extMove(q);
  if (q.nextDay) return q.nextDay === 'none' || !m ? { price: q.price, pct: 0 } : { price: m.price, pct: ((m.price - q.price) / q.price) * 100 };
  const running = m && (m.session === 'pre' ? q.marketState === 'PRE' : q.marketState === 'POST' || q.marketState === 'POSTPOST');
  return running ? { price: m.price, pct: m.pct ?? q.changePercent, volume: q.volume } : regular;
}

/** The session the market is in now, for status lines. */
export function sessionState(q: Quote & NextDay): { label: string; tone: 'up' | 'pre' | 'accent' | 'muted' } {
  if (q.type === 'CRYPTOCURRENCY') return { label: '24/7 market', tone: 'up' };
  if (q.nextDay === 'overnight') return { label: 'Overnight', tone: 'accent' };
  if (q.nextDay) return { label: 'Pre-market', tone: 'pre' };
  if (q.marketState === 'REGULAR') return { label: 'Market open', tone: 'up' };
  if (q.marketState?.startsWith('PRE')) return { label: 'Pre-market', tone: 'pre' };
  if (q.marketState === 'POST') return { label: 'After hours', tone: 'accent' };
  if (q.marketState === 'POSTPOST') return { label: 'Overnight', tone: 'accent' };
  return { label: 'At close', tone: 'muted' };
}

const SESSION_LABEL: Record<ExtMove['session'], string> = { pre: 'Pre-market', post: 'After hours', overnight: 'Overnight' };

/** The extended-hours quote shown on its own line under the regular session's price and move. */
export function secondaryMove(q: Quote & NextDay): (ExtMove & { label: string }) | null {
  const m = extMove(q);
  return m && { ...m, label: SESSION_LABEL[m.session] };
}
