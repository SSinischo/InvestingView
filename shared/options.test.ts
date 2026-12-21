import { describe, expect, it } from 'vitest';
import {
  analyzeStrategy,
  bsGreeks,
  bsPrice,
  daysTo,
  expiryTime,
  fromTradingViewOption,
  impliedVol,
  isMonthly,
  maxPain,
  normCdf,
  occSymbol,
  optionDisplay,
  parseOcc,
  presetWidth,
  strategyPnl,
  strikeAt,
  type Leg,
} from './options.ts';

const DEC18 = Date.UTC(2026, 11, 18) / 1000;

describe('OCC symbols', () => {
  it('parses and builds contract symbols', () => {
    const p = parseOcc('AAPL261218C00300000')!;
    expect(p).toEqual({ root: 'AAPL', underlying: 'AAPL', expiry: DEC18, type: 'call', strike: 300 });
    expect(occSymbol('AAPL', DEC18, 'call', 300)).toBe('AAPL261218C00300000');
    expect(occSymbol('F', DEC18, 'put', 12.5)).toBe('F261218P00012500');
    expect(parseOcc('F261218P00012500')!.strike).toBe(12.5);
  });
  it('maps index roots to their Yahoo tickers', () => {
    expect(parseOcc('SPXW261218P05800000')!.underlying).toBe('^SPX');
  });
  it('rejects ordinary tickers and impossible calendar dates', () => {
    expect(parseOcc('AAPL')).toBeNull();
    expect(parseOcc('BTC-USD')).toBeNull();
    expect(parseOcc('ES=F')).toBeNull();
    expect(parseOcc('AAPL260231C00100000')).toBeNull();
    expect(parseOcc('AAPL260431P00100000')).toBeNull();
    expect(fromTradingViewOption('AAPL260231C100')).toBeNull();
  });
  it('reads TradingView option symbols', () => {
    expect(fromTradingViewOption('OPRA:AAPL261218C300.0')).toBe('AAPL261218C00300000');
    expect(fromTradingViewOption('MSFT')).toBeNull();
  });
  it('formats a readable name', () => {
    expect(optionDisplay(parseOcc('AAPL261218C00300000')!)).toBe('AAPL 12/18/26 300C');
  });
});

describe('dates', () => {
  it('expires at 4pm New York', () => {
    // December: EST, UTC−5 → 21:00 UTC
    expect(expiryTime(DEC18)).toBe(DEC18 + 21 * 3600);
    // July: EDT, UTC−4 → 20:00 UTC
    const jul = Date.UTC(2026, 6, 17) / 1000;
    expect(expiryTime(jul)).toBe(jul + 20 * 3600);
  });
  it('counts days to expiry in New York time', () => {
    expect(daysTo(DEC18, Date.UTC(2026, 11, 18, 15))).toBe(0);
    expect(daysTo(DEC18, Date.UTC(2026, 11, 10, 15))).toBe(8);
  });
  it('detects monthly expirations including Good Friday and Juneteenth holidays', () => {
    expect(isMonthly(DEC18)).toBe(true);
    expect(isMonthly(Date.UTC(2026, 11, 11) / 1000)).toBe(false);
    // April 18, 2025 was Good Friday (3rd Friday) -> Thursday April 17, 2025 IS monthly
    expect(isMonthly(Date.UTC(2025, 3, 17) / 1000)).toBe(true);
    // March 20, 2026 is NOT Good Friday -> Thursday March 19, 2026 is NOT monthly
    expect(isMonthly(Date.UTC(2026, 2, 19) / 1000)).toBe(false);
    // April 17, 2026 is NOT Good Friday (Easter 2026 is April 5) -> Thursday April 16 is NOT monthly
    expect(isMonthly(Date.UTC(2026, 3, 16) / 1000)).toBe(false);
    // June 19, 2026 is Juneteenth (3rd Friday) -> Thursday June 18, 2026 IS monthly
    expect(isMonthly(Date.UTC(2026, 5, 18) / 1000)).toBe(true);
  });
});

describe('Black–Scholes', () => {
  it('normal CDF', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 7);
    expect(normCdf(1.96)).toBeCloseTo(0.975, 4);
    expect(normCdf(-1.96)).toBeCloseTo(0.025, 4);
  });
  it('matches the textbook value (Hull: S=42, K=40, r=10%, σ=20%, T=0.5)', () => {
    const base = { spot: 42, strike: 40, t: 0.5, r: 0.1, q: 0, vol: 0.2 };
    expect(bsPrice({ ...base, type: 'call' })).toBeCloseTo(4.76, 2);
    expect(bsPrice({ ...base, type: 'put' })).toBeCloseTo(0.81, 2);
  });
  it('satisfies put–call parity with dividends', () => {
    const base = { spot: 100, strike: 95, t: 0.75, r: 0.04, q: 0.02, vol: 0.3 };
    const c = bsPrice({ ...base, type: 'call' }),
      p = bsPrice({ ...base, type: 'put' });
    expect(c - p).toBeCloseTo(100 * Math.exp(-0.02 * 0.75) - 95 * Math.exp(-0.04 * 0.75), 8);
  });
  it('greeks agree with finite differences', () => {
    const base = { type: 'put' as const, spot: 100, strike: 105, t: 0.4, r: 0.04, q: 0.01, vol: 0.28 };
    const g = bsGreeks(base);
    const h = 0.01;
    const dS = (bsPrice({ ...base, spot: 100 + h }) - bsPrice({ ...base, spot: 100 - h })) / (2 * h);
    const gam = (bsPrice({ ...base, spot: 100 + h }) - 2 * bsPrice(base) + bsPrice({ ...base, spot: 100 - h })) / (h * h);
    const vega = (bsPrice({ ...base, vol: 0.29 }) - bsPrice({ ...base, vol: 0.27 })) / 2;
    const theta = bsPrice({ ...base, t: 0.4 - 1 / 365 }) - bsPrice(base);
    expect(g.delta).toBeCloseTo(dS, 4);
    expect(g.gamma).toBeCloseTo(gam, 3);
    expect(g.vega).toBeCloseTo(vega, 3);
    expect(g.theta).toBeCloseTo(theta, 3);
  });
  it('recovers implied volatility', () => {
    const base = { type: 'call' as const, spot: 250, strike: 270, t: 0.2, r: 0.04, q: 0.005 };
    const px = bsPrice({ ...base, vol: 0.37 });
    expect(impliedVol('call', px, 250, 270, 0.2, 0.04, 0.005)).toBeCloseTo(0.37, 4);
    // Below intrinsic has no solution.
    expect(impliedVol('put', 1, 100, 120, 0.2, 0.04, 0)).toBeUndefined();
  });
});

