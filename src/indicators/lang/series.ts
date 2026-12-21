// Bar-by-bar technical analysis for StonksScript. Each function keeps its own state object per call site, so
// `sma(close, 10)` written twice in a script tracks two independent histories. The math matches ../ta.ts.
//
// A call site can run more than once on the same bar (a loop that calls it with the same key, or the script being
// re-run on the live bar). Hist.push replaces the value pushed earlier on that bar, so state never double-counts.

export type St = Record<string, unknown>;

const fin = Number.isFinite;

export class Hist {
  h: number[] = [];
  bar = -1;
  push(bar: number, v: number) {
    if (this.bar === bar) {
      this.h[this.h.length - 1] = v;
    } else {
      // Pad skipped bars (e.g. inside conditionals or short-circuit `and`/`or`) with NaN so at(k) stays k bars ago.
      if (this.bar >= 0 && bar > this.bar + 1) {
        for (let b = this.bar + 1; b < bar; b++) this.h.push(NaN);
      }
      this.h.push(v);
      this.bar = bar;
    }
  }
  /** Value k executions ago (0 = the one pushed on this bar). */
  at(k: number) {
    const i = this.h.length - 1 - k;
    return i >= 0 ? this.h[i] : NaN;
  }
  /** Last value from an earlier bar (call before pushing this bar's value). */
  prev(bar: number) {
    const i = this.bar === bar ? this.h.length - 2 : this.h.length - 1;
    return i >= 0 ? this.h[i] : NaN;
  }
  get length() {
    return this.h.length;
  }
}

export const hist = (st: St, key: string): Hist => (st[key] ??= new Hist()) as Hist;
export const sub = (st: St, key: string): St => (st[key] ??= {}) as St;
const L = (len: number) => Math.max(1, Math.round(len) || 1);

/** Pushes x and returns the history. */
function window(st: St, bar: number, x: number) {
  const h = hist(st, 'x');
  h.push(bar, x);
  return h;
}

export function sma(st: St, bar: number, x: number, len: number) {
  len = L(len);
  const h = window(st, bar, x);
  if (h.length < len) return NaN;
  let s = 0;
  for (let k = 0; k < len; k++) {
    const v = h.at(k);
    if (!fin(v)) return NaN;
    s += v;
  }
  return s / len;
}

/** Exponential smoothing seeded with the SMA of the first `len` valid values (like ta.expSmooth). */
function smooth(st: St, bar: number, x: number, len: number, alpha: number) {
  const h = window(st, bar, x);
  const o = hist(st, 'o');
  const p = o.prev(bar);
  let r = NaN;
  if (fin(p)) r = fin(x) ? alpha * x + (1 - alpha) * p : p;
  else if (h.length >= len) {
    let s = 0;
    let ok = true;
    for (let k = 0; k < len && ok; k++) {
      const v = h.at(k);
      if (fin(v)) s += v;
      else ok = false;
    }
    if (ok) r = s / len;
  }
  o.push(bar, r);
  return r;
}

export const ema = (st: St, bar: number, x: number, len: number) => smooth(st, bar, x, L(len), 2 / (L(len) + 1));
export const rma = (st: St, bar: number, x: number, len: number) => smooth(st, bar, x, L(len), 1 / L(len));

export function wma(st: St, bar: number, x: number, len: number) {
  len = L(len);
  const h = window(st, bar, x);
  if (h.length < len) return NaN;
  let s = 0;
  for (let k = 0; k < len; k++) {
    const v = h.at(k);
    if (!fin(v)) return NaN;
    s += v * (len - k);
  }
  return s / ((len * (len + 1)) / 2);
}

export function hma(st: St, bar: number, x: number, len: number) {
  const half = wma(sub(st, 'a'), bar, x, Math.max(1, Math.floor(len / 2)));
  const full = wma(sub(st, 'b'), bar, x, len);
  return wma(sub(st, 'c'), bar, 2 * half - full, Math.max(1, Math.floor(Math.sqrt(len))));
}

export function dema(st: St, bar: number, x: number, len: number) {
  const e1 = ema(sub(st, 'a'), bar, x, len);
  return 2 * e1 - ema(sub(st, 'b'), bar, e1, len);
}

export function tema(st: St, bar: number, x: number, len: number) {
  const e1 = ema(sub(st, 'a'), bar, x, len);
  const e2 = ema(sub(st, 'b'), bar, e1, len);
  return 3 * e1 - 3 * e2 + ema(sub(st, 'c'), bar, e2, len);
}

