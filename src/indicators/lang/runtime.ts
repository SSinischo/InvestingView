// StonksScript interpreter. The script runs once per bar, oldest to newest, the way Pine Script does:
// plain variables start fresh on every bar, `keep` variables carry over, and `x[1]` reads a value from earlier bars.
import type { Ctx, Marker, Output } from '../registry';
import { ScriptError } from './lexer';
import { parse, type Expr, type Program, type Stmt } from './parser';
import * as S from './series';
import { NAMED_COLORS, fade, gradient, parseColor, rgba, toHex } from './colors';

type CallExpr = Extract<Expr, { k: 'call' }>;
type DefStmt = Extract<Stmt, { k: 'def' }>;

export interface FnVal {
  kind: 'fn';
  name: string;
  params: Param[];
  impl: (rt: Runtime, a: Val[], node: CallExpr) => Val;
  members?: Record<string, Val>;
  doc?: string;
}
interface UserFn {
  kind: 'ufn';
  def: DefStmt;
}
interface Handle {
  kind: 'plot' | 'hline';
  id: string;
  value: number;
}
interface NS {
  kind: 'ns';
  name: string;
  members: Record<string, Val>;
}
export type Val = number | boolean | string | Val[] | FnVal | UserFn | Handle | NS;

interface Param {
  name: string;
  /** Default value; a string starting with '@' names a price series (e.g. '@close'). */
  def?: Val;
  rest?: boolean;
  optional?: boolean;
}

export interface InputMeta {
  name: string;
  type: 'int' | 'float' | 'bool' | 'string' | 'select' | 'source' | 'color';
  default: number | string | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
}

export interface LangPlot {
  id: string;
  label: string;
  color: string;
  type?: string;
  width?: number;
  style?: 0 | 1 | 2 | 3;
}

export interface LangMeta {
  title?: string;
  overlay: boolean;
  precision?: number;
  minMax?: [number, number];
  plots: LangPlot[];
  levels: { value: number; color?: string; style?: 0 | 1 | 2 | 3; title?: string; width?: number }[];
  fills: { from: string; to: string; color: string; colorDown?: string }[];
  levelFill?: { from: number; to: number; color: string };
  inputs: InputMeta[];
  logs: string[];
}

export interface LangResult {
  meta: LangMeta;
  output: Output;
}

const fin = Number.isFinite;
const MAX_OPS = 40_000_000;
const MAX_LOOP = 100_000;
const MAX_LOGS = 300;
const PALETTE = ['#2962ff', '#ff6d00', '#089981', '#f23645', '#9c27b0', '#fbc02d', '#00bcd4'];
export const SOURCE_NAMES = ['open', 'high', 'low', 'close', 'hl2', 'hlc3', 'ohlc4', 'hlcc4', 'volume'];

// ------------------------------------------------------------------ value helpers
export function num(v: Val | undefined): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v && typeof v === 'object' && !Array.isArray(v) && v.kind === 'hline') return v.value;
  return NaN;
}

export function truthy(v: Val | undefined): boolean {
  if (typeof v === 'number') return fin(v) && v !== 0;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.length > 0;
  if (Array.isArray(v)) return v.length > 0;
  return v !== undefined;
}

export function fmtNum(v: number): string {
  if (!fin(v)) return Number.isNaN(v) ? 'na' : v > 0 ? 'inf' : '-inf';
  if (Number.isInteger(v)) return String(v);
  return String(+v.toPrecision(10));
}

export function str(v: Val | undefined): string {
  if (v === undefined) return 'na';
  if (typeof v === 'number') return fmtNum(v);
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return `[${v.map((x) => (typeof x === 'string' ? `'${x}'` : str(x))).join(', ')}]`;
  if (v.kind === 'fn') return `<function ${v.name}>`;
  if (v.kind === 'ufn') return `<function ${v.def.name}>`;
  if (v.kind === 'ns') return `<${v.name}>`;
  return v.kind === 'plot' ? '<plot>' : fmtNum(v.value);
}

function typeName(v: Val | undefined): string {
  if (v === undefined) return 'nothing';
  if (typeof v === 'number') return Number.isNaN(v) ? 'na' : 'a number';
  if (typeof v === 'boolean') return 'True/False';
  if (typeof v === 'string') return 'text';
  if (Array.isArray(v)) return 'a list';
  if (v.kind === 'fn' || v.kind === 'ufn') return 'a function';
  if (v.kind === 'ns') return `the '${v.name}' group`;
  return `a ${v.kind}`;
}

