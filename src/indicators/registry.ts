import * as ta from './ta';
import type { Arr } from './ta';
import { spanMa, type SpanUnit } from './spanMa';
import { tzOffset } from '../../shared/tz';

export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface Ctx {
  n: number;
  t: Arr;
  o: Arr;
  h: Arr;
  l: Arr;
  c: Arr;
  v: Arr;
  src: (name: string) => Arr;
  /** Period key for anchoring (session/week/month) in exchange-local time. */
  periodKey: (i: number, period: 'D' | 'W' | 'M' | 'Q' | 'Y') => number;
  intervalSec: number;
  intraday: boolean;
  /** Bar times in exchange-local seconds (DST-aware when the exchange time zone is known). Same as `t` for daily+ bars. */
  local: () => Arr;
  /** Regular session [start, end) as exchange-local time-of-day seconds, for markets with extended hours. */
  regular?: [number, number];
  /** Ticker symbol of the active chart, exposed as `symbol` in StonksScript. */
  symbol?: string;
}

export type InputDef =
  | { id: string; label: string; type: 'int' | 'float'; default: number; min?: number; max?: number; step?: number }
  | { id: string; label: string; type: 'source'; default: string }
  | { id: string; label: string; type: 'select'; default: string; options: string[] }
  | { id: string; label: string; type: 'bool'; default: boolean }
  | { id: string; label: string; type: 'string'; default: string };

export type PlotType = 'line' | 'histogram' | 'area' | 'circles' | 'step' | 'columns';

export interface PlotDef {
  id: string;
  label: string;
  type?: PlotType;
  color: string;
  width?: number;
  style?: 0 | 1 | 2 | 3;
  /** Show in legend/price scale label */
  hideValue?: boolean;
}

export interface Level {
  value: number;
  color?: string;
  style?: 0 | 1 | 2 | 3;
  title?: string;
  width?: number;
}

export interface Marker {
  i: number;
  position: 'aboveBar' | 'belowBar' | 'inBar';
  shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square';
  color: string;
  text?: string;
}

export interface Output {
  plots: Record<string, Arr>;
  colors?: Record<string, (string | undefined)[]>;
  markers?: Marker[];
  /** Per-bar candle colors (scripts' bar_color()). */
  barColors?: (string | undefined)[];
  /** Per-bar background shading of the indicator's pane (scripts' background()). */
  background?: (string | undefined)[];
  /** First bar whose look-back is complete. Set by indicators whose look-back is a span of time: the chart loads older history while this is past the first visible bar. */
  warmup?: number;
}

export type Inputs = Record<string, number | string | boolean>;

export interface IndicatorDef {
  id: string;
  name: string;
  short: string;
  category: 'Moving averages' | 'Trend' | 'Oscillators' | 'Momentum' | 'Volume' | 'Volatility' | 'Bands & channels' | 'Other';
  overlay: boolean;
  inputs: InputDef[];
  plots: PlotDef[];
  levels?: Level[];
  levelFill?: { from: number; to: number; color: string };
  fills?: { from: string; to: string; color: string }[];
  precision?: number;
  minMax?: [number, number];
  calc: (ctx: Ctx, inp: Inputs) => Output;
  description?: string;
  /** Legend text after the short name; defaults to the numeric and source inputs. */
  legend?: (inp: Inputs) => string;
}

const SRC = (d = 'close'): InputDef => ({ id: 'source', label: 'Source', type: 'source', default: d });
const LEN = (d: number, id = 'length', label = 'Length'): InputDef => ({ id, label, type: 'int', default: d, min: 1, max: 5000 });
const FLT = (id: string, label: string, d: number, step = 0.1): InputDef => ({ id, label, type: 'float', default: d, step });
const n = (v: unknown) => Number(v);
const MA_TYPES = ['SMA', 'EMA', 'WMA', 'RMA', 'HMA', 'VWMA', 'DEMA', 'TEMA'];
const SPAN_UNITS: Record<string, SpanUnit> = { Minutes: 'm', Hours: 'h', Days: 'D', Weeks: 'W', Months: 'M' };

export function maByType(type: string, src: Arr, len: number, vol?: Arr): Arr {
  switch (type) {
    case 'EMA':
      return ta.ema(src, len);
    case 'WMA':
      return ta.wma(src, len);
    case 'RMA':
    case 'SMMA':
      return ta.rma(src, len);
    case 'HMA':
      return ta.hma(src, len);
    case 'VWMA':
      return vol ? ta.vwma(src, vol, len) : ta.sma(src, len);
    case 'DEMA':
      return ta.dema(src, len);
    case 'TEMA':
      return ta.tema(src, len);
    default:
      return ta.sma(src, len);
  }
}

const UP = '#26a69a';
const DOWN = '#ef5350';
const histColors = (h: Arr) =>
  h.map((v, i) => {
    const prev = h[i - 1];
    if (!Number.isFinite(v)) return undefined;
    if (v >= 0) return prev !== undefined && v < prev ? '#b2dfdb' : '#26a69a';
    return prev !== undefined && v > prev ? '#ffcdd2' : '#ff5252';
  });

function simpleMA(id: string, name: string, short: string, fn: (src: Arr, len: number, ctx: Ctx) => Arr, len = 9, color = '#2962ff'): IndicatorDef {
  return {
    id,
    name,
    short,
    category: 'Moving averages',
    overlay: true,
    inputs: [LEN(len), SRC(), { id: 'offset', label: 'Offset', type: 'int', default: 0, min: -500, max: 500 }],
    plots: [{ id: 'ma', label: short, color }],
    calc: (ctx, i) => ({ plots: { ma: ta.shift(fn(ctx.src(String(i.source)), n(i.length), ctx), n(i.offset)) } }),
  };
}

