import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { uid } from '../lib/format';
import type { ScriptLang, ScriptMeta } from '../indicators/script';

export type ChartType =
  | 'candles'
  | 'hollow'
  | 'bars'
  | 'heikin'
  | 'line'
  | 'linemarkers'
  | 'step'
  | 'area'
  | 'hlcarea'
  | 'baseline'
  | 'columns'
  | 'hilo'
  | 'volcandles'
  | 'equivolume';

export const CHART_TYPES: { id: ChartType; label: string }[] = [
  { id: 'bars', label: 'Bars' },
  { id: 'candles', label: 'Candles' },
  { id: 'hollow', label: 'Hollow candles' },
  { id: 'heikin', label: 'Heikin Ashi' },
  { id: 'line', label: 'Line' },
  { id: 'linemarkers', label: 'Line with markers' },
  { id: 'step', label: 'Step line' },
  { id: 'area', label: 'Area' },
  { id: 'hlcarea', label: 'HLC area' },
  { id: 'baseline', label: 'Baseline' },
  { id: 'columns', label: 'Columns' },
  { id: 'hilo', label: 'High-low' },
  { id: 'volcandles', label: 'Volume candles' },
  { id: 'equivolume', label: 'Equivolume' },
];

export interface PlotStyle {
  color?: string;
  width?: number;
  visible?: boolean;
  style?: 0 | 1 | 2 | 3; // solid, dotted, dashed, large dashed
}

export interface IndicatorInstance {
  id: string;
  type: string;
  inputs: Record<string, number | string | boolean>;
  styles: Record<string, PlotStyle>;
  visible: boolean;
  /** Source code for user scripts (type === 'script'). */
  script?: string;
  /** Script language; missing means the older JavaScript mode. */
  scriptLang?: ScriptLang;
  scriptMeta?: ScriptMeta;
}

export interface SavedScript {
  id: string;
  name: string;
  code: string;
  lang: ScriptLang;
  updated: number;
}

export interface CompareItem {
  symbol: string;
  color: string;
}

export type ScaleMode = 'normal' | 'log' | 'percent' | 'indexed';

export interface ChartState {
  id: string;
  symbol: string;
  interval: string;
  type: ChartType;
  indicators: IndicatorInstance[];
  compare: CompareItem[];
  scale: ScaleMode;
  invert?: boolean;
}

export type GridId = '1' | '2v' | '2h' | '3v' | '3h' | '1-2' | '2-1' | '4' | '6' | '8' | '9' | '12' | '16';

export const GRIDS: { id: GridId; count: number; cols: string; rows: string; areas?: string[] }[] = [
  { id: '1', count: 1, cols: '1fr', rows: '1fr' },
  { id: '2v', count: 2, cols: '1fr 1fr', rows: '1fr' },
  { id: '2h', count: 2, cols: '1fr', rows: '1fr 1fr' },
  { id: '3v', count: 3, cols: '1fr 1fr 1fr', rows: '1fr' },
  { id: '3h', count: 3, cols: '1fr', rows: '1fr 1fr 1fr' },
  { id: '1-2', count: 3, cols: '1fr 1fr', rows: '1fr 1fr', areas: ['"a b" "a c"'] },
  { id: '2-1', count: 3, cols: '1fr 1fr', rows: '1fr 1fr', areas: ['"a a" "b c"'] },
  { id: '4', count: 4, cols: '1fr 1fr', rows: '1fr 1fr' },
  { id: '6', count: 6, cols: '1fr 1fr 1fr', rows: '1fr 1fr' },
  { id: '8', count: 8, cols: '1fr 1fr 1fr 1fr', rows: '1fr 1fr' },
  { id: '9', count: 9, cols: '1fr 1fr 1fr', rows: '1fr 1fr 1fr' },
  { id: '12', count: 12, cols: '1fr 1fr 1fr 1fr', rows: '1fr 1fr 1fr' },
  { id: '16', count: 16, cols: '1fr 1fr 1fr 1fr', rows: '1fr 1fr 1fr 1fr' },
];

