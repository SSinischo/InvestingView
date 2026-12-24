import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { VOLUME_BAR_DEFAULTS, type VolumeBarSettings } from '../components/chart/volumeBars';

export type Theme = 'dark' | 'light' | 'system';
export type UiScale = 'sm' | 'md' | 'lg' | 'xl';
export type UiDensity = 'normal' | 'compact';

/** Routes available as customizable tabs in the mobile bottom bar (the 5th slot is always Menu). */
export const MOBILE_TAB_IDS = [
  '/',
  '/markets',
  '/chart',
  '/screener',
  '/options',
  '/portfolio',
  '/alerts',
  '/heatmap',
  '/news',
  '/calendar',
] as const;
export type MobileTabId = (typeof MOBILE_TAB_IDS)[number];

export const DEFAULT_MOBILE_TABS: MobileTabId[] = ['/', '/markets', '/chart', '/screener'];

export function cleanMobileTabs(tabs: unknown): MobileTabId[] {
  const known = new Set<string>(MOBILE_TAB_IDS);
  const kept = (Array.isArray(tabs) ? tabs : []).filter((x, i, a): x is MobileTabId => known.has(x) && a.indexOf(x) === i);
  if (kept.length >= 4) return kept.slice(0, 4);
  return [...kept, ...DEFAULT_MOBILE_TABS.filter((x) => !kept.includes(x))].slice(0, 4);
}

export const DEFAULT_MARKET_STRIP = ['^GSPC', '^IXIC', '^DJI', '^RUT', '^VIX', 'ES=F', 'NQ=F', 'CL=F', 'GC=F', 'BTC-USD', '^TNX', 'EURUSD=X'];

/** Data columns the watchlist can show, in the user's chosen order (desktop grid; extra stats on list rows). */
export const WL_COLUMN_IDS = [
  'last',
  'change',
  'changePct',
  'volume',
  'avgVolume',
  'relVolume',
  'marketCap',
  'pe',
  'forwardPe',
  'dividendYield',
  'open',
  'high',
  'low',
  'prevClose',
  'dayRange',
  'fiftyTwoWeekHigh',
  'fiftyTwoWeekLow',
  'fiftyTwoWeekChangePercent',
  'earnings',
] as const;
export type WlColumnId = (typeof WL_COLUMN_IDS)[number];

/** Sections of a symbol's summary page that the user can reorder and switch off. */
export const SUMMARY_SECTION_IDS = [
  'trade',
  'earnings',
  'performance',
  'notes',
  'technicals',
  'keyStats',
  'analysts',
  'about',
  'related',
  'news',
] as const;
export type SummarySectionId = (typeof SUMMARY_SECTION_IDS)[number];

/** Saved order, dropping unknown ids and appending sections added since it was saved. */
export function cleanSummaryOrder(order: unknown): SummarySectionId[] {
  const known = new Set<string>(SUMMARY_SECTION_IDS);
  const kept = (Array.isArray(order) ? order : []).filter((x, i, a): x is SummarySectionId => known.has(x) && a.indexOf(x) === i);
  return [...kept, ...SUMMARY_SECTION_IDS.filter((x) => !kept.includes(x))];
}

export type SparkSize = 'sm' | 'md' | 'lg' | 'xl' | 'xxl';

/**
 * Where the extended-hours quote (pre-market, after hours, overnight) appears in watchlists: hidden, "Below" (one line
 * under the change badge; under the symbol in the desktop sidebar) or "Beside" (its own column).
 */
export type ExtMode = 'off' | 'inline' | 'column';
/** Which extended-hours values to show. */
export type ExtFormat = 'pricePct' | 'pct' | 'changePct' | 'change' | 'price';
export type ExtLabel = 'text' | 'icon' | 'none';
/** How a symbol is labelled in a watchlist row. */
export type NameDisplay = 'both' | 'ticker' | 'name' | 'nameFirst';

