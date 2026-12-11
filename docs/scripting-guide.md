# StonksScript guide

StonksScript is the language for writing your own chart indicators in StonksView. It reads like Python and draws like TradingView's Pine Script: you describe what to calculate for **one bar**, and StonksView runs your script on every bar of the chart, oldest to newest, then draws the result.

You don't need to know how to program to use it. If you can read `if close > open:` and guess what it means, you can write indicators.

```python
indicator("My first indicator", overlay=True)

average = sma(close, 20)
plot(average, "20-bar average", color=blue)

if close > average and close[1] <= average[1]:
    buy("Above")
```

## Contents

This guide covers, in order:

1. Getting started: where the editor is, and how to add a script to a chart
2. How a script runs: bars, `keep`, and looking back with `x[1]`
3. Language basics: values, math, `if`, loops, functions, lists and text
4. Price data and bar information
5. Inputs: settings people can change without editing code
6. Drawing: `plot`, `hline`, `fill`, markers, bar colors and backgrounds
7. Colors
8. Built-in functions, by category
9. Finding mistakes: Check, error messages and `print()`
10. Tips and common mistakes
11. Coming from Pine Script
12. Limits and the JavaScript mode

## Getting started

1. Open a chart (Supercharts, or the chart on any symbol page).
2. Tap **Indicators** (the flask button in the chart toolbar), then the **Scripts** tab.
3. The editor opens with a working example. Pick another one from **Examples…** if you like.
4. Tap **Check** to run the script on the chart's data. You'll see what it draws, or an error with the line number.
5. Tap **Add to chart**.

To change a script that is already on a chart, open the indicator's **Settings** (the gear in its legend row). The **Code** tab has the editor; the **Inputs** tab has the script's settings; the **Style** tab changes colors and line widths without touching the code.

**Save** keeps a script in your library (the chips above the editor). Saved scripts sync between your devices when you're signed in.

> On a phone, the row of keys under the editor types the symbols that phone keyboards hide: indent (⇥), outdent (⇤), `:`, brackets, quotes, `=`, `_`, `#`, `<` and `>`. Pressing Enter after a line that ends in `:` indents the next line for you.

## How a script runs

This is the one idea that makes everything else click: **your script runs once per bar.**

If the chart has 500 bars, StonksView runs your script 500 times, starting at the oldest bar. Each time, `close` is that bar's closing price, `high` is its high, and so on. Whatever you `plot()` becomes that bar's point on the line.

```python
# On every bar: how far did price move from open to close?
move = close - open
plot(move, "Move", style="histogram")
```

### Variables start fresh on every bar

