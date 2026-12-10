import { describe, expect, it } from 'vitest';
import type { Bar } from './registry';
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
});