export interface SettingsState {
  theme: Theme;
  /** Pure black (#000000) dark theme for OLED screens (off by default to preserve classic dark theme). */
  oledBlack: boolean;
  accentColor: string;
  upColor: string;
  downColor: string;
  uiScale: UiScale;
  uiDensity: UiDensity;
  haptics: boolean;
  /** Four customizable mobile bottom tabs (Menu is always 5th). */
  mobileTabs: MobileTabId[];
  /** Which tab `/` opens on mobile (Watchlist by default). */
  mobileStartTab: MobileTabId;
  /** Hide the mobile bottom tab bar on /chart for maximum vertical chart space (off by default). */
  hideTabsOnChart: boolean;
  /**
   * Show Supercharts in landscape on phones whatever way the device is held ('off' by default). 'cw' turns the
   * page so it reads with the phone turned left, 'ccw' with it turned right.
   */
  chartLandscape: 'off' | 'cw' | 'ccw';
  /** Optional override (px) for the iOS standalone top status-bar clearance; null = auto (14px). */
  standaloneTopGap: number | null;
  /** Show the horizontally scrolling market strip on Watchlist & Markets. */
  showMarketStrip: boolean;
  /** Ordered symbols shown in the market strip. */
  marketStripSymbols: string[];
  /** Chart legend & mobile chart display preferences. */
  chartLegendOhlc: boolean;
  chartLegendIndValues: boolean;
  chartMobileCollapseInds: boolean;
  chartIndPriceLabels: boolean;
  /** Symbol page 1D chart: scrubbing shows the change from the touched bar to now (else from the previous close). */
  chartScrubToNow: boolean;
  /** Scrubbing the symbol page chart snaps lightly to the open, close, high, low and round times. */
  chartScrubSnap: boolean;
  /** Home-screen app: a relaunch soon after leaving reopens the last page (else it always starts on the watchlist). */
  resumeLastPage: boolean;
  timezone: string; // 'exchange' | 'local' | IANA name
  extendedHours: boolean;
  showSparklines: boolean;
  sparkRange: '1d' | '5d' | '1mo';
  sparkHeight: SparkSize;
  sparkWidth: SparkSize;
  sparkStyle: 'area' | 'line';
  /** Dashed previous-close (or range start) reference line in the preview. */
  sparkBaseline: boolean;
  /** Fixed preview scale: the full height of every preview in % of the baseline price (the window slides to fit the move); 0 = fit each chart. */
  sparkMaxMove: number;
  /** Denser watchlist rows; only takes effect while the chart previews are hidden. */
  compactRows: boolean;
  /** Ordered data columns. */
  wlColumns: WlColumnId[];
  extMode: ExtMode;
  extFormat: ExtFormat;
  extLabel: ExtLabel;
  /** In the pre/post column, a two-value format (price & %, change & %) on one line or stacked on two. */
  extLines: 'one' | 'two';
  /** Keep showing the post-market move once the market has closed (overnight, weekends). */
  extAfterClose: boolean;
  /** Symbol label on the full list (phones and the Watchlists page). */
  nameDisplay: NameDisplay;
  /** Symbol label in the narrower desktop sidebar. */
  sidebarNameDisplay: NameDisplay;
  wlLogos: boolean;
  /** Briefly highlight the price when a new tick arrives. */
  wlFlash: boolean;
  /** Color the last price green/red by the day's direction. */
  wlColorPrice: boolean;
  /** List rows: change as a filled pill or as colored text. */
  wlBadgeStyle: 'badge' | 'text';
  watchlistDisplay: 'change' | 'percent' | 'marketCap';
  /** Summary page sections, in display order. */
  summaryOrder: SummarySectionId[];
  /** Summary page sections the user switched off. */
  summaryHidden: SummarySectionId[];
  magnet: 'off' | 'weak' | 'strong';
  showGrid: boolean;
  showWatermark: boolean;
  showVolume: boolean;
  showBarCountdown: boolean;
  showPrevClose: boolean;
  showDividends: boolean;
  candleBorders: boolean;
  /** How Volume candles and Equivolume charts size their bars. */
  volumeBars: VolumeBarSettings;
  logoIcons: boolean;
  notifications: boolean;
  sound: boolean;
  sidebarOpen: boolean;
  sidebarTab: string;
  sidebarWidth: number;
  updatedAt: number;
  set: (patch: Partial<Omit<SettingsState, 'set'>>) => void;
}

