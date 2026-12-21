import { useState, type ReactNode } from 'react';
import {
  AlarmClock,
  BarChart3,
  Camera,
  CandlestickChart,
  ChevronDown,
  Copy,
  Download,
  FlaskConical,
  Maximize,
  Minimize,
  MoreHorizontal,
  Plus,
  Redo2,
  Rewind,
  Settings,
  ShoppingCart,
  Star,
  Undo2,
  CalendarSearch,
} from 'lucide-react';
import type { ChartState, ChartType } from '../../store/charts';
import { CHART_TYPES, useCharts } from '../../store/charts';
import { INTERVAL_GROUPS, intervalLongLabel, parseInterval } from '../../lib/intervals';
import { openSymbolSearch } from '../SymbolSearch';
import { SymbolLogo } from '../SymbolLogo';
import { displaySymbol, fmtPrice } from '../../lib/format';
import { Menu, Popover, promptText, toast, useMenu, Modal, Toggle } from '../ui';
import { openIndicatorPicker } from './IndicatorDialogs';
import { openAlertDialog } from '../AlertDialog';
import { useChartUi, controllers } from './chartUi';
import { useDrawings } from '../../store/drawings';
import { openOrderTicket } from '../OrderTicket';
import { useQuote } from '../../lib/stream';
import { useSettings } from '../../store/settings';
import { VolumeBarOptions } from './VolumeBarOptions';

const COMPARE_COLORS = ['#ff9800', '#9c27b0', '#00bcd4', '#e91e63', '#4caf50', '#795548', '#3f51b5'];

export function ChartTypeIcon({ type, size = 18 }: { type: ChartType; size?: number }) {
  if (type === 'line' || type === 'linemarkers' || type === 'step' || type === 'area' || type === 'baseline' || type === 'hlcarea')
    return (
      <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M2 13 L6 8 L9 11 L13 5 L16 7" />
      </svg>
    );
  if (type === 'columns') return <BarChart3 size={size} />;
  if (type === 'volcandles' || type === 'equivolume')
    return (
      <svg width={size} height={size} viewBox="0 0 18 18" fill="currentColor" stroke="currentColor" strokeWidth="1">
        {type === 'volcandles' && <path d="M3.5 3v12M9 2v14M14.5 5v9" fill="none" />}
        <rect x="2.5" y="6" width="2" height="6" />
        <rect x="6" y="4" width="6" height="9" />
        <rect x="13" y="7" width="3" height="5" />
      </svg>
    );
  return <CandlestickChart size={size} />;
}

interface Props {
  chart: ChartState;
  onChange: (patch: Partial<ChartState>) => void;
  getChart: () => ChartState;
  compact?: boolean;
  right?: ReactNode;
  fullscreen?: { on: boolean; toggle: () => void };
}

