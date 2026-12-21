import { describe, expect, it } from 'vitest';
import { defaultNotifyPrefs, normalizeNotifyPrefs, type MoveRule, type NotifyPrefs } from '../../shared/notify.ts';
import type { Quote } from '../../shared/types.ts';
import {
  checkAlerts,
  checkDigest,
  checkEarnings,
  checkEconomic,
  checkMoves,
  checkVolume,
  checkWeek52,
  inQuietHours,
  moveLevel,
  nextWeekday,
  nyTime,
  symbolsNeeded,
  type AlertLike,
  type CalRow,
  type RunData,
  type UserData,
} from './checks.ts';

// Tue 2026-12-15 14:00 New York (19:00 UTC): regular session.
const T = Date.parse('2026-12-15T19:00:00Z');

function q(symbol: string, over: Partial<Quote> = {}): Quote {
  return {
    symbol,
    name: `${symbol} Inc.`,
    type: 'EQUITY',
    exchange: 'NMS',
    exchangeName: 'NASDAQ',
    currency: 'USD',
    price: 100,
    change: 0,
    changePercent: 0,
    marketState: 'REGULAR',
    time: T - 60_000,
    ...over,
  };
}

function run(quotes: Quote[], over: Partial<RunData> = {}, now = T): RunData {
  return {
    now,
    ny: nyTime(now),
    quotes: new Map(quotes.map((x) => [x.symbol, x])),
    last: {},
    movers: new Map(),
    earnings: null,
    economic: null,
    splits: null,
    ipos: null,
    analyst: null,
    news: null,
    dividends: null,
    ...over,
  };
}

function user(prefs: Partial<NotifyPrefs> = {}, alerts: AlertLike[] = [], items = ['###STOCKS', 'AAPL', 'NVDA', 'TSLA']): UserData {
  return {
    owner: 'u1',
    prefs: { ...defaultNotifyPrefs(), ...prefs },
    lists: [{ id: 'main', name: 'Main', items }],
    alerts,
    extendedHours: false,
  };
}

const rule = (over: Partial<MoveRule>): MoveRule => ({ id: 'r', enabled: true, scope: 'watchlist', lists: 'all', threshold: 5, direction: 'both', step: 5, extended: false, ...over });

describe('time helpers', () => {
  it('reads New York time', () => {
    expect(nyTime(T)).toEqual({ date: '2026-12-15', min: 14 * 60, dow: 2 });
  });
  it('skips weekends for the next trading day', () => {
    expect(nextWeekday('2026-12-18')).toBe('2026-12-21'); // Fri → Mon
    expect(nextWeekday('2026-12-15')).toBe('2026-12-16');
  });
  it('handles quiet hours that span midnight', () => {
    const quiet = { enabled: true, start: '22:00', end: '07:00' };
    expect(inQuietHours(Date.parse('2026-12-15T04:00:00Z'), quiet, 'America/New_York')).toBe(true); // 23:00 NY
    expect(inQuietHours(Date.parse('2026-12-15T11:30:00Z'), quiet, 'America/New_York')).toBe(true); // 06:30 NY
    expect(inQuietHours(T, quiet, 'America/New_York')).toBe(false);
    expect(inQuietHours(T, { ...quiet, enabled: false }, 'America/New_York')).toBe(false);
    expect(inQuietHours(T, { enabled: true, start: '13:00', end: '15:00' }, 'America/New_York')).toBe(true);
  });
});

