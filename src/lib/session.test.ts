import { describe, expect, it } from 'vitest';
import type { Quote } from '../../shared/types';
import { roll, secondaryMove, tradingDay, tradingDayStart, unroll, type Rolled } from './session';
import { useQuoteStore } from './stream';

function equity(over: Partial<Quote & Rolled> = {}): Quote & Rolled {
  return {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    type: 'EQUITY',
    exchange: 'NMS',
    exchangeName: 'NASDAQ',
    currency: 'USD',
    price: 200,
    change: 4,
    changePercent: 2.04,
    prevClose: 196,
    open: 197,
    high: 201,
    low: 196.5,
    volume: 50_000_000,
    marketState: 'POSTPOST',
    timezone: 'America/New_York',
    gmtOffset: -5 * 3600_000,
    // Friday 2026-12-18 16:00 ET (21:00 UTC)
    time: Date.UTC(2026, 11, 18, 21, 0),
    ...over,
  };
}

describe('trading day rollover (session.ts)', () => {
  it('rolls the trading day over at 20:00 New York time', () => {
    // 2026-12-15 19:59 ET (2026-12-16 00:59 UTC) -> Tuesday
    const before = Date.UTC(2026, 11, 16, 0, 59) / 1000;
    // 2026-12-15 20:00 ET (2026-12-16 01:00 UTC) -> Wednesday
    const at = Date.UTC(2026, 11, 16, 1, 0) / 1000;
    expect(tradingDay(at, 'America/New_York')).toBe(tradingDay(before, 'America/New_York') + 1);
    expect(tradingDayStart(tradingDay(at, 'America/New_York'), 'America/New_York')).toBe(at);
  });

  it('keeps Friday figures on Saturday and Sunday afternoon, then rolls Sunday 20:00 ET for Monday overnight', () => {
    const fri = equity();
    // Saturday noon ET
    const sat = Date.UTC(2026, 11, 19, 17, 0);
    expect(roll(fri, sat).reg).toBeUndefined();
    // Sunday 19:30 ET (still weekend)
    const sunBefore = Date.UTC(2026, 11, 21, 0, 30);
    expect(roll(fri, sunBefore).reg).toBeUndefined();
    // Sunday 20:05 ET with an overnight trade
    const sunOvernight = Date.UTC(2026, 11, 21, 1, 5);
    const withTrade = equity({ postMarketPrice: 202, postMarketTime: sunOvernight - 10_000 });
    const rolled = roll(withTrade, sunOvernight);
    expect(rolled.rolled).toBe('overnight');
    expect(rolled.price).toBe(202);
    expect(rolled.change).toBe(2);
    expect(rolled.changePercent).toBeCloseTo(1, 5);
    expect(rolled.prevClose).toBe(200);
    expect(rolled.reg?.price).toBe(200);
    expect(rolled.reg?.prevClose).toBe(196);
    expect(secondaryMove(rolled)).toMatchObject({ label: 'At close', p: 200, cp: 2.04 });
    // Roll is idempotent and unroll restores regular figures
    expect(roll(rolled, sunOvernight).price).toBe(202);
    expect(unroll(rolled).price).toBe(200);
    expect(unroll(rolled).reg).toBeUndefined();
  });

  it('keeps Friday figures on a holiday or overnight with no trades, and shows 0.00% in pre-market without trades', () => {
    const monMorning = Date.UTC(2026, 11, 21, 9, 5); // 04:05 ET Monday
    // Holiday (POSTPOST, no trade since Sunday 20:00): stays unrolled
    expect(roll(equity({ marketState: 'POSTPOST' }), monMorning).reg).toBeUndefined();
    // Overnight (PREPRE) with no overnight trade known: keeps the last session's move instead of a made-up 0%
    const monNight = Date.UTC(2026, 11, 21, 7, 30); // 02:30 ET Monday
    expect(roll(equity({ marketState: 'PREPRE' }), monNight).reg).toBeUndefined();
    // Pre-market open with no trade yet: rolls to 0% with rolled='none'
    const pre = roll(equity({ marketState: 'PRE' }), monMorning);
    expect(pre.rolled).toBe('none');
    expect(pre.change).toBe(0);
    expect(pre.changePercent).toBe(0);
  });
});

describe('useQuoteStore.applyTicks', () => {
  it('clears stale flag, updates marketState, and preserves regular time on extended ticks', () => {
    const regTime = Date.UTC(2026, 11, 18, 21, 0);
    useQuoteStore.setState({
      quotes: {
        AAPL: { ...equity({ time: regTime, marketState: 'REGULAR' }), stale: true },
      },
    });
    const postTime = Date.UTC(2026, 11, 18, 22, 15);
    useQuoteStore.getState().applyTicks([{ s: 'AAPL', p: 205, t: postTime, mh: 2 }]);
    const q = useQuoteStore.getState().quotes.AAPL;
    expect(q.stale).toBeUndefined();
    expect(q.marketState).toBe('POST');
    expect(q.postMarketPrice).toBe(205);
    expect(q.postMarketTime).toBe(postTime);
    // Regular timestamp must not be overwritten by extended-hours ticks
    expect(q.time).toBe(regTime);
    expect(q.price).toBe(200);
  });

  it('rotates prevClose on the first regular-session tick of a new trading day', () => {
    const friTime = Date.UTC(2026, 11, 18, 21, 0); // Fri 16:00 ET
    useQuoteStore.setState({
      quotes: {
        AAPL: equity({ time: friTime, price: 200, prevClose: 196, marketState: 'PRE', volume: 50_000_000 }),
      },
    });
    const monOpen = Date.UTC(2026, 11, 21, 14, 30); // Mon 09:30 ET
    useQuoteStore.getState().applyTicks([{ s: 'AAPL', p: 204, t: monOpen, mh: 1 }]);
    const q = useQuoteStore.getState().quotes.AAPL;
    expect(q.marketState).toBe('REGULAR');
    expect(q.prevClose).toBe(200);
    expect(q.price).toBe(204);
    expect(q.change).toBe(4);
    expect(q.changePercent).toBeCloseTo(2, 5);
    expect(q.volume).toBeUndefined();
  });
});
