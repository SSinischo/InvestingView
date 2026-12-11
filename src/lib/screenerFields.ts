import type { ScreenerFilter } from '../../shared/types';
import type { FilterVal, RangeVal } from '../store/screens';
import { fmtCompact, isNum } from './format';

/** The screener's filter fields, regions and pre-built screens, shared with dynamic watchlists. */
export type Asset = 'EQUITY' | 'ETF' | 'CRYPTO' | 'PREDEFINED';

export interface FieldDef {
  id: string;
  label: string;
  field: string;
  kind: 'range' | 'multi';
  unit?: '%' | '$' | '';
  presets?: { label: string; min?: number; max?: number }[];
  options?: { value: string; label: string }[];
  assets: Asset[];
}

export const B = 1e9,
  M = 1e6;
export const SECTORS = ['Technology', 'Financial Services', 'Healthcare', 'Consumer Cyclical', 'Communication Services', 'Industrials', 'Consumer Defensive', 'Energy', 'Basic Materials', 'Real Estate', 'Utilities'];

export const FIELDS: FieldDef[] = [
  {
    id: 'mcap',
    label: 'Market cap',
    field: 'intradaymarketcap',
    kind: 'range',
    unit: '$',
    assets: ['EQUITY'],
    presets: [
      { label: 'Mega (>200B)', min: 200 * B },
      { label: 'Large (10B–200B)', min: 10 * B, max: 200 * B },
      { label: 'Mid (2B–10B)', min: 2 * B, max: 10 * B },
      { label: 'Small (300M–2B)', min: 300 * M, max: 2 * B },
      { label: 'Micro (50M–300M)', min: 50 * M, max: 300 * M },
      { label: 'Nano (<50M)', max: 50 * M },
    ],
  },
  { id: 'aum', label: 'Net assets', field: 'fundnetassets', kind: 'range', unit: '$', assets: ['ETF'], presets: [{ label: '>10B', min: 10 * B }, { label: '>1B', min: B }, { label: '>100M', min: 100 * M }, { label: '<100M', max: 100 * M }] },
  { id: 'price', label: 'Price', field: 'intradayprice', kind: 'range', unit: '$', assets: ['EQUITY', 'ETF'], presets: [{ label: 'Under $5', max: 5 }, { label: '$5–$10', min: 5, max: 10 }, { label: '$10–$50', min: 10, max: 50 }, { label: '$50–$100', min: 50, max: 100 }, { label: 'Over $100', min: 100 }] },
  { id: 'chg', label: 'Change %', field: 'percentchange', kind: 'range', unit: '%', assets: ['EQUITY', 'ETF'], presets: [{ label: 'Up > 10%', min: 10 }, { label: 'Up > 5%', min: 5 }, { label: 'Up > 2%', min: 2 }, { label: 'Up', min: 0 }, { label: 'Down', max: 0 }, { label: 'Down > 2%', max: -2 }, { label: 'Down > 5%', max: -5 }, { label: 'Down > 10%', max: -10 }] },
  { id: 'vol', label: 'Volume', field: 'dayvolume', kind: 'range', assets: ['EQUITY', 'ETF'], presets: [{ label: '> 100K', min: 1e5 }, { label: '> 500K', min: 5e5 }, { label: '> 1M', min: M }, { label: '> 5M', min: 5 * M }, { label: '> 20M', min: 20 * M }] },
  { id: 'avgvol', label: 'Avg volume (3M)', field: 'avgdailyvol3m', kind: 'range', assets: ['EQUITY', 'ETF'], presets: [{ label: '> 100K', min: 1e5 }, { label: '> 500K', min: 5e5 }, { label: '> 1M', min: M }, { label: '> 5M', min: 5 * M }] },
  { id: 'pe', label: 'P/E (TTM)', field: 'peratio.lasttwelvemonths', kind: 'range', assets: ['EQUITY'], presets: [{ label: 'Under 15', min: 0, max: 15 }, { label: '15–25', min: 15, max: 25 }, { label: '25–50', min: 25, max: 50 }, { label: 'Over 50', min: 50 }] },
  // Yahoo can't screen on forward P/E; the server filters the largest matches itself.
  { id: 'fpe', label: 'Forward P/E', field: 'forward_pe', kind: 'range', assets: ['EQUITY'], presets: [{ label: 'Under 10', min: 0, max: 10 }, { label: 'Under 15', min: 0, max: 15 }, { label: '15–25', min: 15, max: 25 }, { label: '25–50', min: 25, max: 50 }, { label: 'Over 50', min: 50 }] },
  { id: 'peg', label: 'PEG ratio', field: 'pegratio_5y', kind: 'range', assets: ['EQUITY'], presets: [{ label: 'Under 1', min: 0, max: 1 }, { label: '1–2', min: 1, max: 2 }, { label: 'Over 2', min: 2 }] },
  { id: 'pb', label: 'Price/book', field: 'pricebookratio.quarterly', kind: 'range', assets: ['EQUITY'], presets: [{ label: 'Under 1', min: 0, max: 1 }, { label: '1–3', min: 1, max: 3 }, { label: 'Over 3', min: 3 }] },
  { id: 'dy', label: 'Dividend yield', field: 'forward_dividend_yield', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: '> 1%', min: 1 }, { label: '> 2%', min: 2 }, { label: '> 3%', min: 3 }, { label: '> 5%', min: 5 }, { label: '> 8%', min: 8 }] },
  { id: 'divgrowth', label: 'Dividend growth years', field: 'consecutive_years_of_dividend_growth_count', kind: 'range', assets: ['EQUITY'], presets: [{ label: '5+ years', min: 5 }, { label: '10+ years', min: 10 }, { label: '25+ (aristocrats)', min: 25 }] },
  { id: 'epsg', label: 'EPS growth (TTM)', field: 'epsgrowth.lasttwelvemonths', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: 'Positive', min: 0 }, { label: '> 10%', min: 10 }, { label: '> 25%', min: 25 }, { label: '> 50%', min: 50 }, { label: 'Negative', max: 0 }] },
  { id: 'revg', label: 'Revenue growth (1Y)', field: 'totalrevenues1yrgrowth.lasttwelvemonths', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: 'Positive', min: 0 }, { label: '> 10%', min: 10 }, { label: '> 25%', min: 25 }, { label: '> 50%', min: 50 }] },
  { id: 'qrevg', label: 'Quarterly revenue growth', field: 'quarterlyrevenuegrowth.quarterly', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: 'Positive', min: 0 }, { label: '> 10%', min: 10 }, { label: '> 25%', min: 25 }] },
  { id: 'roe', label: 'Return on equity', field: 'returnonequity.lasttwelvemonths', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: 'Positive', min: 0 }, { label: '> 10%', min: 10 }, { label: '> 20%', min: 20 }, { label: '> 30%', min: 30 }] },
  { id: 'margin', label: 'Net margin', field: 'netincomemargin.lasttwelvemonths', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: 'Positive', min: 0 }, { label: '> 10%', min: 10 }, { label: '> 20%', min: 20 }] },
  { id: 'beta', label: 'Beta', field: 'beta', kind: 'range', assets: ['EQUITY'], presets: [{ label: 'Under 0.5', max: 0.5 }, { label: '0.5–1', min: 0.5, max: 1 }, { label: '1–1.5', min: 1, max: 1.5 }, { label: 'Over 1.5', min: 1.5 }] },
  { id: 'w52', label: '52-week change', field: 'fiftytwowkpercentchange', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: 'Up > 50%', min: 50 }, { label: 'Up > 20%', min: 20 }, { label: 'Up', min: 0 }, { label: 'Down', max: 0 }, { label: 'Down > 20%', max: -20 }, { label: 'Down > 50%', max: -50 }] },
  { id: 'short', label: 'Short % of float', field: 'short_percentage_of_float.value', kind: 'range', unit: '%', assets: ['EQUITY'], presets: [{ label: '> 5%', min: 5 }, { label: '> 10%', min: 10 }, { label: '> 20%', min: 20 }, { label: '> 30%', min: 30 }] },
  { id: 'sector', label: 'Sector', field: 'sector', kind: 'multi', assets: ['EQUITY'], options: SECTORS.map((s) => ({ value: s, label: s })) },
  {
    id: 'exchange',
    label: 'Exchange',
    field: 'exchange',
    kind: 'multi',
    assets: ['EQUITY', 'ETF'],
    options: [
      { value: 'NMS', label: 'NASDAQ Global Select' },
      { value: 'NGM', label: 'NASDAQ Global Market' },
      { value: 'NCM', label: 'NASDAQ Capital Market' },
      { value: 'NYQ', label: 'NYSE' },
      { value: 'ASE', label: 'NYSE American' },
      { value: 'PCX', label: 'NYSE Arca' },
      { value: 'BTS', label: 'Cboe BZX' },
      { value: 'PNK', label: 'OTC Markets' },
    ],
  },
];

