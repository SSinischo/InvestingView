import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Check, ChevronDown, Copy, FolderOpen, LayoutGrid, List, Pencil, PanelRightClose, PanelRightOpen, Plus, Trash2 } from 'lucide-react';
import { ChartWidget } from '../components/chart/ChartWidget';
import { ChartToolbar } from '../components/chart/ChartToolbar';
import { DrawingToolbar, MobileDrawingButton } from '../components/chart/DrawingToolbar';
import { ChartSidebar, SIDEBAR_TABS, type SidebarTab } from '../components/ChartSidebar';
import { GRIDS, useActiveLayout, useCharts, type ChartState, type GridId } from '../store/charts';
import { useSettings } from '../store/settings';
import { useDrawings, type DrawingType } from '../store/drawings';
import { useIsMobile } from '../hooks/common';
import { openSymbolSearch } from '../components/SymbolSearch';
import { Modal, Popover, Toggle, confirmDialog, promptText, useMenu } from '../components/ui';
import { Watchlist } from '../components/Watchlist';
import { parseInterval } from '../lib/intervals';
import { isSection, useWatchlists } from '../store/watchlists';
import { openAlertDialog } from '../components/AlertDialog';
import { controllers } from '../components/chart/chartUi';
import { useQuoteStore } from '../lib/stream';

function GridIcon({ id }: { id: GridId }) {
  const g = GRIDS.find((x) => x.id === id)!;
  return (
    <span className="grid h-5 w-6 gap-[2px]" style={{ gridTemplateColumns: g.cols, gridTemplateRows: g.rows, gridTemplateAreas: g.areas?.[0] }}>
      {Array.from({ length: g.count }, (_, i) => (
        <span key={i} className="rounded-[1px] border border-current" style={g.areas ? { gridArea: 'abc'[i] } : undefined} />
      ))}
    </span>
  );
}

