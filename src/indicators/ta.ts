// Technical analysis primitives. All functions return arrays aligned with the input, NaN where undefined.
export type Arr = number[];

const nan = (n: number): Arr => new Array(n).fill(NaN);
export const isFiniteNum = (v: number) => Number.isFinite(v);

export function sma(src: Arr, len: number): Arr {
  const out = nan(src.length);
  len = Math.max(1, Math.round(len));
  let sum = 0,
    count = 0;
  const window: number[] = [];
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    window.push(v);
    if (isFiniteNum(v)) {
      sum += v;
      count++;
    }
    if (window.length > len) {
      const old = window.shift()!;
      if (isFiniteNum(old)) {
        sum -= old;
        count--;
      }
    }
    if (window.length === len && count === len) out[i] = sum / len;
  }
  return out;
}

/** Generic exponential smoothing seeded with an SMA of the first `len` valid values. */
function expSmooth(src: Arr, len: number, alpha: number): Arr {
  const out = nan(src.length);
  let prev = NaN;
  let seedSum = 0,
    seedCount = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (!isFiniteNum(v)) {
      if (isFiniteNum(prev)) out[i] = prev;
      continue;
    }
    if (!isFiniteNum(prev)) {
      seedSum += v;
      seedCount++;
      if (seedCount === len) {
        prev = seedSum / len;
        out[i] = prev;
      }
      continue;
    }
    prev = alpha * v + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

export const ema = (src: Arr, len: number) => {
  const n = Math.max(1, Math.round(len));
  return expSmooth(src, n, 2 / (n + 1));
};
export const rma = (src: Arr, len: number) => {
  const n = Math.max(1, Math.round(len));
  return expSmooth(src, n, 1 / n);
};

export function wma(src: Arr, len: number): Arr {
  len = Math.max(1, Math.round(len));
  const out = nan(src.length);
  const denom = (len * (len + 1)) / 2;
  for (let i = len - 1; i < src.length; i++) {
    let s = 0,
      ok = true;
    for (let j = 0; j < len; j++) {
      const v = src[i - j];
      if (!isFiniteNum(v)) {
        ok = false;
        break;
      }
      s += v * (len - j);
    }
    if (ok) out[i] = s / denom;
  }
  return out;
}

export function vwma(src: Arr, vol: Arr, len: number): Arr {
  const pv = src.map((v, i) => v * vol[i]);
  const a = sum(pv, len),
    b = sum(vol, len);
  return a.map((v, i) => (b[i] ? v / b[i] : NaN));
}

export function hma(src: Arr, len: number): Arr {
  const half = wma(src, Math.max(1, Math.floor(len / 2)));
  const full = wma(src, len);
  return wma(
    half.map((v, i) => 2 * v - full[i]),
    Math.max(1, Math.floor(Math.sqrt(len))),
  );
}

export function dema(src: Arr, len: number): Arr {
  const e1 = ema(src, len);
  const e2 = ema(e1, len);
  return e1.map((v, i) => 2 * v - e2[i]);
}

export function tema(src: Arr, len: number): Arr {
  const e1 = ema(src, len);
  const e2 = ema(e1, len);
  const e3 = ema(e2, len);
  return e1.map((v, i) => 3 * v - 3 * e2[i] + e3[i]);
}

export function alma(src: Arr, len: number, offset = 0.85, sigma = 6): Arr {
  len = Math.max(1, Math.round(len));
  const out = nan(src.length);
  const m = offset * (len - 1);
  const s = len / sigma;
  const w: number[] = [];
  let norm = 0;
  for (let i = 0; i < len; i++) {
    w[i] = Math.exp(-((i - m) ** 2) / (2 * s * s));
    norm += w[i];
  }
  for (let i = len - 1; i < src.length; i++) {
    let acc = 0;
    for (let j = 0; j < len; j++) acc += src[i - len + 1 + j] * w[j];
    out[i] = acc / norm;
  }
  return out;
}

export function kama(src: Arr, len: number, fast = 2, slow = 30): Arr {
  len = Math.max(1, Math.round(len));
  const out = nan(src.length);
  const fastA = 2 / (fast + 1),
    slowA = 2 / (slow + 1);
  for (let i = len; i < src.length; i++) {
    const change = Math.abs(src[i] - src[i - len]);
    let vol = 0;
    for (let j = i - len + 1; j <= i; j++) vol += Math.abs(src[j] - src[j - 1]);
    if (!isFiniteNum(change) || !isFiniteNum(vol)) continue;
    const er = vol ? change / vol : 0;
    const sc = (er * (fastA - slowA) + slowA) ** 2;
    const prev = isFiniteNum(out[i - 1]) ? out[i - 1] : src[i - 1];
    if (!isFiniteNum(prev)) continue;
    out[i] = prev + sc * (src[i] - prev);
  }
  return out;
}

export function mcginley(src: Arr, len: number): Arr {
  len = Math.max(1, Math.round(len));
  const out = nan(src.length);
  const seed = ema(src, len);
  for (let i = 0; i < src.length; i++) {
    const prev = out[i - 1];
    if (!isFiniteNum(prev)) out[i] = seed[i];
    else if (!isFiniteNum(src[i]) || prev <= 0 || src[i] <= 0) out[i] = prev;
    else out[i] = prev + (src[i] - prev) / (len * Math.pow(src[i] / prev, 4));
  }
  return out;
}

export function sum(src: Arr, len: number): Arr {
  len = Math.max(1, Math.round(len));
  const out = nan(src.length);
  let s = 0;
  let bad = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (isFiniteNum(v)) s += v;
    else bad++;
    if (i >= len) {
      const o = src[i - len];
      if (isFiniteNum(o)) s -= o;
      else bad--;
    }
    if (i >= len - 1 && bad === 0) out[i] = s;
  }
  return out;
}