export const REGIONS: [string, string][] = [
  ['us', 'United States'],
  ['ca', 'Canada'],
  ['gb', 'United Kingdom'],
  ['de', 'Germany'],
  ['fr', 'France'],
  ['it', 'Italy'],
  ['es', 'Spain'],
  ['nl', 'Netherlands'],
  ['ch', 'Switzerland'],
  ['se', 'Sweden'],
  ['jp', 'Japan'],
  ['hk', 'Hong Kong'],
  ['cn', 'China'],
  ['tw', 'Taiwan'],
  ['kr', 'South Korea'],
  ['in', 'India'],
  ['sg', 'Singapore'],
  ['au', 'Australia'],
  ['br', 'Brazil'],
  ['mx', 'Mexico'],
];

export const PREDEFINED: [string, string][] = [
  ['day_gainers', 'Day gainers'],
  ['day_losers', 'Day losers'],
  ['most_actives', 'Most active'],
  ['small_cap_gainers', 'Small cap gainers'],
  ['aggressive_small_caps', 'Aggressive small caps'],
  ['growth_technology_stocks', 'Growth tech'],
  ['undervalued_growth_stocks', 'Undervalued growth'],
  ['undervalued_large_caps', 'Undervalued large caps'],
  ['most_shorted_stocks', 'Most shorted'],
  ['portfolio_anchors', 'Portfolio anchors'],
  ['solid_large_growth_funds', 'Large growth funds'],
  ['solid_midcap_growth_funds', 'Mid-cap growth funds'],
  ['conservative_foreign_funds', 'Conservative foreign funds'],
  ['high_yield_bond', 'High yield bond funds'],
  ['top_mutual_funds', 'Top mutual funds'],
];

