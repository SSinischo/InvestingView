import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Leg } from '../../shared/options';
import { uid } from '../lib/format';

export interface StrategyLeg extends Leg {
  id: string;
  /** Contract symbol for option legs (links to its chart and quote). */
  symbol?: string;
  /** Excluded legs stay in the list but out of the analysis. */
  off?: boolean;
}

export interface SavedStrategy {
  id: string;
  name: string;
  underlying: string;
  legs: StrategyLeg[];
  /** Underlying price when saved, to show how far it has moved since. */
  spot?: number;
  created: number;
  updated: number;
}

export type ChainCol =
  | 'last'
  | 'chg'
  | 'chgPct'
  | 'bid'
  | 'ask'
  | 'mid'
  | 'spread'
  | 'vol'
  | 'oi'
  | 'volOi'
  | 'iv'
  | 'delta'
  | 'gamma'
  | 'theta'
  | 'vega'
  | 'rho'
  | 'theo'
  | 'edge'
  | 'intrinsic'
  | 'extrinsic'
  | 'breakeven'
  | 'bePct'
  | 'probItm'
  | 'leverage';

export type ChainLayout = 'side' | 'stacked' | 'calls' | 'puts';

export const DEFAULT_COLUMNS: ChainCol[] = ['last', 'chgPct', 'bid', 'ask', 'vol', 'oi', 'iv', 'delta'];
export const DEFAULT_MOBILE_COLUMNS: ChainCol[] = ['bid', 'ask', 'delta'];

interface OptionsState {
  /** Working strategy per underlying. */
  drafts: Record<string, StrategyLeg[]>;
  saved: SavedStrategy[];
  columns: ChainCol[];
  mobileColumns: ChainCol[];
  layout: ChainLayout;
  /** Strikes shown around the money (0 = all). */
  strikes: number;
  /** Volume/open-interest bars behind those cells. */
  bars: boolean;
  updatedAt: number;
  setDraft: (underlying: string, legs: StrategyLeg[]) => void;
  addLeg: (underlying: string, leg: Omit<StrategyLeg, 'id'>) => void;
  saveStrategy: (s: Omit<SavedStrategy, 'id' | 'created' | 'updated'>, id?: string) => string;
  deleteStrategy: (id: string) => void;
  setPrefs: (p: Partial<Pick<OptionsState, 'columns' | 'mobileColumns' | 'layout' | 'strikes' | 'bars'>>) => void;
}

const touch = () => ({ updatedAt: Date.now() });

export const useOptions = create<OptionsState>()(
  persist(
    (set) => ({
      drafts: {},
      saved: [],
      columns: DEFAULT_COLUMNS,
      mobileColumns: DEFAULT_MOBILE_COLUMNS,
      layout: 'side',
      strikes: 20,
      bars: true,
      updatedAt: 0,
      setDraft: (underlying, legs) =>
        set((s) => {
          const drafts = { ...s.drafts };
          if (legs.length) drafts[underlying] = legs;
          else delete drafts[underlying];
          return { drafts, ...touch() };
        }),
      addLeg: (underlying, leg) =>
        set((s) => {
          const cur = s.drafts[underlying] ?? [];
          // Same contract again: merge quantities instead of adding a duplicate row.
          const same = leg.symbol ? cur.find((l) => l.symbol === leg.symbol) : undefined;
          const legs = same
            ? cur.map((l) => (l === same ? { ...l, qty: l.qty + leg.qty } : l)).filter((l) => l.qty !== 0)
            : [...cur, { ...leg, id: uid() }];
          return { drafts: { ...s.drafts, [underlying]: legs }, ...touch() };
        }),
      saveStrategy: (st, id) => {
        const now = Date.now();
        const newId = id ?? uid();
        set((s) => ({
          saved: id
            ? s.saved.map((x) => (x.id === id ? { ...x, ...st, updated: now } : x))
            : [{ ...st, id: newId, created: now, updated: now }, ...s.saved],
          ...touch(),
        }));
        return newId;
      },
      deleteStrategy: (id) => set((s) => ({ saved: s.saved.filter((x) => x.id !== id), ...touch() })),
      setPrefs: (p) => set({ ...p, ...touch() }),
    }),
    { name: 'sv-options', version: 1 },
  ),
);
