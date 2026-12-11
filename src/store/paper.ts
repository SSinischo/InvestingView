import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useEffect } from 'react';
import { uid } from '../lib/format';
import { useQuoteStore, useSubscribe } from '../lib/stream';
import { useToasts } from '../components/ui';
import { CONTRACT_SIZE, expiryTime, intrinsic, isOptionSymbol, parseOcc } from '../../shared/options';
import { applyFill, type Basket, type BasketItem, type Leg } from '../lib/baskets';

/** Shares per unit: option contracts cover 100 shares, everything else trades one-for-one. */
export const contractMultiplier = (symbol: string) => (isOptionSymbol(symbol) ? CONTRACT_SIZE : 1);

export type Side = 'buy' | 'sell';
export type OrderType = 'market' | 'limit' | 'stop' | 'stop_limit';

export interface Order {
  id: string;
  symbol: string;
  side: Side;
  type: OrderType;
  qty: number;
  limitPrice?: number;
  stopPrice?: number;
  stopTriggered?: boolean;
  takeProfit?: number;
  stopLoss?: number;
  oco?: string;
  status: 'open' | 'filled' | 'cancelled' | 'rejected';
  createdAt: number;
  filledAt?: number;
  fillPrice?: number;
  reason?: string;
  /** Id of the basket this order was part of. */
  basket?: string;
}

export interface BasketTradeResult {
  filled: number;
  rejected: { symbol: string; reason: string }[];
  /** Cash spent on buys and received from sells. */
  spent: number;
  received: number;
}

export interface Position {
  symbol: string;
  qty: number; // negative = short
  avgPrice: number;
  realized: number;
  openedAt: number;
}

interface PaperState {
  startingCash: number;
  cash: number;
  commission: number; // per order, flat
  leverage: number;
  positions: Record<string, Position>;
  orders: Order[];
  realized: number;
  equityHistory: { t: number; v: number }[];
  baskets: Basket[];
  updatedAt: number;
  snapshot: () => void;
  placeOrder: (o: Omit<Order, 'id' | 'status' | 'createdAt'>) => Order;
  cancelOrder: (id: string) => void;
  modifyOrder: (id: string, patch: Partial<Pick<Order, 'qty' | 'limitPrice' | 'stopPrice'>>) => void;
  closePosition: (symbol: string) => void;
  reset: (cash?: number) => void;
  setConfig: (patch: Partial<Pick<PaperState, 'commission' | 'leverage'>>) => void;
  /** Create (no id) or update a basket's name and target weights. Returns its id. */
  saveBasket: (b: { id?: string; name: string; items: BasketItem[] }) => string;
  deleteBasket: (id: string) => void;
  /** Place a basket's planned orders at market and track the fills as the basket's holdings. */
  tradeBasket: (id: string, legs: Leg[]) => BasketTradeResult;
  _fill: (orderId: string, price: number) => void;
}

const livePrice = (symbol: string, side?: Side) => {
  const q = useQuoteStore.getState().quotes[symbol];
  if (!q) return undefined;
  // Option spreads are wide, so their bid/ask is used unless it is far from the last trade.
  const tol = isOptionSymbol(symbol) ? 0.5 : 0.02;
  if (side === 'buy' && q.ask && q.ask > 0 && Math.abs(q.ask - q.price) / q.price < tol) return q.ask;
  if (side === 'sell' && q.bid && q.bid > 0 && Math.abs(q.bid - q.price) / q.price < tol) return q.bid;
  return q.price;
};

export function equityOf(s: Pick<PaperState, 'cash' | 'positions'>) {
  let eq = s.cash;
  for (const p of Object.values(s.positions)) eq += p.qty * contractMultiplier(p.symbol) * (livePrice(p.symbol) ?? p.avgPrice);
  return eq;
}

/** Room for new exposure: equity × leverage minus what's already deployed. */
export function buyingPower(s: Pick<PaperState, 'cash' | 'positions' | 'leverage'>) {
  const gross = Object.values(s.positions).reduce((a, p) => a + Math.abs(p.qty) * contractMultiplier(p.symbol) * (livePrice(p.symbol) ?? p.avgPrice), 0);
  return Math.max(0, equityOf(s) * s.leverage - gross);
}