describe('chain statistics', () => {
  it('max pain is the strike that minimises payouts', () => {
    const calls = [
      { strike: 90, oi: 100 },
      { strike: 100, oi: 500 },
      { strike: 110, oi: 1000 },
    ];
    const puts = [
      { strike: 90, oi: 1000 },
      { strike: 100, oi: 500 },
      { strike: 110, oi: 100 },
    ];
    expect(maxPain(calls, puts)).toBe(100);
  });
  it('picks preset strikes around the money', () => {
    const strikes = Array.from({ length: 41 }, (_, i) => 80 + i); // $1 strikes
    const w = presetWidth(strikes, 100);
    expect(w).toBe(3); // 2.5% of 100 ≈ 3 strikes
    expect(strikeAt(strikes, 100, 1, w)).toBe(103);
    expect(strikeAt(strikes, 100, -2, w)).toBe(94);
  });
});

describe('strategies', () => {
  const now = Date.UTC(2026, 10, 18, 15); // a month before expiry
  const env = { r: 0.04, q: 0, vol: 0.3, nowMs: now };
  it('long call: limited loss, unlimited profit, one breakeven', () => {
    const legs: Leg[] = [{ kind: 'call', qty: 1, strike: 100, expiry: DEC18, price: 4, vol: 0.3 }];
    const a = analyzeStrategy(legs, 100, env);
    expect(a.cost).toBe(400);
    expect(a.maxLoss).toBeCloseTo(-400, 6);
    expect(a.maxProfit).toBe(Infinity);
    expect(a.breakevens).toHaveLength(1);
    expect(a.breakevens[0]).toBeCloseTo(104, 1);
    expect(a.pop).toBeGreaterThan(0.2);
    expect(a.pop).toBeLessThan(0.5);
  });
  it('iron condor: defined risk on both sides', () => {
    const legs: Leg[] = [
      { kind: 'put', qty: 1, strike: 90, expiry: DEC18, price: 0.5, vol: 0.3 },
      { kind: 'put', qty: -1, strike: 95, expiry: DEC18, price: 1.5, vol: 0.3 },
      { kind: 'call', qty: -1, strike: 105, expiry: DEC18, price: 1.5, vol: 0.3 },
      { kind: 'call', qty: 1, strike: 110, expiry: DEC18, price: 0.5, vol: 0.3 },
    ];
    const a = analyzeStrategy(legs, 100, env);
    expect(a.cost).toBe(-200);
    expect(a.maxProfit).toBeCloseTo(200, 6);
    expect(a.maxLoss).toBeCloseTo(-300, 6);
    expect(a.breakevens.map((x) => +x.toFixed(2))).toEqual([93, 107]);
  });
  it('short call has unlimited loss; covered call does not', () => {
    const short: Leg = { kind: 'call', qty: -1, strike: 105, expiry: DEC18, price: 2, vol: 0.3 };
    expect(analyzeStrategy([short], 100, env).maxLoss).toBe(-Infinity);
    const covered = analyzeStrategy([{ kind: 'stock', qty: 100, price: 100 }, short], 100, env);
    expect(covered.maxProfit).toBeCloseTo(700, 6);
    expect(covered.maxLoss).toBeCloseTo(-9800, 6);
  });
  it('values legs before expiry with Black–Scholes', () => {
    const legs: Leg[] = [{ kind: 'call', qty: 2, strike: 100, expiry: DEC18, price: 0, vol: 0.3 }];
    const before = strategyPnl(legs, 100, now / 1000, { r: 0.04, q: 0 });
    expect(before).toBeCloseTo(200 * bsPrice({ type: 'call', spot: 100, strike: 100, t: (expiryTime(DEC18) - now / 1000) / (365 * 86400), r: 0.04, q: 0, vol: 0.3 }), 6);
  });
});

describe('TradingView spelling edge cases', () => {
  it('keeps OCC symbols intact', () => {
    expect(fromTradingViewOption('AAPL261218C00300000')).toBe('AAPL261218C00300000');
    expect(fromTradingViewOption('OPRA:AAPL261218C00300000')).toBe('AAPL261218C00300000');
  });

  it('handles zero-spot analyzeStrategy safely without NaN bounds', () => {
    const a = analyzeStrategy([], 0, { r: 0.04, q: 0, vol: 0.3, nowMs: Date.UTC(2026, 10, 18) });
    expect(a.cost).toBe(0);
    expect(a.breakevens).toEqual([]);
  });
});
