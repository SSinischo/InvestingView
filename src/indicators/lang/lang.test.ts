import { describe, expect, it } from 'vitest';
import * as ta from '../ta';
import { buildCtx, type Bar } from '../registry';
import { runLang } from './runtime';
import { ScriptError } from './lexer';
import { EXAMPLES } from './examples';

const bars: Bar[] = Array.from({ length: 400 }, (_, i) => {
  const c = 100 + Math.sin(i / 9) * 8 + Math.cos(i / 23) * 5 + i * 0.05;
  return { t: 1_700_000_000 + i * 86400, o: c - Math.sin(i) * 0.8, h: c + 1 + Math.abs(Math.sin(i / 3)), l: c - 1 - Math.abs(Math.cos(i / 4)), c, v: 1000 + (i % 17) * 120 };
});
const ctx = buildCtx(bars, 86400, false, 0);
const closes = bars.map((b) => b.c);

const run = (code: string, inputs: Record<string, unknown> = {}) => runLang(code, ctx, inputs);
const only = (code: string) => {
  const r = run(code);
  return Object.values(r.output.plots)[0];
};
const near = (a: number[], b: number[]) => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => {
    if (Number.isNaN(b[i])) expect(v).toBeNaN();
    else expect(v).toBeCloseTo(b[i], 8);
  });
};
const err = (code: string) => {
  try {
    run(code);
  } catch (e) {
    expect(e).toBeInstanceOf(ScriptError);
    return (e as ScriptError).pretty;
  }
  throw new Error('expected an error');
};

describe('StonksScript: TA functions match the built-in indicators', () => {
  it.each([
    ['sma(close, 20)', ta.sma(closes, 20)],
    ['ema(close, 20)', ta.ema(closes, 20)],
    ['rma(close, 14)', ta.rma(closes, 14)],
    ['wma(close, 10)', ta.wma(closes, 10)],
    ['hma(close, 16)', ta.hma(closes, 16)],
    ['dema(close, 9)', ta.dema(closes, 9)],
    ['tema(close, 9)', ta.tema(closes, 9)],
    ['stdev(close, 20)', ta.stdev(closes, 20)],
    ['rsi(close, 14)', ta.rsi(closes, 14)],
    ['cci(hlc3, 20)', ta.cci(ctx.src('hlc3'), 20)],
    ['atr(14)', ta.atr(ctx.h, ctx.l, ctx.c, 14)],
    ['highest(high, 10)', ta.highest(ctx.h, 10)],
    ['lowest(10)', ta.lowest(ctx.l, 10)],
    ['linreg(close, 20)', ta.linreg(closes, 20)],
    ['roc(close, 5)', ta.roc(closes, 5)],
    ['mfi(14)', ta.mfi(ctx.src('hlc3'), ctx.v, 14)],
    ['obv()', ta.obv(ctx.c, ctx.v)],
    ['ta.vwma(close, 10)', ta.vwma(closes, ctx.v, 10)],
  ])('%s', (expr, expected) => {
    near(only(`plot(${expr})`), expected);
  });

  it('supertrend line matches, direction is 1 for uptrend', () => {
    const r = run('line, dir = supertrend(3, 10)\nplot(line)\nplot(dir)');
    const [line, dir] = Object.values(r.output.plots);
    const st = ta.supertrend(ctx.h, ctx.l, ctx.c, 3, 10);
    near(line, st.line);
    near(dir, st.dir.map((d) => -d));
  });

  it('macd returns three values', () => {
    const r = run('m, s, h = macd(close, 12, 26, 9)\nplot(m)\nplot(s)\nplot(h)');
    const [m, s, h] = Object.values(r.output.plots);
    const em = ta.sub(ta.ema(closes, 12), ta.ema(closes, 26));
    near(m, em);
    near(s, ta.ema(em, 9));
    near(h, ta.sub(em, ta.ema(em, 9)));
  });
});

