import { beforeEach, describe, expect, it } from 'vitest';
import { applyFill, basketValue, equalWeights, normalizeWeights, planBuy, planRebalance, planSell, weightTotal, weightsBy, weightsValid, type Basket } from './baskets';
import { usePaper } from '../store/paper';
import { useQuoteStore } from './stream';

const basket = (patch: Partial<Basket> = {}): Basket => ({
  id: 'b',
  name: 'Test',
  items: [
    { symbol: 'AAA', weight: 50 },
    { symbol: 'BBB', weight: 30 },
    { symbol: 'CCC', weight: 20 },
  ],
  holdings: {},
  realized: 0,
  createdAt: 0,
  ...patch,
});
const prices = { AAA: 100, BBB: 50, CCC: 20 };

describe('basket weights', () => {
  it('equal weights add up to exactly 100', () => {
    const w = equalWeights(['A', 'B', 'C']);
    expect(w.map((x) => x.weight)).toEqual([33.34, 33.33, 33.33]);
    expect(weightTotal(w)).toBeCloseTo(100, 10);
    expect(weightsValid(w)).toBe(true);
  });

  it('normalizes and weights by a value', () => {
    expect(normalizeWeights([{ symbol: 'A', weight: 1 }, { symbol: 'B', weight: 3 }]).map((x) => x.weight)).toEqual([25, 75]);
    const caps: Record<string, number> = { A: 300, B: 100 };
    expect(weightsBy(['A', 'B', 'C'], (s) => caps[s]).map((x) => x.weight)).toEqual([60, 20, 20]);
  });

  it('rejects weights that do not add up', () => {
    expect(weightsValid([{ symbol: 'A', weight: 60 }, { symbol: 'B', weight: 30 }])).toBe(false);
    expect(weightsValid([{ symbol: 'A', weight: 100 }, { symbol: 'B', weight: 0 }])).toBe(false);
  });
});

describe('basket planning', () => {
  it('splits a buy by weight, in fractional or whole shares', () => {
    const f = planBuy(basket(), 1000, prices, true).legs;
    expect(f.map((l) => [l.symbol, l.qty])).toEqual([['AAA', 5], ['BBB', 6], ['CCC', 10]]);
    const w = planBuy(basket(), 250, prices, false);
    expect(w.legs.map((l) => [l.symbol, l.qty])).toEqual([['AAA', 1], ['BBB', 1], ['CCC', 2]]);
    const tiny = planBuy(basket(), 10, prices, false);
    expect(tiny.legs).toEqual([]);
    expect(tiny.skipped.map((s) => s.reason)).toEqual(['Less than one share', 'Less than one share', 'Less than one share']);
    expect(planBuy(basket(), 333, prices, true).legs[0].qty).toBe(1.665);
  });

  it('sells a fraction, never more than the account holds', () => {
    const b = basket({ holdings: { AAA: { qty: 10, cost: 900 }, BBB: { qty: 7, cost: 350 } } });
    expect(planSell(b, 0.5, prices, { AAA: 10, BBB: 7 }, false).map((l) => [l.symbol, l.qty])).toEqual([['AAA', 5], ['BBB', 3]]);
    // The user sold some AAA outside the basket: only what's left can go.
    expect(planSell(b, 1, prices, { AAA: 4, BBB: 7 }, false).map((l) => [l.symbol, l.qty])).toEqual([['AAA', 4], ['BBB', 7]]);
    expect(basketValue(b, prices, { AAA: 4, BBB: 7 })).toEqual({ value: 750, cost: 360 + 350, unrealized: 40 });
  });

  it('rebalances back to the targets, selling first and dropping removed symbols', () => {
    // Worth 2020: AAA 1500, BBB 500, DDD 20 (no longer in the basket), CCC none.
    const b = basket({ holdings: { AAA: { qty: 15, cost: 1500 }, BBB: { qty: 10, cost: 500 }, DDD: { qty: 2, cost: 20 } } });
    const legs = planRebalance(b, { ...prices, DDD: 10 }, { AAA: 15, BBB: 10, DDD: 2 }, true);
    expect(legs.map((l) => [l.side, l.symbol, +l.qty.toFixed(4)])).toEqual([
      ['sell', 'AAA', 4.9],
      ['sell', 'DDD', 2],
      ['buy', 'BBB', 2.12],
      ['buy', 'CCC', 20.2],
    ]);
  });

  it('books realized P&L at the average cost', () => {
    const { holding, realized } = applyFill({ qty: 10, cost: 1000 }, 'sell', 4, 120);
    expect(holding).toEqual({ qty: 6, cost: 600 });
    expect(realized).toBe(80);
    expect(applyFill(holding, 'sell', 6, 90)).toEqual({ holding: undefined, realized: -60 });
  });
});

