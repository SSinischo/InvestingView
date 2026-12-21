import { memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { Bell, ChevronDown, ChevronRight, ChevronsRight, Eye, EyeOff, Loader2, Pause, Play, Settings2, SkipForward, StepForward, Trash2, X, ShoppingCart, Copy, RotateCcw, Maximize2 } from 'lucide-react';
import { ChartEngine, type CrosshairInfo, type EngineDisplay, type EngineTheme, type PriceLineSpec } from './ChartEngine';
import { DrawingLayer } from './DrawingLayer';
import { useChartData, useCompareData } from './useChartData';
import { useChartUi, controllers, type RangeSpec } from './chartUi';
import type { ChartState, IndicatorInstance } from '../../store/charts';
import type { DrawingType } from '../../store/drawings';
import { useDrawings } from '../../store/drawings';
import { resolvedDark, useSettings } from '../../store/settings';
import { useQuote } from '../../lib/stream';
import { useAlerts } from '../../store/alerts';
import { contractMultiplier, usePaper } from '../../store/paper';
import { INDICATOR_MAP, defaultInputs } from '../../indicators/registry';
import { changeClass, displaySymbol, fmtChange, fmtCompact, fmtNum, fmtPct, fmtPrice, isNum } from '../../lib/format';
import { providerLimitNote, RANGE_PRESETS } from '../../lib/intervals';
import { SymbolLogo } from '../SymbolLogo';
import { Menu, useMenu, toast } from '../ui';
import { openAlertDialog } from '../AlertDialog';
import { openIndicatorSettings } from './IndicatorDialogs';
import { openOrderTicket } from '../OrderTicket';
import { syncBus } from './syncBus';
import { useIsMobile } from '../../hooks/common';
import { localDateUtc, tzOffset } from '../../../shared/tz';
import { secondaryMove, tradingDay, tradingDayStartOf } from '../../lib/session';
import { dayBaselines } from './dayChange';
import { pickSnap, snapCandidates, type SnapContext } from './scrubSnap';
import type { Bar } from '../../indicators/registry';

export interface ChartWidgetProps {
  chart: ChartState;
  onChange: (patch: Partial<ChartState>) => void;
  active?: boolean;
  onActivate?: () => void;
  tool: DrawingType | null;
  setTool: (t: DrawingType | null) => void;
  compact?: boolean;
  showRangeBar?: boolean;
  syncCrosshair?: boolean;
  syncTime?: boolean;
  hideDrawings?: boolean;
  keepDrawing?: boolean;
  border?: boolean;
  /** External request to show a range (e.g. symbol page range buttons). Change `nonce` to re-apply. */
  rangeRequest?: { range: RangeSpec; nonce: number };
  hideLegendName?: boolean;
  /** Intraday legend change is measured from the previous close, resetting each trading day, not from the prior bar. */
  dayChange?: boolean;
  /**
   * Legend change is measured from the start of the visible window (the close before its first bar, or for
   * intraday bars the close before its first day), so it follows pans and zooms.
   */
  windowChange?: boolean;
  /** Reports the price and change the legend shows, so a page header can follow the scrub (null when unknown). */
  onReadout?: (r: ChartReadout | null) => void;
  /** Yahoo Finance-style touch: press and drag to read a point, two fingers to measure between them, tap to drop a start point the change is measured from. */
  scrub?: boolean;
}

export interface ChartReadout {
  price: number;
  change: number;
  pct: number;
  /** Time of the bar the price is from. */
  t: number;
  /** True while a finger or the mouse is reading a bar rather than showing the latest one. */
  hovering: boolean;
  /**
   * What the change is measured from: the window's first bar, a start point the user dropped, or the day/prior
   * bar. 'toNow' is the reverse: the change from the touched bar to the latest one.
   */
  base: 'window' | 'anchor' | 'day' | 'bar' | 'toNow';
  /** Time of the first bar of the window, or of the start point. */
  baseT?: number;
}

export type { RangeSpec };

function useDark() {
  const theme = useSettings((s) => s.theme);
  const [, force] = useState(0);
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)');
    const fn = () => force((n) => n + 1);
    m.addEventListener('change', fn);
    return () => m.removeEventListener('change', fn);
  }, []);
  return resolvedDark(theme);
}

