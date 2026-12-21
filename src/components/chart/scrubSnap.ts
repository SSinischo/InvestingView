import type { Bar } from '../../indicators/registry';
import { DAY_SHIFT } from '../../lib/session';

/**
 * Light snapping for reading a chart by touch: a finger near a meaningful bar (the session open or close, the
 * high or low on screen, the start of a day, an hour, a month or a year) lands on it. Stronger targets catch from
 * further away; weak ones only count when they're spread out enough not to make every position sticky.
 */
export interface SnapTarget {
  i: number;
  /** 0 = open/close/high/low, 1 = day or year starts, 2 = round hours and month starts. */
  tier: 0 | 1 | 2;
  label?: string;
}

export interface SnapContext {
  intraday: boolean;
  /** Exchange UTC offset (seconds) at a time. */
  offAt: (t: number) => number;
  /** Regular session as exchange-local time-of-day seconds [start, end). */
  regular?: [number, number];
}

/** Catch radius (px) per tier. */
export const SNAP_RADIUS = [8, 5, 0] as const;

/** Snap candidates that don't depend on what's on screen. */
export function snapCandidates(bars: Bar[], c: SnapContext): SnapTarget[] {
  const out: SnapTarget[] = [];
  if (bars.length < 2) return out;
  const local = (t: number) => t + c.offAt(t);
  if (c.intraday) {
    // A stock's trading day starts with the overnight session at 20:00 the evening before.
    const day = (t: number) => Math.floor((local(t) + (c.regular ? DAY_SHIFT : 0)) / 86400);
    const tod = (t: number) => ((local(t) % 86400) + 86400) % 86400;
    const isReg = (t: number) => !c.regular || (tod(t) >= c.regular[0] && tod(t) < c.regular[1]);
    for (let i = 0; i < bars.length; i++) {
      const t = bars[i].t;
      const prev = bars[i - 1];
      const next = bars[i + 1];
      const newDay = !prev || day(prev.t) !== day(t);
      const reg = isReg(t);
      if (c.regular && reg && (newDay || !isReg(prev!.t))) out.push({ i, tier: 0, label: 'Open' });
      // The newest bar of a live session isn't the close yet, so a close needs a later bar after it.
      else if (c.regular && reg && next && (day(next.t) !== day(t) || !isReg(next.t))) out.push({ i, tier: 0, label: 'Close' });
      else if (newDay) out.push({ i, tier: 1, label: c.regular && !reg ? (tod(t) >= c.regular[1] ? 'Overnight' : 'Pre-market') : undefined });
      else if (tod(t) % 3600 === 0) out.push({ i, tier: 2 });
    }
  } else {
    for (let i = 1; i < bars.length; i++) {
      const a = new Date(bars[i - 1].t * 1000);
      const b = new Date(bars[i].t * 1000);
      if (a.getUTCFullYear() !== b.getUTCFullYear()) out.push({ i, tier: 1, label: String(b.getUTCFullYear()) });
      else if (a.getUTCMonth() !== b.getUTCMonth()) out.push({ i, tier: 2 });
    }
  }
  return out;
}

/**
 * The bar a finger at `x` lands on. `xOf` maps a bar index to its x (null when off-screen), `raw` is the bar under
 * the finger, and [from, to] the visible bars; `width` is the plot width.
 */
export function pickSnap(
  x: number,
  raw: number,
  cands: SnapTarget[],
  bars: Bar[],
  from: number,
  to: number,
  width: number,
  xOf: (i: number) => number | null,
): { i: number; label?: string; snapped: boolean } {
  if (to < from) return { i: raw, snapped: false };
  let targets = cands.filter((t) => t.i >= from && t.i <= to);
  // Session opens and closes are strong targets on a one-day chart; across several days there are two a day and
  // they would catch the finger nearly everywhere, so they count as weak ones (kept only when spread out).
  const sessionMarks = targets.filter((t) => t.tier === 0).length;
  if (sessionMarks > 2) targets = targets.map((t) => (t.tier === 0 ? { ...t, tier: 1 as const } : t));
  let hi = from,
    lo = from;
  for (let i = from + 1; i <= to; i++) {
    if (bars[i].h > bars[hi].h) hi = i;
    if (bars[i].l < bars[lo].l) lo = i;
  }
  if (to > from) targets.push({ i: hi, tier: 0, label: 'High' }, { i: lo, tier: 0, label: 'Low' });
  const counts = [0, 0, 0];
  for (const t of targets) counts[t.tier]++;
  let best: SnapTarget | null = null;
  let bestD = Infinity;
  for (const t of targets) {
    const r = SNAP_RADIUS[t.tier];
    if (r <= 0) continue;
    // Weak targets packed closer than a few catch radii apart would make the whole chart sticky.
    if (t.tier > 0 && width / counts[t.tier] < 4 * r) continue;
    const tx = xOf(t.i);
    if (tx === null) continue;
    const d = Math.abs(tx - x);
    if (d > r) continue;
    if (!best || t.tier < best.tier || (t.tier === best.tier && d < bestD)) {
      best = t;
      bestD = d;
    }
  }
  return best ? { i: best.i, label: best.label, snapped: true } : { i: raw, snapped: false };
}