export function sum(st: St, bar: number, x: number, len: number) {
  len = L(len);
  const h = window(st, bar, x);
  if (h.length < len) return NaN;
  let s = 0;
  for (let k = 0; k < len; k++) {
    const v = h.at(k);
    if (!fin(v)) return NaN;
    s += v;
  }
  return s;
}

export function vwma(st: St, bar: number, x: number, vol: number, len: number) {
  const a = sum(sub(st, 'a'), bar, x * vol, len);
  const b = sum(sub(st, 'b'), bar, vol, len);
  return b ? a / b : NaN;
}

export function variance(st: St, bar: number, x: number, len: number) {
  len = L(len);
  const h = window(st, bar, x);
  if (h.length < len) return NaN;
  let s = 0;
  for (let k = 0; k < len; k++) {
    const v = h.at(k);
    if (!fin(v)) return NaN;
    s += v;
  }
  const mean = s / len;
  let q = 0;
  for (let k = 0; k < len; k++) q += (h.at(k) - mean) ** 2;
  return q / len;
}

export const stdev = (st: St, bar: number, x: number, len: number) => Math.sqrt(variance(st, bar, x, len));

function extreme(st: St, bar: number, x: number, len: number, hi: boolean) {
  len = L(len);
  const h = window(st, bar, x);
  if (h.length < len) return NaN;
  let best = NaN;
  for (let k = 0; k < len; k++) {
    const v = h.at(k);
    if (fin(v) && (!fin(best) || (hi ? v > best : v < best))) best = v;
  }
  return best;
}
export const highest = (st: St, bar: number, x: number, len: number) => extreme(st, bar, x, len, true);
export const lowest = (st: St, bar: number, x: number, len: number) => extreme(st, bar, x, len, false);

/** Bars since the highest (hi) or lowest value in the window: 0 = this bar. */
export function extremeBars(st: St, bar: number, x: number, len: number, hi: boolean) {
  len = L(len);
  const h = window(st, bar, x);
  if (h.length < len) return NaN;
  let best = NaN;
  let at = NaN;
  for (let k = 0; k < len; k++) {
    const v = h.at(k);
    if (fin(v) && (!fin(best) || (hi ? v > best : v < best))) {
      best = v;
      at = k;
    }
  }
  return at;
}

export function change(st: St, bar: number, x: number, len = 1) {
  const h = window(st, bar, x);
  return x - h.at(Math.max(0, Math.round(len)));
}

export function roc(st: St, bar: number, x: number, len: number) {
  const h = window(st, bar, x);
  const p = h.at(Math.max(0, Math.round(len)));
  return p ? (100 * (x - p)) / p : NaN;
}

export function rsi(st: St, bar: number, x: number, len: number) {
  const ch = change(sub(st, 'c'), bar, x, 1);
  const up = rma(sub(st, 'u'), bar, fin(ch) ? Math.max(ch, 0) : NaN, len);
  const dn = rma(sub(st, 'd'), bar, fin(ch) ? Math.max(-ch, 0) : NaN, len);
  if (!fin(up) || !fin(dn)) return NaN;
  if (up === 0 && dn === 0) return 50;
  return dn === 0 ? 100 : up === 0 ? 0 : 100 - 100 / (1 + up / dn);
}

export function cci(st: St, bar: number, x: number, len: number) {
  len = L(len);
  const h = window(st, bar, x);
  if (h.length < len) return NaN;
  let s = 0;
  for (let k = 0; k < len; k++) s += h.at(k);
  const m = s / len;
  if (!fin(m)) return NaN;
  let dev = 0;
  for (let k = 0; k < len; k++) dev += Math.abs(h.at(k) - m);
  dev /= len;
  return dev ? (x - m) / (0.015 * dev) : 0;
}

export function linreg(st: St, bar: number, x: number, len: number, offset = 0) {
  len = Math.max(2, Math.round(len));
  const h = window(st, bar, x);
  if (h.length < len) return NaN;
  let sx = 0,
    sy = 0,
    sxy = 0,
    sxx = 0;
  for (let j = 0; j < len; j++) {
    const y = h.at(len - 1 - j);
    sx += j;
    sy += y;
    sxy += j * y;
    sxx += j * j;
  }
  const slope = (len * sxy - sx * sy) / (len * sxx - sx * sx);
  return (sy - slope * sx) / len + slope * (len - 1 - offset);
}

