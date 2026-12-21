/**
 * Baskets: a named list of symbols with target weights, bought and sold together like a home-made ETF.
 * The paper account pools positions by symbol, so a basket keeps its own share of each one (qty and cost).
 * These functions only plan orders; the paper store places them.
 */

export interface BasketItem {
  symbol: string;
  /** Target weight in percent; a basket's weights add up to 100. */
  weight: number;
}

export interface BasketHolding {
  qty: number;
  /** What the basket paid for the shares it still holds. */
  cost: number;
}

export interface Basket {
  id: string;
  name: string;
  items: BasketItem[];
  holdings: Record<string, BasketHolding>;
  /** Profit or loss booked by selling basket shares. */
  realized: number;
  createdAt: number;
}

export interface Leg {
  symbol: string;
  side: 'buy' | 'sell';
  qty: number;
  price: number;
  /** qty × price */
  value: number;
}

export type Prices = Record<string, number | undefined>;
/** Account position size by symbol (negative = short). */
export type PositionQty = Record<string, number | undefined>;

const SHARE_STEP = 1e-4;
/** Snap to 4 decimals without float noise (0.1964, not 0.19640000000000002). */
const cleanQty = (q: number) => Number((Math.round(q / SHARE_STEP) * SHARE_STEP).toFixed(4));
const roundQty = (q: number, fractional: boolean) => (fractional ? cleanQty(Math.floor(q / SHARE_STEP + 1e-6) * SHARE_STEP) : Math.floor(q + 1e-9));

export const weightTotal = (items: BasketItem[]) => items.reduce((a, i) => a + (Number.isFinite(i.weight) ? i.weight : 0), 0);
export const weightsValid = (items: BasketItem[]) => items.length > 0 && Math.abs(weightTotal(items) - 100) < 0.011 && items.every((i) => i.weight > 0);

/** Spread `total` over `n` slots in 0.01 steps, the remainder going to the first slots, so they add up exactly. */
function spread(parts: number[], total = 100): number[] {
  const sum = parts.reduce((a, b) => a + b, 0) || 1;
  const cents = parts.map((p) => Math.floor((p / sum) * total * 100));
  let left = Math.round(total * 100) - cents.reduce((a, b) => a + b, 0);
  // Hand the leftover cents to the largest fractional remainders.
  const order = parts.map((p, i) => ({ i, r: (p / sum) * total * 100 - cents[i] })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) cents[order[k].i]++;
  return cents.map((c) => c / 100);
}

export const equalWeights = (symbols: string[]): BasketItem[] => {
  const w = spread(symbols.map(() => 1));
  return symbols.map((symbol, i) => ({ symbol, weight: w[i] }));
};

/** Scale weights so they add up to 100, keeping their proportions. */
export const normalizeWeights = (items: BasketItem[]): BasketItem[] => {
  const w = spread(items.map((i) => Math.max(0, i.weight || 0)));
  return items.map((it, i) => ({ ...it, weight: w[i] }));
};

/** Weights proportional to a value per symbol (e.g. market cap); symbols without one get the smallest weight. */
export const weightsBy = (symbols: string[], value: (s: string) => number | undefined): BasketItem[] => {
  const vals = symbols.map((s) => value(s));
  const min = Math.min(...vals.filter((v): v is number => !!v && v > 0));
  const w = spread(vals.map((v) => (v && v > 0 ? v : Number.isFinite(min) ? min : 1)));
  return symbols.map((symbol, i) => ({ symbol, weight: w[i] }));
};

/** The basket's shares of a symbol it can actually sell: never more than the account still holds long. */
export const heldQty = (b: Basket, symbol: string, positions: PositionQty) => Math.max(0, Math.min(b.holdings[symbol]?.qty ?? 0, positions[symbol] ?? 0));

export function basketValue(b: Basket, prices: Prices, positions: PositionQty) {
  let value = 0,
    cost = 0;
  for (const [s, h] of Object.entries(b.holdings)) {
    const q = heldQty(b, s, positions);
    if (!q) continue;
    value += q * (prices[s] ?? (h.qty ? h.cost / h.qty : 0));
    cost += h.qty ? (h.cost * q) / h.qty : 0;
  }
  return { value, cost, unrealized: value - cost };
}

