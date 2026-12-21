import {
  AreaSeries,
  BarSeries,
  BaselineSeries,
  CandlestickSeries,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  PriceScaleMode,
  createChart,
  createSeriesMarkers,
  createTextWatermark,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type ITextWatermarkPluginApi,
  type LogicalRange,
  type MouseEventParams,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { INDICATOR_MAP, buildCtx, runIndicator, type Bar, type IndicatorDef, type Output } from '../../indicators/registry';
import type { ChartType, CompareItem, IndicatorInstance, ScaleMode } from '../../store/charts';
import { heikinAshi, tzOffset } from '../../lib/intervals';
import { priceDecimals } from '../../lib/format';
import { BandFill, BarShade, LevelFill, SessionShade } from './primitives';
import { VOLUME_BAR_DEFAULTS, VolumeBarsView, type VolumeBarSettings } from './volumeBars';
import { runScript } from '../../indicators/script';

export interface EngineTheme {
  dark: boolean;
  bg: string;
  text: string;
  grid: string;
  border: string;
  up: string;
  down: string;
  crosshair: string;
}

export interface EngineDisplay {
  chartType: ChartType;
  scale: ScaleMode;
  invert: boolean;
  showVolume: boolean;
  showGrid: boolean;
  timezone: string; // IANA name or 'UTC'
  showPrevClose: boolean;
  showDividends: boolean;
  candleBorders: boolean;
  volumeBars?: VolumeBarSettings;
  watermark?: string;
  shadeExtended: boolean;
  indPriceLabels?: boolean;
}

export interface EngineData {
  symbol?: string;
  bars: Bar[];
  intervalSec: number;
  intraday: boolean;
  gmtOffset: number;
  priceHint?: number;
  prevClose?: number;
  dividends: { t: number; amount: number }[];
  splits: { t: number; ratio: string }[];
  regular?: [number, number]; // regular session [start,end) time-of-day seconds, exchange-local
  exchangeTz?: string;
  /** Identifies the dataset (symbol/interval/session). A change forces a full redraw. */
  key?: string;
  /** Bumped by the data layer whenever existing bars may have changed (not just the live bar). */
  rev?: number;
}

export interface PriceLineSpec {
  id: string;
  price: number;
  color: string;
  title: string;
  style?: LineStyle;
  width?: 1 | 2 | 3 | 4;
  axisLabel?: boolean;
}

export interface CrosshairInfo {
  index: number | null; // bar index under crosshair (null when off-chart)
  price?: number;
  point?: { x: number; y: number };
  paneIndex?: number;
}

interface IndicatorRender {
  inst: IndicatorInstance;
  def: IndicatorDef;
  pane: number;
  series: Record<string, ISeriesApi<SeriesType>>;
  fills: { prim: BandFill; from: string; to: string; color: string; colorDown?: string }[];
  /** Per-bar background shading (scripts' background()), attached to the pane's first series. */
  shade?: { prim: BarShade; host: AnySeries };
  mainLevels?: IPriceLine[];
  output?: Output;
}

type AnySeries = ISeriesApi<SeriesType>;
const ts = (t: number) => t as UTCTimestamp;

const DASH: Record<number, LineStyle> = { 0: LineStyle.Solid, 1: LineStyle.Dotted, 2: LineStyle.Dashed, 3: LineStyle.LargeDashed };

export class ChartEngine {
  chart: IChartApi;
  private main!: AnySeries;
  private mainType: ChartType | null = null;
  private volume: AnySeries | null = null;
  private hlcBand: BandFill | null = null;
  private markers: ISeriesMarkersPluginApi<Time> | null = null;
  private watermark: ITextWatermarkPluginApi<Time> | null = null;
  private shade: SessionShade | null = null;
  private indicators: IndicatorRender[] = [];
  private compare = new Map<string, AnySeries>();
  private compareItems: CompareItem[] = [];
  private compareBars: Record<string, Bar[]> = {};
  private priceLines = new Map<string, { line: IPriceLine; spec: PriceLineSpec }>();
  private prevCloseLine: IPriceLine | null = null;
  private display: EngineDisplay;
  private theme: EngineTheme;
  private data: EngineData = { bars: [], intervalSec: 86400, intraday: false, gmtOffset: 0, dividends: [], splits: [] };
  /** Display times (timezone-shifted) for each bar. */
  times: UTCTimestamp[] = [];
  private drawnBars: Bar[] = [];
  private indicatorList: IndicatorInstance[] = [];
  private paneHeights: number[] = [];
  /** Candle colors set by scripts' bar_color(), merged across indicators. */
  private barColors: (string | undefined)[] | null = null;
  onCrosshair?: (info: CrosshairInfo) => void;
  onRange?: (range: LogicalRange | null) => void;
  /** Latest first bar with a complete look-back among indicators that report one (-1: none). */
  private warmup = -1;
  onClick?: (info: CrosshairInfo & { shift: boolean }) => void;
  onDblClick?: (info: CrosshairInfo) => void;

  constructor(container: HTMLElement, theme: EngineTheme, display: EngineDisplay) {
    this.theme = theme;
    this.display = display;
    this.chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { color: theme.bg },
        textColor: theme.text,
        fontSize: 12,
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif",
        panes: { separatorColor: theme.border, separatorHoverColor: 'rgba(41,98,255,0.3)', enableResize: true },
        attributionLogo: true,
      },
      grid: { vertLines: { color: theme.grid }, horzLines: { color: theme.grid } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: theme.crosshair, labelBackgroundColor: theme.dark ? '#363a45' : '#131722', style: LineStyle.LargeDashed },
        horzLine: { color: theme.crosshair, labelBackgroundColor: theme.dark ? '#363a45' : '#131722', style: LineStyle.LargeDashed },
      },
      rightPriceScale: { borderColor: theme.border, scaleMargins: { top: 0.1, bottom: 0.12 } },
      // Drag the price axis to zoom it vertically (mouse and touch); double-click/tap it to go back to auto.
      handleScale: { axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true }, mouseWheel: true, pinch: true },
      timeScale: { borderColor: theme.border, rightOffset: 8, barSpacing: 7, minBarSpacing: 0.3, timeVisible: true, secondsVisible: false, shiftVisibleRangeOnNewBar: true },
      localization: { timeFormatter: (t: number) => this.formatTime(t) },
      kineticScroll: { touch: true, mouse: false },
    });
    this.createMain();
    this.chart.subscribeCrosshairMove((p) => this.onCrosshair?.(this.info(p)));
    this.chart.timeScale().subscribeVisibleLogicalRangeChange((r) => this.onRange?.(r));
    this.chart.subscribeClick((p) => this.onClick?.({ ...this.info(p), shift: !!(p.sourceEvent as { shiftKey?: boolean } | undefined)?.shiftKey }));
    this.chart.subscribeDblClick((p) => this.onDblClick?.(this.info(p)));
  }

  private info(p: MouseEventParams<Time>): CrosshairInfo {
    if (p.logical === undefined || !p.point) return { index: null };
    const idx = Math.round(p.logical);
    const price = this.main.coordinateToPrice(p.point.y) ?? undefined;
    return { index: idx, price: price === null ? undefined : price, point: p.point, paneIndex: p.paneIndex };
  }

  private formatTime(t: number) {
    const d = new Date(t * 1000);
    const date = d.toLocaleDateString('en-US', { weekday: 'short', day: '2-digit', month: 'short', year: '2-digit', timeZone: 'UTC' });
    if (!this.data.intraday) return date;
    return `${date}  ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })}`;
  }

  // ---------------------------------------------------------------- setup
  private priceFormat() {
    const last = this.data.bars[this.data.bars.length - 1]?.c;
    const precision = priceDecimals(last, this.data.priceHint);
    return { type: 'price' as const, precision, minMove: 1 / 10 ** precision };
  }

  private createMain() {
    const t = this.display.chartType;
    const { up, down } = this.theme;
    if (this.main) {
      this.markers?.detach();
      this.markers = null;
      if (this.shade) this.main.detachPrimitive(this.shade);
      if (this.hlcBand) this.main.detachPrimitive(this.hlcBand);
      for (const r of this.indicators) {
        if (r.shade?.host === this.main) this.main.detachPrimitive(r.shade.prim);
        if (r.mainLevels) r.mainLevels = [];
      }
      this.prevCloseLine = null;
      this.priceLines.clear();
      this.chart.removeSeries(this.main);
    }
    this.hlcBand = null;
    const common = { priceFormat: this.priceFormat(), priceLineVisible: true, lastValueVisible: true };
    const border = this.display.candleBorders;
    switch (t) {
      case 'bars':
        this.main = this.chart.addSeries(BarSeries, { ...common, upColor: up, downColor: down, thinBars: false });
        break;
      case 'line':
      case 'linemarkers':
      case 'step':
      case 'hlcarea':
        this.main = this.chart.addSeries(LineSeries, {
          ...common,
          color: '#2962ff',
          lineWidth: 2,
          lineType: t === 'step' ? LineType.WithSteps : LineType.Simple,
          pointMarkersVisible: t === 'linemarkers',
          pointMarkersRadius: 2.5,
        });
        if (t === 'hlcarea') {
          this.hlcBand = new BandFill([], 'rgba(41,98,255,0.15)');
          this.main.attachPrimitive(this.hlcBand);
        }
        break;
      case 'area':
        this.main = this.chart.addSeries(AreaSeries, {
          ...common,
          lineColor: '#2962ff',
          topColor: 'rgba(41,98,255,0.28)',
          bottomColor: 'rgba(41,98,255,0.02)',
          lineWidth: 2,
        });
        break;
      case 'baseline':
        this.main = this.chart.addSeries(BaselineSeries, {
          ...common,
          topLineColor: up,
          topFillColor1: up + '47',
          topFillColor2: up + '0d',
          bottomLineColor: down,
          bottomFillColor1: down + '0d',
          bottomFillColor2: down + '47',
          lineWidth: 2,
        });
        break;
      case 'columns':
        this.main = this.chart.addSeries(HistogramSeries, { ...common, color: up });
        break;
      case 'volcandles':
      case 'equivolume':
        this.main = this.chart.addCustomSeries(new VolumeBarsView(), {
          ...common,
          color: up,
          upColor: up,
          downColor: down,
          mode: t === 'equivolume' ? 'equivolume' : 'candles',
          vb: this.volumeBarSettings(),
        }) as unknown as AnySeries;
        break;
      default:
        this.main = this.chart.addSeries(CandlestickSeries, {
          ...common,
          upColor: up,
          downColor: down,
          wickUpColor: up,
          wickDownColor: down,
          borderUpColor: up,
          borderDownColor: down,
          borderVisible: border || t === 'hollow',
        });
    }
    this.mainType = t;
    this.markers = createSeriesMarkers(this.main, []);
    this.shade = new SessionShade([], [], this.theme.dark ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.035)');
    this.main.attachPrimitive(this.shade);
    // Re-attach overlay script shades and hline-only levels to the newly created main series.
    for (const r of this.indicators) {
      if (r.shade && r.pane === 0 && !Object.values(r.series).length) {
        this.main.attachPrimitive(r.shade.prim);
        r.shade.host = this.main;
      }
      if (r.inst.visible && r.pane === 0 && !Object.values(r.series).length && r.def.levels?.length) {
        r.mainLevels = r.def.levels.map((lv) =>
          this.main.createPriceLine({
            price: lv.value,
            color: lv.color ?? '#787b86',
            lineStyle: DASH[lv.style ?? 2],
            lineWidth: (lv.width ?? 1) as 1,
            axisLabelVisible: !!lv.title,
            title: lv.title ?? '',
          }),
        );
      }
    }
    if (!this.watermark) {
      this.watermark = createTextWatermark(this.chart.panes()[0], { horzAlign: 'center', vertAlign: 'center', lines: [] });
    }
  }

  applyTheme(theme: EngineTheme) {
    const changed = theme.up !== this.theme.up || theme.down !== this.theme.down || theme.dark !== this.theme.dark;
    this.theme = theme;
    this.chart.applyOptions({
      layout: { background: { color: theme.bg }, textColor: theme.text, panes: { separatorColor: theme.border } },
      grid: { vertLines: { color: this.display.showGrid ? theme.grid : 'transparent' }, horzLines: { color: this.display.showGrid ? theme.grid : 'transparent' } },
      rightPriceScale: { borderColor: theme.border },
      timeScale: { borderColor: theme.border },
      crosshair: { vertLine: { color: theme.crosshair }, horzLine: { color: theme.crosshair } },
    });
    if (changed) {
      const lines = [...this.priceLines.values()].map((x) => x.spec);
      this.createMain();
      this.render(true);
      this.setPriceLines(lines);
    }
    this.updateWatermark();
  }

  setDisplay(display: EngineDisplay) {
    const prev = this.display;
    this.display = display;
    this.chart.applyOptions({
      grid: { vertLines: { color: display.showGrid ? this.theme.grid : 'transparent' }, horzLines: { color: display.showGrid ? this.theme.grid : 'transparent' } },
    });
    this.applyScale();
    if (prev.indPriceLabels !== display.indPriceLabels) {
      this.setIndicators(this.indicatorList);
    }
    if (prev.chartType !== display.chartType || prev.candleBorders !== display.candleBorders || prev.timezone !== display.timezone) {
      // createMain() drops price lines with the old series, so capture them first.
      const lines = [...this.priceLines.values()].map((x) => x.spec);
      if (prev.chartType !== display.chartType || prev.candleBorders !== display.candleBorders) this.createMain();
      this.render(true);
      this.setPriceLines(lines);
    } else {
      if (prev.volumeBars !== display.volumeBars && (this.mainType === 'volcandles' || this.mainType === 'equivolume'))
        this.main.applyOptions({ vb: this.volumeBarSettings() } as never);
      this.renderVolume();
      this.renderMarkers();
      this.renderPrevClose();
      this.renderShade();
    }
    this.updateWatermark();
  }

  /** Equivolume is classically colored against the previous close. */
  private volumeBarSettings(): VolumeBarSettings {
    const vb = { ...VOLUME_BAR_DEFAULTS, ...this.display.volumeBars };
    return this.display.chartType === 'equivolume' ? { ...vb, colorBy: 'prevClose' } : vb;
  }

  private applyScale() {
    const mode = this.compareItems.length
      ? PriceScaleMode.Percentage
      : ({ normal: PriceScaleMode.Normal, log: PriceScaleMode.Logarithmic, percent: PriceScaleMode.Percentage, indexed: PriceScaleMode.IndexedTo100 } as const)[this.display.scale];
    this.chart.priceScale('right').applyOptions({ mode, invertScale: this.display.invert });
  }

  private updateWatermark() {
    this.watermark?.applyOptions({
      lines: this.display.watermark
        ? [{ text: this.display.watermark, color: this.theme.dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)', fontSize: 56, fontStyle: 'bold' }]
        : [],
    });
  }

  // ---------------------------------------------------------------- data
  setData(data: EngineData) {
    const prev = this.data;
    this.data = data;
    const pb = prev.bars,
      nb = data.bars;
    const sameKey = prev.key === data.key;
    const sameRev = sameKey && prev.rev === data.rev;
    const sameStart = pb.length > 0 && nb.length > 0 && pb[0].t === nb[0].t;
    const metaChanged =
      prev.prevClose !== data.prevClose ||
      prev.priceHint !== data.priceHint ||
      prev.regular?.[0] !== data.regular?.[0] ||
      prev.regular?.[1] !== data.regular?.[1];
    const incremental =
      sameRev &&
      sameStart &&
      !metaChanged &&
      prev.intervalSec === data.intervalSec &&
      (nb.length === pb.length || (nb.length === pb.length + 1 && nb[nb.length - 2].t === pb[pb.length - 1].t));
    if (incremental && (nb.length === pb.length ? nb[nb.length - 1].t === pb[pb.length - 1].t : true)) {
      this.updateLast(nb.length > pb.length);
    } else {
      this.chart.applyOptions({ timeScale: { timeVisible: data.intraday } });
      this.main.applyOptions({ priceFormat: this.priceFormat() });
      // Keep the user's view when the same dataset is merely refreshed or extended. Older history shifts bar
      // indices, so the view moves by the number of bars put in front.
      const prepended = sameKey && pb.length && nb.length && nb[0].t < pb[0].t ? nb.findIndex((b) => b.t >= pb[0].t) : 0;
      this.render(!sameKey, Math.max(0, prepended));
    }
  }

  private computeTimes() {
    const { bars, intraday } = this.data;
    const tz = this.display.timezone;
    const out: UTCTimestamp[] = new Array(bars.length);
    let prev = -Infinity;
    for (let i = 0; i < bars.length; i++) {
      let t = intraday ? bars[i].t + tzOffset(bars[i].t, tz) : bars[i].t;
      if (t <= prev) t = prev + 1; // keep strictly ascending across DST fall-back
      out[i] = ts(t);
      prev = t;
    }
    this.times = out;
  }

  private mainBars(): Bar[] {
    return this.display.chartType === 'heikin' ? heikinAshi(this.data.bars) : this.data.bars;
  }

  private mainPoint(b: Bar, i: number, bars: Bar[]) {
    const p = this.basePoint(b, i, bars);
    const bc = this.barColors?.[i];
    if (!bc) return p;
    switch (this.mainType) {
      case 'columns':
      case 'bars':
      case 'volcandles':
      case 'equivolume':
        return { ...p, color: bc };
      case 'candles':
      case 'heikin':
      case 'hollow':
      case 'hilo':
      case null:
        return { ...p, color: this.mainType === 'hollow' && b.c > b.o ? 'rgba(0,0,0,0)' : bc, borderColor: bc, wickColor: bc };
      default:
        return p;
    }
  }

  private basePoint(b: Bar, i: number, bars: Bar[]) {
    const time = this.times[i];
    const { up, down } = this.theme;
    switch (this.mainType) {
      case 'line':
      case 'linemarkers':
      case 'step':
      case 'area':
      case 'baseline':
      case 'hlcarea':
        return { time, value: b.c };
      case 'columns': {
        const pc = i > 0 ? bars[i - 1].c : b.o;
        return { time, value: b.c, color: b.c >= pc ? up : down };
      }
      case 'hollow': {
        const pc = i > 0 ? bars[i - 1].c : b.o;
        const col = b.c >= pc ? up : down;
        return { time, open: b.o, high: b.h, low: b.l, close: b.c, color: b.c > b.o ? 'rgba(0,0,0,0)' : col, borderColor: col, wickColor: col };
      }
      case 'hilo': {
        const col = b.c >= b.o ? up : down;
        return { time, open: b.l, high: b.h, low: b.l, close: b.h, color: col, borderColor: col, wickColor: col };
      }
      case 'volcandles':
      case 'equivolume':
        return { time, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v, prevClose: i > 0 ? bars[i - 1].c : undefined };
      default:
        return { time, open: b.o, high: b.h, low: b.l, close: b.c };
    }
  }

  private render(full: boolean, shift = 0) {
    const prevRange = full ? null : this.chart.timeScale().getVisibleLogicalRange();
    const range = prevRange && { from: prevRange.from + shift, to: prevRange.to + shift };
    this.computeTimes();
    const bars = this.mainBars();
    this.drawnBars = bars;
    this.main.setData(bars.map((b, i) => this.mainPoint(b, i, bars)) as never);
    if (this.hlcBand) this.hlcBand.setData(bars.map((b, i) => ({ time: this.times[i], upper: b.h, lower: b.l })), 'rgba(41,98,255,0.15)');
    if (this.mainType === 'baseline' && bars.length) {
      const recent = bars.slice(-300);
      const mid = (Math.max(...recent.map((b) => b.h)) + Math.min(...recent.map((b) => b.l))) / 2;
      this.main.applyOptions({ baseValue: { type: 'price', price: this.data.prevClose ?? mid } } as never);
    }
    this.renderVolume();
    this.renderIndicatorsData();
    this.renderCompare();
    this.renderMarkers();
    this.renderPrevClose();
    this.renderShade();
    if (range) this.chart.timeScale().setVisibleLogicalRange(range);
  }

  private updateLast(appended = false) {
    this.computeTimes();
    const bars = this.mainBars();
    this.drawnBars = bars;
    const i = bars.length - 1;
    this.main.update(this.mainPoint(bars[i], i, bars) as never);
    if (this.volume) this.volume.update(this.volumePoint(this.data.bars[i], i) as never);
    if (this.hlcBand) this.hlcBand.setData(bars.map((b, k) => ({ time: this.times[k], upper: b.h, lower: b.l })), 'rgba(41,98,255,0.15)');
    if (appended) this.renderShade();
    this.renderIndicatorsData(true);
  }

  private volumePoint(b: Bar, i: number) {
    return { time: this.times[i], value: b.v, color: b.c >= b.o ? this.theme.up + '73' : this.theme.down + '73' };
  }

  private renderVolume() {
    const want = this.display.showVolume && this.data.bars.some((b) => b.v > 0);
    if (!want) {
      if (this.volume) {
        this.chart.removeSeries(this.volume);
        this.volume = null;
      }
      return;
    }
    if (!this.volume) {
      this.volume = this.chart.addSeries(HistogramSeries, {
        priceScaleId: 'vol',
        priceFormat: { type: 'volume' },
        lastValueVisible: false,
        priceLineVisible: false,
      });
      this.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 }, visible: false });
    }
    this.volume.setData(this.data.bars.map((b, i) => this.volumePoint(b, i)) as never);
  }

  private renderShade() {
    const { regular, intraday, bars, gmtOffset } = this.data;
    if (!this.shade) return;
    if (!this.display.shadeExtended || !intraday || !regular) {
      this.shade.setData([], [], '');
      return;
    }
    const [s, e] = regular;
    const tz = this.data.exchangeTz;
    const flags = bars.map((b) => {
      // Use the offset at each bar's own time so DST transitions don't shift the session window.
      const off = tz ? tzOffset(b.t, tz) : gmtOffset;
      const tod = (((b.t + off) % 86400) + 86400) % 86400;
      return tod < s || tod >= e;
    });
    this.shade.setData(this.times, flags, this.theme.dark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)');
  }

  private renderPrevClose() {
    if (this.prevCloseLine) {
      this.main.removePriceLine(this.prevCloseLine);
      this.prevCloseLine = null;
    }
    if (this.display.showPrevClose && this.data.prevClose) {
      this.prevCloseLine = this.main.createPriceLine({
        price: this.data.prevClose,
        color: '#787b86',
        lineStyle: LineStyle.Dotted,
        lineWidth: 1,
        axisLabelVisible: true,
        title: 'Prev close',
      });
    }
  }

  private renderMarkers() {
    if (!this.markers) return;
    const m: SeriesMarker<Time>[] = [];
    const bars = this.data.bars;
    const idxOf = (t: number) => {
      // Daily+ charts: the bar (period) containing the event date. Intraday: first bar at/after the event.
      let lo = 0,
        hi = bars.length - 1,
        ans = -1;
      if (!this.data.intraday) {
        if (t > bars[bars.length - 1].t + this.data.intervalSec) return -1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (bars[mid].t <= t) {
            ans = mid;
            lo = mid + 1;
          } else hi = mid - 1;
        }
        return ans;
      }
      // Don't pin historical dividends/splits from earlier days onto bar 0 of a short intraday window.
      if (Math.floor(t / 86400) < Math.floor((bars[0].t + this.data.gmtOffset) / 86400)) return -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (bars[mid].t >= t) {
          ans = mid;
          hi = mid - 1;
        } else lo = mid + 1;
      }
      return ans;
    };
    if (this.display.showDividends && bars.length) {
      for (const d of this.data.dividends) {
        const i = idxOf(d.t);
        if (i >= 0) m.push({ time: this.times[i], position: 'belowBar', shape: 'circle', color: '#2962ff', text: 'D', size: 0.6 });
      }
      for (const s of this.data.splits) {
        const i = idxOf(s.t);
        if (i >= 0) m.push({ time: this.times[i], position: 'belowBar', shape: 'square', color: '#ff9800', text: `S ${s.ratio}`, size: 0.6 });
      }
    }
    for (const r of this.indicators) {
      if (!r.inst.visible) continue;
      for (const mk of r.output?.markers ?? []) {
        if (mk.i >= 0 && mk.i < this.times.length) m.push({ time: this.times[mk.i], position: mk.position, shape: mk.shape, color: mk.color, text: mk.text });
      }
    }
    m.sort((a, b) => (a.time as number) - (b.time as number));
    this.markers.setMarkers(m);
  }

  // ---------------------------------------------------------------- indicators
  setIndicators(list: IndicatorInstance[]) {
    this.indicatorList = list;
    this.savePaneHeights();
    for (const r of this.indicators) {
      for (const f of r.fills) r.series[f.from]?.detachPrimitive(f.prim);
      if (r.shade) r.shade.host.detachPrimitive(r.shade.prim);
      if (r.mainLevels) for (const pl of r.mainLevels) this.main.removePriceLine(pl);
      for (const s of Object.values(r.series)) this.chart.removeSeries(s);
    }
    this.indicators = [];
    for (let i = this.chart.panes().length - 1; i >= 1; i--) {
      if (!this.chart.panes()[i].getSeries().length) this.chart.removePane(i);
    }
    let paneCounter = 1;
    const showIndLabels = this.display.indPriceLabels !== false;
    for (const inst of list) {
      const def = inst.type === 'script' ? scriptDef(inst) : INDICATOR_MAP[inst.type];
      if (!def) continue;
      const plots = def.plots;
      const needsPane = !def.overlay && inst.visible && plots.length > 0;
      const pane = def.overlay ? 0 : needsPane ? paneCounter++ : -1;
      const render: IndicatorRender = { inst, def, pane, series: {}, fills: [] };
      const precision = def.precision ?? (def.overlay ? this.priceFormat().precision : 2);
      if (pane >= 0) {
        for (const p of plots) {
          const st = inst.styles[p.id] ?? {};
          const color = st.color ?? p.color;
          const visible = inst.visible && st.visible !== false;
          const base = {
            priceFormat: def.id === 'volume' ? { type: 'volume' as const } : { type: 'price' as const, precision, minMove: 1 / 10 ** precision },
            priceLineVisible: false,
            lastValueVisible: visible && showIndLabels,
            visible,
            crosshairMarkerVisible: false,
            title: '',
          };
          let s: AnySeries;
          const type = p.type ?? 'line';
          if (type === 'histogram' || type === 'columns') s = this.chart.addSeries(HistogramSeries, { ...base, color }, pane);
          else if (type === 'area') s = this.chart.addSeries(AreaSeries, { ...base, lineColor: color, topColor: color + '55', bottomColor: color + '05', lineWidth: (st.width ?? p.width ?? 1) as 1 }, pane);
          else
            s = this.chart.addSeries(
              LineSeries,
              {
                ...base,
                color,
                lineWidth: (st.width ?? p.width ?? (type === 'circles' ? 2 : 1)) as 1,
                lineStyle: DASH[st.style ?? p.style ?? 0],
                lineType: type === 'step' ? LineType.WithSteps : LineType.Simple,
                lineVisible: type !== 'circles',
                pointMarkersVisible: type === 'circles',
                pointMarkersRadius: type === 'circles' ? 1.5 : undefined,
              },
              pane,
            );
          render.series[p.id] = s;
        }
      }
      const first = Object.values(render.series)[0];
      // Scripts may draw levels on the price pane too (including hline()-only overlay scripts).
      const levelHost = first ?? (pane === 0 && inst.type === 'script' ? this.main : undefined);
      if (levelHost && (pane > 0 || inst.type === 'script')) {
        if (inst.visible && def.levels?.length) {
          const created = def.levels.map((lv) =>
            levelHost.createPriceLine({
              price: lv.value,
              color: lv.color ?? '#787b86',
              lineStyle: DASH[lv.style ?? 2],
              lineWidth: (lv.width ?? 1) as 1,
              axisLabelVisible: !!lv.title,
              title: lv.title ?? '',
            }),
          );
          if (levelHost === this.main) render.mainLevels = created;
        }
        if (first && def.levelFill && inst.visible) first.attachPrimitive(new LevelFill(def.levelFill.from, def.levelFill.to, def.levelFill.color));
        if (first && def.minMax && pane > 0) first.applyOptions({ autoscaleInfoProvider: () => ({ priceRange: { minValue: def.minMax![0], maxValue: def.minMax![1] } }) } as never);
      }
      if (inst.type === 'script' && inst.visible) {
        const host = first ?? (pane === 0 ? this.main : undefined);
        if (host) {
          const prim = new BarShade();
          host.attachPrimitive(prim);
          render.shade = { prim, host };
        }
      }
      for (const f of def.fills ?? []) {
        const s = render.series[f.from];
        if (!s || !inst.visible) continue;
        const color = inst.styles[`fill_${f.from}_${f.to}`]?.color ?? f.color;
        const colorDown = (f as { colorDown?: string }).colorDown ?? (def.id === 'ichimoku' ? 'rgba(244,67,54,0.10)' : undefined);
        const prim = new BandFill([], color, colorDown);
        s.attachPrimitive(prim);
        render.fills.push({ prim, from: f.from, to: f.to, color, colorDown });
      }
      this.indicators.push(render);
    }
    this.restorePaneHeights(paneCounter);
    this.renderIndicatorsData();
    this.renderMarkers();
  }

  private savePaneHeights() {
    const panes = this.chart.panes();
    if (panes.length > 1) this.paneHeights = panes.map((p) => p.getHeight());
  }

  private restorePaneHeights(count: number) {
    const panes = this.chart.panes();
    if (panes.length < 2) return;
    if (this.paneHeights.length === panes.length && this.paneHeights.every((h) => h > 20)) {
      const base = this.paneHeights[panes.length - 1] || 100;
      for (let i = 0; i < panes.length; i++) panes[i].setStretchFactor(Math.max(0.25, this.paneHeights[i] / base));
      return;
    }
    panes[0].setStretchFactor(Math.max(1.5, 4 - (count - 2) * 0.5));
    for (let i = 1; i < panes.length; i++) panes[i].setStretchFactor(1);
  }

  private renderIndicatorsData(lastOnly = false) {
    if (!this.indicators.length) {
      if (this.barColors) this.applyScriptPaint(false);
      return;
    }
    const bars = this.data.bars;
    const n = bars.length;
    const ctx = this.indicatorCtx();
    let markersChanged = false;
    let maxLen = n;
    let warmup = -1;
    const markerSig = (ms?: { i: number; text?: string; color: string; position: string }[]) =>
      !ms?.length ? '0' : `${ms.length}|${ms[ms.length - 1].i}|${ms[ms.length - 1].text ?? ''}|${ms[ms.length - 1].color}|${ms[ms.length - 1].position}`;
    for (const r of this.indicators) {
      if (!r.inst.visible) continue;
      const prevSig = markerSig(r.output?.markers);
      r.output = r.inst.type === 'script' ? runScript(r.inst.script ?? '', ctx, r.inst.inputs, r.inst.scriptLang) : runIndicator(r.def, ctx, r.inst.inputs);
      if (markerSig(r.output.markers) !== prevSig) markersChanged = true;
      if (r.output.warmup !== undefined) warmup = Math.max(warmup, r.output.warmup);
      for (const vals of Object.values(r.output.plots)) maxLen = Math.max(maxLen, vals.length);
    }
    // Plots longer than the bar count (e.g. Ichimoku leading spans) extend into future time slots.
    const times = maxLen > n ? this.futureTimes(maxLen - n) : this.times;
    if (maxLen > n) lastOnly = false;
    for (const r of this.indicators) {
      if (!r.inst.visible || !r.output) continue;
      // Repainting indicators (ZigZag, LinReg Channel), negative-offset MAs, and custom scripts can alter bars before n-1.
      const canIncremental = lastOnly && r.inst.type !== 'script' && r.def.id !== 'zigzag' && r.def.id !== 'linregch' && r.def.id !== 'ichimoku' && !(Number(r.inst.inputs?.offset) < 0);
      for (const [pid, s] of Object.entries(r.series)) {
        const vals = r.output.plots[pid];
        const colors = r.output.colors?.[pid];
        if (!vals) {
          s.setData([]);
          continue;
        }
        const point = (i: number) => {
          const v = vals[i];
          if (!Number.isFinite(v)) return { time: times[i] };
          return colors?.[i] ? { time: times[i], value: v, color: colors[i] } : { time: times[i], value: v };
        };
        if (canIncremental && vals.length) s.update(point(vals.length - 1) as never);
        else s.setData(vals.slice(0, times.length).map((_, i) => point(i)) as never);
      }
      for (const f of r.fills) {
        const a = r.output.plots[f.from],
          b = r.output.plots[f.to];
        if (a && b) f.prim.setData(times.map((time, i) => ({ time, upper: a[i], lower: b[i] })), f.color, f.colorDown);
      }
    }
    if (markersChanged) this.renderMarkers();
    this.warmup = warmup;
    this.applyScriptPaint(lastOnly);
  }

  /** Applies scripts' background() shading and bar_color() candle colors. */
  private applyScriptPaint(lastOnly: boolean) {
    let merged: (string | undefined)[] | null = null;
    for (const r of this.indicators) {
      const on = r.inst.visible;
      r.shade?.prim.setData(on ? r.output?.background ?? [] : []);
      const bc = on ? r.output?.barColors : undefined;
      if (!bc) continue;
      merged ??= new Array(this.data.bars.length);
      for (let i = 0; i < bc.length; i++) if (bc[i]) merged[i] = bc[i];
    }
    const had = this.barColors !== null;
    this.barColors = merged;
    if (!merged && !had) return;
    const bars = this.drawnBars;
    if (!bars.length) return;
    if (lastOnly && merged && had) {
      const i = bars.length - 1;
      this.main.update(this.mainPoint(bars[i], i, bars) as never);
    } else this.main.setData(bars.map((b, i) => this.mainPoint(b, i, bars)) as never);
  }

  /** Display times for all bars plus `extra` projected future bar slots. */
  private futureTimes(extra: number): UTCTimestamp[] {
    const bars = this.data.bars;
    if (!bars.length) return this.times;
    const out = this.times.slice();
    const last = bars[bars.length - 1].t;
    let prev = out[out.length - 1] as number;
    for (let k = 1; k <= extra; k++) {
      const raw = last + k * this.data.intervalSec;
      let t = this.data.intraday ? raw + tzOffset(raw, this.display.timezone) : raw;
      if (t <= prev) t = prev + 1;
      out.push(ts(t));
      prev = t;
    }
    return out;
  }

  /** Values of all indicator plots at bar index i (for legends). */
  indicatorValues(i: number) {
    return this.indicators.map((r) => ({
      id: r.inst.id,
      pane: r.pane,
      values: r.def.plots.map((p) => ({
        id: p.id,
        label: p.label,
        color: r.output?.colors?.[p.id]?.[i] ?? r.inst.styles[p.id]?.color ?? p.color,
        value: r.output?.plots[p.id]?.[i],
        hidden: r.inst.styles[p.id]?.visible === false,
      })),
      precision: r.def.precision,
    }));
  }

  paneTops(): { top: number; height: number }[] {
    const out: { top: number; height: number }[] = [];
    let top = 0;
    for (const p of this.chart.panes()) {
      const h = p.getHeight();
      out.push({ top, height: h });
      top += h + 1;
    }
    return out;
  }

  // ---------------------------------------------------------------- compare
  setCompare(items: CompareItem[], data: Record<string, Bar[]>) {
    this.compareItems = items;
    this.compareBars = data;
    for (const [sym, s] of this.compare) {
      if (!items.find((c) => c.symbol === sym)) {
        this.chart.removeSeries(s);
        this.compare.delete(sym);
      }
    }
    for (const it of items) {
      let s = this.compare.get(it.symbol);
      if (!s) {
        s = this.chart.addSeries(LineSeries, { color: it.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: it.symbol, crosshairMarkerVisible: false }, 0);
        this.compare.set(it.symbol, s);
      } else s.applyOptions({ color: it.color });
    }
    this.applyScale();
    this.renderCompare();
  }

  private renderCompare() {
    const bars = this.data.bars;
    for (const it of this.compareItems) {
      const s = this.compare.get(it.symbol);
      const cb = this.compareBars[it.symbol];
      if (!s) continue;
      if (!cb?.length || !bars.length) {
        s.setData([]);
        continue;
      }
      // As-of join onto the main series' bar times so no extra time points are created.
      let j = 0;
      const pts = bars.map((b, i) => {
        while (j + 1 < cb.length && cb[j + 1].t <= b.t) j++;
        return cb[j].t <= b.t ? { time: this.times[i], value: cb[j].c } : { time: this.times[i] };
      });
      s.setData(pts as never);
    }
  }

  // ---------------------------------------------------------------- price lines
  setPriceLines(specs: PriceLineSpec[]) {
    const ids = new Set(specs.map((s) => s.id));
    for (const [id, { line }] of this.priceLines) {
      if (!ids.has(id)) {
        this.main.removePriceLine(line);
        this.priceLines.delete(id);
      }
    }
    for (const spec of specs) {
      const opts = {
        price: spec.price,
        color: spec.color,
        title: spec.title,
        lineStyle: spec.style ?? LineStyle.Dashed,
        lineWidth: spec.width ?? 1,
        axisLabelVisible: spec.axisLabel !== false,
      };
      const ex = this.priceLines.get(spec.id);
      if (ex) {
        ex.line.applyOptions(opts);
        ex.spec = spec;
      } else this.priceLines.set(spec.id, { line: this.main.createPriceLine(opts), spec });
    }
  }

  // ---------------------------------------------------------------- coordinates
  get barCount() {
    return this.data.bars.length;
  }
  get bars() {
    return this.data.bars;
  }
  get displayedBars() {
    return this.drawnBars;
  }
  get intervalSec() {
    return this.data.intervalSec;
  }
  /** The indicator context for the current data (scripts are checked against it in the editor). */
  indicatorCtx() {
    const d = this.data;
    return buildCtx(d.bars, d.intervalSec, d.intraday, d.gmtOffset, { tz: d.exchangeTz, regular: d.regular, symbol: d.symbol });
  }
  priceToY(p: number) {
    return this.main.priceToCoordinate(p);
  }
  yToPrice(y: number) {
    return this.main.coordinateToPrice(y);
  }
  logicalToX(l: number) {
    return this.chart.timeScale().logicalToCoordinate(l as never);
  }
  xToLogical(x: number) {
    return this.chart.timeScale().coordinateToLogical(x) as number | null;
  }
  /** Raw UTC seconds -> fractional logical index (extrapolates beyond data). */
  timeToLogical(t: number): number {
    const bars = this.data.bars;
    const n = bars.length;
    if (!n) return 0;
    const step = this.data.intervalSec;
    if (t <= bars[0].t) return (t - bars[0].t) / step;
    if (t >= bars[n - 1].t) return n - 1 + (t - bars[n - 1].t) / step;
    let lo = 0,
      hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (bars[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const span = bars[hi].t - bars[lo].t;
    return lo + Math.min(1, (t - bars[lo].t) / Math.min(span, step));
  }
  logicalToTime(l: number): number {
    const bars = this.data.bars;
    const n = bars.length;
    if (!n) return 0;
    const step = this.data.intervalSec;
    if (l <= 0) return bars[0].t + l * step;
    if (l >= n - 1) return bars[n - 1].t + (l - (n - 1)) * step;
    const i = Math.floor(l);
    const f = l - i;
    return bars[i].t + f * Math.min(bars[i + 1].t - bars[i].t, step);
  }
  timeToX(t: number) {
    return this.logicalToX(this.timeToLogical(t));
  }
  xToTime(x: number) {
    const l = this.xToLogical(x);
    return l === null ? null : this.logicalToTime(l);
  }
  mainPaneHeight() {
    return this.chart.panes()[0]?.getHeight() ?? 0;
  }
  priceScaleWidth() {
    return this.chart.priceScale('right').width();
  }
  barSpacing() {
    return this.chart.timeScale().options().barSpacing;
  }
  setCrosshair(index: number) {
    const b = this.drawnBars[index];
    if (!b) return this.chart.clearCrosshairPosition();
    this.chart.setCrosshairPosition(b.c, this.times[index], this.main);
  }
  clearCrosshair() {
    this.chart.clearCrosshairPosition();
  }
  setInteractive(on: boolean) {
    this.chart.applyOptions({ handleScroll: on, handleScale: on });
  }
  fit() {
    this.chart.timeScale().fitContent();
  }
  scrollToRealtime() {
    this.chart.timeScale().scrollToRealTime();
  }
  showRange(fromT: number, toT?: number) {
    // Clamp the left boundary near the first available bar so recent IPOs don't get crushed to the right edge.
    const from = Math.max(-2, this.timeToLogical(fromT));
    const to = toT !== undefined ? this.timeToLogical(toT) : this.data.bars.length - 1 + 3;
    this.chart.timeScale().setVisibleLogicalRange({ from, to });
  }
  showLastBars(count: number) {
    const n = this.data.bars.length;
    this.chart.timeScale().setVisibleLogicalRange({ from: Math.max(-2, n - count), to: n + 5 });
  }
  /** True when an indicator's look-back reaches past the loaded history at the first visible bar. */
  needsHistory(): boolean {
    const n = this.data.bars.length;
    if (this.warmup <= 0 || !n) return false;
    const from = this.chart.timeScale().getVisibleLogicalRange()?.from ?? n - 1;
    return this.warmup > Math.max(0, Math.min(n - 1, Math.floor(from)));
  }

  getVisibleLogicalRange() {
    return this.chart.timeScale().getVisibleLogicalRange();
  }
  setVisibleLogicalRange(r: LogicalRange) {
    this.chart.timeScale().setVisibleLogicalRange(r);
  }
  autoScale() {
    this.chart.priceScale('right').applyOptions({ autoScale: true });
  }
  /** False once the price axis has been dragged (or zoomed) by hand. */
  isAutoScale() {
    return this.chart.priceScale('right').options().autoScale;
  }
  timeAxisHeight() {
    return this.chart.timeScale().height();
  }
  /** Scroll the time axis by a pixel distance (positive drags the chart right, toward older bars). */
  panBy(dx: number) {
    const ts = this.chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    const w = ts.width();
    if (!r || w <= 0 || r.to <= r.from) return;
    // The barSpacing option isn't kept current while zooming, so work it out from what's on screen.
    const d = (dx * (r.to - r.from)) / w;
    this.chart.timeScale().setVisibleLogicalRange({ from: r.from - d, to: r.to - d });
  }
  /** Show `width` bars with the bar at time `anchorT` under pixel `x` of the plot area. */
  zoomAt(anchorT: number, x: number, width: number) {
    const plotW = this.chart.timeScale().width();
    if (plotW <= 0) return;
    const w = Math.max(5, Math.min(width, plotW / 0.3));
    const from = this.timeToLogical(anchorT) - (x / plotW) * w;
    this.chart.timeScale().setVisibleLogicalRange({ from, to: from + w });
  }
  screenshot(): HTMLCanvasElement {
    return this.chart.takeScreenshot();
  }
  destroy() {
    this.chart.remove();
  }
  get indicatorConfig() {
    return this.indicatorList;
  }
}

function scriptDef(inst: IndicatorInstance): IndicatorDef {
  const meta = inst.scriptMeta;
  return {
    id: 'script',
    name: String(inst.inputs.name ?? 'Script'),
    short: String(inst.inputs.name ?? 'Script'),
    category: 'Other',
    overlay: meta?.overlay ?? true,
    inputs: [],
    plots: (meta?.plots ?? []).map((p) => ({ ...p, type: p.type as never })),
    levels: (meta?.levels ?? []).map((l) => ({ value: l.value, color: l.color, style: l.style ?? 2, title: l.title, width: l.width })),
    fills: meta?.fills,
    levelFill: meta?.levelFill,
    precision: meta?.precision,
    minMax: meta?.minMax,
    calc: () => ({ plots: {} }),
  };
}
