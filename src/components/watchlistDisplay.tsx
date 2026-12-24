import { useEffect, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Moon, Sunrise } from 'lucide-react';
import type { LiveQuote } from '../lib/stream';
import { extMove, type ExtMove } from '../lib/session';
import { changeClass, fmtChange, fmtCompact, fmtDate, fmtNum, fmtPct, fmtPrice, isNum, priceDecimals } from '../lib/format';
import {
  useSettings,
  WATCHLIST_DISPLAY_DEFAULTS,
  WL_COLUMN_IDS,
  type ExtFormat,
  type ExtLabel,
  type ExtMode,
  type NameDisplay,
  type SettingsState,
  type SparkSize,
  type WlColumnId,
} from '../store/settings';
import { Toggle } from './ui';

// ------------------------------------------------------------------ Sizes

/** Chart-preview sizes in px for the full list rows (phones, Watchlists page) and the denser desktop sidebar rows. */
export const SPARK_HEIGHTS: Record<SparkSize, { page: number; sidebar: number }> = {
  sm: { page: 20, sidebar: 16 },
  md: { page: 30, sidebar: 22 },
  lg: { page: 42, sidebar: 32 },
  xl: { page: 56, sidebar: 44 },
  xxl: { page: 72, sidebar: 56 },
};
export const SPARK_WIDTHS: Record<SparkSize, { page: number; sidebar: number }> = {
  sm: { page: 44, sidebar: 36 },
  md: { page: 64, sidebar: 56 },
  lg: { page: 88, sidebar: 76 },
  xl: { page: 120, sidebar: 100 },
  xxl: { page: 168, sidebar: 140 },
};
const SIZE_LABEL: Record<SparkSize, string> = { sm: 'S', md: 'M', lg: 'L', xl: 'XL', xxl: 'XXL' };

export function sparkSize(s: Pick<SettingsState, 'sparkWidth' | 'sparkHeight'>, page: boolean) {
  const k = page ? 'page' : 'sidebar';
  return { width: (SPARK_WIDTHS[s.sparkWidth] ?? SPARK_WIDTHS.md)[k], height: (SPARK_HEIGHTS[s.sparkHeight] ?? SPARK_HEIGHTS.md)[k] };
}

// ------------------------------------------------------------------ Columns

export interface ColumnDef {
  /** Name in the column picker. */
  label: string;
  /** Desktop grid header. */
  head: string;
  /** Grid track: minimum px and flex share. */
  min: number;
  fr: number;
  /** Sort value; undefined sorts last. */
  value: (q: LiveQuote) => number | undefined;
  /** Cell text and color class. */
  render: (q: LiveQuote, hint?: number) => { text: ReactNode; cls?: string; title?: string };
  /** Shown in the column picker. */
  hint?: string;
}

const relVol = (q: LiveQuote) => (isNum(q.volume) && isNum(q.avgVolume) && q.avgVolume > 0 ? q.volume / q.avgVolume : undefined);
const pctIn = (v: number | undefined, lo: number | undefined, hi: number | undefined) =>
  isNum(v) && isNum(lo) && isNum(hi) && hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : undefined;