/** Orders to invest `amount` dollars split by the target weights. */
export function planBuy(b: Basket, amount: number, prices: Prices, fractional: boolean): { legs: Leg[]; skipped: { symbol: string; reason: string }[] } {
  const legs: Leg[] = [];
  const skipped: { symbol: string; reason: string }[] = [];
  for (const it of b.items) {
    const px = prices[it.symbol];
    if (!px) {
      skipped.push({ symbol: it.symbol, reason: 'No price' });
      continue;
    }
    const qty = roundQty((amount * it.weight) / 100 / px, fractional);
    if (qty <= 0) {
      skipped.push({ symbol: it.symbol, reason: fractional ? 'Amount too small' : 'Less than one share' });
      continue;
    }
    legs.push({ symbol: it.symbol, side: 'buy', qty: cleanQty(qty), price: px, value: qty * px });
  }
  return { legs, skipped };
}

/** Orders to sell `fraction` (0–1) of everything the basket holds. Selling all always sells every share. */
export function planSell(b: Basket, fraction: number, prices: Prices, positions: PositionQty, fractional: boolean): Leg[] {
  const legs: Leg[] = [];
  const all = fraction >= 0.9999;
  for (const s of Object.keys(b.holdings)) {
    const held = heldQty(b, s, positions);
    if (!held) continue;
    const px = prices[s];
    if (!px || !(px > 0)) continue;
    const qty = all ? held : Math.min(held, roundQty(held * fraction, fractional || held % 1 !== 0));
    if (qty <= 0) continue;
    legs.push({ symbol: s, side: 'sell', qty: cleanQty(qty), price: px, value: qty * px });
  }
  return legs;
}

/**
 * Orders that bring the holdings back to the target weights at today's value: sells first (they free the cash),
 * including symbols no longer in the basket. Moves under `threshold` percent of the basket's value are skipped.
 */
export function planRebalance(b: Basket, prices: Prices, positions: PositionQty, fractional: boolean, threshold = 0.25): Leg[] {
  const { value } = basketValue(b, prices, positions);
  if (value <= 0) return [];
  const target = new Map(b.items.map((i) => [i.symbol, i.weight]));
  const symbols = [...new Set([...b.items.map((i) => i.symbol), ...Object.keys(b.holdings)])];
  const sells: Leg[] = [];
  const buys: Leg[] = [];
  for (const s of symbols) {
    const px = prices[s];
    if (!px) continue;
    const held = heldQty(b, s, positions);
    const diff = (value * (target.get(s) ?? 0)) / 100 - held * px;
    if (Math.abs(diff) < (value * threshold) / 100 && target.has(s)) continue;
    if (diff < 0) {
      const qty = target.has(s) ? Math.min(held, roundQty(-diff / px, fractional || held % 1 !== 0)) : held;
      if (qty > 0) sells.push({ symbol: s, side: 'sell', qty: cleanQty(qty), price: px, value: qty * px });
    } else {
      const qty = roundQty(diff / px, fractional);
      if (qty > 0) buys.push({ symbol: s, side: 'buy', qty: cleanQty(qty), price: px, value: qty * px });
    }
  }
  return [...sells, ...buys];
}

/** A basket's holdings after one filled leg. Returns the new holding and the P&L the leg realized. */
export function applyFill(h: BasketHolding | undefined, side: 'buy' | 'sell', qty: number, price: number): { holding: BasketHolding | undefined; realized: number } {
  const cur = h ?? { qty: 0, cost: 0 };
  if (side === 'buy') return { holding: { qty: cleanQty(cur.qty + qty), cost: cur.cost + qty * price }, realized: 0 };
  const q = Math.min(qty, cur.qty);
  const portion = cur.qty ? (cur.cost * q) / cur.qty : 0;
  const left = cleanQty(cur.qty - q);
  return { holding: left > 0 ? { qty: left, cost: cur.cost - portion } : undefined, realized: q * price - portion };
}