describe('trading a basket in the paper account', () => {
  beforeEach(() => {
    const q = (symbol: string, price: number) => ({ symbol, name: symbol, type: 'EQUITY', exchange: '', exchangeName: '', currency: 'USD', price, change: 0, changePercent: 0 });
    useQuoteStore.setState({ quotes: { AAA: q('AAA', 100), BBB: q('BBB', 50), CCC: q('CCC', 20) } });
    usePaper.setState({ baskets: [] });
    usePaper.getState().reset(10_000);
  });

  it('buys and sells every leg and tracks the basket holdings', () => {
    const p = usePaper.getState();
    const id = p.saveBasket({ name: 'Mine', items: basket().items });
    const b = () => usePaper.getState().baskets.find((x) => x.id === id)!;
    const r = p.tradeBasket(id, planBuy(b(), 1000, prices, true).legs);
    expect(r).toMatchObject({ filled: 3, rejected: [], spent: 1000 });
    expect(usePaper.getState().cash).toBe(9000);
    expect(b().holdings.BBB).toEqual({ qty: 6, cost: 300 });
    expect(usePaper.getState().orders.every((o) => o.basket === id)).toBe(true);

    useQuoteStore.setState((s) => ({ quotes: { ...s.quotes, AAA: { ...s.quotes.AAA, price: 110 } } }));
    const pos = Object.fromEntries(Object.values(usePaper.getState().positions).map((x) => [x.symbol, x.qty]));
    usePaper.getState().tradeBasket(id, planSell(b(), 1, { AAA: 110, BBB: 50, CCC: 20 }, pos, true));
    expect(b().holdings).toEqual({});
    expect(b().realized).toBeCloseTo(50, 6);
    expect(usePaper.getState().positions).toEqual({});
  });

  it('reports rejected legs (buying power) without tracking them', () => {
    const p = usePaper.getState();
    p.setConfig({ leverage: 1 });
    const id = p.saveBasket({ name: 'Big', items: basket().items });
    const r = p.tradeBasket(id, [
      { symbol: 'AAA', side: 'buy', qty: 60, price: 100, value: 6000 },
      { symbol: 'BBB', side: 'buy', qty: 100, price: 50, value: 5000 },
    ]);
    expect(r.filled).toBe(1);
    expect(r.rejected).toEqual([{ symbol: 'BBB', reason: 'Insufficient buying power' }]);
    expect(usePaper.getState().baskets[0].holdings.BBB).toBeUndefined();
    p.setConfig({ leverage: 2 });
  });

  it('reconciles basket holdings when a position is manually closed and skips missing prices in planSell', () => {
    const p = usePaper.getState();
    const id = p.saveBasket({ name: 'Reconcile', items: [{ symbol: 'AAA', weight: 100 }] });
    const b = () => usePaper.getState().baskets.find((x) => x.id === id)!;
    p.tradeBasket(id, planBuy(b(), 1000, prices, true).legs);
    expect(b().holdings.AAA).toEqual({ qty: 10, cost: 1000 });
    // planSell skips symbols whose quote is missing
    expect(planSell(b(), 1, { AAA: undefined }, { AAA: 10 }, true)).toEqual([]);
    // Manually close AAA at $120: basket holding must be cleared (no zombie resurrection if re-bought later)
    useQuoteStore.setState((s) => ({ quotes: { ...s.quotes, AAA: { ...s.quotes.AAA, price: 120 } } }));
    usePaper.getState().closePosition('AAA');
    expect(b().holdings.AAA).toBeUndefined();
    expect(b().realized).toBeCloseTo(200, 6);
    // Buying AAA outside the basket later should not resurrect the old basket holding
    usePaper.getState().placeOrder({ symbol: 'AAA', side: 'buy', type: 'market', qty: 10 });
    expect(b().holdings.AAA).toBeUndefined();
  });
});