export function stdev(src: Arr, len: number): Arr {
  len = Math.max(1, Math.round(len));
  const mean = sma(src, len);
  const out = nan(src.length);
  for (let i = len - 1; i < src.length; i++) {
    if (!isFiniteNum(mean[i])) continue;
    let s = 0;
    for (let j = 0; j < len; j++) s += (src[i - j] - mean[i]) ** 2;
    out[i] = Math.sqrt(s / len);
  }
  return out;
}

function extreme(src: Arr, len: number, cmp: (a: number, b: number) => boolean): Arr {
  len = Math.max(1, Math.round(len));
  const out = nan(src.length);
  const dq: number[] = []; // monotonic deque of indices
  for (let i = 0; i < src.length; i++) {
    while (dq.length && dq[0] <= i - len) dq.shift();
    if (isFiniteNum(src[i])) {
      while (dq.length && !cmp(src[dq[dq.length - 1]], src[i])) dq.pop();
      dq.push(i);
    }
    if (i >= len - 1 && dq.length) out[i] = src[dq[0]];
  }
  return out;
}
export const highest = (src: Arr, len: number) => extreme(src, len, (a, b) => a > b);
export const lowest = (src: Arr, len: number) => extreme(src, len, (a, b) => a < b);

export function change(src: Arr, len = 1): Arr {
  return src.map((v, i) => (i >= len ? v - src[i - len] : NaN));
}

export function roc(src: Arr, len: number): Arr {
  return src.map((v, i) => (i >= len && src[i - len] ? (100 * (v - src[i - len])) / src[i - len] : NaN));
}

export function trueRange(h: Arr, l: Arr, c: Arr): Arr {
  return h.map((hi, i) => (i === 0 ? hi - l[i] : Math.max(hi - l[i], Math.abs(hi - c[i - 1]), Math.abs(l[i] - c[i - 1]))));
}

export const atr = (h: Arr, l: Arr, c: Arr, len: number) => rma(trueRange(h, l, c), len);

export function rsi(src: Arr, len: number): Arr {
  const ch = change(src);
  const up = rma(
    ch.map((v) => (isFiniteNum(v) ? Math.max(v, 0) : NaN)),
    len,
  );
  const down = rma(
    ch.map((v) => (isFiniteNum(v) ? Math.max(-v, 0) : NaN)),
    len,
  );
  return up.map((u, i) => {
    const d = down[i];
    if (!isFiniteNum(u) || !isFiniteNum(d)) return NaN;
    if (u === 0 && d === 0) return 50;
    return d === 0 ? 100 : u === 0 ? 0 : 100 - 100 / (1 + u / d);
  });
}

