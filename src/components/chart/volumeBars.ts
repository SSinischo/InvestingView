// Volume-weighted bars: candles (or Equivolume boxes) whose width shows how much traded on each bar.
// Lightweight Charts spaces bars evenly, so each bar keeps its slot and its body fills more or less of it.
import { customSeriesDefaultOptions } from 'lightweight-charts';
import type {
  CustomData,
  CustomSeriesOptions,
  ICustomSeriesPaneRenderer,
  ICustomSeriesPaneView,
  PaneRendererCustomData,
  PriceToCoordinateConverter,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';

export interface VolumeBarSettings {
  /** What sets each bar's width: shares traded, dollars traded (volume × close), or volume relative to its recent average. */
  basis: 'volume' | 'dollar' | 'relative';
  /** Bars in the average used by 'relative'. */
  avgLength: number;
  /** How width grows with the basis: straight line, square root or logarithm (the last two tame big spikes). */
  curve: 'linear' | 'sqrt' | 'log';
  /** What the narrowest and widest bar are measured against. */
  compare: 'visible' | 'lookback' | 'all';
  /** Bars in the window for compare = 'lookback'. */
  lookback: number;
  /** Ignore the top (100 - cap)% of values when finding the widest bar, so one huge day doesn't squeeze the rest. */
  cap: number;
  /** Narrowest and widest bar, as % of the space between bars. */
  minWidth: number;
  maxWidth: number;
  /** Equivolume colors by close vs the previous close (classic); candles by close vs open. */
  colorBy: 'open' | 'prevClose';
}

export const VOLUME_BAR_DEFAULTS: VolumeBarSettings = {
  basis: 'volume',
  avgLength: 20,
  curve: 'sqrt',
  compare: 'visible',
  lookback: 100,
  cap: 98,
  minWidth: 15,
  maxWidth: 100,
  colorBy: 'open',
};

export interface VolumeBarData extends CustomData<Time> {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  prevClose?: number;
}

export interface VolumeBarOptions extends CustomSeriesOptions {
  upColor: string;
  downColor: string;
  /** 'candles' draws wicks and an open/close body; 'equivolume' draws a high-to-low box. */
  mode: 'candles' | 'equivolume';
  vb: VolumeBarSettings;
}

const fin = Number.isFinite;

/** Applies the width scale (linear, square root or log) to a basis value. */
export function curve(v: number, kind: VolumeBarSettings['curve']) {
  if (!fin(v) || v <= 0) return 0;
  return kind === 'sqrt' ? Math.sqrt(v) : kind === 'log' ? Math.log10(1 + v) : v;
}

/** The value each bar's width is based on, before the curve. */
export function widthBasis(data: readonly VolumeBarData[], s: VolumeBarSettings): number[] {
  if (s.basis === 'dollar') return data.map((d) => d.volume * d.close);
  if (s.basis === 'relative') {
    const n = Math.max(2, Math.round(s.avgLength));
    const out: number[] = new Array(data.length);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      sum += data[i].volume || 0;
      if (i >= n) sum -= data[i - n].volume || 0;
      const avg = sum / Math.min(i + 1, n);
      out[i] = avg > 0 ? data[i].volume / avg : 0;
    }
    return out;
  }
  return data.map((d) => d.volume);
}

/** [low, high] of the values after dropping the top (100 - cap)% (and the same share at the bottom). */
export function bounds(values: number[], cap: number): [number, number] {
  const v = values.filter((x) => fin(x));
  if (!v.length) return [0, 0];
  v.sort((a, b) => a - b);
  const drop = Math.max(0, Math.min(0.5, (100 - cap) / 100));
  const hiI = Math.min(v.length - 1, Math.max(0, Math.ceil(v.length * (1 - drop)) - 1));
  const loI = Math.min(hiI, Math.floor(v.length * drop));
  return [v[loI], v[hiI]];
}

/** Rolling [low, high] over `n` bars ending at each bar (monotonic deques). */
export function rollingBounds(values: number[], n: number): [number[], number[]] {
  const lo: number[] = new Array(values.length);
  const hi: number[] = new Array(values.length);
  const dqMin: number[] = [];
  const dqMax: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const x = values[i];
    while (dqMin.length && dqMin[0] <= i - n) dqMin.shift();
    while (dqMax.length && dqMax[0] <= i - n) dqMax.shift();
    while (dqMin.length && values[dqMin[dqMin.length - 1]] >= x) dqMin.pop();
    while (dqMax.length && values[dqMax[dqMax.length - 1]] <= x) dqMax.pop();
    dqMin.push(i);
    dqMax.push(i);
    lo[i] = values[dqMin[0]];
    hi[i] = values[dqMax[0]];
  }
  return [lo, hi];
}

