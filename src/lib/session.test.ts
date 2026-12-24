import { describe, expect, it } from 'vitest';
import type { Quote } from '../../shared/types';
import { alertFigures, markNextDay, previewSpan, secondaryMove, sessionState, tradingDay, tradingDayStart, type NextDay } from './session';
import { useQuoteStore } from './stream';

function equity(over: Partial<Quote & NextDay> = {}): Quote & NextDay {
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

describe('next trading day (session.ts)', () => {
  it('rolls the trading day over at 20:00 New York time', () => {
    // 2026-12-15 19:59 ET (2026-12-16 00:59 UTC) -> Tuesday
    const before = Date.UTC(2026, 11, 16, 0, 59) / 1000;
    // 2026-12-15 20:00 ET (2026-12-16 01:00 UTC) -> Wednesday
    const at = Date.UTC(2026, 11, 16, 1, 0) / 1000;
    expect(tradingDay(at, 'America/New_York')).toBe(tradingDay(before, 'America/New_York') + 1);
    expect(tradingDayStart(tradingDay(at, 'America/New_York'), 'America/New_York')).toBe(at);
  });

  it('starts the next trading day on Sunday at 20:00 ET, not over the weekend, and leaves the closing figures alone', () => {
    const fri = equity({ postMarketPrice: 203, postMarketChange: 3, postMarketChangePercent: 1.5, postMarketTime: Date.UTC(2026, 11, 19, 0, 30) });
    // Saturday noon and Sunday 19:30 ET: Friday's after-hours move is the newest
    for (const t of [Date.UTC(2026, 11, 19, 17, 0), Date.UTC(2026, 11, 21, 0, 30)]) {
      const q = markNextDay(fri, t);
      expect(q.nextDay).toBeUndefined();
      expect(secondaryMove(q)).toMatchObject({ label: 'After hours', price: 203 });
    }
    // Sunday 20:05 ET with an overnight trade
    const sun = Date.UTC(2026, 11, 21, 1, 5);
    const q = markNextDay(equity({ postMarketPrice: 202, postMarketChange: 2, postMarketChangePercent: 1, postMarketTime: sun - 10_000 }), sun);
    expect(q.nextDay).toBe('overnight');
    expect(q).toMatchObject({ price: 200, change: 4, changePercent: 2.04, prevClose: 196, volume: 50_000_000 });
    expect(secondaryMove(q)).toMatchObject({ label: 'Overnight', price: 202, change: 2, pct: 1, time: sun - 10_000 });
    expect(sessionState(q).label).toBe('Overnight');
    // Back to the regular session: nothing beside the price
    const open = markNextDay({ ...q, marketState: 'REGULAR' }, sun + 14 * 3600_000);
    expect(open.nextDay).toBeUndefined();
    expect(secondaryMove(open)).toBeNull();
  });

  it('keeps the closing figures on a holiday, overnight and in pre-market without trades', () => {
    const monMorning = Date.UTC(2026, 11, 21, 9, 5); // 04:05 ET Monday
    const monNight = Date.UTC(2026, 11, 21, 7, 30); // 02:30 ET Monday
    expect(markNextDay(equity({ marketState: 'POSTPOST' }), monMorning).nextDay).toBeUndefined();
    expect(markNextDay(equity({ marketState: 'PREPRE' }), monNight).nextDay).toBeUndefined();
    const pre = markNextDay(equity({ marketState: 'PRE' }), monMorning);
    expect(pre.nextDay).toBe('none');
    expect(pre).toMatchObject({ price: 200, changePercent: 2.04 });
    expect(secondaryMove(pre)).toBeNull();
  });

  it('checks alerts against the extended-hours trade, starting the next trading day from 0%', () => {
    const now = Date.UTC(2026, 11, 21, 9, 5);
    const none = markNextDay(equity({ marketState: 'PRE' }), now);
    expect(alertFigures(none, true)).toEqual({ price: 200, pct: 0 });
    expect(alertFigures(none, false)).toEqual({ price: 200, pct: 2.04, volume: 50_000_000 });
    const pre = markNextDay(equity({ marketState: 'PRE', preMarketPrice: 210, preMarketTime: now }), now);
    expect(alertFigures(pre, true)).toEqual({ price: 210, pct: 5 });
    const post = equity({ marketState: 'POST', postMarketPrice: 204, postMarketChangePercent: 2 });
    expect(alertFigures(post, true)).toEqual({ price: 204, pct: 2, volume: 50_000_000 });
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

describe('1-day preview width', () => {
  const H = 3600;
  it('fills the chart on a half day, and only as far as the day has got', () => {
    expect(previewSpan([0, 3.5 * H], 3.5 * H)).toBe(3.5 * H);
    expect(previewSpan([0, 1 * H], 3.5 * H)).toBe(3.5 * H);
  });
  it('keeps the full session on normal days and when the hours are unknown', () => {
    expect(previewSpan([0, 3.5 * H], 6.5 * H)).toBe(6.5 * H);
    expect(previewSpan([0, 3.5 * H])).toBe(6.5 * H);
  });
  it('fits data longer than a session', () => {
    expect(previewSpan([0, 19 * H], 24 * H)).toBe(19 * H);
  });
});