export const COLUMNS: Record<WlColumnId, ColumnDef> = {
  last: { label: 'Last price', head: 'Last', min: 52, fr: 1, value: (q) => q.price, render: (q, h) => ({ text: fmtPrice(q.price, h) }) },
  change: { label: 'Change', head: 'Chg', min: 44, fr: 0.8, value: (q) => q.change, render: (q, h) => ({ text: fmtChange(q.change, h, q.price), cls: changeClass(q.change) }) },
  changePct: { label: 'Change %', head: 'Chg%', min: 48, fr: 0.8, value: (q) => q.changePercent, render: (q) => ({ text: fmtPct(q.changePercent), cls: changeClass(q.changePercent) }) },
  volume: { label: 'Volume', head: 'Vol', min: 44, fr: 0.8, value: (q) => q.volume, render: (q) => ({ text: fmtCompact(q.volume, 1), cls: 'text-muted' }) },
  avgVolume: { label: 'Avg volume (3M)', head: 'Avg vol', min: 48, fr: 0.8, value: (q) => q.avgVolume, render: (q) => ({ text: fmtCompact(q.avgVolume, 1), cls: 'text-muted' }) },
  relVolume: {
    label: 'Relative volume',
    head: 'Rel vol',
    hint: "Today's volume ÷ 3-month average",
    min: 44,
    fr: 0.6,
    value: relVol,
    render: (q) => {
      const r = relVol(q);
      return { text: isNum(r) ? `${r.toFixed(2)}×` : '—', cls: isNum(r) && r >= 2 ? 'text-accent font-medium' : 'text-muted' };
    },
  },
  marketCap: { label: 'Market cap', head: 'Mkt cap', min: 48, fr: 0.9, value: (q) => q.marketCap ?? q.netAssets, render: (q) => ({ text: fmtCompact(q.marketCap ?? q.netAssets), cls: 'text-muted' }) },
  pe: { label: 'P/E (TTM)', head: 'P/E', min: 40, fr: 0.6, value: (q) => q.pe, render: (q) => ({ text: fmtNum(q.pe, 1), cls: 'text-muted' }) },
  forwardPe: { label: 'Forward P/E', head: 'Fwd P/E', min: 44, fr: 0.6, value: (q) => q.forwardPe, render: (q) => ({ text: fmtNum(q.forwardPe, 1), cls: 'text-muted' }) },
  dividendYield: {
    label: 'Dividend yield',
    head: 'Yield',
    min: 44,
    fr: 0.6,
    value: (q) => q.dividendYield,
    render: (q) => ({ text: isNum(q.dividendYield) && q.dividendYield > 0 ? fmtPct(q.dividendYield, 2, false) : '—', cls: 'text-muted' }),
  },
  open: { label: 'Open', head: 'Open', min: 52, fr: 1, value: (q) => q.open, render: (q, h) => ({ text: fmtPrice(q.open, h), cls: 'text-muted' }) },
  high: { label: 'Day high', head: 'High', min: 52, fr: 1, value: (q) => q.high, render: (q, h) => ({ text: fmtPrice(q.high, h), cls: 'text-muted' }) },
  low: { label: 'Day low', head: 'Low', min: 52, fr: 1, value: (q) => q.low, render: (q, h) => ({ text: fmtPrice(q.low, h), cls: 'text-muted' }) },
  prevClose: { label: 'Previous close', head: 'Prev', min: 52, fr: 1, value: (q) => q.prevClose, render: (q, h) => ({ text: fmtPrice(q.prevClose, h), cls: 'text-muted' }) },
  dayRange: {
    label: 'Day range',
    head: 'Day range',
    hint: "Where the price sits between today's low and high",
    min: 56,
    fr: 1,
    value: (q) => pctIn(q.price, q.low, q.high),
    render: (q, h) => ({ text: <RangeBar pos={pctIn(q.price, q.low, q.high)} />, title: `${fmtPrice(q.low, h)} – ${fmtPrice(q.high, h)}` }),
  },
  fiftyTwoWeekHigh: { label: '52-week high', head: '52W hi', min: 52, fr: 1, value: (q) => q.fiftyTwoWeekHigh, render: (q, h) => ({ text: fmtPrice(q.fiftyTwoWeekHigh, h), cls: 'text-muted' }) },
  fiftyTwoWeekLow: { label: '52-week low', head: '52W lo', min: 52, fr: 1, value: (q) => q.fiftyTwoWeekLow, render: (q, h) => ({ text: fmtPrice(q.fiftyTwoWeekLow, h), cls: 'text-muted' }) },
  fiftyTwoWeekChangePercent: {
    label: '52-week change',
    head: '52W %',
    min: 48,
    fr: 0.8,
    value: (q) => q.fiftyTwoWeekChangePercent,
    render: (q) => ({ text: fmtPct(q.fiftyTwoWeekChangePercent), cls: changeClass(q.fiftyTwoWeekChangePercent) }),
  },
  earnings: {
    label: 'Earnings date',
    head: 'Earnings',
    hint: 'Next report; dimmed once it has passed',
    min: 52,
    fr: 0.8,
    value: (q) => (q.earningsTimestamp && q.earningsTimestamp > Date.now() - 86400_000 ? q.earningsTimestamp : undefined),
    render: (q) => {
      const t = q.earningsTimestamp;
      if (!t) return { text: '—', cls: 'text-muted' };
      const days = Math.ceil((t - Date.now()) / 86400_000);
      return { text: fmtDate(t, { month: 'short', day: 'numeric' }), cls: days < -1 ? 'text-muted/60' : days <= 7 ? 'text-accent font-medium' : 'text-muted', title: fmtDate(t) };
    },
  },
};