function equal(a: Val, b: Val): boolean {
  if (typeof a === 'number' || typeof b === 'number' || typeof a === 'boolean' || typeof b === 'boolean') {
    if ((typeof a === 'number' || typeof a === 'boolean') && (typeof b === 'number' || typeof b === 'boolean')) {
      const x = num(a),
        y = num(b);
      return (Number.isNaN(x) && Number.isNaN(y)) || x === y;
    }
    return false;
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  return a === b;
}

function formatSpec(v: Val, fmt?: string): string {
  if (!fmt) return str(v);
  const m = /^(\+)?(,)?(?:\.(\d+))?([f%d])?$/.exec(fmt);
  const x = num(v);
  if (!m || !fin(x)) return str(v);
  const [, plus, comma, digits, kind] = m;
  let n = x;
  let suffix = '';
  if (kind === '%') {
    n *= 100;
    suffix = '%';
  }
  const d = kind === 'd' ? 0 : digits !== undefined ? Number(digits) : kind ? 6 : undefined;
  const sign = plus && n > 0 ? '+' : '';
  const s = comma
    ? n.toLocaleString('en-US', d === undefined ? undefined : { minimumFractionDigits: d, maximumFractionDigits: d })
    : d === undefined
      ? fmtNum(n)
      : n.toFixed(d);
  return sign + s + suffix;
}

function levenshtein(a: string, b: string) {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

export function didYouMean(name: string, candidates: Iterable<string>): string {
  let best = '';
  let bestD = Infinity;
  const lower = name.toLowerCase();
  for (const c of candidates) {
    const d = c.toLowerCase() === lower ? 0 : levenshtein(lower, c.toLowerCase());
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  const limit = name.length <= 3 ? 1 : name.length <= 6 ? 2 : 3;
  return bestD <= limit ? ` Did you mean '${best}'?` : '';
}

// Names people bring from Pine Script, with what to use here.
const PINE_HINTS: Record<string, string> = {
  plotshape: "use mark(...), buy(...) or sell(...) to put a marker on a bar",
  plotchar: 'use mark(...) to put a marker on a bar',
  plotarrow: 'use buy(...) or sell(...) to draw an arrow',
  label: 'use mark(text, ...) to write text on a bar',
  strategy: 'strategies (backtesting) are not supported yet; use buy()/sell() markers to show signals',
  request: 'other symbols and timeframes are not available to scripts yet',
  security: 'other symbols and timeframes are not available to scripts yet',
  var: "use 'keep' (keep total = 0) for a value that carries over from bar to bar",
  alertcondition: 'alerts from scripts are not supported yet',
  table: 'tables are not supported; use print() to see values',
  line: 'drawing lines from scripts is not supported; use plot() or hline()',
  box: 'boxes are not supported; use fill() between two plots',
};

// ------------------------------------------------------------------ builtins
function sig(spec: string): Param[] {
  if (!spec.trim()) return [];
  return spec.split(',').map((raw) => {
    const s = raw.trim();
    if (s.startsWith('*')) return { name: s.slice(1), rest: true };
    const eq = s.indexOf('=');
    if (eq < 0) return { name: s };
    const name = s.slice(0, eq).trim();
    const d = s.slice(eq + 1).trim();
    let def: Val;
    if (d === 'None') return { name, optional: true };
    if (d === 'True' || d === 'False') def = d === 'True';
    else if (/^-?[\d.]+$/.test(d)) def = Number(d);
    else if (/^'.*'$/.test(d)) def = d.slice(1, -1);
    else def = '@' + d; // a price series, read at call time
    return { name, def };
  });
}

const ALIASES: Record<string, string> = { len: 'length', src: 'source', colour: 'color', text_color: 'color', linewidth: 'width', title: 'title' };

function fn(name: string, spec: string, impl: FnVal['impl'], doc?: string): FnVal {
  return { kind: 'fn', name, params: sig(spec), impl, doc };
}

/** A stateful series function: gets its own state object per call site. */
function sfn(name: string, spec: string, impl: (st: S.St, bar: number, a: Val[], rt: Runtime, node: CallExpr) => Val, doc?: string): FnVal {
  return fn(name, spec, (rt, a, node) => impl(rt.state(node), rt.bar, a, rt, node), doc);
}

const N = num;
const list = (v: Val, what: string): Val[] => {
  if (Array.isArray(v)) return v;
  throw new ScriptError(`${what} needs a list, not ${typeName(v)}`);
};
const color = (v: Val): string | undefined => {
  if (typeof v !== 'string' || !v) return undefined;
  return v;
};

const SERIES: Record<string, (rt: Runtime, b: number) => Val> = {
  open: (rt, b) => rt.ctx.o[b],
  high: (rt, b) => rt.ctx.h[b],
  low: (rt, b) => rt.ctx.l[b],
  close: (rt, b) => rt.ctx.c[b],
  volume: (rt, b) => rt.ctx.v[b],
  hl2: (rt, b) => (rt.ctx.h[b] + rt.ctx.l[b]) / 2,
  hlc3: (rt, b) => (rt.ctx.h[b] + rt.ctx.l[b] + rt.ctx.c[b]) / 3,
  ohlc4: (rt, b) => (rt.ctx.o[b] + rt.ctx.h[b] + rt.ctx.l[b] + rt.ctx.c[b]) / 4,
  hlcc4: (rt, b) => (rt.ctx.h[b] + rt.ctx.l[b] + 2 * rt.ctx.c[b]) / 4,
  time: (rt, b) => rt.ctx.t[b],
  bar_index: (_rt, b) => b,
  year: (rt, b) => rt.date(b).getUTCFullYear(),
  month: (rt, b) => rt.date(b).getUTCMonth() + 1,
  day: (rt, b) => rt.date(b).getUTCDate(),
  hour: (rt, b) => rt.date(b).getUTCHours(),
  minute: (rt, b) => rt.date(b).getUTCMinutes(),
  weekday: (rt, b) => (rt.date(b).getUTCDay() + 6) % 7,
  is_first: (_rt, b) => b === 0,
  is_last: (rt, b) => b === rt.n - 1,
  is_new_day: (rt, b) => b === 0 || rt.ctx.periodKey(b, 'D') !== rt.ctx.periodKey(b - 1, 'D'),
  is_new_week: (rt, b) => b === 0 || rt.ctx.periodKey(b, 'W') !== rt.ctx.periodKey(b - 1, 'W'),
  is_new_month: (rt, b) => b === 0 || rt.ctx.periodKey(b, 'M') !== rt.ctx.periodKey(b - 1, 'M'),
};

const CONSTANTS: Record<string, (rt: Runtime) => Val> = {
  na: () => NaN,
  bar_count: (rt) => rt.n,
  symbol: (rt) => rt.ctx.symbol ?? '',
  interval_seconds: (rt) => rt.ctx.intervalSec,
  is_intraday: (rt) => rt.ctx.intraday,
  pi: () => Math.PI,
  e: () => Math.E,
  inf: () => Infinity,
  above: () => 'above',
  below: () => 'below',
};

const math1 = (name: string, f: (x: number) => number) => fn(name, 'x', (_rt, [x]) => f(N(x)));

function minMax(name: string, pick: (a: number, b: number) => number): FnVal {
  return fn(name, '*values', (_rt, [vals]) => {
    let xs = vals as Val[];
    if (xs.length === 1 && Array.isArray(xs[0])) xs = xs[0];
    if (!xs.length) throw new ScriptError(`${name}() needs at least one value`);
    let best = NaN;
    for (const v of xs) {
      const x = N(v);
      if (!fin(x)) continue;
      best = fin(best) ? pick(best, x) : x;
    }
    return best;
  });
}

function rangeList(a: Val[]): number[] {
  const [x, y, z] = (a[0] as Val[]).map(N);
  const start = (a[0] as Val[]).length >= 2 ? x : 0;
  const stop = (a[0] as Val[]).length >= 2 ? y : x;
  const step = (a[0] as Val[]).length >= 3 ? z : 1;
  if (!fin(start) || !fin(stop) || !fin(step)) throw new ScriptError('range() needs numbers');
  if (step === 0) throw new ScriptError("range() step can't be 0");
  const out: number[] = [];
  for (let i = start; step > 0 ? i < stop : i > stop; i += step) {
    out.push(i);
    if (out.length > MAX_LOOP) throw new ScriptError(`range() is too long (over ${MAX_LOOP} numbers)`);
  }
  return out;
}

function makeInput(type: InputMeta['type'] | 'auto'): FnVal {
  const spec = type === 'source' ? "title, default='close'" : type === 'bool' ? 'title, default=False' : 'title, default=None, min=None, max=None, step=None, options=None';
  return fn(`input${type === 'auto' ? '' : '.' + type}`, spec, (rt, a, node) => {
    const title = str(a[0]);
    let def = a[1];
    if (type === 'source') {
      // input.source("Source", close) passes the current close value; read the name instead.
      const dn = node.args[1] ?? node.kw.find((k) => k.name === 'default')?.v;
      def = dn?.k === 'name' && SOURCE_NAMES.includes(dn.id) ? dn.id : typeof def === 'string' ? def : 'close';
      if (!SOURCE_NAMES.includes(def as string)) throw new ScriptError(`input.source() default must be one of: ${SOURCE_NAMES.join(', ')}`);
    }
    if (def === undefined) throw new ScriptError(`input("${title}", ...) needs a default value`);
    const options = a[5] !== undefined ? list(a[5], 'options').map((o) => str(o)) : undefined;
    let t: InputMeta['type'];
    if (type === 'auto') {
      if (options) t = 'select';
      else if (typeof def === 'boolean') t = 'bool';
      else if (typeof def === 'number') {
        // 3.0 is a decimal setting even though it equals 3; so is any setting with a fractional step.
        const dn = node.args[1] ?? node.kw.find((k) => k.name === 'default')?.v;
        const written = dn?.k === 'num' ? !!dn.float : dn?.k === 'unary' && dn.e.k === 'num' ? !!dn.e.float : false;
        t = Number.isInteger(def) && !written && !(fin(N(a[4])) && !Number.isInteger(N(a[4]))) ? 'int' : 'float';
      }
      else if (typeof def === 'string' && parseColor(def) && def.startsWith('#')) t = 'color';
      else t = 'string';
    } else t = type === 'string' && options ? 'select' : type;
    rt.registerInput({
      name: title,
      type: t,
      default: (typeof def === 'object' ? str(def) : def) as number | string | boolean,
      min: fin(N(a[2])) ? N(a[2]) : undefined,
      max: fin(N(a[3])) ? N(a[3]) : undefined,
      step: fin(N(a[4])) ? N(a[4]) : undefined,
      options: t === 'select' ? options : undefined,
    });
    const raw = rt.inputValues[`in_${title}`];
    let v: Val = raw === undefined || raw === '' ? (def as Val) : (raw as Val);
    if (t === 'int' || t === 'float') {
      v = Number(v);
      if (!fin(v)) v = N(def);
      if (t === 'int') v = Math.round(v);
    } else if (t === 'bool') v = v === true || v === 'true' || v === 'True' || v === 1;
    else v = String(v);
    if (t === 'source') {
      const name = String(v);
      const f = SERIES[SOURCE_NAMES.includes(name) ? name : 'close'];
      return f(rt, rt.bar);
    }
    return v;
  });
}

function buildBuiltins(): Record<string, Val> {
  const T: Record<string, FnVal> = {
    sma: sfn('sma', 'source, length', (st, bar, [x, n]) => S.sma(st, bar, N(x), N(n)), 'Simple moving average'),
    ema: sfn('ema', 'source, length', (st, bar, [x, n]) => S.ema(st, bar, N(x), N(n)), 'Exponential moving average'),
    rma: sfn('rma', 'source, length', (st, bar, [x, n]) => S.rma(st, bar, N(x), N(n)), "Wilder's moving average"),
    wma: sfn('wma', 'source, length', (st, bar, [x, n]) => S.wma(st, bar, N(x), N(n)), 'Weighted moving average'),
    hma: sfn('hma', 'source, length', (st, bar, [x, n]) => S.hma(st, bar, N(x), N(n)), 'Hull moving average'),
    dema: sfn('dema', 'source, length', (st, bar, [x, n]) => S.dema(st, bar, N(x), N(n))),
    tema: sfn('tema', 'source, length', (st, bar, [x, n]) => S.tema(st, bar, N(x), N(n))),
    vwma: sfn('vwma', 'source, length', (st, bar, [x, n], rt) => S.vwma(st, bar, N(x), rt.ctx.v[bar], N(n)), 'Volume-weighted moving average'),
    stdev: sfn('stdev', 'source, length', (st, bar, [x, n]) => S.stdev(st, bar, N(x), N(n))),
    variance: sfn('variance', 'source, length', (st, bar, [x, n]) => S.variance(st, bar, N(x), N(n))),
    median: sfn('median', 'source, length', (st, bar, [x, n]) => S.median(st, bar, N(x), N(n))),
    highest: sfn('highest', 'source, length=None', (st, bar, [x, n], rt, node) =>
      n === undefined ? S.highest(st, bar, rt.ctx.h[bar], N(x)) : S.highest(st, bar, N(x), N(n)),
    ),
    lowest: sfn('lowest', 'source, length=None', (st, bar, [x, n], rt) => (n === undefined ? S.lowest(st, bar, rt.ctx.l[bar], N(x)) : S.lowest(st, bar, N(x), N(n)))),
    bars_since_highest: sfn('bars_since_highest', 'source, length=None', (st, bar, [x, n], rt) =>
      n === undefined ? S.extremeBars(st, bar, rt.ctx.h[bar], N(x), true) : S.extremeBars(st, bar, N(x), N(n), true),
    ),
    bars_since_lowest: sfn('bars_since_lowest', 'source, length=None', (st, bar, [x, n], rt) =>
      n === undefined ? S.extremeBars(st, bar, rt.ctx.l[bar], N(x), false) : S.extremeBars(st, bar, N(x), N(n), false),
    ),
    change: sfn('change', 'source, length=1', (st, bar, [x, n]) => S.change(st, bar, N(x), N(n))),
    roc: sfn('roc', 'source, length', (st, bar, [x, n]) => S.roc(st, bar, N(x), N(n))),
    mom: sfn('mom', 'source, length', (st, bar, [x, n]) => S.change(st, bar, N(x), N(n))),
    rsi: sfn('rsi', 'source=close, length=14', (st, bar, [x, n]) => S.rsi(st, bar, N(x), N(n)), 'Relative strength index (0-100)'),
    cci: sfn('cci', 'source=hlc3, length=20', (st, bar, [x, n]) => S.cci(st, bar, N(x), N(n))),
    tr: fn('tr', '', (rt) => rt.tr(rt.bar)),
    atr: sfn('atr', 'length=14', (st, bar, [n], rt) => S.rma(st, bar, rt.tr(bar), N(n)), 'Average true range'),
    mfi: sfn('mfi', 'length=14, source=hlc3', (st, bar, [n, x], rt) => {
      const src = N(x);
      const ch = S.change(S.sub(st, 'c'), bar, src, 1);
      const v = rt.ctx.v[bar];
      const pos = S.sum(S.sub(st, 'p'), bar, fin(ch) ? (ch > 0 ? src * v : 0) : NaN, N(n));
      const neg = S.sum(S.sub(st, 'n'), bar, fin(ch) ? (ch < 0 ? src * v : 0) : NaN, N(n));
      if (!fin(pos) || !fin(neg)) return NaN;
      if (pos === 0 && neg === 0) return 50;
      return neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
    }),
    obv: sfn('obv', '', (st, bar, _a, rt) => {
      const c = rt.ctx.c;
      const v = rt.ctx.v[bar];
      return S.cum(st, bar, bar === 0 ? 0 : c[bar] > c[bar - 1] ? v : c[bar] < c[bar - 1] ? -v : 0);
    }),
    acc_dist: sfn('acc_dist', '', (st, bar, _a, rt) => {
      const { h, l, c, v } = rt.ctx;
      const r = h[bar] - l[bar];
      const mf = r ? ((c[bar] - l[bar] - (h[bar] - c[bar])) / r) * v[bar] : 0;
      return S.cum(st, bar, mf);
    }, 'Accumulation/Distribution line'),
    wpr: sfn('wpr', 'length=14', (st, bar, [n], rt) => {
      const hh = S.highest(S.sub(st, 'h'), bar, rt.ctx.h[bar], N(n));
      const ll = S.lowest(S.sub(st, 'l'), bar, rt.ctx.l[bar], N(n));
      return hh - ll ? (-100 * (hh - rt.ctx.c[bar])) / (hh - ll) : NaN;
    }, 'Williams %R (-100 to 0)'),
    alma: sfn('alma', 'source, length=9, offset=0.85, sigma=6', (st, bar, [x, n, off, sig]) => S.alma(st, bar, N(x), N(n), N(off), N(sig)), 'Arnaud Legoux moving average'),
    kama: sfn('kama', 'source, length=10, fast=2, slow=30', (st, bar, [x, n, f, s]) => S.kama(st, bar, N(x), N(n), N(f), N(s)), 'Kaufman adaptive moving average'),
    percentrank: sfn('percentrank', 'source, length=14', (st, bar, [x, n]) => S.percentrank(st, bar, N(x), N(n)), 'Percent rank over lookback window (0-100)'),
    psar: sfn('psar', 'start=0.02, inc=0.02, max=0.2', (st, bar, [s0, inc, mx], rt) => S.psar(st, bar, rt.ctx.h[bar], rt.ctx.l[bar], rt.ctx.c[bar], N(s0), N(inc), N(mx)), 'Parabolic SAR'),
    dmi: sfn('dmi', 'di_length=14, adx_length=14', (st, bar, [diLen, adxLen], rt) => {
      const up = S.change(S.sub(st, 'up'), bar, rt.ctx.h[bar], 1);
      const dn = -S.change(S.sub(st, 'dn'), bar, rt.ctx.l[bar], 1);
      const pDM = fin(up) && up > dn && up > 0 ? up : 0;
      const mDM = fin(dn) && dn > up && dn > 0 ? dn : 0;
      const tr = S.rma(S.sub(st, 'tr'), bar, rt.tr(bar), N(diLen));
      const pR = S.rma(S.sub(st, 'p'), bar, pDM, N(diLen));
      const mR = S.rma(S.sub(st, 'm'), bar, mDM, N(diLen));
      const plus = fin(tr) && tr !== 0 ? (100 * pR) / tr : NaN;
      const minus = fin(tr) && tr !== 0 ? (100 * mR) / tr : NaN;
      const dx = fin(plus) && fin(minus) ? (plus + minus ? (100 * Math.abs(plus - minus)) / (plus + minus) : 0) : NaN;
      const adx = S.rma(S.sub(st, 'adx'), bar, dx, N(adxLen));
      return [plus, minus, adx];
    }, 'Directional Movement Index: returns (+DI, -DI, ADX)'),
    adx: sfn('adx', 'length=14', (st, bar, [n], rt) => {
      const up = S.change(S.sub(st, 'up'), bar, rt.ctx.h[bar], 1);
      const dn = -S.change(S.sub(st, 'dn'), bar, rt.ctx.l[bar], 1);
      const pDM = fin(up) && up > dn && up > 0 ? up : 0;
      const mDM = fin(dn) && dn > up && dn > 0 ? dn : 0;
      const tr = S.rma(S.sub(st, 'tr'), bar, rt.tr(bar), N(n));
      const pR = S.rma(S.sub(st, 'p'), bar, pDM, N(n));
      const mR = S.rma(S.sub(st, 'm'), bar, mDM, N(n));
      const plus = fin(tr) && tr !== 0 ? (100 * pR) / tr : NaN;
      const minus = fin(tr) && tr !== 0 ? (100 * mR) / tr : NaN;
      const dx = fin(plus) && fin(minus) ? (plus + minus ? (100 * Math.abs(plus - minus)) / (plus + minus) : 0) : NaN;
      return S.rma(S.sub(st, 'adx'), bar, dx, N(n));
    }, 'Average Directional Index'),
    vwap: sfn('vwap', "source=hlc3, anchor='day'", (st, bar, [x, anchor], rt) => {
      const p = ({ day: 'D', week: 'W', month: 'M', quarter: 'Q', year: 'Y' } as const)[str(anchor) as 'day'];
      if (!p) throw new ScriptError("vwap() anchor must be 'day', 'week', 'month', 'quarter' or 'year'");
      const reset = bar === 0 || rt.ctx.periodKey(bar, p) !== rt.ctx.periodKey(bar - 1, p);
      const pv = S.hist(st, 'pv'),
        vv = S.hist(st, 'v');
      const v = rt.ctx.v[bar] || 0;
      const a = (reset ? 0 : pv.prev(bar) || 0) + N(x) * v;
      const b = (reset ? 0 : vv.prev(bar) || 0) + v;
      pv.push(bar, a);
      vv.push(bar, b);
      return b ? a / b : N(x);
    }),
    crossover: sfn('crossover', 'a, b', (st, bar, [a, b]) => S.crossover(st, bar, N(a), N(b)), 'True on the bar where a moves above b'),
    crossunder: sfn('crossunder', 'a, b', (st, bar, [a, b]) => S.crossunder(st, bar, N(a), N(b)), 'True on the bar where a moves below b'),
    cross: sfn('cross', 'a, b', (st, bar, [a, b]) => S.crossover(S.sub(st, 'o'), bar, N(a), N(b)) || S.crossunder(S.sub(st, 'u'), bar, N(a), N(b))),
    rising: sfn('rising', 'source, length=1', (st, bar, [x, n]) => S.rising(st, bar, N(x), N(n))),
    falling: sfn('falling', 'source, length=1', (st, bar, [x, n]) => S.falling(st, bar, N(x), N(n))),
    cum: sfn('cum', 'source', (st, bar, [x]) => S.cum(st, bar, N(x))),
    barssince: sfn('barssince', 'condition', (st, bar, [c]) => S.barssince(st, bar, truthy(c))),
    valuewhen: sfn('valuewhen', 'condition, source, occurrence=0', (st, bar, [c, x, o]) => S.valuewhen(st, bar, truthy(c), N(x), N(o))),
    fixnan: sfn('fixnan', 'source', (st, bar, [x]) => S.fixnan(st, bar, N(x))),
    linreg: sfn('linreg', 'source, length, offset=0', (st, bar, [x, n, o]) => S.linreg(st, bar, N(x), N(n), N(o))),
    correlation: sfn('correlation', 'a, b, length', (st, bar, [a, b, n]) => S.correlation(st, bar, N(a), N(b), N(n))),
    pivot_high: sfn('pivot_high', 'source=high, left=5, right=5', (st, bar, a, rt, node) => {
      // pivot_high(5, 5) omits source; pivot_high(close, 5) uses source with right=left.
      const arg0IsSeries = node.args.length === 2 && !node.kw.length && ((node.args[0].k === 'name' && node.args[0].id in SERIES) || node.args[0].k === 'call');
      const short = node.args.length === 2 && !node.kw.length && !arg0IsSeries;
      if (arg0IsSeries) return S.pivot(st, bar, N(a[0]), N(a[1]), N(a[1]), true);
      return short ? S.pivot(st, bar, rt.ctx.h[bar], N(a[0]), N(a[1]), true) : S.pivot(st, bar, N(a[0]), N(a[1]), N(a[2]), true);
    }),
    pivot_low: sfn('pivot_low', 'source=low, left=5, right=5', (st, bar, a, rt, node) => {
      const arg0IsSeries = node.args.length === 2 && !node.kw.length && ((node.args[0].k === 'name' && node.args[0].id in SERIES) || node.args[0].k === 'call');
      const short = node.args.length === 2 && !node.kw.length && !arg0IsSeries;
      if (arg0IsSeries) return S.pivot(st, bar, N(a[0]), N(a[1]), N(a[1]), false);
      return short ? S.pivot(st, bar, rt.ctx.l[bar], N(a[0]), N(a[1]), false) : S.pivot(st, bar, N(a[0]), N(a[1]), N(a[2]), false);
    }),
    macd: sfn('macd', 'source=close, fast=12, slow=26, signal=9', (st, bar, [x, f, s, g]) => {
      const m = S.ema(S.sub(st, 'f'), bar, N(x), N(f)) - S.ema(S.sub(st, 's'), bar, N(x), N(s));
      const sig2 = S.ema(S.sub(st, 'g'), bar, m, N(g));
      return [m, sig2, m - sig2];
    }),
    bollinger: sfn('bollinger', 'source=close, length=20, mult=2', (st, bar, [x, n, k]) => {
      const basis = S.sma(S.sub(st, 'm'), bar, N(x), N(n));
      const d = S.stdev(S.sub(st, 'd'), bar, N(x), N(n)) * N(k);
      return [basis, basis + d, basis - d];
    }),
    keltner: sfn('keltner', 'source=close, length=20, mult=2, atr_length=10', (st, bar, [x, n, k, al], rt) => {
      const mid = S.ema(S.sub(st, 'm'), bar, N(x), N(n));
      const r = S.rma(S.sub(st, 'a'), bar, rt.tr(bar), N(al)) * N(k);
      return [mid, mid + r, mid - r];
    }),
    donchian: sfn('donchian', 'length=20', (st, bar, [n], rt) => {
      const up = S.highest(S.sub(st, 'h'), bar, rt.ctx.h[bar], N(n));
      const lo = S.lowest(S.sub(st, 'l'), bar, rt.ctx.l[bar], N(n));
      return [up, lo, (up + lo) / 2];
    }),
    stoch: sfn('stoch', 'length=14, smooth_k=1, smooth_d=3', (st, bar, [n, sk, sd], rt) => {
      const hh = S.highest(S.sub(st, 'h'), bar, rt.ctx.h[bar], N(n));
      const ll = S.lowest(S.sub(st, 'l'), bar, rt.ctx.l[bar], N(n));
      const raw = hh - ll ? (100 * (rt.ctx.c[bar] - ll)) / (hh - ll) : NaN;
      const k = S.sma(S.sub(st, 'k'), bar, raw, N(sk));
      return [k, S.sma(S.sub(st, 'd'), bar, k, N(sd))];
    }),
    supertrend: sfn('supertrend', 'factor=3, length=10', (st, bar, [f, n], rt) => {
      const a = S.rma(S.sub(st, 'atr'), bar, rt.tr(bar), N(n));
      const U = S.hist(st, 'u'),
        Lo = S.hist(st, 'l'),
        LN = S.hist(st, 'line'),
        D = S.hist(st, 'd');
      if (!fin(a)) {
        for (const h of [U, Lo, LN, D]) h.push(bar, NaN);
        return [NaN, NaN];
      }
      const { h, l, c } = rt.ctx;
      const mid = (h[bar] + l[bar]) / 2;
      let up = mid + N(f) * a;
      let lo = mid - N(f) * a;
      const pc = c[bar - 1];
      const pu = U.prev(bar),
        pl = Lo.prev(bar);
      if (fin(pl)) lo = lo > pl || pc < pl ? lo : pl;
      if (fin(pu)) up = up < pu || pc > pu ? up : pu;
      const pd = D.prev(bar);
      let d: number;
      if (!fin(pd)) d = 1;
      else if (LN.prev(bar) === pu) d = c[bar] > up ? -1 : 1;
      else d = c[bar] < lo ? 1 : -1;
      const line = d === -1 ? lo : up;
      U.push(bar, up);
      Lo.push(bar, lo);
      LN.push(bar, line);
      D.push(bar, d);
      return [line, -d]; // 1 = uptrend, -1 = downtrend
    }),
  };
  T.bb = T.bollinger;
  T.pivothigh = T.pivot_high;
  T.pivotlow = T.pivot_low;
  T.smma = T.rma;

  const M: Record<string, Val> = {
    abs: math1('abs', Math.abs),
    floor: math1('floor', Math.floor),
    ceil: math1('ceil', Math.ceil),
    sqrt: math1('sqrt', (x) => (x < 0 ? NaN : Math.sqrt(x))),
    exp: math1('exp', Math.exp),
    log10: math1('log10', Math.log10),
    sin: math1('sin', Math.sin),
    cos: math1('cos', Math.cos),
    tan: math1('tan', Math.tan),
    asin: math1('asin', Math.asin),
    acos: math1('acos', Math.acos),
    atan: math1('atan', Math.atan),
    sign: math1('sign', Math.sign),
    log: fn('log', 'x, base=None', (_rt, [x, b]) => (b === undefined ? Math.log(N(x)) : Math.log(N(x)) / Math.log(N(b)))),
    pow: fn('pow', 'base, exponent', (_rt, [a, b]) => Math.pow(N(a), N(b))),
    round: fn('round', 'x, digits=0', (_rt, [x, d]) => {
      const k = 10 ** Math.max(0, Math.round(N(d)));
      return Math.round(N(x) * k) / k;
    }),
    min: minMax('min', Math.min),
    max: minMax('max', Math.max),
    avg: fn('avg', '*values', (_rt, [vals]) => {
      let xs = vals as Val[];
      if (xs.length === 1 && Array.isArray(xs[0])) xs = xs[0];
      if (!xs.length) return NaN;
      return xs.reduce<number>((s, v) => s + N(v), 0) / xs.length;
    }),
    clamp: fn('clamp', 'x, low, high', (_rt, [x, lo, hi]) => Math.min(N(hi), Math.max(N(lo), N(x)))),
    pi: Math.PI,
    e: Math.E,
  };

  const C: Record<string, Val> = { ...NAMED_COLORS };
  C.rgb = fn('rgb', 'red, green, blue, opacity=1', (_rt, [r, g, b, a]) => rgba(N(r), N(g), N(b), N(a)));
  C.fade = fn('fade', 'color, opacity', (_rt, [c, o]) => fade(str(c), N(o)));
  C.gradient = fn('gradient', 'value, low, high, low_color, high_color', (_rt, [v, lo, hi, a, b]) => gradient(N(v), N(lo), N(hi), str(a), str(b)));
  // Pine's color.new(c, transparency 0-100)
  C.new = fn('color.new', 'color, transparency=0', (_rt, [c, t]) => fade(str(c), 1 - N(t) / 100));

  const input = makeInput('auto');
  input.members = {
    int: makeInput('int'),
    float: makeInput('float'),
    bool: makeInput('bool'),
    string: makeInput('string'),
    color: makeInput('color'),
    source: makeInput('source'),
  };

  const G: Record<string, Val> = {
    ...T,
    ...M,
    ...NAMED_COLORS,
    rgb: C.rgb,
    fade: C.fade,
    gradient: C.gradient,
    ta: { kind: 'ns', name: 'ta', members: T },
    math: { kind: 'ns', name: 'math', members: M },
    color: { kind: 'ns', name: 'color', members: C },
    input,
    nz: fn('nz', 'x, replacement=0', (_rt, [x, r]) => (typeof x === 'number' && !fin(x) ? r : x)),
    is_na: fn('is_na', 'x', (_rt, [x]) => typeof x === 'number' && Number.isNaN(x)),
    int: fn('int', 'x', (_rt, [x]) => (typeof x === 'string' ? parseInt(x, 10) : Math.trunc(N(x)))),
    float: fn('float', 'x', (_rt, [x]) => (typeof x === 'string' ? parseFloat(x) : N(x))),
    str: fn('str', 'x', (_rt, [x]) => str(x)),
    bool: fn('bool', 'x', (_rt, [x]) => truthy(x)),
    len: fn('len', 'x', (_rt, [x]) => (Array.isArray(x) || typeof x === 'string' ? x.length : (() => { throw new ScriptError(`len() needs a list or text, not ${typeName(x)}`); })())),
    range: fn('range', '*args', (_rt, a) => rangeList(a)),
    sorted: fn('sorted', 'items, reverse=False', (_rt, [xs, rev]) => {
      const out = [...list(xs, 'sorted()')].sort((p, q) => (typeof p === 'string' && typeof q === 'string' ? p.localeCompare(q) : N(p) - N(q)));
      return truthy(rev) ? out.reverse() : out;
    }),
    sum: sfn('sum', 'source, length=None', (st, bar, [x, n]) => {
      if (Array.isArray(x)) return x.reduce<number>((s, v) => s + N(v), 0);
      if (n === undefined) throw new ScriptError('sum(source, length) needs a length (or pass a list: sum([a, b, c]))');
      return S.sum(st, bar, N(x), N(n));
    }),
    indicator: fn('indicator', 'title=None, overlay=None, precision=None, min=None, max=None', (rt, [t, o, p, lo, hi]) => {
      rt.setIndicator(t === undefined ? undefined : str(t), o === undefined ? undefined : truthy(o), p === undefined ? undefined : N(p), lo, hi);
      return NaN;
    }),
    plot: fn('plot', "value, title=None, color=None, width=1, style='line', offset=0", (rt, a, node) => rt.plot(node, a)),
    hline: fn('hline', "price, title=None, color='#787b86', style='dashed', width=1", (rt, a, node) => rt.hline(node, a)),
    fill: fn('fill', 'a, b, color=None, color_down=None', (rt, [a, b, c, cd]) =>
      rt.fill(a, b, c === undefined ? undefined : str(c), cd === undefined ? undefined : str(cd)),
    ),
    mark: fn('mark', "text='', position='above', color=None, shape='arrow'", (rt, a, node) => rt.mark(node, str(a[0]), str(a[1]), a[2] === undefined ? undefined : str(a[2]), str(a[3]))),
    buy: fn('buy', "text='Buy', color='#089981'", (rt, [t, c], node) => rt.mark(node, str(t), 'below', str(c), 'arrow')),
    sell: fn('sell', "text='Sell', color='#f23645'", (rt, [t, c], node) => rt.mark(node, str(t), 'above', str(c), 'arrow')),
    bar_color: fn('bar_color', 'color', (rt, [c]) => rt.paint('bar', c)),
    background: fn('background', 'color', (rt, [c]) => rt.paint('bg', c)),
    print: fn('print', '*values', (rt, [vals]) => rt.log((vals as Val[]).map((v) => str(v)).join(' '))),
  };
  G.study = G.indicator;
  G.bgcolor = G.background;
  G.barcolor = G.bar_color;
  return G;
}

export const BUILTINS = buildBuiltins();
export const BUILTIN_NAMES = new Set([...Object.keys(BUILTINS), ...Object.keys(SERIES), ...Object.keys(CONSTANTS)]);

// ------------------------------------------------------------------ static checks
interface Analysis {
  globals: Set<string>;
  keepGlobal: Set<string>;
  defs: Map<string, DefStmt>;
  locals: Map<DefStmt, Set<string>>;
}

function targetNames(e: Expr, into: Set<string>) {
  if (e.k === 'name') into.add(e.id);
  else if (e.k === 'tuple' || e.k === 'list') e.items.forEach((x) => targetNames(x, into));
}

function assigned(body: Stmt[], into: Set<string>, keeps?: Set<string>) {
  for (const s of body) {
    if (s.k === 'assign' || s.k === 'aug') targetNames(s.target, into);
    else if (s.k === 'keep') {
      into.add(s.name);
      keeps?.add(s.name);
    } else if (s.k === 'for') {
      targetNames(s.target, into);
      assigned(s.body, into, keeps);
    } else if (s.k === 'while') assigned(s.body, into, keeps);
    else if (s.k === 'if') {
      assigned(s.body, into, keeps);
      assigned(s.orelse, into, keeps);
    }
  }
}

export function analyze(prog: Program): Analysis {
  const defs = new Map<string, DefStmt>();
  for (const s of prog.body) if (s.k === 'def') defs.set(s.name, s);
  const globals = new Set<string>();
  const keepGlobal = new Set<string>();
  assigned(prog.body, globals, keepGlobal);
  const locals = new Map<DefStmt, Set<string>>();
  for (const d of defs.values()) {
    const set = new Set(d.params.map((p) => p.name));
    assigned(d.body, set);
    locals.set(d, set);
  }
  const known = new Set([...globals, ...defs.keys(), ...BUILTIN_NAMES]);

  const checkExpr = (e: Expr, scope: Set<string> | null): void => {
    switch (e.k) {
      case 'name':
        if (!known.has(e.id) && !scope?.has(e.id)) {
          const hint = PINE_HINTS[e.id];
          throw new ScriptError(
            hint ? `'${e.id}' is not part of StonksScript: ${hint}` : `name '${e.id}' is not defined.${didYouMean(e.id, scope ? [...known, ...scope] : known)}`,
            e.line,
            e.col,
          );
        }
        return;
      case 'attr': {
        checkExpr(e.e, scope);
        if (e.e.k === 'name' && !globals.has(e.e.id) && !scope?.has(e.e.id)) {
          const base = BUILTINS[e.e.id];
          const members = base && typeof base === 'object' && !Array.isArray(base) ? (base.kind === 'ns' ? base.members : base.kind === 'fn' ? base.members : undefined) : undefined;
          if (members && !(e.name in members))
            throw new ScriptError(`'${e.e.id}' has no '${e.name}'.${didYouMean(e.name, Object.keys(members))}`, e.line, e.col);
        }
        return;
      }
      case 'list':
      case 'tuple':
        return e.items.forEach((x) => checkExpr(x, scope));
      case 'unary':
        return checkExpr(e.e, scope);
      case 'bin':
      case 'bool_op':
        checkExpr(e.a, scope);
        return checkExpr(e.b, scope);
      case 'cmp':
        checkExpr(e.first, scope);
        return e.rest.forEach((x) => checkExpr(x, scope));
      case 'ifexp':
        checkExpr(e.test, scope);
        checkExpr(e.a, scope);
        return checkExpr(e.b, scope);
      case 'call':
        checkExpr(e.fn, scope);
        e.args.forEach((x) => checkExpr(x, scope));
        return e.kw.forEach((x) => checkExpr(x.v, scope));
      case 'index':
        checkExpr(e.e, scope);
        return checkExpr(e.idx, scope);
      case 'fstr':
        for (const p of e.parts) if (typeof p !== 'string') checkExpr(p.e, scope);
    }
  };

  const checkBody = (body: Stmt[], scope: Set<string> | null, inLoop: boolean, top: boolean): void => {
    for (const s of body) {
      switch (s.k) {
        case 'expr':
          checkExpr(s.e, scope);
          break;
        case 'assign':
          checkExpr(s.v, scope);
          if (s.target.k === 'index') checkExpr(s.target, scope);
          break;
        case 'aug':
          checkExpr(s.target, scope);
          checkExpr(s.v, scope);
          break;
        case 'keep':
          checkExpr(s.v, scope);
          break;
        case 'if':
          checkExpr(s.test, scope);
          checkBody(s.body, scope, inLoop, false);
          checkBody(s.orelse, scope, inLoop, false);
          break;
        case 'for':
          checkExpr(s.iter, scope);
          checkBody(s.body, scope, true, false);
          break;
        case 'while':
          checkExpr(s.test, scope);
          checkBody(s.body, scope, true, false);
          break;
        case 'break':
        case 'continue':
          if (!inLoop) throw new ScriptError(`'${s.k}' can only be used inside a for or while loop`, s.line, s.col);
          break;
        case 'return':
          if (!scope) throw new ScriptError("'return' can only be used inside a function (def)", s.line, s.col);
          if (s.v) checkExpr(s.v, scope);
          break;
        case 'def':
          if (!top) throw new ScriptError('define functions at the top level of the script, not inside if/for/while or another def', s.line, s.col);
          if (BUILTIN_NAMES.has(s.name) && !['print'].includes(s.name))
            throw new ScriptError(`'${s.name}' is a built-in name; pick another name for your function`, s.line, s.col);
          for (const p of s.params) if (p.def) checkExpr(p.def, null);
          checkBody(s.body, locals.get(s)!, false, false);
          break;
      }
    }
  };
  checkBody(prog.body, null, false, true);
  return { globals, keepGlobal, defs, locals };
}

// ------------------------------------------------------------------ interpreter
interface Frame {
  vars: Map<string, Val>;
  locals: Set<string>;
  keeps: Map<string, S.St>;
}

const NORMAL = 0,
  BREAK = 1,
  CONTINUE = 2,
  RETURN = 3;

export class Runtime {
  bar = 0;
  n: number;
  private path = '';
  private states = new Map<string, S.St>();
  private topStates: S.St[] = [];
  private globals = new Map<string, Val>();
  private nonKeep: string[];
  private keepInit = new Set<string>();
  private history = new Map<string, Val[]>();
  private frame: Frame | null = null;
  private retVal: Val = NaN;
  private ops = 0;
  private depth = 0;
  private localTimes?: number[];
  // outputs
  meta: LangMeta = { overlay: false, plots: [], levels: [], fills: [], inputs: [], logs: [] };
  private overlaySet?: boolean;
  private plotData: Record<string, number[]> = {};
  private plotColors: Record<string, (string | undefined)[]> = {};
  private plotBaseColor: Record<string, string | undefined> = {};
  private plotVaries = new Set<string>();
  private plotOffset: Record<string, number> = {};
  private plotSeen = new Set<string>();
  private levelSeen = new Set<string>();
  private markers = new Map<string, Marker>();
  private barColors?: (string | undefined)[];
  private background?: (string | undefined)[];

  constructor(
    private prog: Program,
    private info: Analysis,
    public ctx: Ctx,
    public inputValues: Record<string, unknown>,
  ) {
    this.n = ctx.n;
    this.nonKeep = [...info.globals].filter((g) => !info.keepGlobal.has(g));
  }

  run(): LangResult {
    const body = this.prog.body.filter((s) => s.k !== 'def');
    for (let b = 0; b < this.n; b++) {
      this.bar = b;
      for (const k of this.nonKeep) this.globals.delete(k);
      this.exec(body);
      for (const g of this.info.globals) {
        let h = this.history.get(g);
        if (!h) this.history.set(g, (h = []));
        h[b] = this.globals.has(g) ? this.globals.get(g)! : NaN;
      }
    }
    return this.finish();
  }

  // -------------------------------------------------------------- helpers for builtins
  state(node: { id: number }): S.St {
    if (!this.path) return (this.topStates[node.id] ??= {});
    const key = `${this.path}:${node.id}`;
    let st = this.states.get(key);
    if (!st) this.states.set(key, (st = {}));
    return st;
  }

  date(b: number) {
    this.localTimes ??= this.ctx.local();
    return new Date((this.localTimes[b] ?? this.ctx.t[b]) * 1000);
  }

  tr(b: number) {
    const { h, l, c } = this.ctx;
    return b === 0 ? h[b] - l[b] : Math.max(h[b] - l[b], Math.abs(h[b] - c[b - 1]), Math.abs(l[b] - c[b - 1]));
  }

  registerInput(m: InputMeta) {
    if (!this.meta.inputs.some((i) => i.name === m.name)) this.meta.inputs.push(m);
  }

  setIndicator(title?: string, overlay?: boolean, precision?: number, lo?: Val, hi?: Val) {
    if (this.bar !== 0) return;
    if (title !== undefined) this.meta.title = title;
    if (overlay !== undefined) this.overlaySet = overlay;
    if (precision !== undefined && fin(precision)) this.meta.precision = Math.max(0, Math.min(10, Math.round(precision)));
    if (lo !== undefined && hi !== undefined && fin(N(lo)) && fin(N(hi))) this.meta.minMax = [N(lo), N(hi)];
  }

  private key(node: { id: number }) {
    return `p${node.id}${this.path ? '_' + this.path.replace(/\W/g, '_') : ''}`;
  }

  plot(node: CallExpr, [value, title, c, width, style, offset]: Val[]): Val {
    const id = this.key(node);
    if (!this.plotSeen.has(id)) {
      this.plotSeen.add(id);
      const st = str(style);
      const types: Record<string, [string, (0 | 1 | 2 | 3)?]> = {
        line: ['line'],
        dashed: ['line', 2],
        dotted: ['line', 1],
        step: ['step'],
        histogram: ['histogram'],
        columns: ['columns'],
        area: ['area'],
        circles: ['circles'],
        dots: ['circles'],
      };
      const t = types[st];
      if (!t) throw new ScriptError(`plot() style must be one of: ${Object.keys(types).join(', ')}`);
      const col = color(c as Val);
      this.meta.plots.push({
        id,
        label: title === undefined ? `Plot ${this.meta.plots.length + 1}` : str(title),
        color: col ? toHex(col) : PALETTE[this.meta.plots.length % PALETTE.length],
        type: t[0],
        width: Math.max(1, Math.min(4, Math.round(N(width)) || 1)),
        style: t[1],
      });
      this.plotData[id] = new Array(this.n).fill(NaN);
      this.plotColors[id] = new Array(this.n);
      this.plotBaseColor[id] = col;
      if (fin(N(offset)) && N(offset)) this.plotOffset[id] = Math.max(-500, Math.min(500, Math.round(N(offset))));
    }
    const v = num(value);
    this.plotData[id][this.bar] = v;
    const col = color(c as Val);
    if (col) {
      this.plotColors[id][this.bar] = col;
      // Compare against the original color string so constant fade()/rgba() colors don't lock out the Style color picker.
      if (this.plotBaseColor[id] === undefined) {
        this.plotBaseColor[id] = col;
        const pm = this.meta.plots.find((p) => p.id === id);
        if (pm) pm.color = toHex(col);
        if (this.bar > 0) this.plotVaries.add(id);
      } else if (col !== this.plotBaseColor[id]) {
        this.plotVaries.add(id);
      }
    } else if (this.plotBaseColor[id] !== undefined) {
      this.plotVaries.add(id);
    }
    return { kind: 'plot', id, value: v };
  }

  hline(node: CallExpr, [price, title, c, style, width]: Val[]): Val {
    const id = this.key(node);
    const value = N(price);
    if (!this.levelSeen.has(id) && fin(value)) {
      this.levelSeen.add(id);
      const styles: Record<string, 0 | 1 | 2> = { solid: 0, line: 0, dotted: 1, dashed: 2 };
      const s = styles[str(style)];
      if (s === undefined) throw new ScriptError("hline() style must be 'solid', 'dashed' or 'dotted'");
      this.meta.levels.push({
        value,
        color: color(c as Val) ?? '#787b86',
        style: s,
        title: title === undefined ? undefined : str(title),
        width: Math.max(1, Math.min(4, Math.round(N(width)) || 1)),
      });
    }
    return { kind: 'hline', id, value };
  }

  fill(a: Val, b: Val, c?: string, colorDown?: string): Val {
    const h = (v: Val) => (v && typeof v === 'object' && !Array.isArray(v) && (v.kind === 'plot' || v.kind === 'hline') ? v : null);
    const ha = h(a),
      hb = h(b);
    if (!ha || !hb || ha.kind !== hb.kind)
      throw new ScriptError('fill() needs two plots (p1 = plot(...)) or two hlines (h1 = hline(...)), saved in variables');
    if (ha.kind === 'plot') {
      if (!this.meta.fills.some((f) => f.from === ha.id && f.to === hb.id))
        this.meta.fills.push({
          from: ha.id,
          to: hb.id,
          color: c ?? fade(this.meta.plots.find((p) => p.id === ha.id)?.color ?? '#2962ff', 0.12),
          colorDown,
        });
    } else if (!this.meta.levelFill) {
      this.meta.levelFill = { from: Math.max(ha.value, hb.value), to: Math.min(ha.value, hb.value), color: c ?? 'rgba(126,87,194,0.08)' };
    }
    return NaN;
  }

  mark(node: CallExpr, text: string, position: string, c: string | undefined, shape: string): Val {
    const positions: Record<string, Marker['position']> = { above: 'aboveBar', below: 'belowBar', on: 'inBar' };
    const pos = positions[position];
    if (!pos) throw new ScriptError("mark() position must be 'above', 'below' or 'on'");
    const sh = shape === 'arrow' ? (pos === 'belowBar' ? 'arrowUp' : 'arrowDown') : shape === 'circle' || shape === 'square' ? shape : null;
    if (!sh) throw new ScriptError("mark() shape must be 'arrow', 'circle' or 'square'");
    if (this.markers.size > 5000) return NaN;
    this.markers.set(`${this.key(node)}@${this.bar}`, {
      i: this.bar,
      position: pos,
      shape: sh,
      color: c ?? (pos === 'belowBar' ? '#089981' : pos === 'aboveBar' ? '#f23645' : '#2962ff'),
      text: text || undefined,
    });
    return NaN;
  }

  paint(kind: 'bar' | 'bg', c: Val): Val {
    const col = color(c);
    if (!col) return NaN;
    if (kind === 'bar') (this.barColors ??= new Array(this.n))[this.bar] = col;
    else (this.background ??= new Array(this.n))[this.bar] = col;
    return NaN;
  }

  log(text: string): Val {
    const t = this.date(this.bar);
    const iso = t.toISOString();
    const when = this.ctx.intraday ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
    this.meta.logs.push(`${when}  ${text}`);
    if (this.meta.logs.length > MAX_LOGS) this.meta.logs.shift();
    return NaN;
  }

  // -------------------------------------------------------------- finish
  private finish(): LangResult {
    const plots: Record<string, number[]> = {};
    const colors: Record<string, (string | undefined)[]> = {};
    for (const p of this.meta.plots) {
      let vals = this.plotData[p.id];
      let cols = this.plotColors[p.id];
      const off = this.plotOffset[p.id];
      if (off) {
        const len = Math.max(this.n, this.n + off);
        const nv = new Array(len).fill(NaN);
        const nc: (string | undefined)[] = new Array(len);
        for (let i = 0; i < this.n; i++) {
          const j = i + off;
          if (j >= 0 && j < len) {
            nv[j] = vals[i];
            nc[j] = cols[i];
          }
        }
        vals = nv;
        cols = nc;
      }
      plots[p.id] = vals;
      if (this.plotVaries.has(p.id)) colors[p.id] = cols;
    }
    this.meta.overlay = this.overlaySet ?? this.guessOverlay(plots);
    const markers = [...this.markers.values()].sort((a, b) => a.i - b.i);
    return {
      meta: this.meta,
      output: { plots, colors, markers, barColors: this.barColors, background: this.background },
    };
  }

  /** Without indicator(overlay=...), draw on the price chart when the plotted values look like prices. */
  private guessOverlay(plots: Record<string, number[]>): boolean {
    const ids = Object.keys(plots);
    if (!ids.length) return true; // only markers, bar colors or backgrounds
    const from = Math.max(0, this.n - 500);
    let lo = Infinity,
      hi = -Infinity;
    for (let i = from; i < this.n; i++) {
      if (this.ctx.l[i] < lo) lo = this.ctx.l[i];
      if (this.ctx.h[i] > hi) hi = this.ctx.h[i];
    }
    if (!fin(lo) || !fin(hi)) return false;
    const span = Math.max(hi - lo, Math.abs(hi) * 0.02);
    let inside = 0,
      total = 0;
    for (const id of ids)
      for (let i = from; i < this.n; i++) {
        const v = plots[id][i];
        if (!fin(v)) continue;
        total++;
        if (v >= lo - span * 0.5 && v <= hi + span * 0.5) inside++;
      }
    return total > 0 && inside / total >= 0.8;
  }

  // -------------------------------------------------------------- statements
  private exec(body: Stmt[]): number {
    for (const s of body) {
      const r = this.stmt(s);
      if (r !== NORMAL) return r;
    }
    return NORMAL;
  }

  private stmt(s: Stmt): number {
    try {
      switch (s.k) {
        case 'expr':
          this.eval(s.e);
          return NORMAL;
        case 'assign':
          this.assign(s.target, this.eval(s.v));
          return NORMAL;
        case 'aug': {
          const cur = this.eval(s.target);
          this.assign(s.target, this.binop(s.op, cur, this.eval(s.v)));
          return NORMAL;
        }
        case 'keep':
          this.keep(s);
          return NORMAL;
        case 'if':
          return truthy(this.eval(s.test)) ? this.exec(s.body) : this.exec(s.orelse);
        case 'for': {
          const it = this.eval(s.iter);
          if (!Array.isArray(it)) {
            throw new ScriptError(`can't loop over ${typeName(it)}${typeof it === 'number' ? '. Did you mean range(...)?' : ''}`, s.line, s.col);
          }
          const base = this.path;
          try {
            for (let i = 0; i < it.length; i++) {
              this.path = `${base}#${s.line}.${i}`;
              this.assign(s.target, it[i]);
              const r = this.exec(s.body);
              if (r === BREAK) break;
              if (r === RETURN) return r;
            }
          } finally {
            this.path = base;
          }
          return NORMAL;
        }
        case 'while': {
          const base = this.path;
          let i = 0;
          try {
            while (truthy(this.eval(s.test))) {
              if (++i > MAX_LOOP) throw new ScriptError(`this while loop ran more than ${MAX_LOOP} times on one bar; is its condition ever False?`, s.line, s.col);
              this.path = `${base}#${s.line}.${i}`;
              const r = this.exec(s.body);
              if (r === BREAK) break;
              if (r === RETURN) return r;
            }
          } finally {
            this.path = base;
          }
          return NORMAL;
        }
        case 'break':
          return BREAK;
        case 'continue':
          return CONTINUE;
        case 'pass':
        case 'def':
          return NORMAL;
        case 'return':
          this.retVal = s.v ? this.eval(s.v) : NaN;
          return RETURN;
      }
    } catch (e) {
      if (e instanceof ScriptError) {
        if (!e.line) {
          e.line = s.line;
          e.col = s.col;
        }
        throw e;
      }
      if (e instanceof RangeError) throw new ScriptError('the script went too deep (a function that keeps calling itself?)', s.line, s.col);
      throw new ScriptError(String((e as Error)?.message ?? e), s.line, s.col);
    }
  }

  private keep(s: Extract<Stmt, { k: 'keep' }>) {
    if (this.frame) {
      const key = `${this.path}:keep:${s.line}:${s.name}`;
      let st = this.states.get(key);
      if (!st) {
        st = { v: this.eval(s.v) };
        this.states.set(key, st);
      }
      this.frame.keeps.set(s.name, st);
      this.frame.vars.set(s.name, st.v as Val);
      return;
    }
    if (!this.keepInit.has(s.name)) {
      this.keepInit.add(s.name);
      this.globals.set(s.name, this.eval(s.v));
    }
  }

  private assign(t: Expr, v: Val) {
    if (t.k === 'name') {
      if (this.frame && this.frame.locals.has(t.id)) {
        this.frame.vars.set(t.id, v);
        const k = this.frame.keeps.get(t.id);
        if (k) k.v = v;
      } else this.globals.set(t.id, v);
      return;
    }
    if (t.k === 'tuple' || t.k === 'list') {
      if (!Array.isArray(v)) throw new ScriptError(`expected ${t.items.length} values to unpack but got ${typeName(v)}`, t.line, t.col);
      if (v.length !== t.items.length) throw new ScriptError(`expected ${t.items.length} values to unpack but got ${v.length}`, t.line, t.col);
      t.items.forEach((x, i) => this.assign(x, v[i]));
      return;
    }
    if (t.k === 'index') {
      const obj = this.eval(t.e);
      if (!Array.isArray(obj)) throw new ScriptError("only list items can be changed with x[i] = ...; past bar values (x[1]) are read-only", t.line, t.col);
      const i = this.listIndex(obj, this.eval(t.idx), t);
      obj[i] = v;
      return;
    }
    throw new ScriptError("can't assign to this", t.line, t.col);
  }

  // -------------------------------------------------------------- expressions
  private lookup(e: Extract<Expr, { k: 'name' }>): Val {
    const id = e.id;
    const f = this.frame;
    if (f) {
      const v = f.vars.get(id);
      if (v !== undefined) return v;
      if (f.locals.has(id)) return NaN;
    }
    const g = this.globals.get(id);
    if (g !== undefined) return g;
    const d = this.info.defs.get(id);
    if (d) return { kind: 'ufn', def: d };
    const sr = SERIES[id];
    const assignedGlobal = this.info.globals.has(id);
    if (assignedGlobal && !sr && !(id in BUILTINS) && !CONSTANTS[id]) return NaN;
    if (sr) return sr(this, this.bar);
    const c = CONSTANTS[id];
    if (c) return c(this);
    const b = BUILTINS[id];
    if (b !== undefined) return b;
    if (assignedGlobal) return NaN;
    throw new ScriptError(`name '${id}' is not defined`, e.line, e.col);
  }

  private listIndex(list: Val[] | string, idx: Val, e: Expr) {
    let i = Math.trunc(num(idx));
    if (!fin(i)) throw new ScriptError(`list index must be a number, not ${typeName(idx)}`, e.line, e.col);
    if (i < 0) i += list.length;
    if (i < 0 || i >= list.length) throw new ScriptError(`list index ${num(idx)} is out of range (the list has ${list.length} items)`, e.line, e.col);
    return i;
  }

  eval(e: Expr): Val {
    if (++this.ops > MAX_OPS) throw new ScriptError('the script is taking too long to run (an endless loop, or too much work per bar?)', e.line, e.col);
    switch (e.k) {
      case 'num':
      case 'str':
      case 'bool':
        return e.v;
      case 'none':
        return NaN;
      case 'name':
        return this.lookup(e);
      case 'fstr':
        return e.parts.map((p) => (typeof p === 'string' ? p : formatSpec(this.eval(p.e), p.fmt))).join('');
      case 'list':
      case 'tuple':
        return e.items.map((x) => this.eval(x));
      case 'unary': {
        const v = this.eval(e.e);
        if (e.op === 'not') return !truthy(v);
        return e.op === '-' ? -num(v) : num(v);
      }
      case 'bin':
        return this.binop(e.op, this.eval(e.a), this.eval(e.b), e);
      case 'bool_op': {
        const a = this.eval(e.a);
        if (e.op === 'and') return truthy(a) ? this.eval(e.b) : a;
        return truthy(a) ? a : this.eval(e.b);
      }
      case 'cmp': {
        let left = this.eval(e.first);
        for (let i = 0; i < e.ops.length; i++) {
          const right = this.eval(e.rest[i]);
          if (!this.compare(e.ops[i], left, right)) return false;
          left = right;
        }
        return true;
      }
      case 'ifexp':
        return truthy(this.eval(e.test)) ? this.eval(e.a) : this.eval(e.b);
      case 'attr':
        return this.attr(e);
      case 'index':
        return this.index(e);
      case 'call':
        return this.call(e);
    }
  }

  private binop(op: string, a: Val, b: Val, e?: Expr): Val {
    if (op === '+') {
      if (typeof a === 'string' || typeof b === 'string') return str(a) + str(b);
      if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
    }
    if (op === '*' && Array.isArray(a) && typeof b === 'number') {
      const count = Math.max(0, Math.floor(b));
      if (a.length * count > MAX_LOOP) throw new ScriptError(`list repetition exceeds ${MAX_LOOP} items`, e?.line, e?.col);
      const out: Val[] = [];
      for (let i = 0; i < count; i++) out.push(...a);
      return out;
    }
    const bad = (v: Val) => typeof v === 'object' || (typeof v === 'string' && op !== '+');
    if (bad(a) || bad(b)) {
      const where = e ?? { line: undefined, col: undefined };
      throw new ScriptError(`can't use '${op}' with ${typeName(a)} and ${typeName(b)}`, where.line, where.col);
    }
    const x = num(a),
      y = num(b);
    switch (op) {
      case '+':
        return x + y;
      case '-':
        return x - y;
      case '*':
        return x * y;
      case '/':
        return y === 0 ? NaN : x / y;
      case '//':
        return y === 0 ? NaN : Math.floor(x / y);
      case '%':
        return y === 0 ? NaN : ((x % y) + y) % y;
      case '**':
        return Math.pow(x, y);
    }
    throw new ScriptError(`unknown operator ${op}`);
  }

  private compare(op: string, a: Val, b: Val): boolean {
    switch (op) {
      case '==':
        return equal(a, b);
      case '!=':
        return !equal(a, b);
      case 'in':
      case 'not in': {
        let r: boolean;
        if (Array.isArray(b)) r = b.some((x) => equal(x, a));
        else if (typeof b === 'string') r = b.includes(str(a));
        else throw new ScriptError(`'in' needs a list or text on its right, not ${typeName(b)}`);
        return op === 'in' ? r : !r;
      }
    }
    if (typeof a === 'string' && typeof b === 'string') {
      return op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b;
    }
    const x = num(a),
      y = num(b);
    return op === '<' ? x < y : op === '>' ? x > y : op === '<=' ? x <= y : x >= y;
  }

  private attr(e: Extract<Expr, { k: 'attr' }>): Val {
    const o = this.eval(e.e);
    if (Array.isArray(o)) {
      const lst = o;
      const methods: Record<string, FnVal> = {
        append: fn('append', 'item', (_rt, [x]) => {
          if (lst.length >= MAX_LOOP) throw new ScriptError(`lists can hold at most ${MAX_LOOP} items`);
          lst.push(x);
          return NaN;
        }),
        pop: fn('pop', 'index=-1', (rt, [i]) => {
          if (!lst.length) throw new ScriptError('pop() from an empty list');
          return lst.splice(rt.listIndex(lst, i, e), 1)[0];
        }),
        insert: fn('insert', 'index, item', (_rt, [i, x]) => {
          lst.splice(Math.max(0, Math.min(lst.length, Math.trunc(num(i)))), 0, x);
          return NaN;
        }),
        clear: fn('clear', '', () => {
          lst.length = 0;
          return NaN;
        }),
        index: fn('index', 'item', (_rt, [x]) => lst.findIndex((v) => equal(v, x))),
        count: fn('count', 'item', (_rt, [x]) => lst.filter((v) => equal(v, x)).length),
      };
      const m = methods[e.name];
      if (!m) throw new ScriptError(`lists have no '${e.name}'.${didYouMean(e.name, Object.keys(methods))}`, e.line, e.col);
      return m;
    }
    if (o && typeof o === 'object' && (o.kind === 'ns' || o.kind === 'fn')) {
      const members = o.kind === 'ns' ? o.members : o.members ?? {};
      const v = members[e.name];
      if (v === undefined) throw new ScriptError(`'${o.name}' has no '${e.name}'.${didYouMean(e.name, Object.keys(members))}`, e.line, e.col);
      return v;
    }
    throw new ScriptError(`${typeName(o)} has no '.${e.name}'`, e.line, e.col);
  }

  private index(e: Extract<Expr, { k: 'index' }>): Val {
    // Built-in price series and global variables: read the value from k bars ago.
    if (e.e.k === 'name') {
      const id = e.e.id;
      const local = this.frame?.locals.has(id);
      if (!local) {
        const g = this.globals.get(id);
        if (!Array.isArray(g) && typeof g !== 'string') {
          const sr = SERIES[id];
          const isGlobal = this.info.globals.has(id);
          if (isGlobal || sr) {
            const k = this.histOffset(e);
            if (isGlobal && (this.globals.has(id) || !sr)) {
              if (k === 0) return this.lookup(e.e);
              const h = this.history.get(id);
              const v = h?.[this.bar - k];
              return v === undefined ? NaN : v;
            }
            return this.bar - k >= 0 ? sr!(this, this.bar - k) : NaN;
          }
        }
      }
    }
    const v = this.eval(e.e);
    if (Array.isArray(v) || typeof v === 'string') return v[this.listIndex(v, this.eval(e.idx), e)];
    // Anything else (an expression, a function's local variable): remember its value per bar at this spot.
    const k = this.histOffset(e);
    const h = S.hist(this.state(e), 'h');
    h.push(this.bar, num(v));
    return h.at(k);
  }

  private histOffset(e: Extract<Expr, { k: 'index' }>) {
    const raw = num(this.eval(e.idx));
    if (!fin(raw)) throw new ScriptError('the number of bars back in x[...] must be a number', e.line, e.col);
    const k = Math.floor(raw);
    if (k < 0) throw new ScriptError("x[-1] would look into the future; use 0 for the current bar or a positive number for past bars", e.line, e.col);
    return k;
  }

  private call(e: CallExpr): Val {
    const f = this.eval(e.fn);
    const args = e.args.map((a) => this.eval(a));
    const kw: Record<string, Val> = {};
    for (const k of e.kw) kw[k.name] = this.eval(k.v);
    if (f && typeof f === 'object' && !Array.isArray(f)) {
      if (f.kind === 'fn') {
        const bound = this.bind(f.name, f.params, args, kw, e);
        try {
          return f.impl(this, bound, e);
        } catch (err) {
          if (err instanceof ScriptError && !err.line) {
            err.line = e.line;
            err.col = e.col;
          }
          throw err;
        }
      }
      if (f.kind === 'ufn') return this.callUser(f.def, args, kw, e);
    }
    if (e.fn.k === 'name' && e.fn.id === 'na') throw new ScriptError("'na' is a value, not a function: use is_na(x) (or x is na) to check for na", e.line, e.col);
    const name = e.fn.k === 'name' ? `'${e.fn.id}'` : 'this';
    throw new ScriptError(`${name} is ${typeName(f)}, not a function, so it can't be called with ( )`, e.line, e.col);
  }

  private bind(name: string, params: Param[], args: Val[], kw: Record<string, Val>, e: CallExpr): Val[] {
    const out: Val[] = new Array(params.length);
    const restIdx = params.findIndex((p) => p.rest);
    if (restIdx >= 0) {
      out[restIdx] = args.slice(restIdx);
      for (let i = 0; i < restIdx; i++) out[i] = args[i];
    } else {
      if (args.length > params.length)
        throw new ScriptError(`${name}() takes at most ${params.length} value${params.length === 1 ? '' : 's'} but got ${args.length}`, e.line, e.col);
      for (let i = 0; i < args.length; i++) out[i] = args[i];
    }
    for (const [k0, v] of Object.entries(kw)) {
      const k = params.some((p) => p.name === k0) ? k0 : ALIASES[k0] ?? k0;
      const i = params.findIndex((p) => p.name === k && !p.rest);
      if (i < 0)
        throw new ScriptError(`${name}() has no option '${k0}'.${didYouMean(k0, params.filter((p) => !p.rest).map((p) => p.name))}${params.length ? ` Options: ${params.filter((p) => !p.rest).map((p) => p.name).join(', ')}` : ''}`, e.line, e.col);
      out[i] = v;
    }
    for (let i = 0; i < params.length; i++) {
      if (out[i] !== undefined || params[i].rest || params[i].optional) continue;
      const d = params[i].def;
      if (d === undefined) throw new ScriptError(`${name}() is missing '${params[i].name}'`, e.line, e.col);
      out[i] = typeof d === 'string' && d.startsWith('@') ? SERIES[d.slice(1)](this, this.bar) : d;
    }
    return out;
  }

  private callUser(d: DefStmt, args: Val[], kw: Record<string, Val>, e: CallExpr): Val {
    if (this.depth > 60) throw new ScriptError(`${d.name}() calls itself too many times`, e.line, e.col);
    if (args.length > d.params.length) throw new ScriptError(`${d.name}() takes ${d.params.length} values but got ${args.length}`, e.line, e.col);
    const vars = new Map<string, Val>();
    d.params.forEach((p, i) => {
      if (i < args.length) vars.set(p.name, args[i]);
    });
    for (const [k, v] of Object.entries(kw)) {
      if (!d.params.some((p) => p.name === k)) throw new ScriptError(`${d.name}() has no parameter '${k}'.${didYouMean(k, d.params.map((p) => p.name))}`, e.line, e.col);
      vars.set(k, v);
    }
    const saved = this.frame;
    const savedPath = this.path;
    // Defaults are evaluated in the caller's scope at call time.
    for (const p of d.params) {
      if (vars.has(p.name)) continue;
      if (!p.def) throw new ScriptError(`${d.name}() is missing '${p.name}'`, e.line, e.col);
      vars.set(p.name, this.eval(p.def));
    }
    this.frame = { vars, locals: this.info.locals.get(d)!, keeps: new Map() };
    this.path = `${savedPath}/${e.id}`;
    this.depth++;
    try {
      this.retVal = NaN;
      const r = this.exec(d.body);
      return r === RETURN ? this.retVal : NaN;
    } finally {
      this.depth--;
      this.frame = saved;
      this.path = savedPath;
    }
  }
}

// ------------------------------------------------------------------ entry points
const cache = new Map<string, { prog: Program; info: Analysis } | ScriptError>();

/** Parses and checks a script (cached). Throws ScriptError. */
export function compile(code: string): { prog: Program; info: Analysis } {
  let c = cache.get(code);
  if (!c) {
    try {
      const prog = parse(code);
      c = { prog, info: analyze(prog) };
    } catch (e) {
      c = e instanceof ScriptError ? e : new ScriptError(String((e as Error)?.message ?? e));
    }
    if (cache.size > 30) cache.delete(cache.keys().next().value!);
    cache.set(code, c);
  }
  if (c instanceof ScriptError) throw c;
  return c;
}

/** Runs a script over every bar. Throws ScriptError with a line number on mistakes. */
export function runLang(code: string, ctx: Ctx, inputs: Record<string, unknown> = {}): LangResult {
  const { prog, info } = compile(code);
  return new Runtime(prog, info, ctx, inputs).run();
}