export const INDICATORS: IndicatorDef[] = [
  // ------------------------------------------------------------------ Moving averages
  simpleMA('sma', 'Moving Average Simple', 'SMA', (s, l) => ta.sma(s, l)),
  simpleMA('ema', 'Moving Average Exponential', 'EMA', (s, l) => ta.ema(s, l), 9, '#2962ff'),
  simpleMA('wma', 'Moving Average Weighted', 'WMA', (s, l) => ta.wma(s, l)),
  simpleMA('hma', 'Hull Moving Average', 'HMA', (s, l) => ta.hma(s, l)),
  simpleMA('vwma', 'Volume Weighted Moving Average', 'VWMA', (s, l, c) => ta.vwma(s, c.v, l), 20),
  simpleMA('dema', 'Double EMA', 'DEMA', (s, l) => ta.dema(s, l)),
  simpleMA('tema', 'Triple EMA', 'TEMA', (s, l) => ta.tema(s, l)),
  simpleMA('smma', 'Smoothed Moving Average', 'SMMA', (s, l) => ta.rma(s, l), 7),
  simpleMA('lsma', 'Least Squares Moving Average', 'LSMA', (s, l) => ta.linreg(s, l), 25),
  simpleMA('mcginley', 'McGinley Dynamic', 'McGinley', (s, l) => ta.mcginley(s, l), 14),
  {
    id: 'alma',
    name: 'Arnaud Legoux Moving Average',
    short: 'ALMA',
    category: 'Moving averages',
    overlay: true,
    inputs: [LEN(9), SRC(), FLT('offset', 'Offset', 0.85, 0.01), FLT('sigma', 'Sigma', 6)],
    plots: [{ id: 'ma', label: 'ALMA', color: '#2962ff' }],
    calc: (c, i) => ({ plots: { ma: ta.alma(c.src(String(i.source)), n(i.length), n(i.offset), n(i.sigma)) } }),
  },
  {
    id: 'kama',
    name: 'Kaufman Adaptive Moving Average',
    short: 'KAMA',
    category: 'Moving averages',
    overlay: true,
    inputs: [LEN(10), LEN(2, 'fast', 'Fast'), LEN(30, 'slow', 'Slow'), SRC()],
    plots: [{ id: 'ma', label: 'KAMA', color: '#ff6d00' }],
    calc: (c, i) => ({ plots: { ma: ta.kama(c.src(String(i.source)), n(i.length), n(i.fast), n(i.slow)) } }),
  },
  {
    id: 'tfma',
    name: 'Moving Average (Fixed Timeframe)',
    short: 'TF MA',
    category: 'Moving averages',
    overlay: true,
    description:
      'Averages a fixed span of time, such as 5 days, so the line is the same on 1m, 5m or daily charts. Days count trading sessions. Minutes and hours count trading time. Weeks and months are calendar spans. Gaps in sparse pre/post-market bars count as an unchanged price.',
    inputs: [
      LEN(5, 'length', 'Timeframe length'),
      { id: 'unit', label: 'Timeframe unit', type: 'select', default: 'Days', options: Object.keys(SPAN_UNITS) },
      { id: 'type', label: 'MA type', type: 'select', default: 'SMA', options: ['SMA', 'EMA'] },
      SRC(),
      { id: 'ext', label: 'Include extended hours', type: 'bool', default: true },
    ],
    plots: [{ id: 'ma', label: 'MA', color: '#ff9800', width: 2 }],
    legend: (i) => `${n(i.length)}${SPAN_UNITS[String(i.unit)] ?? 'D'} ${i.type} ${i.source}`,
    calc: (c, i) => {
      const reg = i.ext ? undefined : c.regular;
      const local = c.local();
      const use = reg
        ? (k: number) => {
            const tod = ((local[k] % 86400) + 86400) % 86400;
            return tod >= reg[0] && tod < reg[1];
          }
        : undefined;
      const { ma, firstValid } = spanMa(
        { src: c.src(String(i.source)), t: c.t, local, intervalSec: c.intervalSec, intraday: c.intraday, use },
        n(i.length),
        SPAN_UNITS[String(i.unit)] ?? 'D',
        i.type === 'EMA' ? 'EMA' : 'SMA',
      );
      return { plots: { ma }, warmup: firstValid };
    },
  },
  {
    id: 'macross',
    name: 'MA Cross',
    short: 'MA Cross',
    category: 'Moving averages',
    overlay: true,
    inputs: [
      LEN(9, 'fast', 'Fast length'),
      LEN(21, 'slow', 'Slow length'),
      { id: 'type', label: 'MA type', type: 'select', default: 'SMA', options: MA_TYPES },
      SRC(),
    ],
    plots: [
      { id: 'fast', label: 'Fast', color: '#43a047' },
      { id: 'slow', label: 'Slow', color: '#ff6d00' },
    ],
    calc: (c, i) => {
      const s = c.src(String(i.source));
      const fast = maByType(String(i.type), s, n(i.fast), c.v);
      const slow = maByType(String(i.type), s, n(i.slow), c.v);
      const markers: Marker[] = [];
      for (let k = 1; k < c.n; k++) {
        if (fast[k - 1] <= slow[k - 1] && fast[k] > slow[k]) markers.push({ i: k, position: 'belowBar', shape: 'arrowUp', color: '#43a047' });
        if (fast[k - 1] >= slow[k - 1] && fast[k] < slow[k]) markers.push({ i: k, position: 'aboveBar', shape: 'arrowDown', color: '#ff6d00' });
      }
      return { plots: { fast, slow }, markers };
    },
  },
  {
    id: 'ribbon',
    name: 'Moving Average Ribbon',
    short: 'MA Ribbon',
    category: 'Moving averages',
    overlay: true,
    inputs: [
      { id: 'type', label: 'MA type', type: 'select', default: 'EMA', options: MA_TYPES },
      LEN(20, 'l1', 'MA #1'),
      LEN(50, 'l2', 'MA #2'),
      LEN(100, 'l3', 'MA #3'),
      LEN(200, 'l4', 'MA #4'),
      SRC(),
    ],
    plots: [
      { id: 'm1', label: 'MA #1', color: '#f6c309' },
      { id: 'm2', label: 'MA #2', color: '#fb9800' },
      { id: 'm3', label: 'MA #3', color: '#fb6500' },
      { id: 'm4', label: 'MA #4', color: '#f60c0c' },
    ],
    calc: (c, i) => {
      const s = c.src(String(i.source));
      const t = String(i.type);
      return { plots: { m1: maByType(t, s, n(i.l1), c.v), m2: maByType(t, s, n(i.l2), c.v), m3: maByType(t, s, n(i.l3), c.v), m4: maByType(t, s, n(i.l4), c.v) } };
    },
  },
  // ------------------------------------------------------------------ Bands & channels
  {
    id: 'bb',
    name: 'Bollinger Bands',
    short: 'BB',
    category: 'Bands & channels',
    overlay: true,
    inputs: [LEN(20), SRC(), FLT('mult', 'StdDev', 2), { id: 'type', label: 'Basis MA type', type: 'select', default: 'SMA', options: MA_TYPES }],
    plots: [
      { id: 'basis', label: 'Basis', color: '#2962ff' },
      { id: 'upper', label: 'Upper', color: '#f23645' },
      { id: 'lower', label: 'Lower', color: '#089981' },
    ],
    fills: [{ from: 'upper', to: 'lower', color: 'rgba(33,150,243,0.08)' }],
    calc: (c, i) => {
      const s = c.src(String(i.source));
      const basis = maByType(String(i.type), s, n(i.length), c.v);
      const dev = ta.mul(ta.stdev(s, n(i.length)), n(i.mult));
      return { plots: { basis, upper: ta.add(basis, dev), lower: ta.sub(basis, dev) } };
    },
  },
  {
    id: 'kc',
    name: 'Keltner Channels',
    short: 'KC',
    category: 'Bands & channels',
    overlay: true,
    inputs: [LEN(20), FLT('mult', 'Multiplier', 2), SRC(), { id: 'band', label: 'Bands style', type: 'select', default: 'Average True Range', options: ['Average True Range', 'True Range', 'Range'] }, LEN(10, 'atrLen', 'ATR length')],
    plots: [
      { id: 'upper', label: 'Upper', color: '#2962ff' },
      { id: 'basis', label: 'Basis', color: '#2962ff' },
      { id: 'lower', label: 'Lower', color: '#2962ff' },
    ],
    fills: [{ from: 'upper', to: 'lower', color: 'rgba(33,150,243,0.06)' }],
    calc: (c, i) => {
      const basis = ta.ema(c.src(String(i.source)), n(i.length));
      const range =
        i.band === 'True Range' ? ta.trueRange(c.h, c.l, c.c) : i.band === 'Range' ? ta.rma(ta.sub(c.h, c.l), n(i.length)) : ta.atr(c.h, c.l, c.c, n(i.atrLen));
      const r = ta.mul(range, n(i.mult));
      return { plots: { basis, upper: ta.add(basis, r), lower: ta.sub(basis, r) } };
    },
  },
  {
    id: 'dc',
    name: 'Donchian Channels',
    short: 'DC',
    category: 'Bands & channels',
    overlay: true,
    inputs: [LEN(20)],
    plots: [
      { id: 'upper', label: 'Upper', color: '#2962ff' },
      { id: 'basis', label: 'Basis', color: '#ff6d00' },
      { id: 'lower', label: 'Lower', color: '#2962ff' },
    ],
    fills: [{ from: 'upper', to: 'lower', color: 'rgba(33,150,243,0.06)' }],
    calc: (c, i) => {
      const upper = ta.highest(c.h, n(i.length)),
        lower = ta.lowest(c.l, n(i.length));
      return { plots: { upper, lower, basis: upper.map((u, k) => (u + lower[k]) / 2) } };
    },
  },
  {
    id: 'env',
    name: 'Envelope',
    short: 'Env',
    category: 'Bands & channels',
    overlay: true,
    inputs: [LEN(20), FLT('pct', 'Percent', 10), SRC(), { id: 'exp', label: 'Exponential', type: 'bool', default: false }],
    plots: [
      { id: 'upper', label: 'Upper', color: '#f23645' },
      { id: 'basis', label: 'Basis', color: '#ff6d00' },
      { id: 'lower', label: 'Lower', color: '#089981' },
    ],
    fills: [{ from: 'upper', to: 'lower', color: 'rgba(33,150,243,0.06)' }],
    calc: (c, i) => {
      const s = c.src(String(i.source));
      const basis = i.exp ? ta.ema(s, n(i.length)) : ta.sma(s, n(i.length));
      const k = n(i.pct) / 100;
      return { plots: { basis, upper: ta.mul(basis, 1 + k), lower: ta.mul(basis, 1 - k) } };
    },
  },
  {
    id: 'ichimoku',
    name: 'Ichimoku Cloud',
    short: 'Ichimoku',
    category: 'Trend',
    overlay: true,
    inputs: [LEN(9, 'conv', 'Conversion line length'), LEN(26, 'base', 'Base line length'), LEN(52, 'spanB', 'Leading span B length'), LEN(26, 'disp', 'Lagging span displacement')],
    plots: [
      { id: 'conv', label: 'Conversion', color: '#2962ff' },
      { id: 'base', label: 'Base', color: '#b71c1c' },
      { id: 'lag', label: 'Lagging span', color: '#43a047' },
      { id: 'a', label: 'Leading span A', color: '#a5d6a7' },
      { id: 'b', label: 'Leading span B', color: '#ef9a9a' },
    ],
    fills: [{ from: 'a', to: 'b', color: 'rgba(67,160,71,0.10)' }],
    calc: (c, i) => {
      const donch = (len: number) => {
        const hh = ta.highest(c.h, len),
          ll = ta.lowest(c.l, len);
        return hh.map((h, k) => (h + ll[k]) / 2);
      };
      const conv = donch(n(i.conv)),
        base = donch(n(i.base));
      const d = n(i.disp) - 1;
      // Leading spans are projected `d` bars into the future (arrays are longer than the bar count).
      const project = (src: Arr) => {
        const out = new Array(c.n + d).fill(NaN);
        for (let k = 0; k < c.n; k++) out[k + d] = src[k];
        return out;
      };
      const a = project(conv.map((v, k) => (v + base[k]) / 2));
      const b = project(donch(n(i.spanB)));
      const lag = ta.shift(c.c, -d);
      return { plots: { conv, base, lag, a, b } };
    },
    description: 'Leading spans are projected forward past the last bar, like TradingView.',
  },
  {
    id: 'psar',
    name: 'Parabolic SAR',
    short: 'SAR',
    category: 'Trend',
    overlay: true,
    inputs: [FLT('start', 'Start', 0.02, 0.01), FLT('inc', 'Increment', 0.02, 0.01), FLT('max', 'Max value', 0.2, 0.01)],
    plots: [{ id: 'sar', label: 'SAR', color: '#2962ff', type: 'circles' }],
    calc: (c, i) => ({ plots: { sar: ta.psar(c.h, c.l, n(i.start), n(i.inc), n(i.max)) } }),
  },
  {
    id: 'supertrend',
    name: 'Supertrend',
    short: 'Supertrend',
    category: 'Trend',
    overlay: true,
    inputs: [LEN(10, 'atr', 'ATR length'), FLT('factor', 'Factor', 3)],
    plots: [
      { id: 'up', label: 'Up trend', color: '#089981', width: 2 },
      { id: 'down', label: 'Down trend', color: '#f23645', width: 2 },
    ],
    calc: (c, i) => {
      const { line, dir } = ta.supertrend(c.h, c.l, c.c, n(i.factor), n(i.atr));
      const markers: Marker[] = [];
      for (let k = 1; k < c.n; k++) {
        if (dir[k] < 0 && dir[k - 1] > 0) markers.push({ i: k, position: 'belowBar', shape: 'arrowUp', color: '#089981', text: 'Buy' });
        if (dir[k] > 0 && dir[k - 1] < 0) markers.push({ i: k, position: 'aboveBar', shape: 'arrowDown', color: '#f23645', text: 'Sell' });
      }
      return { plots: { up: line.map((v, k) => (dir[k] < 0 ? v : NaN)), down: line.map((v, k) => (dir[k] > 0 ? v : NaN)) }, markers };
    },
  },
  {
    id: 'vwap',
    name: 'VWAP',
    short: 'VWAP',
    category: 'Volume',
    overlay: true,
    inputs: [
      { id: 'anchor', label: 'Anchor period', type: 'select', default: 'Session', options: ['Session', 'Week', 'Month', 'Quarter', 'Year'] },
      SRC('hlc3'),
      FLT('m1', 'Bands multiplier #1', 1),
      FLT('m2', 'Bands multiplier #2', 2),
      { id: 'bands', label: 'Show bands', type: 'bool', default: false },
    ],
    plots: [
      { id: 'vwap', label: 'VWAP', color: '#2962ff' },
      { id: 'u1', label: 'Upper #1', color: '#4caf50' },
      { id: 'l1', label: 'Lower #1', color: '#4caf50' },
      { id: 'u2', label: 'Upper #2', color: '#808000' },
      { id: 'l2', label: 'Lower #2', color: '#808000' },
    ],
    fills: [{ from: 'u1', to: 'l1', color: 'rgba(76,175,80,0.06)' }],
    calc: (c, i) => {
      const per = ({ Session: 'D', Week: 'W', Month: 'M', Quarter: 'Q', Year: 'Y' } as const)[String(i.anchor) as 'Session'] ?? 'D';
      const s = c.src(String(i.source));
      const vw = new Array(c.n).fill(NaN),
        sd = new Array(c.n).fill(NaN);
      let key = NaN,
        pv = 0,
        vol = 0,
        pv2 = 0;
      for (let k = 0; k < c.n; k++) {
        const pk = c.periodKey(k, per);
        if (pk !== key) {
          key = pk;
          pv = vol = pv2 = 0;
        }
        const vv = c.v[k] || 0;
        pv += s[k] * vv;
        pv2 += s[k] * s[k] * vv;
        vol += vv;
        vw[k] = vol ? pv / vol : s[k];
        sd[k] = vol ? Math.sqrt(Math.max(pv2 / vol - vw[k] * vw[k], 0)) : 0;
      }
      const band = (m: number) => (i.bands ? vw.map((v, k) => v + m * sd[k]) : new Array(c.n).fill(NaN));
      return { plots: { vwap: vw, u1: band(n(i.m1)), l1: band(-n(i.m1)), u2: band(n(i.m2)), l2: band(-n(i.m2)) } };
    },
  },
  {
    id: 'pivots',
    name: 'Pivot Points Standard',
    short: 'Pivots',
    category: 'Trend',
    overlay: true,
    inputs: [
      { id: 'type', label: 'Type', type: 'select', default: 'Traditional', options: ['Traditional', 'Fibonacci', 'Woodie', 'Camarilla'] },
      { id: 'tf', label: 'Pivots timeframe', type: 'select', default: 'Auto', options: ['Auto', 'Daily', 'Weekly', 'Monthly', 'Yearly'] },
    ],
    plots: [
      { id: 'p', label: 'P', color: '#ff9800', type: 'step' },
      { id: 'r1', label: 'R1', color: '#f23645', type: 'step' },
      { id: 's1', label: 'S1', color: '#089981', type: 'step' },
      { id: 'r2', label: 'R2', color: '#f23645', type: 'step', style: 2 },
      { id: 's2', label: 'S2', color: '#089981', type: 'step', style: 2 },
      { id: 'r3', label: 'R3', color: '#f23645', type: 'step', style: 1 },
      { id: 's3', label: 'S3', color: '#089981', type: 'step', style: 1 },
    ],
    calc: (c, i) => {
      const tf = String(i.tf);
      const per: 'D' | 'W' | 'M' | 'Y' =
        tf === 'Daily' ? 'D' : tf === 'Weekly' ? 'W' : tf === 'Monthly' ? 'M' : tf === 'Yearly' ? 'Y' : c.intraday ? (c.intervalSec <= 900 ? 'D' : 'W') : c.intervalSec <= 86400 ? 'M' : 'Y';
      const out: Record<string, Arr> = Object.fromEntries(['p', 'r1', 's1', 'r2', 's2', 'r3', 's3'].map((k) => [k, new Array(c.n).fill(NaN)]));
      let key = NaN,
        ph = -Infinity,
        pl = Infinity,
        pc = NaN,
        po = NaN,
        cur: Record<string, number> | null = null;
      let hh = -Infinity,
        ll = Infinity,
        cc = NaN,
        oo = NaN;
      for (let k = 0; k < c.n; k++) {
        const pk = c.periodKey(k, per);
        if (pk !== key) {
          if (Number.isFinite(cc)) {
            ph = hh;
            pl = ll;
            pc = cc;
            po = oo;
            cur = pivotLevels(String(i.type), ph, pl, pc, c.o[k], po);
          }
          key = pk;
          hh = -Infinity;
          ll = Infinity;
          oo = c.o[k];
        }
        hh = Math.max(hh, c.h[k]);
        ll = Math.min(ll, c.l[k]);
        cc = c.c[k];
        if (cur) for (const kk of Object.keys(out)) out[kk][k] = cur[kk];
      }
      return { plots: out };
    },
  },
  {
    id: 'linregch',
    name: 'Linear Regression Channel',
    short: 'LinReg',
    category: 'Bands & channels',
    overlay: true,
    inputs: [LEN(100), FLT('dev', 'Deviation', 2), SRC()],
    plots: [
      { id: 'upper', label: 'Upper', color: '#2962ff' },
      { id: 'mid', label: 'Linear regression', color: '#f23645' },
      { id: 'lower', label: 'Lower', color: '#2962ff' },
    ],
    fills: [{ from: 'upper', to: 'lower', color: 'rgba(41,98,255,0.06)' }],
    calc: (c, i) => {
      const s = c.src(String(i.source));
      const len = Math.min(n(i.length), c.n);
      const out = { upper: new Array(c.n).fill(NaN), mid: new Array(c.n).fill(NaN), lower: new Array(c.n).fill(NaN) };
      if (len < 2) return { plots: out };
      const start = c.n - len;
      let sx = 0,
        sy = 0,
        sxy = 0,
        sxx = 0;
      for (let k = 0; k < len; k++) {
        sx += k;
        sy += s[start + k];
        sxy += k * s[start + k];
        sxx += k * k;
      }
      const slope = (len * sxy - sx * sy) / (len * sxx - sx * sx);
      const icpt = (sy - slope * sx) / len;
      let dev = 0;
      for (let k = 0; k < len; k++) dev += (s[start + k] - (icpt + slope * k)) ** 2;
      dev = Math.sqrt(dev / len) * n(i.dev);
      for (let k = 0; k < len; k++) {
        const y = icpt + slope * k;
        out.mid[start + k] = y;
        out.upper[start + k] = y + dev;
        out.lower[start + k] = y - dev;
      }
      return { plots: out };
    },
  },
  {
    id: 'chandelier',
    name: 'Chandelier Exit',
    short: 'CE',
    category: 'Trend',
    overlay: true,
    inputs: [LEN(22), FLT('mult', 'ATR multiplier', 3)],
    plots: [
      { id: 'long', label: 'Long stop', color: '#089981', type: 'step' },
      { id: 'short', label: 'Short stop', color: '#f23645', type: 'step' },
    ],
    calc: (c, i) => {
      const a = ta.mul(ta.atr(c.h, c.l, c.c, n(i.length)), n(i.mult));
      const hh = ta.highest(c.c, n(i.length)),
        ll = ta.lowest(c.c, n(i.length));
      const ls = hh.map((h, k) => h - a[k]),
        ss = ll.map((l, k) => l + a[k]);
      const dir: number[] = [];
      for (let k = 0; k < c.n; k++) {
        if (k > 0) {
          if (Number.isFinite(ls[k - 1]) && c.c[k - 1] > ls[k - 1]) ls[k] = Math.max(ls[k], ls[k - 1]);
          if (Number.isFinite(ss[k - 1]) && c.c[k - 1] < ss[k - 1]) ss[k] = Math.min(ss[k], ss[k - 1]);
        }
        const pd = dir[k - 1] ?? 1;
        dir[k] =
          pd === 1
            ? Number.isFinite(ls[k - 1]) && c.c[k] < ls[k - 1]
              ? -1
              : 1
            : Number.isFinite(ss[k - 1]) && c.c[k] > ss[k - 1]
              ? 1
              : -1;
      }
      return { plots: { long: ls.map((v, k) => (dir[k] === 1 ? v : NaN)), short: ss.map((v, k) => (dir[k] === -1 ? v : NaN)) } };
    },
  },
  {
    id: 'alligator',
    name: 'Williams Alligator',
    short: 'Alligator',
    category: 'Trend',
    overlay: true,
    inputs: [LEN(13, 'jaw', 'Jaw length'), LEN(8, 'teeth', 'Teeth length'), LEN(5, 'lips', 'Lips length')],
    plots: [
      { id: 'jaw', label: 'Jaw', color: '#2962ff' },
      { id: 'teeth', label: 'Teeth', color: '#e91e63' },
      { id: 'lips', label: 'Lips', color: '#66bb6a' },
    ],
    calc: (c, i) => {
      const s = c.src('hl2');
      return { plots: { jaw: ta.shift(ta.rma(s, n(i.jaw)), 8), teeth: ta.shift(ta.rma(s, n(i.teeth)), 5), lips: ta.shift(ta.rma(s, n(i.lips)), 3) } };
    },
  },
  {
    id: 'fractals',
    name: 'Williams Fractals',
    short: 'Fractals',
    category: 'Trend',
    overlay: true,
    inputs: [LEN(2, 'periods', 'Periods')],
    plots: [],
    calc: (c, i) => {
      const p = n(i.periods);
      const hi = ta.pivotHigh(c.h, p, p),
        lo = ta.pivotLow(c.l, p, p);
      const markers: Marker[] = [];
      for (let k = 0; k < c.n; k++) {
        if (Number.isFinite(hi[k])) markers.push({ i: k, position: 'aboveBar', shape: 'arrowDown', color: '#f23645' });
        if (Number.isFinite(lo[k])) markers.push({ i: k, position: 'belowBar', shape: 'arrowUp', color: '#089981' });
      }
      return { plots: {}, markers };
    },
  },
  {
    id: 'zigzag',
    name: 'Zig Zag',
    short: 'ZigZag',
    category: 'Trend',
    overlay: true,
    inputs: [FLT('dev', 'Price deviation %', 5), LEN(10, 'depth', 'Pivot legs')],
    plots: [{ id: 'zz', label: 'Zig Zag', color: '#2962ff', width: 2 }],
    calc: (c, i) => {
      const dev = n(i.dev) / 100;
      const depth = Math.max(1, Math.round(n(i.depth)));
      const out = new Array(c.n).fill(NaN);
      const pts: [number, number][] = [];
      let dir = 0,
        extIdx = 0,
        extVal = c.c[0];
      for (let k = 1; k < c.n; k++) {
        if (dir >= 0) {
          if (c.h[k] > extVal || dir === 0) {
            if (dir === 0 && c.h[k] <= extVal && k - extIdx >= depth && c.l[k] < extVal * (1 - dev)) {
              pts.push([extIdx, extVal]);
              dir = -1;
              extIdx = k;
              extVal = c.l[k];
              continue;
            }
            if (c.h[k] > extVal) {
              extIdx = k;
              extVal = c.h[k];
              if (dir === 0) dir = 1;
            }
          } else if (k - extIdx >= depth && c.l[k] < extVal * (1 - dev)) {
            pts.push([extIdx, extVal]);
            dir = -1;
            extIdx = k;
            extVal = c.l[k];
          }
        } else {
          if (c.l[k] < extVal) {
            extIdx = k;
            extVal = c.l[k];
          } else if (k - extIdx >= depth && c.h[k] > extVal * (1 + dev)) {
            pts.push([extIdx, extVal]);
            dir = 1;
            extIdx = k;
            extVal = c.h[k];
          }
        }
      }
      pts.push([extIdx, extVal]);
      for (let p = 0; p < pts.length - 1; p++) {
        const [i0, v0] = pts[p],
          [i1, v1] = pts[p + 1];
        for (let k = i0; k <= i1; k++) out[k] = v0 + ((v1 - v0) * (k - i0)) / Math.max(1, i1 - i0);
      }
      return { plots: { zz: out } };
    },
  },
  // ------------------------------------------------------------------ Oscillators
  {
    id: 'rsi',
    name: 'Relative Strength Index',
    short: 'RSI',
    category: 'Oscillators',
    overlay: false,
    inputs: [LEN(14), SRC(), { id: 'maType', label: 'Smoothing', type: 'select', default: 'None', options: ['None', ...MA_TYPES] }, LEN(14, 'maLen', 'Smoothing length')],
    plots: [
      { id: 'rsi', label: 'RSI', color: '#7e57c2' },
      { id: 'ma', label: 'RSI-based MA', color: '#fdd835' },
    ],
    levels: [{ value: 70, style: 2 }, { value: 50, style: 1 }, { value: 30, style: 2 }],
    levelFill: { from: 70, to: 30, color: 'rgba(126,87,194,0.08)' },
    precision: 2,
    calc: (c, i) => {
      const r = ta.rsi(c.src(String(i.source)), n(i.length));
      return { plots: { rsi: r, ma: i.maType === 'None' ? new Array(c.n).fill(NaN) : maByType(String(i.maType), r, n(i.maLen)) } };
    },
  },
  {
    id: 'macd',
    name: 'MACD',
    short: 'MACD',
    category: 'Oscillators',
    overlay: false,
    inputs: [LEN(12, 'fast', 'Fast length'), LEN(26, 'slow', 'Slow length'), SRC(), LEN(9, 'signal', 'Signal smoothing'), { id: 'oscType', label: 'Oscillator MA type', type: 'select', default: 'EMA', options: ['EMA', 'SMA'] }, { id: 'sigType', label: 'Signal MA type', type: 'select', default: 'EMA', options: ['EMA', 'SMA'] }],
    plots: [
      { id: 'hist', label: 'Histogram', color: '#26a69a', type: 'histogram' },
      { id: 'macd', label: 'MACD', color: '#2962ff' },
      { id: 'signal', label: 'Signal', color: '#ff6d00' },
    ],
    levels: [{ value: 0, style: 1 }],
    calc: (c, i) => {
      const s = c.src(String(i.source));
      const macd = ta.sub(maByType(String(i.oscType), s, n(i.fast)), maByType(String(i.oscType), s, n(i.slow)));
      const signal = maByType(String(i.sigType), macd, n(i.signal));
      const hist = ta.sub(macd, signal);
      return { plots: { macd, signal, hist }, colors: { hist: histColors(hist) } };
    },
  },
  {
    id: 'stoch',
    name: 'Stochastic',
    short: 'Stoch',
    category: 'Oscillators',
    overlay: false,
    inputs: [LEN(14, 'k', '%K length'), LEN(1, 'smooth', '%K smoothing'), LEN(3, 'd', '%D smoothing')],
    plots: [
      { id: 'k', label: '%K', color: '#2962ff' },
      { id: 'd', label: '%D', color: '#ff6d00' },
    ],
    levels: [{ value: 80, style: 2 }, { value: 50, style: 1 }, { value: 20, style: 2 }],
    levelFill: { from: 80, to: 20, color: 'rgba(33,150,243,0.08)' },
    calc: (c, i) => {
      const k = ta.sma(ta.stoch(c.c, c.h, c.l, n(i.k)), n(i.smooth));
      return { plots: { k, d: ta.sma(k, n(i.d)) } };
    },
  },
  {
    id: 'stochrsi',
    name: 'Stochastic RSI',
    short: 'Stoch RSI',
    category: 'Oscillators',
    overlay: false,
    inputs: [LEN(3, 'k', 'K'), LEN(3, 'd', 'D'), LEN(14, 'rsiLen', 'RSI length'), LEN(14, 'stochLen', 'Stochastic length'), SRC()],
    plots: [
      { id: 'k', label: 'K', color: '#2962ff' },
      { id: 'd', label: 'D', color: '#ff6d00' },
    ],
    levels: [{ value: 80, style: 2 }, { value: 50, style: 1 }, { value: 20, style: 2 }],
    levelFill: { from: 80, to: 20, color: 'rgba(33,150,243,0.08)' },
    calc: (c, i) => {
      const r = ta.rsi(c.src(String(i.source)), n(i.rsiLen));
      const k = ta.sma(ta.stoch(r, r, r, n(i.stochLen)), n(i.k));
      return { plots: { k, d: ta.sma(k, n(i.d)) } };
    },
  },
  {
    id: 'cci',
    name: 'Commodity Channel Index',
    short: 'CCI',
    category: 'Oscillators',
    overlay: false,
    inputs: [LEN(20), SRC('hlc3')],
    plots: [{ id: 'cci', label: 'CCI', color: '#2962ff' }],
    levels: [{ value: 100, style: 2 }, { value: 0, style: 1 }, { value: -100, style: 2 }],
    levelFill: { from: 100, to: -100, color: 'rgba(33,150,243,0.08)' },
    calc: (c, i) => ({ plots: { cci: ta.cci(c.src(String(i.source)), n(i.length)) } }),
  },
  {
    id: 'adx',
    name: 'Directional Movement Index',
    short: 'DMI',
    category: 'Trend',
    overlay: false,
    inputs: [LEN(14, 'adx', 'ADX smoothing'), LEN(14, 'di', 'DI length')],
    plots: [
      { id: 'adx', label: 'ADX', color: '#ff6d00' },
      { id: 'plus', label: '+DI', color: '#2962ff' },
      { id: 'minus', label: '-DI', color: '#f23645' },
    ],
    levels: [{ value: 25, style: 2 }],
    calc: (c, i) => {
      const d = ta.dmi(c.h, c.l, c.c, n(i.di), n(i.adx));
      return { plots: { adx: d.adx, plus: d.plus, minus: d.minus } };
    },
  },
  {
    id: 'adxonly',
    name: 'Average Directional Index',
    short: 'ADX',
    category: 'Trend',
    overlay: false,
    inputs: [LEN(14, 'adx', 'ADX smoothing'), LEN(14, 'di', 'DI length')],
    plots: [{ id: 'adx', label: 'ADX', color: '#ff5252' }],
    levels: [{ value: 25, style: 2 }],
    calc: (c, i) => ({ plots: { adx: ta.dmi(c.h, c.l, c.c, n(i.di), n(i.adx)).adx } }),
  },
  {
    id: 'wpr',
    name: 'Williams %R',
    short: '%R',
    category: 'Oscillators',
    overlay: false,
    inputs: [LEN(14)],
    plots: [{ id: 'r', label: '%R', color: '#7e57c2' }],
    levels: [{ value: -20, style: 2 }, { value: -50, style: 1 }, { value: -80, style: 2 }],
    levelFill: { from: -20, to: -80, color: 'rgba(126,87,194,0.08)' },
    calc: (c, i) => ({ plots: { r: ta.wpr(c.h, c.l, c.c, n(i.length)) } }),
  },
  {
    id: 'mom',
    name: 'Momentum',
    short: 'Mom',
    category: 'Momentum',
    overlay: false,
    inputs: [LEN(10), SRC()],
    plots: [{ id: 'mom', label: 'Momentum', color: '#2962ff' }],
    levels: [{ value: 0, style: 1 }],
    calc: (c, i) => ({ plots: { mom: ta.change(c.src(String(i.source)), n(i.length)) } }),
  },
  {
    id: 'roc',
    name: 'Rate Of Change',
    short: 'ROC',
    category: 'Momentum',
    overlay: false,
    inputs: [LEN(9), SRC()],
    plots: [{ id: 'roc', label: 'ROC', color: '#2962ff' }],
    levels: [{ value: 0, style: 1 }],
    calc: (c, i) => ({ plots: { roc: ta.roc(c.src(String(i.source)), n(i.length)) } }),
  },
  {
    id: 'ao',
    name: 'Awesome Oscillator',
    short: 'AO',
    category: 'Momentum',
    overlay: false,
    inputs: [],
    plots: [{ id: 'ao', label: 'AO', color: '#089981', type: 'histogram' }],
    calc: (c) => {
      const hl2 = c.src('hl2');
      const ao = ta.sub(ta.sma(hl2, 5), ta.sma(hl2, 34));
      return { plots: { ao }, colors: { ao: ao.map((v, k) => (k > 0 && v >= ao[k - 1] ? '#089981' : '#f23645')) } };
    },
  },
  {
    id: 'ac',
    name: 'Accelerator Oscillator',
    short: 'AC',
    category: 'Momentum',
    overlay: false,
    inputs: [],
    plots: [{ id: 'ac', label: 'AC', color: '#089981', type: 'histogram' }],
    calc: (c) => {
      const hl2 = c.src('hl2');
      const ao = ta.sub(ta.sma(hl2, 5), ta.sma(hl2, 34));
      const ac = ta.sub(ao, ta.sma(ao, 5));
      return { plots: { ac }, colors: { ac: ac.map((v, k) => (k > 0 && v >= ac[k - 1] ? '#089981' : '#f23645')) } };
    },
  },
  {
    id: 'uo',
    name: 'Ultimate Oscillator',
    short: 'UO',
    category: 'Oscillators',
    overlay: false,
    inputs: [LEN(7, 'f', 'Fast'), LEN(14, 'm', 'Middle'), LEN(28, 's', 'Slow')],
    plots: [{ id: 'uo', label: 'UO', color: '#f23645' }],
    levels: [{ value: 70, style: 2 }, { value: 30, style: 2 }],
    calc: (c, i) => {
      const bp = c.c.map((x, k) => x - Math.min(c.l[k], k ? c.c[k - 1] : c.l[k]));
      const tr = c.c.map((_, k) => Math.max(c.h[k], k ? c.c[k - 1] : c.h[k]) - Math.min(c.l[k], k ? c.c[k - 1] : c.l[k]));
      const avg = (len: number) => ta.div(ta.sum(bp, len), ta.sum(tr, len));
      const a = avg(n(i.f)),
        b = avg(n(i.m)),
        d = avg(n(i.s));
      return { plots: { uo: a.map((v, k) => (100 * (4 * v + 2 * b[k] + d[k])) / 7) } };
    },
  },
  {
    id: 'trix',
    name: 'TRIX',
    short: 'TRIX',
    category: 'Momentum',
    overlay: false,
    inputs: [LEN(18)],
    plots: [{ id: 'trix', label: 'TRIX', color: '#f23645' }],
    levels: [{ value: 0, style: 1 }],
    calc: (c, i) => {
      const lg = c.c.map(Math.log);
      const e3 = ta.ema(ta.ema(ta.ema(lg, n(i.length)), n(i.length)), n(i.length));
      return { plots: { trix: ta.change(e3).map((v) => v * 10000) } };
    },
  },
  {
    id: 'tsi',
    name: 'True Strength Index',
    short: 'TSI',
    category: 'Momentum',
    overlay: false,
    inputs: [LEN(25, 'long', 'Long length'), LEN(13, 'short', 'Short length'), LEN(13, 'signal', 'Signal length')],
    plots: [
      { id: 'tsi', label: 'TSI', color: '#2962ff' },
      { id: 'sig', label: 'Signal', color: '#f23645' },
    ],
    levels: [{ value: 0, style: 1 }],
    calc: (c, i) => {
      const pc = ta.change(c.c);
      const ds = (x: Arr) => ta.ema(ta.ema(x, n(i.long)), n(i.short));
      const tsi = ta.div(ds(pc), ds(pc.map(Math.abs))).map((v) => 100 * v);
      return { plots: { tsi, sig: ta.ema(tsi, n(i.signal)) } };
    },
  },
  {
    id: 'ppo',
    name: 'Price Oscillator',
    short: 'PPO',
    category: 'Momentum',
    overlay: false,
    inputs: [LEN(10, 'short', 'Short length'), LEN(21, 'long', 'Long length'), SRC(), { id: 'exp', label: 'Use EMA', type: 'bool', default: false }],
    plots: [{ id: 'ppo', label: 'PPO', color: '#089981' }],
    levels: [{ value: 0, style: 1 }],
    calc: (c, i) => {
      const s = c.src(String(i.source));
      const f = i.exp ? ta.ema : ta.sma;
      const a = f(s, n(i.short)),
        b = f(s, n(i.long));
      return { plots: { ppo: a.map((v, k) => (100 * (v - b[k])) / b[k]) } };
    },
  },
  {
    id: 'dpo',
    name: 'Detrended Price Oscillator',
    short: 'DPO',
    category: 'Momentum',
    overlay: false,
    inputs: [LEN(21)],
    plots: [{ id: 'dpo', label: 'DPO', color: '#43a047' }],
    levels: [{ value: 0, style: 1 }],
    calc: (c, i) => {
      const len = n(i.length);
      const ma = ta.sma(c.c, len);
      const back = Math.floor(len / 2) + 1;
      return { plots: { dpo: c.c.map((x, k) => x - (ma[k - back] ?? NaN)) } };
    },
  },
  {
    id: 'cmo',
    name: 'Chande Momentum Oscillator',
    short: 'ChandeMO',
    category: 'Momentum',
    overlay: false,
    inputs: [LEN(9), SRC()],
    plots: [{ id: 'cmo', label: 'CMO', color: '#2962ff' }],
    levels: [{ value: 50, style: 2 }, { value: 0, style: 1 }, { value: -50, style: 2 }],
    calc: (c, i) => {
      const m = ta.change(c.src(String(i.source)));
      const up = ta.sum(m.map((v) => (v >= 0 ? v : 0)), n(i.length));
      const dn = ta.sum(m.map((v) => (v >= 0 ? 0 : -v)), n(i.length));
      return { plots: { cmo: up.map((u, k) => (100 * (u - dn[k])) / (u + dn[k])) } };
    },
  },
  {
    id: 'fisher',
    name: 'Fisher Transform',
    short: 'Fisher',
    category: 'Oscillators',
    overlay: false,
    inputs: [LEN(9)],
    plots: [
      { id: 'fish', label: 'Fisher', color: '#2962ff' },
      { id: 'trig', label: 'Trigger', color: '#ff6d00' },
    ],
    levels: [{ value: 1.5, style: 2 }, { value: 0.75, style: 1 }, { value: 0, style: 1 }, { value: -0.75, style: 1 }, { value: -1.5, style: 2 }],
    calc: (c, i) => {
      const hl2 = c.src('hl2');
      const hh = ta.highest(hl2, n(i.length)),
        ll = ta.lowest(hl2, n(i.length));
      const fish = new Array(c.n).fill(NaN);
      let val = 0,
        prevFish = 0;
      for (let k = 0; k < c.n; k++) {
        if (!Number.isFinite(hh[k])) continue;
        const r = hh[k] - ll[k] || 1e-9;
        val = 0.66 * ((hl2[k] - ll[k]) / r - 0.5) + 0.67 * val;
        val = Math.max(-0.999, Math.min(0.999, val));
        prevFish = 0.5 * Math.log((1 + val) / (1 - val)) + 0.5 * prevFish;
        fish[k] = prevFish;
      }
      return { plots: { fish, trig: ta.shift(fish, 1) } };
    },
  },
  {
    id: 'chop',
    name: 'Choppiness Index',
    short: 'CHOP',
    category: 'Volatility',
    overlay: false,
    inputs: [{ id: 'length', label: 'Length', type: 'int', default: 14, min: 2, max: 5000 }],
    plots: [{ id: 'chop', label: 'CHOP', color: '#2962ff' }],
    levels: [{ value: 61.8, style: 2 }, { value: 38.2, style: 2 }],
    levelFill: { from: 61.8, to: 38.2, color: 'rgba(33,150,243,0.08)' },
    calc: (c, i) => {
      const len = Math.max(2, Math.round(n(i.length)));
      const s = ta.sum(ta.atr(c.h, c.l, c.c, 1), len);
      const hh = ta.highest(c.h, len),
        ll = ta.lowest(c.l, len);
      const denom = Math.log10(len);
      return {
        plots: {
          chop: s.map((v, k) => {
            const rng = hh[k] - ll[k];
            return v > 0 && rng > 0 ? (100 * Math.log10(v / rng)) / denom : NaN;
          }),
        },
      };
    },
  },
  {
    id: 'vortex',
    name: 'Vortex Indicator',
    short: 'VI',
    category: 'Trend',
    overlay: false,
    inputs: [LEN(14)],
    plots: [
      { id: 'p', label: 'VI +', color: '#2962ff' },
      { id: 'm', label: 'VI -', color: '#e91e63' },
    ],
    calc: (c, i) => {
      const len = n(i.length);
      const vmp = ta.sum(c.h.map((h, k) => (k ? Math.abs(h - c.l[k - 1]) : NaN)), len);
      const vmm = ta.sum(c.l.map((l, k) => (k ? Math.abs(l - c.h[k - 1]) : NaN)), len);
      const str = ta.sum(ta.atr(c.h, c.l, c.c, 1), len);
      return { plots: { p: ta.div(vmp, str), m: ta.div(vmm, str) } };
    },
  },
  {
    id: 'aroon',
    name: 'Aroon',
    short: 'Aroon',
    category: 'Trend',
    overlay: false,
    inputs: [LEN(14)],
    plots: [
      { id: 'up', label: 'Aroon Up', color: '#ff6d00' },
      { id: 'down', label: 'Aroon Down', color: '#2962ff' },
    ],
    calc: (c, i) => {
      const len = n(i.length);
      const up = new Array(c.n).fill(NaN),
        down = new Array(c.n).fill(NaN);
      for (let k = len; k < c.n; k++) {
        let hi = k,
          lo = k;
        for (let j = k - len; j <= k; j++) {
          if (c.h[j] >= c.h[hi]) hi = j;
          if (c.l[j] <= c.l[lo]) lo = j;
        }
        up[k] = (100 * (len - (k - hi))) / len;
        down[k] = (100 * (len - (k - lo))) / len;
      }
      return { plots: { up, down } };
    },
  },
  {
    id: 'bbp',
    name: 'Bull Bear Power',
    short: 'BBP',
    category: 'Momentum',
    overlay: false,
    inputs: [LEN(13)],
    plots: [{ id: 'bbp', label: 'BBP', color: '#26a69a', type: 'histogram' }],
    calc: (c, i) => {
      const e = ta.ema(c.c, n(i.length));
      const bbp = c.h.map((h, k) => h - e[k] + (c.l[k] - e[k]));
      return { plots: { bbp }, colors: { bbp: bbp.map((v) => (v >= 0 ? UP : DOWN)) } };
    },
  },
  {
    id: 'kst',
    name: 'Know Sure Thing',
    short: 'KST',
    category: 'Momentum',
    overlay: false,
    inputs: [LEN(9, 'sig', 'Signal length')],
    plots: [
      { id: 'kst', label: 'KST', color: '#089981' },
      { id: 'sig', label: 'Signal', color: '#f23645' },
    ],
    levels: [{ value: 0, style: 1 }],
    calc: (c, i) => {
      const r = (a: number, b: number) => ta.sma(ta.roc(c.c, a), b);
      const r1 = r(10, 10),
        r2 = r(15, 10),
        r3 = r(20, 10),
        r4 = r(30, 15);
      const kst = r1.map((v, k) => v + 2 * r2[k] + 3 * r3[k] + 4 * r4[k]);
      return { plots: { kst, sig: ta.sma(kst, n(i.sig)) } };
    },
  },
  {
    id: 'coppock',
    name: 'Coppock Curve',
    short: 'Coppock',
    category: 'Momentum',
    overlay: false,
    inputs: [LEN(10, 'wma', 'WMA length'), LEN(14, 'long', 'Long RoC'), LEN(11, 'short', 'Short RoC')],
    plots: [{ id: 'cc', label: 'Coppock', color: '#2962ff' }],
    levels: [{ value: 0, style: 1 }],
    calc: (c, i) => ({ plots: { cc: ta.wma(ta.add(ta.roc(c.c, n(i.long)), ta.roc(c.c, n(i.short))), n(i.wma)) } }),
  },
  {
    id: 'rvi',
    name: 'Relative Vigor Index',
    short: 'RVGI',
    category: 'Momentum',
    overlay: false,
    inputs: [LEN(10)],
    plots: [
      { id: 'rvi', label: 'RVGI', color: '#089981' },
      { id: 'sig', label: 'Signal', color: '#f23645' },
    ],
    calc: (c, i) => {
      const sw = (x: Arr) => x.map((v, k) => (k >= 3 ? (v + 2 * x[k - 1] + 2 * x[k - 2] + x[k - 3]) / 6 : NaN));
      const num = ta.sum(sw(ta.sub(c.c, c.o)), n(i.length));
      const den = ta.sum(sw(ta.sub(c.h, c.l)), n(i.length));
      const rvi = ta.div(num, den);
      return { plots: { rvi, sig: sw(rvi) } };
    },
  },
  {
    id: 'smi',
    name: 'SMI Ergodic Indicator',
    short: 'SMII',
    category: 'Momentum',
    overlay: false,
    inputs: [LEN(5, 'short', 'Short'), LEN(20, 'long', 'Long'), LEN(5, 'sig', 'Signal')],
    plots: [
      { id: 'smi', label: 'SMI', color: '#2962ff' },
      { id: 'sig', label: 'Signal', color: '#ff6d00' },
    ],
    calc: (c, i) => {
      const pc = ta.change(c.c);
      const ds = (x: Arr) => ta.ema(ta.ema(x, n(i.long)), n(i.short));
      const smi = ta.div(ds(pc), ds(pc.map(Math.abs)));
      return { plots: { smi, sig: ta.ema(smi, n(i.sig)) } };
    },
  },
  {
    id: 'crsi',
    name: 'Connors RSI',
    short: 'CRSI',
    category: 'Oscillators',
    overlay: false,
    inputs: [LEN(3, 'rsi', 'RSI length'), LEN(2, 'streak', 'Up/down length'), LEN(100, 'rank', 'ROC length')],
    plots: [{ id: 'crsi', label: 'CRSI', color: '#2962ff' }],
    levels: [{ value: 70, style: 2 }, { value: 30, style: 2 }],
    levelFill: { from: 70, to: 30, color: 'rgba(33,150,243,0.08)' },
    calc: (c, i) => {
      const streak: number[] = [0];
      for (let k = 1; k < c.n; k++) {
        const s = streak[k - 1];
        streak[k] = c.c[k] > c.c[k - 1] ? (s >= 0 ? s + 1 : 1) : c.c[k] < c.c[k - 1] ? (s <= 0 ? s - 1 : -1) : 0;
      }
      const r1 = ta.rsi(c.c, n(i.rsi));
      const r2 = ta.rsi(streak, n(i.streak));
      const rc = ta.roc(c.c, 1);
      const len = n(i.rank);
      const pr = rc.map((v, k) => {
        if (k < len) return NaN;
        let cnt = 0;
        for (let j = k - len; j < k; j++) if (rc[j] < v) cnt++;
        return (100 * cnt) / len;
      });
      return { plots: { crsi: r1.map((v, k) => (v + r2[k] + pr[k]) / 3) } };
    },
  },
  {
    id: 'squeeze',
    name: 'Squeeze Momentum',
    short: 'SQZMOM',
    category: 'Volatility',
    overlay: false,
    inputs: [LEN(20, 'bbLen', 'BB length'), FLT('bbMult', 'BB mult', 2), LEN(20, 'kcLen', 'KC length'), FLT('kcMult', 'KC mult', 1.5)],
    plots: [
      { id: 'val', label: 'Momentum', color: '#26a69a', type: 'histogram' },
      { id: 'sqz', label: 'Squeeze', color: '#787b86', type: 'circles' },
    ],
    calc: (c, i) => {
      const bl = n(i.bbLen),
        kl = n(i.kcLen);
      const basis = ta.sma(c.c, bl);
      const dev = ta.mul(ta.stdev(c.c, bl), n(i.bbMult));
      const kcMa = ta.sma(c.c, kl);
      const rng = ta.mul(ta.sma(ta.trueRange(c.h, c.l, c.c), kl), n(i.kcMult));
      const hh = ta.highest(c.h, kl),
        ll = ta.lowest(c.l, kl);
      const mid = hh.map((h, k) => ((h + ll[k]) / 2 + kcMa[k]) / 2);
      const val = ta.linreg(ta.sub(c.c, mid), kl);
      const on = basis.map((b, k) => b - dev[k] > kcMa[k] - rng[k] && b + dev[k] < kcMa[k] + rng[k]);
      return {
        plots: { val, sqz: val.map(() => 0) },
        colors: {
          val: val.map((v, k) => (v > 0 ? (v > (val[k - 1] ?? 0) ? '#00e676' : '#00796b') : v < (val[k - 1] ?? 0) ? '#ff1744' : '#b71c1c')),
          sqz: on.map((o) => (o ? '#f23645' : '#787b86')),
        },
      };
    },
  },
  // ------------------------------------------------------------------ Volatility
  {
    id: 'atr',
    name: 'Average True Range',
    short: 'ATR',
    category: 'Volatility',
    overlay: false,
    inputs: [LEN(14), { id: 'smoothing', label: 'Smoothing', type: 'select', default: 'RMA', options: ['RMA', 'SMA', 'EMA', 'WMA'] }],
    plots: [{ id: 'atr', label: 'ATR', color: '#b71c1c' }],
    calc: (c, i) => ({ plots: { atr: maByType(String(i.smoothing), ta.trueRange(c.h, c.l, c.c), n(i.length)) } }),
  },
  {
    id: 'stdev',
    name: 'Standard Deviation',
    short: 'StdDev',
    category: 'Volatility',
    overlay: false,
    inputs: [LEN(20), SRC()],
    plots: [{ id: 'sd', label: 'StdDev', color: '#2962ff' }],
    calc: (c, i) => ({ plots: { sd: ta.stdev(c.src(String(i.source)), n(i.length)) } }),
  },
  {
    id: 'hv',
    name: 'Historical Volatility',
    short: 'HV',
    category: 'Volatility',
    overlay: false,
    inputs: [LEN(10)],
    plots: [{ id: 'hv', label: 'HV', color: '#2962ff' }],
    calc: (c, i) => {
      const per = c.intraday ? (365 * 86400) / c.intervalSec / 3 : c.intervalSec >= 7 * 86400 ? 52 : 252;
      const lr = c.c.map((x, k) => (k ? Math.log(x / c.c[k - 1]) : NaN));
      return { plots: { hv: ta.stdev(lr, n(i.length)).map((v) => 100 * v * Math.sqrt(per)) } };
    },
  },
  {
    id: 'bbw',
    name: 'Bollinger BandWidth',
    short: 'BBW',
    category: 'Volatility',
    overlay: false,
    inputs: [LEN(20), SRC(), FLT('mult', 'StdDev', 2)],
    plots: [{ id: 'bbw', label: 'BBW', color: '#2962ff' }],
    calc: (c, i) => {
      const s = c.src(String(i.source));
      const b = ta.sma(s, n(i.length));
      const d = ta.mul(ta.stdev(s, n(i.length)), n(i.mult));
      return { plots: { bbw: b.map((v, k) => (2 * d[k]) / v) } };
    },
  },
  {
    id: 'bbpct',
    name: 'Bollinger Bands %B',
    short: '%B',
    category: 'Volatility',
    overlay: false,
    inputs: [LEN(20), SRC(), FLT('mult', 'StdDev', 2)],
    plots: [{ id: 'b', label: '%B', color: '#22ab94' }],
    levels: [{ value: 1, style: 2 }, { value: 0.5, style: 1 }, { value: 0, style: 2 }],
    levelFill: { from: 1, to: 0, color: 'rgba(38,166,154,0.08)' },
    calc: (c, i) => {
      const s = c.src(String(i.source));
      const b = ta.sma(s, n(i.length));
      const d = ta.mul(ta.stdev(s, n(i.length)), n(i.mult));
      return { plots: { b: s.map((x, k) => (x - (b[k] - d[k])) / (2 * d[k])) } };
    },
  },
  {
    id: 'mass',
    name: 'Mass Index',
    short: 'Mass',
    category: 'Volatility',
    overlay: false,
    inputs: [LEN(10)],
    plots: [{ id: 'mi', label: 'Mass Index', color: '#2962ff' }],
    calc: (c, i) => {
      const span = ta.sub(c.h, c.l);
      const e1 = ta.ema(span, 9);
      return { plots: { mi: ta.sum(ta.div(e1, ta.ema(e1, 9)), n(i.length)) } };
    },
  },
  // ------------------------------------------------------------------ Volume
  {
    id: 'volume',
    name: 'Volume',
    short: 'Vol',
    category: 'Volume',
    overlay: false,
    inputs: [LEN(20, 'maLen', 'MA length'), { id: 'showMa', label: 'Show MA', type: 'bool', default: true }],
    plots: [
      { id: 'vol', label: 'Volume', color: '#26a69a', type: 'histogram' },
      { id: 'ma', label: 'Volume MA', color: '#2962ff' },
    ],
    precision: 0,
    calc: (c, i) => ({
      plots: { vol: c.v, ma: i.showMa ? ta.sma(c.v, n(i.maLen)) : new Array(c.n).fill(NaN) },
      colors: { vol: c.c.map((x, k) => (x >= c.o[k] ? 'rgba(38,166,154,0.6)' : 'rgba(239,83,80,0.6)')) },
    }),
  },
  {
    id: 'obv',
    name: 'On Balance Volume',
    short: 'OBV',
    category: 'Volume',
    overlay: false,
    inputs: [{ id: 'maType', label: 'Smoothing', type: 'select', default: 'None', options: ['None', ...MA_TYPES] }, LEN(14, 'maLen', 'Smoothing length')],
    plots: [
      { id: 'obv', label: 'OBV', color: '#2962ff' },
      { id: 'ma', label: 'Smoothing', color: '#fdd835' },
    ],
    precision: 0,
    calc: (c, i) => {
      const o = ta.obv(c.c, c.v);
      return { plots: { obv: o, ma: i.maType === 'None' ? new Array(c.n).fill(NaN) : maByType(String(i.maType), o, n(i.maLen)) } };
    },
  },
  {
    id: 'mfi',
    name: 'Money Flow Index',
    short: 'MFI',
    category: 'Volume',
    overlay: false,
    inputs: [LEN(14)],
    plots: [{ id: 'mfi', label: 'MF', color: '#7e57c2' }],
    levels: [{ value: 80, style: 2 }, { value: 20, style: 2 }],
    levelFill: { from: 80, to: 20, color: 'rgba(126,87,194,0.08)' },
    calc: (c, i) => ({ plots: { mfi: ta.mfi(c.src('hlc3'), c.v, n(i.length)) } }),
  },
  {
    id: 'cmf',
    name: 'Chaikin Money Flow',
    short: 'CMF',
    category: 'Volume',
    overlay: false,
    inputs: [LEN(20)],
    plots: [{ id: 'cmf', label: 'CMF', color: '#43a047' }],
    levels: [{ value: 0, style: 1 }],
    calc: (c, i) => {
      const mfv = c.c.map((x, k) => (c.h[k] - c.l[k] ? ((x - c.l[k] - (c.h[k] - x)) / (c.h[k] - c.l[k])) * c.v[k] : 0));
      return { plots: { cmf: ta.div(ta.sum(mfv, n(i.length)), ta.sum(c.v, n(i.length))) } };
    },
  },
  {
    id: 'ad',
    name: 'Accumulation/Distribution',
    short: 'Accum/Dist',
    category: 'Volume',
    overlay: false,
    inputs: [],
    plots: [{ id: 'ad', label: 'A/D', color: '#999915' }],
    precision: 0,
    calc: (c) => ({ plots: { ad: ta.accDist(c.h, c.l, c.c, c.v) } }),
  },
  {
    id: 'chaikinosc',
    name: 'Chaikin Oscillator',
    short: 'Chaikin Osc',
    category: 'Volume',
    overlay: false,
    inputs: [LEN(3, 'fast', 'Fast'), LEN(10, 'slow', 'Slow')],
    plots: [{ id: 'co', label: 'Chaikin Osc', color: '#ec407a' }],
    levels: [{ value: 0, style: 1 }],
    precision: 0,
    calc: (c, i) => {
      const ad = ta.accDist(c.h, c.l, c.c, c.v);
      return { plots: { co: ta.sub(ta.ema(ad, n(i.fast)), ta.ema(ad, n(i.slow))) } };
    },
  },
  {
    id: 'efi',
    name: 'Elder Force Index',
    short: 'EFI',
    category: 'Volume',
    overlay: false,
    inputs: [LEN(13)],
    plots: [{ id: 'efi', label: 'EFI', color: '#f23645' }],
    levels: [{ value: 0, style: 1 }],
    precision: 0,
    calc: (c, i) => ({ plots: { efi: ta.ema(ta.change(c.c).map((v, k) => v * c.v[k]), n(i.length)) } }),
  },
  {
    id: 'eom',
    name: 'Ease of Movement',
    short: 'EOM',
    category: 'Volume',
    overlay: false,
    inputs: [LEN(14), { id: 'div', label: 'Divisor', type: 'int', default: 10000, min: 1, max: 1e9 }],
    plots: [{ id: 'eom', label: 'EOM', color: '#43a047' }],
    levels: [{ value: 0, style: 1 }],
    calc: (c, i) => {
      const hl2 = c.src('hl2');
      const raw = hl2.map((v, k) => (k && c.v[k] ? (n(i.div) * (v - hl2[k - 1]) * (c.h[k] - c.l[k])) / c.v[k] : NaN));
      return { plots: { eom: ta.sma(raw, n(i.length)) } };
    },
  },
  {
    id: 'pvt',
    name: 'Price Volume Trend',
    short: 'PVT',
    category: 'Volume',
    overlay: false,
    inputs: [],
    plots: [{ id: 'pvt', label: 'PVT', color: '#2962ff' }],
    precision: 0,
    calc: (c) => ({ plots: { pvt: ta.cum(c.c.map((x, k) => (k ? ((x - c.c[k - 1]) / c.c[k - 1]) * c.v[k] : 0))) } }),
  },
  {
    id: 'volosc',
    name: 'Volume Oscillator',
    short: 'Volume Osc',
    category: 'Volume',
    overlay: false,
    inputs: [LEN(5, 'short', 'Short length'), LEN(10, 'long', 'Long length')],
    plots: [{ id: 'vo', label: 'Volume Osc', color: '#2962ff' }],
    levels: [{ value: 0, style: 1 }],
    calc: (c, i) => {
      const s = ta.ema(c.v, n(i.short)),
        l = ta.ema(c.v, n(i.long));
      return { plots: { vo: s.map((v, k) => (100 * (v - l[k])) / l[k]) } };
    },
  },
  {
    id: 'netvol',
    name: 'Net Volume',
    short: 'Net Vol',
    category: 'Volume',
    overlay: false,
    inputs: [],
    plots: [{ id: 'nv', label: 'Net volume', color: '#2962ff' }],
    precision: 0,
    calc: (c) => ({ plots: { nv: c.c.map((x, k) => (k ? Math.sign(x - c.c[k - 1]) * c.v[k] : 0)) } }),
  },
  {
    id: 'rvol',
    name: 'Relative Volume',
    short: 'RVOL',
    category: 'Volume',
    overlay: false,
    inputs: [LEN(20)],
    plots: [{ id: 'rv', label: 'RVOL', color: '#2962ff', type: 'histogram' }],
    levels: [{ value: 1, style: 2 }],
    calc: (c, i) => {
      const rv = ta.div(c.v, ta.shift(ta.sma(c.v, n(i.length)), 1));
      return { plots: { rv }, colors: { rv: rv.map((v) => (v >= 2 ? '#ff9800' : v >= 1 ? '#26a69a' : '#787b86')) } };
    },
  },
  {
    id: 'bop',
    name: 'Balance of Power',
    short: 'BOP',
    category: 'Momentum',
    overlay: false,
    inputs: [],
    plots: [{ id: 'bop', label: 'BOP', color: '#f23645' }],
    levels: [{ value: 0, style: 1 }],
    calc: (c) => ({ plots: { bop: c.c.map((x, k) => (c.h[k] - c.l[k] ? (x - c.o[k]) / (c.h[k] - c.l[k]) : 0)) } }),
  },
  {
    id: 'adr',
    name: 'Average Day Range',
    short: 'ADR',
    category: 'Volatility',
    overlay: false,
    inputs: [LEN(14)],
    plots: [{ id: 'adr', label: 'ADR', color: '#2962ff' }],
    calc: (c, i) => ({ plots: { adr: ta.sma(ta.sub(c.h, c.l), n(i.length)) } }),
  },
];

