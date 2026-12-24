import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowDownToLine,
  ArrowDownUp,
  ArrowUpToLine,
  ShoppingCart,
  Bell,
  CandlestickChart,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  Flag,
  GripVertical,
  Info,
  LineChart,
  ListPlus,
  MinusCircle,
  Moon,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Rows3,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useQuoteStore, useSubscribe, visibleRef, type LiveQuote } from '../lib/stream';
import { changeClass, displaySymbol, downloadFile, fmtCompact, fmtPct, fmtPrice, fmtChange } from '../lib/format';
import { FLAG_COLORS, MATCH_HEADER, PIN_HEADER, isSection, sectionName, useActiveList, useWatchlists, exportListText } from '../store/watchlists';
import { useDynamicRefresh } from '../lib/dynamicLists';
import { openDynamicListDialog } from './DynamicListDialog';
import { useSettings, type ExtFormat, type ExtLabel, type ExtMode, type NameDisplay, type WlColumnId } from '../store/settings';
import { SymbolLogo } from './SymbolLogo';
import { Sparkline } from './Sparkline';
import { Menu, Modal, confirmDialog, focusOnMount, promptText, useMenu, toast, useToasts, type MenuItem } from './ui';
import {
  COLUMNS,
  extColumn,
  ExtValue,
  PAGE_FIXED,
  WatchlistDisplayOptions,
  cleanColumns,
  extInfo,
  ExtSizer,
  quoteWidths,
  resetWatchlistDisplay,
  sparkSize,
  symbolLines,
  twoValues,
  widestOf,
  type RowWidths,
} from './watchlistDisplay';
import { openSymbolSearch } from './SymbolSearch';
import { useIsMobile, useScrollMemory } from '../hooks/common';
import { openAlertDialog } from './AlertDialog';
import { openOrderTicket } from './OrderTicket';
import { symbolName } from '../lib/symbols';

type SortKey = 'symbol' | 'ext' | WlColumnId;
/** A desktop grid column: a data column or the extended-hours quote's column. */
type GridCol = WlColumnId | 'ext';

/** Everything a row needs to know about how to draw itself (one stable object, so rows stay memoized). */
interface RowView {
  /** Data columns: the grid on desktop; on list rows, the extra stats beside price and change. */
  cols: GridCol[];
  ext: { mode: ExtMode; format: ExtFormat; label: ExtLabel; lines: 'one' | 'two'; afterClose: boolean };
  names: NameDisplay;
  logos: boolean;
  flash: boolean;
  colorPrice: boolean;
  badgeStyle: 'badge' | 'text';
  badge: 'change' | 'percent' | 'marketCap';
  spark: { range: string; width: number; height: number; fill: boolean; baseline: boolean; maxMove: number } | null;
  compact: boolean;
  /** List rows: the widest figures in the list, which every row makes room for. */
  widths: RowWidths | null;
  grid?: CSSProperties;
}

/** Sort value for a symbol under a sort key; undefined means missing (always sorts last). */
function sortValue(key: SortKey, s: string, q: LiveQuote | undefined, ext: RowView['ext']): number | string | undefined {
  if (key === 'symbol') return s;
  if (!q) return undefined;
  if (key === 'ext') return extInfo(q, ext.mode === 'off' ? 'column' : ext.mode, ext.afterClose)?.pct;
  return COLUMNS[key]?.value(q);
}

const BADGE_NAMES: Record<RowView['badge'], string> = { percent: '% change', change: 'change', marketCap: 'market cap' };

/** Market cap, or net assets for a fund; indices and crypto pairs without either show a dash, never a stray %. */
function capText(q: LiveQuote | undefined): string {
  const cap = q?.marketCap ?? q?.netAssets;
  return cap ? fmtCompact(cap) : '—';
}

function compareSortVal(a: number | string | undefined, b: number | string | undefined, dir: 1 | -1): number {
  const ma = a === undefined || (typeof a === 'number' && !Number.isFinite(a));
  const mb = b === undefined || (typeof b === 'number' && !Number.isFinite(b));
  if (ma || mb) return ma === mb ? 0 : ma ? 1 : -1;
  return (a! > b! ? 1 : a! < b! ? -1 : 0) * dir;
}

/** Desktop grid tracks: symbol, preview, then each column; with the minimum width before it scrolls sideways. */
function gridLayout(cols: GridCol[], spark: number | null, wideName: boolean, ext: RowView['ext']): { style: CSSProperties; minWidth: number } {
  const sym = wideName ? [88, 1.8] : [64, 1.4];
  const parts = [`minmax(${sym[0]}px,${sym[1]}fr)`];
  let min = sym[0];
  if (spark) {
    parts.push(`${spark}px`);
    min += spark;
  }
  for (const c of cols) {
    const d = c === 'ext' ? extColumn(ext.format, ext.lines) : COLUMNS[c];
    parts.push(`minmax(${d.min}px,${d.fr}fr)`);
    min += d.min;
  }
  return { style: { gridTemplateColumns: parts.join(' ') }, minWidth: min + 8 * (parts.length - 1) + 24 };
}

export interface WatchlistProps {
  variant?: 'sidebar' | 'page';
  activeSymbol?: string;
  onOpen: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
  /** Optional content rendered at the top of the scrollable list (e.g. mobile MarketStrip so it scrolls away cleanly). */
  topSlot?: ReactNode;
  /** Extra header actions (mobile page: search, alerts). When set on phones the header also pads for the safe area. */
  headerRight?: ReactNode;
}