describe('StonksScript: language', () => {
  it('history with x[1] on prices, variables and expressions', () => {
    near(only('plot(close[1])'), closes.map((_, i) => (i ? closes[i - 1] : NaN)));
    near(only('d = close - open\nplot(d[2])'), bars.map((_, i) => (i >= 2 ? bars[i - 2].c - bars[i - 2].o : NaN)));
    near(only('plot((close * 2)[1])'), closes.map((_, i) => (i ? closes[i - 1] * 2 : NaN)));
  });

  it('keep carries values across bars; plain variables reset', () => {
    near(only('keep count = 0\ncount += 1\nplot(count)'), closes.map((_, i) => i + 1));
    near(only('if bar_index % 2 == 0:\n    x = 1\nplot(x)'), closes.map((_, i) => (i % 2 === 0 ? 1 : NaN)));
  });

  it('streak counter with if/else', () => {
    const v = only(`
keep streak = 0
if close > close[1]:
    streak += 1
else:
    streak = 0
plot(streak)
`);
    let s = 0;
    const exp = closes.map((c, i) => (s = i && c > closes[i - 1] ? s + 1 : 0));
    near(v, exp);
  });

  it('functions with their own per-call-site state', () => {
    const v = only(`
def smooth(x, n=5):
    return ema(ema(x, n), n)

plot(smooth(close) - smooth(close, 10))
`);
    const a = ta.ema(ta.ema(closes, 5), 5);
    const b = ta.ema(ta.ema(closes, 10), 10);
    near(v, a.map((x, i) => x - b[i]));
  });

  it('loops, lists, ranges and chained comparisons', () => {
    const v = only(`
total = 0
for i in range(1, 4):
    total += i
vals = [1, 2, 3]
vals.append(total)
ok = 0 < total < 10 and 6 in vals
plot(total + len(vals) if ok else -1)
`);
    expect(v[0]).toBe(10);
  });

  it('while loops and break/continue', () => {
    const v = only(`
i = 0
found = 0
while i < 100:
    i += 1
    if i % 2 == 0:
        continue
    if i > 7:
        break
    found += i
plot(found)
`);
    expect(v[10]).toBe(1 + 3 + 5 + 7);
  });

  it('loops give each iteration its own TA state', () => {
    const v = only(`
s = 0
for n in [5, 10]:
    s += sma(close, n)
plot(s)
`);
    const a = ta.sma(closes, 5),
      b = ta.sma(closes, 10);
    near(v, a.map((x, i) => x + b[i]));
  });

  it('f-strings, str() and print()', () => {
    const r = run('r = 12.3456\nif is_last:\n    print(f"RSI {r:.1f} at bar {bar_index}", "ok")\nplot(r)');
    expect(r.meta.logs).toHaveLength(1);
    expect(r.meta.logs[0]).toMatch(/RSI 12\.3 at bar 399 ok$/);
  });

  it('na arithmetic and comparisons', () => {
    const v = only('x = na\ny = x + 1\nplot(1 if y == na else 0)');
    expect(v[0]).toBe(1);
    expect(only('plot(nz(na, 5) + (1 if is_na(close[1000]) else 0))')[0]).toBe(6);
    expect(only('plot(10 / 0)')[0]).toBeNaN();
  });

  it('inputs: types, defaults and overrides', () => {
    const code = 'n = input("Length", 14, min=1)\nf = input("Mult", 2.5)\ns = input.source("Source", close)\nm = input("Mode", "fast", options=["fast", "slow"])\nb = input("Show", True)\nplot(n)';
    const r = run(code);
    expect(r.meta.inputs.map((i) => [i.name, i.type, i.default])).toEqual([
      ['Length', 'int', 14],
      ['Mult', 'float', 2.5],
      ['Source', 'source', 'close'],
      ['Mode', 'select', 'fast'],
      ['Show', 'bool', true],
    ]);
    expect(Object.values(run(code, { in_Length: 30 }).output.plots)[0][5]).toBe(30);
    near(only('s = input.source("Source", "hl2")\nplot(s)'), ctx.src('hl2'));
    near(Object.values(run('s = input.source("Source", close)\nplot(s)', { in_Source: 'open' }).output.plots)[0], ctx.o);
  });

  it('plots, colors, levels, fills, markers, bar colors and background', () => {
    const r = run(`
indicator("Demo", overlay=False, precision=1)
r = rsi(close, 14)
p = plot(r, "RSI", color=green if r > 50 else red, width=2)
q = plot(50, "Mid", color=gray, style="dashed")
fill(p, q, color=fade(blue, 0.1))
top = hline(70, "Overbought")
bot = hline(30)
fill(top, bot)
if crossover(r, 50):
    buy()
if crossunder(r, 50):
    sell("Out")
bar_color(orange if r > 70 else None)
background(fade(red, 0.2) if r < 30 else None)
`);
    expect(r.meta.title).toBe('Demo');
    expect(r.meta.overlay).toBe(false);
    expect(r.meta.precision).toBe(1);
    expect(r.meta.plots.map((p) => [p.label, p.width, p.style])).toEqual([
      ['RSI', 2, undefined],
      ['Mid', 1, 2],
    ]);
    expect(Object.keys(r.output.colors!)).toEqual([r.meta.plots[0].id]);
    expect(r.meta.levels.map((l) => l.value)).toEqual([70, 30]);
    expect(r.meta.fills).toHaveLength(1);
    expect(r.meta.levelFill).toEqual({ from: 70, to: 30, color: 'rgba(126,87,194,0.08)' });
    expect(r.output.markers!.length).toBeGreaterThan(2);
    expect(r.output.markers!.some((m) => m.text === 'Out' && m.position === 'aboveBar')).toBe(true);
    expect(r.output.barColors?.some(Boolean)).toBe(true);
  });

  it('guesses overlay from the plotted values', () => {
    expect(run('plot(sma(close, 10))').meta.overlay).toBe(true);
    expect(run('plot(rsi(close, 14))').meta.overlay).toBe(false);
    expect(run('indicator(overlay=True)\nplot(rsi(close, 14))').meta.overlay).toBe(true);
  });

  it('plot offset shifts values (and can project into the future)', () => {
    const r = run('plot(close, offset=2)');
    const v = Object.values(r.output.plots)[0];
    expect(v.length).toBe(402);
    expect(v[2]).toBe(closes[0]);
    const l = Object.values(run('plot(close, offset=-1)').output.plots)[0];
    expect(l[0]).toBe(closes[1]);
  });

  it('pivots are confirmed `right` bars later', () => {
    const v = only('plot(pivot_high(3, 3))');
    const ref = ta.pivotHigh(ctx.h, 3, 3);
    ref.forEach((x, i) => {
      if (Number.isFinite(x) && i + 3 < ref.length) expect(v[i + 3]).toBe(x);
    });
  });

  it('Pine-style aliases work', () => {
    near(only('plot(ta.sma(close, 5))'), ta.sma(closes, 5));
    near(only('x = 0.0\nx := close\nplot(x)'), closes);
    expect(only('plot(math.max(1, 5, 3) + math.abs(-2))')[0]).toBe(7);
    expect(run('bgcolor(color.new(color.red, 80))').output.background![0]).toBe('rgba(242,54,69,0.2)');
  });

  it('new TA built-ins, two-color fill, f-string + sign, and constant fade color', () => {
    near(only('plot(alma(close, 9, 0.85, 6))'), ta.alma(closes, 9, 0.85, 6));
    near(only('plot(kama(close, 10))'), ta.kama(closes, 10));
    near(only('plot(wpr(14))'), ta.wpr(ctx.h, ctx.l, ctx.c, 14));
    near(only('plot(acc_dist())'), ta.accDist(ctx.h, ctx.l, ctx.c, ctx.v));
    const pr = only('plot(percentrank(close, 14))');
    expect(pr[200]).toBeGreaterThanOrEqual(0);
    expect(pr[200]).toBeLessThanOrEqual(100);
    const adxOut = only('plot(adx(14))');
    near(adxOut, ta.dmi(ctx.h, ctx.l, ctx.c, 14, 14).adx);
    const dmiRes = run('p, m, a = dmi(14, 14)\nplot(p)\nplot(m)\nplot(a)');
    expect(dmiRes.meta.plots).toHaveLength(3);
    const psarOut = only('plot(psar(0.02, 0.02, 0.2))');
    expect(Number.isFinite(psarOut[100])).toBe(true);

    // Two-color fill and hline width/title
    const fillRes = run('a = plot(ema(close, 5))\nb = plot(ema(close, 20))\nfill(a, b, color=fade(green, 0.2), color_down=fade(red, 0.2))\nhline(100, "Zero", color=gray, width=2)');
    expect(fillRes.meta.fills[0].colorDown).toBe('rgba(8,153,129,0.2)'.replace('8,153,129', '242,54,69'));
    expect(fillRes.meta.levels[0]).toMatchObject({ value: 100, title: 'Zero', width: 2 });

    // Constant fade() color does not mark plot as per-bar varying
    const fadePlot = run('plot(close, color=fade(blue, 0.5))');
    expect(Object.keys(fadePlot.output.colors ?? {})).toHaveLength(0);

    // pivot_high(close, 5) uses close as source instead of treating close price as bar count
    const ph2 = only('plot(pivot_high(close, 3))');
    const ph3 = only('plot(pivot_high(close, 3, 3))');
    near(ph2, ph3);

    // f-string '+' sign specifier and safe nested list repetition
    const fRes = run('if is_last:\n    print(f"{1.25:+.2f}")\n    xs = [[1]] * 2\n    print(str(xs[0]))\nplot(close)');
    expect(fRes.meta.logs[0]).toContain('+1.25');
    expect(fRes.meta.logs[1]).toContain('[1]');
  });

  it('handles string indexing, conditional Hist gap padding, bar-0 None color, psar in if, and offset clamping', () => {
    // String indexing (positive and negative)
    const strRes = run('if is_last:\n    s = "AAPL"\n    print(s[0] + s[-1])\nplot(close)');
    expect(strRes.meta.logs[0]).toContain('AL');

    // Bar-0 None color followed by a real color later updates plot color and emits per-bar colors
    const colRes = run('c = green if bar_index > 5 else None\nplot(close, color=c)');
    expect(colRes.meta.plots[0].color).toBe('#089981');
    expect(Object.keys(colRes.output.colors ?? {})).toHaveLength(1);

    // Huge plot offset is clamped to [-500, 500] instead of allocating millions of bars
    const offRes = run('plot(close, offset=10000000)');
    expect(Object.values(offRes.output.plots)[0].length).toBe(closes.length + 500);

    // Short-circuit `and` / conditional skips bars: Hist pads skipped bars with NaN so no phantom crossover fires
    const crossRes = run(`
hit = 0
if bar_index == 5 or bar_index == 10:
    a = 1 if bar_index == 5 else 10
    if crossover(a, 5):
        hit = 1
plot(hit)
`);
    expect(Object.values(crossRes.output.plots)[0][10]).toBe(0);

    // psar() called inside a conditional starting past bar 0 still initializes and yields finite values
    const psarCond = run('v = na\nif bar_index >= 10:\n    v = psar()\nplot(v)');
    const pVals = Object.values(psarCond.output.plots)[0];
    expect(Number.isNaN(pVals[10])).toBe(true);
    expect(Number.isFinite(pVals[15])).toBe(true);
  });
});

