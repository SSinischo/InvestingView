import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { uid } from '../lib/format';

export type DrawingType =
  | 'trendline'
  | 'ray'
  | 'extended'
  | 'infoline'
  | 'arrow'
  | 'hline'
  | 'hray'
  | 'vline'
  | 'crossline'
  | 'channel'
  | 'rect'
  | 'ellipse'
  | 'triangle'
  | 'path'
  | 'brush'
  | 'fib'
  | 'fibext'
  | 'pitchfork'
  | 'long'
  | 'short'
  | 'pricerange'
  | 'daterange'
  | 'measure'
  | 'text'
  | 'callout'
  | 'arrowup'
  | 'arrowdown'
  | 'flag';

export interface DPoint {
  t: number; // unix seconds (UTC), may be fractional/extrapolated
  p: number;
}

export interface DrawingStyle {
  color: string;
  width: number;
  dash: 0 | 1 | 2;
  fill?: string;
  fillOpacity?: number;
  text?: string;
  fontSize?: number;
  extendLeft?: boolean;
  extendRight?: boolean;
  showLabel?: boolean;
  levels?: number[];
}

export interface Drawing {
  id: string;
  type: DrawingType;
  points: DPoint[];
  style: DrawingStyle;
  locked?: boolean;
  hidden?: boolean;
  createdAt: number;
}

interface DrawingsState {
  bySymbol: Record<string, Drawing[]>;
  updatedAt: number;
  past: { symbol: string; list: Drawing[] }[];
  future: { symbol: string; list: Drawing[] }[];
  add: (symbol: string, d: Omit<Drawing, 'id' | 'createdAt'>) => string;
  update: (symbol: string, id: string, patch: Partial<Drawing>, record?: boolean) => void;
  remove: (symbol: string, id: string) => void;
  clear: (symbol: string) => void;
  checkpoint: (symbol: string) => void;
  undo: () => void;
  redo: () => void;
}

export const useDrawings = create<DrawingsState>()(
  persist(
    (set, get) => {
      const snap = (symbol: string) => ({
        past: [...get().past, { symbol, list: get().bySymbol[symbol] ?? [] }].slice(-100),
        future: [],
      });
      const put = (symbol: string, list: Drawing[]) => ({ bySymbol: { ...get().bySymbol, [symbol]: list }, updatedAt: Date.now() });
      return {
        bySymbol: {},
        updatedAt: 0,
        past: [],
        future: [],
        add: (symbol, d) => {
          const id = uid();
          set({ ...snap(symbol), ...put(symbol, [...(get().bySymbol[symbol] ?? []), { ...d, id, createdAt: Date.now() }]) });
          return id;
        },
        update: (symbol, id, patch, record = true) =>
          set({
            ...(record ? snap(symbol) : {}),
            ...put(
              symbol,
              (get().bySymbol[symbol] ?? []).map((d) => (d.id === id ? { ...d, ...patch, style: { ...d.style, ...patch.style } } : d)),
            ),
          }),
        remove: (symbol, id) => set({ ...snap(symbol), ...put(symbol, (get().bySymbol[symbol] ?? []).filter((d) => d.id !== id)) }),
        clear: (symbol) => set({ ...snap(symbol), ...put(symbol, []) }),
        checkpoint: (symbol) => set(snap(symbol)),
        undo: () => {
          const { past, future, bySymbol } = get();
          const last = past[past.length - 1];
          if (!last) return;
          set({
            past: past.slice(0, -1),
            future: [...future, { symbol: last.symbol, list: bySymbol[last.symbol] ?? [] }],
            bySymbol: { ...bySymbol, [last.symbol]: last.list },
            updatedAt: Date.now(),
          });
        },
        redo: () => {
          const { past, future, bySymbol } = get();
          const next = future[future.length - 1];
          if (!next) return;
          set({
            future: future.slice(0, -1),
            past: [...past, { symbol: next.symbol, list: bySymbol[next.symbol] ?? [] }],
            bySymbol: { ...bySymbol, [next.symbol]: next.list },
            updatedAt: Date.now(),
          });
        },
      };
    },
    { name: 'sv-drawings', version: 1, partialize: (s) => ({ bySymbol: s.bySymbol, updatedAt: s.updatedAt }) },
  ),
);
