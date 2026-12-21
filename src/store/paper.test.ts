import { describe, expect, it } from 'vitest';
import { localDateUtc, tzOffset } from '../../shared/tz';
import { usePaper } from './paper';
import { useQuoteStore } from '../lib/stream';

describe('paper trading brackets', () => {
  it('cancels bracket exits when the position is closed manually', () => {
    useQuoteStore.setState({ quotes: { TEST: { symbol: 'TEST', name: 'Test', type: 'EQUITY', exchange: '', exchangeName: '', currency: 'USD', price: 100, change: 0, changePercent: 0 } } });
    const p = usePaper.getState();
    p.reset(100_000);
    p.placeOrder({ symbol: 'TEST', side: 'buy', type: 'market', qty: 10, takeProfit: 120, stopLoss: 90 });
    expect(usePaper.getState().positions.TEST.qty).toBe(10);
    expect(usePaper.getState().orders.filter((o) => o.status === 'open')).toHaveLength(2);

    usePaper.getState().closePosition('TEST');
    const s = usePaper.getState();
    expect(s.positions.TEST).toBeUndefined();
    expect(s.orders.filter((o) => o.status === 'open')).toHaveLength(0);
  });

  it('shrinks exits after a partial close', () => {
    const p = usePaper.getState();
    p.reset(100_000);
    p.placeOrder({ symbol: 'TEST', side: 'buy', type: 'market', qty: 10, takeProfit: 120, stopLoss: 90 });
    usePaper.getState().placeOrder({ symbol: 'TEST', side: 'sell', type: 'market', qty: 4 });
    const open = usePaper.getState().orders.filter((o) => o.status === 'open');
    expect(open.map((o) => o.qty)).toEqual([6, 6]);
  });

  it('validates invalid order prices, fractional options, and modifyOrder buying power', () => {
    const p = usePaper.getState();
    p.reset(100_000);
    const badLim = p.placeOrder({ symbol: 'TEST', side: 'buy', type: 'limit', qty: 5, limitPrice: 0 });
    expect(badLim.status).toBe('rejected');
    const fracOpt = p.placeOrder({ symbol: 'AAPL261218C00200000', side: 'buy', type: 'limit', qty: 1.5, limitPrice: 5 });
    expect(fracOpt.status).toBe('rejected');
    const ok = p.placeOrder({ symbol: 'TEST', side: 'buy', type: 'limit', qty: 5, limitPrice: 95 });
    expect(ok.status).toBe('open');
    usePaper.getState().modifyOrder(ok.id, { qty: -10 });
    expect(usePaper.getState().orders.find((o) => o.id === ok.id)?.qty).toBe(5);
    // Reject modifying into an unfunded size (buying power = $200k at 2x)
    usePaper.getState().modifyOrder(ok.id, { qty: 10_000 });
    expect(usePaper.getState().orders.find((o) => o.id === ok.id)?.qty).toBe(5);
  });

  it('does not attach wrong-side bracket exits when reducing an existing position', () => {
    const p = usePaper.getState();
    p.reset(100_000);
    p.placeOrder({ symbol: 'TEST', side: 'buy', type: 'market', qty: 10 });
    // Partially reduce long with a sell that accidentally carries TP/SL: remaining position is still long (+5), so no exit should be spawned
    usePaper.getState().placeOrder({ symbol: 'TEST', side: 'sell', type: 'market', qty: 5, takeProfit: 80, stopLoss: 110 });
    expect(usePaper.getState().positions.TEST.qty).toBe(5);
    expect(usePaper.getState().orders.filter((o) => o.status === 'open')).toHaveLength(0);
  });
});

describe('timezone date normalization', () => {
  it('uses the DST offset at each bar, not the current one', () => {
    // FX daily bar stamped at London midnight during BST (23:00 UTC the previous day).
    const summerBar = Date.UTC(2026, 6, 14, 23, 0) / 1000;
    expect(tzOffset(summerBar, 'Europe/London')).toBe(3600);
    expect(localDateUtc(summerBar, 'Europe/London', 0)).toBe(Date.UTC(2026, 6, 15) / 1000);
    // Winter bar at UTC midnight stays on the same date.
    const winterBar = Date.UTC(2026, 11, 9, 0, 0) / 1000;
    expect(localDateUtc(winterBar, 'Europe/London', 0)).toBe(Date.UTC(2026, 11, 9) / 1000);
  });
});
