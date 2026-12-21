import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { resolvedDark, useSettings } from '../../store/settings';

// Categorical series colours (validated for CVD separation and lightness on each surface), in fixed order.
const SERIES_LIGHT = ['#2962ff', '#e67700', '#9c27b0', '#00899b', '#e91e63'];
const SERIES_DARK = ['#5b8cff', '#d17a00', '#c46be6', '#00a0a0', '#f0507f'];
export const MAX_SERIES = SERIES_LIGHT.length;

export function useSeriesColors() {
  const theme = useSettings((s) => s.theme);
  return resolvedDark(theme) ? SERIES_DARK : SERIES_LIGHT;
}

export const UP = 'var(--sv-up)';
export const DOWN = 'var(--sv-down)';

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** About `count` round tick values covering [lo, hi]. */
export function niceTicks(lo: number, hi: number, count = 5): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

export interface LineSeries {
  id: string;
  label: string;
  color: string;
  points: [number, number][];
  dashed?: boolean;
  /** Dots at each point (sparse series such as a term structure). */
  dots?: boolean;
}

export interface BarGroup {
  x: number;
  values: { id: string; label: string; color: string; v: number }[];
}

export interface RefLine {
  x?: number;
  y?: number;
  label?: string;
  color?: string;
  dashed?: boolean;
}

export interface Band {
  x0: number;
  x1: number;
  label?: string;
  opacity?: number;
}

export interface XYChartProps {
  lines?: LineSeries[];
  bars?: BarGroup[];
  /** Bars stack on top of each other (default: side by side). */
  stacked?: boolean;
  refLines?: RefLine[];
  bands?: Band[];
  /** Fill the area between this series and zero: green above, red below. */
  plFill?: string;
  height: number;
  xFmt: (v: number) => string;
  yFmt: (v: number) => string;
  xDomain?: [number, number];
  yDomain?: [number, number];
  /** Always include y = 0. */
  zero?: boolean;
  /** Names at the right end of each line (for ≤ 4 series). */
  directLabels?: boolean;
  /** Extra tooltip rows for the hovered x. */
  tooltipExtra?: (x: number) => ReactNode;
  xLabel?: string;
  /** Called with the data x of a click (e.g. pick a strike). */
  onPick?: (x: number) => void;
}

const PAD = { l: 8, r: 58, t: 10, b: 24 };

/** Linear interpolation of a sorted series at x (undefined outside its range). */
export function interp(points: [number, number][], x: number): number | undefined {
  if (!points.length || x < points[0][0] || x > points[points.length - 1][0]) return undefined;
  let lo = 0,
    hi = points.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (points[m][0] <= x) lo = m;
    else hi = m;
  }
  const [x0, y0] = points[lo],
    [x1, y1] = points[hi];
  return x1 === x0 ? y0 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
}

/**
 * Responsive SVG chart: lines and/or grouped bars on one y-axis, reference lines and bands, a crosshair with a tooltip
 * (mouse and touch), optional profit/loss fill and direct labels. Text uses text colours; marks carry series colours.
 */