export const ChartWidget = memo(function ChartWidget(props: ChartWidgetProps) {
  const { chart, onChange, tool, setTool, compact } = props;
  const mobile = useIsMobile();
  const settings = useSettings();
  const dark = useDark();
  const containerRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<ChartEngine | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  /** First (at least partly) visible bar, for windowChange. */
  const [winFirst, setWinFirst] = useState<number | null>(null);
  /** User-dropped start point (bar time, so it survives older history being prepended). */
  const [anchorT, setAnchorT] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  const [panes, setPanes] = useState<{ top: number; height: number }[]>([]);
  const [activeInd, setActiveInd] = useState<string | null>(null);
  const [indCollapsed, setIndCollapsed] = useState(() => mobile && settings.chartMobileCollapseInds);
  const [manualScale, setManualScale] = useState(false);
  const ctxMenu = useMenu<{ price?: number; index: number | null }>();
  const quote = useQuote(chart.symbol);
  const data = useChartData(chart.symbol, chart.interval, settings.extendedHours);
  const compareData = useCompareData(
    chart.compare.map((c) => c.symbol),
    chart.interval,
    settings.extendedHours,
  );
  const replay = useChartUi((s) => s.replay[chart.id]);
  const setReplay = useChartUi((s) => s.setReplay);
  const fitKey = useRef('');
  const pendingRange = useRef<RangeSpec | null>(null);

  const theme: EngineTheme = useMemo(
    () => ({
      dark,
      bg: dark ? (settings.oledBlack ? '#000000' : '#131722') : '#ffffff',
      text: dark ? '#b2b5be' : '#131722',
      grid: dark ? 'rgba(42,46,57,0.5)' : 'rgba(224,227,235,0.6)',
      border: dark ? '#2a2e39' : '#e0e3eb',
      up: settings.upColor,
      down: settings.downColor,
      crosshair: dark ? '#9598a1' : '#9598a1',
    }),
    [dark, settings.oledBlack, settings.upColor, settings.downColor],
  );

  const tz =
    settings.timezone === 'exchange'
      ? (data.meta.timezone ?? 'America/New_York')
      : settings.timezone === 'local'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone
        : settings.timezone;

  const display: EngineDisplay = useMemo(
    () => ({
      chartType: chart.type,
      scale: chart.scale,
      invert: !!chart.invert,
      showVolume: settings.showVolume,
      showGrid: settings.showGrid,
      timezone: tz,
      showPrevClose: settings.showPrevClose,
      showDividends: settings.showDividends,
      candleBorders: settings.candleBorders,
      volumeBars: settings.volumeBars,
      watermark: settings.showWatermark && !compact ? `${displaySymbol(chart.symbol)}, ${chart.interval}` : undefined,
      shadeExtended: settings.extendedHours,
      indPriceLabels: settings.chartIndPriceLabels,
    }),
    [chart.type, chart.scale, chart.invert, chart.symbol, chart.interval, settings.showVolume, settings.showGrid, tz, settings.showPrevClose, settings.showDividends, settings.candleBorders, settings.volumeBars, settings.showWatermark, settings.extendedHours, settings.chartIndPriceLabels, compact],
  );

  // ---------------------------------------------------------------- engine lifecycle
  useEffect(() => {
    const el = containerRef.current!;
    const eng = new ChartEngine(el, theme, display);
    setEngine(eng);
    return () => {
      controllers.delete(chart.id);
      eng.destroy();
      setEngine(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engine?.applyTheme(theme);
  }, [engine, theme]);

  useEffect(() => {
    engine?.setDisplay(display);
  }, [engine, display]);

  // Bars shown (replay truncates history)
  const shownBars = useMemo(() => {
    if (replay?.active && !replay.selecting) return data.bars.slice(0, Math.max(1, replay.index + 1));
    return data.bars;
  }, [data.bars, replay?.active, replay?.selecting, replay?.index]);

  const regular = useMemo<[number, number] | undefined>(() => {
    const r = data.meta.sessions?.regular;
    if (!r) return undefined;
    const g = data.meta.gmtOffset;
    const tod = (t: number) => (((t + g) % 86400) + 86400) % 86400;
    return [tod(r[0]), tod(r[1]) || 86400];
  }, [data.meta.sessions, data.meta.gmtOffset]);

  useEffect(() => {
    if (!engine) return;
    // When the quote rolled to the next trading day (overnight/pre-market), only use the rolled prevClose if
    // the chart actually contains bars from that new day; otherwise show the prior regular day's prevClose.
    const lastBar = shownBars[shownBars.length - 1];
    const barsRolled =
      !!quote?.reg &&
      !!lastBar &&
      data.iv.kind === 'intraday' &&
      tradingDay(lastBar.t, data.meta.timezone, data.meta.gmtOffset) >= tradingDay(Date.now() / 1000, data.meta.timezone, data.meta.gmtOffset);
    const prevClose = quote?.reg && !barsRolled ? quote.reg.prevClose : quote?.prevClose;
    engine.setData({
      symbol: chart.symbol,
      bars: shownBars,
      intervalSec: data.iv.seconds,
      intraday: data.iv.kind === 'intraday',
      gmtOffset: data.meta.gmtOffset,
      priceHint: data.meta.priceHint ?? quote?.priceHint,
      prevClose,
      dividends: data.meta.dividends,
      splits: data.meta.splits,
      regular: quote?.type === 'EQUITY' || quote?.type === 'ETF' ? regular : undefined,
      exchangeTz: data.meta.timezone,
      key: `${chart.symbol}|${chart.interval}|${settings.extendedHours}`,
      rev: data.rev,
    });
    const key = `${chart.symbol}|${chart.interval}|${settings.extendedHours}|${replay?.active ? 'r' : ''}`;
    if (shownBars.length && fitKey.current !== key) {
      fitKey.current = key;
      const pr = pendingRange.current;
      pendingRange.current = null;
      if (pr !== null) applyRange(pr);
      else if (!replay?.active) engine.showLastBars(compact ? 90 : mobile ? 80 : 160);
    }
    setVersion((v) => v + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, shownBars, data.iv, data.meta, data.rev, quote?.prevClose, quote?.reg?.prevClose, quote?.priceHint, quote?.type, regular, settings.extendedHours]);

  useEffect(() => {
    engine?.setIndicators(chart.indicators);
    setVersion((v) => v + 1);
  }, [engine, chart.indicators]);

  // Indicators whose look-back is a span of time (e.g. a 5-day average on a 1m chart) may need more than the first load.
  useEffect(() => {
    if (engine?.needsHistory() && !data.noOlder && !data.loadingOlder) data.loadOlder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, version, data.noOlder, data.loadingOlder]);

  useEffect(() => {
    engine?.setCompare(chart.compare, compareData);
  }, [engine, chart.compare, compareData]);

  // Alerts, positions and working orders as price lines
  const alerts = useAlerts((s) => s.alerts);
  const position = usePaper((s) => s.positions[chart.symbol]);
  const orders = usePaper((s) => s.orders);
  useEffect(() => {
    if (!engine) return;
    const specs: PriceLineSpec[] = [];
    for (const a of alerts)
      if (a.symbol === chart.symbol && a.active && !['pct_up', 'pct_down', 'volume_above'].includes(a.condition)) {
        specs.push({ id: `a-${a.id}`, price: a.value, color: '#ff9800', title: '⏰ Alert' });
        if (a.value2 !== undefined) specs.push({ id: `a2-${a.id}`, price: a.value2, color: '#ff9800', title: '⏰ Alert' });
      }
    if (position) {
      const pnl = quote?.price ? (quote.price - position.avgPrice) * position.qty * contractMultiplier(chart.symbol) : 0;
      specs.push({
        id: 'pos',
        price: position.avgPrice,
        color: pnl >= 0 ? settings.upColor : settings.downColor,
        title: `${position.qty > 0 ? 'Long' : 'Short'} ${fmtNum(Math.abs(position.qty), position.qty % 1 ? 4 : 0)}  ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}`,
        style: 0,
        width: 1,
      });
    }
    for (const o of orders)
      if (o.symbol === chart.symbol && o.status === 'open') {
        const p = o.type === 'stop' || (o.type === 'stop_limit' && !o.stopTriggered) ? o.stopPrice : o.limitPrice;
        if (p) specs.push({ id: `o-${o.id}`, price: p, color: o.side === 'buy' ? '#2962ff' : '#f23645', title: `${o.side.toUpperCase()} ${o.type.replace('_', ' ')} ${o.qty}` });
      }
    engine.setPriceLines(specs);
  }, [engine, alerts, position, orders, chart.symbol, quote?.price, settings.upColor, settings.downColor]);

  // ---------------------------------------------------------------- events
  const sessionRef = useRef<{ bars: Bar[]; tz?: string; gmtOffset: number; allDay: boolean; regular?: [number, number] }>({ bars: data.bars, tz: data.meta.timezone, gmtOffset: data.meta.gmtOffset, allDay: false });
  sessionRef.current = {
    bars: data.bars,
    tz: data.meta.timezone,
    gmtOffset: data.meta.gmtOffset,
    allDay: quote?.type === 'CRYPTOCURRENCY' || quote?.type === 'CURRENCY',
    regular: quote?.type === 'EQUITY' || quote?.type === 'ETF' ? regular : undefined,
  };
  const applyRange = useCallback(
    (r: RangeSpec) => {
      if (!engine || !engine.barCount) return;
      // A new range always refits the price axis, even after it was zoomed by hand.
      engine.autoScale();
      if (r === 'all') engine.fit();
      else if (r === 'ytd') {
        const lastT = sessionRef.current.bars[sessionRef.current.bars.length - 1]?.t;
        const yr = lastT ? new Date(lastT * 1000).getUTCFullYear() : new Date().getUTCFullYear();
        engine.showRange(Date.UTC(yr, 0, 1) / 1000);
      } else if (r === 'session' || typeof r === 'object') {
        // TradingView-style 1D: the latest trading day (including extended hours when shown), not a rolling 24h
        // window that drags in yesterday's afternoon. Round-the-clock markets keep rolling 24-hour days.
        const { bars, tz, gmtOffset, allDay, regular } = sessionRef.current;
        const last = bars[bars.length - 1]?.t;
        if (last === undefined) return;
        // Stocks' trading day starts with the overnight session at 20:00 the evening before (see session.ts).
        const dayStart = (t: number) => (regular ? tradingDayStartOf(t, tz, gmtOffset) : localDateUtc(t, tz, gmtOffset) - (tz ? tzOffset(t, tz) : gmtOffset));
        if (r === 'session') return engine.showRange(allDay ? last - 86400 : dayStart(last));
        const n = Math.max(1, r.sessions);
        if (allDay) return engine.showRange(last - n * 86400);
        // Walk back to the start of the n-th most recent trading day. Only days with regular-session bars count, so
        // a Sunday-evening overnight session is shown but doesn't take the place of Monday's session.
        const off = (t: number) => (tz ? tzOffset(t, tz) : gmtOffset);
        const isRegular = (t: number) => {
          if (!regular) return true;
          const tod = (((t + off(t)) % 86400) + 86400) % 86400;
          return tod >= regular[0] && tod < regular[1];
        };
        let start = dayStart(last);
        let counted = 0;
        let dayCounted = false;
        for (let i = bars.length - 1; i >= 0; i--) {
          const d = dayStart(bars[i].t);
          if (d !== start) {
            if (counted >= n) break;
            start = d;
            dayCounted = false;
          }
          if (!dayCounted && isRegular(bars[i].t)) {
            dayCounted = true;
            counted++;
          }
        }
        engine.showRange(start);
      } else engine.showRange((sessionRef.current.bars[sessionRef.current.bars.length - 1]?.t ?? Date.now() / 1000) - r);
    },
    [engine],
  );

  useEffect(() => {
    if (!engine) return;
    controllers.set(chart.id, {
      engine,
      screenshot: () => {
        const c = engine.screenshot();
        const a = document.createElement('a');
        a.href = c.toDataURL('image/png');
        a.download = `${chart.symbol}_${chart.interval}_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`;
        a.click();
      },
      copyScreenshot: async () => {
        const c = engine.screenshot();
        const blob = await new Promise<Blob | null>((r) => c.toBlob(r));
        if (blob && navigator.clipboard && 'ClipboardItem' in window) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          toast('Chart image copied to clipboard');
        }
      },
      fit: () => engine.fit(),
      goToDate: (t) => engine.showRange(t - 60 * engine.intervalSec, t + 60 * engine.intervalSec),
      showRange: (r) => applyRange(r),
    });
  }, [engine, chart.id, chart.symbol, chart.interval, applyRange]);

  const loadOlder = data.loadOlder;
  const noOlder = data.noOlder;
  useEffect(() => {
    if (!engine) return;
    engine.onRange = (r) => {
      if (props.windowChange) setWinFirst(r ? Math.max(0, Math.ceil(r.from)) : null);
      if (r && (r.from < 20 || engine.needsHistory()) && !noOlder) loadOlder();
      if (props.syncTime && props.active && r) syncBus.emit('range', { from: chart.id, t1: engine.logicalToTime(r.from), t2: engine.logicalToTime(r.to) });
    };
    engine.onCrosshair = (info: CrosshairInfo) => {
      setHover(info.index !== null && info.index >= 0 && info.index < engine.barCount ? info.index : null);
      if (props.syncCrosshair && info.index !== null && engine.bars[info.index]) syncBus.emit('crosshair', { from: chart.id, t: engine.bars[info.index].t });
      else if (props.syncCrosshair && info.index === null) syncBus.emit('crosshair', { from: chart.id, t: null });
    };
    engine.onClick = (info) => {
      props.onActivate?.();
      const rp = useChartUi.getState().replay[chart.id];
      if (rp?.selecting && info.index !== null) {
        setReplay(chart.id, { selecting: false, index: Math.max(1, Math.min(info.index, engine.barCount - 1)), playing: false });
      }
    };
  }, [engine, loadOlder, noOlder, props.syncCrosshair, props.syncTime, props.active, props.onActivate, props.windowChange, chart.id, setReplay]);

  // Receive sync events from other charts in the layout
  useEffect(() => {
    if (!engine) return;
    const offC = syncBus.on('crosshair', (e) => {
      if (e.from === chart.id || !props.syncCrosshair) return;
      if (e.t === null) {
        engine.clearCrosshair();
        setHover(null);
        return;
      }
      const l = Math.round(engine.timeToLogical(e.t));
      if (l >= 0 && l < engine.barCount) {
        engine.setCrosshair(l);
        setHover(l);
      }
    });
    const offR = syncBus.on('range', (e) => {
      if (e.from === chart.id || !props.syncTime) return;
      engine.setVisibleLogicalRange({ from: engine.timeToLogical(e.t1), to: engine.timeToLogical(e.t2) } as never);
    });
    return () => {
      offC();
      offR();
    };
  }, [engine, chart.id, props.syncCrosshair, props.syncTime]);

  // External range requests (symbol page range buttons)
  useEffect(() => {
    const rr = props.rangeRequest;
    if (!rr) return;
    const key = `${chart.symbol}|${chart.interval}|${settings.extendedHours}|`;
    if (engine && fitKey.current === key && data.bars.length && !data.loading) applyRange(rr.range);
    else pendingRange.current = rr.range;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.rangeRequest?.nonce]);

  useEffect(() => {
    if (!engine) return;
    const id = setInterval(() => {
      const p = engine.paneTops();
      setPanes((prev) => (JSON.stringify(prev) === JSON.stringify(p) ? prev : p));
      setManualScale(!engine.isAutoScale());
    }, 300);
    return () => clearInterval(id);
  }, [engine]);

  // Clear active replay if the symbol/interval changes or the chart unmounts.
  useEffect(() => {
    if (useChartUi.getState().replay[chart.id]) setReplay(chart.id, null);
  }, [chart.id, chart.symbol, chart.interval, setReplay]);
  useEffect(() => () => setReplay(chart.id, null), [chart.id, setReplay]);

  // Replay playback
  useEffect(() => {
    if (!replay?.active || !replay.playing) return;
    const id = setInterval(() => {
      const r = useChartUi.getState().replay[chart.id];
      if (!r) return;
      if (r.index >= data.bars.length - 1) setReplay(chart.id, { playing: false });
      else setReplay(chart.id, { index: r.index + 1 });
    }, 1000 / replay.speed);
    return () => clearInterval(id);
  }, [replay?.active, replay?.playing, replay?.speed, chart.id, data.bars.length, setReplay]);

  // Countdown to bar close
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!settings.showBarCountdown || data.iv.kind !== 'intraday') return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [settings.showBarCountdown, data.iv.kind]);

  // ---------------------------------------------------------------- legend values
  const isEq = quote?.type === 'EQUITY' || quote?.type === 'ETF';
  const preMkt = !!quote?.marketState?.startsWith('PRE');
  // Once the next trading day has rolled, the quote's price is the overnight or pre-market trade: the day's
  // baseline is the last regular close kept in reg.
  const lastClose = quote?.reg ? quote.reg.price : preMkt ? quote?.price : undefined;
  const newDay = preMkt || !!quote?.reg;
  const dayBase = useMemo(() => {
    if (!(props.dayChange || props.windowChange) || data.iv.kind !== 'intraday' || replay?.active) return null;
    return dayBaselines(shownBars, {
      tz: data.meta.timezone,
      gmtOffset: data.meta.gmtOffset,
      regular: isEq ? regular : undefined,
      // While the quote shows the next day's move, its prevClose is the last close: the latest regular day's own
      // baseline is the close before it.
      prevClose: quote?.reg ? quote.reg.prevClose : quote?.prevClose,
      lastClose,
      preMarket: newDay,
    });
  }, [props.dayChange, props.windowChange, data.iv.kind, replay?.active, shownBars, data.meta.timezone, data.meta.gmtOffset, isEq, regular, quote?.prevClose, quote?.reg?.prevClose, lastClose, newDay]);
  const fmtBarTime = (t: number, withDate = true) =>
    data.iv.kind === 'intraday'
      ? new Date(t * 1000).toLocaleString('en-US', { ...(withDate ? { month: 'short', day: 'numeric' } : {}), hour: 'numeric', minute: '2-digit', timeZone: tz })
      : new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const bars = shownBars;
  const idx = hover ?? bars.length - 1;
  const bar = bars[idx];
  const prev = bars[idx - 1];
  const hint = data.meta.priceHint ?? quote?.priceHint;
  // A dropped start point wins, then the window's start, then the day's baseline, then the prior bar.
  const anchorIdx = useMemo(() => {
    if (anchorT === null || !props.scrub || replay?.active) return null;
    const i = bars.findIndex((b) => b.t >= anchorT);
    return i < 0 ? null : i;
  }, [anchorT, bars, props.scrub, replay?.active]);
  const win = useMemo(() => {
    if (!props.windowChange || replay?.active || winFirst === null || !bars.length) return null;
    const i = Math.min(winFirst, bars.length - 1);
    const base = dayBase ? dayBase[i] : i > 0 ? bars[i - 1].c : bars[i].o;
    return base > 0 ? { i, base } : null;
  }, [props.windowChange, replay?.active, winFirst, bars, dayBase]);
  const baseFor = useCallback(
    (i: number): number | undefined =>
      anchorIdx !== null ? bars[anchorIdx]?.c : win ? win.base : dayBase ? dayBase[i] : bars[i - 1]?.c,
    [anchorIdx, win, dayBase, bars],
  );
  // 1D on the symbol page: the finger reads the change from the touched bar to now.
  const toNow = !!props.scrub && !!props.dayChange && settings.chartScrubToNow && anchorIdx === null && !replay?.active;
  const toNowActive = toNow && hover !== null && hover < bars.length - 1;
  // When scrubbing left of a dropped anchor, report chronological earlier -> later change to match ScrubLayer's banner.
  const anchorReversed = anchorIdx !== null && hover !== null && idx < anchorIdx;
  const baseC = bar ? (toNowActive || anchorReversed ? bar.c : baseFor(idx)) : undefined;
  const ch = bar && baseC ? (toNowActive ? bars[bars.length - 1].c - bar.c : anchorReversed ? bars[anchorIdx!].c - bar.c : bar.c - baseC) : undefined;
  const chPct = ch !== undefined ? (ch / baseC!) * 100 : undefined;
  const snapCtx = useMemo<SnapContext | null>(
    () =>
      props.scrub && settings.chartScrubSnap
        ? {
            intraday: data.iv.kind === 'intraday',
            offAt: (t: number) => (data.meta.timezone ? tzOffset(t, data.meta.timezone) : data.meta.gmtOffset),
            regular: isEq ? regular : undefined,
          }
        : null,
    [props.scrub, settings.chartScrubSnap, data.iv.kind, data.meta.timezone, data.meta.gmtOffset, isEq, regular],
  );
  // Drop the start point when the symbol, interval or requested range changes.
  useEffect(() => setAnchorT(null), [chart.symbol, chart.interval, props.rangeRequest?.nonce]);
  const onReadout = props.onReadout;
  const readoutKey = bar && ch !== undefined ? `${bar.t}|${bar.c}|${ch}|${hover !== null}|${anchorIdx}|${win?.i}|${toNowActive}` : '';
  useEffect(() => {
    if (!onReadout) return;
    if (!bar || ch === undefined || chPct === undefined) return onReadout(null);
    onReadout({
      price: bar.c,
      change: ch,
      pct: chPct,
      t: bar.t,
      hovering: hover !== null,
      base: toNowActive ? 'toNow' : anchorIdx !== null ? 'anchor' : win ? 'window' : dayBase ? 'day' : 'bar',
      baseT: toNowActive ? bar.t : anchorIdx !== null ? bars[anchorIdx].t : win ? bars[win.i].t : undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onReadout, readoutKey]);
  useEffect(() => () => onReadout?.(null), [onReadout]);
  const indValues = engine && bar ? engine.indicatorValues(idx) : [];
  const last = bars[bars.length - 1];
  const countdown = (() => {
    if (!settings.showBarCountdown || data.iv.kind !== 'intraday' || !last || !engine || replay?.active) return null;
    const remain = last.t + data.iv.seconds - now / 1000;
    if (remain <= 0 || remain > data.iv.seconds) return null;
    const hh = Math.floor(remain / 3600),
      mm = Math.floor((remain % 3600) / 60),
      ss = Math.floor(remain % 60);
    const y = engine.priceToY(last.c);
    if (y === null) return null;
    const maxY = Math.max(4, engine.mainPaneHeight() - 22);
    const clampedY = Math.max(4, Math.min(maxY, y + 11));
    return { y: clampedY, text: `${hh ? hh + ':' : ''}${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` };
  })();

  const updateIndicator = (id: string, patch: Partial<IndicatorInstance>) =>
    onChange({ indicators: chart.indicators.map((i) => (i.id === id ? { ...i, ...patch } : i)) });
  const removeIndicator = (id: string) => onChange({ indicators: chart.indicators.filter((i) => i.id !== id) });

  const legendRow = (inst: IndicatorInstance) => {
    const def = inst.type === 'script' ? null : INDICATOR_MAP[inst.type];
    const v = indValues.find((x) => x.id === inst.id);
    const name = def ? def.short : String(inst.inputs.name ?? 'Script');
    const params = def?.legend
      ? def.legend({ ...defaultInputs(def), ...inst.inputs })
      : def
      ? def.inputs
          .filter((i) => i.type === 'int' || i.type === 'float' || i.type === 'source')
          .slice(0, 4)
          .map((i) => inst.inputs[i.id] ?? i.default)
          .join(' ')
      : (inst.scriptMeta?.inputs ?? [])
          .filter((i) => typeof i.default === 'number' || i.type === 'source')
          .slice(0, 4)
          .map((i) => inst.inputs[`in_${i.name}`] ?? i.default)
          .join(' ');
    const expanded = activeInd === inst.id;
    return (
      <div
        key={inst.id}
        className="group pointer-events-auto flex min-h-[20px] flex-wrap items-center gap-1.5 whitespace-nowrap text-[12px]"
        onClick={(e) => {
          if (!mobile) return;
          e.stopPropagation();
          setActiveInd((cur) => (cur === inst.id ? null : inst.id));
        }}
      >
        <span className={`${inst.visible ? '' : 'text-muted line-through'}`}>{name}</span>
        {params && <span className="text-muted">{params}</span>}
        <span className={`items-center gap-0.5 ${expanded ? 'flex' : 'hidden group-hover:flex'}`} onClick={(e) => e.stopPropagation()}>
          <button className={`rounded bg-panel2/80 hover:bg-hover ${mobile ? 'p-1.5' : 'p-0.5'}`} onClick={() => updateIndicator(inst.id, { visible: !inst.visible })} title={inst.visible ? 'Hide' : 'Show'}>
            {inst.visible ? <Eye size={mobile ? 15 : 13} /> : <EyeOff size={mobile ? 15 : 13} />}
          </button>
          <button className={`rounded bg-panel2/80 hover:bg-hover ${mobile ? 'p-1.5' : 'p-0.5'}`} onClick={() => openIndicatorSettings({ instance: inst, onSave: (p) => updateIndicator(inst.id, p) })} title="Settings">
            <Settings2 size={mobile ? 15 : 13} />
          </button>
          <button className={`rounded bg-panel2/80 hover:bg-hover ${mobile ? 'p-1.5' : 'p-0.5'}`} onClick={() => removeIndicator(inst.id)} title="Remove">
            <X size={mobile ? 15 : 13} />
          </button>
        </span>
        {inst.visible &&
          settings.chartLegendIndValues &&
          v?.values
            .filter((x) => !x.hidden && isNum(x.value))
            .map((x) => (
              <span key={x.id} className="tabular" style={{ color: x.color }}>
                {Math.abs(x.value!) >= 1e5 ? fmtCompact(x.value) : fmtPrice(x.value, v.precision ?? hint)}
              </span>
            ))}
      </div>
    );
  };

  const overlays = chart.indicators.filter((i) => (i.type === 'script' ? i.scriptMeta?.overlay !== false : INDICATOR_MAP[i.type]?.overlay));
  const paneInds = chart.indicators.filter((i) => !overlays.includes(i));
  const upC = settings.upColor,
    downC = settings.downColor;
  const barColor = bar && bar.c >= bar.o ? upC : downC;
  const limitNote = data.noOlder ? providerLimitNote(data.iv.base) : null;
  const sec = quote && (quote.type === 'EQUITY' || quote.type === 'ETF') ? secondaryMove(quote) : null;
  const extQuote = sec
    ? { label: sec.label === 'Pre-market' ? 'Pre' : sec.label === 'After hours' ? 'Post' : sec.label, price: sec.p, pct: sec.cp }
    : null;

  return (
    <div
      className={`relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-panel ${props.border ? `border ${props.active ? 'border-accent' : 'border-line'}` : ''}`}
      onPointerDown={() => {
        if (activeInd) setActiveInd(null);
        props.onActivate?.();
      }}
    >
      <div className="relative min-h-0 flex-1">
        <div
          ref={containerRef}
          className="absolute inset-0"
          onContextMenu={(e) => {
            e.preventDefault();
            const r = containerRef.current!.getBoundingClientRect();
            const price = engine?.yToPrice(e.clientY - r.top) ?? undefined;
            ctxMenu.show({ x: e.clientX, y: e.clientY }, { price: price ?? undefined, index: hover });
          }}
        />
        {props.scrub && engine && !tool && bars.length > 0 && (
          <ScrubLayer
            engine={engine}
            bars={bars}
            baseFor={baseFor}
            anchor={anchorIdx}
            toNow={toNow}
            snap={snapCtx}
            onAnchor={(i) => setAnchorT(i === null ? null : bars[i].t)}
            hint={hint}
            fmtTime={fmtBarTime}
            up={upC}
            down={downC}
            onHover={setHover}
          />
        )}
        <DrawingLayer
          engine={engine}
          symbol={chart.symbol}
          tool={props.active === false ? null : tool}
          setTool={setTool}
          magnet={settings.magnet}
          hidden={!!props.hideDrawings}
          keepDrawing={!!props.keepDrawing}
          priceHint={hint}
          version={version}
          touch={mobile}
        />
        {/* Main legend */}
        <div className="pointer-events-none absolute left-2 top-1.5 z-[3] max-w-[calc(100%-80px)] select-none">
          <div className="flex flex-wrap items-center gap-x-2 text-[12.5px] leading-5">
            {!compact && !props.hideLegendName && (
              <span className="flex items-center gap-1.5 font-medium">
                <SymbolLogo symbol={chart.symbol} size={16} />
                <span className="text-fg">{quote?.shortName ?? quote?.name ?? displaySymbol(chart.symbol)}</span>
                <span className="text-muted">· {chart.interval} ·</span>
                <span className="text-muted">{quote?.exchangeName ?? ''}</span>
              </span>
            )}
            {bar && settings.chartLegendOhlc && (
              <span className="tabular flex flex-wrap gap-x-2">
                {hover !== null && (
                  <span className="text-[11px] font-medium text-accent">{fmtBarTime(bar.t)}</span>
                )}
                {chart.type !== 'line' && chart.type !== 'area' && chart.type !== 'baseline' && (
                  <>
                    <span>
                      <span className="text-muted">O</span> <span style={{ color: barColor }}>{fmtPrice(bar.o, hint)}</span>
                    </span>
                    <span>
                      <span className="text-muted">H</span> <span style={{ color: barColor }}>{fmtPrice(bar.h, hint)}</span>
                    </span>
                    <span>
                      <span className="text-muted">L</span> <span style={{ color: barColor }}>{fmtPrice(bar.l, hint)}</span>
                    </span>
                  </>
                )}
                <span>
                  <span className="text-muted">C</span> <span style={{ color: barColor }}>{fmtPrice(bar.c, hint)}</span>
                </span>
                {ch !== undefined && (
                  <span className={changeClass(ch)}>
                    {fmtChange(ch, hint, bar.c)} ({fmtPct(chPct)}){toNowActive && <span className="text-muted"> → now</span>}
                  </span>
                )}
                {settings.showVolume && bar.v > 0 && (
                  <span>
                    <span className="text-muted">Vol</span> {fmtCompact(bar.v)}
                  </span>
                )}
                {!compact && extQuote && (
                  <span className="inline-flex items-center gap-1 rounded bg-panel2/80 px-1.5 text-[11px]">
                    <span className="font-semibold text-[#ff9800]">{extQuote.label}</span>
                    <span>{fmtPrice(extQuote.price, hint)}</span>
                    <span className={changeClass(extQuote.pct)}>{fmtPct(extQuote.pct)}</span>
                  </span>
                )}
              </span>
            )}
          </div>
          {chart.compare.map((c) => (
            <div key={c.symbol} className="pointer-events-auto flex h-5 items-center gap-1.5 text-[12px]">
              <span className="h-2 w-2 rounded-full" style={{ background: c.color }} />
              <span>{displaySymbol(c.symbol)}</span>
              <button className="rounded p-0.5 text-muted hover:bg-hover" onClick={() => onChange({ compare: chart.compare.filter((x) => x.symbol !== c.symbol) })}>
                <X size={12} />
              </button>
            </div>
          ))}
          {overlays.length > 0 && (
            <div className="mt-0.5">
              {!indCollapsed && overlays.map(legendRow)}
              {(overlays.length > 1 || indCollapsed) && (
                <button
                  className="pointer-events-auto mt-0.5 inline-flex items-center gap-0.5 rounded bg-panel2/80 px-1.5 py-0.5 text-[11px] text-muted hover:text-fg"
                  onClick={() => setIndCollapsed((v) => !v)}
                  title={indCollapsed ? 'Expand indicator legend' : 'Collapse indicator legend'}
                >
                  {indCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                  <span>{indCollapsed ? `${overlays.length} indicator${overlays.length > 1 ? 's' : ''}` : 'Hide'}</span>
                </button>
              )}
            </div>
          )}
        </div>
        {/* Pane legends — match each indicator to its real engine pane index */}
        {paneInds.map((inst) => {
          const rec = indValues.find((x) => x.id === inst.id);
          const p = rec && rec.pane > 0 ? panes[rec.pane] : undefined;
          if (!p) return null;
          return (
            <div key={inst.id} className="pointer-events-none absolute left-2 z-[3] select-none" style={{ top: p.top + 3 }}>
              {legendRow(inst)}
            </div>
          );
        })}
        {countdown && engine && (
          <div
            className="tabular pointer-events-none absolute right-0 z-[3] rounded-sm px-1 text-[11px] text-white"
            style={{ top: countdown.y, width: engine.priceScaleWidth(), background: last.c >= last.o ? upC : downC, opacity: 0.85 }}
          >
            {countdown.text}
          </div>
        )}
        {(data.loading || data.loadingOlder) && (
          <div className="pointer-events-none absolute left-1/2 top-10 z-[4] -translate-x-1/2 rounded-full bg-panel2 px-3 py-1 text-xs text-muted shadow">
            <Loader2 size={12} className="mr-1 inline animate-spin" /> Loading {data.loadingOlder ? 'history' : 'chart'}…
          </div>
        )}
        {data.error && !data.loading && (
          <div className="absolute inset-0 z-[4] flex items-center justify-center">
            <div className="rounded-lg bg-panel2 px-4 py-3 text-sm text-muted">{data.error}</div>
          </div>
        )}
        {limitNote && hover === 0 && <div className="pointer-events-none absolute bottom-8 left-2 z-[3] rounded bg-panel2 px-2 py-1 text-[11px] text-muted">{limitNote}</div>}
        {replay?.active && (
          <ReplayBar
            selecting={replay.selecting}
            playing={replay.playing}
            speed={replay.speed}
            onPlay={() => setReplay(chart.id, { playing: !replay.playing })}
            onStep={() => setReplay(chart.id, { index: Math.min(replay.index + 1, data.bars.length - 1) })}
            onSpeed={(s) => setReplay(chart.id, { speed: s })}
            onSelect={() => setReplay(chart.id, { selecting: true, playing: false })}
            onExit={() => {
              setReplay(chart.id, null);
              fitKey.current = '';
            }}
            onEnd={() => {
              setReplay(chart.id, { index: data.bars.length - 1, playing: false });
              requestAnimationFrame(() => engine?.scrollToRealtime());
            }}
          />
        )}
        {replay?.selecting && (
          <div className="pointer-events-none absolute left-1/2 top-12 z-[4] -translate-x-1/2 rounded-md bg-accent px-3 py-1.5 text-sm text-white shadow">
            Click a bar to start replay from there
          </div>
        )}
        {engine && manualScale && !props.showRangeBar && (
          <button
            className="absolute z-[3] rounded bg-panel2/90 px-1.5 py-0.5 text-[11px] font-semibold text-muted shadow hover:text-fg"
            style={{ right: engine.priceScaleWidth() + 6, bottom: engine.timeAxisHeight() + 6 }}
            title="Price axis was zoomed by hand: tap to fit prices again"
            onClick={() => {
              engine.autoScale();
              setManualScale(false);
            }}
          >
            Auto
          </button>
        )}
        {engine && !compact && (
          <button
            className="absolute bottom-9 right-[calc(var(--psw)+8px)] z-[3] rounded bg-panel2/90 p-1.5 text-muted shadow hover:text-fg md:p-1"
            style={{ ['--psw' as string]: `${engine.priceScaleWidth()}px` }}
            title="Scroll to the most recent bar"
            onClick={() => engine.scrollToRealtime()}
          >
            <ChevronsRight size={16} />
          </button>
        )}
      </div>
      {props.showRangeBar && (
        <RangeBar
          interval={chart.interval}
          scale={chart.scale}
          tz={tz}
          ext={settings.extendedHours}
          onToggleExt={() => settings.set({ extendedHours: !settings.extendedHours })}
          onRange={(p) => {
            const preset = RANGE_PRESETS.find((x) => x.id === p)!;
            const r: RangeSpec = preset.all ? 'all' : preset.ytd ? 'ytd' : preset.id === '1D' ? 'session' : preset.id === '5D' ? { sessions: 5 } : preset.seconds!;
            if (preset.interval !== chart.interval) {
              pendingRange.current = r;
              onChange({ interval: preset.interval });
            } else applyRange(r);
          }}
          onScale={(s) => onChange({ scale: chart.scale === s ? 'normal' : s })}
          onAuto={() => engine?.autoScale()}
        />
      )}
      <Menu
        {...ctxMenu}
        items={[
          ...(ctxMenu.data?.price !== undefined
            ? [
                { label: `Add alert at ${fmtPrice(ctxMenu.data.price, hint)}`, icon: <Bell size={15} />, onClick: () => openAlertDialog({ symbol: chart.symbol, price: ctxMenu.data!.price }) },
                { label: `Buy limit at ${fmtPrice(ctxMenu.data.price, hint)}`, icon: <ShoppingCart size={15} />, onClick: () => openOrderTicket({ symbol: chart.symbol, side: 'buy', type: 'limit', price: ctxMenu.data!.price }) },
                { label: `Sell limit at ${fmtPrice(ctxMenu.data.price, hint)}`, icon: <ShoppingCart size={15} />, onClick: () => openOrderTicket({ symbol: chart.symbol, side: 'sell', type: 'limit', price: ctxMenu.data!.price }) },
                { label: `Copy price ${fmtPrice(ctxMenu.data.price, hint)}`, icon: <Copy size={15} />, onClick: () => navigator.clipboard?.writeText(String(ctxMenu.data!.price?.toFixed(4))) },
                { divider: true },
              ]
            : []),
          { label: 'Reset chart view', icon: <RotateCcw size={15} />, onClick: () => { engine?.autoScale(); engine?.showLastBars(160); } },
          { label: 'Fit all data', icon: <Maximize2 size={15} />, onClick: () => engine?.fit() },
          { label: 'Remove all drawings', icon: <Trash2 size={15} />, danger: true, onClick: () => useDrawings.getState().clear(chart.symbol) },
          { label: 'Remove all indicators', icon: <Trash2 size={15} />, danger: true, onClick: () => onChange({ indicators: [] }) },
        ]}
      />
    </div>
  );
});

/**
 * Touch handling for the symbol page. A horizontal drag pans the chart (with a flick carrying on) and loads older
 * history at the left edge; two fingers pinch to zoom; vertical swipes scroll the page. Touch and hold for a moment
 * to read bars Yahoo Finance-style: the finger shows the bar under it (the legend follows), and a second finger
 * then shades the span between them with the change from the left point to the right one. With `onAnchor`, a quick
 * tap (or a mouse click) drops a start point: the change is then measured from it to the finger, or to the latest
 * bar, until it is cleared. The price axis is left uncovered so it can be dragged to zoom vertically (double-tap it to
 * go back to auto).
 */
const HOLD_MS = 280;
const MOVE_SLOP = 7;
type Gesture =
  | { kind: 'pending'; id: number; x0: number; y0: number; timer: ReturnType<typeof setTimeout> }
  | { kind: 'pan'; id: number; lastX: number; lastT: number; v: number; x0?: number }
  | { kind: 'pinch'; dist0: number; width0: number; anchorT: number }
  | { kind: 'scrub' }
  | { kind: 'page' };
function ScrubLayer({
  engine,
  bars,
  baseFor,
  anchor,
  toNow,
  snap,
  onAnchor,
  hint,
  fmtTime,
  up,
  down,
  onHover,
}: {
  engine: ChartEngine;
  bars: Bar[];
  /** Price the change at bar i is measured from. */
  baseFor: (i: number) => number | undefined;
  /** Index of the dropped start point, if any. */
  anchor: number | null;
  /** One finger shades from the touched bar to the latest one (the change reads "to now"). */
  toNow?: boolean;
  /** Snap the finger lightly to meaningful bars; null for none. */
  snap: SnapContext | null;
  onAnchor?: (i: number | null) => void;
  hint?: number;
  fmtTime: (t: number, withDate?: boolean) => string;
  up: string;
  down: string;
  onHover: (i: number | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /** Scrub points (pointer id -> x): the finger(s) reading bars, or the hovering mouse. */
  const pts = useRef(new Map<number, number>());
  /** Every touch pointer currently down, for panning and pinching. */
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<Gesture | null>(null);
  const kinetic = useRef(0);
  const [xs, setXs] = useState<number[]>([]);
  const [, setViewTick] = useState(0);
  const rawIdxAt = (x: number) => {
    const l = engine.xToLogical(x);
    return l === null ? null : Math.max(0, Math.min(bars.length - 1, Math.round(l)));
  };
  const cands = useMemo(() => (snap ? snapCandidates(bars, snap) : []), [bars, snap]);
  /** The bar a finger at x lands on, after snapping, and the snap target's label. */
  const pick = (x: number): { i: number; label?: string; snapped: boolean } | null => {
    const raw = rawIdxAt(x);
    if (raw === null || !snap) return raw === null ? null : { i: raw, snapped: false };
    const r = engine.getVisibleLogicalRange();
    if (!r) return { i: raw, snapped: false };
    const from = Math.max(0, Math.ceil(r.from)),
      to = Math.min(bars.length - 1, Math.floor(r.to));
    return pickSnap(x, raw, cands, bars, from, to, ref.current?.clientWidth ?? 300, (i) => engine.logicalToX(i));
  };
  const idxAt = (x: number) => pick(x)?.i ?? null;
  const lastSnap = useRef<number | null>(null);
  const sync = () => {
    const v = [...pts.current.values()].sort((a, b) => a - b).slice(0, 2);
    setXs(v);
    const p = v.length === 1 ? pick(v[0]) : null;
    // A tiny tick when the finger catches a snap target (Android; iOS web has no vibration API).
    const snappedTo = p?.snapped ? p.i : null;
    if (snappedTo !== null && snappedTo !== lastSnap.current && useSettings.getState().haptics) navigator.vibrate?.(6);
    lastSnap.current = snappedTo;
    onHover(p ? p.i : null);
  };
  // Re-project dropped anchor coordinates whenever the user pans or zooms.
  useEffect(() => {
    if (anchor === null) return;
    const ts = engine.chart.timeScale();
    const fn = () => setViewTick((n) => n + 1);
    ts.subscribeVisibleLogicalRangeChange(fn);
    return () => ts.unsubscribeVisibleLogicalRangeChange(fn);
  }, [engine, anchor]);
  const local = (e: RPointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(r.width - 1, e.clientX - r.left)), y: e.clientY - r.top };
  };
  const stopKinetic = () => {
    cancelAnimationFrame(kinetic.current);
    kinetic.current = 0;
  };
  // A flick keeps the chart gliding, slowing down like the chart page's kinetic scroll.
  const glide = (v0: number) => {
    let v = v0;
    let prev = performance.now();
    const step = (now: number) => {
      const dt = Math.min(48, now - prev);
      prev = now;
      engine.panBy(v * dt);
      v *= Math.pow(0.995, dt);
      kinetic.current = Math.abs(v) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    kinetic.current = requestAnimationFrame(step);
  };
  const startPinch = () => {
    const [a, b] = [...touches.current.values()];
    const r = engine.getVisibleLogicalRange();
    const anchorT = engine.xToTime((a.x + b.x) / 2);
    if (!r || anchorT === null) return (gesture.current = { kind: 'page' });
    gesture.current = { kind: 'pinch', dist0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), width0: r.to - r.from, anchorT };
  };
  const release = (e: RPointerEvent, cancelled: boolean) => {
    touches.current.delete(e.pointerId);
    if (pts.current.delete(e.pointerId)) sync();
    const g = gesture.current;
    // Tapping the same bar again clears the start point; anywhere else moves it there.
    const tapAt = (x: number) => {
      const i = idxAt(x);
      if (onAnchor && i !== null) onAnchor(i === anchor ? null : i);
    };
    if (e.pointerType === 'mouse') {
      if (g?.kind === 'pan') {
        if (!cancelled && g.x0 !== undefined && Math.abs(g.lastX - g.x0) < 4) tapAt(g.x0);
        gesture.current = null;
      }
      return;
    }
    const left = touches.current.size;
    switch (g?.kind) {
      case 'pending':
        clearTimeout(g.timer);
        gesture.current = null;
        if (!cancelled) tapAt(g.x0);
        break;
      case 'pan':
        if (g.id !== e.pointerId) break;
        if (!cancelled && Math.abs(g.v) > 0.15 && e.timeStamp - g.lastT < 80) glide(g.v);
        gesture.current = null;
        break;
      case 'pinch':
        if (left === 1) {
          // Lifting one finger of a pinch carries on as a pan with the other.
          const [[id, p]] = [...touches.current.entries()];
          gesture.current = { kind: 'pan', id, lastX: p.x, lastT: e.timeStamp, v: 0 };
        } else if (!left) gesture.current = null;
        break;
      default:
        if (!left) gesture.current = null;
    }
  };
  useEffect(
    () => () => {
      if (gesture.current?.kind === 'pending') clearTimeout(gesture.current.timer);
      onHover(null);
    },
    [onHover],
  );
  useEffect(() => stopKinetic, []);
  // Once the chart owns the gesture, stop the browser from scrolling the page underneath it.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fn = (e: TouchEvent) => {
      const k = gesture.current?.kind;
      if (k === 'pan' || k === 'pinch' || k === 'scrub') e.preventDefault();
    };
    el.addEventListener('touchmove', fn, { passive: false });
    return () => el.removeEventListener('touchmove', fn);
  }, []);

  const picks = xs.map(pick).filter((p): p is { i: number; label?: string; snapped: boolean } => p !== null);
  const labels = new Map(picks.filter((p) => p.label).map((p) => [p.i, p.label!]));
  let idx = [...new Set(picks.map((p) => p.i))];
  // A start point pairs with the finger (or the latest bar) for a measurement; two fingers override it.
  const fromAnchor = anchor !== null && anchor < bars.length && idx.length < 2;
  if (fromAnchor) idx = [...new Set([anchor!, idx[0] ?? bars.length - 1])];
  // 1D: one finger pairs with the latest bar, lightly shaded, with the numbers in the legend and header.
  const toNowPair = !!toNow && !fromAnchor && idx.length === 1;
  if (toNowPair) idx = [...new Set([idx[0], bars.length - 1])];
  idx.sort((a, b) => a - b);
  const h = engine.mainPaneHeight();
  const plotW = ref.current?.clientWidth ?? 0;
  const visRange = engine.getVisibleLogicalRange();
  const points = idx.map((i) => ({ i, x: engine.logicalToX(i), y: engine.priceToY(bars[i].c) }));
  const clampX = (pt: { i: number; x: number | null }) =>
    pt.x !== null ? pt.x : visRange && pt.i < visRange.from ? 0 : plotW;
  const measuring = points.length === 2 ? points : null;
  const m = measuring && { a: bars[measuring[0].i], b: bars[measuring[1].i] };
  const ch = m ? m.b.c - m.a.c : 0;
  const color = (v: number) => (v >= 0 ? up : down);
  const base0 = points[0] ? baseFor(points[0].i) : undefined;
  const lineColor = m ? color(ch) : points[0] && base0 ? color(bars[points[0].i].c - base0) : 'var(--color-accent, #2962ff)';
  const sameDay = m && fmtTime(m.a.t).split(',')[0] === fmtTime(m.b.t).split(',')[0];
  const shadeL = measuring ? Math.max(0, Math.min(plotW, clampX(measuring[0]))) : 0;
  const shadeR = measuring ? Math.max(0, Math.min(plotW, clampX(measuring[1]))) : 0;

  return (
    <>
      <div
        ref={ref}
        className="absolute left-0 top-0 z-[2] select-none"
        style={{ right: engine.priceScaleWidth(), bottom: engine.timeAxisHeight(), touchAction: 'pan-y', WebkitTouchCallout: 'none' }}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          stopKinetic();
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = local(e);
          if (e.pointerType === 'mouse') {
            // Mouse: hovering reads bars, dragging pans.
            pts.current.clear();
            sync();
            gesture.current = { kind: 'pan', id: e.pointerId, lastX: p.x, lastT: e.timeStamp, v: 0, x0: p.x };
            return;
          }
          touches.current.set(e.pointerId, p);
          const g = gesture.current;
          if (touches.current.size === 1) {
            const id = e.pointerId;
            const timer = setTimeout(() => {
              if (gesture.current?.kind !== 'pending' || gesture.current.id !== id) return;
              gesture.current = { kind: 'scrub' };
              pts.current.set(id, touches.current.get(id)?.x ?? p.x);
              sync();
            }, HOLD_MS);
            gesture.current = { kind: 'pending', id, x0: p.x, y0: p.y, timer };
          } else if (touches.current.size === 2) {
            if (g?.kind === 'scrub') {
              pts.current.set(e.pointerId, p.x);
              sync();
            } else if (g?.kind !== 'page') {
              if (g?.kind === 'pending') clearTimeout(g.timer);
              startPinch();
            }
          }
        }}
        onPointerMove={(e) => {
          const p = local(e);
          const g = gesture.current;
          if (e.pointerType === 'mouse' && g?.kind !== 'pan') {
            pts.current.set(e.pointerId, p.x);
            sync();
            return;
          }
          if (e.pointerType !== 'mouse') {
            if (!touches.current.has(e.pointerId)) return;
            touches.current.set(e.pointerId, p);
          }
          switch (g?.kind) {
            case 'pending': {
              const dx = p.x - g.x0,
                dy = p.y - g.y0;
              if (Math.hypot(dx, dy) < MOVE_SLOP) return;
              clearTimeout(g.timer);
              if (Math.abs(dy) > Math.abs(dx)) gesture.current = { kind: 'page' };
              else {
                engine.panBy(dx);
                gesture.current = { kind: 'pan', id: g.id, lastX: p.x, lastT: e.timeStamp, v: 0 };
              }
              return;
            }
            case 'pan': {
              if (e.pointerId !== g.id) return;
              const dx = p.x - g.lastX,
                dt = e.timeStamp - g.lastT;
              engine.panBy(dx);
              if (dt > 0) g.v = 0.7 * (dx / dt) + 0.3 * g.v;
              g.lastX = p.x;
              g.lastT = e.timeStamp;
              return;
            }
            case 'pinch': {
              const [a, b] = [...touches.current.values()];
              if (!b) return;
              const dist = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y));
              engine.zoomAt(g.anchorT, (a.x + b.x) / 2, (g.width0 * g.dist0) / dist);
              return;
            }
            case 'scrub':
              if (pts.current.has(e.pointerId)) {
                pts.current.set(e.pointerId, p.x);
                sync();
              }
          }
        }}
        onPointerUp={(e) => release(e, false)}
        onPointerCancel={(e) => release(e, true)}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse' && gesture.current?.kind !== 'pan' && pts.current.delete(e.pointerId)) sync();
        }}
      />
      {points.length > 0 && (
        <div
          className="pointer-events-none absolute left-0 top-0 z-[4] overflow-hidden"
          style={{ right: engine.priceScaleWidth(), bottom: engine.timeAxisHeight() }}
        >
          {measuring && shadeR > shadeL && (
            <div className="absolute top-0" style={{ left: shadeL, width: shadeR - shadeL, height: h, background: color(ch) + (toNowPair ? '14' : '22') }} />
          )}
          {points.map((p) =>
            p.x !== null && labels.has(p.i) ? (
              <div
                key={'l' + p.i}
                className="absolute -translate-x-1/2 rounded bg-panel2 px-1 text-[10px] font-semibold leading-4 text-fg shadow"
                style={{ left: Math.max(18, Math.min(plotW - 18, p.x)), top: Math.max(0, h - 20) }}
              >
                {labels.get(p.i)}
              </div>
            ) : null,
          )}
          {points.map((p) =>
            p.x !== null ? (
              <div key={p.i}>
                <div className="absolute top-0 w-px" style={{ left: p.x, height: h, background: lineColor }} />
                {p.y !== null && (
                  <div className="absolute h-2.5 w-2.5 rounded-full border-2 border-panel" style={{ left: p.x - 5, top: p.y - 5, background: lineColor }} />
                )}
              </div>
            ) : null,
          )}
          {m && !toNowPair && (
            <div className="tabular absolute left-0 right-0 top-0 flex flex-wrap items-center gap-x-2 bg-panel/95 px-2 py-1 text-[12.5px] leading-5">
              <span className="text-[11px] font-medium text-muted">
                {fmtTime(m.a.t)} → {fmtTime(m.b.t, !sameDay)}
              </span>
              <span className="font-semibold" style={{ color: color(ch) }}>
                {fmtChange(ch, hint, m.b.c)} ({fmtPct((ch / m.a.c) * 100)})
              </span>
              {fromAnchor && onAnchor && (
                <button
                  className="pointer-events-auto ml-auto -my-1 flex h-7 items-center gap-1 rounded px-1.5 text-[11px] text-muted hover:bg-hover hover:text-fg"
                  onClick={() => onAnchor(null)}
                  aria-label="Clear start point"
                >
                  <X size={13} /> Clear
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}

function RangeBar({
  interval,
  scale,
  tz,
  ext,
  onToggleExt,
  onRange,
  onScale,
  onAuto,
}: {
  interval: string;
  scale: string;
  tz: string;
  ext: boolean;
  onToggleExt: () => void;
  onRange: (id: string) => void;
  onScale: (s: 'log' | 'percent') => void;
  onAuto: () => void;
}) {
  const [clock, setClock] = useState('');
  useEffect(() => {
    const fn = () => {
      try {
        setClock(new Date().toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ` (${tz.split('/').pop()?.replace('_', ' ')})`);
      } catch {
        setClock('');
      }
    };
    fn();
    const id = setInterval(fn, 1000);
    return () => clearInterval(id);
  }, [tz]);
  void interval;
  return (
    <div className="no-scrollbar flex h-8 shrink-0 items-center gap-0.5 overflow-x-auto border-t border-line px-1 text-[12px]">
      {RANGE_PRESETS.map((p) => (
        <button key={p.id} className="shrink-0 rounded px-2 py-1 font-medium text-muted hover:bg-hover hover:text-fg" onClick={() => onRange(p.id)}>
          {p.label}
        </button>
      ))}
      <div className="flex-1" />
      <span className="tabular hidden whitespace-nowrap px-2 text-muted sm:inline">{clock}</span>
      <button
        className={`shrink-0 rounded px-1.5 py-1 font-medium hover:bg-hover ${ext ? 'text-accent' : 'text-muted'}`}
        onClick={onToggleExt}
        title="Toggle extended trading hours (pre/post-market)"
      >
        EXT
      </button>
      <button className={`shrink-0 rounded px-2 py-1 hover:bg-hover ${scale === 'percent' ? 'text-accent' : 'text-muted'}`} onClick={() => onScale('percent')}>
        %
      </button>
      <button className={`shrink-0 rounded px-2 py-1 hover:bg-hover ${scale === 'log' ? 'text-accent' : 'text-muted'}`} onClick={() => onScale('log')}>
        log
      </button>
      <button className="shrink-0 rounded px-2 py-1 text-muted hover:bg-hover" onClick={onAuto}>
        auto
      </button>
    </div>
  );
}

function ReplayBar(p: {
  selecting: boolean;
  playing: boolean;
  speed: number;
  onPlay: () => void;
  onStep: () => void;
  onSpeed: (s: number) => void;
  onSelect: () => void;
  onExit: () => void;
  onEnd: () => void;
}) {
  return (
    <div className="absolute bottom-3 left-1/2 z-[5] flex -translate-x-1/2 items-center gap-1 rounded-lg border border-line bg-panel px-2 py-1 shadow-xl">
      <span className="px-1 text-xs font-semibold text-accent">REPLAY</span>
      <button className="icon-btn" title="Select start bar" onClick={p.onSelect}>
        <RotateCcw size={16} />
      </button>
      <button className="icon-btn" disabled={p.selecting} onClick={p.onPlay} title={p.playing ? 'Pause' : 'Play'}>
        {p.playing ? <Pause size={16} /> : <Play size={16} />}
      </button>
      <button className="icon-btn" disabled={p.selecting} onClick={p.onStep} title="Step forward">
        <StepForward size={16} />
      </button>
      <select className="h-8 rounded bg-panel px-1 text-xs text-fg" value={p.speed} onChange={(e) => p.onSpeed(Number(e.target.value))}>
        {[0.5, 1, 2, 3, 5, 10, 20].map((s) => (
          <option key={s} value={s}>
            {s}x
          </option>
        ))}
      </select>
      <button className="icon-btn" title="Jump to real-time" onClick={p.onEnd}>
        <SkipForward size={16} />
      </button>
      <button className="icon-btn" title="Exit replay" onClick={p.onExit}>
        <X size={16} />
      </button>
    </div>
  );
}