describe('moves', () => {
  it('steps up from the threshold', () => {
    expect(moveLevel(4.9, rule({}))).toBeNull();
    expect(moveLevel(5, rule({}))).toBe(5);
    expect(moveLevel(-12.3, rule({}))).toBe(10);
    expect(moveLevel(12.3, rule({ step: 0 }))).toBe(5);
    expect(moveLevel(-8, rule({ direction: 'up' }))).toBeNull();
    expect(moveLevel(8, rule({ direction: 'down' }))).toBeNull();
  });

  it('notifies watchlist stocks past the threshold, once per level and direction', () => {
    const d = run([q('AAPL', { changePercent: 6.2 }), q('NVDA', { changePercent: -11 }), q('TSLA', { changePercent: 2 })]);
    const ev = checkMoves(user({ moves: [rule({})] }), d);
    expect(ev.map((e) => e.key)).toEqual(['move:r:AAPL:2026-12-15:day:up:5', 'move:r:NVDA:2026-12-15:day:down:10']);
    expect(ev[0].title).toBe('AAPL up 6.2% today');
    expect(ev[1].url).toBe('/symbol/NVDA');
  });

  it('keys a move by its trading date, so the same move isn’t sent again after midnight', () => {
    const afterMidnight = Date.parse('2026-12-16T05:30:00Z'); // 00:30 NY next day
    const d = run([q('AAPL', { changePercent: 6, marketState: 'CLOSED', time: T })], {}, afterMidnight);
    expect(checkMoves(user({ moves: [rule({})] }), d)[0].key).toContain(':2026-12-15:');
  });

  it('covers one symbol, pre-market moves, ETFs, midnight POSTPOST dedup, and skips option contracts', () => {
    const pre = q('AMD', { changePercent: 0, marketState: 'PRE', preMarketChangePercent: -7, preMarketPrice: 93, preMarketTime: T });
    const etfPost = q('SPY', {
      type: 'ETF',
      changePercent: 0,
      marketState: 'POSTPOST',
      postMarketChangePercent: 6,
      postMarketPrice: 636,
      // Trade happened on 2026-12-15 evening NY, check runs after midnight on 2026-12-16
      postMarketTime: Date.parse('2026-12-16T00:30:00Z'), // 19:30 NY Dec 15
    });
    const opt = q('AAPL261218C00200000', { type: 'OPTION', changePercent: 80 });
    const afterMidnight = Date.parse('2026-12-16T05:30:00Z'); // 00:30 NY Dec 16
    const u = user({ moves: [rule({ id: 's', scope: 'symbol', symbol: 'AMD', extended: true }), rule({ id: 'w', extended: true })] }, [], ['SPY', 'AAPL261218C00200000']);
    const ev = checkMoves(u, run([pre, etfPost, opt], {}, afterMidnight));
    expect(ev.map((e) => e.key)).toEqual(['move:s:AMD:2026-12-15:pre:down:5', 'move:w:SPY:2026-12-15:post:up:5']);
    expect(ev[0].title).toBe('AMD down 7.0% pre-market');
  });

  it('lists the biggest market-wide movers and sends one per symbol when rules overlap', () => {
    const movers = Array.from({ length: 8 }, (_, i) => q(`M${i}`, { changePercent: 6 + i }));
    const market = rule({ id: 'm', scope: 'market', minCapB: 10, lists: undefined });
    const d = run([...movers, q('AAPL', { changePercent: 13 })], { movers: new Map([['5|10', [...movers, q('AAPL', { changePercent: 13 })]]]) });
    const ev = checkMoves(user({ moves: [rule({ id: 'w' }), market] }), d);
    const aapl = ev.filter((e) => e.symbol === 'AAPL');
    expect(aapl).toHaveLength(1);
    expect(ev.filter((e) => e.key.startsWith('move:m:'))).toHaveLength(4); // top 5 movers, AAPL already sent by the watchlist rule
  });
});