export function stoch(src: Arr, h: Arr, l: Arr, len: number): Arr {
  const hh = highest(h, len),
    ll = lowest(l, len);
  return src.map((v, i) => (hh[i] - ll[i] ? (100 * (v - ll[i])) / (hh[i] - ll[i]) : NaN));
}

export function cci(src: Arr, len: number): Arr {
  len = Math.max(1, Math.round(len));
  const m = sma(src, len);
  const out = nan(src.length);
  for (let i = len - 1; i < src.length; i++) {
    if (!isFiniteNum(m[i])) continue;
    let dev = 0;
    for (let j = 0; j < len; j++) dev += Math.abs(src[i - j] - m[i]);
    dev /= len;
    out[i] = dev ? (src[i] - m[i]) / (0.015 * dev) : 0;
  }
  return out;
}

export function dmi(h: Arr, l: Arr, c: Arr, diLen: number, adxLen: number) {
  const up = change(h),
    down = change(l).map((v) => -v);
  const plusDM = up.map((u, i) => (isFiniteNum(u) && u > down[i] && u > 0 ? u : 0));
  const minusDM = down.map((d, i) => (isFiniteNum(d) && d > up[i] && d > 0 ? d : 0));
  const tr = rma(trueRange(h, l, c), diLen);
  const plus = rma(plusDM, diLen).map((v, i) => (isFiniteNum(tr[i]) && tr[i] !== 0 ? (100 * v) / tr[i] : NaN));
  const minus = rma(minusDM, diLen).map((v, i) => (isFiniteNum(tr[i]) && tr[i] !== 0 ? (100 * v) / tr[i] : NaN));
  const dx = plus.map((p, i) => {
    const m = minus[i];
    if (!isFiniteNum(p) || !isFiniteNum(m)) return NaN;
    const s = p + m;
    return s ? (100 * Math.abs(p - m)) / s : 0;
  });
  return { plus, minus, adx: rma(dx, adxLen) };
}

export function linreg(src: Arr, len: number, offset = 0): Arr {
  len = Math.max(2, Math.round(len));
  const out = nan(src.length);
  for (let i = len - 1; i < src.length; i++) {
    let sx = 0,
      sy = 0,
      sxy = 0,
      sxx = 0;
    for (let j = 0; j < len; j++) {
      const x = j,
        y = src[i - len + 1 + j];
      sx += x;
      sy += y;
      sxy += x * y;
      sxx += x * x;
    }
    const slope = (len * sxy - sx * sy) / (len * sxx - sx * sx);
    const intercept = (sy - slope * sx) / len;
    out[i] = intercept + slope * (len - 1 - offset);
  }
  return out;
}

export function cum(src: Arr): Arr {
  let s = 0;
  return src.map((v) => (s += isFiniteNum(v) ? v : 0));
}

export function obv(c: Arr, v: Arr): Arr {
  let s = 0;
  return c.map((x, i) => (i === 0 ? s : (s += x > c[i - 1] ? v[i] : x < c[i - 1] ? -v[i] : 0)));
}

export function accDist(h: Arr, l: Arr, c: Arr, v: Arr): Arr {
  let s = 0;
  return c.map((x, i) => {
    const r = h[i] - l[i];
    s += r ? ((x - l[i] - (h[i] - x)) / r) * v[i] : 0;
    return s;
  });
}

export function mfi(src: Arr, v: Arr, len: number): Arr {
  const ch = change(src);
  const pos = sum(
    src.map((x, i) => (isFiniteNum(ch[i]) ? (ch[i] > 0 ? x * v[i] : 0) : NaN)),
    len,
  );
  const neg = sum(
    src.map((x, i) => (isFiniteNum(ch[i]) ? (ch[i] < 0 ? x * v[i] : 0) : NaN)),
    len,
  );
  return pos.map((p, i) => {
    const n = neg[i];
    if (!isFiniteNum(p) || !isFiniteNum(n)) return NaN;
    if (p === 0 && n === 0) return 50;
    return n === 0 ? 100 : 100 - 100 / (1 + p / n);
  });
}

