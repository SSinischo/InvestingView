// TradingView-style technical analysis summary engine:
// 11 Oscillators + 15 Moving Averages + Pivot Points (Classic, Fibonacci, Camarilla, Woodie).
import type { Bar } from './registry';
import { cci, change, dmi, ema, highest, hma, lowest, rsi, sma, stoch, sum, vwma, wpr } from './ta';

export type SignalAction = 'buy' | 'neutral' | 'sell';
export type RatingLabel = 'Strong sell' | 'Sell' | 'Neutral' | 'Buy' | 'Strong buy';

export interface SignalRow {
  name: string;
  value: number | null;
  action: SignalAction;
}

export interface GroupSummary {
  buy: number;
  neutral: number;
  sell: number;
  score: number; // -1 .. +1
  rating: RatingLabel;
  rows: SignalRow[];
}

export interface PivotLevels {
  method: string;
  s3: number;
  s2: number;
  s1: number;
  p: number;
  r1: number;
  r2: number;
  r3: number;
}

export interface TechnicalsResult {
  summary: Omit<GroupSummary, 'rows'>;
  oscillators: GroupSummary;
  movingAverages: GroupSummary;
  pivots: PivotLevels[];
}

const ok = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

export function scoreToRating(score: number): RatingLabel {
  if (score >= 0.5) return 'Strong buy';
  if (score >= 0.1) return 'Buy';
  if (score <= -0.5) return 'Strong sell';
  if (score <= -0.1) return 'Sell';
  return 'Neutral';
}

function summarize(rows: SignalRow[]): GroupSummary {
  let buy = 0,
    neutral = 0,
    sell = 0;
  for (const r of rows) {
    if (r.value === null) continue;
    if (r.action === 'buy') buy++;
    else if (r.action === 'sell') sell++;
    else neutral++;
  }
  const total = buy + neutral + sell;
  const score = total ? (buy - sell) / total : 0;
  return { buy, neutral, sell, score, rating: scoreToRating(score), rows };
}

function computePivots(bar: Bar | undefined): PivotLevels[] {
  if (!bar) return [];
  const { h, l, c, o } = bar;
  const r = h - l;
  const pClassic = (h + l + c) / 3;
  const pWoodie = (h + l + 2 * o) / 4;
  return [
    {
      method: 'Classic',
      p: pClassic,
      r1: 2 * pClassic - l,
      s1: 2 * pClassic - h,
      r2: pClassic + r,
      s2: pClassic - r,
      r3: h + 2 * (pClassic - l),
      s3: l - 2 * (h - pClassic),
    },
    {
      method: 'Fibonacci',
      p: pClassic,
      r1: pClassic + 0.382 * r,
      s1: pClassic - 0.382 * r,
      r2: pClassic + 0.618 * r,
      s2: pClassic - 0.618 * r,
      r3: pClassic + r,
      s3: pClassic - r,
    },
    {
      method: 'Camarilla',
      p: pClassic,
      r1: c + (r * 1.1) / 12,
      s1: c - (r * 1.1) / 12,
      r2: c + (r * 1.1) / 6,
      s2: c - (r * 1.1) / 6,
      r3: c + (r * 1.1) / 4,
      s3: c - (r * 1.1) / 4,
    },
    {
      method: 'Woodie',
      p: pWoodie,
      r1: 2 * pWoodie - l,
      s1: 2 * pWoodie - h,
      r2: pWoodie + r,
      s2: pWoodie - r,
      r3: h + 2 * (pWoodie - l),
      s3: l - 2 * (h - pWoodie),
    },
  ];
}

