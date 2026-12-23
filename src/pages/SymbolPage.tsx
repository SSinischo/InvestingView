import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Bell, Check, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, FlaskConical, LayoutList, Maximize2, MoreHorizontal, Plus, Settings, Share2, ShoppingCart, Star } from 'lucide-react';
import { useQuote, useQuoteStore } from '../lib/stream';
import { secondaryMove, sessionState } from '../lib/session';
import { useAsync, useIsMobile, useMediaQuery } from '../hooks/common';
import { fetchRecommendations, fetchSpark, fetchSummary } from '../lib/api';
import { changeClass, displaySymbol, fmtChange, fmtCompact, fmtDate, fmtNum, fmtPct, fmtPrice, fmtTime, isNum, typeLabel } from '../lib/format';
import { SymbolLogo } from '../components/SymbolLogo';
import { Sparkline } from '../components/Sparkline';
import { symbolName } from '../lib/symbols';
import { ChartWidget, type ChartReadout, type RangeSpec } from '../components/chart/ChartWidget';
import { MobileDrawingButton } from '../components/chart/DrawingToolbar';
import { ChartSettingsDialog, ChartTypeIcon } from '../components/chart/ChartToolbar';
import { openIndicatorPicker } from '../components/chart/IndicatorDialogs';
import { openSymbolSearch, pushRecent } from '../components/SymbolSearch';
import { CHART_TYPES, useCharts, type ChartState } from '../store/charts';
import { isSection, useActiveList, useWatchlists } from '../store/watchlists';
import { useSettings, type SummarySectionId } from '../store/settings';
import type { DrawingType } from '../store/drawings';
import { INTERVAL_GROUPS, intervalLongLabel, parseInterval } from '../lib/intervals';
import { Menu, Popover, Tabs, promptText, toast, useMenu } from '../components/ui';
import { openAlertDialog } from '../components/AlertDialog';
import { openOrderTicket } from '../components/OrderTicket';
import { NewsList } from '../components/NewsList';
import { TechnicalsSummaryCard, TechnicalsTab } from '../components/TechnicalsWidget';
import { SeasonalsTab } from '../components/symbol/SeasonalsTab';
import { NotesCard } from '../components/symbol/NotesCard';
import { AnalysisTab, FinancialsTab, HoldersTab, ProfileTab, Section, StatGrid, s, v } from '../components/symbol/SymbolTabs';
import { OptionChainView } from '../components/options/OptionChain';
import { ContractOverview } from '../components/options/ContractOverview';
import { daysTo, fmtExpiryLong, fmtStrike, parseOcc } from '../../shared/options';
import { useOptions } from '../store/options';
import { fmtEarnings, nextEarnings, NextEarningsLine, openSummaryCustomizer, SummaryCustomizer, UpcomingEarnings, useSummarySections } from '../components/symbol/SummaryLayout';

const COMPARE_COLORS = ['#ff9800', '#9c27b0', '#00bcd4', '#e91e63', '#4caf50', '#795548', '#3f51b5'];

/** Bar date for the header: time of day for intraday bars, the date otherwise. */
function chartDate(t: number, interval: string, withTime = false, tz?: string) {
  const intraday = parseInterval(interval).kind === 'intraday';
  const d = new Date(t * 1000);
  if (intraday && withTime) return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(intraday ? { timeZone: tz } : { year: 'numeric', timeZone: 'UTC' }) });
}

const RANGES: { id: string; interval: string; range: RangeSpec }[] = [
  { id: '1D', interval: '2m', range: 'session' },
  { id: '5D', interval: '15m', range: { sessions: 5 } },
  { id: '1M', interval: '1h', range: 31 * 86400 },
  { id: '6M', interval: '1D', range: 183 * 86400 },
  { id: 'YTD', interval: '1D', range: 'ytd' },
  { id: '1Y', interval: '1D', range: 366 * 86400 },
  { id: '5Y', interval: '1W', range: 5 * 366 * 86400 },
  { id: 'Max', interval: '1M', range: 'all' },
];

type TabId = 'overview' | 'technicals' | 'news' | 'financials' | 'analysis' | 'options' | 'holders' | 'seasonals' | 'profile';

