/**
 * Yahoo's pre-market and after-hours bars carry stray prints: trades reported late, or at a reference price such as
 * the close, that stretch a wick (or an open or close) far from where the stock was trading. Real moves, such as an
 * earnings reaction, can reach just as far, so distance alone can't tell them apart. Two things do:
 * - A second source. Most stray prints are missing from it, while a real move is in both (`holdToRange`).
 * - The company a price keeps. A real move takes the minutes around it along, while a stray print stands alone among
 *   minutes that barely moved (`cleanExtendedBars`). That shows clearly on short bars only, so longer bars are held
 *   to the range of the cleaned short bars inside them. Where there are none, only their lone wicks are judged.
 * When in doubt a price stays: a leftover spike is a smaller fault than a real move gone missing.
 */
export interface OhlcArrays {
  t: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
}

/** Bars on each side that show where price was and how lively it was. Stray prints can come two or three in a row. */
const SIDE = 7;
/** Bars on each side whose opens and closes a wick is measured from. */
const NEAR = 2;
/** How many times the typical move around it a price must stand clear by to count as stray. */
const STRAY = 8;
/** The same for a close that the next bar carries on from, which usually means the price was real. */
const STRAY_HELD = 20;
/** A bar that also reached a third as far the other way was simply wild. */
const ONE_SIDED = 3;
/** Closer than this fraction of the price, a stray print can't be told from a wide spread by its looks. */
const MIN_STRAY = 0.006;
/** The longest bars (seconds) whose opens and closes can be told stray. An evening's whole move may be a longer one. */
const SHORT = 300;

const median = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1];
const nearest = (p: number, x: number, y: number) => (Math.abs(p - x) <= Math.abs(p - y) ? x : y);

