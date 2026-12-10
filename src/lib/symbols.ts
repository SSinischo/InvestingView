import { fmtExpiryLong, fmtStrike, parseOcc } from '../../shared/options';
// Display names and built-in icons for indices, futures and other tickers that have no company logo.

/** Index tickers in Yahoo's spelling ("^GSPC") → [common short name, full name]. */
const INDICES: Record<string, [string, string]> = {
  '^GSPC': ['S&P 500', 'S&P 500 Index'],
  '^SPX': ['S&P 500', 'S&P 500 Index'],
  '^OEX': ['S&P 100', 'S&P 100 Index'],
  '^SP400': ['S&P 400', 'S&P MidCap 400'],
  '^SP600': ['S&P 600', 'S&P SmallCap 600'],
  '^DJI': ['Dow Jones', 'Dow Jones Industrial Average'],
  '^DJT': ['Dow Transports', 'Dow Jones Transportation Average'],
  '^DJU': ['Dow Utilities', 'Dow Jones Utility Average'],
  '^IXIC': ['Nasdaq', 'Nasdaq Composite'],
  '^NDX': ['Nasdaq 100', 'Nasdaq-100 Index'],
  '^RUT': ['Russell 2000', 'Russell 2000 Index'],
  '^RUI': ['Russell 1000', 'Russell 1000 Index'],
  '^W5000': ['Wilshire 5000', 'Wilshire 5000 Total Market Index'],
  '^NYA': ['NYSE Composite', 'NYSE Composite Index'],
  '^SOX': ['SOX', 'PHLX Semiconductor Index'],
  '^VIX': ['VIX', 'CBOE Volatility Index'],
  '^VXN': ['VXN', 'CBOE Nasdaq-100 Volatility Index'],
  '^IRX': ['US 13W', '13-Week Treasury Bill Yield'],
  '^FVX': ['US 5Y', '5-Year Treasury Yield'],
  '^TNX': ['US 10Y', '10-Year Treasury Yield'],
  '^TYX': ['US 30Y', '30-Year Treasury Yield'],
  '^FTSE': ['FTSE 100', 'FTSE 100 (UK)'],
  '^GDAXI': ['DAX', 'DAX 40 (Germany)'],
  '^FCHI': ['CAC 40', 'CAC 40 (France)'],
  '^STOXX50E': ['Euro Stoxx 50', 'Euro Stoxx 50 (Eurozone)'],
  '^STOXX': ['Stoxx 600', 'Stoxx Europe 600'],
  '^IBEX': ['IBEX 35', 'IBEX 35 (Spain)'],
  '^AEX': ['AEX', 'AEX (Netherlands)'],
  '^SSMI': ['SMI', 'Swiss Market Index'],
  '^N225': ['Nikkei 225', 'Nikkei 225 (Japan)'],
  '^HSI': ['Hang Seng', 'Hang Seng Index (Hong Kong)'],
  '000001.SS': ['SSE Composite', 'Shanghai Composite (China)'],
  '^BSESN': ['Sensex', 'BSE Sensex (India)'],
  '^NSEI': ['Nifty 50', 'Nifty 50 (India)'],
  '^GSPTSE': ['S&P/TSX', 'S&P/TSX Composite (Canada)'],
  '^AXJO': ['ASX 200', 'S&P/ASX 200 (Australia)'],
  '^KS11': ['KOSPI', 'KOSPI (South Korea)'],
  '^TWII': ['TAIEX', 'Taiwan Weighted Index'],
  '^BVSP': ['Ibovespa', 'Ibovespa (Brazil)'],
  '^MXX': ['IPC Mexico', 'S&P/BMV IPC (Mexico)'],
  'DX-Y.NYB': ['DXY', 'US Dollar Index'],
};

