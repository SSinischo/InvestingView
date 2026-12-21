import { create } from 'zustand';
import type { ChartEngine } from './ChartEngine';

/**
 * Seconds back from the newest bar, year-to-date, everything, the latest trading session ("1D"), or the last
 * `sessions` trading days ("5D": a rolling 5 x 24 hours would show barely half that over a weekend).
 */
export type RangeSpec = number | 'ytd' | 'all' | 'session' | { sessions: number };

export interface ReplayState {
  active: boolean;
  selecting: boolean;
  index: number; // last visible bar index
  playing: boolean;
  speed: number; // bars per second
}

interface ChartUi {
  replay: Record<string, ReplayState>;
  setReplay: (id: string, patch: Partial<ReplayState> | null) => void;
}

export const useChartUi = create<ChartUi>((set) => ({
  replay: {},
  setReplay: (id, patch) =>
    set((s) => {
      const replay = { ...s.replay };
      if (patch === null) delete replay[id];
      else replay[id] = { ...(replay[id] ?? { active: true, selecting: true, index: 0, playing: false, speed: 2 }), ...patch };
      return { replay };
    }),
}));

export interface ChartController {
  engine: ChartEngine;
  screenshot: () => void;
  copyScreenshot: () => Promise<void>;
  fit: () => void;
  goToDate: (t: number) => void;
  showRange: (range: RangeSpec) => void;
}

export const controllers = new Map<string, ChartController>();
