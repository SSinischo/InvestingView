import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { uid } from '../lib/format';

export type RangeVal = { min?: number; max?: number };
export type FilterVal = RangeVal | string[];

export interface SavedScreen {
  id: string;
  name: string;
  asset: string;
  region: string;
  filters: Record<string, FilterVal>;
  sort?: { col: string; dir: 'ASC' | 'DESC' };
  columns: string;
}

interface ScreensState {
  screens: SavedScreen[];
  updatedAt: number;
  save: (s: Omit<SavedScreen, 'id'>, id?: string) => string;
  remove: (id: string) => void;
}

export const useScreens = create<ScreensState>()(
  persist(
    (set) => ({
      screens: [],
      updatedAt: 0,
      save: (s, id) => {
        const nid = id ?? uid();
        set((st) => ({ screens: [...st.screens.filter((x) => x.id !== nid), { ...s, id: nid }], updatedAt: Date.now() }));
        return nid;
      },
      remove: (id) => set((st) => ({ screens: st.screens.filter((x) => x.id !== id), updatedAt: Date.now() })),
    }),
    { name: 'sv-screens', version: 1 },
  ),
);