function pivotLevels(type: string, h: number, l: number, c: number, openCur: number, _o: number): Record<string, number> {
  const r = h - l;
  if (type === 'Fibonacci') {
    const p = (h + l + c) / 3;
    return { p, r1: p + 0.382 * r, s1: p - 0.382 * r, r2: p + 0.618 * r, s2: p - 0.618 * r, r3: p + r, s3: p - r };
  }
  if (type === 'Woodie') {
    const p = (h + l + 2 * openCur) / 4;
    return { p, r1: 2 * p - l, s1: 2 * p - h, r2: p + r, s2: p - r, r3: h + 2 * (p - l), s3: l - 2 * (h - p) };
  }
  if (type === 'Camarilla') {
    const p = (h + l + c) / 3;
    return { p, r1: c + (r * 1.1) / 12, s1: c - (r * 1.1) / 12, r2: c + (r * 1.1) / 6, s2: c - (r * 1.1) / 6, r3: c + (r * 1.1) / 4, s3: c - (r * 1.1) / 4 };
  }
  const p = (h + l + c) / 3;
  return { p, r1: 2 * p - l, s1: 2 * p - h, r2: p + r, s2: p - r, r3: h + 2 * (p - l), s3: l - 2 * (h - p) };
}

export const INDICATOR_MAP: Record<string, IndicatorDef> = Object.fromEntries(INDICATORS.map((d) => [d.id, d]));

