import type { Bar } from '../../indicators/registry';
import { tzOffset } from '../../../shared/tz';
import { DAY_SHIFT } from '../../lib/session';

export interface DayBaseOptions {
  /** Exchange IANA zone; falls back to `gmtOffset` when missing. */
  tz?: string;
  gmtOffset: number;
  /** Regular session [start, end) as exchange-local time-of-day seconds. Omit for markets without extended hours. */
  regular?: [number, number];
  /** Official previous close from the quote (the close before the latest regular session). */
  prevClose?: number;
  /** Official last regular close from the quote, used while the newest day is still pre-market. */
  lastClose?: number;
  /** True while the market is in pre-market, so `lastClose` is the newest day's baseline. */
  preMarket?: boolean;
}

/**
 * For intraday bars, the price each bar's "change on the day" is measured from: the last regular-session
 * close before the bar's trading day (from 20:00 the evening before, with extended hours). Overnight, pre-market, regular and after-hours bars of one day
 * share a baseline, so the percentage resets when a new trading day starts. The newest day uses the
 * quote's official figures when available, since the last 1-minute bar can differ from the closing auction.
 */
export function dayBaselines(bars: Bar[], o: DayBaseOptions): Float64Array {
  const out = new Float64Array(bars.length);
  if (!bars.length) return out;
  const offAt = (t: number) => (o.tz ? tzOffset(t, o.tz) : o.gmtOffset);
  // With extended hours, a trading day starts at 20:00 the evening before, when the overnight session opens.
  const dayOf = (t: number) => Math.floor((t + offAt(t) + (o.regular ? DAY_SHIFT : 0)) / 86400);
  const isRegular = (t: number) => {
    if (!o.regular) return true;
    const tod = (((t + offAt(t)) % 86400) + 86400) % 86400;
    return tod >= o.regular[0] && tod < o.regular[1];
  };

  const lastDay = dayOf(bars[bars.length - 1].t);
  // Official baseline for the newest day, when the quote can give one.
  let lastDayBase: number | undefined;
  if (o.regular) {
    let firstOfLastDay = bars.length - 1;
    while (firstOfLastDay > 0 && dayOf(bars[firstOfLastDay - 1].t) === lastDay) firstOfLastDay--;
    let regularStarted = false;
    for (let i = firstOfLastDay; i < bars.length && !regularStarted; i++) regularStarted = isRegular(bars[i].t);
    if (regularStarted) lastDayBase = o.prevClose;
    else if (o.preMarket) lastDayBase = o.lastClose;
  } else lastDayBase = o.prevClose;

  let curDay = NaN;
  let base = NaN;
  let lastRegClose = NaN; // newest regular close seen on an earlier day
  let pendingRegClose = NaN; // newest regular close seen on the current day
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const d = dayOf(b.t);
    if (d !== curDay) {
      if (!Number.isNaN(pendingRegClose)) lastRegClose = pendingRegClose;
      pendingRegClose = NaN;
      curDay = d;
      if (d === lastDay && lastDayBase !== undefined && lastDayBase > 0) base = lastDayBase;
      else if (!Number.isNaN(lastRegClose)) base = lastRegClose;
      // Nothing earlier is loaded: the quote's previous close fits a single-day series, else the day's open.
      else base = d === lastDay && o.prevClose ? o.prevClose : b.o;
    }
    if (isRegular(b.t)) pendingRegClose = b.c;
    out[i] = base;
  }
  return out;
}