describe('price alerts', () => {
  const alert = (over: Partial<AlertLike>): AlertLike => ({ id: 'a1', symbol: 'AAPL', condition: 'crossing_up', value: 200, active: true, trigger: 'once', triggerCount: 0, ...over });

  it('fires a crossing against the previous run’s price, keyed by arming', () => {
    const d = run([q('AAPL', { price: 201 })], { last: { AAPL: 199 } });
    const ev = checkAlerts(user({}, [alert({})]), d);
    expect(ev).toHaveLength(1);
    expect(ev[0].key).toBe('alert:a1:0');
    expect(ev[0].data).toMatchObject({ alertId: 'a1', triggerCount: 0, price: 201 });
    // No previous price (first run): no crossing.
    expect(checkAlerts(user({}, [alert({})]), run([q('AAPL', { price: 201 })]))).toHaveLength(0);
  });

  it('skips inactive and expired alerts, and alerts when they’re turned off', () => {
    const d = run([q('AAPL', { price: 201 })], { last: { AAPL: 199 } });
    expect(checkAlerts(user({}, [alert({ active: false })]), d)).toHaveLength(0);
    expect(checkAlerts(user({}, [alert({ expiresAt: T - 1 })]), d)).toHaveLength(0);
    expect(checkAlerts(user({ alerts: false }, [alert({})]), d)).toHaveLength(0);
  });

  it('limits repeating level alerts to one an hour', () => {
    const a = alert({ condition: 'greater', trigger: 'every', triggerCount: 3 });
    const k1 = checkAlerts(user({}, [a]), run([q('AAPL', { price: 210 })]))[0].key;
    const k2 = checkAlerts(user({}, [a]), run([q('AAPL', { price: 210 })], {}, T + 10 * 60_000))[0].key;
    expect(k1).toBe(k2);
  });

  it('tracks continuous extended-hours crossing baselines and suppresses stale-day pct_up on weekends', () => {
    const extUser = { ...user({}, [alert({ condition: 'crossing_up', value: 200 })]), extendedHours: true };
    // Transition from PRE (199) to REGULAR (201) still detects crossing via |ext key
    expect(checkAlerts(extUser, run([q('AAPL', { price: 201, marketState: 'REGULAR' })], { last: { 'AAPL|ext': 199 } }))).toHaveLength(1);
    // Weekend: Friday quote (+6%) should not re-trigger pct_up on Saturday
    const saturday = Date.parse('2026-12-19T17:00:00Z');
    const friQuote = q('AAPL', { price: 200, changePercent: 6, time: Date.parse('2026-12-18T21:00:00Z'), marketState: 'CLOSED' });
    expect(checkAlerts(user({}, [alert({ condition: 'pct_up', value: 5 })]), run([friQuote], {}, saturday))).toHaveLength(0);
    // Extended-hours pct_up uses preMarketChangePercent when in PRE
    const preUser = { ...user({}, [alert({ condition: 'pct_up', value: 5 })]), extendedHours: true };
    const preQuote = q('AAPL', { price: 100, changePercent: 1, marketState: 'PRE', preMarketPrice: 106, preMarketChangePercent: 6 });
    expect(checkAlerts(preUser, run([preQuote]))).toHaveLength(1);
  });
});