export function Watchlist({ variant = 'sidebar', activeSymbol, onOpen, onOpenChart, topSlot, headerRight }: WatchlistProps) {
  const mobile = useIsMobile();
  const list = useActiveList();
  const rowsRef = useScrollMemory<HTMLDivElement>(`wl:${variant}:${list.id}`);
  const wl = useWatchlists();
  const settings = useSettings();
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const [editing, setEditing] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [flagFilter, setFlagFilter] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const listMenu = useMenu();
  const rowMenu = useMenu<{ symbol: string; index: number }>();
  const sectionMenu = useMenu<{ index: number }>();
  const fileRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const [displayOpen, setDisplayOpen] = useState(false);

  const symbols = useMemo(() => list.items.filter((i) => !isSection(i)), [list.items]);
  useSubscribe(symbols);
  const dyn = list.dynamic;
  const dynStatus = useDynamicRefresh(list);
  /** The two built-in headers of a dynamic list can't be renamed, removed or dragged. */
  const fixedSection = (item: string) => !!dyn && (item === PIN_HEADER || item === MATCH_HEADER);
  const quotes = useQuoteStore((s) => (sort || filterText ? s.quotes : null));
  const page = variant === 'page' || mobile;
  const activeFlags = useMemo(() => FLAG_COLORS.filter((c) => symbols.some((s) => wl.flags[s] === c)), [symbols, wl.flags]);

  // How rows are drawn, from the display settings.
  const allCols = cleanColumns(settings.wlColumns);
  const colsKey = allCols.join(',');
  const extCfg = useMemo(
    () => ({ mode: settings.extMode, format: settings.extFormat, label: settings.extLabel, lines: settings.extLines ?? 'two', afterClose: settings.extAfterClose }),
    [settings.extMode, settings.extFormat, settings.extLabel, settings.extLines, settings.extAfterClose],
  );
  const names = page ? settings.nameDisplay : settings.sidebarNameDisplay;
  // Compact rows only apply with the previews hidden: a preview needs the row height.
  const compactRows = settings.compactRows && !settings.showSparklines;
  const spark = sparkSize(settings, page);
  // Quotes are replaced, never changed in place, so each one is only measured once.
  const measured = useMemo(() => new WeakMap<LiveQuote, RowWidths>(), [extCfg]);
  const widthsKey = useQuoteStore((s) => {
    if (!page) return '';
    const all: RowWidths[] = [];
    for (const sym of symbols) {
      const q = s.quotes[sym] as LiveQuote | undefined;
      if (!q) continue;
      let w = measured.get(q);
      if (!w) measured.set(q, (w = quoteWidths(q, extCfg.mode, extCfg.format, extCfg.afterClose)));
      all.push(w);
    }
    return JSON.stringify(widestOf(all));
  });
  const { view, gridMinWidth } = useMemo(() => {
    const base = colsKey ? (colsKey.split(',') as WlColumnId[]) : [];
    const cols: GridCol[] = page ? base.filter((c) => !PAGE_FIXED.includes(c)) : [...base];
    // The extended-hours column sits after the change columns, or at the end.
    if (extCfg.mode === 'column') {
      const after = Math.max(cols.indexOf('changePct'), cols.indexOf('change'), cols.indexOf('last'));
      cols.splice(after >= 0 ? after + 1 : page ? 0 : cols.length, 0, 'ext');
    }
    const grid = page ? null : gridLayout(cols, settings.showSparklines ? spark.width : null, names !== 'ticker', extCfg);
    const v: RowView = {
      cols,
      ext: extCfg,
      names,
      logos: settings.wlLogos,
      flash: settings.wlFlash,
      colorPrice: settings.wlColorPrice,
      badgeStyle: settings.wlBadgeStyle,
      badge: settings.watchlistDisplay,
      spark: settings.showSparklines ? { range: settings.sparkRange, width: spark.width, height: spark.height, fill: settings.sparkStyle !== 'line', baseline: settings.sparkBaseline, maxMove: settings.sparkMaxMove } : null,
      compact: compactRows,
      widths: widthsKey ? JSON.parse(widthsKey) : null,
      grid: grid?.style,
    };
    return { view: v, gridMinWidth: grid?.minWidth ?? 0 };
  }, [
    colsKey,
    page,
    extCfg,
    names,
    compactRows,
    widthsKey,
    spark.width,
    spark.height,
    settings.showSparklines,
    settings.sparkRange,
    settings.sparkStyle,
    settings.sparkBaseline,
    settings.sparkMaxMove,
    settings.wlLogos,
    settings.wlFlash,
    settings.wlColorPrice,
    settings.wlBadgeStyle,
    settings.watchlistDisplay,
  ]);

  // Build displayed rows with sections, collapsing, filtering and (view-only) sorting.
  const rows = useMemo(() => {
    const out: { item: string; index: number }[] = [];
    let chunk: { item: string; index: number }[] = [];
    let currentSection: string | null = null;
    const qText = filterText.trim().toLowerCase();
    const matches = (sym: string) => {
      if (flagFilter && wl.flags[sym] !== flagFilter) return false;
      if (!qText) return true;
      const q = quotes?.[sym];
      const disp = displaySymbol(sym).toLowerCase();
      const known = symbolName(sym)?.toLowerCase() ?? '';
      return (
        sym.toLowerCase().includes(qText) ||
        disp.includes(qText) ||
        known.includes(qText) ||
        (q?.name?.toLowerCase().includes(qText) ?? false) ||
        (q?.shortName?.toLowerCase().includes(qText) ?? false)
      );
    };
    const val = (s: string) => (sort ? sortValue(sort.key, s, quotes?.[s], extCfg) : 0);
    const flush = () => {
      if (qText || flagFilter) chunk = chunk.filter((x) => matches(x.item));
      if (sort) chunk.sort((a, b) => compareSortVal(val(a.item), val(b.item), sort.dir));
      if (!currentSection || !collapsed.has(currentSection) || qText || flagFilter) out.push(...chunk);
      chunk = [];
    };
    list.items.forEach((item, index) => {
      if (isSection(item)) {
        flush();
        currentSection = item;
        if (!qText && !flagFilter) out.push({ item, index });
      } else chunk.push({ item, index });
    });
    flush();
    return out;
  }, [list.items, sort, quotes, collapsed, filterText, flagFilter, wl.flags, extCfg]);

  // Keyboard: delete removes selected, arrows move selection (desktop).
  useEffect(() => {
    if (page) return;
    const fn = (e: KeyboardEvent) => {
      if (!selected || (e.target as HTMLElement | null)?.closest?.('input,textarea')) return;
      const idx = rows.findIndex((r) => r.item === selected);
      if (e.key === 'Delete' || e.key === 'Backspace') {
        wl.removeSymbol(selected);
        setSelected(null);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const step = e.key === 'ArrowDown' ? 1 : -1;
        for (let i = idx + step; i >= 0 && i < rows.length; i += step) {
          if (!isSection(rows[i].item)) {
            setSelected(rows[i].item);
            onOpen(rows[i].item);
            e.preventDefault();
            break;
          }
        }
      }
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [selected, rows, page, wl, onOpen]);

  const toggleSort = (key: SortKey) =>
    setSort((s) => (!s || s.key !== key ? { key, dir: key === 'symbol' ? 1 : -1 } : s.dir === -1 && key !== 'symbol' ? { key, dir: 1 } : s.dir === 1 && key === 'symbol' ? { key, dir: -1 } : null));

  const applySortPermanently = () => {
    if (!sort) return;
    const qs = useQuoteStore.getState().quotes;
    const v = (s: string) => sortValue(sort.key, s, qs[s], extCfg);
    wl.sortList((a, b) => compareSortVal(v(a), v(b), sort.dir));
    setSort(null);
  };

  const addSymbols = () => openSymbolSearch({ title: dyn ? `Pin to ${list.name}` : `Add to ${list.name}`, addMode: true });

  const compactHeader = mobile && page;
  const listItems: MenuItem[] = [
    ...(compactHeader ? [{ label: editing ? 'Done editing' : 'Edit list (reorder, remove)', icon: <Edit3 size={16} />, onClick: () => setEditing((v) => !v) }, { divider: true }] : []),
    { header: true, label: 'Watchlists' },
    ...wl.lists.map((l) => ({
      label: l.name,
      icon: l.dynamic ? <Zap size={14} /> : undefined,
      checked: l.id === list.id,
      right: String(l.items.filter((i) => !isSection(i)).length),
      onClick: () => wl.setActive(l.id),
    })),
    { divider: true },
    { label: 'Create new list', icon: <ListPlus size={16} />, onClick: async () => { const n = await promptText('New watchlist name', 'Watchlist'); if (n) wl.createList(n); } },
    { label: 'New dynamic list…', icon: <Zap size={16} />, onClick: () => openDynamicListDialog() },
    { label: 'Rename', icon: <Pencil size={16} />, onClick: async () => { const n = await promptText('Rename watchlist', list.name); if (n) wl.renameList(list.id, n); } },
    { label: 'Make a copy', icon: <Copy size={16} />, onClick: () => wl.duplicateList(list.id) },
    ...(dyn
      ? [
          { label: 'Edit filters…', icon: <SlidersHorizontal size={16} />, onClick: () => openDynamicListDialog({ listId: list.id }) },
          { label: 'Refresh matches', icon: <RefreshCw size={16} />, onClick: dynStatus.refresh },
          {
            label: 'Convert to regular list',
            icon: <ListPlus size={16} />,
            onClick: async () => {
              if (await confirmDialog(`Turn "${list.name}" into a regular list? It keeps its current symbols and stops updating.`)) wl.freezeList(list.id);
            },
          },
        ]
      : [{ label: 'Add section', icon: <Rows3 size={16} />, onClick: async () => { const n = await promptText('Section name'); if (n) wl.addSection(n); } }]),
    { divider: true },
    { label: 'Display options…', icon: <SlidersHorizontal size={16} />, onClick: () => setDisplayOpen(true) },
    { label: 'Show chart preview', checked: settings.showSparklines, icon: <LineChart size={16} />, onClick: () => settings.set({ showSparklines: !settings.showSparklines }) },
    {
      label: 'Extended-hours quote',
      icon: <Moon size={16} />,
      right: { off: 'Off', inline: 'Below', column: 'Beside' }[settings.extMode],
      onClick: () => settings.set({ extMode: settings.extMode === 'off' ? 'inline' : settings.extMode === 'inline' ? 'column' : 'off' }),
    },
    { divider: true },
    ...(sort && !dyn ? [{ label: 'Apply current sort to list', icon: <ArrowDownUp size={16} />, onClick: applySortPermanently }] : []),
    ...(!dyn ? [{ label: 'Sort A→Z', icon: <ArrowDownUp size={16} />, onClick: () => wl.sortList((a, b) => a.localeCompare(b)) }] : []),
    { label: 'Import list…', icon: <Upload size={16} />, onClick: () => fileRef.current?.click() },
    { label: 'Export list', icon: <Download size={16} />, onClick: () => downloadFile(`${list.name}.txt`, exportListText(list)) },
    dyn
      ? { label: 'Unpin all', icon: <PinOff size={16} />, danger: true, disabled: !dyn.pinned.length, onClick: () => wl.updateDynamic(list.id, { pinned: [] }) }
      : { label: 'Clear list', icon: <MinusCircle size={16} />, danger: true, onClick: async () => { if (await confirmDialog(`Remove all symbols from "${list.name}"?`)) wl.setItems([]); } },
    { label: 'Delete list', icon: <Trash2 size={16} />, danger: true, onClick: async () => { if (await confirmDialog(`Delete watchlist "${list.name}"?`)) wl.deleteList(list.id); } },
  ];

  const rowMenuItems = (symbol: string, index: number): MenuItem[] => [
    { label: 'Open details', icon: <Info size={16} />, onClick: () => onOpen(symbol) },
    ...(onOpenChart ? [{ label: 'Open in Supercharts', icon: <CandlestickChart size={16} />, onClick: () => onOpenChart(symbol) }] : []),
    { label: 'Add alert…', icon: <Bell size={16} />, onClick: () => openAlertDialog({ symbol }) },
    { divider: true },
    {
      render: (close) => (
        <div className={`flex items-center gap-2 ${mobile ? 'px-4 py-2' : 'px-3 py-1.5'}`}>
          <Flag size={15} className="text-muted" />
          {FLAG_COLORS.map((c) => (
            <button
              key={c}
              title={wl.flags[symbol] === c ? 'Remove flag' : 'Flag'}
              className={`rounded-full transition-transform ${mobile ? 'h-7 w-7' : 'h-5 w-5'} ${wl.flags[symbol] === c ? 'scale-110 ring-2 ring-fg ring-offset-2 ring-offset-panel' : 'hover:scale-110'}`}
              style={{ background: c }}
              onClick={() => {
                wl.setFlag(symbol, wl.flags[symbol] === c ? null : c);
                close();
              }}
            />
          ))}
          {wl.flags[symbol] && (
            <button
              className="ml-auto text-xs text-muted hover:text-fg"
              onClick={() => {
                wl.setFlag(symbol, null);
                close();
              }}
            >
              Clear
            </button>
          )}
        </div>
      ),
    },
    { divider: true },
    { label: 'Trade (paper)…', icon: <ShoppingCart size={16} />, onClick: () => openOrderTicket({ symbol }) },
    { divider: true },
    ...(dyn
      ? [
          dyn.pinned.includes(symbol)
            ? { label: 'Unpin', icon: <PinOff size={16} />, onClick: () => wl.pin(symbol, false) }
            : { label: 'Pin (always show)', icon: <Pin size={16} />, onClick: () => wl.pin(symbol, true) },
        ]
      : [
          { label: 'Move to top', icon: <ArrowUpToLine size={16} />, onClick: () => wl.moveItem(index, 0) },
          { label: 'Move to bottom', icon: <ArrowDownToLine size={16} />, onClick: () => wl.moveItem(index, list.items.length - 1) },
          { label: 'Add section above', icon: <Rows3 size={16} />, onClick: async () => { const n = await promptText('Section name'); if (n) wl.addSection(n, undefined, index); } },
        ]),
    ...wl.lists
      .filter((l) => l.id !== list.id)
      .map((l) => ({ label: `Copy to "${l.name}"`, icon: <Copy size={16} />, onClick: () => { wl.addSymbol(symbol, l.id); toast(`Added ${displaySymbol(symbol)} to ${l.name}`); } })),
    { divider: true },
    {
      label: dyn && !dyn.pinned.includes(symbol) ? `Hide ${displaySymbol(symbol)} from this list` : `Remove ${displaySymbol(symbol)}`,
      icon: <Trash2 size={16} />,
      danger: true,
      onClick: () => wl.removeItem(index),
    },
  ];

  const onDrop = (to: number) => {
    if (drag && drag.from !== to) wl.moveItem(drag.from, drag.from < to ? to - 1 : to);
    setDrag(null);
  };

  // Live reorder for touch and pen: the row follows the finger and the rows it passes slide aside to
  // make room. Positions are taken once at the start (in scroll-content coordinates) so the shifted
  // rows don't feed back into the hit test. lockScroll stops the list scrolling under a swipe gesture.
  const beginReorder = (row: HTMLElement, from: number, startY: number, lockScroll = false): Reorder | null => {
    const scroller = row.closest('.overflow-y-auto') as HTMLElement | null;
    const base = () => (scroller ? scroller.getBoundingClientRect().top - scroller.scrollTop : 0);
    const b0 = base();
    const items = Array.from((scroller ?? document).querySelectorAll<HTMLElement>('[data-wl-index]'))
      .filter((el) => Number(el.dataset.wlIndex) < list.items.length)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { el, index: Number(el.dataset.wlIndex), mid: r.top - b0 + r.height / 2 };
      });
    const fromPos = items.findIndex((it) => it.el === row);
    if (fromPos < 0) return null;
    const h = row.getBoundingClientRect().height;
    let k = fromPos;
    let lastY = startY;
    Object.assign(row.style, { position: 'relative', zIndex: '1', background: 'var(--sv-panel)', boxShadow: '0 6px 20px rgba(0,0,0,.3)' });
    for (const it of items) if (it.el !== row) it.el.style.transition = 'transform .15s';
    if (scroller && lockScroll) scroller.style.overflowY = 'hidden';
    const update = () => {
      const dy = lastY - base() - (startY - b0);
      row.style.transform = `translateY(${dy}px)`;
      const mid = items[fromPos].mid + dy;
      k = fromPos;
      while (k + 1 < items.length && items[k + 1].mid < mid) k++;
      while (k > 0 && items[k - 1].mid > mid) k--;
      items.forEach((it, p) => {
        if (p === fromPos) return;
        const s = p > fromPos && p <= k ? -h : p < fromPos && p >= k ? h : 0;
        it.el.style.transform = s ? `translateY(${s}px)` : '';
      });
    };
    // Auto-scroll when dragging near the top/bottom edge of the list.
    let raf = 0;
    const tick = () => {
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        if (lastY < r.top + 40) scroller.scrollTop -= 8;
        else if (lastY > r.bottom - 40) scroller.scrollTop += 8;
      }
      update();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return {
      move: (y) => {
        lastY = y;
      },
      end: (commit) => {
        cancelAnimationFrame(raf);
        for (const it of items) Object.assign(it.el.style, { transform: '', transition: '', position: '', zIndex: '', background: '', boxShadow: '' });
        if (scroller && lockScroll) scroller.style.overflowY = '';
        if (!commit || k === fromPos) return;
        // Dropped after the row now at k when moving down, before it when moving up.
        const over = k > fromPos ? items[k].index + 1 : items[k].index;
        wl.moveItem(from, from < over ? over - 1 : over);
      },
    };
  };
  // Sorted or filtered views don't show list order, so a swipe can't reorder them.
  const reorderable = !sort && !filterText.trim() && !flagFilter;

  // Pointer-driven reorder for edit-mode handles.
  const activeHandleDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => activeHandleDrag.current?.(), []);
  const startHandleDrag = (e: React.PointerEvent, from: number) => {
    e.preventDefault();
    activeHandleDrag.current?.();
    const target = e.currentTarget as HTMLElement;
    const row = target.closest<HTMLElement>('[data-wl-index]');
    const r = row && beginReorder(row, from, e.clientY);
    if (!r) return;
    const pid = e.pointerId;
    try {
      target.setPointerCapture(pid);
    } catch {
      /* synthetic/cancelled pointer */
    }
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === pid) r.move(ev.clientY);
    };
    const cleanup = (commit: boolean) => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', cancel);
      if (activeHandleDrag.current === cancelCleanup) activeHandleDrag.current = null;
      r.end(commit);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId === pid) cleanup(true);
    };
    const cancel = (ev: PointerEvent) => {
      if (ev.pointerId === pid) cleanup(false);
    };
    const cancelCleanup = () => cleanup(false);
    activeHandleDrag.current = cancelCleanup;
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', cancel);
  };

  const SortHead = ({ k, children, className = '' }: { k: SortKey; children: React.ReactNode; className?: string }) => (
    <button className={`flex items-center justify-end gap-0.5 hover:text-fg ${sort?.key === k ? 'text-accent' : ''} ${className}`} onClick={() => toggleSort(k)}>
      {children}
      {sort?.key === k && <span>{sort.dir === 1 ? '↑' : '↓'}</span>}
    </button>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <input
        ref={fileRef}
        type="file"
        accept=".txt,.csv"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const text = await f.text();
          wl.importText(f.name.replace(/\.[^.]+$/, ''), text);
          toast('Watchlist imported', f.name, 'success');
          e.target.value = '';
        }}
      />
      {/* Header */}
      {compactHeader ? (
        <div className={`shrink-0 border-b border-line bg-panel ${headerRight ? 'pt-safe' : ''}`}>
          <div className="flex min-h-[44px] items-center gap-0.5 px-1.5 py-1">
            <button className="flex min-w-0 items-center gap-1 rounded px-1.5 py-1 font-bold active:bg-hover" onClick={(e) => listMenu.show(e.currentTarget)}>
              <span className="truncate text-[19px]">{list.name}</span>
              <ChevronDown size={17} className="shrink-0" />
            </button>
            <div className="flex-1" />
            {editing ? (
              <button className="btn h-9 px-3 font-semibold text-accent" onClick={() => setEditing(false)}>
                Done
              </button>
            ) : (
              <>
                {headerRight}
                <button className="icon-btn h-9 w-9" onClick={addSymbols} title="Add symbol" aria-label="Add symbol">
                  <Plus size={21} />
                </button>
                <button className="icon-btn h-9 w-9" onClick={(e) => listMenu.show(e.currentTarget)} title="More" aria-label="Watchlist menu">
                  <MoreHorizontal size={20} />
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
      <div className={`flex shrink-0 items-center gap-1 ${page ? 'px-3 py-2' : 'px-2 py-1.5'} border-b border-line`}>
        <button className="flex min-w-0 items-center gap-1 rounded px-1.5 py-1 font-semibold hover:bg-hover" onClick={(e) => listMenu.show(e.currentTarget)}>
          <span className={`truncate ${page ? 'text-lg' : ''}`}>{list.name}</span>
          <ChevronDown size={16} className="shrink-0" />
        </button>
        <div className="flex-1" />
        <button
          className={`icon-btn ${filterOpen || filterText || flagFilter ? 'active' : ''}`}
          onClick={() => {
            if (filterOpen) {
              setFilterOpen(false);
              setFilterText('');
              setFlagFilter(null);
            } else setFilterOpen(true);
          }}
          title="Filter watchlist"
        >
          <Search size={17} />
        </button>
        {page && (
          <button className={`icon-btn ${editing ? 'active' : ''}`} onClick={() => setEditing((v) => !v)} title="Edit list">
            {editing ? <span className="px-2 text-sm font-semibold">Done</span> : <Edit3 size={18} />}
          </button>
        )}
        <button className={`icon-btn ${displayOpen ? 'active' : ''}`} onClick={() => setDisplayOpen(true)} title="Display options" aria-label="Display options">
          <SlidersHorizontal size={17} />
        </button>
        <button className="icon-btn" onClick={addSymbols} title="Add symbol">
          <Plus size={20} />
        </button>
        <button className="icon-btn" onClick={(e) => listMenu.show(e.currentTarget)} title="More">
          <MoreHorizontal size={18} />
        </button>
      </div>
      )}
      {dyn && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-line bg-accent/5 px-3 py-1 text-xs text-muted">
          <Zap size={12} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 truncate">
            {dynStatus.error ? (
              <span className="text-down">Couldn't refresh: {dynStatus.error}</span>
            ) : (
              <DynamicSummary list={list.items} total={dynStatus.total} refreshed={dyn.refreshed} every={dyn.refresh} />
            )}
          </span>
          <button className="icon-btn h-6 w-6 shrink-0" title="Refresh matches" aria-label="Refresh matches" onClick={dynStatus.refresh} disabled={dynStatus.loading}>
            <RefreshCw size={13} className={dynStatus.loading ? 'animate-spin' : ''} />
          </button>
          <button className="btn-ghost h-6 shrink-0 px-1.5 text-xs" onClick={() => openDynamicListDialog({ listId: list.id })}>
            <SlidersHorizontal size={12} /> Filters
          </button>
        </div>
      )}
      {(filterOpen || flagFilter) && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line bg-panel2/40 px-2.5 py-1.5">
          <input
            ref={filterOpen ? focusOnMount : undefined}
            className="h-7 min-w-[100px] flex-1 bg-transparent text-xs outline-none placeholder:text-muted"
            placeholder="Filter symbols or names…"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
          {activeFlags.map((c) => (
            <button
              key={c}
              title="Filter by flag color"
              className={`h-4 w-4 rounded-full transition-transform ${flagFilter === c ? 'scale-125 ring-2 ring-fg' : 'opacity-70 hover:opacity-100'}`}
              style={{ background: c }}
              onClick={() => setFlagFilter((cur) => (cur === c ? null : c))}
            />
          ))}
          {(filterText || flagFilter) && (
            <button
              className="icon-btn h-6 w-6"
              onClick={() => {
                setFilterText('');
                setFlagFilter(null);
              }}
              title="Clear filter"
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}
      {/* Sort and display chips (list rows have no column headers) */}
      {page && (
        <div className={`no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto border-b border-line text-xs ${compactHeader ? 'px-2 py-1.5' : 'px-3 py-2'}`}>
          {compactHeader && (
            <button
              className={`chip shrink-0 !px-2.5 ${filterOpen || filterText || flagFilter ? 'active' : ''}`}
              title="Filter this list"
              aria-label="Filter this list"
              onClick={() => {
                if (filterOpen) {
                  setFilterOpen(false);
                  setFilterText('');
                  setFlagFilter(null);
                } else setFilterOpen(true);
              }}
            >
              <Search size={13} />
            </button>
          )}
          {compactHeader && (
            <button className="chip shrink-0" title="Display options" onClick={() => setDisplayOpen(true)}>
              <SlidersHorizontal size={13} /> Display
            </button>
          )}
          <button className={`chip ${settings.showSparklines ? 'active' : ''}`} onClick={() => settings.set({ showSparklines: !settings.showSparklines })}>
            <LineChart size={13} /> Day chart
          </button>
          {!settings.showSparklines && (
            <button className={`chip ${settings.compactRows ? 'active' : ''}`} onClick={() => settings.set({ compactRows: !settings.compactRows })}>
              <Rows3 size={13} /> Compact
            </button>
          )}
          {[...new Set<SortKey>(['symbol', 'changePct', 'last', ...view.cols, 'marketCap', 'volume'])].map((k) => (
            <button key={k} className={`chip ${sort?.key === k ? 'active' : ''}`} onClick={() => toggleSort(k)}>
              {k === 'symbol' ? 'A–Z' : k === 'ext' ? 'Ext. hours %' : k === 'last' ? 'Price' : k === 'changePct' ? '% Chg' : COLUMNS[k].head}
              {sort?.key === k && (sort.dir === 1 ? ' ↑' : ' ↓')}
            </button>
          ))}
          {sort && !dyn && (
            <button className="chip" onClick={applySortPermanently}>
              Save order
            </button>
          )}
        </div>
      )}
      {/* Quick 1-tap watchlist switcher tabs on mobile/page when user has multiple lists */}
      {page && wl.lists.length > 1 && (
        <div className="no-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line px-3 py-1.5">
          {wl.lists.map((l) => (
            <button
              key={l.id}
              className={`chip h-7 ${l.id === list.id ? 'active font-semibold' : ''}`}
              onClick={() => wl.setActive(l.id)}
            >
              {l.dynamic && <Zap size={11} />}
              {l.name}
            </button>
          ))}
          <button
            className="chip h-7"
            title="Create new watchlist"
            onClick={async () => {
              const n = await promptText('New watchlist name', 'Watchlist');
              if (n) wl.createList(n);
            }}
          >
            <Plus size={12} /> New
          </button>
        </div>
      )}
      {/* Rows */}
      <div ref={rowsRef} className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${page ? 'overflow-x-hidden' : 'overflow-x-auto'}`} onDragOver={(e) => drag && e.preventDefault()}>
        <div style={page ? undefined : { minWidth: gridMinWidth }}>
        {topSlot && <div className="border-b border-line">{topSlot}</div>}
        {/* Column headers: sticky, and scroll sideways with the rows when the columns don't fit */}
        {!page && (
          <div className="sticky top-0 z-[2] grid items-center gap-2 border-b border-line bg-panel px-3 py-1 text-[11px] text-muted" style={view.grid}>
            <SortHead k="symbol" className="!justify-start">
              Symbol
            </SortHead>
            {view.spark && <span />}
            {view.cols.map((c) => (
              <SortHead key={c} k={c} className="truncate">
                {c === 'ext' ? 'Ext' : COLUMNS[c].head}
              </SortHead>
            ))}
          </div>
        )}
        {rows.map(({ item, index }) =>
          isSection(item) ? (
            <div
              key={item + index}
              data-wl-index={index}
              draggable={reorderable && !page && !fixedSection(item)}
              onDragStart={() => setDrag({ from: index, over: index })}
              onDragOver={(e) => {
                e.preventDefault();
                drag && drag.over !== index && setDrag({ ...drag, over: index });
              }}
              onDrop={() => onDrop(index)}
              className={`group flex select-none items-center gap-1 border-b border-line bg-panel2/50 px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted ${
                drag?.over === index ? 'border-t-2 border-t-accent' : ''
              }`}
            >
              {editing && !fixedSection(item) && (
                <span className="touch-none p-1" onPointerDown={(e) => startHandleDrag(e, index)}>
                  <GripVertical size={16} />
                </span>
              )}
              <button
                className="flex flex-1 items-center gap-1 text-left"
                onClick={() =>
                  setCollapsed((c) => {
                    const n = new Set(c);
                    n.has(item) ? n.delete(item) : n.add(item);
                    return n;
                  })
                }
              >
                {collapsed.has(item) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                {fixedSection(item) && item === PIN_HEADER && <Pin size={11} />}
                {sectionName(item)}
              </button>
              {fixedSection(item) ? null : editing ? (
                <button className="icon-btn h-7 text-down" onClick={() => wl.removeItem(index)}>
                  <MinusCircle size={18} />
                </button>
              ) : (
                <button className="icon-btn h-6 opacity-100 md:opacity-0 md:group-hover:opacity-100" onClick={(e) => sectionMenu.show(e.currentTarget, { index })}>
                  <MoreHorizontal size={14} />
                </button>
              )}
            </div>
          ) : (
            <WatchRow
              key={item}
              symbol={item}
              index={index}
              page={page}
              editing={editing}
              active={item === activeSymbol}
              selected={item === selected}
              flag={wl.flags[item]}
              view={view}
              dropTarget={drag?.over === index}
              onClick={() => {
                setSelected(item);
                onOpen(item);
              }}
              onMenu={(anchor) => rowMenu.show(anchor, { symbol: item, index })}
              onRemove={() => {
                const wasHiddenMatch = !!dyn && !dyn.pinned.includes(item);
                wl.removeItem(index);
                useToasts.getState().push(
                  {
                    title: `${wasHiddenMatch ? 'Hidden' : 'Removed'} ${displaySymbol(item)}`,
                    body: 'Tap to undo',
                    onClick: () => {
                      if (wasHiddenMatch) {
                        const cur = useWatchlists.getState().lists.find((l) => l.id === list.id)?.dynamic;
                        if (cur) wl.updateDynamic(list.id, { hidden: cur.hidden.filter((h) => h !== item) });
                      } else wl.addSymbol(item, list.id, index);
                    },
                  },
                  4500,
                );
              }}
              onHandleDown={!reorderable || (dyn && !dyn.pinned.includes(item)) ? undefined : (e) => startHandleDrag(e, index)}
              onReorderStart={reorderable && !(dyn && !dyn.pinned.includes(item)) ? (row, y) => beginReorder(row, index, y, true) : undefined}
              onDragStart={reorderable ? () => setDrag({ from: index, over: index }) : undefined}
              onDragOver={() => drag && drag.over !== index && setDrag({ ...drag, over: index })}
              onDrop={() => onDrop(index)}
              onDragEnd={() => setDrag(null)}
            />
          ),
        )}
        {drag && (
          <div
            data-wl-index={list.items.length}
            className={`h-10 ${drag.over === list.items.length ? 'border-t-2 border-accent' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              drag.over !== list.items.length && setDrag({ ...drag, over: list.items.length });
            }}
            onDrop={() => onDrop(list.items.length)}
          />
        )}
        {!symbols.length && !dyn && (
          <div className="flex flex-col items-center gap-3 px-6 py-12 text-center text-muted">
            <div>This list is empty.</div>
            <button className="btn-primary" onClick={addSymbols}>
              <Plus size={16} /> Add symbols
            </button>
          </div>
        )}
        {dyn && !list.items.some((it, i) => i > list.items.indexOf(MATCH_HEADER) && !isSection(it)) && (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center text-sm text-muted">
            <div>{dynStatus.loading && !dyn.refreshed ? 'Finding matches…' : dynStatus.error ? 'The screen couldn’t be loaded.' : 'Nothing matches these filters right now.'}</div>
            <button className="btn-outline" onClick={() => openDynamicListDialog({ listId: list.id })}>
              <SlidersHorizontal size={15} /> Edit filters
            </button>
          </div>
        )}
        {page && symbols.length > 0 && dyn && (
          <div className="flex justify-center gap-2 px-4 py-4">
            <button className="btn-outline" onClick={addSymbols}>
              <Pin size={16} /> Pin a symbol
            </button>
            <button className="btn-outline" onClick={() => openDynamicListDialog({ listId: list.id })}>
              <SlidersHorizontal size={16} /> Edit filters
            </button>
          </div>
        )}
        {page && symbols.length > 0 && !dyn && (
          <div className="flex justify-center gap-2 px-4 py-4">
            <button className="btn-outline" onClick={addSymbols}>
              <Plus size={16} /> Add symbol
            </button>
            <button className="btn-outline" onClick={async () => { const n = await promptText('Section name'); if (n) wl.addSection(n); }}>
              <Rows3 size={16} /> Add section
            </button>
          </div>
        )}
        </div>
      </div>
      <Modal
        open={displayOpen}
        onClose={() => setDisplayOpen(false)}
        title="Watchlist display"
        width={560}
        footer={
          <>
            <button className="btn mr-auto text-muted" onClick={resetWatchlistDisplay}>
              Reset to defaults
            </button>
            <button className="btn-primary" onClick={() => setDisplayOpen(false)}>
              Done
            </button>
          </>
        }
      >
        <WatchlistDisplayOptions scope={page ? 'page' : 'sidebar'} />
      </Modal>
      <Menu {...listMenu} items={listItems} minWidth={240} />
      <Menu
        {...rowMenu}
        title={rowMenu.data ? <RowMenuTitle symbol={rowMenu.data.symbol} /> : undefined}
        items={rowMenu.data ? rowMenuItems(rowMenu.data.symbol, rowMenu.data.index) : []}
      />
      <Menu
        {...sectionMenu}
        items={
          sectionMenu.data
            ? [
                { label: 'Rename section', icon: <Pencil size={16} />, onClick: async () => { const n = await promptText('Section name', sectionName(list.items[sectionMenu.data!.index])); if (n) wl.renameSection(sectionMenu.data!.index, n); } },
                { label: 'Remove section', icon: <Trash2 size={16} />, danger: true, onClick: () => wl.removeItem(sectionMenu.data!.index) },
              ]
            : []
        }
      />
    </div>
  );
}