/** Drop prices that stand alone among their neighbours from the bars marked in `ext` (each `length` seconds long), in place. */
export function cleanExtendedBars(b: OhlcArrays, length: number, ext: boolean[]): void {
  const n = b.t.length;

  // How far a bar moved, read from opens and closes since wicks are what may be wrong. Taking the smaller step to
  // either neighbour keeps a stray close from making the bars beside it look lively too.
  const step = (i: number, j: number) => (j >= 0 && j < n ? Math.abs(b.c[i] - b.c[j]) : Infinity);
  const moved = (i: number) => Math.max(Math.abs(b.c[i] - b.o[i]), Math.min(step(i, i - 1), step(i, i + 1)));
  const around = (i: number, dir: 1 | -1, value: (j: number) => number, extendedOnly: boolean) => {
    const a: number[] = [];
    for (let j = i + dir; j >= 0 && j < n && a.length < SIDE && (ext[j] || !extendedOnly); j += dir) a.push(value(j));
    return a.length ? median(a) : undefined;
  };
  const close = (j: number) => b.c[j];
  // The livelier side counts: the first minute of a reaction has only quiet minutes before it. The regular session
  // is left out, being livelier than the hours around it.
  const lively = (i: number) => Math.max(around(i, -1, moved, true) ?? 0, around(i, 1, moved, true) ?? 0);
  /** How far `p` is outside the span from x to y. A gap or a trend makes that span wide, and more room with it. */
  const outside = (p: number, x: number, y: number) => {
    const d = Math.max(p - Math.max(x, y), Math.min(x, y) - p);
    return d > Math.abs(x - y) ? d : 0;
  };

  // The newest bar can't be judged until the next one shows whether price stayed.
  for (let i = 0; i < n - 1; i++) {
    if (!ext[i] || length > SHORT) continue;
    const max = Math.max(MIN_STRAY * b.c[i], STRAY * lively(i));
    const after = around(i, 1, close, false)!;
    const before = around(i, -1, close, false) ?? after;
    const last = i ? b.c[i - 1] : after;
    const drop = (p: number, good: number) => {
      if (p > good) b.h[i] = Math.max(b.o[i], b.c[i]);
      else b.l[i] = Math.min(b.o[i], b.c[i]);
    };
    const c = b.c[i];
    const off = outside(c, before, after);
    const held = Math.abs(b.o[i + 1] - c) < off / 4;
    if (off > (held ? Math.max(max, STRAY_HELD * lively(i)) : max)) {
      b.c[i] = nearest(c, last, after);
      drop(c, b.c[i]);
    }
    const o = b.o[i];
    if (outside(o, last, b.c[i]) > max) {
      b.o[i] = nearest(o, last, b.c[i]);
      drop(o, b.o[i]);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    if (!ext[i]) continue;
    let top = -Infinity;
    let bottom = Infinity;
    for (let j = Math.max(0, i - NEAR); j <= Math.min(n - 1, i + NEAR); j++) {
      top = Math.max(top, b.o[j], b.c[j]);
      bottom = Math.min(bottom, b.o[j], b.c[j]);
    }
    const max = Math.max(MIN_STRAY * b.c[i], STRAY * Math.max(lively(i), Math.abs(b.c[i] - b.o[i])), top - bottom);
    const bodyTop = Math.max(b.o[i], b.c[i]);
    const bodyBottom = Math.min(b.o[i], b.c[i]);
    let high = Math.max(b.h[i], bodyTop);
    let low = Math.min(b.l[i], bodyBottom);
    const strayHigh = () => high > top + Math.max(max, ONE_SIDED * (bodyBottom - low));
    // A stray wick hides how far the bar really went, so its body is the best stand-in.
    if (strayHigh()) high = bodyTop;
    if (low < bottom - Math.max(max, ONE_SIDED * (high - bodyTop))) low = bodyBottom;
    // Without a stray low to excuse it, the high may turn out stray too.
    if (strayHigh()) high = bodyTop;
    b.h[i] = high;
    b.l[i] = low;
  }
}

/** What another set of bars says the price range was. */
export interface RangeBars {
  t: number[];
  h: number[];
  l: number[];
  /** Length of one bar in seconds. */
  step: number;
}

/** Times of the bars marked in `ext` that moved far enough to hold a stray print worth looking for. */
export function doubtfulBars(b: OhlcArrays, ext: boolean[]): number[] {
  return b.t.filter((_, i) => {
    const last = b.c[Math.max(0, i - 1)];
    return ext[i] && Math.max(b.h[i], last) - Math.min(b.l[i], last) > MIN_STRAY * b.c[i];
  });
}

/**
 * Hold the bars marked in `ext` (each `step` seconds long) to the range `ref` shows for the same time, in place. Bars
 * it doesn't cover are left alone, and so are prices within `tolerance` (a fraction) of it. Returns which were covered.
 */
export function holdToRange(b: OhlcArrays, step: number, ext: boolean[], ref: RangeBars, tolerance = MIN_STRAY): boolean[] {
  const n = b.t.length;
  const covered = b.t.map(() => false);
  let from = 0;
  let agrees = true;
  for (let i = 0; i < n; i++) {
    const sessionEnd = !ext[i] && !!ext[i + 1];
    if (!ext[i] && !sessionEnd) continue;
    const end = Math.min(b.t[i] + step, b.t[i + 1] ?? Infinity);
    while (from < ref.t.length && ref.t[from] + ref.step <= b.t[i]) from++;
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = from; k < ref.t.length && ref.t[k] < end; k++) {
      hi = Math.max(hi, ref.h[k]);
      lo = Math.min(lo, ref.l[k]);
    }
    if (hi < lo) continue;
    const slack = Math.max(tolerance * lo, 0.01);
    // Where the two disagree on the regular session before it, `ref` can't be trusted: it may have missed a split, or
    // the ticker may be another company's there.
    if (sessionEnd) agrees = b.c[i] <= hi + slack && b.c[i] >= lo - slack;
    if (sessionEnd || !agrees) continue;
    covered[i] = true;
    // The newest price may be newer than `ref`.
    if (i === n - 1) {
      hi = Math.max(hi, b.c[i]);
      lo = Math.min(lo, b.c[i]);
    }
    const hold = (p: number) => (p > hi + slack ? hi : p < lo - slack ? lo : p);
    b.o[i] = hold(b.o[i]);
    b.c[i] = hold(b.c[i]);
    const top = Math.max(b.o[i], b.c[i]);
    const bottom = Math.min(b.o[i], b.c[i]);
    // A range over a longer time than the bar doesn't say how far this bar went, so its body stands in.
    const exact = ref.step <= step;
    if (b.h[i] > hi + slack) b.h[i] = exact ? hi : top;
    if (b.l[i] < lo - slack) b.l[i] = exact ? lo : bottom;
    b.h[i] = Math.max(b.h[i], top);
    b.l[i] = Math.min(b.l[i], bottom);
  }
  return covered;
}