export function toFilters(vals: Record<string, FilterVal>, asset: Asset): ScreenerFilter[] {
  const out: ScreenerFilter[] = [];
  for (const [id, val] of Object.entries(vals)) {
    const def = FIELDS.find((f) => f.id === id);
    if (!def || !def.assets.includes(asset)) continue;
    if (Array.isArray(val)) {
      if (val.length) out.push({ field: def.field, op: 'in', value: val });
    } else {
      const { min, max } = val as RangeVal;
      if (isNum(min) && isNum(max)) out.push({ field: def.field, op: 'btwn', value: [min, max] });
      else if (isNum(min)) out.push({ field: def.field, op: 'gt', value: min });
      else if (isNum(max)) out.push({ field: def.field, op: 'lt', value: max });
    }
  }
  return out;
}

export function describe(def: FieldDef, val: FilterVal): string {
  if (Array.isArray(val)) return val.length === 1 ? (def.options?.find((o) => o.value === val[0])?.label ?? val[0]) : `${val.length} selected`;
  const preset = def.presets?.find((p) => p.min === val.min && p.max === val.max);
  if (preset) return preset.label;
  const f = (x: number) => (def.unit === '%' ? `${x}%` : def.unit === '$' && x >= 1e6 ? `$${fmtCompact(x)}` : def.unit === '$' ? `$${x}` : fmtCompact(x));
  if (isNum(val.min) && isNum(val.max)) return `${f(val.min)}–${f(val.max)}`;
  if (isNum(val.min)) return `> ${f(val.min)}`;
  if (isNum(val.max)) return `< ${f(val.max)}`;
  return 'Any';
}