/** "25 matches of 142 · updated 2 min ago", kept current by its own timer. */
function DynamicSummary({ list, total, refreshed, every }: { list: string[]; total?: number; refreshed?: number; every: number }) {
  const [, setNow] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const at = list.indexOf(MATCH_HEADER);
  const shown = list.slice(at + 1).filter((i) => !isSection(i)).length;
  const mins = refreshed ? Math.floor((Date.now() - refreshed) / 60_000) : null;
  const ago = mins === null ? 'not loaded yet' : mins < 1 ? 'updated just now' : mins < 60 ? `updated ${mins} min ago` : `updated ${Math.floor(mins / 60)} hr ago`;
  return (
    <>
      {shown} match{shown === 1 ? '' : 'es'}
      {total !== undefined && total > shown ? ` of ${fmtCompact(total)}` : ''} · {ago}
      <span className="hidden sm:inline"> · every {every < 60 ? `${every} min` : 'hour'}</span>
    </>
  );
}

function RowMenuTitle({ symbol }: { symbol: string }) {
  const q = useQuoteStore((st) => st.quotes[symbol]);
  return (
    <span className="flex items-center gap-2">
      <SymbolLogo symbol={symbol} size={22} />
      <span>{displaySymbol(symbol)}</span>
      <span className="truncate text-sm font-normal text-muted">{symbolName(symbol) ?? q?.shortName ?? q?.name}</span>
      <span className={`tabular ml-auto text-sm ${changeClass(q?.changePercent)}`}>{fmtPct(q?.changePercent)}</span>
    </span>
  );
}