export function correlation(st: St, bar: number, a: number, b: number, len: number) {
  len = Math.max(2, Math.round(len));
  const ha = hist(st, 'a'),
    hb = hist(st, 'b');
  ha.push(bar, a);
  hb.push(bar, b);
  if (ha.length < len) return NaN;
  let sa = 0,
    sb = 0;
  for (let k = 0; k < len; k++) {
    sa += ha.at(k);
    sb += hb.at(k);
  }
  const ma = sa / len,
    mb = sb / len;
  let cov = 0,
    va = 0,
    vb = 0;
  for (let k = 0; k < len; k++) {
    const da = ha.at(k) - ma,
      db = hb.at(k) - mb;
    cov += da * db;
    va += da * da;
    vb += db * db;
  }
  return va && vb ? cov / Math.sqrt(va * vb) : NaN;
}

export function median(st: St, bar: number, x: number, len: number) {
  len = L(len);
  const h = window(st, bar, x);
  if (h.length < len) return NaN;
  const vals: number[] = [];
  for (let k = 0; k < len; k++) {
    const v = h.at(k);
    if (!fin(v)) return NaN;
    vals.push(v);
  }
  vals.sort((p, q) => p - q);
  const m = len >> 1;
  return len % 2 ? vals[m] : (vals[m - 1] + vals[m]) / 2;
}

/** a crossed above b on this bar. */
export function crossover(st: St, bar: number, a: number, b: number) {
  const ha = hist(st, 'a'),
    hb = hist(st, 'b');
  ha.push(bar, a);
  hb.push(bar, b);
  const pa = ha.at(1),
    pb = hb.at(1);
  return fin(pa) && fin(pb) && fin(a) && fin(b) && pa <= pb && a > b;
}

export function crossunder(st: St, bar: number, a: number, b: number) {
  const ha = hist(st, 'a'),
    hb = hist(st, 'b');
  ha.push(bar, a);
  hb.push(bar, b);
  const pa = ha.at(1),
    pb = hb.at(1);
  return fin(pa) && fin(pb) && fin(a) && fin(b) && pa >= pb && a < b;
}

export function rising(st: St, bar: number, x: number, len: number) {
  len = L(len);
  const h = window(st, bar, x);
  if (h.length <= len || !fin(x)) return false;
  for (let k = 1; k <= len; k++) if (!(h.at(k) < x)) return false;
  return true;
}

export function falling(st: St, bar: number, x: number, len: number) {
  len = L(len);
  const h = window(st, bar, x);
  if (h.length <= len || !fin(x)) return false;
  for (let k = 1; k <= len; k++) if (!(h.at(k) > x)) return false;
  return true;
}

/** Running total that skips na. */
export function cum(st: St, bar: number, x: number) {
  const o = hist(st, 'o');
  const p = o.prev(bar);
  const r = (fin(p) ? p : 0) + (fin(x) ? x : 0);
  o.push(bar, r);
  return r;
}

export function barssince(st: St, bar: number, cond: boolean) {
  const o = hist(st, 'o');
  const p = o.prev(bar);
  const r = cond ? 0 : fin(p) ? p + 1 : NaN;
  o.push(bar, r);
  return r;
}

/** Last value that was not na. */
export function fixnan(st: St, bar: number, x: number) {
  const o = hist(st, 'o');
  const r = fin(x) ? x : o.prev(bar);
  o.push(bar, r);
  return r;
}

/** Value of `x` the `occurrence`-th most recent time `cond` was true (0 = latest). */
export function valuewhen(st: St, bar: number, cond: boolean, x: number, occurrence = 0) {
  const s = st as { vals?: number[]; lastBar?: number; added?: boolean };
  s.vals ??= [];
  if (s.lastBar === bar && s.added) s.vals.pop();
  s.added = false;
  s.lastBar = bar;
  if (cond) {
    s.vals.push(x);
    s.added = true;
    if (s.vals.length > 5000) s.vals.shift();
  }
  const i = s.vals.length - 1 - Math.max(0, Math.round(occurrence));
  return i >= 0 ? s.vals[i] : NaN;
}

/** Pivot high confirmed on this bar: the value `right` bars ago if it is higher than `left` bars before it and `right` bars after. */
export function pivot(st: St, bar: number, x: number, left: number, right: number, hi: boolean) {
  if (!fin(left) || !fin(right)) return NaN;
  left = Math.max(1, Math.round(left));
  right = Math.max(0, Math.round(right));
  const h = window(st, bar, x);
  if (h.length < left + right + 1) return NaN;
  const c = h.at(right);
  if (!fin(c)) return NaN;
  for (let k = 0; k <= left + right; k++) {
    if (k === right) continue;
    const v = h.at(k);
    if (hi ? v >= c : v <= c) return NaN;
  }
  return c;
}

