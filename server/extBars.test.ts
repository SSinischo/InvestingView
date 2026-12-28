import { describe, expect, it } from 'vitest';
import { cleanExtendedBars, type OhlcArrays } from './extBars.ts';

// Hourly bars around a close: regular session up to t=3, then after-hours.
const sample = (): OhlcArrays => ({
  t: [0, 1, 2, 3, 4, 5, 6],
  o: [100, 100.5, 100.2, 100.4, 100.6, 100.7, 70],
  h: [101, 100.9, 100.6, 100.8, 100.9, 100.9, 100.9],
  l: [99.8, 99.9, 92, 100.1, 93, 100.5, 70],
  c: [100.5, 100.2, 100.4, 100.6, 100.7, 100.8, 100.7],
});
const afterHours = (t: number) => t >= 3;

describe('cleanExtendedBars', () => {
  it('drops a stray after-hours wick back to the body', () => {
    const b = sample();
    cleanExtendedBars(b, afterHours);
    expect(b.l[4]).toBe(100.6);
    expect(b.h[4]).toBe(100.9);
  });

  it('replaces a stray open with the previous close', () => {
    const b = sample();
    cleanExtendedBars(b, afterHours);
    expect(b.o[6]).toBe(100.8);
    expect(b.l[6]).toBe(100.7);
  });

  it('replaces a stray close that the next bar comes straight back from', () => {
    const b: OhlcArrays = { t: [0, 1, 2, 3], o: [100, 100, 100.2, 100.3], h: [101, 100.4, 100.5, 100.5], l: [99, 94, 94, 100.2], c: [100, 94, 100.3, 100.4] };
    cleanExtendedBars(b, (t) => t >= 1);
    expect(b.c).toEqual([100, 100, 100.3, 100.4]);
    expect(b.l).toEqual([99, 100, 100.2, 100.2]);
  });

  it('never touches regular-session bars', () => {
    const b = sample();
    cleanExtendedBars(b, afterHours);
    expect(b.l[2]).toBe(92);
  });

  it('keeps a genuine after-hours move such as an earnings gap', () => {
    const b: OhlcArrays = { t: [0, 1, 2], o: [100, 100, 110], h: [101, 112, 111], l: [99, 99.5, 108], c: [100, 110, 109] };
    cleanExtendedBars(b, (t) => t >= 1);
    expect(b).toEqual({ t: [0, 1, 2], o: [100, 100, 110], h: [101, 112, 111], l: [99, 99.5, 108], c: [100, 110, 109] });
  });
});