export function ChartToolbar({ chart, onChange, getChart, compact, right, fullscreen }: Props) {
  const favs = useCharts((s) => s.favoriteIntervals);
  const toggleFav = useCharts((s) => s.toggleFavoriteInterval);
  const ivMenu = useMenu();
  const typeMenu = useMenu();
  const shotMenu = useMenu();
  const moreMenu = useMenu();
  const setReplay = useChartUi((s) => s.setReplay);
  const { undo, redo } = useDrawings.getState();
  const past = useDrawings((s) => s.past.length);
  const future = useDrawings((s) => s.future.length);
  const quote = useQuote(chart.symbol);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [goto, setGoto] = useState(false);

  const sortedFavs = [...favs].sort((a, b) => parseInterval(a).seconds - parseInterval(b).seconds);
  const addIndicator = () =>
    openIndicatorPicker({
      chartId: chart.id,
      current: chart.indicators,
      onAdd: (inst) => onChange({ indicators: [...getChart().indicators, inst] }),
      onApplyTemplate: (list) => onChange({ indicators: [...getChart().indicators, ...list] }),
    });

  const Sep = () => (compact ? null : <span className="mx-1 h-5 w-px shrink-0 bg-line" />);
  const compare = () =>
    openSymbolSearch({
      title: 'Compare symbol',
      onSelect: (s) => {
        const cur = getChart().compare;
        if (s === chart.symbol || cur.some((c) => c.symbol === s)) return;
        onChange({ compare: [...cur, { symbol: s, color: COMPARE_COLORS[cur.length % COMPARE_COLORS.length] }] });
      },
    });
  const replay = () => setReplay(chart.id, { active: true, selecting: true, playing: false });

  return (
    <div className="flex h-[42px] shrink-0 items-center border-b border-line bg-panel px-1.5">
      <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
      <button
        className="flex h-8 shrink-0 items-center gap-1.5 rounded px-2 font-semibold hover:bg-hover"
        onClick={() => openSymbolSearch({ initial: '', onSelect: (s) => onChange({ symbol: s }) })}
        title="Symbol search"
      >
        <SymbolLogo symbol={chart.symbol} size={20} />
        <span>{displaySymbol(chart.symbol)}</span>
      </button>
      {!compact && (
        <button className="icon-btn shrink-0" title="Compare or add symbol" onClick={compare}>
          <Plus size={18} />
        </button>
      )}
      <Sep />
      {!compact &&
        sortedFavs.map((iv) => (
          <button
            key={iv}
            className={`hidden h-8 shrink-0 rounded px-2 text-[13px] font-medium hover:bg-hover md:block ${chart.interval === iv ? 'text-accent' : ''}`}
            onClick={() => onChange({ interval: iv })}
          >
            {iv}
          </button>
        ))}
      <button
        className={`flex h-8 shrink-0 items-center gap-0.5 rounded px-2 text-[13px] font-medium hover:bg-hover ${compact || !favs.includes(chart.interval) ? 'text-accent' : 'md:px-1'}`}
        onClick={(e) => ivMenu.show(e.currentTarget)}
      >
        <span className={compact || !favs.includes(chart.interval) ? '' : 'md:hidden'}>{chart.interval}</span>
        <ChevronDown size={14} />
      </button>
      <Popover anchor={ivMenu.anchor} open={ivMenu.open} onClose={ivMenu.close}>
        <div className="w-60 py-1">
          {INTERVAL_GROUPS.map((g) => (
            <div key={g.title}>
              <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase text-muted">{g.title}</div>
              {g.items.map((iv) => (
                <div key={iv} className={`group flex items-center px-3 py-1.5 hover:bg-hover ${chart.interval === iv ? 'text-accent' : ''}`}>
                  <button
                    className="flex-1 text-left"
                    onClick={() => {
                      onChange({ interval: iv });
                      ivMenu.close();
                    }}
                  >
                    {intervalLongLabel(iv)}
                  </button>
                  <button onClick={() => toggleFav(iv)} className={favs.includes(iv) ? 'text-[#fbc02d]' : 'text-muted opacity-0 group-hover:opacity-100'}>
                    <Star size={14} fill={favs.includes(iv) ? 'currentColor' : 'none'} />
                  </button>
                </div>
              ))}
            </div>
          ))}
          <div className="border-t border-line px-3 py-2">
            <button
              className="text-sm text-accent"
              onClick={async () => {
                ivMenu.close();
                const v = await promptText('Custom interval (e.g. 7m, 90m, 4h, 2D, 3W, 6M)', '');
                if (!v) return;
                const iv = parseInterval(v);
                onChange({ interval: iv.id });
              }}
            >
              + Add custom interval…
            </button>
          </div>
        </div>
      </Popover>
      <Sep />
      <button className="icon-btn shrink-0" title="Chart type" onClick={(e) => typeMenu.show(e.currentTarget)}>
        <ChartTypeIcon type={chart.type} />
      </button>
      <Menu
        {...typeMenu}
        items={CHART_TYPES.map((t) => ({ label: t.label, checked: chart.type === t.id, icon: <ChartTypeIcon type={t.id} size={16} />, onClick: () => onChange({ type: t.id }) }))}
      />
      <button className="flex h-8 shrink-0 items-center gap-1.5 rounded px-2 text-[13px] font-medium hover:bg-hover" onClick={addIndicator} title="Indicators">
        <FlaskConical size={18} />
        <span className={compact ? 'hidden' : 'hidden lg:inline'}>Indicators</span>
      </button>
      {compact && right}
      <Sep />
      <button className="icon-btn shrink-0" title="Create alert" onClick={() => openAlertDialog({ symbol: chart.symbol, price: quote?.price })}>
        <AlarmClock size={18} />
      </button>
      {!compact && (
        <>
          <button className="icon-btn shrink-0" title="Bar replay" onClick={replay}>
            <Rewind size={18} />
          </button>
          <button className="icon-btn shrink-0" title="Undo (Ctrl+Z)" disabled={!past} onClick={undo}>
            <Undo2 size={18} />
          </button>
          <button className="icon-btn shrink-0" title="Redo (Ctrl+Y)" disabled={!future} onClick={redo}>
            <Redo2 size={18} />
          </button>
        </>
      )}
      {compact ? (
        <>
          <Menu
            {...moreMenu}
            align="right"
            title={displaySymbol(chart.symbol)}
            items={[
              { label: 'Compare symbol…', icon: <Plus size={15} />, onClick: compare },
              { label: 'Bar replay', icon: <Rewind size={15} />, onClick: replay },
              { label: 'Go to date…', icon: <CalendarSearch size={15} />, onClick: () => setGoto(true) },
              { divider: true },
              {
                label: 'Buy (paper)',
                icon: <ShoppingCart size={15} />,
                right: <span className="tabular text-muted">{fmtPrice(quote?.ask || quote?.price, quote?.priceHint)}</span>,
                onClick: () => openOrderTicket({ symbol: chart.symbol, side: 'buy' }),
              },
              {
                label: 'Sell (paper)',
                icon: <ShoppingCart size={15} />,
                right: <span className="tabular text-muted">{fmtPrice(quote?.bid || quote?.price, quote?.priceHint)}</span>,
                onClick: () => openOrderTicket({ symbol: chart.symbol, side: 'sell' }),
              },
              { divider: true },
              { label: 'Undo drawing', icon: <Undo2 size={15} />, disabled: !past, onClick: undo },
              { label: 'Redo drawing', icon: <Redo2 size={15} />, disabled: !future, onClick: redo },
              { divider: true },
              { label: 'Download image', icon: <Download size={15} />, onClick: () => controllers.get(chart.id)?.screenshot() },
              { label: 'Copy image', icon: <Copy size={15} />, onClick: () => controllers.get(chart.id)?.copyScreenshot().catch(() => toast('Copy not supported in this browser', undefined, 'error')) },
              { label: 'Chart settings…', icon: <Settings size={15} />, onClick: () => setSettingsOpen(true) },
            ]}
          />
        </>
      ) : (
        <>
          <Sep />
          <button className="h-7 shrink-0 rounded bg-accent px-2.5 text-xs font-semibold text-white" onClick={() => openOrderTicket({ symbol: chart.symbol, side: 'buy' })}>
            Buy {fmtPrice(quote?.ask || quote?.price, quote?.priceHint)}
          </button>
          <button className="ml-1 h-7 shrink-0 rounded bg-down px-2.5 text-xs font-semibold text-white" onClick={() => openOrderTicket({ symbol: chart.symbol, side: 'sell' })}>
            Sell {fmtPrice(quote?.bid || quote?.price, quote?.priceHint)}
          </button>
          <div className="min-w-2 flex-1" />
          {right}
          <button className="icon-btn shrink-0" title="Go to date" onClick={() => setGoto(true)}>
            <CalendarSearch size={18} />
          </button>
          <button className="icon-btn shrink-0" title="Chart settings" onClick={() => setSettingsOpen(true)}>
            <Settings size={18} />
          </button>
          <button className="icon-btn shrink-0" title="Snapshot" onClick={(e) => shotMenu.show(e.currentTarget)}>
            <Camera size={18} />
          </button>
          <Menu
            {...shotMenu}
            align="right"
            items={[
              { label: 'Download image', icon: <Download size={15} />, onClick: () => controllers.get(chart.id)?.screenshot() },
              { label: 'Copy image', icon: <Copy size={15} />, onClick: () => controllers.get(chart.id)?.copyScreenshot().catch(() => toast('Copy not supported in this browser', undefined, 'error')) },
            ]}
          />
        </>
      )}
      </div>
      {compact && (
        <button className="icon-btn shrink-0" title="More" onClick={(e) => moreMenu.show(e.currentTarget)}>
          <MoreHorizontal size={18} />
        </button>
      )}
      {fullscreen && (
        <button className="icon-btn shrink-0" title={fullscreen.on ? 'Exit fullscreen' : 'Fullscreen'} onClick={fullscreen.toggle}>
          {fullscreen.on ? <Minimize size={18} /> : <Maximize size={18} />}
        </button>
      )}
      <ChartSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} chart={chart} onChange={onChange} />
      <GoToDateDialog open={goto} onClose={() => setGoto(false)} chartId={chart.id} />
    </div>
  );
}

