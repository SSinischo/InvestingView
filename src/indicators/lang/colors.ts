// Color helpers for StonksScript: named colors, rgb(), fade() and gradient().

export const NAMED_COLORS: Record<string, string> = {
  red: '#f23645',
  green: '#089981',
  blue: '#2962ff',
  orange: '#ff9800',
  yellow: '#fbc02d',
  purple: '#9c27b0',
  teal: '#00897b',
  aqua: '#00bcd4',
  lime: '#00e676',
  pink: '#e91e63',
  fuchsia: '#e040fb',
  maroon: '#880e4f',
  navy: '#1a237e',
  olive: '#808000',
  gray: '#787b86',
  grey: '#787b86',
  silver: '#b2b5be',
  white: '#ffffff',
  black: '#000000',
};

/** [r, g, b, a] with a in 0..1, or null when the text is not a color. */
export function parseColor(c: string): [number, number, number, number] | null {
  if (typeof c !== 'string') return null;
  const s = c.trim().toLowerCase();
  if (NAMED_COLORS[s]) return parseColor(NAMED_COLORS[s]);
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
  }
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const p = m[1].split(',').map((x) => parseFloat(x));
    if (p.length < 3 || p.slice(0, 3).some((x) => !Number.isFinite(x))) return null;
    return [p[0], p[1], p[2], Number.isFinite(p[3]) ? p[3] : 1];
  }
  return null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const hex2 = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');

export function rgba(r: number, g: number, b: number, a = 1): string {
  a = clamp(Number.isFinite(a) ? a : 1, 0, 1);
  if (a >= 1) return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  return `rgba(${Math.round(clamp(r, 0, 255))},${Math.round(clamp(g, 0, 255))},${Math.round(clamp(b, 0, 255))},${+a.toFixed(3)})`;
}

/** #rrggbb without transparency (the chart's style editor works with these). */
export function toHex(c: string, fallback = '#2962ff'): string {
  const p = parseColor(c);
  return p ? `#${hex2(p[0])}${hex2(p[1])}${hex2(p[2])}` : fallback;
}

/** The color at opacity 0..1. */
export function fade(c: string, opacity: number): string {
  const p = parseColor(c);
  if (!p) return c;
  return rgba(p[0], p[1], p[2], p[3] * clamp(opacity, 0, 1));
}

/** Blends from `lo` to `hi` as value moves from `low` to `high`. */
export function gradient(value: number, low: number, high: number, lo: string, hi: string): string {
  const a = parseColor(lo),
    b = parseColor(hi);
  if (!a || !b) return lo;
  if (!Number.isFinite(value)) return '';
  const t = high === low ? 1 : clamp((value - low) / (high - low), 0, 1);
  return rgba(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t);
}