describe('other checks', () => {
  it('earnings: the morning-of reminder for a confirmed date, Friday evening phrasing, and results with the reaction', () => {
    const reportAt = Date.parse('2026-12-15T21:05:00Z'); // 16:05 NY: after the close
    const quotes = [q('AAPL', { earningsTimestamp: reportAt }), q('NVDA', { earningsTimestamp: reportAt, earningsEstimate: true })];
    const ev = checkEarnings(user({}), run(quotes));
    expect(ev.map((e) => e.title)).toEqual(['AAPL reports earnings today after the close']);

    // Friday evening (18:00 NY) reminder for Monday earnings says "next trading day" instead of "tomorrow"
    const friEve = Date.parse('2026-12-18T23:00:00Z'); // Fri 18:00 NY
    const monReport = Date.parse('2026-12-21T13:00:00Z'); // Mon 08:00 NY (BMO)
    const friEv = checkEarnings(user({ earnings: { ...defaultNotifyPrefs().earnings, upcoming: 'day-before' } }), run([q('AAPL', { earningsTimestamp: monReport })], {}, friEve));
    expect(friEv[0].title).toBe('AAPL reports earnings next trading day before the open');

    const rows = [{ ticker: 'TSLA', startdatetime: '2026-12-15T12:00:00.000Z', startdatetimetype: 'BMO', epsestimate: 1.0, epsactual: 1.2, epssurprisepct: 20 }];
    const res = checkEarnings(user({}), run([q('TSLA', { changePercent: 4 })], { earnings: rows }));
    expect(res[0].title).toBe('TSLA beat estimates');
    expect(res[0].body).toBe('EPS $1.20 vs $1.00 expected (+20.0% surprise). Shares +4.0% today.');
  });

  it('52-week highs and lows', () => {
    const ev = checkWeek52(user({}), run([q('AAPL', { high: 250, fiftyTwoWeekHigh: 250, price: 249 }), q('NVDA', { low: 90, fiftyTwoWeekLow: 90, price: 90.5 }), q('TSLA', { high: 200, fiftyTwoWeekHigh: 300 })]));
    expect(ev.map((e) => e.key)).toEqual(['52h:AAPL:2026-12-15', '52l:NVDA:2026-12-15']);
  });

  it('volume on pace for a multiple of average', () => {
    const u = user({ volume: { enabled: true, lists: 'all', multiple: 3 } });
    // 14:00 is 270 of 390 minutes: 30M so far paces to 43M, 4.3× a 10M average.
    const ev = checkVolume(u, run([q('AAPL', { volume: 30e6, avgVolume: 10e6 }), q('NVDA', { volume: 5e6, avgVolume: 10e6 })]));
    expect(ev).toHaveLength(1);
    expect(ev[0].body).toContain('4.3×');
  });

  it('economic releases: major US ones once released', () => {
    const rows = [
      { econ_release: 'CPI YY', country_code: 'US', startdatetime: '2026-12-15T13:30:00.000Z', period: 'Nov', after_release_actual: '2.9', consensus_estimate: '3.0', prior_release_actual: '3.1' },
      { econ_release: 'Leading Index Chg MM', country_code: 'US', startdatetime: '2026-12-15T15:00:00.000Z', after_release_actual: '-0.5' },
      { econ_release: 'Non-Farm Payrolls', country_code: 'US', startdatetime: '2026-12-15T13:30:00.000Z', after_release_actual: null },
    ] as unknown as CalRow[];
    const ev = checkEconomic(user({ economic: { enabled: true } }), run([], { economic: rows }));
    expect(ev.map((e) => e.title)).toEqual(['US CPI YY: 2.9']);
    expect(ev[0].body).toBe('Nov. Estimate 3.0, prior 3.1.');
  });

  it('the close summary only on days the market traded', () => {
    const close = Date.parse('2026-12-15T21:10:00Z'); // 16:10 NY
    const u = user({ digest: { premarket: false, close: true } });
    const quotes = [q('^GSPC', { type: 'INDEX', changePercent: 0.6, time: close - 600_000 }), q('^IXIC', { type: 'INDEX', changePercent: 1.1 }), q('NVDA', { changePercent: 4 })];
    expect(checkDigest(u, run(quotes, {}, close))[0].body).toBe('S&P 500 +0.6%, Nasdaq +1.1%. Your movers: NVDA +4.0%');
    const holiday = [q('^GSPC', { type: 'INDEX', time: close - 3 * 86_400_000 })];
    expect(checkDigest(u, run(holiday, {}, close))).toHaveLength(0);
  });

  it('asks for quotes only for what’s turned on', () => {
    const u = user({ moves: [], earnings: { ...defaultNotifyPrefs().earnings, enabled: false }, week52: { enabled: false, lists: 'all' } }, [
      { id: 'a', symbol: 'msft', condition: 'greater', value: 1, active: true, trigger: 'once', triggerCount: 0 },
    ]);
    expect(symbolsNeeded(u)).toEqual(['MSFT']);
  });
});

describe('normalizeNotifyPrefs', () => {
  it('fills in defaults and clamps values', () => {
    const p = normalizeNotifyPrefs({ moves: [{ scope: 'market', threshold: 0.01, minCapB: -3 }], quiet: { start: '25:00' }, maxPerDay: 9999 });
    expect(p.moves[0]).toMatchObject({ scope: 'market', threshold: 0.5, minCapB: 0, lists: undefined });
    expect(p.quiet.start).toBe('22:00');
    expect(p.maxPerDay).toBe(500);
    expect(normalizeNotifyPrefs(null)).toEqual(defaultNotifyPrefs());
  });
});