export function XYChart(p: XYChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ x: number; px: number; py: number } | null>(null);
  const lines = p.lines ?? [];
  const bars = p.bars ?? [];
  const W = Math.max(width, 10),
    H = p.height;
  const iw = W - PAD.l - PAD.r,
    ih = H - PAD.t - PAD.b;

  const dom = useMemo(() => {
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (const s of lines)
      for (const [x, y] of s.points) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (Number.isFinite(y)) {
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    for (const b of bars) {
      if (b.x < x0) x0 = b.x;
      if (b.x > x1) x1 = b.x;
      const vals = b.values.map((v) => v.v);
      const top = p.stacked ? vals.filter((v) => v > 0).reduce((a, v) => a + v, 0) : Math.max(...vals);
      const bot = p.stacked ? vals.filter((v) => v < 0).reduce((a, v) => a + v, 0) : Math.min(...vals);
      y1 = Math.max(y1, top, 0);
      y0 = Math.min(y0, bot, 0);
    }
    if (p.xDomain) [x0, x1] = p.xDomain;
    if (p.yDomain) [y0, y1] = p.yDomain;
    if (p.zero) {
      y0 = Math.min(y0, 0);
      y1 = Math.max(y1, 0);
    }
    if (!Number.isFinite(x0)) [x0, x1] = [0, 1];
    if (!Number.isFinite(y0)) [y0, y1] = [0, 1];
    if (y1 === y0) [y0, y1] = [y0 - 1, y1 + 1];
    if (x1 === x0) [x0, x1] = [x0 - 1, x1 + 1];
    if (!p.yDomain) {
      const pad = (y1 - y0) * 0.06;
      y1 += pad;
      if (y0 < 0 || !bars.length) y0 -= pad;
    }
    if (bars.length && !p.xDomain) {
      const step = bars.length > 1 ? (x1 - x0) / (bars.length - 1) : 1;
      x0 -= step * 0.6;
      x1 += step * 0.6;
    }
    return { x0, x1, y0, y1 };
  }, [lines, bars, p.xDomain, p.yDomain, p.zero, p.stacked]);

  const sx = (x: number) => PAD.l + ((x - dom.x0) / (dom.x1 - dom.x0)) * iw;
  const sy = (y: number) => PAD.t + (1 - (y - dom.y0) / (dom.y1 - dom.y0)) * ih;
  const clampY = (y: number) => Math.max(PAD.t - 2, Math.min(PAD.t + ih + 2, sy(y)));
  const invX = (px: number) => dom.x0 + ((px - PAD.l) / iw) * (dom.x1 - dom.x0);
  const xt = niceTicks(dom.x0, dom.x1, Math.max(2, Math.floor(iw / 90)));
  const yt = niceTicks(dom.y0, dom.y1, Math.max(2, Math.floor(ih / 45)));

  const path = (pts: [number, number][]) =>
    pts
      .filter(([, y]) => Number.isFinite(y))
      .map(([x, y], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)},${clampY(y).toFixed(1)}`)
      .join('');

  // Bars: grouped side by side within ~80% of the spacing between neighbouring x values.
  const barXs = bars.map((b) => b.x);
  const minGap = barXs.length > 1 ? Math.min(...barXs.slice(1).map((x, i) => x - barXs[i])) : dom.x1 - dom.x0;
  const groupW = Math.max(2, (minGap / (dom.x1 - dom.x0)) * iw * 0.8);
  const nPer = bars[0]?.values.length ?? 1;
  const barW = p.stacked ? groupW : Math.max(1, groupW / nPer - (nPer > 1 ? 1 : 0));

  const nearestBar = (x: number) => bars.reduce<BarGroup | undefined>((best, b) => (!best || Math.abs(b.x - x) < Math.abs(best.x - x) ? b : best), undefined);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left,
      py = e.clientY - r.top;
    if (px < PAD.l || px > PAD.l + iw) return setHover(null);
    const x = bars.length && !lines.length ? (nearestBar(invX(px))?.x ?? invX(px)) : invX(px);
    setHover({ x, px, py });
  };

  const plSeries = p.plFill ? lines.find((l) => l.id === p.plFill) : undefined;
  const id = useMemo(() => Math.random().toString(36).slice(2, 8), []);
  const zeroY = sy(0);

  const nb = hover && bars.length ? nearestBar(hover.x) : undefined;
  const barHit = hover && nb && Math.abs(sx(nb.x) - sx(hover.x)) <= Math.max(groupW / 2 + 4, 8) ? nb : undefined;
  const hoverRows =
    hover &&
    [
      ...lines.map((s) => ({ s, v: interp(s.points, hover.x) })).filter((r) => r.v !== undefined),
      ...(barHit ? barHit.values.map((v) => ({ s: { id: v.id, label: v.label, color: v.color }, v: v.v })) : []),
    ];

  return (
    <div ref={ref} className="relative w-full select-none" style={{ height: H }}>
      {width > 0 && (
        <svg
          width={W}
          height={H}
          className="block touch-pan-y"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
          onPointerCancel={() => setHover(null)}
          onClick={() => hover && p.onPick?.(hover.x)}
          role="img"
        >
          <defs>
            <clipPath id={`pos-${id}`}>
              <rect x={PAD.l} y={PAD.t} width={iw} height={Math.max(0, Math.min(ih, zeroY - PAD.t))} />
            </clipPath>
            <clipPath id={`neg-${id}`}>
              <rect x={PAD.l} y={Math.max(PAD.t, zeroY)} width={iw} height={Math.max(0, PAD.t + ih - Math.max(PAD.t, zeroY))} />
            </clipPath>
            <clipPath id={`plot-${id}`}>
              <rect x={PAD.l} y={PAD.t - 2} width={iw} height={ih + 4} />
            </clipPath>
          </defs>
          {/* grid */}
          {yt.map((y) => (
            <g key={`y${y}`}>
              <line x1={PAD.l} x2={PAD.l + iw} y1={sy(y)} y2={sy(y)} stroke="var(--sv-border)" strokeWidth={1} strokeDasharray={y === 0 ? undefined : '2 3'} />
              <text x={PAD.l + iw + 6} y={sy(y)} dy="0.35em" fontSize={10.5} fill="var(--sv-muted)" className="tabular">
                {p.yFmt(y)}
              </text>
            </g>
          ))}
          {xt.map((x) => (
            <text key={`x${x}`} x={sx(x)} y={H - 6} textAnchor="middle" fontSize={10.5} fill="var(--sv-muted)" className="tabular">
              {p.xFmt(x)}
            </text>
          ))}
          <g clipPath={`url(#plot-${id})`}>
            {(p.bands ?? []).map((b, i) => (
              <g key={`b${i}`}>
                <rect x={sx(b.x0)} y={PAD.t} width={Math.max(0, sx(b.x1) - sx(b.x0))} height={ih} fill="var(--sv-accent)" opacity={b.opacity ?? 0.06} />
                {b.label && (
                  <text x={Math.min(sx(b.x1), PAD.l + iw) - 4} y={PAD.t + ih - 5} textAnchor="end" fontSize={10} fill="var(--sv-muted)">
                    {b.label}
                  </text>
                )}
              </g>
            ))}
            {plSeries && plSeries.points.length > 1 && (
              <>
                <path d={`${path(plSeries.points)}L${sx(plSeries.points[plSeries.points.length - 1][0])},${zeroY}L${sx(plSeries.points[0][0])},${zeroY}Z`} fill={UP} opacity={0.14} clipPath={`url(#pos-${id})`} />
                <path d={`${path(plSeries.points)}L${sx(plSeries.points[plSeries.points.length - 1][0])},${zeroY}L${sx(plSeries.points[0][0])},${zeroY}Z`} fill={DOWN} opacity={0.14} clipPath={`url(#neg-${id})`} />
              </>
            )}
            {bars.map((b) =>
              (() => {
                let up = 0,
                  down = 0;
                return b.values.map((v, j) => {
                  const cx = sx(b.x);
                  let y0: number, y1: number, x: number;
                  if (p.stacked) {
                    const base = v.v >= 0 ? up : down;
                    y0 = sy(base);
                    y1 = sy(base + v.v);
                    if (v.v >= 0) up += v.v;
                    else down += v.v;
                    x = cx - barW / 2;
                  } else {
                    y0 = sy(0);
                    y1 = sy(v.v);
                    x = cx - groupW / 2 + j * (barW + (nPer > 1 ? 1 : 0));
                  }
                  const top = Math.min(y0, y1),
                    h = Math.abs(y1 - y0);
                  const active = hover && nearestBar(hover.x)?.x === b.x;
                  return <rect key={`${b.x}-${v.id}`} x={x} y={top} width={barW} height={Math.max(h, v.v ? 0.5 : 0)} rx={Math.min(2, barW / 3)} fill={v.color} opacity={hover && !active ? 0.55 : 0.9} />;
                });
              })(),
            )}
            {lines.map((s) => (
              <g key={s.id}>
                <path d={path(s.points)} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dashed ? '5 4' : undefined} strokeLinejoin="round" />
                {s.dots && s.points.map(([x, y]) => <circle key={x} cx={sx(x)} cy={clampY(y)} r={3.5} fill={s.color} stroke="var(--sv-panel)" strokeWidth={1.5} />)}
              </g>
            ))}
            {(p.refLines ?? []).map((r, i) => {
              if (r.x !== undefined) {
                const rx = sx(r.x);
                const nearRight = rx > PAD.l + iw - 78;
                const prevClose = (p.refLines ?? []).slice(0, i).filter((o) => o.x !== undefined && Math.abs(sx(o.x) - rx) < 82).length;
                return (
                  <g key={`r${i}`}>
                    <line x1={rx} x2={rx} y1={PAD.t} y2={PAD.t + ih} stroke={r.color ?? 'var(--sv-muted)'} strokeWidth={1} strokeDasharray={r.dashed === false ? undefined : '4 3'} />
                    {r.label && (
                      <text
                        x={nearRight ? rx - 4 : rx + 4}
                        y={PAD.t + 11 + (prevClose % 4) * 13}
                        textAnchor={nearRight ? 'end' : 'start'}
                        fontSize={10}
                        fill="var(--sv-text)"
                        stroke="var(--sv-panel)"
                        strokeWidth={3}
                        paintOrder="stroke"
                      >
                        {r.label}
                      </text>
                    )}
                  </g>
                );
              }
              return (
                <g key={`r${i}`}>
                  <line x1={PAD.l} x2={PAD.l + iw} y1={sy(r.y!)} y2={sy(r.y!)} stroke={r.color ?? 'var(--sv-muted)'} strokeWidth={1} strokeDasharray={r.dashed === false ? undefined : '4 3'} />
                  {r.label && (
                    <text x={PAD.l + 4} y={sy(r.y!) - 4} fontSize={10} fill="var(--sv-text)" stroke="var(--sv-panel)" strokeWidth={3} paintOrder="stroke">
                      {r.label}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
          {p.directLabels &&
            lines.length <= 4 &&
            lines.map((s) => {
              const last = [...s.points].reverse().find(([x, y]) => Number.isFinite(y) && x <= dom.x1);
              if (!last) return null;
              return (
                <text key={`l${s.id}`} x={Math.min(sx(last[0]), PAD.l + iw) - 4} y={clampY(last[1]) - 6} textAnchor="end" fontSize={10.5} fontWeight={600} fill="var(--sv-text)" stroke="var(--sv-panel)" strokeWidth={3} paintOrder="stroke">
                  {s.label}
                </text>
              );
            })}
          {hover && (
            <g pointerEvents="none">
              <line x1={sx(hover.x)} x2={sx(hover.x)} y1={PAD.t} y2={PAD.t + ih} stroke="var(--sv-muted)" strokeWidth={1} />
              {lines.map((s) => {
                const v = interp(s.points, hover.x);
                return v !== undefined && Number.isFinite(v) ? <circle key={s.id} cx={sx(hover.x)} cy={clampY(v)} r={4} fill={s.color} stroke="var(--sv-panel)" strokeWidth={2} /> : null;
              })}
            </g>
          )}
        </svg>
      )}
      {hover && hoverRows && (hoverRows.length > 0 || p.tooltipExtra) && (
        <div
          className="pointer-events-none absolute z-10 min-w-[130px] rounded-md border border-line bg-panel/95 px-2.5 py-1.5 text-[11.5px] shadow-lg backdrop-blur"
          style={{
            left: hover.px > W / 2 ? undefined : Math.max(4, Math.min(hover.px + 12, W - 150)),
            right: hover.px > W / 2 ? Math.max(4, Math.min(W - hover.px + 12, W - 150)) : undefined,
            top: Math.max(0, Math.min(hover.py - 10, H - 90)),
          }}
        >
          <div className="mb-0.5 font-semibold">
            {p.xLabel ? `${p.xLabel} ` : ''}
            {p.xFmt(hover.x)}
          </div>
          {hoverRows.map(({ s, v }) => (
            <div key={s.id} className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 text-muted">
                <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="tabular font-medium">{p.yFmt(v!)}</span>
            </div>
          ))}
          {p.tooltipExtra?.(hover.x)}
        </div>
      )}
    </div>
  );
}

/** Legend row: swatch + name for each series (always shown for 2+ series). */
export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  if (items.length < 2) return null;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-muted">
      {items.map((it) => (
        <span key={it.label} className="flex items-center gap-1.5">
          <svg width={16} height={8} aria-hidden>
            <line x1={0} x2={16} y1={4} y2={4} stroke={it.color} strokeWidth={2.5} strokeDasharray={it.dashed ? '4 3' : undefined} />
          </svg>
          {it.label}
        </span>
      ))}
    </div>
  );
}