/** The stored column list, cleaned of unknown or repeated ids (a synced value may come from another version). */
export function cleanColumns(cols: unknown): WlColumnId[] {
  if (!Array.isArray(cols)) return [...WATCHLIST_DISPLAY_DEFAULTS.wlColumns];
  return cols.filter((c, i): c is WlColumnId => (WL_COLUMN_IDS as readonly string[]).includes(c) && cols.indexOf(c) === i);
}

/** Price and change are always on list rows, so only the other columns show there, as small labelled stats. */
export const PAGE_FIXED: WlColumnId[] = ['last', 'change', 'changePct'];

function RangeBar({ pos }: { pos?: number }) {
  if (pos === undefined) return <span className="text-muted">—</span>;
  return (
    <span className="relative ml-auto block h-1 w-full max-w-[64px] rounded-full bg-line">
      <span
        className="absolute top-1/2 h-2.5 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-sm"
        style={{ left: `${pos * 100}%`, background: pos >= 0.5 ? 'var(--sv-up)' : 'var(--sv-down)' }}
      />
    </span>
  );
}

// ------------------------------------------------------------------ Extended hours

/** What the change badge on list rows shows. */
export type BadgeValue = SettingsState['watchlistDisplay'];

/** Market cap, or net assets for a fund. */
export const capOf = (q: LiveQuote | undefined) => q?.marketCap ?? q?.netAssets;

export interface ExtQuote extends ExtMove {
  /** Market cap (or net assets) at the extended-hours price. */
  cap?: number;
}

/** The extended-hours move to show beside a quote's regular-session figures, if any, given the display settings. */
export function extInfo(q: LiveQuote | undefined, mode: ExtMode, afterClose: boolean): ExtQuote | null {
  const m = mode === 'off' || !q ? null : extMove(q);
  if (!m || !q) return null;
  // Without the after-close setting, only while its session is running.
  const running = m.session === 'overnight' || q.marketState === (m.session === 'pre' ? 'PRE' : 'POST');
  if (!afterClose && !running) return null;
  const cap = capOf(q);
  return { ...m, cap: cap && q.price ? (cap * m.price) / q.price : undefined };
}

const SESSION_NAMES: Record<ExtMove['session'], { short: string; full: string }> = {
  pre: { short: 'Pre', full: 'Pre-market' },
  post: { short: 'Post', full: 'After hours' },
  overnight: { short: 'Night', full: 'Overnight' },
};

export function ExtTag({ session, label }: { session: ExtMove['session']; label: ExtLabel }) {
  if (label === 'none') return null;
  if (label === 'icon')
    return (
      <span className="inline-flex shrink-0 text-muted" title={SESSION_NAMES[session].full}>
        {session === 'pre' ? <Sunrise size={11} /> : <Moon size={11} />}
      </span>
    );
  return <span className="shrink-0 text-muted">{SESSION_NAMES[session].short}</span>;
}

/**
 * The values for one extended-hours move: [first, second?] by format. `badge` is what the row's change badge shows:
 * the move is then given the same way, last, whichever of % and Chg the format names. The desktop sidebar has no badge.
 */
export function extParts(e: ExtQuote, format: ExtFormat, hint?: number, badge?: BadgeValue): { text: string; cls: string }[] {
  const pct = { text: fmtPct(e.pct), cls: changeClass(e.pct) };
  const chg = { text: fmtChange(e.change, hint, e.price), cls: changeClass(e.change ?? e.pct) };
  const price = { text: fmtPrice(e.price, hint), cls: '' };
  if (badge && format !== 'price') {
    const cap = { text: e.cap ? fmtCompact(e.cap) : '—', cls: 'text-muted' };
    const same = badge === 'change' ? chg : badge === 'marketCap' ? cap : pct;
    if (format === 'pricePct') return [price, same];
    return format === 'changePct' ? [badge === 'percent' ? chg : pct, same] : [same];
  }
  switch (format) {
    case 'pct':
      return [pct];
    case 'change':
      return [chg];
    case 'changePct':
      return [chg, pct];
    case 'price':
      return [{ ...price, cls: changeClass(e.pct) }];
    default:
      return [price, pct];
  }
}