A normal variable is recalculated on each bar. If a bar never reaches the line that sets it (because it's inside an `if` that was false), the variable is **na** ("not available") on that bar, and nothing is drawn there.

```python
if close > open:
    up_size = close - open

plot(up_size)   # draws only on green bars
```

### `keep`: remember a value from bar to bar

To carry a value forward (a counter, a running total, the last signal price), declare it with `keep`. The starting value is used once, on the first bar; after that the variable keeps whatever you last stored in it.

```python
keep green_bars = 0

if close > open:
    green_bars += 1

plot(green_bars, "Green bars so far")
```

### Looking back: `x[1]`

Put a number in square brackets after a value to read it from earlier bars. `close[1]` is the previous bar's close, `close[5]` is five bars ago, and `close[0]` is the same as `close`.

```python
change = close - close[1]
plot(change)
```

This works on the built-in prices (`close[1]`, `high[3]`, `volume[1]`), on **any variable** you create (`average[1]`), and even on a calculation in brackets (`(high - low)[1]`). Looking back past the first bar gives `na`.

You can't look into the future: `close[-1]` is an error.

## Language basics

### Comments

Anything after `#` on a line is a note for humans and is ignored.

```python
# This whole line is a comment
length = 14  # so is this part
```

### Values

| Kind | Examples | Notes |
| --- | --- | --- |
| Numbers | `14`, `2.5`, `-3`, `1_000_000`, `1e6` | Whole numbers and decimals are the same kind. |
| True/False | `True`, `False` | `true`/`false` also work. |
| Text | `"Buy"`, `'RSI'` | Single or double quotes. |
| Missing | `na`, `None` | Means "no value". Lines skip it, math with it gives `na`. |
| Lists | `[10, 20, 50]` | See **Lists** below. |
| Colors | `red`, `"#ff9800"`, `rgb(255, 152, 0)` | Colors are text underneath. |

### Math

| Write | Meaning |
| --- | --- |
| `a + b`, `a - b`, `a * b`, `a / b` | Add, subtract, multiply, divide. Dividing by zero gives `na` instead of crashing. |
| `a // b` | Divide and round down (`7 // 2` is `3`). |
| `a % b` | Remainder (`7 % 2` is `1`). Handy for "every other bar": `bar_index % 2 == 0`. |
| `a ** b` | Power (`2 ** 3` is `8`). |
| `-a` | Negative. |

Text can be joined with `+`: `"RSI " + str(14)`.

### Comparisons and logic

`==` (equal), `!=` (not equal), `<`, `>`, `<=`, `>=` give `True` or `False`. Combine them with the words `and`, `or` and `not`:

```python
strong_green = close > open and volume > volume[1]
quiet = not strong_green
```

Comparisons can be chained like in math class: `30 < rsi_value < 70` means "between 30 and 70".

`x in my_list` checks whether a list contains a value. `x is na` (or `is_na(x)`) checks for a missing value.

`<`, `>`, `<=` and `>=` with `na` are always `False`. To test for `na`, use `x is na`, `x == na` or `is_na(x)`.

### Doing things only sometimes: `if`

End the `if` line with a colon `:` and **indent** the lines that belong to it (4 spaces is the convention; the editor does this for you). Add `elif` ("else if") and `else` as needed.

```python
if close > open:
    bar_color(green)
elif close < open:
    bar_color(red)
else:
    bar_color(gray)
```

For short choices there's an inline form: `value_if_true if condition else value_if_false`.

```python
line_color = green if close > open else red
```

A one-line `if` is fine too: `if close > high[1]: buy()`.

### Loops

`for` repeats a block for each item. `range(n)` gives `0, 1, …, n-1`; `range(a, b)` gives `a … b-1`; `range(a, b, step)` counts by `step`.

```python
# Average of the last 5 closes, written out by hand
total = 0
for i in range(5):
    total += close[i]
plot(total / 5)
```

`while condition:` repeats while the condition is true. `break` leaves a loop early and `continue` skips to the next round. A loop that runs more than 100,000 times on one bar stops with an error, so a mistake can't freeze the app.

### Your own functions: `def`

Name a calculation once and reuse it. `return` sends the answer back. Parameters can have defaults.

```python
def band(source, length=20, width=2):
    middle = sma(source, length)
    spread = stdev(source, length) * width
    return middle + spread, middle - spread   # two answers at once

upper, lower = band(close)
upper2, lower2 = band(close, width=3)
```

Built-in functions like `sma()` inside your function keep a separate history **for each place you call it**, so `band(close)` and `band(close, width=3)` above don't mix up their averages. Define functions at the top level of the script (not inside an `if` or a loop). They can be used anywhere in the script, even above the `def`.

### Several values at once

Some functions return more than one value (`macd()`, `bollinger()`, `supertrend()`…). Unpack them with commas:

```python
macd_line, signal_line, histogram = macd(close)
```

### Lists

```python
lengths = [10, 20, 50]
first = lengths[0]       # 10 (counting starts at 0)
last = lengths[-1]       # 50 (negative counts from the end)
lengths.append(100)
how_many = len(lengths)
```

List tools: `append(x)`, `pop()`, `pop(i)`, `insert(i, x)`, `clear()`, `index(x)`, `count(x)`, plus `len()`, `sum()`, `min()`, `max()`, `avg()` and `sorted()`.

On a list, `my_list[0]` is an item, not a past bar. A list made with `keep` survives from bar to bar, so you can collect values over time:

```python
keep swing_highs = []
p = pivot_high(5, 5)
if not is_na(p):
    swing_highs.append(p)
```

### Text and f-strings

Put an `f` before the quotes to drop values into text with `{ }`. Add `:.2f` for 2 decimals, `:,` for thousands separators, or `:.1%` for a percentage.

```python
r = rsi(close, 14)
if is_last:
    print(f"RSI is {r:.1f} on {year}-{month}-{day}")
```

`str(x)` turns anything into text; `int(x)` and `float(x)` turn text or numbers into numbers.

## Price data and bar information

These names are always available. Each one is the value **for the bar being calculated**, and all of them can be read from earlier bars with `[n]`.

| Name | Meaning |
| --- | --- |
| `open`, `high`, `low`, `close` | The bar's prices. |
| `volume` | The bar's volume. |
| `hl2` | `(high + low) / 2` |
| `hlc3` | `(high + low + close) / 3`, often called the "typical price". |
| `ohlc4` | `(open + high + low + close) / 4` |
| `hlcc4` | `(high + low + close + close) / 4` |
| `time` | The bar's open time, in seconds since 1970 (UTC). |
| `year`, `month`, `day`, `hour`, `minute` | The bar's date and time in the exchange's time zone. `month` is 1–12. |
| `weekday` | 0 = Monday … 6 = Sunday. |
| `bar_index` | 0 on the oldest bar, counting up by one per bar. |
| `is_first`, `is_last` | `True` on the oldest / newest bar. Use `is_last` to print a final value once. |
| `is_new_day`, `is_new_week`, `is_new_month` | `True` on the first bar of a new day / week / month. Great for resetting running totals. |
| `bar_count` | How many bars the chart has loaded. |
| `symbol` | The active chart's ticker symbol (e.g. `"AAPL"`). |
| `interval_seconds` | Bar size in seconds (60 for 1-minute bars, 86400 for daily). |
| `is_intraday` | `True` on minute and hour charts. |
| `na` | The "no value" value. |
| `pi`, `e`, `inf` | Math constants. |

> The chart loads more history as you scroll back, and your script re-runs on the larger set, so the oldest bars' values can change slightly for indicators that need a warm-up (like long moving averages).

## Inputs: settings without editing code

`input()` creates a setting that appears on the indicator's **Inputs** tab. The script uses the default until someone changes it there.

```python
length = input("Length", 14, min=1, max=500)
mult   = input("Multiplier", 2.0, step=0.1)
show   = input("Show signals", True)
mode   = input("Mode", "Fast", options=["Fast", "Slow"])
src    = input.source("Source", close)
tint   = input.color("Line color", "#2962ff")
```

The kind of setting follows from the default value:

| Default | Setting shown | Your script gets |
| --- | --- | --- |
| Whole number (`14`) | Number box (whole numbers) | A whole number |
| Decimal (`2.0`) | Number box | A number |
| `True` / `False` | Checkbox | `True` or `False` |
| Text with `options=[…]` | Drop-down | The chosen text |
| A hex color (`"#2962ff"`) | Color picker | The color |
| Other text | Text box | The text |

Also available: `input.int(...)`, `input.float(...)`, `input.bool(...)`, `input.string(...)`, `input.color(...)` and `input.source(...)`, which force the kind. `input.source("Source", close)` shows a drop-down of `open`, `high`, `low`, `close`, `hl2`, `hlc3`, `ohlc4`, `hlcc4` and `volume`, and gives you that price for each bar.

Each input is identified by its title, so give every input a different title.

## Drawing on the chart

### `indicator()`: name and placement

Put this first. All parts are optional.

```python
indicator("RSI Zones", overlay=False, precision=1, min=0, max=100)
```

| Option | What it does |
| --- | --- |
| `title` | The name shown in the legend (unless you name the script yourself). |
| `overlay` | `True` draws on the price chart; `False` gives the indicator its own pane below. Leave it out and StonksView decides from your numbers: values near the price go on the price chart, anything else (like RSI's 0–100) gets its own pane. |
| `precision` | Decimal places in the legend and price scale. |
| `min`, `max` | Fix the scale of a separate pane (for example 0 and 100 for an oscillator). |

### `plot()`: draw a line, columns, dots…

```python
plot(value, title="Plot 1", color=None, width=1, style="line", offset=0)
```

| Option | What it does |
| --- | --- |
| `value` | The number to draw for this bar. `na` leaves a gap. |
| `title` | Name in the legend and the Style tab. |
| `color` | Any color. It may change from bar to bar: `color=green if close > open else red`. |
| `width` | Line width, 1 to 4. |
| `style` | `"line"`, `"dashed"`, `"dotted"`, `"step"`, `"area"`, `"histogram"`, `"columns"` or `"circles"`. |
| `offset` | Shift the drawing sideways by this many bars: negative moves it back in time, positive pushes it forward (even past the last bar). |

Call `plot()` on every bar (at the top level, not inside an `if`) and use `na` for bars you want blank. Each `plot()` line in your code is one line on the chart.

`plot()` gives back a handle you can pass to `fill()`.

### `hline()`: a horizontal level

```python
overbought = hline(70, "Overbought", color=red, style="dashed")
```

`style` is `"dashed"` (default), `"solid"` or `"dotted"`. Levels work in a separate pane and on the price chart.

### `fill()`: shade between two lines

```python
upper_line = plot(upper, "Upper")
lower_line = plot(lower, "Lower")
fill(upper_line, lower_line, color=fade(blue, 0.1))

# Two-color cloud: green when fast >= slow, red when fast < slow
fill(fast_line, slow_line, color=fade(green, 0.15), color_down=fade(red, 0.15))

top = hline(70)
bottom = hline(30)
fill(top, bottom, color=fade(purple, 0.08))
```

Fill between two plots or between two hlines (one hline fill per script). Save each `plot()` / `hline()` in a variable so you can pass it in.

### Markers: `mark()`, `buy()` and `sell()`

```python
mark(text="", position="above", color=None, shape="arrow")
buy(text="Buy")     # green arrow under the bar
sell(text="Sell")   # red arrow over the bar
```

Call them inside an `if` to mark only the bars you care about. `position` is `"above"`, `"below"` or `"on"`; `shape` is `"arrow"`, `"circle"` or `"square"`. The text can be an f-string: `mark(f"{volume / avg:.1f}x")`.

### `bar_color()` and `background()`

```python
if close > high[1]:
    bar_color(yellow)                 # recolor this candle

if rsi(close, 14) < 30:
    background(fade(green, 0.15))     # shade this bar's column
```

`bar_color()` changes candles and bars on the price chart. `background()` shades the full height of the indicator's pane (the price chart for an overlay). Pass `None` to leave a bar alone: `bar_color(orange if big else None)`.

## Colors

Named colors: `red`, `green`, `blue`, `orange`, `yellow`, `purple`, `teal`, `aqua`, `lime`, `pink`, `fuchsia`, `maroon`, `navy`, `olive`, `gray` (or `grey`), `silver`, `white`, `black`. They also exist as `color.red` and so on.

| Write | Gives |
| --- | --- |
| `"#ff9800"` | Any hex color. `"#ff980080"` includes transparency. |
| `rgb(255, 152, 0)` | Red, green and blue from 0 to 255. |
| `rgb(255, 152, 0, 0.5)` | …at 50% opacity. |
| `fade(blue, 0.2)` | The color at 20% opacity: great for fills and backgrounds. |
| `gradient(value, low, high, red, green)` | A blend from the first color (at `low`) to the second (at `high`). |

```python
heat = gradient(rsi(close, 14), 30, 70, red, green)
plot(close, color=heat, width=3)
```

## Built-in functions

`source` means any number series (`close`, `hl2`, a variable, a calculation). `length` is a number of bars. Options with `=` have defaults and can be left out or given by name, like `rsi(length=21)`.

Every function also works with Pine's `ta.` prefix (`ta.sma`) and math functions with `math.` (`math.abs`).

### Moving averages

| Function | What it gives |
| --- | --- |
| `sma(source, length)` | Simple moving average. |
| `ema(source, length)` | Exponential moving average. |
| `rma(source, length)` | Wilder's smoothing (used inside RSI and ATR). Also `smma`. |
| `wma(source, length)` | Weighted moving average (recent bars count more). |
| `hma(source, length)` | Hull moving average (fast and smooth). |
| `alma(source, length=9, offset=0.85, sigma=6)` | Arnaud Legoux moving average (Gaussian-weighted). |
| `kama(source, length=10, fast=2, slow=30)` | Kaufman adaptive moving average. |
| `dema(source, length)`, `tema(source, length)` | Double and triple EMAs (less lag). |
| `vwma(source, length)` | Volume-weighted moving average. |
| `vwap(source=hlc3, anchor="day")` | Volume-weighted average price, restarting each `"day"`, `"week"`, `"month"`, `"quarter"` or `"year"`. |

### Oscillators and momentum

| Function | What it gives |
| --- | --- |
| `rsi(source=close, length=14)` | Relative Strength Index, 0–100. |
| `macd(source=close, fast=12, slow=26, signal=9)` | Three values: MACD line, signal line, histogram. |
| `stoch(length=14, smooth_k=1, smooth_d=3)` | Two values: %K and %D (0–100). |
| `cci(source=hlc3, length=20)` | Commodity Channel Index. |
| `mfi(length=14, source=hlc3)` | Money Flow Index, 0–100. |
| `wpr(length=14)` | Williams %R, −100 to 0. |
| `acc_dist()` | Accumulation / Distribution line. |
| `percentrank(source, length=14)` | Percent rank of `source` over the last `length` bars (0–100). |
| `roc(source, length)` | Rate of change, in percent. |
| `change(source, length=1)` / `mom(source, length)` | Difference from `length` bars ago. |
| `linreg(source, length, offset=0)` | Linear-regression line value. |
| `correlation(a, b, length)` | Correlation of two series, −1 to 1. |

### Volatility, bands and trend

| Function | What it gives |
| --- | --- |
| `atr(length=14)` | Average True Range. |
| `tr()` | True range of this bar. |
| `stdev(source, length)`, `variance(source, length)` | Standard deviation and variance. |
| `bollinger(source=close, length=20, mult=2)` | Three values: middle, upper, lower. Also `bb`. |
| `keltner(source=close, length=20, mult=2, atr_length=10)` | Three values: middle, upper, lower. |
| `donchian(length=20)` | Three values: upper, lower, middle. |
| `supertrend(factor=3, length=10)` | Two values: the line, and the direction (**1 = uptrend, −1 = downtrend**). |
| `dmi(di_length=14, adx_length=14)` | Three values: `+DI`, `−DI`, and `ADX`. |
| `adx(length=14)` | Average Directional Index (trend strength). |
| `psar(start=0.02, inc=0.02, max=0.2)` | Parabolic SAR stop-and-reverse level. |

### Highs, lows and pivots

| Function | What it gives |
| --- | --- |
| `highest(source, length)` / `lowest(source, length)` | Highest / lowest value over the last `length` bars. `highest(20)` alone uses `high` (and `lowest(20)` uses `low`). |
| `bars_since_highest(source, length)` / `bars_since_lowest(...)` | How many bars ago that high or low was (0 = this bar). |
| `pivot_high(source=high, left=5, right=5)` | A swing high's price, reported `right` bars **after** it happened (it isn't confirmed sooner). `na` on other bars. `pivot_high(5, 5)` uses `high`. |
| `pivot_low(source=low, left=5, right=5)` | The same for swing lows. |

Draw pivots where they happened with `plot(..., offset=-right)`.

### Signals and conditions

| Function | What it gives |
| --- | --- |
| `crossover(a, b)` | `True` on the bar where `a` moves from at-or-below `b` to above it. `b` can be a number: `crossover(rsi_value, 30)`. |
| `crossunder(a, b)` | `True` where `a` moves below `b`. |
| `cross(a, b)` | Either of the two. |
| `rising(source, length=1)` / `falling(source, length=1)` | `True` if the value is higher (lower) than each of the last `length` values. |
| `barssince(condition)` | Bars since the condition was last `True` (0 = this bar). |
| `valuewhen(condition, source, occurrence=0)` | The value `source` had the last time the condition was `True` (`occurrence=1` for the time before that…). |

### Running totals and cleanup

| Function | What it gives |
| --- | --- |
| `cum(source)` | Running total since the first bar. |
| `sum(source, length)` | Total of the last `length` values. `sum([a, b, c])` adds a list. |
| `median(source, length)` | Median of the last `length` values. |
| `obv()` | On-Balance Volume. |
| `nz(x, replacement=0)` | `x`, or the replacement when `x` is `na`. |
| `fixnan(source)` | Fills `na` gaps with the last real value. |
| `is_na(x)` | `True` when `x` is `na`. |

### Math

`abs(x)`, `round(x, digits=0)`, `floor(x)`, `ceil(x)`, `sqrt(x)`, `pow(base, exponent)`, `exp(x)`, `log(x)` (natural log; `log(x, 10)` for other bases), `log10(x)`, `sign(x)`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `clamp(x, low, high)`, `min(...)`, `max(...)` and `avg(...)` (several values or one list; `na` values are skipped by `min` and `max`).

### Text, lists and conversion

`str(x)`, `int(x)`, `float(x)`, `bool(x)`, `len(x)`, `range(...)`, `sorted(list, reverse=False)`, and `print(...)`.

## Finding mistakes

### Check

Tap **Check** in the editor to run your script on the chart's data. You'll get either a summary of what it draws ("2 plots · 1 level · 14 markers · in its own pane") or the first error.

### Error messages

Errors name the line and say what went wrong in plain words, and often what to do instead. Tap **Go to line** to jump there; the line is also marked in red. Some examples:

| Message | What it means |
| --- | --- |
| `Line 4: name 'emaa' is not defined. Did you mean 'ema'?` | A typo in a name. |
| `Line 2: expected ':' at the end of the if line` | Every `if`, `elif`, `else`, `for`, `while` and `def` line ends with a colon. |
| `Line 3: the if needs an indented block on the next line` | Indent the lines under an `if`. |
| `this line's indentation doesn't line up with any block above it` | Mixed indentation; make it line up with the block it belongs to. |
| `plot() has no option 'widht'. Did you mean 'width'?` | A misspelled option name. |
| `sma() is missing 'length'` | A required value is missing. |
| `x[-1] would look into the future` | History only goes backwards. |

### `print()`

`print()` writes to the console under the editor (shown after **Check**), with the bar's date in front. Use `is_last` to print just once, on the newest bar:

```python
r = rsi(close, 14)
if is_last:
    print("RSI now:", r)
    print(f"Previous: {r[1]:.2f}")
```

The console keeps the last 300 lines.

## Tips and common mistakes

**Call indicator functions on every bar.** Functions such as `sma()`, `ema()`, `rsi()` and `crossover()` remember their own history, one value per time they run. Put them inside an `if` and they only see the bars where the `if` was true, which gives odd results. Calculate first, decide second:

```python
# Good: the average sees every bar
average = sma(close, 20)
if close > open:
    plot_value = average

# Not what you want: the average only sees green bars
if close > open:
    plot_value = sma(close, 20)
```

**Plot at the top level.** Use `na` (or an inline `if`) for bars you want empty: `plot(value if show else na)`.

**Indicators need a warm-up.** A 200-bar average is `na` for the first 199 bars. That's normal.

**Pivots arrive late.** `pivot_high(5, 5)` can only know a swing high once 5 more bars have printed. Use `offset=-5` to draw it in the right place.

**`=` stores, `==` compares.** `if x = 1:` is a mistake; write `if x == 1:`.

**Indent with spaces.** The editor's Tab key and the ⇥ button insert 4 spaces. Every line in a block must start at the same column.

**Names:** letters, digits and `_`, not starting with a digit. Upper and lower case are different (`Length` and `length` are two names). You can reuse a built-in name as a variable (`high = 5`), but then the built-in is hidden for the rest of the bar, so it's best avoided.

## Coming from Pine Script

Most Pine ideas carry over directly: the script runs per bar, `close[1]` reads history, and functions keep per-call state. The differences are mostly spelling:

| Pine Script | StonksScript |
| --- | --- |
| `//@version=5` | Not needed. |
| `// comment` | `# comment` |
| `indicator("X", overlay=true)` | `indicator("X", overlay=True)` (`true` also works) |
| `var float total = 0` | `keep total = 0` |
| `x := x + 1` | `x = x + 1` or `x += 1` (`:=` is accepted) |
| `cond ? a : b` | `a if cond else b` |
| `ta.sma(close, 20)` | `sma(close, 20)` (`ta.sma` also works) |
| `na(x)` | `is_na(x)` or `x is na` |
| `color.new(color.red, 80)` | `fade(red, 0.2)` (`color.new` also works) |
| `plotshape(cond, style=shape.triangleup)` | `if cond: buy()`, or `mark(...)` |
| `bgcolor(c)` / `barcolor(c)` | `background(c)` / `bar_color(c)` (the Pine names also work) |
| `for i = 0 to 9` | `for i in range(10):` |
| `switch` | `if` / `elif` / `else` |
| `[a, b] = f()` | `a, b = f()` |
| `ta.supertrend()` direction −1 = up | `supertrend()` direction **1 = up** |
| `ta.pivothigh(5, 5)` | `pivot_high(5, 5)` (`pivothigh` also works) |
| Indented blocks with any width | Same idea: blocks are set by indentation |

Not available yet: strategies and backtesting, `request.security()` (other symbols or timeframes), drawing objects (`line.new`, `label.new`, `box.new`, tables) and alerts from scripts. The editor tells you if you use one of these names.

## Limits

* A script runs over all loaded bars each time the chart updates, so keep heavy loops small. A script that takes too long stops with an error instead of freezing the app.
* Loops stop after 100,000 rounds on one bar; lists hold up to 100,000 items.
* A function can call itself, but only about 60 levels deep.
* Up to 5,000 markers are drawn per script.

## JavaScript mode

Scripts written before StonksScript existed use JavaScript, and still work. Pick **JavaScript** in the editor's language menu to write one. JavaScript scripts run once over whole arrays instead of once per bar: `close` is the full list of closes, and you loop over bars yourself.

```javascript
overlay(true);
const len = input('Length', 20);
plot(ta.sma(close, len), 'SMA', '#2962ff');
```

Available there: the series `open`, `high`, `low`, `close`, `volume`, `hl2`, `hlc3`, `ohlc4`, `time`; `ta.*` array functions; `plot(series, title, color, type)`, `hline(value, color)`, `overlay(bool)`, `input(name, default)` and `marker(i, 'above' | 'below', color, text)`. StonksScript is easier for almost everything, so new scripts should use it.