export interface SyncOptions {
  symbol: boolean;
  interval: boolean;
  crosshair: boolean;
  time: boolean;
}

export interface Layout {
  id: string;
  name: string;
  grid: GridId;
  charts: ChartState[];
  sync: SyncOptions;
}

export interface IndicatorTemplate {
  id: string;
  name: string;
  indicators: Omit<IndicatorInstance, 'id'>[];
}

export const newChart = (symbol = 'AAPL', interval = '1D', extra: Partial<ChartState> = {}): ChartState => ({
  id: uid(),
  symbol,
  interval,
  type: 'candles',
  indicators: [],
  compare: [],
  scale: 'normal',
  ...extra,
});

const DEFAULT_LAYOUT: Layout = {
  id: 'default',
  name: 'Default layout',
  grid: '1',
  charts: [newChart('AAPL', '1D')],
  sync: { symbol: false, interval: false, crosshair: true, time: false },
};

interface ChartsStore {
  layouts: Layout[];
  activeLayoutId: string;
  activeIndex: number;
  detail: ChartState; // chart on the symbol detail page
  templates: IndicatorTemplate[];
  favoriteIntervals: string[];
  favoriteIndicators: string[];
  /** Saved indicator scripts (synced with the rest of the chart settings). */
  scripts: SavedScript[];
  updatedAt: number;
  setActiveLayout: (id: string) => void;
  setActiveIndex: (i: number) => void;
  updateChart: (index: number, patch: Partial<ChartState>) => void;
  updateDetail: (patch: Partial<ChartState>) => void;
  setGrid: (grid: GridId) => void;
  setSync: (patch: Partial<SyncOptions>) => void;
  createLayout: (name: string, copyFrom?: Layout) => void;
  renameLayout: (id: string, name: string) => void;
  deleteLayout: (id: string) => void;
  saveTemplate: (name: string, indicators: IndicatorInstance[]) => void;
  deleteTemplate: (id: string) => void;
  toggleFavoriteInterval: (iv: string) => void;
  toggleFavoriteIndicator: (id: string) => void;
  saveScript: (s: Omit<SavedScript, 'id' | 'updated'> & { id?: string; asNew?: boolean }) => string;
  deleteScript: (id: string) => void;
}

/** Scripts saved before they moved into this store lived under their own key, in JavaScript. */
function legacyScripts(): SavedScript[] {
  try {
    const raw = JSON.parse(localStorage.getItem('sv-scripts') ?? '[]') as { name: string; code: string }[];
    return raw.map((r) => ({ id: uid(), name: r.name, code: r.code, lang: 'js' as const, updated: 0 }));
  } catch {
    return [];
  }
}

const touch = () => ({ updatedAt: Date.now() });