export default function ChartPage() {
  const params = useParams();
  const nav = useNavigate();
  const mobile = useIsMobile();
  const layout = useActiveLayout();
  const store = useCharts();
  const settings = useSettings();
  const [tool, setTool] = useState<DrawingType | null>(null);
  const [hidden, setHidden] = useState(false);
  const [keep, setKeep] = useState(false);
  const [fs, setFs] = useState(false);
  const [wlSheet, setWlSheet] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => resizeCleanupRef.current?.(), []);
  const layoutMenu = useMenu();
  const savedMenu = useMenu();
  const activeIndex = Math.min(store.activeIndex, layout.charts.length - 1);
  const grid = GRIDS.find((g) => g.id === layout.grid)!;
  const visibleCharts = mobile ? [layout.charts[activeIndex]] : layout.charts.slice(0, grid.count);
  const active = layout.charts[activeIndex];

  const update = useCallback((i: number, patch: Partial<ChartState>) => useCharts.getState().updateChart(i, patch), []);
  const getActive = useCallback(() => {
    const s = useCharts.getState();
    const l = s.layouts.find((x) => x.id === s.activeLayoutId) ?? s.layouts[0];
    return l.charts[Math.min(s.activeIndex, l.charts.length - 1)];
  }, []);

  // Route param sets the active chart's symbol
  useEffect(() => {
    if (params.symbol && decodeURIComponent(params.symbol) !== active.symbol) update(activeIndex, { symbol: decodeURIComponent(params.symbol) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.symbol]);

  // Keep URL in sync with the active chart's symbol (only after it changes, so deep links win on mount).
  const prevSymbol = useRef(active?.symbol);
  useEffect(() => {
    if (!active) return;
    const changed = prevSymbol.current !== active.symbol;
    prevSymbol.current = active.symbol;
    if (!params.symbol || (changed && decodeURIComponent(params.symbol) !== active.symbol)) nav(`/chart/${encodeURIComponent(active.symbol)}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.symbol]);

  // Keyboard shortcuts (TradingView-like)
  useEffect(() => {
    const fn = async (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input,textarea,select') || document.querySelector('.fixed.inset-0.z-50, .fixed.inset-0.z-\\[60\\]')) return;
      const cur = getActive();
      if (e.key === 'Escape') {
        setTool(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        useDrawings.getState().undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        useDrawings.getState().redo();
      } else if (e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setTool('hline');
      } else if (e.altKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        setTool('trendline');
      } else if (e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setTool('fib');
      } else if (e.altKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        setTool('vline');
      } else if (e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        openAlertDialog({ symbol: cur.symbol, price: useQuoteStore.getState().quotes[cur.symbol]?.price });
      } else if (e.altKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        update(activeIndex, { scale: cur.scale === 'log' ? 'normal' : 'log' });
      } else if (e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        update(activeIndex, { scale: cur.scale === 'percent' ? 'normal' : 'percent' });
      } else if (e.altKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        update(activeIndex, { invert: !cur.invert });
      } else if (e.altKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        const ctrl = controllers.get(cur.id);
        ctrl?.engine.autoScale();
        ctrl?.engine.showLastBars(160);
      } else if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Space / Shift+Space steps through the active watchlist (classic TradingView shortcut).
        const wl = useWatchlists.getState();
        const list = wl.lists.find((l) => l.id === wl.activeId) ?? wl.lists[0];
        const syms = list ? list.items.filter((i) => !isSection(i)) : [];
        if (syms.length > 1) {
          e.preventDefault();
          const idx = syms.indexOf(cur.symbol);
          const next = syms[(idx + (e.shiftKey ? -1 : 1) + syms.length) % syms.length];
          update(activeIndex, { symbol: next });
        }
      } else if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setHelpOpen(true);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[a-z]$/i.test(e.key)) {
        e.preventDefault();
        openSymbolSearch({ initial: e.key.toUpperCase(), onSelect: (s) => update(activeIndex, { symbol: s }) });
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[0-9]$/.test(e.key)) {
        e.preventDefault();
        const v = await promptText('Change interval (e.g. 5, 15m, 4h, 1D)', e.key);
        if (v) update(activeIndex, { interval: parseInterval(/^\d+$/.test(v) ? `${v}m` : v).id });
      }
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [activeIndex, update, getActive]);

  useEffect(() => {
    const fn = () => setFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', fn);
    return () => document.removeEventListener('fullscreenchange', fn);
  }, []);

  const toggleFs = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => setFs(false));
    } else if (!mobile && rootRef.current?.requestFullscreen) {
      rootRef.current.requestFullscreen().catch(() => setFs((v) => !v));
    } else {
      // Mobile / Safari PWA CSS-fullscreen fallback (hides the toolbar/chrome or expands chart view).
      setFs((v) => !v);
    }
  };

  const sidebarTab = (settings.sidebarTab as SidebarTab) ?? 'watchlist';

  return (
    <div ref={rootRef} className={`flex h-full flex-col bg-panel ${mobile ? 'pt-safe' : ''} ${fs && !document.fullscreenElement ? 'fixed inset-0 z-40 px-safe pb-safe' : ''}`}>
      <ChartToolbar
        chart={active}
        onChange={(p) => update(activeIndex, p)}
        getChart={getActive}
        compact={mobile}
        fullscreen={{ on: fs, toggle: toggleFs }}
        right={
          mobile ? (
            <>
              <MobileDrawingButton tool={tool} setTool={setTool} symbol={active.symbol} />
              <button className="icon-btn" title="Watchlist" onClick={() => setWlSheet(true)}>
                <List size={18} />
              </button>
            </>
          ) : (
            <>
              <button className="icon-btn" title="Layout" onClick={(e) => layoutMenu.show(e.currentTarget)}>
                <LayoutGrid size={18} />
              </button>
              <button className="flex h-8 max-w-[160px] items-center gap-1 rounded px-2 text-[13px] hover:bg-hover" onClick={(e) => savedMenu.show(e.currentTarget)} title="Saved layouts">
                <span className="truncate">{layout.name}</span>
                <ChevronDown size={14} />
              </button>
            </>
          )
        }
      />
      <div className="flex min-h-0 flex-1">
        {!mobile && <DrawingToolbar tool={tool} setTool={setTool} symbol={active.symbol} hidden={hidden} setHidden={setHidden} keep={keep} setKeep={setKeep} />}
        <div
          className="grid min-h-0 min-w-0 flex-1 gap-px bg-line"
          style={mobile ? { gridTemplateColumns: '1fr', gridTemplateRows: '1fr' } : { gridTemplateColumns: grid.cols, gridTemplateRows: grid.rows, gridTemplateAreas: grid.areas?.[0] }}
        >
          {visibleCharts.map((c, i) => {
            const idx = mobile ? activeIndex : i;
            return (
              <div key={c.id} className="min-h-0 min-w-0" style={grid.areas && !mobile ? { gridArea: 'abc'[i] } : undefined}>
                <ChartWidget
                  chart={c}
                  onChange={(p) => update(idx, p)}
                  active={idx === activeIndex}
                  onActivate={() => idx !== useCharts.getState().activeIndex && useCharts.getState().setActiveIndex(idx)}
                  tool={idx === activeIndex ? tool : null}
                  setTool={setTool}
                  showRangeBar={grid.count === 1 || mobile}
                  syncCrosshair={layout.sync.crosshair && grid.count > 1}
                  syncTime={layout.sync.time && grid.count > 1}
                  hideDrawings={hidden}
                  keepDrawing={keep}
                  border={grid.count > 1 && !mobile}
                />
              </div>
            );
          })}
        </div>
        {!mobile && settings.sidebarOpen && (
          <>
            <div
              className="w-1 shrink-0 cursor-col-resize bg-line hover:bg-accent/50"
              onPointerDown={(e) => {
                resizeCleanupRef.current?.();
                const startX = e.clientX,
                  startW = useSettings.getState().sidebarWidth;
                const move = (ev: PointerEvent) => useSettings.getState().set({ sidebarWidth: Math.min(700, Math.max(240, startW - (ev.clientX - startX))) });
                const up = () => {
                  window.removeEventListener('pointermove', move);
                  window.removeEventListener('pointerup', up);
                  window.removeEventListener('pointercancel', up);
                  resizeCleanupRef.current = null;
                };
                resizeCleanupRef.current = up;
                window.addEventListener('pointermove', move);
                window.addEventListener('pointerup', up);
                window.addEventListener('pointercancel', up);
              }}
            />
            <aside className="min-h-0 shrink-0 overflow-hidden" style={{ width: settings.sidebarWidth }}>
              <ChartSidebar tab={sidebarTab} chart={active} onSymbol={(s) => update(activeIndex, { symbol: s })} onChange={(p) => update(activeIndex, p)} />
            </aside>
          </>
        )}
        {!mobile && (
          <div className="flex w-[46px] shrink-0 flex-col items-center gap-1 border-l border-line py-1">
            {SIDEBAR_TABS.map((t) => (
              <button
                key={t.id}
                className={`icon-btn h-10 w-10 ${settings.sidebarOpen && sidebarTab === t.id ? 'active bg-hover' : ''}`}
                title={t.label}
                onClick={() => settings.set(settings.sidebarOpen && sidebarTab === t.id ? { sidebarOpen: false } : { sidebarOpen: true, sidebarTab: t.id })}
              >
                <t.icon size={20} />
              </button>
            ))}
            <div className="flex-1" />
            <button className="icon-btn h-10 w-10" title="Toggle sidebar" onClick={() => settings.set({ sidebarOpen: !settings.sidebarOpen })}>
              {settings.sidebarOpen ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
            </button>
          </div>
        )}
      </div>

      <Popover anchor={layoutMenu.anchor} open={layoutMenu.open} onClose={layoutMenu.close} align="right">
        <div className="w-64 p-3">
          <div className="mb-2 text-xs font-semibold uppercase text-muted">Chart layout</div>
          <div className="grid grid-cols-5 gap-2">
            {GRIDS.map((g) => (
              <button
                key={g.id}
                title={`${g.count} chart${g.count > 1 ? 's' : ''}`}
                className={`flex h-9 items-center justify-center rounded border ${layout.grid === g.id ? 'border-accent text-accent' : 'border-line text-muted hover:text-fg'}`}
                onClick={() => store.setGrid(g.id)}
              >
                <GridIcon id={g.id} />
              </button>
            ))}
          </div>
          <div className="mb-1 mt-3 text-xs font-semibold uppercase text-muted">Sync in layout</div>
          <Toggle label="Symbol" checked={layout.sync.symbol} onChange={(v) => store.setSync({ symbol: v })} />
          <Toggle label="Interval" checked={layout.sync.interval} onChange={(v) => store.setSync({ interval: v })} />
          <Toggle label="Crosshair" checked={layout.sync.crosshair} onChange={(v) => store.setSync({ crosshair: v })} />
          <Toggle label="Time" checked={layout.sync.time} onChange={(v) => store.setSync({ time: v })} />
        </div>
      </Popover>

      <Popover anchor={savedMenu.anchor} open={savedMenu.open} onClose={savedMenu.close} align="right">
        <div className="w-64 py-1">
          {store.layouts.map((l) => (
            <button
              key={l.id}
              className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-hover"
              onClick={() => {
                store.setActiveLayout(l.id);
                savedMenu.close();
              }}
            >
              <span className="w-4">{l.id === layout.id && <Check size={14} className="text-accent" />}</span>
              <span className="flex-1 truncate">{l.name}</span>
              <span className="text-xs text-muted">{GRIDS.find((g) => g.id === l.grid)?.count}</span>
            </button>
          ))}
          <div className="my-1 border-t border-line" />
          <button
            className="flex w-full items-center gap-2 px-3 py-2 hover:bg-hover"
            onClick={async () => {
              savedMenu.close();
              const n = await promptText('New layout name', 'New layout');
              if (n) store.createLayout(n);
            }}
          >
            <Plus size={15} /> Create new layout
          </button>
          <button
            className="flex w-full items-center gap-2 px-3 py-2 hover:bg-hover"
            onClick={async () => {
              savedMenu.close();
              const n = await promptText('Layout name', `${layout.name} copy`);
              if (n) store.createLayout(n, layout);
            }}
          >
            <Copy size={15} /> Make a copy
          </button>
          <button
            className="flex w-full items-center gap-2 px-3 py-2 hover:bg-hover"
            onClick={async () => {
              savedMenu.close();
              const n = await promptText('Rename layout', layout.name);
              if (n) store.renameLayout(layout.id, n);
            }}
          >
            <Pencil size={15} /> Rename
          </button>
          <button
            className="flex w-full items-center gap-2 px-3 py-2 text-down hover:bg-hover"
            onClick={async () => {
              savedMenu.close();
              if (await confirmDialog(`Delete layout "${layout.name}"?`)) store.deleteLayout(layout.id);
            }}
          >
            <Trash2 size={15} /> Delete layout
          </button>
          <div className="px-3 py-1 text-[11px] text-muted">
            <FolderOpen size={11} className="mr-1 inline" /> Layouts auto-save, with no limit on how many you keep.
          </div>
        </div>
      </Popover>

      <Modal open={wlSheet} onClose={() => setWlSheet(false)} full>
        <div className="h-[calc(var(--dvh)*80)]">
          <Watchlist
            variant="page"
            activeSymbol={active.symbol}
            onOpen={(s) => {
              update(activeIndex, { symbol: s });
              setWlSheet(false);
            }}
          />
        </div>
      </Modal>

      <Modal open={helpOpen} onClose={() => setHelpOpen(false)} title="Keyboard shortcuts" width={420}>
        <div className="divide-y divide-line px-4 py-2 text-sm">
          {[
            ['Ctrl/⌘ + K', 'Symbol search'],
            ['Any letter', 'Change symbol'],
            ['Any number', 'Change interval'],
            ['Space / Shift + Space', 'Next / previous watchlist symbol'],
            ['Alt + A', 'Create alert on active symbol'],
            ['Alt + T / H / V / F', 'Trend / Horizontal / Vertical / Fib'],
            ['Alt + L / P / I', 'Log / Percent / Invert scale'],
            ['Alt + R', 'Reset chart view'],
            ['Ctrl/⌘ + Z / Y', 'Undo / redo drawing'],
            ['Delete / Esc', 'Delete selected / cancel tool'],
          ].map(([k, v]) => (
            <div key={k} className="flex items-center justify-between py-2">
              <span className="text-muted">{v}</span>
              <kbd className="rounded bg-panel2 px-2 py-0.5 text-xs">{k}</kbd>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