export const usePaper = create<PaperState>()(
  persist(
    (set, get) => ({
      startingCash: 100_000,
      cash: 100_000,
      commission: 0,
      leverage: 2,
      positions: {},
      orders: [],
      realized: 0,
      equityHistory: [],
      baskets: [],
      updatedAt: 0,
      snapshot: () => {
        const s = get();
        const v = equityOf(s);
        const last = s.equityHistory[s.equityHistory.length - 1];
        if (last && Math.abs(last.v - v) < 0.005 && Date.now() - last.t < 3600_000) return;
        set({ equityHistory: [...s.equityHistory, { t: Date.now(), v }].slice(-5000) });
      },
      placeOrder: (o) => {
        const order: Order = { ...o, id: uid(), status: 'open', createdAt: Date.now() };
        const s = get();
        const ref = o.limitPrice ?? o.stopPrice ?? livePrice(o.symbol, o.side) ?? 0;
        // Buying power check for exposure-increasing orders.
        const pos = s.positions[o.symbol];
        const signed = o.side === 'buy' ? o.qty : -o.qty;
        const increasing = !pos || Math.sign(pos.qty) === Math.sign(signed) || Math.abs(signed) > Math.abs(pos.qty);
        if (increasing) {
          const gross = Object.values(s.positions).reduce((a, p) => a + Math.abs(p.qty) * contractMultiplier(p.symbol) * (livePrice(p.symbol) ?? p.avgPrice), 0);
          const bp = equityOf(s) * s.leverage - gross;
          if (o.qty * contractMultiplier(o.symbol) * ref > bp + 1e-6) {
            order.status = 'rejected';
            order.reason = 'Insufficient buying power';
          }
        }
        if (!(o.qty > 0)) {
          order.status = 'rejected';
          order.reason = 'Invalid quantity';
        }
        set((st) => ({ orders: [order, ...st.orders].slice(0, 5000), updatedAt: Date.now() }));
        if (order.status === 'open' && o.type === 'market') {
          const px = livePrice(o.symbol, o.side);
          if (px) get()._fill(order.id, px);
          else
            set((st) => ({
              orders: st.orders.map((x) => (x.id === order.id ? { ...x, status: 'rejected', reason: 'No price available' } : x)),
            }));
        }
        return get().orders.find((x) => x.id === order.id)!;
      },
      cancelOrder: (id) =>
        set((s) => ({ orders: s.orders.map((o) => (o.id === id && o.status === 'open' ? { ...o, status: 'cancelled' } : o)), updatedAt: Date.now() })),
      modifyOrder: (id, patch) =>
        set((s) => ({ orders: s.orders.map((o) => (o.id === id && o.status === 'open' ? { ...o, ...patch } : o)), updatedAt: Date.now() })),
      closePosition: (symbol) => {
        const p = get().positions[symbol];
        if (!p) return;
        get().placeOrder({ symbol, side: p.qty > 0 ? 'sell' : 'buy', type: 'market', qty: Math.abs(p.qty) });
      },
      reset: (cash) =>
        set((s) => ({
          startingCash: cash ?? s.startingCash,
          cash: cash ?? s.startingCash,
          positions: {},
          orders: [],
          realized: 0,
          equityHistory: [{ t: Date.now(), v: cash ?? s.startingCash }],
          // Baskets stay defined but hold nothing in a fresh account.
          baskets: s.baskets.map((b) => ({ ...b, holdings: {}, realized: 0 })),
          updatedAt: Date.now(),
        })),
      setConfig: (patch) => set({ ...patch, updatedAt: Date.now() }),
      saveBasket: ({ id, name, items }) => {
        const bid = id ?? uid();
        set((s) => ({
          baskets: id
            ? s.baskets.map((b) => (b.id === id ? { ...b, name, items } : b))
            : [...s.baskets, { id: bid, name, items, holdings: {}, realized: 0, createdAt: Date.now() }],
          updatedAt: Date.now(),
        }));
        return bid;
      },
      deleteBasket: (id) => set((s) => ({ baskets: s.baskets.filter((b) => b.id !== id), updatedAt: Date.now() })),
      tradeBasket: (id, legs) => {
        const res: BasketTradeResult = { filled: 0, rejected: [], spent: 0, received: 0 };
        if (!get().baskets.some((b) => b.id === id)) return res;
        for (const leg of legs) {
          const o = get().placeOrder({ symbol: leg.symbol, side: leg.side, type: 'market', qty: leg.qty, basket: id });
          if (o.status !== 'filled' || !o.fillPrice) {
            res.rejected.push({ symbol: leg.symbol, reason: o.reason ?? 'Not filled' });
            continue;
          }
          res.filled++;
          if (leg.side === 'buy') res.spent += o.qty * o.fillPrice;
          else res.received += o.qty * o.fillPrice;
          const price = o.fillPrice;
          set((s) => ({
            baskets: s.baskets.map((b) => {
              if (b.id !== id) return b;
              const { holding, realized } = applyFill(b.holdings[leg.symbol], leg.side, o.qty, price);
              const holdings = { ...b.holdings };
              if (holding) holdings[leg.symbol] = holding;
              else delete holdings[leg.symbol];
              return { ...b, holdings, realized: b.realized + realized };
            }),
            updatedAt: Date.now(),
          }));
        }
        return res;
      },
      _fill: (orderId, price) => {
        const s = get();
        const o = s.orders.find((x) => x.id === orderId);
        if (!o || o.status !== 'open') return;
        const signed = o.side === 'buy' ? o.qty : -o.qty;
        const positions = { ...s.positions };
        const pos = positions[o.symbol] ?? { symbol: o.symbol, qty: 0, avgPrice: 0, realized: 0, openedAt: Date.now() };
        let realized = 0;
        let { qty, avgPrice } = pos;
        if (qty === 0 || Math.sign(qty) === Math.sign(signed)) {
          avgPrice = (qty * avgPrice + signed * price) / (qty + signed);
          qty += signed;
        } else {
          const closing = Math.min(Math.abs(signed), Math.abs(qty));
          realized = closing * (price - avgPrice) * Math.sign(qty) * contractMultiplier(o.symbol);
          const newQty = qty + signed;
          if (newQty !== 0 && Math.sign(newQty) !== Math.sign(qty)) avgPrice = price;
          qty = newQty;
        }
        // Fractional fills add up with float noise (0.7071999999999998): keep 8 decimals.
        qty = Math.round(qty * 1e8) / 1e8;
        if (Math.abs(qty) < 1e-9) delete positions[o.symbol];
        else positions[o.symbol] = { ...pos, qty, avgPrice, realized: pos.realized + realized };
        let orders = s.orders.map((x) => (x.id === o.id ? { ...x, status: 'filled' as const, filledAt: Date.now(), fillPrice: price } : x));
        if (o.oco) orders = orders.map((x) => (x.oco === o.oco && x.id !== o.id && x.status === 'open' ? { ...x, status: 'cancelled' as const } : x));
        // Bracket exits must only ever reduce the current position: cancel or shrink them after manual closes.
        const posAfter = positions[o.symbol]?.qty ?? 0;
        orders = orders.map((x) => {
          if (x.status !== 'open' || x.symbol !== o.symbol || !x.oco || x.id === o.id) return x;
          const reduces = (x.side === 'sell' && posAfter > 0) || (x.side === 'buy' && posAfter < 0);
          if (!reduces) return { ...x, status: 'cancelled' as const, reason: 'Position closed' };
          return x.qty > Math.abs(posAfter) ? { ...x, qty: Math.abs(posAfter) } : x;
        });
        // Bracket: create OCO take-profit / stop-loss exits.
        const exits: Order[] = [];
        const group = uid();
        const exitSide: Side = o.side === 'buy' ? 'sell' : 'buy';
        if (o.takeProfit)
          exits.push({ id: uid(), symbol: o.symbol, side: exitSide, type: 'limit', qty: o.qty, limitPrice: o.takeProfit, oco: group, status: 'open', createdAt: Date.now() });
        if (o.stopLoss)
          exits.push({ id: uid(), symbol: o.symbol, side: exitSide, type: 'stop', qty: o.qty, stopPrice: o.stopLoss, oco: group, status: 'open', createdAt: Date.now() });
        set({
          positions,
          orders: [...exits, ...orders],
          cash: s.cash - signed * price * contractMultiplier(o.symbol) - s.commission,
          realized: s.realized + realized - s.commission,
          updatedAt: Date.now(),
        });
        // A basket reports its fills in one summary instead.
        if (!o.basket)
          useToasts.getState().push(
          { title: `Paper order filled`, body: `${o.side.toUpperCase()} ${+o.qty.toFixed(4)} ${o.symbol} @ ${price.toFixed(price < 1 ? 4 : 2)}`, kind: 'success' },
          4000,
        );
        get().snapshot();
      },
    }),
    { name: 'sv-paper', version: 1 },
  ),
);

