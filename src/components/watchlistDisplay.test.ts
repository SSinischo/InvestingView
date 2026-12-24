import { describe, expect, it } from 'vitest';
import { markNextDay } from '../lib/session';
import type { LiveQuote } from '../lib/stream';
import { extInfo, extParts, quoteWidths, widestOf } from './watchlistDisplay';

const CLOSE = Date.UTC(2026, 11, 22, 21, 0); // Tuesday 2026-12-22 16:00 ET
const spy = (over: Partial<LiveQuote> = {}): LiveQuote => ({
  symbol: 'SPY',
  name: 'SPDR S&P 500',
  type: 'ETF',
  exchange: 'PCX',
  exchangeName: 'NYSEArca',
  currency: 'USD',
  price: 728.7,
  change: -2.78,
  changePercent: -0.38,
  prevClose: 731.48,
  volume: 60_000_000,
  timezone: 'America/New_York',
  gmtOffset: -5 * 3600_000,
  time: CLOSE,
  marketState: 'POSTPOST',
  ...over,
});
const post = { postMarketPrice: 729, postMarketChange: 0.3, postMarketChangePercent: 0.04, postMarketTime: CLOSE + 3 * 3600_000 };

describe('extended-hours move beside the closing quote (extInfo)', () => {
  it('shows pre-market apart from the close once the new day has started', () => {
    const now = Date.UTC(2026, 11, 23, 9, 37); // 04:37 ET Wednesday
    const q = markNextDay(spy({ ...post, marketState: 'PRE', preMarketPrice: 729.28, preMarketChange: 0.58, preMarketChangePercent: 0.08, preMarketTime: now - 5000 }), now);
    expect(q.nextDay).toBe('pre');
    expect(q).toMatchObject({ price: 728.7, changePercent: -0.38, volume: 60_000_000 });
    expect(extInfo(q, 'inline', false)).toMatchObject({ session: 'pre', price: 729.28, change: 0.58, pct: 0.08 });
  });

  it('shows an overnight trade as its own session, whatever the after-close setting', () => {
    const now = Date.UTC(2026, 11, 23, 3, 0); // 22:00 ET Tuesday
    const q = markNextDay(spy({ ...post, postMarketTime: now - 5000 }), now);
    expect(q.nextDay).toBe('overnight');
    expect(q.changePercent).toBe(-0.38);
    expect(extInfo(q, 'inline', false)).toMatchObject({ session: 'overnight', price: 729 });
  });

  it('keeps the after-hours move until the new day trades, only with the after-close setting', () => {
    const now = Date.UTC(2026, 11, 23, 9, 5); // 04:05 ET Wednesday, nothing traded yet
    const q = markNextDay(spy({ ...post, marketState: 'PRE' }), now);
    expect(q.nextDay).toBe('none');
    expect(q.changePercent).toBe(-0.38);
    expect(extInfo(q, 'inline', true)).toMatchObject({ session: 'post', price: 729 });
    expect(extInfo(q, 'inline', false)).toBeNull();
  });

  it("ignores this morning's pre-market price after the close, and shows nothing while the market is open", () => {
    const stale = { preMarketPrice: 730, preMarketChange: 1, preMarketChangePercent: 0.1, preMarketTime: CLOSE - 7 * 3600_000 };
    expect(extInfo(spy({ ...stale, marketState: 'PREPRE' }), 'inline', true)).toBeNull();
    expect(extInfo(spy({ ...stale, ...post, marketState: 'REGULAR' }), 'inline', true)).toBeNull();
  });
});

describe('extended-hours values follow the change badge (extParts)', () => {
  const q = spy({ ...post, marketState: 'POST', marketCap: 728_700_000_000 });
  const e = extInfo(q, 'inline', true)!;
  const texts = (...a: Parameters<typeof extParts>) => extParts(...a).map((p) => p.text);

  it('gives the move the way the badge does, with the market cap at the extended-hours price', () => {
    expect(texts(e, 'pricePct', 2, 'percent')).toEqual(['729.00', '+0.04%']);
    expect(texts(e, 'pricePct', 2, 'change')).toEqual(['729.00', '+0.30']);
    expect(texts(e, 'pricePct', 2, 'marketCap')).toEqual(['729.00', '729.00B']);
    expect(texts(e, 'pct', 2, 'change')).toEqual(['+0.30']);
    expect(texts(e, 'changePct', 2, 'change')).toEqual(['+0.04%', '+0.30']);
  });

  it('shows a dash without a market cap, and keeps to the format where there is no badge', () => {
    expect(texts(extInfo(spy({ ...post, marketState: 'POST' }), 'inline', true)!, 'pricePct', 2, 'marketCap')).toEqual(['729.00', '—']);
    expect(texts(e, 'changePct', 2)).toEqual(['+0.30', '+0.04%']);
  });
});

describe('widths shared by every row of a list (widestOf)', () => {
  const now = Date.UTC(2026, 11, 22, 22, 30); // 17:30 ET Tuesday
  const after = markNextDay(spy({ ...post, marketState: 'POST', postMarketTime: now - 5000 }), now);
  const peso = spy({ symbol: 'MXN=X', type: 'CURRENCY', price: 19.8938, priceHint: 4, marketState: 'REGULAR' });
  const widths = (...qs: LiveQuote[]) => widestOf(qs.map((q) => quoteWidths(q, 'inline', 'pricePct', true)));

  it('makes room for the extended-hours quote when any symbol has one, whatever the order', () => {
    expect(widths(peso, after)).toEqual({ price: '00.0000', ext: { session: 'post', values: ['000.00', '+0.00%'] } });
    expect(widths(after, peso)).toEqual(widths(peso, after));
  });

  it('takes the widest price and the widest move even from different symbols', () => {
    const dear = { ...after, price: 880_000, postMarketPrice: 880_835.15, postMarketChangePercent: 0.09 };
    const wild = { ...after, postMarketPrice: 1764.1, postMarketChangePercent: 131 };
    expect(widths(wild, dear).ext?.values).toEqual(['000,000.00', '+000.00%']);
  });

  it('makes no room when none has one', () => {
    expect(widths(peso)).toEqual({ price: '00.0000', ext: null });
  });
});