export const useCharts = create<ChartsStore>()(
  persist(
    (set, get) => ({
      layouts: [DEFAULT_LAYOUT],
      activeLayoutId: 'default',
      activeIndex: 0,
      detail: newChart('AAPL', '1D', {
        type: 'area',
      }),
      templates: [],
      favoriteIntervals: ['1m', '5m', '15m', '1h', '4h', '1D', '1W'],
      favoriteIndicators: [],
      scripts: typeof localStorage === 'undefined' ? [] : legacyScripts(),
      updatedAt: 0,
      setActiveLayout: (id) => set({ activeLayoutId: id, activeIndex: 0, ...touch() }),
      setActiveIndex: (i) => set({ activeIndex: i }),
      updateChart: (index, patch) =>
        set((s) => ({
          ...touch(),
          layouts: s.layouts.map((l) => {
            if (l.id !== s.activeLayoutId) return l;
            const charts = l.charts.map((c, i) => {
              if (i === index) return { ...c, ...patch };
              // Propagate symbol / interval to other charts when synced.
              const p: Partial<ChartState> = {};
              if (l.sync.symbol && patch.symbol) p.symbol = patch.symbol;
              if (l.sync.interval && patch.interval) p.interval = patch.interval;
              return Object.keys(p).length ? { ...c, ...p } : c;
            });
            return { ...l, charts };
          }),
        })),
      updateDetail: (patch) => set((s) => ({ detail: { ...s.detail, ...patch }, ...touch() })),
      setGrid: (grid) =>
        set((s) => ({
          ...touch(),
          layouts: s.layouts.map((l) => {
            if (l.id !== s.activeLayoutId) return l;
            const count = GRIDS.find((g) => g.id === grid)!.count;
            const charts = [...l.charts];
            const base = charts[s.activeIndex] ?? charts[0] ?? newChart('AAPL', '1D');
            while (charts.length < count) charts.push(newChart(base.symbol, base.interval, { type: base.type }));
            return { ...l, grid, charts };
          }),
          activeIndex: Math.min(s.activeIndex, GRIDS.find((g) => g.id === grid)!.count - 1),
        })),
      setSync: (patch) =>
        set((s) => ({ ...touch(), layouts: s.layouts.map((l) => (l.id === s.activeLayoutId ? { ...l, sync: { ...l.sync, ...patch } } : l)) })),
      createLayout: (name, copyFrom) => {
        const id = uid();
        const base = copyFrom ?? DEFAULT_LAYOUT;
        const layout: Layout = { ...structuredClone(base), id, name, charts: base.charts.map((c) => ({ ...structuredClone(c), id: uid() })) };
        set((s) => ({ layouts: [...s.layouts, layout], activeLayoutId: id, activeIndex: 0, ...touch() }));
      },
      renameLayout: (id, name) => set((s) => ({ layouts: s.layouts.map((l) => (l.id === id ? { ...l, name } : l)), ...touch() })),
      deleteLayout: (id) => {
        const layouts = get().layouts.filter((l) => l.id !== id);
        if (!layouts.length) layouts.push({ ...DEFAULT_LAYOUT, id: uid() });
        set((s) => ({ layouts, activeLayoutId: s.activeLayoutId === id ? layouts[0].id : s.activeLayoutId, activeIndex: 0, ...touch() }));
      },
      saveTemplate: (name, indicators) =>
        set((s) => ({
          templates: [...s.templates, { id: uid(), name, indicators: indicators.map(({ id: _id, ...rest }) => structuredClone(rest)) }],
          ...touch(),
        })),
      deleteTemplate: (id) => set((s) => ({ templates: s.templates.filter((t) => t.id !== id), ...touch() })),
      toggleFavoriteInterval: (iv) =>
        set((s) => ({
          favoriteIntervals: s.favoriteIntervals.includes(iv) ? s.favoriteIntervals.filter((x) => x !== iv) : [...s.favoriteIntervals, iv],
          ...touch(),
        })),
      toggleFavoriteIndicator: (id) =>
        set((s) => ({
          favoriteIndicators: s.favoriteIndicators.includes(id) ? s.favoriteIndicators.filter((x) => x !== id) : [...s.favoriteIndicators, id],
          ...touch(),
        })),
      saveScript: (sc) => {
        const id = sc.asNew ? uid() : (sc.id ?? get().scripts.find((x) => x.name === sc.name)?.id ?? uid());
        const next: SavedScript = { id, name: sc.name, code: sc.code, lang: sc.lang, updated: Date.now() };
        set((s) => ({ scripts: [...s.scripts.filter((x) => x.id !== id), next], ...touch() }));
        return id;
      },
      deleteScript: (id) => set((s) => ({ scripts: s.scripts.filter((x) => x.id !== id), ...touch() })),
    }),
    { name: 'sv-charts', version: 1 },
  ),
);

export function useActiveLayout() {
  return useCharts((s) => s.layouts.find((l) => l.id === s.activeLayoutId) ?? s.layouts[0]);
}