/** A reorder in progress: feed it the finger's Y, then end it (commit to apply the move). */
type Reorder = { move: (y: number) => void; end: (commit: boolean) => void };

interface RowProps {
  symbol: string;
  index: number;
  page: boolean;
  editing: boolean;
  active: boolean;
  selected: boolean;
  flag?: string;
  view: RowView;
  dropTarget: boolean;
  onClick: () => void;
  onMenu: (anchor: HTMLElement | { x: number; y: number }) => void;
  onRemove: () => void;
  /** Absent for rows that can't be moved (a dynamic list's matches follow the screen's order). */
  onHandleDown?: (e: React.PointerEvent) => void;
  /** Start a swipe-right reorder of this row; absent when the list can't be reordered. */
  onReorderStart?: (row: HTMLElement, y: number) => Reorder | null;
  onDragStart?: () => void;
  onDragOver: () => void;
  onDrop: () => void;
  onDragEnd: () => void;
}

const WatchRow = memo(function WatchRow(p: RowProps) {
  const q = useQuoteStore((s) => s.quotes[p.symbol]) as LiveQuote | undefined;
  const setSettings = useSettings((s) => s.set);
  const v = p.view;
  const [swipe, setSwipe] = useState(0);
  const touch = useRef<{ x: number; y: number; dx: number; startSwipe: number; locked?: 'h' | 'v'; timer?: ReturnType<typeof setTimeout>; long?: boolean; reorder?: Reorder | null } | null>(null);
  const lastLongPress = useRef(0);
  const swipeEl = useRef<HTMLDivElement>(null);
  // Ensure an in-progress reorder or long-press timer cleans up if the row unmounts mid-gesture.
  useEffect(
    () => () => {
      const s = touch.current;
      if (!s) return;
      clearTimeout(s.timer);
      s.reorder?.end(false);
      touch.current = null;
    },
    [],
  );
  // React's touch listeners are passive, so a native one stops the list scrolling during a sideways swipe or a reorder.
  useEffect(() => {
    const el = swipeEl.current;
    if (!el) return;
    const block = (e: TouchEvent) => {
      const s = touch.current;
      if (s && (s.reorder || s.locked === 'h') && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchmove', block, { passive: false });
    return () => el.removeEventListener('touchmove', block);
  }, [p.page]);
  const flashKey = v.flash ? (q?.tickAt ?? 0) : 0;
  const flashCls = v.flash && q?.tickAt && Date.now() - q.tickAt < 1000 ? (q.dir === 1 ? 'flash-up' : q.dir === -1 ? 'flash-down' : '') : '';
  const priceCls = v.colorPrice ? changeClass(q?.change) : '';
  const hint = q?.priceHint;
  const ext = extInfo(q, v.ext.mode, v.ext.afterClose);
  const extInline = v.ext.mode === 'inline' ? ext : null;
  const label = symbolLines(v.names, displaySymbol(p.symbol), symbolName(p.symbol) ?? q?.shortName ?? q?.name);

  const common = {
    ref: visibleRef(p.symbol),
    'data-stale': q?.stale,
    'data-wl-index': p.index,
    draggable: !p.page && !p.editing && !!p.onDragStart,
    onDragStart: (e: React.DragEvent) => {
      if (!p.onDragStart) return;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', p.symbol);
      p.onDragStart();
    },
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      p.onDragOver();
    },
    onDrop: p.onDrop,
    onDragEnd: p.onDragEnd,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      p.onMenu({ x: e.clientX, y: e.clientY });
    },
  };

  // Touch: swipe left to reveal "Remove", swipe right to pick the row up and drag it to a new place,
  // long-press for the context menu.
  const onTouchStart = (e: React.TouchEvent) => {
    if (p.editing) return;
    if (e.touches.length !== 1) {
      // A second finger / palm during a gesture cancels cleanly rather than stranding reorder scroll lock.
      onTouchCancel();
      return;
    }
    const prev = touch.current;
    if (prev) {
      clearTimeout(prev.timer);
      prev.reorder?.end(false);
    }
    const t = e.touches[0];
    const x = t.clientX,
      y = t.clientY;
    touch.current = { x, y, dx: 0, startSwipe: swipe };
    touch.current.timer = setTimeout(() => {
      if (touch.current && !touch.current.locked) {
        touch.current.long = true;
        lastLongPress.current = Date.now();
        if (useSettings.getState().haptics) navigator.vibrate?.(10);
        p.onMenu({ x, y });
      }
    }, 500);
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const s = touch.current;
    if (!s) return;
    const t = e.touches[0];
    if (s.reorder) return s.reorder.move(t.clientY);
    const dx = t.clientX - s.x,
      dy = t.clientY - s.y;
    if (!s.locked && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      s.locked = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
      clearTimeout(s.timer);
    }
    if (s.locked === 'h') {
      // Leave a 24px left-edge zone so iOS edge-back swipe still works naturally.
      if (dx > 12 && s.startSwipe === 0 && s.x > 24 && p.onReorderStart) {
        const row = e.currentTarget.closest<HTMLElement>('[data-wl-index]');
        s.reorder = row && p.onReorderStart(row, t.clientY);
        if (s.reorder) {
          if (useSettings.getState().haptics) navigator.vibrate?.(10);
          return;
        }
      }
      s.dx = Math.min(0, Math.max(-140, dx + s.startSwipe));
      setSwipe(s.dx);
    }
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = touch.current;
    if (!s) return;
    clearTimeout(s.timer);
    if (s.reorder) {
      s.reorder.end(true);
      touch.current = null;
      return;
    }
    if (s.long) {
      // The menu opened under the finger: stop the release from tapping whichever item popped up at the same spot.
      e.preventDefault();
      const lx = s.x,
        ly = s.y;
      const swallow = (ev: MouseEvent) => {
        if (Math.hypot(ev.clientX - lx, ev.clientY - ly) < 28) {
          ev.stopPropagation();
          ev.preventDefault();
        }
      };
      window.addEventListener('click', swallow, true);
      setTimeout(() => window.removeEventListener('click', swallow, true), 350);
    }
    if (s.locked === 'h') {
      if (s.dx < -132) {
        setSwipe(0);
        p.onRemove();
      } else setSwipe(s.dx < -44 ? -88 : 0);
    }
    touch.current = null;
  };
  // The system took the touch (an incoming call, a home-screen gesture): put everything back.
  const onTouchCancel = () => {
    const s = touch.current;
    if (!s) return;
    clearTimeout(s.timer);
    s.reorder?.end(false);
    if (s.locked === 'h') setSwipe(0);
    touch.current = null;
  };

  const sparkEl = v.spark && (
    <Sparkline
      symbol={p.symbol}
      range={v.spark.range}
      width={v.spark.width}
      height={v.spark.height}
      fill={v.spark.fill}
      baseline={v.spark.baseline}
      maxMove={v.spark.maxMove}
      livePrice={v.spark.range === '1d' ? q?.price : undefined}
      className="shrink-0"
    />
  );

  if (p.page) {
    const changeText =
      v.badge === 'change' ? fmtChange(q?.change, hint, q?.price) : v.badge === 'marketCap' ? capText(q) : fmtPct(q?.changePercent);
    const badge = v.badgeStyle === 'badge';
    // Market cap isn't a move, so it never wears the up/down colours.
    const capMode = v.badge === 'marketCap';
    const extLineCls = `max-w-[160px] px-1 ${v.compact ? 'text-[10px]' : 'text-[11px]'} leading-tight`;
    return (
      <div className={`relative overflow-hidden border-b border-line ${p.dropTarget ? 'border-t-2 border-t-accent' : ''}`} {...common}>
        {swipe < 0 && (
          <button
            className="absolute inset-y-0 right-0 flex w-[140px] items-center justify-end bg-down pr-6 font-semibold text-white"
            onClick={() => {
              setSwipe(0);
              p.onRemove();
            }}
          >
            Remove
          </button>
        )}
        <div
          ref={swipeEl}
          className={`relative flex select-none items-center bg-panel px-3 active:bg-hover ${v.compact ? 'gap-2 py-1' : 'gap-2.5 py-2'} ${p.active ? 'bg-hover' : ''}`}
          style={{ transform: `translateX(${swipe}px)`, transition: touch.current ? 'none' : 'transform 0.15s' }}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchCancel}
          onClick={() => {
            if (Date.now() - lastLongPress.current < 600) return;
            if (swipe) return setSwipe(0);
            if (!p.editing) p.onClick();
          }}
        >
          {p.flag && <span className="absolute inset-y-1 left-0 w-1 rounded-r" style={{ background: p.flag }} />}
          {p.editing && (
            <button className="-ml-1 text-down" onClick={(e) => { e.stopPropagation(); p.onRemove(); }} aria-label="Remove">
              <MinusCircle size={22} />
            </button>
          )}
          {v.logos && <SymbolLogo symbol={p.symbol} size={v.compact ? 24 : 32} />}
          {/* The label gives way first (truncated, but always wide enough for a ticker), then the preview. */}
          <div className="min-w-[56px] flex-1">
            <div className={`truncate font-semibold leading-tight ${v.compact ? 'text-[14px]' : 'text-[15px]'}`} title={label.secondary}>
              {label.primary}
            </div>
            {label.secondary && <div className={`truncate text-muted ${v.compact ? 'text-[11px] leading-tight' : 'text-xs'}`}>{label.secondary}</div>}
          </div>
          {!p.editing && v.spark && (
            <div className="min-w-[36px] shrink overflow-hidden" style={{ width: v.spark.width }}>
              <Sparkline
                symbol={p.symbol}
                range={v.spark.range}
                width={v.spark.width}
                height={v.spark.height}
                fill={v.spark.fill}
                baseline={v.spark.baseline}
                maxMove={v.spark.maxMove}
                livePrice={v.spark.range === '1d' ? q?.price : undefined}
                className="block !w-full"
              />
            </div>
          )}
          {!p.editing && v.cols.length > 0 && (
            // One line of fixed height: a stat that doesn't fit whole wraps below and is hidden, never cut mid-value.
            <div
              className={`flex min-w-0 shrink flex-wrap content-start items-center justify-end gap-x-2 gap-y-8 overflow-hidden ${
                v.compact && !(v.cols.includes('ext') && v.ext.lines === 'two' && twoValues(v.ext.format)) ? 'h-3.5' : 'h-7'
              }`}
            >
              {v.cols.map((c) =>
                c === 'ext' ? (
                  // Takes no room while nothing in the list has an extended-hours quote. Once something does, rows without
                  // one (currencies, crypto) leave the space blank, so the chart previews line up.
                  v.widths?.ext && (
                    <div key={c} className="flex shrink-0 flex-col items-end text-[11px]" style={{ minWidth: extColumn(v.ext.format, v.ext.lines).page }}>
                      <span aria-hidden className="invisible flex h-0 flex-col items-end overflow-hidden">
                        <ExtSizer ext={v.widths.ext} label={v.ext.label} stack={v.ext.lines !== 'one'} />
                      </span>
                      {ext && <ExtValue e={ext} format={v.ext.format} label={v.ext.label} hint={hint} layout={v.ext.lines === 'one' ? 'inline' : 'stack'} />}
                    </div>
                  )
                ) : (
                  <StatCell key={c} col={c} q={q} hint={hint} compact={v.compact} />
                ),
              )}
            </div>
          )}
          {!p.editing ? (
            <div className={`flex shrink-0 flex-col items-end ${v.compact ? '' : 'min-w-[90px] gap-0.5'}`}>
              {/* Invisible and without height: holds this block as wide as the widest in the list, so the previews line up. */}
              {v.widths && (
                <div aria-hidden className={`invisible flex h-0 flex-col items-end overflow-hidden ${v.compact ? '' : '-mb-0.5'}`}>
                  <span className="flex gap-1.5">
                    <span className={`tabular px-1 font-semibold ${v.compact ? 'text-[14px]' : 'text-[15px]'}`}>{v.widths.price}</span>
                    {v.compact && <span className="w-[70px]" />}
                  </span>
                  {v.ext.mode === 'inline' && v.widths.ext && <ExtSizer ext={v.widths.ext} label={v.ext.label} className={extLineCls} />}
                </div>
              )}
              {/* Compact rows put price and change side by side to save a line. */}
              <div className={v.compact ? 'flex items-center gap-1.5' : 'contents'}>
                <span key={flashKey} className={`tabular rounded px-1 font-semibold leading-tight ${v.compact ? 'text-[14px]' : 'text-[15px]'} ${priceCls} ${flashCls}`}>
                  {fmtPrice(q?.price, hint)}
                </span>
                <button
                  className={`tabular rounded px-1.5 text-right font-semibold ${v.compact ? 'min-w-[70px] py-px text-[12px]' : 'min-w-[78px] py-0.5 text-[13px]'} ${
                    capMode ? (badge ? 'bg-hover text-fg' : 'text-muted') : badge ? `text-white ${!q || !q.changePercent ? 'bg-muted/60' : q.changePercent > 0 ? 'bg-up' : 'bg-down'}` : changeClass(q?.changePercent)
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = v.badge === 'percent' ? 'change' : v.badge === 'change' ? 'marketCap' : 'percent';
                    setSettings({ watchlistDisplay: next });
                    toast(`Showing ${BADGE_NAMES[next]}`, 'Tap the value on any row to switch', 'info', 1800);
                  }}
                  title="Tap to switch between % change, change and market cap"
                >
                  {changeText}
                </button>
              </div>
              {extInline && (
                <ExtValue e={extInline} format={v.ext.format} label={v.ext.label} hint={hint} layout="inline" className={extLineCls} />
              )}
            </div>
          ) : p.onHandleDown ? (
            <span className="touch-none p-2 text-muted" onPointerDown={p.onHandleDown} onClick={(e) => e.stopPropagation()}>
              <GripVertical size={20} />
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // Desktop sidebar: a grid row matching the column headers.
  const twoLine = !!label.secondary;
  return (
    <div
      {...common}
      onClick={p.onClick}
      className={`group relative grid cursor-pointer select-none items-center gap-2 px-3 text-[13px] hover:bg-hover ${v.compact ? 'py-[3px]' : 'py-[7px]'} ${
        p.active ? 'bg-accent/10' : p.selected ? 'bg-hover' : ''
      } ${p.dropTarget ? 'border-t-2 border-accent' : ''}`}
      style={v.grid}
    >
      {p.flag && <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: p.flag }} />}
      <div className="flex min-w-0 items-center gap-2">
        {v.logos && <SymbolLogo symbol={p.symbol} size={v.compact ? 16 : twoLine ? 22 : 20} />}
        {/* Compact rows keep everything on one line; otherwise the name (and the extended-hours quote) go on the second. */}
        <div className={v.compact ? 'flex min-w-0 items-baseline gap-1.5' : 'min-w-0 flex-1'}>
          <div className={`truncate font-medium ${v.compact ? 'shrink-0 max-w-full' : ''}`} title={label.secondary}>
            {label.primary}
          </div>
          {v.compact ? (
            <>
              {label.secondary && <span className="min-w-0 truncate text-[11px] text-muted">{label.secondary}</span>}
              {extInline && <ExtValue e={extInline} format={v.ext.format} label={v.ext.label} hint={hint} layout="inline" className="text-[10px]" />}
            </>
          ) : (
            (label.secondary || extInline) && (
              <div className="flex min-w-0 items-baseline gap-1.5 text-[11px] leading-tight text-muted">
                {label.secondary && <span className="min-w-0 truncate">{label.secondary}</span>}
                {extInline && <ExtValue e={extInline} format={v.ext.format} label={v.ext.label} hint={hint} layout="inline" className={`text-[10px] ${label.secondary ? 'ml-auto shrink-0' : ''}`} />}
              </div>
            )
          )}
        </div>
      </div>
      {sparkEl}
      {v.cols.map((c) => {
        if (c === 'ext')
          return (
            <span key={c} className="flex min-w-0 justify-end text-[11px]">
              {ext ? <ExtValue e={ext} format={v.ext.format} label={v.ext.label} hint={hint} layout={v.ext.lines === 'one' ? 'inline' : 'stack'} /> : <span className="text-muted">—</span>}
            </span>
          );
        if (c === 'last')
          return (
            <span key={c} className="flex min-w-0 justify-end">
              <span key={flashKey} className={`tabular truncate rounded ${priceCls} ${flashCls}`}>
                {fmtPrice(q?.price, hint)}
              </span>
            </span>
          );
        const r = q ? COLUMNS[c].render(q, hint) : { text: '—', cls: 'text-muted' };
        return (
          <span key={c} className={`tabular min-w-0 truncate text-right ${r.cls ?? ''}`} title={'title' in r ? r.title : undefined}>
            {r.text}
          </span>
        );
      })}
      <button
        className="absolute right-1 hidden h-6 w-6 items-center justify-center rounded bg-panel2 text-muted hover:text-down group-hover:flex"
        title="Remove"
        onClick={(e) => {
          e.stopPropagation();
          p.onRemove();
        }}
      >
        ×
      </button>
    </div>
  );
});

/** An extra column on a list row: a small label over its value. */
function StatCell({ col, q, hint, compact }: { col: WlColumnId; q: LiveQuote | undefined; hint?: number; compact: boolean }) {
  const d = COLUMNS[col];
  const r = q ? d.render(q, hint) : { text: '—', cls: 'text-muted' };
  return (
    <div className="flex w-[56px] shrink-0 flex-col items-end leading-tight" title={d.label}>
      {!compact && <span className="max-w-full truncate text-[10px] text-muted">{d.head}</span>}
      <span className={`tabular w-full truncate text-right ${compact ? 'text-[11px]' : 'text-[12px]'} ${r.cls ?? ''}`}>{r.text}</span>
    </div>
  );
}