/** Fills working orders against live prices. Mounted once at the app root. */
export function PaperEngine() {
  const symbols = usePaper((s) => [...new Set([...s.orders.filter((o) => o.status === 'open').map((o) => o.symbol), ...Object.keys(s.positions)])].join(','));
  useSubscribe(symbols ? symbols.split(',') : []);
  useEffect(() => {
    // Record account equity periodically while positions are open.
    const id = setInterval(() => {
      const s = usePaper.getState();
      if (Object.keys(s.positions).length) s.snapshot();
    }, 5 * 60_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    // Settle expired option positions at intrinsic value (the underlying's last price; else the option's own).
    const settle = () => {
      const s = usePaper.getState();
      const quotes = useQuoteStore.getState().quotes;
      for (const p of Object.values(s.positions)) {
        const o = parseOcc(p.symbol);
        if (!o || expiryTime(o.expiry) > Date.now() / 1000) continue;
        const spot = quotes[o.underlying]?.price;
        const px = spot ? intrinsic(o.type, spot, o.strike) : (quotes[p.symbol]?.price ?? 0);
        const order: Order = { id: uid(), symbol: p.symbol, side: p.qty > 0 ? 'sell' : 'buy', type: 'market', qty: Math.abs(p.qty), status: 'open', createdAt: Date.now(), reason: 'Expired' };
        usePaper.setState((st) => ({ orders: [order, ...st.orders] }));
        usePaper.getState()._fill(order.id, px);
      }
    };
    settle();
    const id = setInterval(settle, 60_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    return useQuoteStore.subscribe((state) => {
      const paper = usePaper.getState();
      for (const o of paper.orders) {
        if (o.status !== 'open' || o.type === 'market') continue;
        const q = state.quotes[o.symbol];
        if (!q?.price) continue;
        const p = q.price;
        if (o.type === 'limit') {
          if ((o.side === 'buy' && p <= o.limitPrice!) || (o.side === 'sell' && p >= o.limitPrice!)) paper._fill(o.id, o.side === 'buy' ? Math.min(p, o.limitPrice!) : Math.max(p, o.limitPrice!));
        } else if (o.type === 'stop') {
          if ((o.side === 'buy' && p >= o.stopPrice!) || (o.side === 'sell' && p <= o.stopPrice!)) paper._fill(o.id, p);
        } else if (o.type === 'stop_limit') {
          if (!o.stopTriggered) {
            if ((o.side === 'buy' && p >= o.stopPrice!) || (o.side === 'sell' && p <= o.stopPrice!))
              usePaper.setState((s) => ({ orders: s.orders.map((x) => (x.id === o.id ? { ...x, stopTriggered: true } : x)) }));
          } else if ((o.side === 'buy' && p <= o.limitPrice!) || (o.side === 'sell' && p >= o.limitPrice!)) paper._fill(o.id, o.limitPrice!);
        }
      }
    });
  }, []);
  return null;
}
