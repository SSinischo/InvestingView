// Options math shared by the server and the client: OCC contract symbols, Black–Scholes–Merton pricing and
// greeks, implied volatility, chain statistics and multi-leg strategy analysis. Pure functions, no I/O.
import { tzOffset } from './tz.ts';
import type { OptionContract } from './types.ts';

export type OptionKind = 'call' | 'put';

// ------------------------------------------------------------------ OCC contract symbols

/** Option roots whose underlying is an index with a different Yahoo ticker (SPXW → ^SPX). */
const ROOT_UNDERLYING: Record<string, string> = {
  SPX: '^SPX',
  SPXW: '^SPX',
  SPXPM: '^SPX',
  XSP: '^XSP',
  NDX: '^NDX',
  NDXP: '^NDX',
  XND: '^XND',
  RUT: '^RUT',
  RUTW: '^RUT',
  MRUT: '^RUT',
  VIX: '^VIX',
  VIXW: '^VIX',
  DJX: '^DJX',
  OEX: '^OEX',
  XEO: '^OEX',
  BRKB: 'BRK-B',
};
/** The reverse: the root a chain's contracts use when it differs from the ticker (^SPX → SPX). */
export const underlyingRoot = (underlying: string) => underlying.replace(/^\^/, '').replace(/-/g, '');

export interface OccParts {
  /** Root as written in the contract symbol (SPXW). */
  root: string;
  /** Ticker of the underlying as Yahoo spells it (^SPX). */
  underlying: string;
  /** Expiration date: 00:00 UTC of the expiry day, in seconds (Yahoo's convention). */
  expiry: number;
  type: OptionKind;
  strike: number;
}

const OCC_RE = /^([A-Z][A-Z0-9.]{0,5})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

/** Validate UTC calendar date without silent rollover (e.g. rejects Feb 31). */
function validUtcDay(year: number, month: number, day: number): number | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return ms / 1000;
}

/** Parse an OCC/Yahoo contract symbol such as AAPL261218C00300000. */
export function parseOcc(symbol: string): OccParts | null {
  const m = OCC_RE.exec(symbol.toUpperCase());
  if (!m) return null;
  const [, root, yy, mm, dd, cp, k] = m;
  const expiry = validUtcDay(2000 + +yy, +mm, +dd);
  if (expiry === null) return null;
  return {
    root,
    underlying: ROOT_UNDERLYING[root] ?? root,
    expiry,
    type: cp === 'C' ? 'call' : 'put',
    strike: +k / 1000,
  };
}

export const isOptionSymbol = (symbol: string) => parseOcc(symbol) !== null;

/** Build an OCC symbol. `expiry` is seconds at 00:00 UTC of the expiry day. */
export function occSymbol(root: string, expiry: number, type: OptionKind, strike: number): string {
  const d = new Date(expiry * 1000);
  const p2 = (n: number) => String(n).padStart(2, '0');
  const ymd = p2(d.getUTCFullYear() % 100) + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate());
  return `${root.toUpperCase()}${ymd}${type === 'call' ? 'C' : 'P'}${String(Math.round(strike * 1000)).padStart(8, '0')}`;
}

/** Compact strike: 300 → "300", 72.5 → "72.5". */
export const fmtStrike = (k: number) => (Number.isInteger(k) ? String(k) : String(+k.toFixed(3)));