/** 0..1 width fraction for each bar between `from` and `to` (inclusive). */
export function widthFractions(scaled: number[], s: VolumeBarSettings, from: number, to: number, rolling?: [number[], number[]], all?: [number, number]): number[] {
  let lo = 0,
    hi = 0;
  if (s.compare === 'visible') [lo, hi] = bounds(scaled.slice(Math.max(0, from), to + 1), s.cap);
  else if (s.compare === 'all') [lo, hi] = all ?? bounds(scaled, s.cap);
  const out: number[] = [];
  for (let i = from; i <= to; i++) {
    let l = lo,
      h = hi;
    if (s.compare === 'lookback' && rolling) {
      l = rolling[0][i];
      h = rolling[1][i];
    }
    const span = h - l;
    out.push(span > 0 ? Math.max(0, Math.min(1, (scaled[i] - l) / span)) : 1);
  }
  return out;
}

class Renderer implements ICustomSeriesPaneRenderer {
  data: PaneRendererCustomData<Time, VolumeBarData> | null = null;
  opts: VolumeBarOptions | null = null;
  scaled: number[] = [];
  rolling?: [number[], number[]];
  all?: [number, number];

  draw(target: CanvasRenderingTarget2D, toY: PriceToCoordinateConverter) {
    const d = this.data;
    const o = this.opts;
    if (!d || !o || !d.visibleRange || !d.bars.length) return;
    const s = o.vb;
    const from = Math.max(0, d.visibleRange.from);
    const to = Math.min(d.bars.length - 1, d.visibleRange.to);
    if (to < from) return;
    const frac = widthFractions(this.scaled, s, from, to, this.rolling, this.all);
    const spacing = d.barSpacing * Math.max(1, d.conflationFactor || 1);
    const minW = Math.max(0, Math.min(s.minWidth, s.maxWidth)) / 100;
    const maxW = Math.max(s.minWidth, s.maxWidth) / 100;
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      const wick = Math.max(1, Math.floor(hr));
      for (let i = from; i <= to; i++) {
        const bar = d.bars[i];
        const b = bar.originalData;
        if (!fin(b.close) || !fin(b.high) || !fin(b.low)) continue;
        const up = s.colorBy === 'prevClose' && fin(b.prevClose) ? b.close >= (b.prevClose as number) : b.close >= b.open;
        const color = b.color ?? (up ? o.upColor : o.downColor);
        const w = Math.max(wick, Math.round(spacing * (minW + (maxW - minW) * frac[i - from]) * hr));
        const cx = Math.round(bar.x * hr);
        const left = cx - Math.floor(w / 2);
        const yH = toY(b.high),
          yL = toY(b.low);
        if (yH === null || yL === null) continue;
        ctx.fillStyle = color;
        if (o.mode === 'equivolume') {
          const top = Math.round(yH * vr);
          ctx.fillRect(left, top, w, Math.max(1, Math.round(yL * vr) - top));
          continue;
        }
        const yO = toY(b.open),
          yC = toY(b.close);
        if (yO === null || yC === null) continue;
        const wickTop = Math.round(yH * vr);
        ctx.fillRect(cx - Math.floor(wick / 2), wickTop, wick, Math.max(1, Math.round(yL * vr) - wickTop));
        const top = Math.round(Math.min(yO, yC) * vr);
        const bottom = Math.round(Math.max(yO, yC) * vr);
        ctx.fillRect(left, top, w, Math.max(1, bottom - top));
      }
    });
  }
}

export class VolumeBarsView implements ICustomSeriesPaneView<Time, VolumeBarData, VolumeBarOptions> {
  private r = new Renderer();
  private lastBars: readonly unknown[] | null = null;
  private lastKey = '';

  renderer() {
    return this.r;
  }

  update(data: PaneRendererCustomData<Time, VolumeBarData>, opts: VolumeBarOptions) {
    this.r.data = data;
    this.r.opts = opts;
    // Width inputs only change with the data or the settings, not on every scroll or zoom.
    const s = opts.vb;
    const key = `${s.basis}|${s.avgLength}|${s.curve}|${s.compare}|${s.lookback}|${s.cap}|${data.bars.length}|${data.bars[data.bars.length - 1]?.originalData.volume}`;
    if (data.bars === this.lastBars && key === this.lastKey) return;
    this.lastBars = data.bars;
    this.lastKey = key;
    const basis = widthBasis(
      data.bars.map((b) => b.originalData),
      s,
    );
    this.r.scaled = basis.map((v) => curve(v, s.curve));
    this.r.rolling = s.compare === 'lookback' ? rollingBounds(this.r.scaled, Math.max(2, Math.round(s.lookback))) : undefined;
    this.r.all = s.compare === 'all' ? bounds(this.r.scaled, s.cap) : undefined;
  }

  priceValueBuilder(d: VolumeBarData) {
    return [d.low, d.high, d.close];
  }

  isWhitespace(d: VolumeBarData | { time: Time }): d is { time: Time } {
    return !fin((d as VolumeBarData).close);
  }

  defaultOptions(): VolumeBarOptions {
    return {
      ...customSeriesDefaultOptions,
      color: '#089981',
      upColor: '#089981',
      downColor: '#f23645',
      mode: 'candles',
      vb: VOLUME_BAR_DEFAULTS,
    } as VolumeBarOptions;
  }
}