/** Watchlist display defaults (also what "Reset" restores). */
export const WATCHLIST_DISPLAY_DEFAULTS = {
  showSparklines: true,
  sparkRange: '1d',
  sparkHeight: 'md',
  sparkWidth: 'md',
  sparkStyle: 'area',
  sparkBaseline: true,
  sparkMaxMove: 0,
  compactRows: false,
  wlColumns: ['last', 'change', 'changePct'],
  extMode: 'inline',
  extFormat: 'pricePct',
  extLabel: 'icon',
  extLines: 'two',
  extAfterClose: true,
  nameDisplay: 'both',
  sidebarNameDisplay: 'ticker',
  wlLogos: true,
  wlFlash: true,
  wlColorPrice: false,
  wlBadgeStyle: 'badge',
  watchlistDisplay: 'percent',
} satisfies Partial<SettingsState>;

/** Bump with a step in migrateSettings; synced copies carry it as `_v`. */
export const SETTINGS_VERSION = 4;

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      theme: 'dark',
      oledBlack: false,
      accentColor: '#2962ff',
      upColor: '#089981',
      downColor: '#f23645',
      uiScale: 'md',
      uiDensity: 'normal',
      haptics: true,
      mobileTabs: [...DEFAULT_MOBILE_TABS],
      mobileStartTab: '/',
      hideTabsOnChart: false,
      chartLandscape: 'off',
      standaloneTopGap: null,
      showMarketStrip: true,
      marketStripSymbols: [...DEFAULT_MARKET_STRIP],
      chartLegendOhlc: true,
      chartLegendIndValues: true,
      chartMobileCollapseInds: false,
      chartIndPriceLabels: true,
      chartScrubToNow: true,
      chartScrubSnap: true,
      resumeLastPage: false,
      timezone: 'exchange',
      extendedHours: true,
      ...WATCHLIST_DISPLAY_DEFAULTS,
      wlColumns: [...WATCHLIST_DISPLAY_DEFAULTS.wlColumns],
      summaryOrder: [...SUMMARY_SECTION_IDS],
      summaryHidden: [],
      magnet: 'off',
      showGrid: true,
      showWatermark: true,
      showVolume: true,
      showBarCountdown: true,
      showPrevClose: false,
      showDividends: true,
      candleBorders: true,
      volumeBars: { ...VOLUME_BAR_DEFAULTS },
      logoIcons: true,
      notifications: true,
      sound: true,
      sidebarOpen: true,
      sidebarTab: 'watchlist',
      sidebarWidth: 340,
      updatedAt: 0,
      set: (patch) => set({ ...patch, updatedAt: Date.now() }),
    }),
    { name: 'sv-settings', version: SETTINGS_VERSION, migrate: (p, v) => migrateSettings(p as Record<string, unknown>, v) as unknown as SettingsState },
  ),
);

/**
 * v1 kept watchlist columns as fixed on/off flags; v2 has an ordered list and a separate extended-hours mode.
 * v3 labels the pre/post session with an icon instead of text, to save space.
 * v4 moves the extended-hours quote from its own column to the line below the change, the new default (once: it can be
 * switched back).
 */
export function migrateSettings(p: Record<string, unknown>, version: number) {
  if (!p) return p;
  if (version < 3 && p.extLabel === 'text') p.extLabel = 'icon';
  if (version < 4 && p.extMode === 'column') p.extMode = 'inline';
  if (version >= 2) return p;
  const c = p.watchlistColumns as Partial<Record<'change' | 'volume' | 'marketCap' | 'extended', boolean>> | undefined;
  if (c && !Array.isArray(p.wlColumns)) {
    p.wlColumns = ['last', ...(c.change !== false ? ['change'] : []), 'changePct', ...(c.volume ? ['volume'] : []), ...(c.marketCap ? ['marketCap'] : [])];
    p.extMode = c.extended === false ? 'off' : 'inline';
  }
  delete p.watchlistColumns;
  return p;
}

export function resolvedDark(theme: Theme) {
  return theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
}
