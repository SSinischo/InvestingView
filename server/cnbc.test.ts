import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const now = () => Math.floor(Date.now() / 1000);
const bar = (t: number, low: number, high: number) => ({ tradeTimeinMills: t * 1000, low: String(low), high: String(high) });
const reply = (priceBars?: unknown[]) => new Response(JSON.stringify(priceBars ? { barData: { priceBars } } : { status: 'ERROR' }));

describe('halfHourRanges', () => {
  const fetchMock = vi.fn();
  let halfHourRanges: typeof import('./cnbc.ts').halfHourRanges;

  beforeEach(async () => {
    vi.resetModules();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    // Far from the edge of a 90-day block, so a recent range takes one request.
    vi.useFakeTimers({ now: new Date('2026-12-29T15:00:00Z'), toFake: ['Date', 'setTimeout'] });
    ({ halfHourRanges } = await import('./cnbc.ts'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reads the range of each half hour, in New York time and with CNBC’s spelling of the ticker', async () => {
    const t = now() - 7200;
    fetchMock.mockResolvedValue(reply([bar(t, 99, 101), bar(t + 1800, 100, 102)]));
    expect(await halfHourRanges('BRK-B', now() - 86400, now())).toEqual({ t: [t, t + 1800], l: [99, 100], h: [101, 102], step: 1800 });
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/bars\/BRK\.B\/30M\/20261206030000\/20261229100000\/adjusted\/EST5EDT\.json$/);
  });

  it('asks once for a stretch it already has', async () => {
    fetchMock.mockImplementation(async () => reply([bar(now() - 7200, 99, 101)]));
    await halfHourRanges('SPY', now() - 86400, now());
    await halfHourRanges('SPY', now() - 3600, now());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('asks again for a past stretch until the answer has no hole in it', async () => {
    const [from, to] = [now() - 60 * 86400, now() - 50 * 86400];
    const days = Array.from({ length: 90 }, (_, i) => bar(Date.parse('2026-09-07T14:00:00Z') / 1000 + i * 86400, 99, 101));
    fetchMock
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply(days.slice(70)))
      .mockResolvedValueOnce(reply([...days.slice(0, 30), ...days.slice(60)]))
      .mockResolvedValueOnce(reply(days));
    expect((await halfHourRanges('SPY', from, to))?.t).toHaveLength(90);
    expect(fetchMock.mock.calls.map(([url]) => url.split('/').slice(8, 10).join())).toEqual([
      '20260907040000,20261206030000',
      '20260907033000,20261206030000',
      '20260907030000,20261206030000',
      '20260907023000,20261206030000',
    ]);
    await halfHourRanges('SPY', from, to);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('makes do with the most complete answer there is', async () => {
    const days = Array.from({ length: 90 }, (_, i) => bar(Date.parse('2026-09-07T14:00:00Z') / 1000 + i * 86400, 99, 101));
    const ask = async () => (await halfHourRanges('SPY', Date.parse('2026-10-30T14:00:00Z') / 1000, Date.parse('2026-11-09T14:00:00Z') / 1000))?.t;
    fetchMock.mockImplementation(async () => reply(days.slice(80))).mockResolvedValueOnce(reply(days.slice(50)));
    expect(await ask()).toHaveLength(40);
    const tries = fetchMock.mock.calls.length;
    expect(tries).toBeLessThan(10);
    await ask();
    expect(fetchMock).toHaveBeenCalledTimes(tries);
    // A while later the rest may be there, and then it is kept.
    fetchMock.mockImplementation(async () => reply(days));
    vi.setSystemTime(Date.now() + 11 * 60_000);
    expect(await ask()).toHaveLength(90);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await ask();
    expect(fetchMock).toHaveBeenCalledTimes(tries + 1);
  });

  it('has nothing to say about an unknown ticker', async () => {
    fetchMock.mockImplementation(async () => reply());
    expect(await halfHourRanges('ZZZZ', now() - 60 * 86400, now() - 50 * 86400)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not keep a chart waiting for a slow answer, but has it the next time', async () => {
    let answer = (_: Response) => {};
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
    const first = halfHourRanges('SPY', now() - 86400, now());
    await vi.advanceTimersByTimeAsync(1000);
    expect(await first).toBeNull();
    answer(reply([bar(now() - 7200, 99, 101)]));
    expect(await halfHourRanges('SPY', now() - 86400, now())).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('leaves CNBC alone for a while after a failure instead of slowing charts down', async () => {
    fetchMock.mockRejectedValue(new Error('timeout'));
    expect(await halfHourRanges('SPY', now() - 86400, now())).toBeNull();
    expect(await halfHourRanges('KO', now() - 86400, now())).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 6 * 60_000);
    fetchMock.mockResolvedValue(reply([bar(now() - 7200, 99, 101)]));
    expect(await halfHourRanges('KO', now() - 86400, now())).not.toBeNull();
  });
});