export default function SymbolPage() {
  const params = useParams();
  const symbol = decodeURIComponent(params.symbol ?? 'AAPL').toUpperCase();
  const nav = useNavigate();
  const mobile = useIsMobile();
  // A phone turned sideways: the chart fills the screen under the header and scrolls into view.
  const landscapePhone = useMediaQuery('(pointer: coarse) and (orientation: landscape) and (max-height: 500px)');
  const chartBoxRef = useRef<HTMLDivElement>(null);
  const rangeBarRef = useRef<HTMLDivElement>(null);
  // Landscape phones: the chart takes the screen height left under the sticky header, with the range buttons below.
  const [landscapeH, setLandscapeH] = useState<number | null>(null);
  useEffect(() => {
    if (!landscapePhone) return setLandscapeH(null);
    const measure = () => {
      const page = pageRef.current;
      const header = page?.firstElementChild as HTMLElement | null | undefined;
      // The page's own height: whatever the shell (tab bar, safe areas) leaves it.
      const h = page?.clientHeight || window.innerHeight;
      setLandscapeH(Math.max(200, Math.floor(h - (header?.offsetHeight ?? 60) - (rangeBarRef.current?.offsetHeight ?? 40))));
    };
    measure();
    const id = setTimeout(measure, 350);
    window.addEventListener('resize', measure);
    return () => {
      clearTimeout(id);
      window.removeEventListener('resize', measure);
    };
  }, [landscapePhone]);
  const q = useQuote(symbol);
  const detail = useCharts((st) => st.detail);
  const updateDetail = useCharts((st) => st.updateDetail);
  const settings = useSettings();
  const activeList = useActiveList();
  const watchSymbols = useMemo(() => activeList.items.filter((i) => !isSection(i)), [activeList.items]);
  const watchIdx = watchSymbols.indexOf(symbol);
  const [compare, setCompare] = useState<{ symbol: string; color: string }[]>([]);
  const chart: ChartState = useMemo(() => ({ ...detail, symbol, id: 'detail', compare }), [detail, symbol, compare]);
  const [rangeId, setRangeId] = useState<string>(() => localStorage.getItem('sv-detail-range') ?? '1D');
  const [rangeReq, setRangeReq] = useState<{ range: RangeSpec; nonce: number }>(() => ({ range: RANGES.find((r) => r.id === rangeId)?.range ?? 'session', nonce: 0 }));
  const [tool, setTool] = useState<DrawingType | null>(null);
  // What the chart is showing: the header follows it off 1D and while scrubbing.
  const [readout, setReadout] = useState<ChartReadout | null>(null);
  const dayView = rangeId === '1D';
  const [tab, setTab] = useState<TabId>('overview');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const summary = useAsync(() => fetchSummary(symbol).catch(() => null), [symbol], 300_000);
  const sum = summary.data;
  const ivMenu = useMenu();
  const typeMenu = useMenu();
  const moreMenu = useMenu();
  const sections = useSummarySections();
  // Buy/Sell sits under the chart (on every tab) when it leads the list; otherwise it goes in the overview at its place.
  const tradeOnTop = sections[0] === 'trade';

  const pageRef = useRef<HTMLDivElement>(null);
  const rotated = useRef(false);
  useEffect(() => {
    const first = !rotated.current;
    rotated.current = true;
    if (first && !landscapePhone) return;
    // Once the rotation has settled and the chart has its new size: the chart keeps its bar spacing when it changes
    // width, so show the preset's span again; and in landscape line the chart up just under the sticky header.
    const id = setTimeout(() => {
      const preset = RANGES.find((r) => r.id === rangeId);
      if (!first && preset) setRangeReq((p) => ({ range: preset.range, nonce: p.nonce + 1 }));
      const page = pageRef.current,
        box = chartBoxRef.current;
      const header = page?.firstElementChild;
      if (!page) return;
      if (!landscapePhone) {
        // Rotating back to portrait: reveal the live price header again.
        if (!first) page.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (!box || !header) return;
      const top = page.scrollTop + box.getBoundingClientRect().top - page.getBoundingClientRect().top - header.getBoundingClientRect().height;
      page.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }, 380);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landscapePhone]);
  useEffect(() => {
    setTab('overview');
    setCompare([]);
    // The page stays mounted from one symbol to the next (watchlist arrows, related symbols): start at the top.
    pageRef.current?.scrollTo({ top: 0 });
    // Re-apply the selected range when switching symbols
    setRangeReq((p) => ({ range: RANGES.find((r) => r.id === rangeId)?.range ?? 'session', nonce: p.nonce + 1 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);
  // Remember viewed symbols for "Recently viewed" (More page) and the search dialog's recents.
  const named = !!q?.name;
  useEffect(() => {
    const cur = useQuoteStore.getState().quotes[symbol];
    if (cur?.name) pushRecent({ symbol, name: cur.name, exchange: cur.exchange, type: cur.type });
  }, [symbol, named]);
  useEffect(() => {
    if (q?.price) document.title = `${displaySymbol(symbol)} ${fmtPrice(q.price, q.priceHint)} ${fmtPct(q.changePercent)} | StonksView`;
    return () => {
      document.title = 'StonksView';
    };
  }, [q?.price, q?.changePercent, symbol, q?.priceHint]);

  // Make sure the chart interval matches the remembered range on first load.
  useEffect(() => {
    const r = RANGES.find((x) => x.id === rangeId);
    if (r && detail.interval !== r.interval) updateDetail({ interval: r.interval });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickRange = (id: string) => {
    const r = RANGES.find((x) => x.id === id)!;
    setRangeId(id);
    localStorage.setItem('sv-detail-range', id);
    if (detail.interval !== r.interval) updateDetail({ interval: r.interval });
    setRangeReq((p) => ({ range: r.range, nonce: p.nonce + 1 }));
  };

  const isEquity = q?.type === 'EQUITY';
  const isFund = q?.type === 'ETF' || q?.type === 'MUTUALFUND';
  const occ = parseOcc(symbol);
  const draftLegs = useOptions((st) => st.drafts[symbol]?.length ?? 0);
  const tabs: { id: TabId; label: string }[] = occ
    ? [
        { id: 'overview', label: 'Contract' },
        { id: 'technicals', label: 'Technicals' },
        { id: 'news', label: `${occ.underlying.replace('^', '')} news` },
      ]
    : [
    { id: 'overview', label: 'Overview' },
    { id: 'technicals', label: 'Technicals' },
    { id: 'news', label: 'News' },
    ...(isEquity ? [{ id: 'financials' as TabId, label: 'Financials' }, { id: 'analysis' as TabId, label: 'Analysis' }] : []),
    ...(isEquity || isFund || q?.type === 'INDEX' ? [{ id: 'options' as TabId, label: 'Options' }] : []),
    ...(isEquity || isFund ? [{ id: 'holders' as TabId, label: isFund ? 'Holdings' : 'Holders' }] : []),
    { id: 'seasonals', label: 'Seasonals' },
    ...(sum?.assetProfile || sum?.summaryProfile || sum?.fundProfile ? [{ id: 'profile' as TabId, label: 'Profile' }] : []),
      ];

  const ext = q ? secondaryMove(q) : null;

  return (
    <div ref={pageRef} className="h-full overflow-y-auto overscroll-contain">
      <div className="pt-safe sticky top-0 z-20 border-b border-line bg-panel/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-2 px-2 py-1.5 md:px-4">
          <button className="icon-btn h-9 w-9" onClick={() => ((window.history.state as { idx?: number } | null)?.idx ? nav(-1) : nav('/'))} aria-label="Back">
            <ArrowLeft size={20} />
          </button>
          <SymbolLogo symbol={symbol} size={30} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="max-w-[70%] shrink-0 truncate text-[16px] font-bold sm:max-w-none sm:shrink">{displaySymbol(symbol)}</span>
              {q?.exchangeName && <span className="min-w-0 truncate rounded bg-hover px-1 text-[10px] leading-4 text-muted sm:hidden">{q.exchangeName}</span>}
              <span className="hidden truncate text-sm text-muted sm:inline">{symbolName(symbol) ?? q?.name}</span>
            </div>
            {/* Phones show the full name here (the exchange sits next to the ticker); wider screens show the details. */}
            <div className="truncate text-[11px] text-muted sm:hidden">{symbolName(symbol) ?? q?.shortName ?? q?.name}</div>
            <div className="hidden truncate text-[11px] text-muted sm:block">{[q?.exchangeName, q?.type && typeLabel(q.type), q?.currency].filter(Boolean).join(' · ')}</div>
          </div>
          {watchIdx >= 0 && watchSymbols.length > 1 && (
            <div className="flex shrink-0 items-center">
              <button
                className="icon-btn h-8 w-7"
                title={`Previous in ${activeList.name}`}
                aria-label="Previous watchlist symbol"
                onClick={() => nav(`/symbol/${encodeURIComponent(watchSymbols[(watchIdx - 1 + watchSymbols.length) % watchSymbols.length])}`, { replace: true })}
              >
                <ChevronLeft size={17} />
              </button>
              <button
                className="icon-btn h-8 w-7"
                title={`Next in ${activeList.name}`}
                aria-label="Next watchlist symbol"
                onClick={() => nav(`/symbol/${encodeURIComponent(watchSymbols[(watchIdx + 1) % watchSymbols.length])}`, { replace: true })}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          )}
          <WatchStar symbol={symbol} />
          <button className="icon-btn h-9 w-9" title="Create alert" onClick={() => openAlertDialog({ symbol, price: q?.price })}>
            <Bell size={19} />
          </button>
          <button className="icon-btn h-9 w-9" title="More options" aria-label="More options" onClick={(e) => moreMenu.show(e.currentTarget)}>
            <MoreHorizontal size={19} />
          </button>
          <Menu
            {...moreMenu}
            align="right"
            items={[
              { label: 'Open in Supercharts', icon: <Maximize2 size={15} />, onClick: () => nav(`/chart/${encodeURIComponent(symbol)}`) },
              { label: 'Paper trade', icon: <ShoppingCart size={15} />, onClick: () => openOrderTicket({ symbol }) },
              { label: 'Customize summary', icon: <LayoutList size={15} />, onClick: openSummaryCustomizer },
              {
                label: 'Share',
                icon: <Share2 size={15} />,
                onClick: () => {
                  const url = location.href;
                  if (navigator.share) navigator.share({ title: displaySymbol(symbol), url }).catch(() => {});
                  else navigator.clipboard?.writeText(url).then(() => toast('Link copied'));
                },
              },
              { label: 'View on Yahoo Finance', icon: <ExternalLink size={15} />, onClick: () => window.open(`https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`, '_blank') },
            ]}
          />
        </div>
      </div>

      <div className="mx-auto max-w-7xl md:px-4">
        <div className="lg:grid lg:grid-cols-[1fr_340px] lg:gap-6">
          <div className="min-w-0">
            <div className="px-3 pb-2 pt-3 md:px-0">
              {q ? (
                <>
                  {(() => {
                    // Scrubbing shows the bar under the finger; off 1D the change covers the chart's window.
                    const r = readout && (readout.hovering || readout.base === 'anchor' || (!dayView && readout.base === 'window')) ? readout : null;
                    const scrubbing = !!r?.hovering;
                    const price = scrubbing ? r!.price : q.price;
                    // Scrubbing reports the chart's own figures; otherwise the live price against the chart's baseline.
                    const base = r ? r.price - r.change : 0;
                    const c = !r ? q.change : scrubbing ? r.change : (q.price ?? r.price) - base;
                    const cp = !r ? q.changePercent : scrubbing ? r.pct : base ? (c! / base) * 100 : undefined;
                    const dispTz = settings.timezone === 'exchange' ? q.timezone : settings.timezone === 'local' ? undefined : settings.timezone;
                    const since = (t?: number) => (t ? `since ${chartDate(t, detail.interval, false, dispTz)}` : '');
                    const label = scrubbing
                      ? r!.base === 'anchor' && r!.baseT
                        ? r!.t < r!.baseT
                          ? `${chartDate(r!.t, detail.interval, true, dispTz)} → ${chartDate(r!.baseT, detail.interval, true, dispTz)}`
                          : `${chartDate(r!.baseT, detail.interval, true, dispTz)} → ${chartDate(r!.t, detail.interval, true, dispTz)}`
                        : `${chartDate(r!.t, detail.interval, true, dispTz)}${r!.base === 'toNow' ? ' → now' : ''}`
                      : r
                        ? since(r.baseT)
                        : dayView || !rangeId
                          ? (q.nextDay ? '' : 'Today')
                          : '';
                    const status = (
                      <>
                        {(() => {
                          const st = sessionState(q);
                          const t = q.time;
                          // The price above is the closing one; an extended-hours trade has its own line below.
                          const closed = isEquity || isFund ? q.marketState !== 'REGULAR' && st.label !== 'At close' : false;
                          return (
                            <>
                              <span className={st.tone === 'up' ? 'text-up' : st.tone === 'pre' ? 'text-[#ff9800]' : st.tone === 'accent' ? 'text-accent' : ''}>● {st.label}</span>
                              {t
                                ? ` · ${closed ? 'At close ' : ''}${fmtDate(t, { month: 'short', day: 'numeric', timeZone: q.timezone })} ${fmtTime(t, q.timezone)} ${q.timezoneShort ?? ''}`
                                : ''}
                            </>
                          );
                        })()}
                        {q.delay ? ` · Delayed ${q.delay}m` : ' · Real-time'}
                      </>
                    );
                    // Both lines keep one fixed height whatever they say, so scrubbing never shifts the chart
                    // under the finger.
                    return (
                      <>
                        <div className="flex items-baseline gap-x-3 whitespace-nowrap">
                          <span
                            key={scrubbing ? 'scrub' : q.tickAt}
                            className={`tabular shrink-0 rounded text-[34px] font-bold leading-tight ${!scrubbing && q.tickAt && Date.now() - q.tickAt < 1000 ? (q.dir === 1 ? 'flash-up' : q.dir === -1 ? 'flash-down' : '') : ''}`}
                          >
                            {fmtPrice(price, q.priceHint)}
                          </span>
                          <span className={`tabular min-w-0 truncate text-lg font-semibold ${changeClass(c)}`}>
                            {fmtChange(c, q.priceHint, price)} ({fmtPct(cp)})
                          </span>
                        </div>
                        <div className="truncate text-xs text-muted">
                          {scrubbing ? (
                            <span className="font-medium text-fg">{label}</span>
                          ) : (
                            <>
                              {label && <span className="font-medium text-fg">{label} · </span>}
                              {status}
                            </>
                          )}
                        </div>
                      </>
                    );
                  })()}
                  {ext && (
                    <div className="tabular mt-1 text-sm">
                      <span className="font-semibold">{fmtPrice(ext.price, q.priceHint)}</span>{' '}
                      <span className={changeClass(ext.change)}>
                        {fmtChange(ext.change, q.priceHint, ext.price)} ({fmtPct(ext.pct)})
                      </span>{' '}
                      <span className="text-xs text-muted">
                        {ext.label}
                        {ext.time ? ` · ${fmtTime(ext.time, q.timezone)}` : ''}
                      </span>
                    </div>
                  )}
                  {isEquity && <NextEarningsLine q={q} sum={sum} loading={summary.loading} />}
                </>
              ) : (
                <div className="h-16 animate-pulse rounded bg-panel2" />
              )}
            </div>

            <div
              ref={chartBoxRef}
              className="overflow-hidden border-y border-line md:rounded-lg md:border"
              // Landscape phones: the screen minus the sticky header and the range buttons below the chart.
              style={{ height: landscapePhone ? (landscapeH ?? 'max(200px, calc(var(--dvh) * 100 - 100px))') : mobile ? 'max(340px, 52dvh)' : 480 }}
            >
              <ChartWidget
                chart={chart}
                onChange={(p) => {
                  const { symbol: newSym, compare: newComp, ...rest } = p;
                  if (newSym && newSym !== symbol) nav(`/symbol/${encodeURIComponent(newSym)}`);
                  if (newComp !== undefined) setCompare(newComp);
                  if (Object.keys(rest).length) updateDetail(rest);
                }}
                tool={tool}
                setTool={setTool}
                compact
                hideLegendName
                dayChange={dayView}
                windowChange={!dayView}
                onReadout={setReadout}
                scrub={mobile}
                rangeRequest={rangeReq}
              />
            </div>
            {/* Range presets */}
            <div ref={rangeBarRef} className="no-scrollbar flex items-center gap-0.5 overflow-x-auto border-b border-line px-2 py-1.5 md:px-0">
              {RANGES.map((r) => (
                <button
                  key={r.id}
                  className={`shrink-0 rounded-md px-2.5 py-1 text-[12.5px] font-semibold md:text-[13px] ${rangeId === r.id ? 'bg-accent/15 text-accent' : 'text-muted hover:text-fg'}`}
                  onClick={() => pickRange(r.id)}
                >
                  {r.id}
                </button>
              ))}
              <span className="flex-1" />
              <button
                className="flex h-7 shrink-0 items-center gap-0.5 rounded px-2 text-xs font-semibold text-muted hover:bg-hover hover:text-fg"
                title="Candle interval"
                onClick={(e) => ivMenu.show(e.currentTarget)}
              >
                {detail.interval}
                <ChevronDown size={13} />
              </button>
              <Popover anchor={ivMenu.anchor} open={ivMenu.open} onClose={ivMenu.close} align="right">
                <div className="w-56 py-1">
                  {INTERVAL_GROUPS.map((g) => (
                    <div key={g.title}>
                      <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase text-muted">{g.title}</div>
                      {g.items.map((iv) => (
                        <button
                          key={iv}
                          className={`flex w-full items-center px-3 py-1.5 text-left hover:bg-hover ${detail.interval === iv ? 'text-accent' : ''}`}
                          onClick={() => {
                            setRangeId('');
                            updateDetail({ interval: iv });
                            ivMenu.close();
                          }}
                        >
                          {intervalLongLabel(iv)}
                        </button>
                      ))}
                    </div>
                  ))}
                  <div className="border-t border-line px-3 py-2">
                    <button
                      className="text-sm text-accent"
                      onClick={async () => {
                        ivMenu.close();
                        const custom = await promptText('Custom interval (e.g. 3m, 45m, 4h, 2D)', '');
                        if (custom) {
                          setRangeId('');
                          updateDetail({ interval: parseInterval(custom).id });
                        }
                      }}
                    >
                      + Custom interval…
                    </button>
                  </div>
                </div>
              </Popover>
            </div>
            {/* Interactive chart tools: chart type, indicators, drawings, compare, EXT, log, settings, full Supercharts */}
            <div className="no-scrollbar flex items-center gap-1 overflow-x-auto px-2 py-1.5 md:px-0">
              <button className="chip h-8 shrink-0" title="Chart type" onClick={(e) => typeMenu.show(e.currentTarget)}>
                <ChartTypeIcon type={chart.type} size={15} />
                <span>{CHART_TYPES.find((t) => t.id === chart.type)?.label ?? 'Chart'}</span>
              </button>
              <button
                className={`chip h-8 shrink-0 ${detail.indicators.length ? 'active' : ''}`}
                title="Indicators"
                onClick={() =>
                  openIndicatorPicker({
                    chartId: 'detail',
                    current: detail.indicators,
                    onAdd: (inst) => updateDetail({ indicators: [...useCharts.getState().detail.indicators, inst] }),
                    onApplyTemplate: (list) => updateDetail({ indicators: [...useCharts.getState().detail.indicators, ...list] }),
                  })
                }
              >
                <FlaskConical size={15} />
                <span>Indicators{detail.indicators.length ? ` (${detail.indicators.length})` : ''}</span>
              </button>
              <MobileDrawingButton tool={tool} setTool={setTool} symbol={symbol} />
              <button
                className={`chip h-8 shrink-0 ${compare.length ? 'active' : ''}`}
                title="Compare symbol"
                onClick={() =>
                  openSymbolSearch({
                    title: 'Compare symbol',
                    onSelect: (sym) => {
                      if (sym === symbol || compare.some((c) => c.symbol === sym)) return;
                      setCompare((cur) => [...cur, { symbol: sym, color: COMPARE_COLORS[cur.length % COMPARE_COLORS.length] }]);
                    },
                  })
                }
              >
                <Plus size={14} /> Compare
              </button>
              <button
                className={`chip h-8 shrink-0 ${settings.extendedHours ? 'active' : ''}`}
                title="Toggle pre/post-market hours"
                onClick={() => settings.set({ extendedHours: !settings.extendedHours })}
              >
                EXT
              </button>
              <button
                className={`chip h-8 shrink-0 ${detail.scale === 'log' ? 'active' : ''}`}
                title="Logarithmic scale"
                onClick={() => updateDetail({ scale: detail.scale === 'log' ? 'normal' : 'log' })}
              >
                log
              </button>
              <button className="icon-btn shrink-0" title="Chart settings" onClick={() => setSettingsOpen(true)}>
                <Settings size={17} />
              </button>
              <span className="flex-1" />
              <button
                className="chip h-8 shrink-0"
                title="Open in full Supercharts"
                onClick={() => nav(`/chart/${encodeURIComponent(symbol)}`)}
              >
                <Maximize2 size={14} />
                <span>Full chart</span>
              </button>
              <Menu {...typeMenu} items={CHART_TYPES.map((t) => ({ label: t.label, checked: chart.type === t.id, icon: <ChartTypeIcon type={t.id} size={16} />, onClick: () => updateDetail({ type: t.id }) }))} />
              <ChartSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} chart={chart} onChange={(p) => updateDetail(p)} />
            </div>

            {tradeOnTop && <TradeButtons symbol={symbol} className="px-3 pb-2" />}

            <div className="sticky z-10 bg-panel" style={{ top: 'calc(var(--safe-top) + 49px)' }}>
              <Tabs tabs={tabs} value={tab} onChange={setTab} className="px-1 md:px-0" />
            </div>
            <div className="px-3 py-4 md:px-0">
              {tab === 'overview' && (occ ? <ContractOverview symbol={symbol} /> : <Overview symbol={symbol} sum={sum} sections={tradeOnTop ? sections.slice(1) : sections} onTab={setTab} />)}
              {tab === 'technicals' && <TechnicalsTab symbol={symbol} />}
              {tab === 'news' && <NewsList symbols={[occ?.underlying ?? symbol]} count={50} />}
              {tab === 'financials' && <FinancialsTab symbol={symbol} />}
              {tab === 'analysis' && <AnalysisTab sum={sum} price={q?.price} />}
              {tab === 'options' && (
                <div>
                  <div className="mb-3 flex flex-wrap gap-2">
                    <button className="btn-primary" onClick={() => nav(`/options/${encodeURIComponent(symbol)}`)}>
                      Options analysis →
                    </button>
                    <button className="btn-outline" onClick={() => nav(`/options/${encodeURIComponent(symbol)}?tab=builder`)}>
                      Strategy builder{draftLegs ? ` (${draftLegs} leg${draftLegs === 1 ? '' : 's'})` : ''}
                    </button>
                    <button className="btn-outline" onClick={() => nav(`/options/${encodeURIComponent(symbol)}?tab=volatility`)}>
                      Volatility
                    </button>
                  </div>
                  <OptionChainView symbol={symbol} />
                </div>
              )}
              {tab === 'holders' && <HoldersTab sum={sum} />}
              {tab === 'seasonals' && <SeasonalsTab symbol={symbol} />}
              {tab === 'profile' && <ProfileTab sum={sum} />}
            </div>
          </div>
          <aside className="hidden py-4 lg:block">
            {sections.includes('keyStats') && <KeyStats symbol={symbol} sum={sum} />}
            {sections.includes('related') && <Related symbol={symbol} />}
          </aside>
        </div>
      </div>
      <SummaryCustomizer />
    </div>
  );
}

function TradeButtons({ symbol, className = '' }: { symbol: string; className?: string }) {
  const mobile = useIsMobile();
  if (!mobile) return null;
  return (
    <div className={`flex gap-2 ${className}`}>
      <button className="h-10 flex-1 rounded-lg bg-accent font-semibold text-white" onClick={() => openOrderTicket({ symbol, side: 'buy' })}>
        Buy
      </button>
      <button className="h-10 flex-1 rounded-lg bg-down font-semibold text-white" onClick={() => openOrderTicket({ symbol, side: 'sell' })}>
        Sell
      </button>
    </div>
  );
}

function WatchStar({ symbol }: { symbol: string }) {
  const list = useActiveList();
  const lists = useWatchlists((st) => st.lists);
  const { addSymbol, removeSymbol } = useWatchlists.getState();
  const menu = useMenu();
  const inActive = list.items.includes(symbol);
  const inAny = lists.some((l) => l.items.includes(symbol));
  return (
    <>
      <button
        className={`icon-btn h-9 w-9 ${inAny ? 'text-[#fbc02d]' : ''}`}
        title={inActive ? `Remove from ${list.name}` : `Add to ${list.name}`}
        onClick={() => {
          if (inActive) {
            removeSymbol(symbol);
            toast(`Removed from ${list.name}`);
          } else {
            addSymbol(symbol);
            toast(`Added to ${list.name}`, undefined, 'success');
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          menu.show(e.currentTarget);
        }}
      >
        <Star size={19} fill={inAny ? 'currentColor' : 'none'} />
      </button>
      {lists.length > 1 && (
        <button className="-ml-1.5 flex h-9 w-7 items-center justify-center rounded text-muted hover:bg-hover" onClick={(e) => menu.show(e.currentTarget)} title="Choose watchlists" aria-label="Choose watchlists">
          ▾
        </button>
      )}
      <Menu
        {...menu}
        align="right"
        items={[
          { header: true, label: 'Watchlists' },
          ...lists.map((l) => ({
            label: l.name,
            icon: l.items.includes(symbol) ? <Check size={15} /> : <Plus size={15} />,
            checked: l.items.includes(symbol),
            onClick: () => (l.items.includes(symbol) ? removeSymbol(symbol, l.id) : addSymbol(symbol, l.id)),
          })),
        ]}
      />
    </>
  );
}

function KeyStats({ symbol, sum, tiles }: { symbol: string; sum: any; tiles?: boolean }) {
  const q = useQuote(symbol);
  const sd = sum?.summaryDetail ?? {};
  const ks = sum?.defaultKeyStatistics ?? {};
  const fd = sum?.financialData ?? {};
  const ce = sum?.calendarEvents ?? {};
  if (!q) return null;
  const h = q.priceHint;
  const earn = nextEarnings(q, sum);
  const pct = (x: unknown, d = 2) => (isNum(v(x)) ? fmtPct(v(x)! * 100, d, false) : '—');
  const rows: [string, string | undefined][] = [
    ['Previous close', fmtPrice(q.prevClose, h)],
    ['Open', fmtPrice(q.open, h)],
    ['Bid', q.bid ? `${fmtPrice(q.bid, h)}${q.bidSize ? ` × ${q.bidSize}` : ''}` : '—'],
    ['Ask', q.ask ? `${fmtPrice(q.ask, h)}${q.askSize ? ` × ${q.askSize}` : ''}` : '—'],
    ['Volume', fmtNum(q.volume, 0)],
    ['Avg. volume (3M)', fmtNum(q.avgVolume, 0)],
  ];
  if (q.type === 'EQUITY') {
    rows.push(
      ['Market cap', fmtCompact(q.marketCap)],
      ['Beta (5Y monthly)', fmtNum(v(ks.beta ?? sd.beta))],
      ['P/E ratio (TTM)', fmtNum(q.pe)],
      ['Forward P/E', fmtNum(q.forwardPe)],
      ['EPS (TTM)', fmtNum(q.eps)],
      ['PEG ratio', fmtNum(v(ks.pegRatio))],
      ['Price/book', fmtNum(q.priceToBook)],
      ['Next earnings', earn ? `${fmtEarnings(earn, q.timezone)}${earn.estimate ? ' (est.)' : ''}` : 'Not announced'],
      ['Forward dividend & yield', isNum(q.dividendRate) ? `${fmtNum(q.dividendRate)} (${fmtPct(q.dividendYield, 2, false)})` : '—'],
      ['Ex-dividend date', v(ce.exDividendDate ?? sd.exDividendDate) ? fmtDate(v(ce.exDividendDate ?? sd.exDividendDate)! * 1000) : '—'],
      ['1y target est.', fmtPrice(v(fd.targetMeanPrice))],
      ['Profit margin', pct(fd.profitMargins)],
      ['Return on equity', pct(fd.returnOnEquity)],
      ['Revenue (TTM)', fmtCompact(v(fd.totalRevenue))],
      ['Shares outstanding', fmtCompact(q.sharesOutstanding)],
      ['Float', fmtCompact(v(ks.floatShares))],
      ['Short % of float', pct(ks.shortPercentOfFloat)],
      ['Analyst rating', q.analystRating ?? '—'],
    );
  } else if (q.type === 'ETF' || q.type === 'MUTUALFUND') {
    rows.push(
      ['Net assets', fmtCompact(v(sd.totalAssets))],
      ['NAV', fmtPrice(v(sd.navPrice))],
      ['Yield', pct(sd.yield)],
      ['Expense ratio', pct(sum?.fundProfile?.feesExpensesInvestment?.annualReportExpenseRatio, 3)],
      ['YTD return', pct(ks.ytdReturn)],
      ['Beta (3Y)', fmtNum(v(ks.beta3Year ?? sd.beta))],
      ['Inception', v(ks.fundInceptionDate) ? fmtDate(v(ks.fundInceptionDate)! * 1000) : '—'],
    );
  } else if (q.type === 'CRYPTOCURRENCY') {
    rows.push(
      ['Market cap', fmtCompact(q.marketCap)],
      ['Circulating supply', fmtCompact(v(sd.circulatingSupply))],
      ['Volume (24h)', fmtCompact(v(sd.volume24Hr))],
      ['Start date', v(sd.startDate) ? fmtDate(v(sd.startDate)! * 1000) : '—'],
    );
  } else if (q.type === 'OPTION') {
    const o = parseOcc(symbol);
    rows.push(
      ['Open interest', fmtNum(q.openInterest, 0)],
      ['Strike', o ? `$${fmtStrike(o.strike)}` : '—'],
      ['Expiration', o ? `${fmtExpiryLong(o.expiry)} (${daysTo(o.expiry)}d)` : '—'],
      ['Underlying', o?.underlying ?? q.underlying ?? '—'],
    );
  } else if (q.type === 'FUTURE') {
    rows.push(['Open interest', fmtNum(v(sd.openInterest), 0)], ['Settlement date', v(sd.expireDate) ? fmtDate(v(sd.expireDate)! * 1000) : '—']);
  }
  const rangeBar = (label: string, lo?: number, hi?: number, cur?: number) =>
    isNum(lo) && isNum(hi) && isNum(cur) && hi > lo ? (
      <div className="mb-3">
        <div className="mb-1 flex justify-between text-xs text-muted">
          <span>{label}</span>
          <span className="tabular text-fg">
            {fmtPrice(lo, h)} – {fmtPrice(hi, h)}
          </span>
        </div>
        <div className="relative h-1.5 rounded-full bg-panel2">
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-accent/40"
            style={{ width: `${Math.min(100, Math.max(0, ((cur - lo) / (hi - lo)) * 100))}%` }}
          />
          <div
            className="absolute -top-0.5 h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 border-panel bg-accent"
            style={{ left: `${Math.min(100, Math.max(0, ((cur - lo) / (hi - lo)) * 100))}%` }}
          />
        </div>
      </div>
    ) : null;
  return (
    <Section title="Key statistics">
      {rangeBar("Day's range", q.low, q.high, q.price)}
      {rangeBar('52-week range', q.fiftyTwoWeekLow, q.fiftyTwoWeekHigh, q.price)}
      <StatGrid rows={rows} cols={1} tiles={tiles} />
    </Section>
  );
}

function Performance({ symbol }: { symbol: string }) {
  const q = useQuote(symbol);
  const data = useAsync(() => fetchSpark([symbol], '5y', '1wk'), [symbol], 600_000);
  const sp = data.data?.[symbol];
  const perf = (days: number | 'ytd') => {
    if (!sp?.c.length || !q?.price) return undefined;
    const target = days === 'ytd' ? Date.UTC(new Date().getUTCFullYear(), 0, 1) / 1000 : Date.now() / 1000 - days * 86400;
    let i = sp.t.findIndex((t) => t >= target);
    if (i < 0) return undefined;
    if (i > 0) i -= 1;
    return ((q.price - sp.c[i]) / sp.c[i]) * 100;
  };
  const items: [string, number | 'ytd'][] = [
    ['1W', 7],
    ['1M', 30],
    ['3M', 91],
    ['6M', 182],
    ['YTD', 'ytd'],
    ['1Y', 365],
    ['3Y', 3 * 365],
    ['5Y', 5 * 365],
  ];
  return (
    <Section title="Performance">
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
        {items.map(([l, d]) => {
          const val = perf(d);
          return (
            <div key={l} className={`rounded-lg px-2 py-2 text-center ${!isNum(val) ? 'bg-panel2' : val >= 0 ? 'bg-up/15' : 'bg-down/15'}`}>
              <div className={`tabular text-sm font-semibold ${changeClass(val)}`}>{fmtPct(val)}</div>
              <div className="text-[11px] text-muted">{l}</div>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function Overview({ symbol, sum, sections, onTab }: { symbol: string; sum: any; sections: SummarySectionId[]; onTab: (t: TabId) => void }) {
  const q = useQuote(symbol);
  const prof = sum?.assetProfile ?? sum?.summaryProfile;
  const fd = sum?.financialData;
  const trend = sum?.recommendationTrend?.trend?.[0];
  const [more, setMore] = useState(false);
  const desc: string | undefined = prof?.longBusinessSummary ?? prof?.description;
  const render = (id: SummarySectionId) => {
    switch (id) {
      case 'trade':
        return <TradeButtons symbol={symbol} className="mb-6" />;
      case 'performance':
        return <Performance symbol={symbol} />;
      case 'notes':
        return <NotesCard symbol={symbol} />;
      case 'technicals':
        return (
          <Section title="Technicals">
            <TechnicalsSummaryCard symbol={symbol} onDetails={() => onTab('technicals')} />
          </Section>
        );
      case 'keyStats':
        return (
          <div className="lg:hidden">
            <KeyStats symbol={symbol} sum={sum} tiles />
          </div>
        );
      case 'earnings':
        return q?.type === 'EQUITY' ? (
          <Section title="Upcoming earnings">
            <UpcomingEarnings q={q} sum={sum} />
          </Section>
        ) : null;
      case 'analysts':
        return trend && fd ? (
          <Section
            title="Analyst consensus"
            right={
              <button className="text-sm text-accent" onClick={() => onTab('analysis')}>
                Details →
              </button>
            }
          >
            <ConsensusBar trend={trend} label={s(fd.recommendationKey)} target={v(fd.targetMeanPrice)} price={q?.price} />
          </Section>
        ) : null;
      case 'about':
        return desc ? (
          <Section title={`About ${q?.shortName ?? displaySymbol(symbol)}`}>
            <p className={`text-sm leading-6 text-fg/90 ${more ? '' : 'line-clamp-4'}`}>{desc}</p>
            <div className="mt-1 flex flex-wrap gap-x-4 text-sm">
              <button className="text-accent" onClick={() => setMore((m) => !m)}>
                {more ? 'Show less' : 'Show more'}
              </button>
              {prof?.sector && (
                <span className="text-muted">
                  {prof.sector} · {prof.industry}
                </span>
              )}
            </div>
          </Section>
        ) : null;
      case 'related':
        return (
          <div className="lg:hidden">
            <Related symbol={symbol} />
          </div>
        );
      case 'news':
        return (
          <Section
            title="Recent news"
            right={
              <button className="text-sm text-accent" onClick={() => onTab('news')}>
                More →
              </button>
            }
          >
            <NewsList symbols={[symbol]} count={8} compact />
          </Section>
        );
    }
  };
  return (
    <div>
      {sections.map((id) => (
        <Fragment key={id}>{render(id)}</Fragment>
      ))}
      <div className="flex justify-center pb-2">
        <button className="flex items-center gap-1.5 text-sm text-muted hover:text-fg" onClick={openSummaryCustomizer}>
          <LayoutList size={15} /> Customize sections
        </button>
      </div>
    </div>
  );
}

function ConsensusBar({ trend, label, target, price }: { trend: any; label?: string; target?: number; price?: number }) {
  const parts = [
    ['Strong buy', trend.strongBuy, '#089981'],
    ['Buy', trend.buy, '#4caf50'],
    ['Hold', trend.hold, '#ff9800'],
    ['Sell', trend.sell, '#f57c00'],
    ['Strong sell', trend.strongSell, '#f23645'],
  ] as const;
  const total = parts.reduce((a, p) => a + (p[1] ?? 0), 0) || 1;
  return (
    <div>
      <div className="mb-2 flex items-baseline gap-3">
        <span className="text-xl font-bold capitalize text-accent">{label?.replace('_', ' ') ?? '—'}</span>
        {isNum(target) && (
          <span className="text-sm text-muted">
            Target {fmtPrice(target)}
            {isNum(price) && <span className={`ml-1 ${changeClass(target - price)}`}>({fmtPct(((target - price) / price) * 100)})</span>}
          </span>
        )}
      </div>
      <div className="flex h-2.5 overflow-hidden rounded-full">
        {parts.map(([l, n, c]) => (
          <div key={l} style={{ width: `${((n ?? 0) / total) * 100}%`, background: c }} title={`${l}: ${n}`} />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 text-[11px] text-muted">
        {parts.map(([l, n, c]) => (
          <span key={l} className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm" style={{ background: c }} /> {l} {n}
          </span>
        ))}
      </div>
    </div>
  );
}

function Related({ symbol }: { symbol: string }) {
  const rec = useAsync(() => fetchRecommendations(symbol).catch(() => [] as string[]), [symbol]);
  const nav = useNavigate();
  const list = rec.data ?? [];
  if (!list.length) return null;
  return (
    <Section title="People also watch">
      {list.map((sym) => (
        <RelatedRow key={sym} symbol={sym} onClick={() => nav(`/symbol/${encodeURIComponent(sym)}`)} />
      ))}
    </Section>
  );
}

function RelatedRow({ symbol, onClick }: { symbol: string; onClick: () => void }) {
  const q = useQuote(symbol);
  const name = useQuoteStore((st) => st.quotes[symbol]?.shortName);
  return (
    <button className="flex w-full items-center gap-3 border-b border-line py-2 text-left hover:bg-hover" onClick={onClick}>
      <SymbolLogo symbol={symbol} size={28} />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{displaySymbol(symbol)}</div>
        <div className="truncate text-xs text-muted">{name ?? q?.name}</div>
      </div>
      <Sparkline symbol={symbol} width={60} height={26} livePrice={q?.price} />
      <div className="w-20 text-right">
        <div className="tabular text-sm">{fmtPrice(q?.price, q?.priceHint)}</div>
        <div className={`tabular text-xs ${changeClass(q?.changePercent)}`}>{fmtPct(q?.changePercent)}</div>
      </div>
    </button>
  );
}
