import { describe, expect, it } from 'vitest';
import { spanMa, type SpanMaInput } from './spanMa';
import * as ta from './ta';
import { buildCtx, INDICATOR_MAP, runIndicator, type Bar } from './registry';
import { parseInterval, resample } from '../lib/intervals';

const OFF = -5 * 3600; // exchange UTC offset (New York, winter)
const DAY0 = 20_003; // a Monday, days since epoch
const REG: [number, number] = [9.5 * 3600, 16 * 3600];
const ETH: [number, number] = [4 * 3600, 20 * 3600];

/** 1m bars over `days` weekdays between local times [from, to); `price(day, minuteOfDay)` gives the close. */
function minuteBars(days: number, [from, to]: [number, number], price: (d: number, min: number) => number, keep = (_d: number, _min: number) => true): Bar[] {
  const out: Bar[] = [];
  for (let d = 0; d < days; d++) {
    const date = DAY0 + d + 2 * Math.floor(d / 5); // skip weekends
    for (let s = from; s < to; s += 60) {
      const min = s / 60;
      if (!keep(d, min)) continue;
      const c = price(d, min);
      out.push({ t: date * 86400 + s - OFF, o: c, h: c, l: c, c, v: 100 });
    }
  }
  return out;
}

const input = (bars: Bar[], intervalSec: number, intraday = true): SpanMaInput => ({
  src: bars.map((b) => b.c),
  t: bars.map((b) => b.t),
  local: bars.map((b) => b.t + (intraday ? OFF : 0)),
  intervalSec,
  intraday,
});

// Prices constant within each 5-minute block, so 1m and 5m bars describe exactly the same price path.
// 5m bars built from 1m bars (the provider's own 5m feed would skip resampling).
const FIVE = { ...parseInterval('5m'), base: '1m', mult: 5 };

const blockPrice = (d: number, min: number) => 100 + 10 * Math.sin(d * 3.1 + Math.floor(min / 5) * 0.37) + d;