export function computeTechnicals(bars: Bar[]): TechnicalsResult {
  const n = bars.length;
  const i = n - 1;
  if (n < 2) {
    const empty = summarize([]);
    return { summary: { buy: 0, neutral: 0, sell: 0, score: 0, rating: 'Neutral' }, oscillators: empty, movingAverages: empty, pivots: [] };
  }

  const h = bars.map((b) => b.h);
  const l = bars.map((b) => b.l);
  const c = bars.map((b) => b.c);
  const v = bars.map((b) => b.v);
  const hl2 = bars.map((b) => (b.h + b.l) / 2);
  const hlc3 = bars.map((b) => (b.h + b.l + b.c) / 3);
  const lastC = c[i];

  // ---------------- Oscillators (11)
  const oscRows: SignalRow[] = [];

  // 1. RSI (14)
  const rsi14 = rsi(c, 14);
  const rVal = rsi14[i],
    rPrev = rsi14[i - 1];
  oscRows.push({
    name: 'Relative Strength Index (14)',
    value: ok(rVal) ? rVal : null,
    action: !ok(rVal) ? 'neutral' : rVal < 30 && ok(rPrev) && rVal > rPrev ? 'buy' : rVal > 70 && ok(rPrev) && rVal < rPrev ? 'sell' : rVal < 30 ? 'buy' : rVal > 70 ? 'sell' : 'neutral',
  });

  // 2. Stochastic %K (14, 3, 3)
  const stochK = sma(stoch(c, h, l, 14), 3);
  const stochD = sma(stochK, 3);
  const sk = stochK[i],
    sd = stochD[i];
  oscRows.push({
    name: 'Stochastic %K (14, 3, 3)',
    value: ok(sk) ? sk : null,
    action: !ok(sk) || !ok(sd) ? 'neutral' : sk < 20 && sk > sd ? 'buy' : sk > 80 && sk < sd ? 'sell' : 'neutral',
  });

  // 3. Commodity Channel Index (20)
  const cci20 = cci(hlc3, 20);
  const cv = cci20[i],
    cp = cci20[i - 1];
  oscRows.push({
    name: 'Commodity Channel Index (20)',
    value: ok(cv) ? cv : null,
    action: !ok(cv) ? 'neutral' : cv < -100 && ok(cp) && cv > cp ? 'buy' : cv > 100 && ok(cp) && cv < cp ? 'sell' : 'neutral',
  });

  // 4. Average Directional Index (14)
  const dmi14 = dmi(h, l, c, 14, 14);
  const adxV = dmi14.adx[i],
    plusV = dmi14.plus[i],
    minusV = dmi14.minus[i];
  oscRows.push({
    name: 'Average Directional Index (14)',
    value: ok(adxV) ? adxV : null,
    action: !ok(adxV) || !ok(plusV) || !ok(minusV) ? 'neutral' : adxV > 20 && plusV > minusV ? 'buy' : adxV > 20 && minusV > plusV ? 'sell' : 'neutral',
  });

  // 5. Awesome Oscillator
  const aoS5 = sma(hl2, 5),
    aoS34 = sma(hl2, 34);
  const ao = aoS5.map((x, k) => x - aoS34[k]);
  const ao0 = ao[i],
    ao1 = ao[i - 1],
    ao2 = ao[i - 2];
  let aoAct: SignalAction = 'neutral';
  if (ok(ao0) && ok(ao1)) {
    const saucerBuy = ok(ao2) && ao0 > 0 && ao1 > 0 && ao0 > ao1 && ao1 < ao2;
    const crossUp = ao0 > 0 && ao1 <= 0;
    const saucerSell = ok(ao2) && ao0 < 0 && ao1 < 0 && ao0 < ao1 && ao1 > ao2;
    const crossDown = ao0 < 0 && ao1 >= 0;
    if (saucerBuy || crossUp) aoAct = 'buy';
    else if (saucerSell || crossDown) aoAct = 'sell';
  }
  oscRows.push({ name: 'Awesome Oscillator', value: ok(ao0) ? ao0 : null, action: aoAct });

  // 6. Momentum (10)
  const mom10 = change(c, 10);
  const mv = mom10[i],
    mp = mom10[i - 1];
  oscRows.push({
    name: 'Momentum (10)',
    value: ok(mv) ? mv : null,
    action: !ok(mv) || !ok(mp) ? 'neutral' : mv > mp ? 'buy' : mv < mp ? 'sell' : 'neutral',
  });

  // 7. MACD Level (12, 26)
  const e26 = ema(c, 26);
  const macdLine = ema(c, 12).map((x, k) => x - e26[k]);
  const macdSig = ema(macdLine, 9);
  const ml = macdLine[i],
    ms = macdSig[i];
  oscRows.push({
    name: 'MACD Level (12, 26)',
    value: ok(ml) ? ml : null,
    action: !ok(ml) || !ok(ms) ? 'neutral' : ml > ms ? 'buy' : ml < ms ? 'sell' : 'neutral',
  });

  // 8. Stochastic RSI Fast (3, 3, 14, 14)
  const srsiRaw = stoch(rsi14, rsi14, rsi14, 14);
  const srsiK = sma(srsiRaw, 3);
  const srsiD = sma(srsiK, 3);
  const srk = srsiK[i],
    srd = srsiD[i];
  oscRows.push({
    name: 'Stochastic RSI Fast (3, 3, 14, 14)',
    value: ok(srk) ? srk : null,
    action: !ok(srk) || !ok(srd) ? 'neutral' : srk < 20 && srk > srd ? 'buy' : srk > 80 && srk < srd ? 'sell' : 'neutral',
  });

  // 9. Williams Percent Range (14)
  const wpr14 = wpr(h, l, c, 14);
  const wv = wpr14[i],
    wp = wpr14[i - 1];
  oscRows.push({
    name: 'Williams Percent Range (14)',
    value: ok(wv) ? wv : null,
    action: !ok(wv) || !ok(wp) ? 'neutral' : wv < -80 && wv > wp ? 'buy' : wv > -20 && wv < wp ? 'sell' : 'neutral',
  });

  // 10. Bull Bear Power (13)
  const e13 = ema(c, 13);
  const bbp = h.map((hi, k) => hi + l[k] - 2 * e13[k]);
  const bbv = bbp[i],
    bbpPrev = bbp[i - 1],
    e13Now = e13[i],
    e13Prev = e13[i - 1];
  let bbpAct: SignalAction = 'neutral';
  if (ok(bbv) && ok(bbpPrev) && ok(e13Now) && ok(e13Prev)) {
    const bull = h[i] - e13Now,
      bear = l[i] - e13Now,
      bullP = h[i - 1] - e13Prev,
      bearP = l[i - 1] - e13Prev;
    if (e13Now > e13Prev && bear < 0 && bear > bearP) bbpAct = 'buy';
    else if (e13Now < e13Prev && bull > 0 && bull < bullP) bbpAct = 'sell';
  }
  oscRows.push({ name: 'Bull Bear Power', value: ok(bbv) ? bbv : null, action: bbpAct });

  // 11. Ultimate Oscillator (7, 14, 28)
  const bp = c.map((x, k) => (k === 0 ? NaN : x - Math.min(l[k], c[k - 1])));
  const tr = h.map((hi, k) => (k === 0 ? NaN : Math.max(hi, c[k - 1]) - Math.min(l[k], c[k - 1])));
  const avg = (len: number) => {
    const a = sum(bp, len),
      b = sum(tr, len);
    return a.map((x, k) => (b[k] ? x / b[k] : NaN));
  };
  const a7 = avg(7),
    a14 = avg(14),
    a28 = avg(28);
  const uo = (100 * (4 * a7[i] + 2 * a14[i] + a28[i])) / 7;
  oscRows.push({
    name: 'Ultimate Oscillator (7, 14, 28)',
    value: ok(uo) ? uo : null,
    action: !ok(uo) ? 'neutral' : uo > 70 ? 'buy' : uo < 30 ? 'sell' : 'neutral',
  });

  // ---------------- Moving Averages (15)
  const maRows: SignalRow[] = [];
  const cmpMa = (name: string, val: number | undefined): SignalRow => ({
    name,
    value: ok(val) ? val : null,
    action: !ok(val) ? 'neutral' : lastC > val ? 'buy' : lastC < val ? 'sell' : 'neutral',
  });
  for (const len of [10, 20, 30, 50, 100, 200]) {
    maRows.push(cmpMa(`Exponential Moving Average (${len})`, ema(c, len)[i]));
    maRows.push(cmpMa(`Simple Moving Average (${len})`, sma(c, len)[i]));
  }
  // Ichimoku Base Line (9, 26, 52, 26)
  const hh26 = highest(h, 26)[i],
    ll26 = lowest(l, 26)[i];
  const kijun = ok(hh26) && ok(ll26) ? (hh26 + ll26) / 2 : NaN;
  maRows.push(cmpMa('Ichimoku Base Line (9, 26, 52, 26)', kijun));
  // VWMA (20)
  const hasVol = v.some((x) => x > 0);
  maRows.push(cmpMa('Volume Weighted Moving Average (20)', hasVol ? vwma(c, v, 20)[i] : NaN));
  // Hull MA (9)
  maRows.push(cmpMa('Hull Moving Average (9)', hma(c, 9)[i]));

  const oscillators = summarize(oscRows);
  const movingAverages = summarize(maRows);
  const buy = oscillators.buy + movingAverages.buy;
  const neutral = oscillators.neutral + movingAverages.neutral;
  const sell = oscillators.sell + movingAverages.sell;
  const total = buy + neutral + sell;
  const score = total ? (buy - sell) / total : 0;

  return {
    summary: { buy, neutral, sell, score, rating: scoreToRating(score) },
    oscillators,
    movingAverages,
    pivots: computePivots(bars[n - 2] ?? bars[i]),
  };
}