/** "12/18/26" for an expiry in seconds (UTC date). */
export function fmtExpiryShort(expiry: number) {
  const d = new Date(expiry * 1000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${String(d.getUTCFullYear() % 100).padStart(2, '0')}`;
}

/** "Dec 18, 2026" for an expiry in seconds (UTC date). */
export function fmtExpiryLong(expiry: number, withYear = true) {
  return new Date(expiry * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}

/** Readable contract name: "AAPL 12/18/26 300C". */
export function optionDisplay(p: OccParts) {
  return `${p.root} ${fmtExpiryShort(p.expiry)} ${fmtStrike(p.strike)}${p.type === 'call' ? 'C' : 'P'}`;
}

/** TradingView's spelling (OPRA:AAPL261218C300.0) → OCC, or null. */
export function fromTradingViewOption(text: string): string | null {
  // Already OCC (8-digit strike): keep it, don't read 00300000 as a $300,000 strike.
  const bare = text.trim().toUpperCase().replace(/^OPRA:/, '');
  if (parseOcc(bare)) return bare;
  const m = /^(?:OPRA:)?([A-Z][A-Z0-9.]{0,5})(\d{6})([CP])(\d+(?:\.\d+)?)$/i.exec(text.trim());
  if (!m) return null;
  const d = m[2];
  const expiry = validUtcDay(2000 + +d.slice(0, 2), +d.slice(2, 4), +d.slice(4, 6));
  if (expiry === null) return null;
  return occSymbol(m[1], expiry, m[3].toUpperCase() === 'C' ? 'call' : 'put', +m[4]);
}

// ------------------------------------------------------------------ time

/** Expiry instant (seconds): 4:00 pm New York on the expiry date. */
export function expiryTime(expiry: number) {
  const t = expiry + 16 * 3600;
  return t - tzOffset(t, 'America/New_York');
}

/** Years until expiry from `nowMs` (floored at zero). */
export const yearsTo = (expiry: number, nowMs = Date.now()) => Math.max(0, (expiryTime(expiry) - nowMs / 1000) / (365 * 86400));

/** Calendar days to expiry, rounded up (an option expiring later today is 0 DTE). */
export function daysTo(expiry: number, nowMs = Date.now()) {
  const today = Math.floor((nowMs / 1000 + tzOffset(nowMs / 1000, 'America/New_York')) / 86400) * 86400;
  return Math.max(0, Math.round((expiry - today) / 86400));
}

/** Standard monthly expiration: the third Friday (or the Thursday before it when Friday is a holiday). */
export function isMonthly(expiry: number) {
  const d = new Date(expiry * 1000);
  const day = d.getUTCDate(),
    wd = d.getUTCDay();
  return (wd === 5 && day >= 15 && day <= 21) || (wd === 4 && day >= 14 && day <= 20 && isHolidayFriday(expiry + 86400));
}

/** Gregorian Easter Sunday [month (0-based), day] via the Meeus/Jones/Butcher algorithm. */
function easterDate(year: number): [number, number] {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return [month - 1, day];
}

// US exchange holidays that can land on a third Friday: Good Friday and Juneteenth (June 19 since 2022).
const isHolidayFriday = (t: number) => {
  const d = new Date(t * 1000);
  if (d.getUTCDay() !== 5) return false;
  const y = d.getUTCFullYear();
  if (y >= 2022 && d.getUTCMonth() === 5 && d.getUTCDate() === 19) return true;
  const [em, ed] = easterDate(y);
  const goodFriday = Date.UTC(y, em, ed) / 1000 - 2 * 86400;
  return Math.abs(t - goodFriday) < 43200;
};

// ------------------------------------------------------------------ Black–Scholes–Merton

const SQRT2PI = Math.sqrt(2 * Math.PI);
export const normPdf = (x: number) => Math.exp(-0.5 * x * x) / SQRT2PI;

/** Standard normal CDF via the Numerical Recipes erfc approximation (relative error < 1.2e-7 everywhere). */
export function normCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? 1 - r / 2 : r / 2;
}

export interface Greeks {
  /** ∂V/∂S per share. */
  delta: number;
  /** ∂²V/∂S² per share. */
  gamma: number;
  /** Value change per calendar day. */
  theta: number;
  /** Value change per 1 volatility point (1%). */
  vega: number;
  /** Value change per 1% change in the interest rate. */
  rho: number;
}

export interface BsInput {
  type: OptionKind;
  spot: number;
  strike: number;
  /** Years to expiry. */
  t: number;
  /** Continuously-compounded risk-free rate (0.04 = 4%). */
  r: number;
  /** Continuous dividend yield. */
  q: number;
  /** Volatility (0.25 = 25%). */
  vol: number;
}

export const intrinsic = (type: OptionKind, spot: number, strike: number) => Math.max(0, type === 'call' ? spot - strike : strike - spot);

/** European option value (Black–Scholes–Merton). Expired or zero-vol options are worth their discounted intrinsic. */
export function bsPrice({ type, spot, strike, t, r, q, vol }: BsInput): number {
  if (!(spot > 0) || !(strike > 0)) return type === 'call' ? Math.max(0, spot) : Math.max(0, strike - Math.max(0, spot));
  if (t <= 0 || vol <= 0) {
    const fwd = spot * Math.exp(-q * Math.max(t, 0)),
      disc = strike * Math.exp(-r * Math.max(t, 0));
    return Math.max(0, type === 'call' ? fwd - disc : disc - fwd);
  }
  const sq = vol * Math.sqrt(t);
  const d1 = (Math.log(spot / strike) + (r - q + (vol * vol) / 2) * t) / sq;
  const d2 = d1 - sq;
  const eq = Math.exp(-q * t),
    er = Math.exp(-r * t);
  return type === 'call' ? spot * eq * normCdf(d1) - strike * er * normCdf(d2) : strike * er * normCdf(-d2) - spot * eq * normCdf(-d1);
}

export function bsGreeks({ type, spot, strike, t, r, q, vol }: BsInput): Greeks {
  if (!(spot > 0 && strike > 0) || t <= 0 || vol <= 0) {
    const itm = type === 'call' ? spot > strike : spot < strike;
    return { delta: itm ? (type === 'call' ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
  }
  const st = Math.sqrt(t);
  const sq = vol * st;
  const d1 = (Math.log(spot / strike) + (r - q + (vol * vol) / 2) * t) / sq;
  const d2 = d1 - sq;
  const eq = Math.exp(-q * t),
    er = Math.exp(-r * t);
  const pd1 = normPdf(d1);
  const gamma = (eq * pd1) / (spot * sq);
  const vega = (spot * eq * pd1 * st) / 100;
  const common = (-spot * eq * pd1 * vol) / (2 * st);
  if (type === 'call') {
    return {
      delta: eq * normCdf(d1),
      gamma,
      theta: (common - r * strike * er * normCdf(d2) + q * spot * eq * normCdf(d1)) / 365,
      vega,
      rho: (strike * t * er * normCdf(d2)) / 100,
    };
  }
  return {
    delta: -eq * normCdf(-d1),
    gamma,
    theta: (common + r * strike * er * normCdf(-d2) - q * spot * eq * normCdf(-d1)) / 365,
    vega,
    rho: (-strike * t * er * normCdf(-d2)) / 100,
  };
}

/** Risk-neutral probability of finishing in the money, N(d2). */
export function probItm({ type, spot, strike, t, r, q, vol }: BsInput): number {
  if (t <= 0 || vol <= 0) return intrinsic(type, spot, strike) > 0 ? 1 : 0;
  const d2 = (Math.log(spot / strike) + (r - q - (vol * vol) / 2) * t) / (vol * Math.sqrt(t));
  return type === 'call' ? normCdf(d2) : normCdf(-d2);
}

/**
 * Implied volatility that reproduces `price` (bisection on [0.1%, 800%], monotone in vol). Undefined when the price
 * is below the no-arbitrage floor or above the ceiling, which happens with stale last prices or wide quotes.
 */
export function impliedVol(type: OptionKind, price: number, spot: number, strike: number, t: number, r: number, q: number): number | undefined {
  if (!(price > 0 && spot > 0 && strike > 0 && t > 0)) return undefined;
  const base = { type, spot, strike, t, r, q };
  let lo = 0.001,
    hi = 8;
  const pLo = bsPrice({ ...base, vol: lo }),
    pHi = bsPrice({ ...base, vol: hi });
  if (price <= pLo + 1e-9 || price >= pHi) return undefined;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (bsPrice({ ...base, vol: mid }) > price) hi = mid;
    else lo = mid;
    if (hi - lo < 1e-6) break;
  }
  return (lo + hi) / 2;
}

// ------------------------------------------------------------------ chain enrichment

/** Mid of a two-sided quote, else the last trade. */
export function midPrice(c: Pick<OptionContract, 'bid' | 'ask' | 'last'>): number | undefined {
  if (c.bid && c.ask && c.bid > 0 && c.ask >= c.bid) return (c.bid + c.ask) / 2;
  if (c.last && c.last > 0) return c.last;
  if (c.ask && c.ask > 0) return c.ask / 2;
  return undefined;
}

export interface MarketEnv {
  spot: number;
  r: number;
  q: number;
  nowMs?: number;
}

export interface EnrichedContract extends OptionContract {
  mid?: number;
  /** Volatility used for greeks: solved from the mid price, else the feed's IV. */
  vol?: number;
  greeks?: Greeks;
  intrinsic: number;
  extrinsic?: number;
  breakeven?: number;
  /** Underlying move needed to reach breakeven at expiry, in %. */
  breakevenPct?: number;
  probItm?: number;
  /** Elasticity: % change in option value per 1% move in the underlying. */
  leverage?: number;
  spread?: number;
  spreadPct?: number;
  /** Smoothed-surface theoretical value (filled by `addTheo`). */
  theo?: number;
  dte: number;
}

export function enrichContract(c: OptionContract, env: MarketEnv): EnrichedContract {
  const { spot, r, q } = env;
  const t = yearsTo(c.expiration, env.nowMs);
  const mid = midPrice(c);
  const intr = intrinsic(c.type, spot, c.strike);
  let vol = mid !== undefined && t > 0 ? impliedVol(c.type, mid, spot, c.strike, t, r, q) : undefined;
  if (vol === undefined && c.iv && c.iv > 0.01 && c.iv < 8) vol = c.iv;
  const input: BsInput = { type: c.type, spot, strike: c.strike, t, r, q, vol: vol ?? 0 };
  const greeks = vol !== undefined ? bsGreeks(input) : undefined;
  const breakeven = mid !== undefined ? (c.type === 'call' ? c.strike + mid : c.strike - mid) : undefined;
  const spread = c.bid !== undefined && c.ask !== undefined && c.ask > 0 && c.bid > 0 ? c.ask - c.bid : undefined;
  return {
    ...c,
    mid,
    vol,
    greeks,
    intrinsic: intr,
    extrinsic: mid !== undefined ? Math.max(0, mid - intr) : undefined,
    breakeven,
    breakevenPct: breakeven !== undefined && spot > 0 ? ((breakeven - spot) / spot) * 100 : undefined,
    probItm: vol !== undefined ? probItm(input) : undefined,
    leverage: greeks && mid ? (greeks.delta * spot) / mid : undefined,
    spread,
    spreadPct: spread !== undefined && mid ? (spread / mid) * 100 : undefined,
    dte: daysTo(c.expiration, env.nowMs),
  };
}

/**
 * Theoretical values from a smoothed volatility smile: out-of-the-money IVs (puts below spot, calls above), median
 * of each strike and its neighbours. Comparing mid to theo shows which contracts are rich or cheap against the curve.
 */
export function addTheo(calls: EnrichedContract[], puts: EnrichedContract[], env: MarketEnv) {
  const byStrike = new Map<number, number>();
  for (const c of calls) if (c.strike >= env.spot && c.vol) byStrike.set(c.strike, c.vol);
  for (const p of puts) if (p.strike < env.spot && p.vol) byStrike.set(p.strike, p.vol);
  // Fill the side that has no OTM IV from the other type, so every strike has a smile value.
  for (const c of [...calls, ...puts]) if (!byStrike.has(c.strike) && c.vol) byStrike.set(c.strike, c.vol);
  const strikes = [...byStrike.keys()].sort((a, b) => a - b);
  const smooth = new Map<number, number>();
  strikes.forEach((k, i) => {
    const w = strikes.slice(Math.max(0, i - 1), i + 2).map((s) => byStrike.get(s)!).sort((a, b) => a - b);
    smooth.set(k, w[Math.floor(w.length / 2)]);
  });
  for (const c of [...calls, ...puts]) {
    const v = smooth.get(c.strike);
    if (v) c.theo = bsPrice({ type: c.type, spot: env.spot, strike: c.strike, t: yearsTo(c.expiration, env.nowMs), r: env.r, q: env.q, vol: v });
  }
}

/** Strike at which option holders' total payout is smallest (by open interest). */
export function maxPain(calls: Pick<OptionContract, 'strike' | 'oi'>[], puts: Pick<OptionContract, 'strike' | 'oi'>[]): number | undefined {
  const strikes = [...new Set([...calls, ...puts].map((c) => c.strike))].sort((a, b) => a - b);
  if (!strikes.length || ![...calls, ...puts].some((c) => (c.oi ?? 0) > 0)) return undefined;
  let best: number | undefined,
    bestPay = Infinity;
  for (const s of strikes) {
    let pay = 0;
    for (const c of calls) if (s > c.strike) pay += (s - c.strike) * (c.oi ?? 0);
    for (const p of puts) if (s < p.strike) pay += (p.strike - s) * (p.oi ?? 0);
    if (pay < bestPay) {
      bestPay = pay;
      best = s;
    }
  }
  return best;
}

/** Strike closest to spot. */
export function atmStrike(strikes: number[], spot: number): number | undefined {
  let best: number | undefined;
  for (const k of strikes) if (best === undefined || Math.abs(k - spot) < Math.abs(best - spot)) best = k;
  return best;
}

export interface ExpiryStats {
  atmStrike?: number;
  atmIv?: number;
  straddle?: number;
  callVolume: number;
  putVolume: number;
  callOI: number;
  putOI: number;
  maxPain?: number;
  contracts: number;
}

/** Summary of one expiration: ATM IV and straddle, volumes, open interest and max pain. */
export function expiryStats(calls: OptionContract[], puts: OptionContract[], env: MarketEnv): ExpiryStats {
  const sum = (l: OptionContract[], k: 'volume' | 'oi') => l.reduce((a, c) => a + (c[k] ?? 0), 0);
  const strikes = [...new Set([...calls, ...puts].map((c) => c.strike))];
  const k = atmStrike(strikes, env.spot);
  const c = calls.find((x) => x.strike === k),
    p = puts.find((x) => x.strike === k);
  const ec = c && enrichContract(c, env),
    ep = p && enrichContract(p, env);
  const ivs = [ec?.vol, ep?.vol].filter((v): v is number => v !== undefined);
  return {
    atmStrike: k,
    atmIv: ivs.length ? ivs.reduce((a, b) => a + b, 0) / ivs.length : undefined,
    straddle: ec?.mid !== undefined && ep?.mid !== undefined ? ec.mid + ep.mid : undefined,
    callVolume: sum(calls, 'volume'),
    putVolume: sum(puts, 'volume'),
    callOI: sum(calls, 'oi'),
    putOI: sum(puts, 'oi'),
    maxPain: maxPain(calls, puts),
    contracts: calls.length + puts.length,
  };
}

/** Annualised close-to-close volatility of the last `window` returns ending at index `end` (inclusive). */
export function historicalVol(closes: number[], window: number, end = closes.length - 1): number | undefined {
  if (end - window < 0) return undefined;
  const rets: number[] = [];
  for (let i = end - window + 1; i <= end; i++) if (closes[i] > 0 && closes[i - 1] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
  if (rets.length < Math.max(2, window * 0.8)) return undefined;
  const m = rets.reduce((a, b) => a + b, 0) / rets.length;
  const v = rets.reduce((a, b) => a + (b - m) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(v * 252);
}

// ------------------------------------------------------------------ strategies

export interface Leg {
  kind: OptionKind | 'stock';
  /** Signed: contracts for options (×100 shares), shares for stock. Negative = short. */
  qty: number;
  strike?: number;
  /** Expiry (seconds, 00:00 UTC of the expiry day) for options. */
  expiry?: number;
  /** Entry price per share. */
  price: number;
  /** Volatility used to value the leg before expiry. */
  vol?: number;
}

export const CONTRACT_SIZE = 100;
const legMult = (l: Leg) => (l.kind === 'stock' ? 1 : CONTRACT_SIZE);

export interface ScenarioEnv {
  r: number;
  q: number;
  /** Relative IV change: 0.2 = every leg's IV × 1.2. */
  ivShift?: number;
}

/** Value per share of one leg when the underlying is `spot` at time `atSec`. */
export function legValue(l: Leg, spot: number, atSec: number, env: ScenarioEnv): number {
  if (l.kind === 'stock') return spot;
  const t = Math.max(0, (expiryTime(l.expiry ?? 0) - atSec) / (365 * 86400));
  if (t <= 0) return intrinsic(l.kind, spot, l.strike ?? 0);
  const vol = Math.max(0.001, (l.vol ?? 0.3) * (1 + (env.ivShift ?? 0)));
  return bsPrice({ type: l.kind, spot, strike: l.strike ?? 0, t, r: env.r, q: env.q, vol });
}

/** Strategy P&L in dollars at underlying `spot` and time `atSec`. */
export function strategyPnl(legs: Leg[], spot: number, atSec: number, env: ScenarioEnv): number {
  let pnl = 0;
  for (const l of legs) pnl += l.qty * legMult(l) * (legValue(l, spot, atSec, env) - l.price);
  return pnl;
}

/** Position greeks in dollars-per-unit terms: delta in share equivalents, theta/vega/rho in $. */
export function strategyGreeks(legs: Leg[], spot: number, atSec: number, env: ScenarioEnv): Greeks {
  const g: Greeks = { delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
  for (const l of legs) {
    if (l.kind === 'stock') {
      g.delta += l.qty;
      continue;
    }
    const t = Math.max(0, (expiryTime(l.expiry ?? 0) - atSec) / (365 * 86400));
    const vol = Math.max(0.001, (l.vol ?? 0.3) * (1 + (env.ivShift ?? 0)));
    const x = bsGreeks({ type: l.kind, spot, strike: l.strike ?? 0, t, r: env.r, q: env.q, vol });
    const m = l.qty * CONTRACT_SIZE;
    g.delta += x.delta * m;
    g.gamma += x.gamma * m;
    g.theta += x.theta * m;
    g.vega += x.vega * m;
    g.rho += x.rho * m;
  }
  return g;
}

/** Net premium: positive = debit paid, negative = credit received. */
export const netCost = (legs: Leg[]) => legs.reduce((a, l) => a + l.qty * legMult(l) * l.price, 0);

export interface StrategyAnalysis {
  /** Evaluation instant: the first option expiry (seconds). */
  at: number;
  cost: number;
  maxProfit: number; // Infinity when unlimited
  maxLoss: number; // -Infinity when unlimited
  breakevens: number[];
  /** Probability the strategy is profitable at `at`, under a lognormal with `vol`. */
  pop: number;
  expectedValue: number;
  /** One-standard-deviation move of the underlying by `at`. */
  sigmaMove: number;
}

/** Lognormal CDF of the underlying at horizon `t` years. */
function lognormalCdf(x: number, spot: number, t: number, vol: number, r: number, q: number) {
  if (x <= 0) return 0;
  if (t <= 0 || vol <= 0) return x >= spot ? 1 : 0;
  const mu = Math.log(spot) + (r - q - (vol * vol) / 2) * t;
  return normCdf((Math.log(x) - mu) / (vol * Math.sqrt(t)));
}

/**
 * Analyse a strategy at its first option expiry (later legs valued with Black–Scholes): net cost, max profit and
 * loss (unlimited when P&L keeps sloping at the far end), breakevens, probability of profit and expected value.
 */
export function analyzeStrategy(legs: Leg[], spot: number, env: ScenarioEnv & { vol: number; nowMs?: number }): StrategyAnalysis {
  const nowSec = (env.nowMs ?? Date.now()) / 1000;
  const expiries = legs.filter((l) => l.kind !== 'stock' && l.expiry).map((l) => expiryTime(l.expiry!));
  const at = expiries.length ? Math.min(...expiries) : nowSec + 30 * 86400;
  const t = Math.max(0, (at - nowSec) / (365 * 86400));
  const strikes = legs.map((l) => l.strike).filter((k): k is number => !!k);
  const hi = Math.max(spot * 4, ...strikes.map((k) => k * 2));
  // Grid: dense near the money, every strike included exactly so kinks are captured.
  const N = 1600;
  const xs = new Set<number>([0, ...strikes, hi]);
  for (let i = 1; i < N; i++) xs.add((hi * i) / N);
  for (let i = -200; i <= 200; i++) xs.add(Math.max(0, spot * (1 + i / 400)));
  const grid = [...xs].sort((a, b) => a - b);
  const pnl = grid.map((x) => strategyPnl(legs, x, at, env));
  let maxP = -Infinity,
    maxL = Infinity;
  for (const p of pnl) {
    if (p > maxP) maxP = p;
    if (p < maxL) maxL = p;
  }
  // Slope beyond the grid: compare the last two points (per $ of underlying).
  const n = grid.length;
  if (n >= 2) {
    const slope = (pnl[n - 1] - pnl[n - 2]) / (grid[n - 1] - grid[n - 2]);
    if (slope > 0.5) maxP = Infinity;
    if (slope < -0.5) maxL = -Infinity;
  }
  // Breakevens: where the sign of P&L flips, skipping over grid points that sit exactly on zero.
  const breakevens: number[] = [];
  const sign = (p: number) => (Math.abs(p) < 1e-7 ? 0 : p > 0 ? 1 : -1);
  let lastSign = 0,
    lastIdx = -1;
  for (let i = 0; i < n; i++) {
    const s = sign(pnl[i]);
    if (s === 0) continue;
    if (lastSign !== 0 && s !== lastSign) {
      const x =
        i - lastIdx > 1
          ? grid[lastIdx + 1]
          : grid[lastIdx] + ((0 - pnl[lastIdx]) / (pnl[i] - pnl[lastIdx])) * (grid[i] - grid[lastIdx]);
      if (x > 0) breakevens.push(x);
    }
    lastSign = s;
    lastIdx = i;
  }
  let pop = 0,
    ev = 0;
  let prev = 0;
  for (let i = 1; i < n; i++) {
    const c = lognormalCdf(grid[i], spot, t, env.vol, env.r, env.q);
    const pr = c - prev;
    const mid = (pnl[i - 1] + pnl[i]) / 2;
    if (mid > 0) pop += pr;
    ev += pr * mid;
    prev = c;
  }
  const tail = 1 - prev;
  if (pnl[n - 1] > 0) pop += tail;
  ev += tail * pnl[n - 1];
  return {
    at,
    cost: netCost(legs),
    maxProfit: maxP,
    maxLoss: maxL,
    breakevens,
    pop: Math.min(1, Math.max(0, pop)),
    expectedValue: ev,
    sigmaMove: spot * env.vol * Math.sqrt(t),
  };
}

// ------------------------------------------------------------------ preset strategies

export type Outlook = 'bullish' | 'bearish' | 'neutral' | 'volatile';

export interface PresetLeg {
  kind: OptionKind | 'stock';
  /** +1 buy, −1 sell. */
  side: 1 | -1;
  ratio?: number;
  /** Strike offset from at-the-money in "widths" (each about 2.5% of spot). */
  offset?: number;
  /** 0 = chosen expiry, 1 = the next one after it (calendars and diagonals). */
  far?: boolean;
}

export interface Preset {
  id: string;
  name: string;
  outlook: Outlook;
  legs: PresetLeg[];
  hint: string;
}

const C = (side: 1 | -1, offset = 0, ratio = 1, far = false): PresetLeg => ({ kind: 'call', side, offset, ratio, far });
const P = (side: 1 | -1, offset = 0, ratio = 1, far = false): PresetLeg => ({ kind: 'put', side, offset, ratio, far });
const S = (side: 1 | -1): PresetLeg => ({ kind: 'stock', side, ratio: 100 });

export const PRESETS: Preset[] = [
  { id: 'long-call', name: 'Long call', outlook: 'bullish', legs: [C(1)], hint: 'Unlimited upside, risk limited to the premium.' },
  { id: 'short-put', name: 'Short put', outlook: 'bullish', legs: [P(-1, -1)], hint: 'Collect premium; obligated to buy below the strike.' },
  { id: 'bull-call', name: 'Bull call spread', outlook: 'bullish', legs: [C(1), C(-1, 1)], hint: 'Debit spread: cheaper than a call, capped upside.' },
  { id: 'bull-put', name: 'Bull put spread', outlook: 'bullish', legs: [P(-1), P(1, -1)], hint: 'Credit spread that profits if the price holds above the short put.' },
  { id: 'covered-call', name: 'Covered call', outlook: 'bullish', legs: [S(1), C(-1, 1)], hint: 'Own 100 shares and sell an OTM call for income.' },
  { id: 'risk-reversal', name: 'Risk reversal', outlook: 'bullish', legs: [P(-1, -1), C(1, 1)], hint: 'Sell a put to finance a call.' },
  { id: 'call-backspread', name: 'Call ratio backspread', outlook: 'bullish', legs: [C(-1), C(1, 1, 2)], hint: 'Sell one call, buy two higher: big upside, small credit or debit.' },
  { id: 'synthetic-long', name: 'Synthetic long', outlook: 'bullish', legs: [C(1), P(-1)], hint: 'Behaves like 100 shares for little capital.' },
  { id: 'long-put', name: 'Long put', outlook: 'bearish', legs: [P(1)], hint: 'Profits as the price falls, risk limited to the premium.' },
  { id: 'short-call', name: 'Short call', outlook: 'bearish', legs: [C(-1, 1)], hint: 'Collect premium; unlimited risk above the strike.' },
  { id: 'bear-put', name: 'Bear put spread', outlook: 'bearish', legs: [P(1), P(-1, -1)], hint: 'Debit spread: cheaper than a put, capped profit.' },
  { id: 'bear-call', name: 'Bear call spread', outlook: 'bearish', legs: [C(-1), C(1, 1)], hint: 'Credit spread that profits if the price stays below the short call.' },
  { id: 'put-backspread', name: 'Put ratio backspread', outlook: 'bearish', legs: [P(-1), P(1, -1, 2)], hint: 'Sell one put, buy two lower: large downside payoff.' },
  { id: 'protective-put', name: 'Protective put', outlook: 'bullish', legs: [S(1), P(1, -1)], hint: 'Shares insured below the put strike.' },
  { id: 'collar', name: 'Collar', outlook: 'neutral', legs: [S(1), P(1, -1), C(-1, 1)], hint: 'Shares hedged with a put paid for by a call.' },
  { id: 'synthetic-short', name: 'Synthetic short', outlook: 'bearish', legs: [C(-1), P(1)], hint: 'Behaves like shorting 100 shares.' },
  { id: 'short-straddle', name: 'Short straddle', outlook: 'neutral', legs: [C(-1), P(-1)], hint: 'Maximum premium at the money; unlimited risk both ways.' },
  { id: 'short-strangle', name: 'Short strangle', outlook: 'neutral', legs: [C(-1, 1), P(-1, -1)], hint: 'Profits inside a range; unlimited risk outside.' },
  { id: 'iron-condor', name: 'Iron condor', outlook: 'neutral', legs: [P(1, -2), P(-1, -1), C(-1, 1), C(1, 2)], hint: 'Defined-risk range trade: two credit spreads.' },
  { id: 'iron-butterfly', name: 'Iron butterfly', outlook: 'neutral', legs: [P(1, -1), P(-1), C(-1), C(1, 1)], hint: 'Short straddle with wings: defined risk.' },
  { id: 'call-butterfly', name: 'Long call butterfly', outlook: 'neutral', legs: [C(1, -1), C(-1, 0, 2), C(1, 1)], hint: 'Cheap bet on pinning the middle strike.' },
  { id: 'put-butterfly', name: 'Long put butterfly', outlook: 'neutral', legs: [P(1, 1), P(-1, 0, 2), P(1, -1)], hint: 'Put version of the butterfly.' },
  { id: 'call-calendar', name: 'Call calendar', outlook: 'neutral', legs: [C(-1), C(1, 0, 1, true)], hint: 'Sell near-term time value, own longer-dated.' },
  { id: 'put-calendar', name: 'Put calendar', outlook: 'neutral', legs: [P(-1), P(1, 0, 1, true)], hint: 'Put version of the calendar.' },
  { id: 'call-diagonal', name: 'Call diagonal', outlook: 'bullish', legs: [C(-1, 1), C(1, 0, 1, true)], hint: 'Calendar with a higher short strike: mildly bullish.' },
  { id: 'jade-lizard', name: 'Jade lizard', outlook: 'neutral', legs: [P(-1, -1), C(-1, 1), C(1, 2)], hint: 'Short put plus a bear call spread: no upside risk if the credit exceeds the spread width.' },
  { id: 'long-straddle', name: 'Long straddle', outlook: 'volatile', legs: [C(1), P(1)], hint: 'Profits from a big move either way.' },
  { id: 'long-strangle', name: 'Long strangle', outlook: 'volatile', legs: [C(1, 1), P(1, -1)], hint: 'Cheaper straddle that needs a bigger move.' },
  { id: 'reverse-condor', name: 'Reverse iron condor', outlook: 'volatile', legs: [P(-1, -2), P(1, -1), C(1, 1), C(-1, 2)], hint: 'Defined-risk breakout trade.' },
  { id: 'strap', name: 'Strap', outlook: 'volatile', legs: [C(1, 0, 2), P(1)], hint: 'Straddle tilted to the upside.' },
  { id: 'strip', name: 'Strip', outlook: 'volatile', legs: [C(1), P(1, 0, 2)], hint: 'Straddle tilted to the downside.' },
];

/** Number of strike steps that makes one preset "width" (about 2.5% of spot). */
export function presetWidth(strikes: number[], spot: number) {
  const atm = atmStrike(strikes, spot);
  const i = strikes.indexOf(atm ?? NaN);
  const step = i >= 0 ? (strikes[i + 1] ?? strikes[i]) - (strikes[i - 1] ?? strikes[i]) : 0;
  const unit = step > 0 ? step / (strikes[i + 1] !== undefined && strikes[i - 1] !== undefined ? 2 : 1) : spot * 0.025;
  return Math.max(1, Math.round((spot * 0.025) / unit));
}

/** Pick the strike `offset` widths from the money in a sorted strike list. */
export function strikeAt(strikes: number[], spot: number, offset: number, width: number): number {
  const atm = atmStrike(strikes, spot) ?? spot;
  const i = strikes.indexOf(atm);
  const j = Math.min(strikes.length - 1, Math.max(0, i + Math.round(offset * width)));
  return strikes[j] ?? atm;
}