describe('StonksScript: friendly errors', () => {
  it.each([
    ['plot(emaa(close, 10))', "Line 1: name 'emaa' is not defined. Did you mean 'ema'?"],
    ['x = 1\nif x > 0\n    plot(x)', "Line 2: expected ':' at the end of the if line but found the end of the line"],
    ['if close > open:\nplot(close)', 'Line 2: the if needs an indented block on the next line'],
    ['plot(close', 'a bracket was opened but never closed'],
    ['if close > open && close > 1:\n    plot(1)', "Line 1: use 'and' instead of '&&'"],
    ['// hello\nplot(1)', "Line 1: comments start with '#', not '//'"],
    ['plot(close, colour=red, widht=2)', "Line 1: plot() has no option 'widht'. Did you mean 'width'?"],
    ['var x = 1', "Line 1: use 'keep' instead of 'var'"],
    ['plot(close[-1])', 'would look into the future'],
    ['plotshape(close)', "'plotshape' is not part of StonksScript"],
    ['for i in 10:\n    plot(i)', "can't loop over a number. Did you mean range(...)?"],
    ['x = sma(close)', "sma() is missing 'length'"],
    ['plot(ta.smaa(close, 3))', "'ta' has no 'smaa'. Did you mean 'sma'?"],
    ['while True:\n    x = 1', 'ran more than'],
    ['plot(close, style="dotz")', 'plot() style must be one of'],
    ['  plot(1)', 'indented but nothing above it opens a block'],
    ['break', "'break' can only be used inside a for or while loop"],
  ])('%s', (code, msg) => {
    expect(err(code)).toContain(msg);
  });
});

describe('StonksScript: examples all run', () => {
  it.each(EXAMPLES.map((e) => [e.name, e.code]))('%s', (_name, code) => {
    const r = run(code);
    expect(r.meta.plots.length + r.meta.levels.length + (r.output.markers?.length ?? 0) + (r.output.barColors ? 1 : 0) + (r.output.background ? 1 : 0)).toBeGreaterThan(0);
  });
});
