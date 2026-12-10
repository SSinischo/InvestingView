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
  MoreHorizontal,
  Pencil,
  Plus,
  Rows3,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useQuoteStore, useSubscribe, type LiveQuote } from '../lib/stream';
import { changeClass, displaySymbol, downloadFile, fmtCompact, fmtPct, fmtPrice, fmtChange, isNum } from '../lib/format';
import { FLAG_COLORS, isSection, sectionName, useActiveList, useWatchlists, exportListText } from '../store/watchlists';
import { useSettings, type SparkHeight } from '../store/settings';
import { SymbolLogo } from './SymbolLogo';
import { Sparkline } from './Sparkline';
import { Menu, confirmDialog, promptText, useMenu, toast, type MenuItem } from './ui';
import { openSymbolSearch } from './SymbolSearch';
import { useIsMobile } from '../hooks/common';
import { openAlertDialog } from './AlertDialog';
import { openOrderTicket } from './OrderTicket';
import { friendlyName } from './MarketStrip';

type SortKey = 'symbol' | 'price' | 'change' | 'changePct' | 'volume' | 'marketCap';

/** Chart-preview heights in px for the phone/page rows and the denser desktop sidebar rows. */
const SPARK_HEIGHTS: Record<SparkHeight, { page: number; sidebar: number; label: string }> = {
  sm: { page: 20, sidebar: 16, label: 'S' },
  md: { page: 30, sidebar: 22, label: 'M' },
  lg: { page: 42, sidebar: 32, label: 'L' },
  xl: { page: 56, sidebar: 44, label: 'XL' },
};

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

  const symbols = useMemo(() => list.items.filter((i) => !isSection(i)), [list.items]);
  useSubscribe(symbols);
  const quotes = useQuoteStore((s) => (sort || filterText ? s.quotes : null));
  const page = variant === 'page' || mobile;
  const activeFlags = useMemo(() => FLAG_COLORS.filter((c) => symbols.some((s) => wl.flags[s] === c)), [symbols, wl.flags]);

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
      return sym.toLowerCase().includes(qText) || (q?.name?.toLowerCase().includes(qText) ?? false) || (q?.shortName?.toLowerCase().includes(qText) ?? false);
    };
    const val = (s: string): number | string => {
      const q = quotes?.[s];
      switch (sort?.key) {
        case 'symbol':
          return s;
        case 'price':
          return q?.price ?? -Infinity;
        case 'change':
          return q?.change ?? -Infinity;
        case 'changePct':
          return q?.changePercent ?? -Infinity;
        case 'volume':
          return q?.volume ?? -Infinity;
        case 'marketCap':
          return q?.marketCap ?? -Infinity;
        default:
          return 0;
      }
    };
    const flush = () => {
      if (qText || flagFilter) chunk = chunk.filter((x) => matches(x.item));
      if (sort) chunk.sort((a, b) => (val(a.item) > val(b.item) ? 1 : val(a.item) < val(b.item) ? -1 : 0) * sort.dir);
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
  }, [list.items, sort, quotes, collapsed, filterText, flagFilter, wl.flags]);

  // Keyboard: delete removes selected, arrows move selection (desktop).
  useEffect(() => {
    if (page) return;
    const fn = (e: KeyboardEvent) => {
      if (!selected || (e.target as HTMLElement).closest('input,textarea')) return;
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
    const v = (s: string) =>
      sort.key === 'symbol' ? s : ({ price: qs[s]?.price, change: qs[s]?.change, changePct: qs[s]?.changePercent, volume: qs[s]?.volume, marketCap: qs[s]?.marketCap } as Record<string, number | undefined>)[sort.key] ?? -Infinity;
    wl.sortList((a, b) => (v(a) > v(b) ? 1 : v(a) < v(b) ? -1 : 0) * sort.dir);
    setSort(null);
  };

  const addSymbols = () => openSymbolSearch({ title: `Add to ${list.name}`, addMode: true });

  const compactHeader = mobile && page;
  // Compact rows only apply with the previews hidden: a preview needs the row height.
  const compactRows = settings.compactRows && !settings.showSparklines;
  const sparkHeight = SPARK_HEIGHTS[settings.sparkHeight]?.[page ? 'page' : 'sidebar'] ?? SPARK_HEIGHTS.md[page ? 'page' : 'sidebar'];
  const chipRow = <T extends string>(label: string, options: [T, string][], value: T, onPick: (v: T) => void): MenuItem => ({
    render: (close) => (
      <div className={`flex items-center gap-1.5 ${mobile ? 'px-4 py-1.5' : 'px-3 py-1'}`}>
        <span className="flex-1 whitespace-nowrap text-xs text-muted">{label}</span>
        {options.map(([v, text]) => (
          <button
            key={v}
            className={`chip ${value === v ? 'active' : ''}`}
            onClick={() => {
              onPick(v);
              close();
            }}
          >
            {text}
          </button>
        ))}
      </div>
    ),
  });
  const listItems: MenuItem[] = [
    ...(compactHeader ? [{ label: editing ? 'Done editing' : 'Edit list (reorder, remove)', icon: <Edit3 size={16} />, onClick: () => setEditing((v) => !v) }, { divider: true }] : []),
    { header: true, label: 'Watchlists' },
    ...wl.lists.map((l) => ({
      label: l.name,
      checked: l.id === list.id,
      right: String(l.items.filter((i) => !isSection(i)).length),
      onClick: () => wl.setActive(l.id),
    })),
    { divider: true },
    { label: 'Create new list', icon: <ListPlus size={16} />, onClick: async () => { const n = await promptText('New watchlist name', 'Watchlist'); if (n) wl.createList(n); } },
    { label: 'Rename', icon: <Pencil size={16} />, onClick: async () => { const n = await promptText('Rename watchlist', list.name); if (n) wl.renameList(list.id, n); } },
    { label: 'Make a copy', icon: <Copy size={16} />, onClick: () => wl.duplicateList(list.id) },
    { label: 'Add section', icon: <Rows3 size={16} />, onClick: async () => { const n = await promptText('Section name'); if (n) wl.addSection(n); } },
    { divider: true },
    { label: 'Show chart preview', checked: settings.showSparklines, icon: <LineChart size={16} />, onClick: () => settings.set({ showSparklines: !settings.showSparklines }) },
    ...(settings.showSparklines
      ? [
          chipRow('Preview range', (['1d', '5d', '1mo'] as const).map((r) => [r, r === '1d' ? '1D' : r === '5d' ? '5D' : '1M']), settings.sparkRange, (r) => settings.set({ sparkRange: r })),
          chipRow('Preview height', (Object.keys(SPARK_HEIGHTS) as SparkHeight[]).map((h) => [h, SPARK_HEIGHTS[h].label]), settings.sparkHeight, (h) => settings.set({ sparkHeight: h })),
        ]
      : [{ label: 'Compact rows', checked: settings.compactRows, onClick: () => settings.set({ compactRows: !settings.compactRows }) }]),
    { label: 'Show extended hours', checked: settings.watchlistColumns.extended, onClick: () => settings.set({ watchlistColumns: { ...settings.watchlistColumns, extended: !settings.watchlistColumns.extended } }) },
    ...(!page
      ? [
          { label: 'Column: Volume', checked: settings.watchlistColumns.volume, onClick: () => settings.set({ watchlistColumns: { ...settings.watchlistColumns, volume: !settings.watchlistColumns.volume } }) },
          { label: 'Column: Change', checked: settings.watchlistColumns.change, onClick: () => settings.set({ watchlistColumns: { ...settings.watchlistColumns, change: !settings.watchlistColumns.change } }) },
          { label: 'Column: Market cap', checked: settings.watchlistColumns.marketCap, onClick: () => settings.set({ watchlistColumns: { ...settings.watchlistColumns, marketCap: !settings.watchlistColumns.marketCap } }) },
        ]
      : []),
    { divider: true },
    ...(sort ? [{ label: 'Apply current sort to list', icon: <ArrowDownUp size={16} />, onClick: applySortPermanently }] : []),
    { label: 'Sort A→Z', icon: <ArrowDownUp size={16} />, onClick: () => wl.sortList((a, b) => a.localeCompare(b)) },
    { label: 'Import list…', icon: <Upload size={16} />, onClick: () => fileRef.current?.click() },
    { label: 'Export list', icon: <Download size={16} />, onClick: () => downloadFile(`${list.name}.txt`, exportListText(list)) },
    { label: 'Clear list', icon: <MinusCircle size={16} />, danger: true, onClick: async () => { if (await confirmDialog(`Remove all symbols from "${list.name}"?`)) wl.setItems([]); } },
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
    { label: 'Move to top', icon: <ArrowUpToLine size={16} />, onClick: () => wl.moveItem(index, 0) },
    { label: 'Move to bottom', icon: <ArrowDownToLine size={16} />, onClick: () => wl.moveItem(index, list.items.length - 1) },
    { label: 'Add section above', icon: <Rows3 size={16} />, onClick: async () => { const n = await promptText('Section name'); if (n) wl.addSection(n, undefined, index); } },
    ...wl.lists
      .filter((l) => l.id !== list.id)
      .map((l) => ({ label: `Copy to "${l.name}"`, icon: <Copy size={16} />, onClick: () => { wl.addSymbol(symbol, l.id); toast(`Added ${displaySymbol(symbol)} to ${l.name}`); } })),
    { divider: true },
    { label: `Remove ${displaySymbol(symbol)}`, icon: <Trash2 size={16} />, danger: true, onClick: () => wl.removeItem(index) },
  ];

  const onDrop = (to: number) => {
    if (drag && drag.from !== to) wl.moveItem(drag.from, drag.from < to ? to - 1 : to);
    setDrag(null);
  };

  // Pointer-driven reorder for touch (edit mode handles).
  const startHandleDrag = (e: React.PointerEvent, from: number) => {
    e.preventDefault();
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    let over = from;
    setDrag({ from, over });
    const scroller = target.closest('.overflow-y-auto') as HTMLElement | null;
    let lastY = e.clientY;
    let raf = 0;
    // Auto-scroll when dragging near the top/bottom edge of the list.
    const tick = () => {
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        if (lastY < r.top + 40) scroller.scrollTop -= 8;
        else if (lastY > r.bottom - 40) scroller.scrollTop += 8;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const move = (ev: PointerEvent) => {
      lastY = ev.clientY;
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-wl-index]') as HTMLElement | null;
      if (el) {
        const idx = Number(el.dataset.wlIndex);
        const r = el.getBoundingClientRect();
        over = ev.clientY > r.top + r.height / 2 ? idx + 1 : idx;
        setDrag({ from, over });
      }
    };
    const up = () => {
      cancelAnimationFrame(raf);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      if (over !== from && over !== from + 1) wl.moveItem(from, from < over ? over - 1 : over);
      setDrag(null);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  const cols = settings.watchlistColumns;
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
        <div className={`flex shrink-0 items-center gap-0.5 border-b border-line px-1.5 py-1 ${headerRight ? 'pt-safe' : ''}`}>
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
        <button className="icon-btn" onClick={addSymbols} title="Add symbol">
          <Plus size={20} />
        </button>
        <button className="icon-btn" onClick={(e) => listMenu.show(e.currentTarget)} title="More">
          <MoreHorizontal size={18} />
        </button>
      </div>
      )}
      {(filterOpen || flagFilter) && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line bg-panel2/40 px-2.5 py-1.5">
          <input
            autoFocus={filterOpen}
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
      {/* Column headers */}
      {!page ? (
        <div className="grid shrink-0 items-center gap-2 border-b border-line px-3 py-1 text-[11px] text-muted" style={gridStyle(cols, settings.showSparklines)}>
          <SortHead k="symbol" className="!justify-start">Symbol</SortHead>
          {settings.showSparklines && <span />}
          <SortHead k="price">Last</SortHead>
          {cols.change && <SortHead k="change">Chg</SortHead>}
          <SortHead k="changePct">Chg%</SortHead>
          {cols.volume && <SortHead k="volume">Vol</SortHead>}
          {cols.marketCap && <SortHead k="marketCap">Mkt cap</SortHead>}
        </div>
      ) : (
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
          <button className={`chip ${settings.showSparklines ? 'active' : ''}`} onClick={() => settings.set({ showSparklines: !settings.showSparklines })}>
            <LineChart size={13} /> Day chart
          </button>
          {!settings.showSparklines && (
            <button className={`chip ${settings.compactRows ? 'active' : ''}`} onClick={() => settings.set({ compactRows: !settings.compactRows })}>
              <Rows3 size={13} /> Compact
            </button>
          )}
          {(['symbol', 'changePct', 'price', 'marketCap', 'volume'] as SortKey[]).map((k) => (
            <button key={k} className={`chip ${sort?.key === k ? 'active' : ''}`} onClick={() => toggleSort(k)}>
              {{ symbol: 'A–Z', price: 'Price', change: 'Chg', changePct: '% Chg', volume: 'Volume', marketCap: 'Mkt cap' }[k]}
              {sort?.key === k && (sort.dir === 1 ? ' ↑' : ' ↓')}
            </button>
          ))}
          {sort && (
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
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" onDragOver={(e) => drag && e.preventDefault()}>
        {topSlot && <div className="border-b border-line">{topSlot}</div>}
        {rows.map(({ item, index }) =>
          isSection(item) ? (
            <div
              key={item + index}
              data-wl-index={index}
              draggable={!page}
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
              {editing && (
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
                {sectionName(item)}
              </button>
              {editing ? (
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
              showSpark={settings.showSparklines}
              sparkRange={settings.sparkRange}
              sparkHeight={sparkHeight}
              compact={compactRows}
              cols={cols}
              dropTarget={drag?.over === index}
              onClick={() => {
                setSelected(item);
                onOpen(item);
              }}
              onMenu={(anchor) => rowMenu.show(anchor, { symbol: item, index })}
              onRemove={() => wl.removeItem(index)}
              onHandleDown={(e) => startHandleDrag(e, index)}
              onDragStart={() => setDrag({ from: index, over: index })}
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
        {!symbols.length && (
          <div className="flex flex-col items-center gap-3 px-6 py-12 text-center text-muted">
            <div>This list is empty.</div>
            <button className="btn-primary" onClick={addSymbols}>
              <Plus size={16} /> Add symbols
            </button>
          </div>
        )}
        {page && symbols.length > 0 && (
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

function RowMenuTitle({ symbol }: { symbol: string }) {
  const q = useQuoteStore((st) => st.quotes[symbol]);
  return (
    <span className="flex items-center gap-2">
      <SymbolLogo symbol={symbol} size={22} />
      <span>{displaySymbol(symbol)}</span>
      <span className="truncate text-sm font-normal text-muted">{friendlyName(symbol) ?? q?.shortName ?? q?.name}</span>
      <span className={`tabular ml-auto text-sm ${changeClass(q?.changePercent)}`}>{fmtPct(q?.changePercent)}</span>
    </span>
  );
}

function gridStyle(cols: { change: boolean; volume: boolean; marketCap: boolean }, spark: boolean): CSSProperties {
  const parts = ['minmax(0,1.4fr)'];
  if (spark) parts.push('56px');
  parts.push('minmax(0,1fr)');
  if (cols.change) parts.push('minmax(0,0.8fr)');
  parts.push('minmax(0,0.8fr)');
  if (cols.volume) parts.push('minmax(0,0.8fr)');
  if (cols.marketCap) parts.push('minmax(0,0.9fr)');
  return { gridTemplateColumns: parts.join(' ') };
}

interface RowProps {
  symbol: string;
  index: number;
  page: boolean;
  editing: boolean;
  active: boolean;
  selected: boolean;
  flag?: string;
  showSpark: boolean;
  sparkRange: string;
  sparkHeight: number;
  compact: boolean;
  cols: { change: boolean; volume: boolean; marketCap: boolean; extended: boolean };
  dropTarget: boolean;
  onClick: () => void;
  onMenu: (anchor: HTMLElement | { x: number; y: number }) => void;
  onRemove: () => void;
  onHandleDown: (e: React.PointerEvent) => void;
  onDragStart: () => void;
  onDragOver: () => void;
  onDrop: () => void;
  onDragEnd: () => void;
}

const WatchRow = memo(function WatchRow(p: RowProps) {
  const q = useQuoteStore((s) => s.quotes[p.symbol]) as LiveQuote | undefined;
  const display = useSettings((s) => s.watchlistDisplay);
  const setSettings = useSettings((s) => s.set);
  const [swipe, setSwipe] = useState(0);
  const touch = useRef<{ x: number; y: number; dx: number; locked?: 'h' | 'v'; timer?: ReturnType<typeof setTimeout>; long?: boolean } | null>(null);
  const lastLongPress = useRef(0);
  const flashKey = q?.tickAt ?? 0;
  const flashCls = q?.tickAt && Date.now() - q.tickAt < 1000 ? (q.dir === 1 ? 'flash-up' : q.dir === -1 ? 'flash-down' : '') : '';
  const hint = q?.priceHint;
  const ext =
    p.cols.extended && q && q.type !== 'CRYPTOCURRENCY'
      ? q.marketState?.startsWith('PRE') && isNum(q.preMarketPrice)
        ? { label: 'Pre', price: q.preMarketPrice, pct: q.preMarketChangePercent }
        : (q.marketState?.startsWith('POST') || q.marketState === 'CLOSED') && isNum(q.postMarketPrice)
          ? { label: 'Post', price: q.postMarketPrice, pct: q.postMarketChangePercent }
          : null
      : null;

  const common = {
    'data-wl-index': p.index,
    draggable: !p.page && !p.editing,
    onDragStart: (e: React.DragEvent) => {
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

  // Touch: swipe left to reveal "Remove", long-press for the context menu.
  const onTouchStart = (e: React.TouchEvent) => {
    if (p.editing) return;
    const t = e.touches[0];
    const x = t.clientX,
      y = t.clientY;
    touch.current = { x, y, dx: 0 };
    touch.current.timer = setTimeout(() => {
      if (touch.current && !touch.current.locked) {
        touch.current.long = true;
        lastLongPress.current = Date.now();
        navigator.vibrate?.(10);
        p.onMenu({ x, y });
      }
    }, 500);
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const s = touch.current;
    if (!s) return;
    const t = e.touches[0];
    const dx = t.clientX - s.x,
      dy = t.clientY - s.y;
    if (!s.locked && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      s.locked = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
      clearTimeout(s.timer);
    }
    if (s.locked === 'h') {
      s.dx = Math.min(0, Math.max(-140, dx + (swipe < 0 ? -88 : 0)));
      setSwipe(s.dx);
    }
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = touch.current;
    if (!s) return;
    clearTimeout(s.timer);
    if (s.long) {
      // The menu opened under the finger: stop the release from "tapping" whichever item is now there.
      e.preventDefault();
      const swallow = (ev: Event) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener('click', swallow, true);
      setTimeout(() => window.removeEventListener('click', swallow, true), 450);
    }
    if (s.locked === 'h') {
      if (s.dx < -120) {
        setSwipe(0);
        p.onRemove();
      } else setSwipe(s.dx < -44 ? -88 : 0);
    }
    touch.current = null;
  };

  const changeText =
    display === 'change' ? fmtChange(q?.change, hint) : display === 'marketCap' ? (q?.marketCap ? fmtCompact(q.marketCap) : fmtPct(q?.changePercent)) : fmtPct(q?.changePercent);

  if (p.page) {
    return (
      <div className={`relative overflow-hidden border-b border-line ${p.dropTarget ? 'border-t-2 border-t-accent' : ''}`} {...common}>
        {swipe < 0 && (
          <button className="absolute inset-y-0 right-0 flex w-[140px] items-center justify-end bg-down pr-6 font-semibold text-white" onClick={p.onRemove}>
            Remove
          </button>
        )}
        <div
          className={`relative flex select-none items-center bg-panel px-3 active:bg-hover ${p.compact ? 'gap-2 py-1' : 'gap-2.5 py-2'} ${p.active ? 'bg-hover' : ''}`}
          style={{ transform: `translateX(${swipe}px)`, transition: touch.current ? 'none' : 'transform 0.15s' }}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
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
          <SymbolLogo symbol={p.symbol} size={p.compact ? 24 : 32} />
          <div className="min-w-0 flex-1">
            <div className={`truncate font-semibold leading-tight ${p.compact ? 'text-[14px]' : 'text-[15px]'}`}>{displaySymbol(p.symbol)}</div>
            <div className={`truncate text-muted ${p.compact ? 'text-[11px] leading-tight' : 'text-xs'}`}>{friendlyName(p.symbol) ?? q?.shortName ?? q?.name ?? ''}</div>
          </div>
          {p.showSpark && !p.editing && <Sparkline symbol={p.symbol} range={p.sparkRange} width={64} height={p.sparkHeight} livePrice={p.sparkRange === '1d' ? q?.price : undefined} />}
          {!p.editing ? (
            <div className={`flex shrink-0 flex-col items-end ${p.compact ? '' : 'w-[100px] gap-0.5'}`}>
              {/* Compact rows put price and change side by side to save a line. */}
              <div className={p.compact ? 'flex items-center gap-1.5' : 'contents'}>
                <span key={flashKey} className={`tabular rounded px-1 font-semibold leading-tight ${p.compact ? 'text-[14px]' : 'text-[15px]'} ${flashCls}`}>
                  {fmtPrice(q?.price, hint)}
                </span>
                <button
                  className={`tabular rounded px-1.5 text-right font-semibold text-white ${p.compact ? 'min-w-[70px] py-px text-[12px]' : 'min-w-[78px] py-0.5 text-[13px]'} ${
                    !q || !q.changePercent ? 'bg-muted/60' : q.changePercent > 0 ? 'bg-up' : 'bg-down'
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSettings({ watchlistDisplay: display === 'percent' ? 'change' : display === 'change' ? 'marketCap' : 'percent' });
                  }}
                  title="Tap to switch between % change, change and market cap"
                >
                  {changeText}
                </button>
              </div>
              {ext && (
                <span className={`tabular text-muted ${p.compact ? 'text-[10px] leading-tight' : 'text-[11px]'}`}>
                  {ext.label} {fmtPrice(ext.price, hint)} <span className={changeClass(ext.pct)}>{fmtPct(ext.pct)}</span>
                </span>
              )}
            </div>
          ) : (
            <span className="touch-none p-2 text-muted" onPointerDown={p.onHandleDown} onClick={(e) => e.stopPropagation()}>
              <GripVertical size={20} />
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      {...common}
      onClick={p.onClick}
      className={`group relative grid cursor-pointer select-none items-center gap-2 px-3 text-[13px] hover:bg-hover ${p.compact ? 'py-[3px]' : 'py-[7px]'} ${
        p.active ? 'bg-accent/10' : p.selected ? 'bg-hover' : ''
      } ${p.dropTarget ? 'border-t-2 border-accent' : ''}`}
      style={gridStyle(p.cols, p.showSpark)}
    >
      {p.flag && <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: p.flag }} />}
      <div className="flex min-w-0 items-center gap-2">
        <SymbolLogo symbol={p.symbol} size={p.compact ? 16 : 20} />
        {/* Compact rows keep the extended-hours change on the symbol's line. */}
        <div className={p.compact ? 'flex min-w-0 items-baseline gap-1.5' : 'min-w-0'}>
          <div className={`truncate font-medium ${p.compact ? 'shrink-0' : ''}`}>{displaySymbol(p.symbol)}</div>
          {ext && (
            <div className="tabular truncate text-[10px] text-muted">
              {ext.label} <span className={changeClass(ext.pct)}>{fmtPct(ext.pct)}</span>
            </div>
          )}
        </div>
      </div>
      {p.showSpark && <Sparkline symbol={p.symbol} range={p.sparkRange} width={56} height={p.sparkHeight} livePrice={p.sparkRange === '1d' ? q?.price : undefined} />}
      <span key={flashKey} className={`tabular truncate rounded text-right ${flashCls}`}>
        {fmtPrice(q?.price, hint)}
      </span>
      {p.cols.change && <span className={`tabular truncate text-right ${changeClass(q?.change)}`}>{fmtChange(q?.change, hint)}</span>}
      <span className={`tabular truncate text-right ${changeClass(q?.changePercent)}`}>{fmtPct(q?.changePercent)}</span>
      {p.cols.volume && <span className="tabular truncate text-right text-muted">{fmtCompact(q?.volume)}</span>}
      {p.cols.marketCap && <span className="tabular truncate text-right text-muted">{fmtCompact(q?.marketCap)}</span>}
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
