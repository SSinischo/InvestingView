import type {
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';

abstract class BasePrimitive implements ISeriesPrimitive<Time> {
  protected chart: IChartApi | null = null;
  protected series: ISeriesApi<SeriesType> | null = null;
  protected requestUpdate?: () => void;
  private views: IPrimitivePaneView[];

  constructor(zOrder: 'bottom' | 'normal' | 'top' = 'bottom') {
    const renderer: IPrimitivePaneRenderer = { draw: (t) => this.drawImpl(t), drawBackground: (t) => this.drawBackgroundImpl(t) };
    this.views = [{ renderer: () => renderer, zOrder: () => zOrder }];
  }
  attached(p: SeriesAttachedParameter<Time>) {
    this.chart = p.chart as IChartApi;
    this.series = p.series as ISeriesApi<SeriesType>;
    this.requestUpdate = p.requestUpdate;
  }
  detached() {
    this.chart = null;
    this.series = null;
  }
  paneViews() {
    return this.views;
  }
  updateAllViews() {}
  protected drawImpl(_t: CanvasRenderingTarget2D) {}
  protected drawBackgroundImpl(_t: CanvasRenderingTarget2D) {}
  update() {
    this.requestUpdate?.();
  }
}

export interface BandPoint {
  time: Time;
  upper: number;
  lower: number;
}

/** Fills the area between two plots. With `colorDown`, segments where upper < lower use the alternate color. */
export class BandFill extends BasePrimitive {
  constructor(
    private points: BandPoint[],
    private color: string,
    private colorDown?: string,
  ) {
    super('bottom');
  }
  setData(points: BandPoint[], color: string, colorDown?: string) {
    this.points = points;
    this.color = color;
    this.colorDown = colorDown;
    this.update();
  }
  protected drawBackgroundImpl(target: CanvasRenderingTarget2D) {
    const chart = this.chart,
      series = this.series;
    if (!chart || !series || this.points.length < 2) return;
    const ts = chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      const pts: { x: number; u: number; l: number; up: boolean }[] = [];
      for (const p of this.points) {
        if (!Number.isFinite(p.upper) || !Number.isFinite(p.lower)) {
          pts.push({ x: NaN, u: NaN, l: NaN, up: true });
          continue;
        }
        const x = ts.timeToCoordinate(p.time);
        const u = series.priceToCoordinate(p.upper);
        const l = series.priceToCoordinate(p.lower);
        if (x === null || u === null || l === null) {
          pts.push({ x: NaN, u: NaN, l: NaN, up: true });
          continue;
        }
        pts.push({ x, u, l, up: p.upper >= p.lower });
      }
      void range;
      // Draw contiguous runs, splitting where the color changes.
      let i = 0;
      while (i < pts.length) {
        if (!Number.isFinite(pts[i].x)) {
          i++;
          continue;
        }
        let j = i;
        const up = pts[i].up;
        while (j + 1 < pts.length && Number.isFinite(pts[j + 1].x) && (!this.colorDown || pts[j + 1].up === up)) j++;
        const end = Math.min(j + 1, pts.length - 1);
        const runEnd = Number.isFinite(pts[end].x) ? end : j;
        ctx.beginPath();
        ctx.moveTo(pts[i].x, pts[i].u);
        for (let k = i + 1; k <= runEnd; k++) ctx.lineTo(pts[k].x, pts[k].u);
        for (let k = runEnd; k >= i; k--) ctx.lineTo(pts[k].x, pts[k].l);
        ctx.closePath();
        ctx.fillStyle = this.colorDown && !up ? this.colorDown : this.color;
        ctx.fill();
        i = j + 1;
      }
    });
  }
}

/** Horizontal band between two price levels across the whole pane (e.g. RSI 30-70). */
export class LevelFill extends BasePrimitive {
  constructor(
    private from: number,
    private to: number,
    private color: string,
  ) {
    super('bottom');
  }
  protected drawBackgroundImpl(target: CanvasRenderingTarget2D) {
    const s = this.series;
    if (!s) return;
    const a = s.priceToCoordinate(this.from),
      b = s.priceToCoordinate(this.to);
    if (a === null || b === null) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.fillStyle = this.color;
      ctx.fillRect(0, Math.min(a, b), mediaSize.width, Math.abs(b - a));
    });
  }
}

/** Shades pre/post-market bars. `flags[i]` true marks bar i (by time) as extended hours. */
export class SessionShade extends BasePrimitive {
  constructor(
    private times: Time[],
    private flags: boolean[],
    private color: string,
  ) {
    super('bottom');
  }
  setData(times: Time[], flags: boolean[], color: string) {
    this.times = times;
    this.flags = flags;
    this.color = color;
    this.update();
  }
  protected drawBackgroundImpl(target: CanvasRenderingTarget2D) {
    const chart = this.chart;
    if (!chart || !this.times.length) return;
    const ts = chart.timeScale();
    const vr = ts.getVisibleLogicalRange();
    if (!vr) return;
    const span = vr.to - vr.from;
    const spacing = span > 0 && ts.width() > 0 ? ts.width() / span : ts.options().barSpacing;
    const from = Math.max(0, Math.floor(vr.from) - 1),
      to = Math.min(this.times.length - 1, Math.ceil(vr.to) + 1);
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.fillStyle = this.color;
      let start: number | null = null;
      for (let i = from; i <= to + 1; i++) {
        const ext = i <= to && this.flags[i];
        if (ext && start === null) start = i;
        if (!ext && start !== null) {
          const x1 = ts.logicalToCoordinate(start as never),
            x2 = ts.logicalToCoordinate((i - 1) as never);
          if (x1 !== null && x2 !== null) ctx.fillRect(x1 - spacing / 2, 0, x2 - x1 + spacing, mediaSize.height);
          start = null;
        }
      }
    });
  }
}

/** Shades whole bars of its pane, each in its own color (scripts' background()). */
export class BarShade extends BasePrimitive {
  private colors: (string | undefined)[] = [];
  constructor() {
    super('bottom');
  }
  /** colors[i] shades bar i (logical index); undefined leaves it clear. */
  setData(colors: (string | undefined)[]) {
    this.colors = colors;
    this.update();
  }
  protected drawBackgroundImpl(target: CanvasRenderingTarget2D) {
    const chart = this.chart;
    if (!chart || !this.colors.length) return;
    const ts = chart.timeScale();
    const vr = ts.getVisibleLogicalRange();
    if (!vr) return;
    const span = vr.to - vr.from;
    const spacing = span > 0 && ts.width() > 0 ? ts.width() / span : ts.options().barSpacing;
    const from = Math.max(0, Math.floor(vr.from) - 1),
      to = Math.min(this.colors.length - 1, Math.ceil(vr.to) + 1);
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      // Runs of the same color are drawn as one rectangle so neighbours don't leave seams.
      let start = -1;
      for (let i = from; i <= to + 1; i++) {
        const c = i <= to ? this.colors[i] : undefined;
        if (start >= 0 && c !== this.colors[start]) {
          const x1 = ts.logicalToCoordinate(start as never),
            x2 = ts.logicalToCoordinate((i - 1) as never);
          if (x1 !== null && x2 !== null) {
            ctx.fillStyle = this.colors[start]!;
            ctx.fillRect(Math.round(x1 - spacing / 2), 0, Math.round(x2 - x1 + spacing), mediaSize.height);
          }
          start = -1;
        }
        if (c && start < 0) start = i;
      }
    });
  }
}
