/**
 * Yahoo's pre-market, after-hours and overnight intraday bars often carry stray prints: late-reported trades at
 * an old price that stretch a wick (or the open) several percent away from where the stock actually traded,
 * e.g. a 4 PM after-hours bar on a broad ETF reaching down 7%. TradingView filters these out, so its candles
 * stay tight. Here every extended-hours bar is pulled back into a band around the prices it really moved
 * between (the previous close and its own close), widened by several typical extended-hours moves (at least
 * 1.5%) so that genuine moves, such as an earnings reaction, still show. A wick past that band is dropped back
 * to the body and an open past it becomes the previous close. A close is only replaced (by the previous one) when
 * it is past the band around both neighbouring closes, i.e. price was back where it started one bar later, so a
 * move that holds is kept. Regular-session bars are never touched.
 */
export interface OhlcArrays {
  t: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
}

/** How many typical extended-hours bodies a wick may reach past the band before it counts as a stray print. */
const SLACK_RANGES = 8;
/** Floor on the slack as a fraction of price: only prints well clear of where the stock traded are dropped. */
const MIN_SLACK = 0.015;

export function cleanExtendedBars(bars: OhlcArrays, isExtended: (t: number) => boolean): void {
  const ext: number[] = [];
  for (let i = 0; i < bars.t.length; i++) if (isExtended(bars.t[i])) ext.push(i);
  if (!ext.length) return;
  // Bodies are rarely hit by stray prints (only the odd open), so their median is a steady measure of how far
  // price normally moves in an extended-hours bar; the wicks themselves are what may be bad.
  const bodies = ext.map((i) => Math.abs(bars.c[i] - bars.o[i])).sort((a, b) => a - b);
  const typical = bodies[Math.floor(bodies.length / 2)];
  for (const i of ext) {
    const prev = i > 0 ? bars.c[i - 1] : bars.c[i];
    const slack = Math.max(SLACK_RANGES * typical, MIN_SLACK * prev);
    // The newest bar has no next close to judge it by, so it keeps its own.
    const next = bars.c[i + 1];
    if (next !== undefined && (bars.c[i] < Math.min(prev, next) - slack || bars.c[i] > Math.max(prev, next) + slack)) bars.c[i] = prev;
    const c = bars.c[i];
    const lo = Math.min(prev, c) - slack;
    const hi = Math.max(prev, c) + slack;
    if (bars.o[i] < lo || bars.o[i] > hi) bars.o[i] = prev;
    const top = Math.max(bars.o[i], c);
    const bottom = Math.min(bars.o[i], c);
    // A stray wick hides the bar's real extreme, so the best stand-in is the body edge, not the band edge.
    if (bars.h[i] > hi) bars.h[i] = top;
    if (bars.l[i] < lo) bars.l[i] = bottom;
  }
}
