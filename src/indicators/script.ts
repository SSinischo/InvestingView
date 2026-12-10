// User-defined indicators written in JavaScript ("Pine-lite").
import * as ta from './ta';
import { maByType, type Ctx, type Marker, type Output } from './registry';

export interface ScriptMeta {
  overlay: boolean;
  plots: { id: string; label: string; color: string; type?: string }[];
  levels: { value: number; color?: string }[];
  inputs: { name: string; default: number | string | boolean }[];
  error?: string;
}

export const SCRIPT_TEMPLATE = `// StonksView script: JavaScript with TradingView-like helpers.
// Series: open, high, low, close, volume, hl2, hlc3, ohlc4, time (arrays)
// ta.*: sma ema wma rma hma vwma dema tema stdev highest lowest rsi atr cci roc change linreg crossover crossunder ...
// plot(series, title, color, type?)  type: 'line' | 'histogram' | 'circles' | 'step' | 'area'
// hline(value, color?)   overlay(true|false)   input(name, default)   marker(i, 'above'|'below', color, text?)
overlay(true);
const fastLen = input('Fast length', 12);
const slowLen = input('Slow length', 26);
const fast = ta.ema(close, fastLen);
const slow = ta.ema(close, slowLen);
plot(fast, 'Fast EMA', '#2962ff');
plot(slow, 'Slow EMA', '#ff6d00');
for (let i = 1; i < close.length; i++) {
  if (fast[i - 1] < slow[i - 1] && fast[i] >= slow[i]) marker(i, 'below', '#089981', 'Buy');
  if (fast[i - 1] > slow[i - 1] && fast[i] <= slow[i]) marker(i, 'above', '#f23645', 'Sell');
}
`;

const PALETTE = ['#2962ff', '#ff6d00', '#089981', '#f23645', '#9c27b0', '#fbc02d', '#00bcd4'];

const taApi = {
  ...ta,
  ma: maByType,
  crossover: (a: number[], b: number[] | number) =>
    a.map((v, i) => {
      const bi = typeof b === 'number' ? b : b[i];
      const bp = typeof b === 'number' ? b : b[i - 1];
      return i > 0 && a[i - 1] <= bp && v > bi ? 1 : 0;
    }),
  crossunder: (a: number[], b: number[] | number) =>
    a.map((v, i) => {
      const bi = typeof b === 'number' ? b : b[i];
      const bp = typeof b === 'number' ? b : b[i - 1];
      return i > 0 && a[i - 1] >= bp && v < bi ? 1 : 0;
    }),
  macd: (src: number[], fast = 12, slow = 26, signal = 9) => {
    const m = ta.sub(ta.ema(src, fast), ta.ema(src, slow));
    const s = ta.ema(m, signal);
    return { macd: m, signal: s, hist: ta.sub(m, s) };
  },
  bb: (src: number[], len = 20, mult = 2) => {
    const b = ta.sma(src, len);
    const d = ta.mul(ta.stdev(src, len), mult);
    return { basis: b, upper: ta.add(b, d), lower: ta.sub(b, d) };
  },
};

function execute(code: string, ctx: Ctx, inputValues: Record<string, unknown>) {
  const meta: ScriptMeta = { overlay: true, plots: [], levels: [], inputs: [] };
  const plots: Record<string, number[]> = {};
  const colors: Record<string, (string | undefined)[]> = {};
  const markers: Marker[] = [];
  const api = {
    ta: taApi,
    open: ctx.o,
    high: ctx.h,
    low: ctx.l,
    close: ctx.c,
    volume: ctx.v,
    time: ctx.t,
    hl2: ctx.src('hl2'),
    hlc3: ctx.src('hlc3'),
    ohlc4: ctx.src('ohlc4'),
    bar_count: ctx.n,
    overlay: (v: boolean) => {
      meta.overlay = !!v;
    },
    input: (name: string, def: number | string | boolean) => {
      meta.inputs.push({ name, default: def });
      const v = inputValues[`in_${name}`];
      return v === undefined ? def : typeof def === 'number' ? Number(v) : v;
    },
    plot: (series: number[] | number, title?: string, color?: string, type?: string, barColors?: (string | undefined)[]) => {
      const id = `p${meta.plots.length}`;
      const arr = typeof series === 'number' ? new Array(ctx.n).fill(series) : Array.from(series, Number);
      plots[id] = arr.length === ctx.n ? arr : arr.concat(new Array(Math.max(0, ctx.n - arr.length)).fill(NaN)).slice(0, ctx.n);
      if (barColors) colors[id] = barColors;
      meta.plots.push({ id, label: title ?? id, color: color ?? PALETTE[meta.plots.length % PALETTE.length], type });
    },
    hline: (value: number, color?: string) => meta.levels.push({ value, color }),
    marker: (i: number, pos: 'above' | 'below', color = '#2962ff', text?: string) =>
      markers.push({ i, position: pos === 'above' ? 'aboveBar' : 'belowBar', shape: pos === 'above' ? 'arrowDown' : 'arrowUp', color, text }),
    nz: (v: number, d = 0) => (Number.isFinite(v) ? v : d),
    na: NaN,
  };
  const fn = new Function(...Object.keys(api), `"use strict";\n${code}`);
  fn(...Object.values(api));
  return { meta, output: { plots, colors, markers } as Output };
}

export function analyzeScript(code: string, ctx: Ctx, inputs: Record<string, unknown> = {}): ScriptMeta {
  try {
    return execute(code, ctx, inputs).meta;
  } catch (e) {
    return { overlay: true, plots: [], levels: [], inputs: [], error: (e as Error).message };
  }
}

export function runScript(code: string, ctx: Ctx, inputs: Record<string, unknown>): Output {
  try {
    return execute(code, ctx, inputs).output;
  } catch (e) {
    console.warn('Script error', e);
    return { plots: {} };
  }
}