export function defaultInputs(def: IndicatorDef): Inputs {
  return Object.fromEntries(def.inputs.map((i) => [i.id, i.default]));
}

export const SOURCES = ['open', 'high', 'low', 'close', 'hl2', 'hlc3', 'ohlc4', 'hlcc4'];

export function buildCtx(bars: Bar[], intervalSec: number, intraday: boolean, gmtOffsetSec: number, opts: { tz?: string; regular?: [number, number]; symbol?: string } = {}): Ctx {
  const t = bars.map((b) => b.t),
    o = bars.map((b) => b.o),
    h = bars.map((b) => b.h),
    l = bars.map((b) => b.l),
    c = bars.map((b) => b.c),
    v = bars.map((b) => b.v);
  const cache: Record<string, Arr> = {};
  const src = (name: string): Arr => {
    if (cache[name]) return cache[name];
    let r: Arr;
    switch (name) {
      case 'open':
        r = o;
        break;
      case 'high':
        r = h;
        break;
      case 'low':
        r = l;
        break;
      case 'hl2':
        r = h.map((x, i) => (x + l[i]) / 2);
        break;
      case 'hlc3':
        r = h.map((x, i) => (x + l[i] + c[i]) / 3);
        break;
      case 'ohlc4':
        r = h.map((x, i) => (o[i] + x + l[i] + c[i]) / 4);
        break;
      case 'hlcc4':
        r = h.map((x, i) => (x + l[i] + 2 * c[i]) / 4);
        break;
      case 'volume':
        r = v;
        break;
      default:
        r = c;
    }
    return (cache[name] = r);
  };
  let localCache: Arr | undefined;
  const local = () => (localCache ??= intraday ? t.map((x) => x + (opts.tz ? tzOffset(x, opts.tz) : gmtOffsetSec)) : t);
  const periodKey = (i: number, period: 'D' | 'W' | 'M' | 'Q' | 'Y') => {
    const loc = local()[i];
    const day = Math.floor(loc / 86400);
    if (period === 'D') return day;
    if (period === 'W') return Math.floor((day + 3) / 7); // weeks starting Monday
    const d = new Date(day * 86400000);
    if (period === 'M') return d.getUTCFullYear() * 12 + d.getUTCMonth();
    if (period === 'Q') return d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3);
    return d.getUTCFullYear();
  };
  return { n: bars.length, t, o, h, l, c, v, src, periodKey, intervalSec, intraday, local, regular: intraday ? opts.regular : undefined, symbol: opts.symbol };
}

export function runIndicator(def: IndicatorDef, ctx: Ctx, inputs: Inputs): Output {
  try {
    return def.calc(ctx, { ...defaultInputs(def), ...inputs });
  } catch (e) {
    console.error('Indicator failed', def.id, e);
    return { plots: {} };
  }
}

export const CATEGORIES = ['Moving averages', 'Trend', 'Oscillators', 'Momentum', 'Volume', 'Volatility', 'Bands & channels', 'Other'] as const;
