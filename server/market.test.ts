import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getHistory } from './market.ts';

const { request, halfHourRanges } = vi.hoisted(() => ({ request: vi.fn(), halfHourRanges: vi.fn() }));
vi.mock('./yahoo.ts', async (original) => ({ ...(await original<typeof import('./yahoo.ts')>()), yahoo: { request } }));
vi.mock('./cnbc.ts', () => ({ halfHourRanges }));

// 4:00 AM in New York on four days: 10, 35, 50 and 202 days ago, one for each way a bar can be checked.
const DAYS = ['2026-06-10T08:00Z', '2026-11-09T09:00Z', '2026-11-24T09:00Z', '2026-12-18T09:00Z'].map((d) => Date.parse(d) / 1000);
const SECONDS: Record<string, number> = { '1m': 60, '2m': 120, '5m': 300, '60m': 3600 };
/** Hours, in minutes since 4:00 AM: pre-market, regular and after hours. */
const HOURS = [
  [0, 330],
  [330, 720],
  [720, 960],
];

/** A quiet day until earnings at 6:00 PM: down 8% within minutes, then settling 5% lower. */
const price = (m: number) => (m < 840 ? 100 + 0.05 * Math.sin(m) : 95 + 0.4 * Math.sin(m) - 3 * Math.exp(-(((m - 846) / 3) ** 2)));

/** That day in bars, with a stray print at 106 at 5:10 PM if `stray`. */
function bars(step: number, from: number, to: number, stray: boolean) {
  const out = { t: [] as number[], o: [] as number[], h: [] as number[], l: [] as number[], c: [] as number[] };
  for (const day of DAYS)
    for (const [start, end] of HOURS)
      for (let m = start; m < end; m += step / 60) {
        const t = day + m * 60;
        if (t < from || t >= to) continue;
        const p = Array.from({ length: Math.min(step / 60, end - m) }, (_, i) => price(m + i));
        out.t.push(t);
        out.o.push(p[0]);
        out.h.push(Math.max(...p, stray && m <= 790 && m + p.length > 790 ? 106 : 0));
        out.l.push(Math.min(...p));
        out.c.push(p.at(-1)!);
      }
  return out;
}

describe('getHistory', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-29T07:00:00Z'), toFake: ['Date'] });
    request.mockReset().mockImplementation(async (_path: string, { params: p }: any) => {
      const { t: timestamp, o: open, h: high, l: low, c: close } = bars(SECONDS[p.interval], p.period1, p.period2, true);
      const regular = DAYS.map((d) => [{ start: d + 330 * 60, end: d + 720 * 60 }]);
      const meta = { exchangeTimezoneName: 'America/New_York', tradingPeriods: { regular } };
      return { chart: { result: [{ meta, timestamp, indicators: { quote: [{ open, high, low, close }] } }] } };
    });
    halfHourRanges.mockReset().mockImplementation(async (_symbol: string, from: number, to: number) => ({ ...bars(1800, from, to, false), step: 1800 }));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The 5:00 PM bar's high and the 6:00 PM bar's low, on each of the days. */
  const evenings = async (symbol: string) => {
    const h = await getHistory({ symbol, interval: '1h' });
    return DAYS.map((day) => [h.h[h.t.indexOf(day + 780 * 60)], h.l[h.t.indexOf(day + 840 * 60)]].map(Math.round));
  };

  it('drops stray prints from hourly bars and keeps an earnings drop, however old the bars are', async () => {
    expect(await evenings('AAAA')).toEqual([
      [100, 92],
      [100, 92],
      [100, 92],
      [100, 92],
    ]);
  });

  it('needs no second source for the last two months, where shorter bars show what is stray', async () => {
    halfHourRanges.mockResolvedValue(null);
    const [old, ...recent] = await evenings('BBBB');
    expect(old[1]).toBe(92);
    expect(recent).toEqual([
      [100, 92],
      [100, 92],
      [100, 92],
    ]);
    const asked = request.mock.calls.map(([, { params: p }]) => p);
    expect(asked.map((p) => p.interval).sort()).toEqual(['1m', '2m', '5m', '60m']);
    expect(asked.every((p) => p.period1 < p.period2)).toBe(true);
  });

  it('still shows bars when the shorter ones cannot be loaded', async () => {
    const answer = request.getMockImplementation()!;
    request.mockImplementation(async (path: string, o: any) => {
      if (o.params.interval !== '60m') throw new Error('Too many requests');
      return answer(path, o);
    });
    expect((await evenings('CCCC')).map(([, low]) => low)).toEqual([92, 92, 92, 92]);
  });
});
