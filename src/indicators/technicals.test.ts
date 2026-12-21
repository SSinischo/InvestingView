import { describe, expect, it } from 'vitest';
import { buildCtx, INDICATOR_MAP, runIndicator, type Bar } from './registry';
import * as ta from './ta';
import { computeTechnicals, scoreToRating } from './technicals';

function makeTrend(n: number, start: number, step: number): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i < n; i++) {
    const c = Math.max(1, start + i * step + Math.sin(i * 0.4) * Math.abs(step) * 0.5);
    out.push({
      t: 1700000000 + i * 86400,
      o: c - step * 0.5,
      h: c + Math.abs(step) * 0.8 + 0.5,
      l: Math.max(0.5, c - Math.abs(step) * 0.8 - 0.5),
      c,
      v: 1_000_000 + i * 1000,
    });
  }
  return out;
}

describe('computeTechnicals', () => {
  it('rates a strong uptrend as Buy or Strong buy', () => {
    const res = computeTechnicals(makeTrend(250, 100, 1.2));
    expect(res.movingAverages.buy).toBe(15);
    expect(res.movingAverages.sell).toBe(0);
    expect(['Buy', 'Strong buy']).toContain(res.summary.rating);
    expect(res.pivots.length).toBe(4);
  });

  it('rates a strong downtrend as Sell or Strong sell', () => {
    const res = computeTechnicals(makeTrend(250, 400, -1.2));
    expect(res.movingAverages.sell).toBeGreaterThanOrEqual(14);
    expect(res.movingAverages.buy).toBeLessThanOrEqual(1);
    expect(['Sell', 'Strong sell']).toContain(res.summary.rating);
  });

  it('handles tiny bar arrays gracefully without throwing', () => {
    const res = computeTechnicals(makeTrend(1, 100, 1));
    expect(res.summary.rating).toBe('Neutral');
    expect(res.pivots).toEqual([]);
  });

  it('maps scores to TradingView rating labels', () => {
    expect(scoreToRating(0.75)).toBe('Strong buy');
    expect(scoreToRating(0.2)).toBe('Buy');
    expect(scoreToRating(0)).toBe('Neutral');
    expect(scoreToRating(-0.2)).toBe('Sell');
    expect(scoreToRating(-0.8)).toBe('Strong sell');
  });

  it('runs in linear time on large bar counts (no O(n^2) MACD EMA recomputation)', () => {
    const bars = makeTrend(5000, 100, 0.05);
    const t0 = performance.now();
    const res = computeTechnicals(bars);
    expect(res.summary.rating).toBeDefined();
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

describe('indicator edge cases', () => {
  it('Chandelier Exit flips from long to short when price breaks below long stop after a strong uptrend', () => {
    // Rally from 100 to 200 (range >> 6*ATR so ls > ss), then drop sharply below ls
    const up = makeTrend(40, 100, 2.5);
    const last = up[up.length - 1];
    const down: Bar[] = Array.from({ length: 20 }, (_, i) => {
      const c = last.c - (i + 1) * 5;
      return { t: last.t + (i + 1) * 86400, o: c + 2, h: c + 3, l: c - 2, c, v: 1_000_000 };
    });
    const ctx = buildCtx([...up, ...down], 86400, false, 0);
    const out = runIndicator(INDICATOR_MAP.chandelier, ctx, { length: 14, mult: 2 });
    expect(Number.isFinite(out.plots.long[38])).toBe(true);
    expect(Number.isFinite(out.plots.short[55])).toBe(true);
    expect(Number.isNaN(out.plots.long[55])).toBe(true);
  });

  it('Choppiness clamps length >= 2 and kama/mcginley handle leading NaNs and zero prices', () => {
    const ctx = buildCtx(makeTrend(30, 100, 1), 86400, false, 0);
    const chopOut = runIndicator(INDICATOR_MAP.chop, ctx, { length: 1 });
    expect(Number.isFinite(chopOut.plots.chop[29])).toBe(true);
    const k = ta.kama([NaN, NaN, 10, 11, 12, 13, 14, 15, 16, 17, 18], 3);
    expect(Number.isFinite(k[k.length - 1])).toBe(true);
    const mg = ta.mcginley([10, 11, 12, 0, 13, 14], 3);
    expect(Number.isFinite(mg[mg.length - 1])).toBe(true);
  });
});