describe('spanMa', () => {
  it('is the plain N-bar SMA when every session is complete', () => {
    const bars = minuteBars(7, REG, (d, m) => 100 + Math.sin(d + m / 7) * 5);
    const { ma, firstValid } = spanMa(input(bars, 60), 5, 'D');
    const ref = ta.sma(bars.map((b) => b.c), 5 * 390);
    expect(firstValid).toBe(5 * 390); // the 6th session's first bar
    for (let i = firstValid; i < bars.length; i++) expect(ma[i]).toBeCloseTo(ref[i], 8);
  });

  it('gives the same value on 1m and 5m charts', () => {
    const one = minuteBars(8, ETH, blockPrice);
    const five = resample(one, FIVE, OFF);
    const a = spanMa(input(one, 60), 5, 'D');
    const b = spanMa(input(five, 300), 5, 'D');
    const at = new Map(one.map((x, i) => [x.t, a.ma[i]]));
    let compared = 0;
    five.forEach((x, j) => {
      if (!Number.isFinite(b.ma[j])) return;
      // The 5m bar closes with the 1m bar four minutes after it opens.
      expect(b.ma[j]).toBeCloseTo(at.get(x.t + 240)!, 8);
      compared++;
    });
    expect(compared).toBeGreaterThan(500);
  });

  it('counts missing pre/post-market bars as an unchanged price', () => {
    // Extended-hours prices move only every 7 minutes; the sparse feed has no bar when nothing traded.
    const price = (d: number, m: number) => {
      const ext = m < REG[0] / 60 || m >= REG[1] / 60;
      return 50 + Math.cos(d + (ext ? Math.floor(m / 7) : m) * 0.21) * 4;
    };
    const full = minuteBars(8, ETH, price);
    const sparse = minuteBars(8, ETH, price, (d, m) => {
      const ext = m < REG[0] / 60 || m >= REG[1] / 60;
      // A real feed's first and last bars of a session are trades too.
      return !ext || m % 7 === 0 || m === ETH[0] / 60 || m === REG[1] / 60 || m === ETH[1] / 60 - 1;
    });
    const a = spanMa(input(full, 60), 3, 'D');
    const b = spanMa(input(sparse, 60), 3, 'D');
    const at = new Map(full.map((x, i) => [x.t, a.ma[i]]));
    let compared = 0;
    sparse.forEach((x, j) => {
      if (!Number.isFinite(b.ma[j])) return;
      expect(b.ma[j]).toBeCloseTo(at.get(x.t)!, 8);
      compared++;
    });
    expect(compared).toBeGreaterThan(1000);
  });

  it('EMA is close to the same on 1m and 5m charts', () => {
    const one = minuteBars(10, REG, blockPrice);
    const five = resample(one, FIVE, OFF);
    const a = spanMa(input(one, 60), 2, 'D', 'EMA');
    const b = spanMa(input(five, 300), 2, 'D', 'EMA');
    const at = new Map(one.map((x, i) => [x.t, a.ma[i]]));
    const last = five.length - 1;
    expect(Math.abs(b.ma[last] - at.get(five[last].t + 240)!)).toBeLessThan(0.05);
  });

  it('hours count trading time across the overnight gap', () => {
    const bars = minuteBars(3, REG, (d, m) => 20 + ((d * 390 + m) % 13));
    const { ma } = spanMa(input(bars, 60), 1, 'h');
    const ref = ta.sma(bars.map((b) => b.c), 60);
    for (let i = 59; i < bars.length; i++) expect(ma[i]).toBeCloseTo(ref[i], 8);
  });

  it('days on a daily chart are that many bars', () => {
    const bars: Bar[] = Array.from({ length: 30 }, (_, i) => ({ t: (DAY0 + i) * 86400, o: 1, h: 1, l: 1, c: 10 + (i % 4), v: 1 }));
    const { ma } = spanMa(input(bars, 86400, false), 5, 'D');
    const ref = ta.sma(bars.map((b) => b.c), 5);
    for (let i = 4; i < 30; i++) expect(ma[i]).toBeCloseTo(ref[i], 10);
    expect(Number.isNaN(ma[3])).toBe(true);
  });

  it('weeks on a daily chart cover a calendar week', () => {
    expect(spanMa(input([], 60), 1, 'W').ma).toEqual([]);
    // Weekdays only: a 1W window ending on a Friday holds that Monday to Friday.
    const daily: Bar[] = [];
    for (let i = 0; i < 20; i++) {
      const date = DAY0 + i + 2 * Math.floor(i / 5);
      daily.push({ t: date * 86400, o: 1, h: 1, l: 1, c: i, v: 1 });
    }
    const { ma } = spanMa(input(daily, 86400, false), 1, 'W');
    expect(ma[9]).toBeCloseTo((5 + 6 + 7 + 8 + 9) / 5, 10);
  });

  it('with extended hours excluded, holds the regular-session value through pre/post-market', () => {
    const bars = minuteBars(7, ETH, (d, m) => 30 + Math.sin(d * 2 + m / 11));
    const ctx = buildCtx(bars, 60, true, OFF, { regular: REG });
    const out = runIndicator(INDICATOR_MAP.tfma, ctx, { ext: false }).plots.ma;
    const regOnly = bars.filter((b) => {
      const tod = (b.t + OFF) % 86400;
      return tod >= REG[0] && tod < REG[1];
    });
    const ref = spanMa(input(regOnly, 60), 5, 'D').ma;
    const byT = new Map(regOnly.map((b, i) => [b.t, ref[i]]));
    let last = NaN;
    bars.forEach((b, i) => {
      const r = byT.get(b.t);
      if (r !== undefined) last = r;
      if (Number.isFinite(last)) expect(out[i]).toBeCloseTo(last, 8);
    });
    expect(Number.isFinite(out[bars.length - 1])).toBe(true);
  });
});