function GoToDateDialog({ open, onClose, chartId }: { open: boolean; onClose: () => void; chartId: string }) {
  const [v, setV] = useState(new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Go to date"
      width={360}
      footer={
        <button
          className="btn-primary"
          onClick={() => {
            const t = v ? new Date(v).getTime() / 1000 : NaN;
            if (!Number.isFinite(t)) return toast('Select a valid date', undefined, 'error');
            controllers.get(chartId)?.goToDate(t);
            onClose();
          }}
        >
          Go to
        </button>
      }
    >
      <div className="p-4">
        <input type="date" className="input h-10 w-full" value={v} onChange={(e) => setV(e.target.value)} />
      </div>
    </Modal>
  );
}

const TIMEZONES = ['exchange', 'local', 'UTC', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin', 'Asia/Tokyo', 'Asia/Hong_Kong', 'Asia/Kolkata', 'Australia/Sydney'];

export function ChartSettingsDialog({ open, onClose, chart, onChange }: { open: boolean; onClose: () => void; chart: ChartState; onChange: (p: Partial<ChartState>) => void }) {
  const s = useSettings();
  return (
    <Modal open={open} onClose={onClose} title="Chart settings" width={460}>
      <div className="divide-y divide-line px-4">
        <section className="py-3">
          <div className="mb-1 text-xs font-semibold uppercase text-muted">Symbol</div>
          <div className="flex items-center justify-between py-1.5">
            <span>Up / down colors</span>
            <span className="flex gap-2">
              <input type="color" value={s.upColor} onChange={(e) => s.set({ upColor: e.target.value })} />
              <input type="color" value={s.downColor} onChange={(e) => s.set({ downColor: e.target.value })} />
            </span>
          </div>
          <Toggle label="Candle borders" checked={s.candleBorders} onChange={(v) => s.set({ candleBorders: v })} />
          <Toggle label="Show volume" checked={s.showVolume} onChange={(v) => s.set({ showVolume: v })} />
          <Toggle label="Extended trading hours (pre/post market)" checked={s.extendedHours} onChange={(v) => s.set({ extendedHours: v })} />
          <Toggle label="Previous close line" checked={s.showPrevClose} onChange={(v) => s.set({ showPrevClose: v })} />
          <Toggle label="Dividends & splits markers" checked={s.showDividends} onChange={(v) => s.set({ showDividends: v })} />
          <Toggle label="Countdown to bar close" checked={s.showBarCountdown} onChange={(v) => s.set({ showBarCountdown: v })} />
        </section>
        <section className="py-3">
          <div className="mb-1 text-xs font-semibold uppercase text-muted">Volume-weighted bars</div>
          {chart.type === 'volcandles' || chart.type === 'equivolume' ? (
            <p className="mb-2 text-xs text-muted">Each bar's width shows how much traded on it.</p>
          ) : (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <span className="mr-1">Bars whose width shows volume. Use on this chart:</span>
              <button className="chip" onClick={() => onChange({ type: 'volcandles' })}>
                Volume candles
              </button>
              <button className="chip" onClick={() => onChange({ type: 'equivolume' })}>
                Equivolume
              </button>
            </div>
          )}
          <VolumeBarOptions mode={chart.type === 'equivolume' ? 'equivolume' : 'candles'} />
        </section>
        <section className="py-3">
          <div className="mb-1 text-xs font-semibold uppercase text-muted">Scales & canvas</div>
          <Toggle label="Logarithmic scale" checked={chart.scale === 'log'} onChange={(v) => onChange({ scale: v ? 'log' : 'normal' })} />
          <Toggle label="Percent scale" checked={chart.scale === 'percent'} onChange={(v) => onChange({ scale: v ? 'percent' : 'normal' })} />
          <Toggle label="Indexed to 100" checked={chart.scale === 'indexed'} onChange={(v) => onChange({ scale: v ? 'indexed' : 'normal' })} />
          <Toggle label="Invert scale" checked={!!chart.invert} onChange={(v) => onChange({ invert: v })} />
          <Toggle label="Grid lines" checked={s.showGrid} onChange={(v) => s.set({ showGrid: v })} />
          <Toggle label="Symbol watermark" checked={s.showWatermark} onChange={(v) => s.set({ showWatermark: v })} />
          <Toggle label="OHLC values in legend" checked={s.chartLegendOhlc} onChange={(v) => s.set({ chartLegendOhlc: v })} />
          <Toggle label="Indicator values in legend" checked={s.chartLegendIndValues} onChange={(v) => s.set({ chartLegendIndValues: v })} />
          <Toggle label="Indicator price-axis labels" checked={s.chartIndPriceLabels} onChange={(v) => s.set({ chartIndPriceLabels: v })} />
          <Toggle label="Collapse indicators by default on mobile" checked={s.chartMobileCollapseInds} onChange={(v) => s.set({ chartMobileCollapseInds: v })} />
          <label className="flex items-center justify-between py-1.5">
            <span>Time zone</span>
            <select className="input w-48" value={s.timezone} onChange={(e) => s.set({ timezone: e.target.value })}>
              {TIMEZONES.map((t) => (
                <option key={t} value={t}>
                  {t === 'exchange' ? 'Exchange' : t === 'local' ? 'Local (browser)' : t}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center justify-between py-1.5">
            <span>Magnet mode</span>
            <select className="input w-48" value={s.magnet} onChange={(e) => s.set({ magnet: e.target.value as 'off' })}>
              <option value="off">Off</option>
              <option value="weak">Weak</option>
              <option value="strong">Strong</option>
            </select>
          </label>
        </section>
      </div>
    </Modal>
  );
}