/**
 * One extended-hours move. `inline` puts everything on one line; `stack` puts the label and first value on
 * one line and the second value under it (for a column).
 */
export function ExtValue({ e, format, badge, label, hint, layout, className = '' }: { e: ExtQuote; format: ExtFormat; badge?: BadgeValue; label: ExtLabel; hint?: number; layout: 'inline' | 'stack'; className?: string }) {
  const [a, b] = extParts(e, format, hint, badge);
  if (layout === 'inline')
    return (
      <span className={`tabular inline-flex min-w-0 items-center gap-1 truncate ${className}`}>
        <ExtTag session={e.session} label={label} />
        <span className={a.cls}>{a.text}</span>
        {b && <span className={b.cls}>{b.text}</span>}
      </span>
    );
  return (
    <span className={`tabular flex min-w-0 flex-col items-end leading-tight ${className}`}>
      <span className="flex max-w-full items-center gap-1 truncate">
        <ExtTag session={e.session} label={label} />
        <span className={a.cls}>{a.text}</span>
      </span>
      {b && <span className={`max-w-full truncate ${b.cls}`}>{b.text}</span>}
    </span>
  );
}

// ------------------------------------------------------------------ Equal widths across a list

/** The widest figures on a list's rows, as stand-in text. Every row reserves this room, so the chart previews line up. */
export interface RowWidths {
  price: string;
  /** Null while no symbol in the list has an extended-hours quote. */
  ext: { session: ExtMove['session']; values: string[] } | null;
}

// Tabular digits are all one width, so 0 stands for any of them; + is at least as wide as -, and M as K, B and T.
const standIn = (s: string) => s.replace(/\d/g, '0').replace(/^-/, '+').replace(/[KBT]$/, 'M');
/** Rough text width: a digit or sign counts about double a comma or point. */
const roughWidth = (s: string) => s.length * 2 - (s.match(/[.,]/g)?.length ?? 0);

/** One quote's part in RowWidths. */
export function quoteWidths(q: LiveQuote, mode: ExtMode, format: ExtFormat, afterClose: boolean, badge?: BadgeValue): RowWidths {
  const e = extInfo(q, mode, afterClose);
  return {
    price: standIn(fmtPrice(q.price, q.priceHint)),
    ext: e && { session: e.session, values: extParts(e, format, q.priceHint, badge).map((x) => standIn(x.text)) },
  };
}

/** The widest of each figure on its own: the widest price and the widest % may be different symbols'. */
export function widestOf(all: Iterable<RowWidths>): RowWidths {
  const wider = (a: string, b: string | undefined) => (b === undefined || roughWidth(a) > roughWidth(b) ? a : b);
  const out: RowWidths = { price: '', ext: null };
  for (const { price, ext } of all) {
    out.price = wider(price, out.price);
    if (!ext) continue;
    const cur = out.ext;
    const longer = cur && SESSION_NAMES[cur.session].short.length >= SESSION_NAMES[ext.session].short.length;
    out.ext = { session: longer ? cur.session : ext.session, values: ext.values.map((v, i) => wider(v, cur?.values[i])) };
  }
  return out;
}

/** Stand-in for the list's widest extended-hours quote, as wide as ExtValue draws it (inline, or stacked on two lines). */
export function ExtSizer({ ext, label, stack, className = '' }: { ext: NonNullable<RowWidths['ext']>; label: ExtLabel; stack?: boolean; className?: string }) {
  if (stack && ext.values.length > 1)
    return (
      <>
        <ExtSizer ext={{ ...ext, values: ext.values.slice(0, 1) }} label={label} className={className} />
        <ExtSizer ext={{ ...ext, values: ext.values.slice(1) }} label="none" className={className} />
      </>
    );
  return (
    <span className={`tabular inline-flex min-w-0 items-center gap-1 truncate ${className}`}>
      <ExtTag session={ext.session} label={label} />
      {ext.values.map((t, i) => (
        <span key={i}>{t}</span>
      ))}
    </span>
  );
}

/** Formats that show two values (and so can go on one line or two). */
export const twoValues = (f: ExtFormat) => f === 'pricePct' || f === 'changePct';

