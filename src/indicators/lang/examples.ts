// Ready-made StonksScript examples shown in the script editor (and run by the tests).

export interface ScriptExample {
  name: string;
  description: string;
  code: string;
}

export const STARTER = `# My first StonksScript indicator
# The script runs once for every bar, oldest to newest.
indicator("EMA Cross", overlay=True)

fast_length = input("Fast length", 12, min=1)
slow_length = input("Slow length", 26, min=1)

fast = ema(close, fast_length)
slow = ema(close, slow_length)

plot(fast, "Fast EMA", color=blue)
plot(slow, "Slow EMA", color=orange, width=2)

if crossover(fast, slow):
    buy()
elif crossunder(fast, slow):
    sell()
`;

export const EXAMPLES: ScriptExample[] = [
  { name: 'EMA cross signals', description: 'Two moving averages with buy and sell arrows where they cross.', code: STARTER },
  {
    name: 'RSI with zones',
    description: 'RSI in its own pane, colored by strength, with shaded overbought/oversold zones.',
    code: `indicator("RSI Zones", overlay=False, min=0, max=100)

length = input("Length", 14, min=2)
upper = input("Overbought", 70)
lower = input("Oversold", 30)

r = rsi(close, length)

line_color = green if r > 50 else red
plot(r, "RSI", color=line_color, width=2)

top = hline(upper, "Overbought", color=red)
bottom = hline(lower, "Oversold", color=green)
fill(top, bottom, color=fade(purple, 0.08))

if r > upper:
    background(fade(red, 0.12))
elif r < lower:
    background(fade(green, 0.12))
`,
  },
  {
    name: 'MACD histogram',
    description: 'MACD line, signal line and a histogram that changes shade as momentum fades.',
    code: `indicator("MACD", overlay=False)

macd_line, signal_line, hist = macd(close, 12, 26, 9)

if hist >= 0:
    bar = green if hist > hist[1] else fade(green, 0.45)
else:
    bar = red if hist < hist[1] else fade(red, 0.45)

plot(hist, "Histogram", color=bar, style="histogram")
plot(macd_line, "MACD", color=blue)
plot(signal_line, "Signal", color=orange)
hline(0, color=gray)
`,
  },
  {
    name: 'Bollinger squeeze',
    description: 'Bollinger Bands with a fill, plus a dot when the bands are the narrowest in 120 bars.',
    code: `indicator("Bollinger Squeeze", overlay=True)

length = input("Length", 20)
mult = input("Std devs", 2.0)

basis, upper, lower = bollinger(close, length, mult)
width = (upper - lower) / basis

u = plot(upper, "Upper", color=teal)
l = plot(lower, "Lower", color=teal)
plot(basis, "Basis", color=orange, style="dashed")
fill(u, l, color=fade(teal, 0.08))

if width == lowest(width, 120):
    mark("squeeze", position="below", color=yellow, shape="circle")
`,
  },
  {
    name: 'SuperTrend',
    description: 'SuperTrend line colored by direction, with arrows on trend flips and colored candles.',
    code: `indicator("SuperTrend", overlay=True)

factor = input("Factor", 3.0)
length = input("ATR length", 10)

line, direction = supertrend(factor, length)
up = direction == 1

plot(line, "SuperTrend", color=green if up else red, width=2, style="step")
bar_color(fade(green, 0.9) if up else fade(red, 0.9))

if direction != direction[1] and bar_index > length:
    if up:
        buy("Up")
    else:
        sell("Down")
`,
  },
  {
    name: 'Session VWAP bands',
    description: 'VWAP that resets each day, with bands one and two standard deviations away.',
    code: `indicator("VWAP Bands", overlay=True)

mid = vwap(hlc3, "day")

# Running volume-weighted variance since the start of the day.
keep sum_v = 0.0
keep sum_dev = 0.0
if is_new_day:
    sum_v = 0.0
    sum_dev = 0.0
sum_v += volume
sum_dev += volume * (hlc3 - mid) ** 2
sd = sqrt(sum_dev / sum_v) if sum_v > 0 else na

plot(mid, "VWAP", color=blue, width=2)
a = plot(mid + sd, "+1", color=fade(blue, 0.6))
b = plot(mid - sd, "-1", color=fade(blue, 0.6))
plot(mid + 2 * sd, "+2", color=fade(blue, 0.35), style="dotted")
plot(mid - 2 * sd, "-2", color=fade(blue, 0.35), style="dotted")
fill(a, b, color=fade(blue, 0.06))
`,
  },
  {
    name: 'Volume spikes',
    description: 'Volume bars that light up when volume is far above its average.',
    code: `indicator("Volume Spikes", overlay=False)

length = input("Average length", 20)
spike = input("Spike multiple", 2.0)

avg = sma(volume, length)
is_spike = volume > avg * spike

bar = yellow if is_spike else (fade(green, 0.5) if close >= open else fade(red, 0.5))
plot(volume, "Volume", color=bar, style="columns")
plot(avg, "Average", color=blue)

if is_spike:
    mark(f"{volume / avg:.1f}x", position="above", color=yellow, shape="circle")
`,
  },
  {
    name: 'Up/down streaks',
    description: 'Counts how many closes in a row went up (positive) or down (negative), using keep.',
    code: `indicator("Streaks", overlay=False)

keep streak = 0

if close > close[1]:
    streak = streak + 1 if streak > 0 else 1
elif close < close[1]:
    streak = streak - 1 if streak < 0 else -1
else:
    streak = 0

plot(streak, "Streak", color=green if streak > 0 else red, style="histogram")
hline(0)

if is_last:
    print(f"Current streak: {streak} bars")
`,
  },
  {
    name: 'Inside & outside bars',
    description: 'Colors inside bars and marks outside (engulfing range) bars.',
    code: `indicator("Inside / Outside Bars", overlay=True)

inside = high < high[1] and low > low[1]
outside = high > high[1] and low < low[1]

if inside:
    bar_color(yellow)
if outside:
    mark("O", position="above", color=purple, shape="square")
`,
  },
  {
    name: 'Pivot points',
    description: 'Swing highs and lows found with pivot_high / pivot_low, drawn back where they happened.',
    code: `indicator("Swing Pivots", overlay=True)

left = input("Bars left", 5)
right = input("Bars right", 5)

ph = pivot_high(high, left, right)
pl = pivot_low(low, left, right)

# A pivot is only known 'right' bars later, so shift the dots back with offset.
plot(ph, "Swing high", color=red, style="circles", width=3, offset=-right)
plot(pl, "Swing low", color=green, style="circles", width=3, offset=-right)

keep last_high = na
if not is_na(ph):
    last_high = ph
plot(last_high, "Last swing high", color=fade(red, 0.5), style="step")
`,
  },
  {
    name: 'Custom function',
    description: 'Defines a reusable function (a zero-lag EMA) and calls it twice.',
    code: `indicator("Zero-lag EMA", overlay=True)

def zlema(source, length):
    lag = int((length - 1) / 2)
    adjusted = source + (source - source[lag])
    return ema(adjusted, length)

fast = zlema(close, input("Fast", 10))
slow = zlema(close, input("Slow", 30))

plot(fast, "ZLEMA fast", color=aqua)
plot(slow, "ZLEMA slow", color=fuchsia, width=2)
`,
  },
  {
    name: 'Heat-colored momentum',
    description: 'Rate of change with a smooth red-to-green gradient.',
    code: `indicator("Momentum Heat", overlay=False)

change_pct = roc(close, input("Length", 10))
heat = gradient(change_pct, -5, 5, red, green)

plot(change_pct, "ROC %", color=heat, style="columns")
hline(0, color=gray, style="solid")
`,
  },
];
