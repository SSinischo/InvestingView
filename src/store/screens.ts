import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { uid } from '../lib/format';

export type RangeVal = { min?: number; max?: number };
export type FilterVal = RangeVal | string[];
export type FilterLogic = 'AND' | 'OR';

export interface SavedScreen {
  id: string;
  name: string;
  asset: string;
  region: string;
  filters: Record<string, FilterVal>;
  /** How the filters combine; older screens have none and mean AND. */
  logic?: FilterLogic;
  sort?: { col: string; dir: 'ASC' | 'DESC' };
  /** Column ids, or (older screens) the name of a built-in column set. */
  columns: string | string[];
}

/** A named column layout the user built in the screener. */
export interface ColumnLayout {
  id: string;
  name: string;
  cols: string[];
}

interface ScreensState {
  screens: SavedScreen[];
  layouts: ColumnLayout[];
  /** The screener's current columns, so the layout survives reloads. */
  activeColumns?: string[];
  updatedAt: number;
  save: (s: Omit<SavedScreen, 'id'>, id?: string) => string;
  remove: (id: string) => void;
  saveLayout: (name: string, cols: string[]) => string;
  removeLayout: (id: string) => void;
  setActiveColumns: (cols: string[]) => void;
}

export const useScreens = create<ScreensState>()(
  persist(
    (set) => ({
      screens: [],
      layouts: [],
      updatedAt: 0,
      save: (s, id) => {
        const nid = id ?? uid();
        set((st) => ({ screens: [...st.screens.filter((x) => x.id !== nid), { ...s, id: nid }], updatedAt: Date.now() }));
        return nid;
      },
      remove: (id) => set((st) => ({ screens: st.screens.filter((x) => x.id !== id), updatedAt: Date.now() })),
      saveLayout: (name, cols) => {
        let id = '';
        set((st) => {
          // Saving under an existing name replaces that layout.
          const prev = st.layouts.find((l) => l.name.toLowerCase() === name.toLowerCase());
          id = prev?.id ?? uid();
          const layout = { id, name, cols: [...cols] };
          return { layouts: prev ? st.layouts.map((l) => (l.id === id ? layout : l)) : [...st.layouts, layout], updatedAt: Date.now() };
        });
        return id;
      },
      removeLayout: (id) => set((st) => ({ layouts: st.layouts.filter((l) => l.id !== id), updatedAt: Date.now() })),
      setActiveColumns: (cols) => set({ activeColumns: [...cols], updatedAt: Date.now() }),
    }),
    { name: 'sv-screens', version: 1 },
  ),
);