/** Futures roots (the part before Yahoo's "=F") → full contract name. */
const FUTURES: Record<string, string> = {
  ES: 'E-mini S&P 500 Futures',
  MES: 'Micro E-mini S&P 500 Futures',
  NQ: 'E-mini Nasdaq-100 Futures',
  MNQ: 'Micro E-mini Nasdaq-100 Futures',
  YM: 'E-mini Dow Futures',
  MYM: 'Micro E-mini Dow Futures',
  RTY: 'E-mini Russell 2000 Futures',
  M2K: 'Micro E-mini Russell 2000 Futures',
  CL: 'Crude Oil (WTI) Futures',
  QM: 'E-mini Crude Oil Futures',
  MCL: 'Micro Crude Oil Futures',
  BZ: 'Brent Crude Oil Futures',
  NG: 'Natural Gas Futures',
  RB: 'RBOB Gasoline Futures',
  HO: 'Heating Oil Futures',
  GC: 'Gold Futures',
  MGC: 'Micro Gold Futures',
  SI: 'Silver Futures',
  SIL: 'Micro Silver Futures',
  HG: 'Copper Futures',
  PL: 'Platinum Futures',
  PA: 'Palladium Futures',
  ZC: 'Corn Futures',
  ZW: 'Wheat Futures',
  KE: 'KC HRW Wheat Futures',
  ZS: 'Soybean Futures',
  ZM: 'Soybean Meal Futures',
  ZL: 'Soybean Oil Futures',
  ZO: 'Oat Futures',
  ZR: 'Rough Rice Futures',
  KC: 'Coffee Futures',
  SB: 'Sugar No. 11 Futures',
  CC: 'Cocoa Futures',
  CT: 'Cotton Futures',
  OJ: 'Orange Juice Futures',
  LBS: 'Lumber Futures',
  LE: 'Live Cattle Futures',
  GF: 'Feeder Cattle Futures',
  HE: 'Lean Hog Futures',
  ZT: '2-Year T-Note Futures',
  ZF: '5-Year T-Note Futures',
  ZN: '10-Year T-Note Futures',
  TN: 'Ultra 10-Year T-Note Futures',
  ZB: '30-Year T-Bond Futures',
  UB: 'Ultra T-Bond Futures',
  DX: 'US Dollar Index Futures',
  '6E': 'Euro FX Futures',
  '6J': 'Japanese Yen Futures',
  '6B': 'British Pound Futures',
  '6A': 'Australian Dollar Futures',
  '6C': 'Canadian Dollar Futures',
  '6S': 'Swiss Franc Futures',
  '6M': 'Mexican Peso Futures',
  BTC: 'Bitcoin Futures',
  MBT: 'Micro Bitcoin Futures',
  ETH: 'Ether Futures',
};

const OTHER: Record<string, string> = {
  'BTC-USD': 'Bitcoin',
  'ETH-USD': 'Ethereum',
  'EURUSD=X': 'EUR/USD',
};

const futuresRoot = (symbol: string) => (symbol.endsWith('=F') ? symbol.slice(0, -2) : null);

/** Short display name for an index ("^GSPC" → "S&P 500"), or undefined for other tickers. */
export const indexName = (symbol: string): string | undefined => INDICES[symbol]?.[0];

/** Full name for indices, futures and a few others we know better than the data feed does. */
export function symbolName(symbol: string): string | undefined {
  const occ = parseOcc(symbol);
  if (occ) return `${occ.underlying.replace(/^\^/, '')} ${fmtExpiryLong(occ.expiry)} $${fmtStrike(occ.strike)} ${occ.type === 'call' ? 'Call' : 'Put'}`;
  const root = futuresRoot(symbol);
  return INDICES[symbol]?.[1] ?? (root ? FUTURES[root] : undefined) ?? OTHER[symbol];
}

// ---------------------------------------------------------------------------------------------
// Built-in icons

export type IconShape = 'drop' | 'flame' | 'zigzag' | 'chip' | 'grain' | 'bean';

export interface IconSpec {
  /** Background colour; with bg2 the circle gets a diagonal gradient (metals). */
  bg: string;
  bg2?: string;
  fg?: string;
  text?: string;
  shape?: IconShape;
}

const SP = '#c8102e';
const NASDAQ = '#0b8bc4';
const DOW = '#1d3d8f';
const RUSSELL = '#6f3fa0';
const TREASURY = '#37474f';
const FX = '#2e7d32';
const LIVESTOCK = '#8d6e63';

const INDEX_ICONS: Record<string, IconSpec> = {
  '^GSPC': { bg: SP, text: '500' },
  '^SPX': { bg: SP, text: '500' },
  '^OEX': { bg: SP, text: '100' },
  '^SP400': { bg: SP, text: '400' },
  '^SP600': { bg: SP, text: '600' },
  '^DJI': { bg: DOW, text: '30' },
  '^DJT': { bg: DOW, text: 'DJT' },
  '^DJU': { bg: DOW, text: 'DJU' },
  '^IXIC': { bg: NASDAQ, text: 'COMP' },
  '^NDX': { bg: NASDAQ, text: '100' },
  '^RUT': { bg: RUSSELL, text: '2K' },
  '^RUI': { bg: RUSSELL, text: '1K' },
  '^W5000': { bg: '#455a64', text: '5K' },
  '^NYA': { bg: '#1565c0', text: 'NYA' },
  '^SOX': { bg: '#00897b', shape: 'chip' },
  '^VIX': { bg: '#ef6c00', shape: 'zigzag' },
  '^VXN': { bg: '#ef6c00', shape: 'zigzag' },
  '^IRX': { bg: TREASURY, text: '13W' },
  '^FVX': { bg: TREASURY, text: '5Y' },
  '^TNX': { bg: TREASURY, text: '10Y' },
  '^TYX': { bg: TREASURY, text: '30Y' },
  'DX-Y.NYB': { bg: FX, text: '$' },
};

