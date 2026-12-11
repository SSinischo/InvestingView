import { describe, expect, it } from 'vitest';
import * as ta from './ta';
import { INDICATORS, buildCtx, runIndicator, defaultInputs, type Bar } from './registry';

const close = (a: number[]) => a.map((v) => (Number.isNaN(v) ? 'NaN' : +v.toFixed(6)));

describe('ta primitives', () => {
  it('sma', () => {
    expect(close(ta.sma([1, 2, 3, 4, 5], 3))).toEqual(['NaN', 'NaN', 2, 3, 4]);
  });

  it('ema is seeded with the SMA of the first window', () => {
    const e = ta.ema([1, 2, 3, 4, 5], 3);
    expect(close(e)).toEqual(['NaN', 'NaN', 2, 3, 4]);
    const e2 = ta.ema([2, 4, 6, 8], 2); // alpha = 2/3
    expect(e2[1]).toBe(3);
    expect(e2[2]).toBeCloseTo(3 + (2 / 3) * (6 - 3));
  });

  it('rsi is 100 for a strictly rising series and 0 for a falling one', () => {
    const up = Array.from({ length: 30 }, (_, i) => i + 1);
    expect(ta.rsi(up, 14)[29]).toBe(100);
    expect(ta.rsi([...up].reverse(), 14)[29]).toBe(0);
  });

  it('rsi matches a hand-computed Wilder value', () => {
    // gains/losses alternate +2/-1 -> avg gain 1 (=2/2), avg loss 0.5 after seeding over an even window
    const src = [10, 12, 11, 13, 12, 14, 13];
    const r = ta.rsi(src, 2);
    // seed (bars 1..2): gains [2,0] -> 1, losses [0,1] -> 0.5 => RS 2 => RSI 66.67
    expect(r[2]).toBeCloseTo(100 - 100 / 3, 4);
  });

  it('highest / lowest over a rolling window', () => {
    const s = [3, 1, 4, 1, 5, 9, 2, 6];
    expect(close(ta.highest(s, 3))).toEqual(['NaN', 'NaN', 4, 4, 5, 9, 9, 9]);
    expect(close(ta.lowest(s, 3))).toEqual(['NaN', 'NaN', 1, 1, 1, 1, 2, 2]);
  });

  it('stdev is population standard deviation', () => {
    expect(ta.stdev([2, 4, 4, 4, 5, 5, 7, 9], 8)[7]).toBeCloseTo(2);
  });

  it('linreg reproduces a straight line', () => {
    const line = Array.from({ length: 20 }, (_, i) => 3 * i + 1);
    expect(ta.linreg(line, 10)[19]).toBeCloseTo(line[19]);
  });

  it('wma weights recent values more', () => {
    expect(ta.wma([1, 2, 3], 3)[2]).toBeCloseTo((1 + 4 + 9) / 6);
  });

  it('supertrend flips to uptrend on a strong rally', () => {
    const n = 60;
    const c = Array.from({ length: n }, (_, i) => (i < 30 ? 100 - i : 70 + (i - 30) * 3));
    const h = c.map((x) => x + 1),
      l = c.map((x) => x - 1);
    const { dir } = ta.supertrend(h, l, c, 3, 10);
    expect(dir[25]).toBe(1);
    expect(dir[n - 1]).toBe(-1);
  });
});

describe('indicator registry', () => {
  const bars: Bar[] = Array.from({ length: 400 }, (_, i) => {
    const base = 100 + 10 * Math.sin(i / 15) + i * 0.05;
    return { t: 1_700_000_000 + i * 3600, o: base, h: base + 1.5, l: base - 1.5, c: base + Math.sin(i) * 0.8, v: 1000 + (i % 17) * 50 };
  });
  const ctx = buildCtx(bars, 3600, true, -5 * 3600);

  it.each(INDICATORS.map((d) => [d.id, d] as const))('%s computes aligned output', (_id, def) => {
    const out = runIndicator(def, ctx, defaultInputs(def));
    for (const p of def.plots) {
      const arr = out.plots[p.id];
      expect(arr, `plot ${p.id}`).toBeDefined();
      // Projected plots (e.g. Ichimoku leading spans) may extend past the last bar.
      expect(arr.length).toBeGreaterThanOrEqual(bars.length);
    }
    // Optional plots (e.g. RSI smoothing, VWAP bands) are empty by default; the primary plot must have values.
    if (def.plots[0]) expect(out.plots[def.plots[0].id].some((v) => Number.isFinite(v))).toBe(true);
  });

  it('anchors VWAP to sessions', () => {
    const def = INDICATORS.find((d) => d.id === 'vwap')!;
    const out = runIndicator(def, ctx, {});
    // First bar of each local day resets VWAP to that bar's typical price.
    const k = bars.findIndex((_, i) => i > 0 && ctx.periodKey(i, 'D') !== ctx.periodKey(i - 1, 'D'));
    expect(out.plots.vwap[k]).toBeCloseTo((bars[k].h + bars[k].l + bars[k].c) / 3);
  });

  it('guards TA edge cases (len=0, flat RSI/MFI, DMI warmup NaNs)', () => {
    const flat = new Array(30).fill(50);
    const vol = new Array(30).fill(100);
    expect(ta.ema(flat, 0).every((v) => Number.isFinite(v))).toBe(true);
    expect(ta.rma(flat, 0).every((v) => Number.isFinite(v))).toBe(true);
    expect(ta.rsi(flat, 14)[29]).toBe(50);
    expect(ta.mfi(flat, vol, 14)[29]).toBe(50);
    const d = ta.dmi(
      bars.map((b) => b.h),
      bars.map((b) => b.l),
      bars.map((b) => b.c),
      14,
      14,
    );
    // Warmup bars must stay NaN (not 0), so ADX isn't biased downward.
    expect(Number.isNaN(d.adx[10])).toBe(true);
    expect(Number.isFinite(d.adx[bars.length - 1])).toBe(true);
  });
});