/** Arnaud Legoux Moving Average. */
export function alma(st: St, bar: number, x: number, len: number, offset = 0.85, sigma = 6) {
  len = L(len);
  const h = window(st, bar, x);
  if (h.length < len) return NaN;
  const m = offset * (len - 1);
  const s = len / (sigma || 6);
  let acc = 0,
    norm = 0;
  for (let i = 0; i < len; i++) {
    const v = h.at(len - 1 - i);
    if (!fin(v)) return NaN;
    const w = Math.exp(-((i - m) ** 2) / (2 * s * s));
    acc += v * w;
    norm += w;
  }
  return norm ? acc / norm : NaN;
}

/** Kaufman Adaptive Moving Average. */
export function kama(st: St, bar: number, x: number, len: number, fast = 2, slow = 30) {
  len = L(len);
  const h = window(st, bar, x);
  const o = hist(st, 'o');
  if (h.length <= len) {
    o.push(bar, NaN);
    return NaN;
  }
  const changeVal = Math.abs(x - h.at(len));
  let vol = 0;
  for (let k = 0; k < len; k++) vol += Math.abs(h.at(k) - h.at(k + 1));
  const fastA = 2 / (Math.max(1, fast) + 1);
  const slowA = 2 / (Math.max(1, slow) + 1);
  const er = vol ? changeVal / vol : 0;
  const sc = (er * (fastA - slowA) + slowA) ** 2;
  const p = o.prev(bar);
  const prev = fin(p) ? p : h.at(1);
  const v = fin(prev) ? prev + sc * (x - prev) : NaN;
  o.push(bar, v);
  return v;
}

/** Percent rank (0-100): percentage of the last `len` values strictly less than or equal to the current value. */
export function percentrank(st: St, bar: number, x: number, len: number) {
  len = L(len);
  const h = window(st, bar, x);
  if (h.length <= len || !fin(x)) return NaN;
  let less = 0;
  for (let k = 1; k <= len; k++) {
    const v = h.at(k);
    if (!fin(v)) return NaN;
    if (v <= x) less++;
  }
  return (100 * less) / len;
}

/** Parabolic SAR (streaming per-bar). */
export function psar(st: St, bar: number, high: number, low: number, close: number, start = 0.02, inc = 0.02, max = 0.2) {
  const s = st as {
    init?: number;
    lastBar?: number;
    up?: boolean;
    sar?: number;
    ep?: number;
    af?: number;
    prevH?: number;
    prevL?: number;
    prev2H?: number;
    prev2L?: number;
    prevC?: number;
    snap?: { init: number; up: boolean; sar: number; ep: number; af: number; prevH: number; prevL: number; prev2H?: number; prev2L?: number; prevC: number };
  };
  if (s.lastBar === bar && s.snap) Object.assign(s, s.snap);
  s.lastBar = bar;
  if (!s.init) {
    s.init = 1;
    s.up = true;
    s.sar = low;
    s.ep = high;
    s.af = start;
    s.prevH = high;
    s.prevL = low;
    s.prevC = close;
    return NaN;
  }
  s.snap = { init: s.init, up: s.up!, sar: s.sar!, ep: s.ep!, af: s.af!, prevH: s.prevH!, prevL: s.prevL!, prev2H: s.prev2H, prev2L: s.prev2L, prevC: s.prevC! };
  if (s.init === 1) {
    s.init = 2;
    s.up = close >= (s.prevC ?? close);
    s.sar = s.up ? Math.min(s.prevL ?? low, low) : Math.max(s.prevH ?? high, high);
    s.ep = s.up ? high : low;
    s.af = start;
    s.prev2H = s.prevH;
    s.prev2L = s.prevL;
    s.prevH = high;
    s.prevL = low;
    s.prevC = close;
    return s.sar;
  }
  let up = s.up!;
  let sar = s.sar! + s.af! * (s.ep! - s.sar!);
  let ep = s.ep!;
  let af = s.af!;
  if (up) {
    sar = Math.min(sar, s.prevL!, s.prev2L ?? s.prevL!);
    if (low < sar) {
      up = false;
      sar = ep;
      ep = low;
      af = start;
    } else if (high > ep) {
      ep = high;
      af = Math.min(max, af + inc);
    }
  } else {
    sar = Math.max(sar, s.prevH!, s.prev2H ?? s.prevH!);
    if (high > sar) {
      up = true;
      sar = ep;
      ep = high;
      af = start;
    } else if (low < ep) {
      ep = low;
      af = Math.min(max, af + inc);
    }
  }
  s.up = up;
  s.sar = sar;
  s.ep = ep;
  s.af = af;
  s.prev2H = s.prevH;
  s.prev2L = s.prevL;
  s.prevH = high;
  s.prevL = low;
  s.prevC = close;
  return sar;
}
