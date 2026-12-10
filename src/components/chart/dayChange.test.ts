import { describe, expect, it } from 'vitest';
import { dayBaselines } from './dayChange';

const NY = 'America/New_York';
// 2026-12-09 and 2026-12-10 in New York (UTC-5): 9:30 = 14:30Z, 16:00 = 21:00Z
const at = (day: number, hh: number, mm = 0) => Date.UTC(2026, 11, day, hh + 5, mm) / 1000;
const bar = (t: number, c: number) => ({ t, o: c, h: c, l: c, c, v: 0 });
const REG: [number, number] = [9.5 * 3600, 16 * 3600];

describe('dayBaselines', () => {
  const bars = [
    bar(at(9, 9, 30), 100),
    bar(at(9, 15, 59), 110), // Dec 9 regular close
    bar(at(9, 17), 111), // after hours, Dec 9
    bar(at(10, 8), 112), // pre-market, Dec 10
    bar(at(10, 9, 30), 108),
    bar(at(10, 16, 30), 105),
  ];

  it('measures each day from the previous regular close', () => {
    const b = dayBaselines(bars, { tz: NY, gmtOffset: -18000, regular: REG });
    expect([...b]).toEqual([100, 100, 100, 110, 110, 110]);
  });

  it('uses the official previous close for the newest day once its session has opened', () => {
    const b = dayBaselines(bars, { tz: NY, gmtOffset: -18000, regular: REG, prevClose: 110.25 });
    expect([...b]).toEqual([100, 100, 100, 110.25, 110.25, 110.25]);
  });

  it('uses the official last close while the newest day is pre-market', () => {
    const pre = bars.slice(0, 4);
    const b = dayBaselines(pre, { tz: NY, gmtOffset: -18000, regular: REG, prevClose: 99, lastClose: 110.1, preMarket: true });
    expect(b[3]).toBe(110.1);
  });

  it('falls back to prevClose for a single loaded day and day-of-calendar for 24h markets', () => {
    const one = bars.slice(3);
    expect([...dayBaselines(one, { tz: NY, gmtOffset: -18000, regular: REG, prevClose: 110 })]).toEqual([110, 110, 110]);
    const allDay = dayBaselines(bars, { tz: NY, gmtOffset: -18000 });
    expect([...allDay]).toEqual([100, 100, 100, 111, 111, 111]);
  });
});
