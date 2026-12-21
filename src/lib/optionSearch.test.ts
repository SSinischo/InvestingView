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
  it('ignores ordinary searches and words starting with month prefixes', () => {
    expect(parseOptionQuery('AAPL')).toBeNull();
    expect(parseOptionQuery('apple inc')).toBeNull();
    expect(parseOptionQuery('BTC-USD')).toBeNull();
    expect(parseOptionQuery('AAPL margin')).toBeNull();
    expect(parseOptionQuery('SPY market')).toBeNull();
    expect(parseOptionQuery('NVDA junior')).toBeNull();
    expect(parseOptionQuery('TSLA deck')).toBeNull();
    expect(parseOptionQuery('AAPL', true)).toEqual({ underlying: 'AAPL' });
  });
  it('does not swallow 2-digit strikes after a month and day as a year', () => {
    expect(parseOptionQuery('BAC dec 18 45 call')).toEqual({ underlying: 'BAC', month: 12, day: 18, strike: 45, type: 'call' });
    expect(parseOptionQuery('BAC dec 18 28 call')).toEqual({ underlying: 'BAC', month: 12, day: 18, strike: 28, type: 'call' });
    expect(parseOptionQuery('AAPL dec 18 26 300 call')).toEqual({ underlying: 'AAPL', month: 12, day: 18, year: 2026, strike: 300, type: 'call' });
    expect(parseOptionQuery('AAPL december 2026 300c')).toEqual({ underlying: 'AAPL', month: 12, year: 2026, strike: 300, type: 'call' });
  });
});
