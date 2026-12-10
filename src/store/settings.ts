import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Theme = 'dark' | 'light' | 'system';

export interface WatchlistColumns {
  last: boolean;
  change: boolean;
  changePct: boolean;
  volume: boolean;
  extended: boolean;
  marketCap: boolean;
}

export type SparkHeight = 'sm' | 'md' | 'lg' | 'xl';

export interface SettingsState {
  theme: Theme;
  upColor: string;
  downColor: string;
  timezone: string; // 'exchange' | 'local' | IANA name
  extendedHours: boolean;
  showSparklines: boolean;
  sparkRange: '1d' | '5d' | '1mo';
  sparkHeight: SparkHeight;
  /** Denser watchlist rows; only takes effect while the chart previews are hidden. */
  compactRows: boolean;
  watchlistColumns: WatchlistColumns;
  watchlistDisplay: 'change' | 'percent' | 'marketCap';
  magnet: 'off' | 'weak' | 'strong';
  showGrid: boolean;
  showWatermark: boolean;
  showVolume: boolean;
  showBarCountdown: boolean;
  showPrevClose: boolean;
  showDividends: boolean;
  candleBorders: boolean;
  logoIcons: boolean;
  notifications: boolean;
  sound: boolean;
  sidebarOpen: boolean;
  sidebarTab: string;
  sidebarWidth: number;
  updatedAt: number;
  set: (patch: Partial<Omit<SettingsState, 'set'>>) => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      theme: 'dark',
      upColor: '#089981',
      downColor: '#f23645',
      timezone: 'exchange',
      extendedHours: true,
      showSparklines: true,
      sparkRange: '1d',
      sparkHeight: 'md',
      compactRows: false,
      watchlistColumns: { last: true, change: true, changePct: true, volume: false, extended: true, marketCap: false },
      watchlistDisplay: 'percent',
      magnet: 'off',
      showGrid: true,
      showWatermark: true,
      showVolume: true,
      showBarCountdown: true,
      showPrevClose: false,
      showDividends: true,
      candleBorders: true,
      logoIcons: true,
      notifications: true,
      sound: true,
      sidebarOpen: true,
      sidebarTab: 'watchlist',
      sidebarWidth: 340,
      updatedAt: 0,
      set: (patch) => set({ ...patch, updatedAt: Date.now() }),
    }),
    { name: 'sv-settings', version: 1 },
  ),
);

export function resolvedDark(theme: Theme) {
  return theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
}
