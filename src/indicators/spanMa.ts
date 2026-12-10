// Moving average over a fixed span of time (e.g. 5 days) rather than a fixed number of bars, so the line is the
// same whichever chart interval it is drawn on. For every bar the span is converted into the bars it covers:
//
// - Days count trading sessions: the window starts at the same time of day N sessions back, so half days,
//   holidays and extended hours change the bar count, not the span.
// - Minutes / hours count trading time: overnight and weekend gaps are skipped.
// - Weeks / months are calendar spans.
//
// Bars are weighted by how long their price stood. Within a session a missing bar means no trades, so the previous
// close carries on (this matters for sparse pre/post-market bars: 1m and 5m charts then give extended hours the same
// share of the average). The oldest bar in the window is weighted by the part of it still inside the window, so the
// average glides instead of stepping as bars leave it.

import type { Arr } from './ta';

export type SpanUnit = 'm' | 'h' | 'D' | 'W' | 'M';

export interface SpanMaInput {
  src: Arr;
  /** Bar open times, UTC seconds. */
  t: Arr;
  /** Bar open times in exchange-local seconds (day boundaries and time of day). */
  local: Arr;
  intervalSec: number;
  intraday: boolean;
  /** Bars to average; others hold the last value (e.g. extended hours when they are excluded). Default: all. */
  use?: (i: number) => boolean;
}

export interface SpanMaResult {
  ma: Arr;
  /** Index of the first bar with a complete window, or the bar count if none has one. */
  firstValid: number;
}

const DAY = 86400;

/** Trading days one bar spans on daily-or-longer charts (a week is 5 sessions, a month about 21). */
const barDays = (intervalSec: number) => {
  const d = intervalSec / DAY;
  return d < 7 ? d : (d * 5) / 7;
};

/** `local` moved back `months` calendar months, clamping the day to the target month's length. */
function monthsBack(local: number, months: number): number {
  const d = new Date(local * 1000);
  const y = d.getUTCFullYear(),
    m = d.getUTCMonth() - months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const tod = local - Math.floor(local / DAY) * DAY;
  return Date.UTC(y, m, Math.min(d.getUTCDate(), last)) / 1000 + tod;
}

export function spanMa(inp: SpanMaInput, length: number, unit: SpanUnit, kind: 'SMA' | 'EMA' = 'SMA'): SpanMaResult {
  const { src, t, local, intervalSec: iv, intraday, use } = inp;
  const n = src.length;
  const ma: Arr = new Array(n).fill(NaN);
  length = Math.max(1, length);

  const idx: number[] = [];
  for (let i = 0; i < n; i++) if (Number.isFinite(src[i]) && (!use || use(i))) idx.push(i);
  const m = idx.length;
  if (!m) return { ma, firstValid: n };

  const x = idx.map((i) => src[i]);
  const lt = idx.map((i) => local[i]);
  const day = lt.map((v) => Math.floor(v / DAY));
  const tod = lt.map((v, k) => v - day[k] * DAY);

  // w[k]: interval slots bar k's price stood for (final once bar k+1 exists). C[k]: slot where bar k starts.
  const w = new Float64Array(m).fill(1);
  if (intraday) {
    for (let k = 0; k < m - 1; k++) if (day[k] === day[k + 1]) w[k] = Math.max(1, Math.round((t[idx[k + 1]] - t[idx[k]]) / iv));
  }
  const C = new Float64Array(m + 1);
  const P = new Float64Array(m + 1); // P[k] = sum of x*w over bars before k
  for (let k = 0; k < m; k++) {
    C[k + 1] = C[k] + w[k];
    P[k + 1] = P[k] + x[k] * w[k];
  }

  // Sessions (intraday days): ordinal per bar and first bar of each.
  const sess = new Int32Array(m);
  const sessStart: number[] = [0];
  for (let k = 1; k < m; k++) {
    sess[k] = sess[k - 1] + (day[k] !== day[k - 1] ? 1 : 0);
    if (sess[k] !== sess[k - 1]) sessStart.push(k);
  }
  sessStart.push(m);

  // Slot position of a time inside or after bar q (bar j, the newest, counts as one slot until the next bar comes).
  const posIn = (q: number, time: number, j: number) => C[q] + Math.min(q === j ? 1 : w[q], Math.max(0, (time - lt[q]) / iv));

  let q = 0; // last bar starting before the window start (moves forward only)
  let k0 = 0; // bar containing the window start
  let ema = NaN;
  let firstValid = n;
  for (let j = 0; j < m; j++) {
    const hi = C[j] + 1;
    let lo = NaN;
    if (unit === 'm' || unit === 'h') {
      lo = hi - (length * (unit === 'h' ? 3600 : 60)) / iv;
      if (lo < 0) lo = NaN;
    } else if (unit === 'D' && !intraday) {
      lo = hi - length / barDays(iv);
      if (lo < 0) lo = NaN;
    } else if (unit === 'D') {
      // Same time of day `length` sessions back: the window opens where that session reaches the end of bar j's time.
      const r = sess[j] - length;
      if (r >= 0) {
        const end = sessStart[r + 1];
        const target = tod[j] + iv;
        q = Math.max(q, sessStart[r]);
        while (q + 1 < end && tod[q + 1] < target) q++;
        if (tod[q] < target) lo = C[q] + Math.min(w[q], (target - tod[q]) / iv);
        else if (r > 0) lo = C[sessStart[r]]; // session r opened after that time of day
        // r === 0 and bar j's time is before the first loaded bar: history may be cut, so no value yet.
      }
    } else {
      const end = lt[j] + iv;
      const target = unit === 'W' ? end - length * 7 * DAY : monthsBack(end, length);
      while (q + 1 <= j && lt[q + 1] < target) q++;
      if (lt[q] < target) lo = posIn(q, target, j);
    }

    if (!Number.isFinite(lo)) {
      ema = NaN;
      continue;
    }
    lo = Math.min(lo, C[j]); // the window always holds at least the newest bar
    while (k0 < j && C[k0 + 1] <= lo) k0++;
    const span = hi - lo;
    const sum = k0 === j ? span * x[j] : (C[k0 + 1] - lo) * x[k0] + (P[j] - P[k0 + 1]) + x[j];
    const sma = sum / span;

    let v = sma;
    if (kind === 'EMA') {
      const a = 2 / (span + 1);
      if (!Number.isFinite(ema)) ema = sma;
      else {
        // Bar j-1's price stood for w[j-1] slots; one was applied when it was the newest bar.
        const xp = x[j - 1];
        ema = xp + (ema - xp) * Math.pow(1 - a, w[j - 1] - 1);
        ema = a * x[j] + (1 - a) * ema;
      }
      v = ema;
    }
    ma[idx[j]] = v;
    if (firstValid === n) firstValid = idx[j];
  }

  // Bars left out (extended hours, missing prices) hold the last value.
  for (let i = 1; i < n; i++) if (!Number.isFinite(ma[i]) && i > firstValid) ma[i] = ma[i - 1];
  return { ma, firstValid };
}
