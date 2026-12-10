import { describe, expect, it } from 'vitest';
import { parseOptionQuery } from './optionSearch';

describe('parseOptionQuery', () => {
  it('reads strike and type shorthand', () => {
    expect(parseOptionQuery('AAPL 300c')).toEqual({ underlying: 'AAPL', strike: 300, type: 'call' });
    expect(parseOptionQuery('tsla 182.5P')).toEqual({ underlying: 'TSLA', strike: 182.5, type: 'put' });
    expect(parseOptionQuery('SPY 600 puts')).toEqual({ underlying: 'SPY', strike: 600, type: 'put' });
  });
  it('reads dates in several spellings', () => {
    expect(parseOptionQuery('aapl dec 18 300 call')).toEqual({ underlying: 'AAPL', month: 12, day: 18, strike: 300, type: 'call' });
    expect(parseOptionQuery('AAPL 12/18/26 300C')).toEqual({ underlying: 'AAPL', month: 12, day: 18, year: 2026, strike: 300, type: 'call' });
    expect(parseOptionQuery('AAPL 2026-12-18 calls')).toEqual({ underlying: 'AAPL', year: 2026, month: 12, day: 18, type: 'call' });
  });
  it('reads exact contract symbols', () => {
    expect(parseOptionQuery('AAPL261218C00300000')?.exact).toBe('AAPL261218C00300000');
    expect(parseOptionQuery('AAPL261218C300')?.exact).toBe('AAPL261218C00300000');
  });
  it('ignores ordinary searches', () => {
    expect(parseOptionQuery('AAPL')).toBeNull();
    expect(parseOptionQuery('apple inc')).toBeNull();
    expect(parseOptionQuery('BTC-USD')).toBeNull();
    expect(parseOptionQuery('AAPL', true)).toEqual({ underlying: 'AAPL' });
  });
});