const GOLD: IconSpec = { bg: '#f3cf55', bg2: '#b8860b', fg: '#4a3500', text: 'Au' };
const SILVER: IconSpec = { bg: '#e3e7ea', bg2: '#8f999f', fg: '#2f3a40', text: 'Ag' };
const OIL: IconSpec = { bg: '#1c1c1c', shape: 'drop' };

const FUTURES_ICONS: Record<string, IconSpec> = {
  ES: INDEX_ICONS['^GSPC'],
  MES: INDEX_ICONS['^GSPC'],
  NQ: INDEX_ICONS['^NDX'],
  MNQ: INDEX_ICONS['^NDX'],
  YM: INDEX_ICONS['^DJI'],
  MYM: INDEX_ICONS['^DJI'],
  RTY: INDEX_ICONS['^RUT'],
  M2K: INDEX_ICONS['^RUT'],
  CL: OIL,
  QM: OIL,
  MCL: OIL,
  BZ: { bg: '#4e342e', shape: 'drop' },
  NG: { bg: '#1e88e5', shape: 'flame' },
  RB: { bg: '#e65100', shape: 'drop' },
  HO: { bg: '#795548', shape: 'flame' },
  GC: GOLD,
  MGC: GOLD,
  SI: SILVER,
  SIL: SILVER,
  HG: { bg: '#e0915a', bg2: '#9a4f22', text: 'Cu' },
  PL: { bg: '#d5dadf', bg2: '#77838f', fg: '#263238', text: 'Pt' },
  PA: { bg: '#cfd3dc', bg2: '#6f7585', fg: '#263238', text: 'Pd' },
  ZC: { bg: '#f2b705', fg: '#5d4200', shape: 'grain' },
  ZW: { bg: '#c9a227', fg: '#4a3a00', shape: 'grain' },
  KE: { bg: '#c9a227', fg: '#4a3a00', shape: 'grain' },
  ZO: { bg: '#bfa76f', fg: '#3e3420', shape: 'grain' },
  ZR: { bg: '#d7ccc8', fg: '#4e342e', shape: 'grain' },
  ZS: { bg: '#7cb342', shape: 'bean' },
  ZM: { bg: '#7cb342', shape: 'bean' },
  ZL: { bg: '#9ccc65', fg: '#33691e', shape: 'drop' },
  KC: { bg: '#6d4c41', shape: 'bean' },
  CC: { bg: '#4e342e', shape: 'bean' },
  SB: { bg: '#eceff1', fg: '#455a64', text: 'SB' },
  CT: { bg: '#b0bec5', fg: '#263238', text: 'CT' },
  OJ: { bg: '#fb8c00', text: 'OJ' },
  LBS: { bg: '#a1887f', text: 'LBS' },
  LE: { bg: LIVESTOCK, text: 'LE' },
  GF: { bg: LIVESTOCK, text: 'GF' },
  HE: { bg: '#d81b60', text: 'HE' },
  ZT: { bg: TREASURY, text: '2Y' },
  ZF: { bg: TREASURY, text: '5Y' },
  ZN: { bg: TREASURY, text: '10Y' },
  TN: { bg: TREASURY, text: 'U10' },
  ZB: { bg: TREASURY, text: '30Y' },
  UB: { bg: TREASURY, text: 'U30' },
  DX: { bg: FX, text: '$' },
  '6E': { bg: FX, text: '€' },
  '6J': { bg: FX, text: '¥' },
  '6B': { bg: FX, text: '£' },
  '6A': { bg: FX, text: 'A$' },
  '6C': { bg: FX, text: 'C$' },
  '6S': { bg: FX, text: 'Fr' },
  '6M': { bg: FX, text: 'M$' },
  BTC: { bg: '#f7931a', text: '₿' },
  MBT: { bg: '#f7931a', text: '₿' },
  ETH: { bg: '#627eea', text: 'Ξ' },
};

/** A built-in icon for tickers no logo source covers, or undefined to use the logo service. */
export function symbolIcon(symbol: string): IconSpec | undefined {
  if (INDEX_ICONS[symbol]) return INDEX_ICONS[symbol];
  const root = futuresRoot(symbol);
  if (root) return FUTURES_ICONS[root] ?? { bg: '#546e7a', text: root.slice(0, 3) };
  return undefined;
}