/** The extended-hours column's size: wider when two values share one line. */
export function extColumn(format: ExtFormat, lines: 'one' | 'two') {
  const wide = lines === 'one' && twoValues(format);
  return { head: 'Ext', min: wide ? 100 : 60, fr: wide ? 1.4 : 0.9, page: wide ? 112 : 64 };
}

// ------------------------------------------------------------------ Symbol label

/** Indices display by name already ("S&P 500" / "S&P 500 INDEX"): don't repeat it. */
const same = (a: string, b: string) => {
  const x = a.toLowerCase(),
    y = b.toLowerCase();
  return x.startsWith(y) || y.startsWith(x);
};

export function symbolLines(mode: NameDisplay, ticker: string, name: string | undefined): { primary: string; secondary?: string } {
  switch (mode) {
    case 'ticker':
      return { primary: ticker };
    case 'name':
      return { primary: name || ticker };
    case 'nameFirst':
      return { primary: name || ticker, secondary: name && !same(name, ticker) ? ticker : undefined };
    default:
      return { primary: ticker, secondary: name && !same(name, ticker) ? name : undefined };
  }
}

// ------------------------------------------------------------------ Options panel

function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, ReactNode][]; onChange: (v: T) => void }) {
  return (
    <span className="flex flex-wrap justify-end gap-1">
      {options.map(([v, text]) => (
        <button key={v} className={`chip !px-2.5 ${value === v ? 'active' : ''}`} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </span>
  );
}

/** Custom fixed-scale percentage; commits on blur or Enter, empty or 0 means Auto. */
function SparkMoveInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(value > 0 ? String(value) : '');
  useEffect(() => setText(value > 0 ? String(value) : ''), [value]);
  const commit = () => {
    const n = Number(text);
    const v = Number.isFinite(n) && n > 0 ? Math.min(100, Math.round(n * 100) / 100) : 0;
    if (v !== value) onChange(v);
    else setText(v > 0 ? String(v) : '');
  };
  return (
    <span className="flex items-center gap-0.5 text-xs text-muted">
      <input
        className="input w-14 !px-1.5 !py-0.5 text-right text-sm"
        inputMode="decimal"
        placeholder="Custom"
        aria-label="Custom scale in percent"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
      />
      %
    </span>
  );
}

function Row({ label, hint, children, disabled }: { label: ReactNode; hint?: ReactNode; children: ReactNode; disabled?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 py-1.5 ${disabled ? 'pointer-events-none opacity-40' : ''}`}>
      <span className="min-w-0">
        <span className="block">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      {children}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-b border-line px-4 py-3 last:border-b-0">
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</div>
      {children}
    </div>
  );
}

const NAME_OPTIONS: [NameDisplay, string][] = [
  ['both', 'Ticker + name'],
  ['nameFirst', 'Name + ticker'],
  ['ticker', 'Ticker'],
  ['name', 'Name'],
];

/**
 * Every watchlist display setting. `scope` picks which symbol-label setting to show: the one for the view
 * the panel was opened from, or both (Settings page).
 */
export function WatchlistDisplayOptions({ scope }: { scope: 'page' | 'sidebar' | 'all' }) {
  const s = useSettings();
  const cols = cleanColumns(s.wlColumns);
  const setCols = (c: WlColumnId[]) => s.set({ wlColumns: c });
  const sizes = (Object.keys(SIZE_LABEL) as SparkSize[]).map((k) => [k, SIZE_LABEL[k]] as [SparkSize, string]);
  const ext = s.extMode !== 'off';
  const pageish = scope !== 'sidebar';
  const off = WL_COLUMN_IDS.filter((c) => !cols.includes(c));

  return (
    <div className="text-sm">
      <Section title="Symbol">
        {scope !== 'sidebar' && (
          <Row label={scope === 'all' ? 'Label (list view & phones)' : 'Label'}>
            <Seg value={s.nameDisplay} options={NAME_OPTIONS} onChange={(v) => s.set({ nameDisplay: v })} />
          </Row>
        )}
        {scope !== 'page' && (
          <Row label={scope === 'all' ? 'Label (desktop sidebar)' : 'Label'}>
            <Seg value={s.sidebarNameDisplay} options={NAME_OPTIONS} onChange={(v) => s.set({ sidebarNameDisplay: v })} />
          </Row>
        )}
        <Toggle label="Logos" checked={s.wlLogos} onChange={(v) => s.set({ wlLogos: v })} />
      </Section>

      <Section title="Chart preview">
        <Toggle label="Show chart preview" checked={s.showSparklines} onChange={(v) => s.set({ showSparklines: v })} />
        <div className={s.showSparklines ? '' : 'pointer-events-none opacity-40'}>
          <Row label="Range">
            <Seg value={s.sparkRange} options={[['1d', '1D'], ['5d', '5D'], ['1mo', '1M']]} onChange={(v) => s.set({ sparkRange: v })} />
          </Row>
          <Row label="Width">
            <Seg value={s.sparkWidth} options={sizes} onChange={(v) => s.set({ sparkWidth: v })} />
          </Row>
          <Row label="Height">
            <Seg value={s.sparkHeight} options={sizes} onChange={(v) => s.set({ sparkHeight: v })} />
          </Row>
          <Row label="Style">
            <Seg value={s.sparkStyle} options={[['area', 'Area'], ['line', 'Line']]} onChange={(v) => s.set({ sparkStyle: v })} />
          </Row>
          <Row
            label="Scale"
            hint={s.sparkMaxMove > 0 ? `Every chart is ${s.sparkMaxMove}% tall and slides to fit the move; bigger moves pin to the edge with a marker` : 'Each chart fits its own movement'}
          >
            <span className="flex flex-wrap items-center justify-end gap-1">
              <Seg
                value={String(s.sparkMaxMove)}
                options={(['0', '1', '2', '3', '5', '10'] as const).map((v) => [v, v === '0' ? 'Auto' : `${v}%`] as [string, string])}
                onChange={(v) => s.set({ sparkMaxMove: Number(v) })}
              />
              <SparkMoveInput value={s.sparkMaxMove} onChange={(v) => s.set({ sparkMaxMove: v })} />
            </span>
          </Row>
          <Toggle label={s.sparkRange === '1d' ? 'Previous-close line' : 'Starting-price line'} checked={s.sparkBaseline} onChange={(v) => s.set({ sparkBaseline: v })} />
        </div>
      </Section>

      <Section title="Extended-hours quote">
        <div className="mb-1 text-xs text-muted">The pre-market, after-hours or overnight price, shown apart from the closing quote.</div>
        <Row
          label="Position"
          hint={
            s.extMode === 'column'
              ? 'In its own column, sortable'
              : s.extMode === 'inline'
                ? scope === 'page'
                  ? 'One line under the change'
                  : scope === 'sidebar'
                    ? 'One line under the symbol'
                    : 'One line under the change (desktop sidebar: under the symbol)'
                : undefined
          }
        >
          <Seg
            value={s.extMode}
            options={[
              ['off', 'Off'],
              ['inline', 'Below'],
              ['column', 'Beside'],
            ]}
            onChange={(v) => s.set({ extMode: v })}
          />
        </Row>
        <Row label="Values" hint={pageish ? 'On list rows, % and Chg follow what the change shows' : undefined} disabled={!ext}>
          <Seg
            value={s.extFormat}
            options={[
              ['pricePct', 'Price & %'],
              ['changePct', 'Chg & %'],
              ['pct', '%'],
              ['change', 'Chg'],
              ['price', 'Price'],
            ]}
            onChange={(v) => s.set({ extFormat: v })}
          />
        </Row>
        <Row
          label="Column layout"
          hint={s.extMode !== 'column' ? 'For the Beside position' : !twoValues(s.extFormat) ? 'For two values (price & %, chg & %)' : undefined}
          disabled={s.extMode !== 'column' || !twoValues(s.extFormat)}
        >
          <Seg
            value={s.extLines}
            options={[
              ['one', 'One line'],
              ['two', 'Two lines'],
            ]}
            onChange={(v) => s.set({ extLines: v })}
          />
        </Row>
        <Row label="Session label" disabled={!ext}>
          <Seg
            value={s.extLabel}
            options={[
              ['text', 'Pre / Post'],
              [
                'icon',
                <span key="i" className="flex items-center gap-1">
                  <Sunrise size={12} /> <Moon size={11} />
                </span>,
              ],
              ['none', 'None'],
            ]}
            onChange={(v) => s.set({ extLabel: v })}
          />
        </Row>
        <div className={ext ? '' : 'pointer-events-none opacity-40'}>
          <Toggle label="Keep showing after the session ends (overnight, weekends)" checked={s.extAfterClose} onChange={(v) => s.set({ extAfterClose: v })} />
        </div>
      </Section>

      <Section title="Columns">
        {pageish && (
          <div className="mb-1.5 text-xs text-muted">
            {scope === 'all' ? 'List rows and phones always show price and change; other columns appear on each row as small stats.' : 'Price and change are always shown; other columns appear on each row as small stats.'}
          </div>
        )}
        <div className="overflow-hidden rounded-md border border-line">
          {cols.map((c, i) => (
            <div key={c} className="flex items-center gap-2 border-b border-line px-2.5 py-1 last:border-b-0">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-0.5">
                <input type="checkbox" className="accent-[var(--sv-accent)]" checked onChange={() => setCols(cols.filter((x) => x !== c))} aria-label={`Hide ${COLUMNS[c].label}`} />
                <span className="min-w-0 flex-1 truncate" title={COLUMNS[c].hint}>
                  {COLUMNS[c].label}
                  {scope === 'page' && PAGE_FIXED.includes(c) && <span className="ml-1.5 text-xs text-muted">(always shown here)</span>}
                </span>
              </label>
              <button
                className="icon-btn h-7 min-w-7 text-muted disabled:opacity-30"
                disabled={i === 0}
                title="Move up"
                onClick={() => setCols(cols.map((x, j) => (j === i - 1 ? c : j === i ? cols[i - 1] : x)))}
              >
                <ArrowUp size={14} />
              </button>
              <button
                className="icon-btn h-7 min-w-7 text-muted disabled:opacity-30"
                disabled={i === cols.length - 1}
                title="Move down"
                onClick={() => setCols(cols.map((x, j) => (j === i + 1 ? c : j === i ? cols[i + 1] : x)))}
              >
                <ArrowDown size={14} />
              </button>
            </div>
          ))}
          {off.map((c) => (
            <label key={c} className="flex cursor-pointer items-center gap-2 border-b border-line px-2.5 py-1.5 text-muted last:border-b-0 hover:bg-hover">
              <input type="checkbox" className="accent-[var(--sv-accent)]" checked={false} onChange={() => setCols([...cols, c])} />
              <span className="flex-1">{COLUMNS[c].label}</span>
              {COLUMNS[c].hint && <span className="hidden text-xs sm:inline">{COLUMNS[c].hint}</span>}
            </label>
          ))}
        </div>
      </Section>

      <Section title="Rows">
        <div className={s.showSparklines ? 'pointer-events-none opacity-40' : ''}>
          <Toggle label={s.showSparklines ? 'Compact rows (hide the chart preview to use)' : 'Compact rows'} checked={s.compactRows} onChange={(v) => s.set({ compactRows: v })} />
        </div>
        <Toggle label="Flash price on each tick" checked={s.wlFlash} onChange={(v) => s.set({ wlFlash: v })} />
        <Toggle label="Color the price by the day's move" checked={s.wlColorPrice} onChange={(v) => s.set({ wlColorPrice: v })} />
        {pageish && (
          <>
            <Row label="Change shows" hint="Tap the change on a row to cycle; the extended-hours quote follows">
              <Seg
                value={s.watchlistDisplay}
                options={[
                  ['percent', '%'],
                  ['change', 'Chg'],
                  ['marketCap', 'Mkt cap'],
                ]}
                onChange={(v) => s.set({ watchlistDisplay: v })}
              />
            </Row>
            <Row label="Change style">
              <Seg
                value={s.wlBadgeStyle}
                options={[
                  ['badge', 'Filled'],
                  ['text', 'Text'],
                ]}
                onChange={(v) => s.set({ wlBadgeStyle: v })}
              />
            </Row>
          </>
        )}
      </Section>
    </div>
  );
}

export function resetWatchlistDisplay() {
  useSettings.getState().set({ ...WATCHLIST_DISPLAY_DEFAULTS, wlColumns: [...WATCHLIST_DISPLAY_DEFAULTS.wlColumns] });
}