export function wpr(h: Arr, l: Arr, c: Arr, len: number): Arr {
  const hh = highest(h, len),
    ll = lowest(l, len);
  return c.map((x, i) => (hh[i] - ll[i] ? (-100 * (hh[i] - x)) / (hh[i] - ll[i]) : NaN));
}

export function supertrend(h: Arr, l: Arr, c: Arr, factor: number, len: number) {
  const a = atr(h, l, c, len);
  const n = c.length;
  const line = nan(n),
    dir = nan(n);
  let upper = NaN,
    lower = NaN,
    prevDir = 1;
  for (let i = 0; i < n; i++) {
    if (!isFiniteNum(a[i])) continue;
    const mid = (h[i] + l[i]) / 2;
    let up = mid + factor * a[i];
    let lo = mid - factor * a[i];
    const pc = c[i - 1];
    if (isFiniteNum(lower)) lo = lo > lower || pc < lower ? lo : lower;
    if (isFiniteNum(upper)) up = up < upper || pc > upper ? up : upper;
    let d: number;
    if (!isFiniteNum(dir[i - 1] ?? NaN)) d = 1;
    else if (line[i - 1] === upper) d = c[i] > up ? -1 : 1;
    else d = c[i] < lo ? 1 : -1;
    // d: 1 = downtrend (line above), -1 = uptrend (line below) — Pine convention
    line[i] = d === -1 ? lo : up;
    dir[i] = d;
    upper = up;
    lower = lo;
    prevDir = d;
  }
  void prevDir;
  return { line, dir };
}

export function psar(h: Arr, l: Arr, start: number, inc: number, max: number): Arr {
  const n = h.length;
  const out = nan(n);
  if (n < 2) return out;
  let up = h[1] >= h[0];
  let sar = up ? l[0] : h[0];
  let ep = up ? h[1] : l[1];
  let af = start;
  for (let i = 1; i < n; i++) {
    sar = sar + af * (ep - sar);
    if (up) {
      sar = Math.min(sar, l[i - 1], i > 1 ? l[i - 2] : l[i - 1]);
      if (l[i] < sar) {
        up = false;
        sar = ep;
        ep = l[i];
        af = start;
      } else if (h[i] > ep) {
        ep = h[i];
        af = Math.min(af + inc, max);
      }
    } else {
      sar = Math.max(sar, h[i - 1], i > 1 ? h[i - 2] : h[i - 1]);
      if (h[i] > sar) {
        up = true;
        sar = ep;
        ep = h[i];
        af = start;
      } else if (l[i] < ep) {
        ep = l[i];
        af = Math.min(af + inc, max);
      }
    }
    out[i] = sar;
  }
  return out;
}

export function pivotHigh(src: Arr, left: number, right: number): Arr {
  const out = nan(src.length);
  for (let i = left; i < src.length - right; i++) {
    let ok = true;
    for (let j = i - left; j <= i + right && ok; j++) if (j !== i && src[j] >= src[i]) ok = false;
    if (ok) out[i] = src[i];
  }
  return out;
}

export function pivotLow(src: Arr, left: number, right: number): Arr {
  const out = nan(src.length);
  for (let i = left; i < src.length - right; i++) {
    let ok = true;
    for (let j = i - left; j <= i + right && ok; j++) if (j !== i && src[j] <= src[i]) ok = false;
    if (ok) out[i] = src[i];
  }
  return out;
}

export const add = (a: Arr, b: Arr) => a.map((v, i) => v + b[i]);
export const sub = (a: Arr, b: Arr) => a.map((v, i) => v - b[i]);
export const mul = (a: Arr, k: number | Arr) => a.map((v, i) => v * (typeof k === 'number' ? k : k[i]));
export const div = (a: Arr, b: Arr) => a.map((v, i) => (b[i] ? v / b[i] : NaN));
export const shift = (a: Arr, n: number) => a.map((_, i) => (i - n >= 0 && i - n < a.length ? a[i - n] : NaN));
