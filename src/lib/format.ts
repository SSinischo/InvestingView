import { indexName } from './symbols';
import { optionDisplay, parseOcc } from '../../shared/options';

export const isNum =(v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function priceDecimals(price: number | undefined, hint?: number): number {
  if (price !== undefined && isNum(price)) {
    const a = Math.abs(price);
    if (a !== 0 && a < 0.0001) return 8;
    if (a !== 0 && a < 0.01) return 6;
    if (a !== 0 && a < 1) return Math.max(4, hint ?? 0);
  }
  if (hint !== undefined && hint >= 0 && hint <= 8) return hint;
  return 2;
}

export function fmtPrice(v: number | undefined | null, hint?: number): string {
  if (!isNum(v)) return '—';
  const d = priceDecimals(v, hint);
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

/**
 * A price change, signed. With `ref` (the price it's a change of) it uses the price's decimals, so a $300 stock's
 * move reads +0.87 rather than +0.8650, and float noise like -0.00000021 reads 0.00.
 */
export function fmtChange(v: number | undefined | null, hint?: number, ref?: number | null): string {
  if (!isNum(v)) return '—';
  if (!isNum(ref)) return (v > 0 ? '+' : '') + fmtPrice(v, hint);
  const d = priceDecimals(ref, hint);
  const r = Math.abs(v) < 0.5 * 10 ** -d ? 0 : v;
  return (r > 0 ? '+' : '') + r.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtPct(v: number | undefined | null, digits = 2, sign = true): string {
  if (!isNum(v)) return '—';
  // No "-0.00%" for a move that rounds away.
  if (Math.abs(v) < 0.5 * 10 ** -digits) v = 0;
  return (sign && v > 0 ? '+' : '') + v.toFixed(digits) + '%';
}

export function fmtCompact(v: number | undefined | null, digits = 2): string {
  if (!isNum(v)) return '—';
  const a = Math.abs(v);
  const s = v < 0 ? '-' : '';
  if (a >= 1e12) return s + (a / 1e12).toFixed(digits) + 'T';
  if (a >= 1e9) return s + (a / 1e9).toFixed(digits) + 'B';
  if (a >= 1e6) return s + (a / 1e6).toFixed(digits) + 'M';
  if (a >= 1e3) return s + (a / 1e3).toFixed(digits) + 'K';
  return s + a.toFixed(a < 10 && a % 1 ? 2 : 0);
}

export function fmtNum(v: number | undefined | null, digits = 2): string {
  if (!isNum(v)) return '—';
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtDate(
  ms: number | undefined,
  opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' },
) {
  if (!ms) return '—';
  return new Date(ms).toLocaleDateString('en-US', opts);
}

export function fmtTime(ms: number | undefined, tz?: string) {
  if (!ms) return '—';
  return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
}

export function timeAgo(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return fmtDate(ms);
}

export const changeClass = (v: number | undefined | null) => (!isNum(v) || v === 0 ? 'text-muted' : v > 0 ? 'up' : 'down');

/**
 * Display ticker without Yahoo-specific spellings, e.g. "BTC-USD" -> "BTCUSD", "ES=F" -> "ES1!",
 * and indices by their common name ("^GSPC" -> "S&P 500").
 */
export function displaySymbol(symbol: string): string {
  const occ = parseOcc(symbol);
  if (occ) return optionDisplay(occ);
  const index = indexName(symbol);
  if (index) return index;
  if (symbol.endsWith('=F')) return symbol.replace('=F', '1!');
  if (symbol.endsWith('=X')) return symbol.replace('=X', '');
  if (/^[A-Z0-9]+-(USD|USDT|EUR|BTC|ETH|GBP)$/.test(symbol)) return symbol.replace('-', '');
  return symbol;
}

export function typeLabel(type: string | undefined): string {
  switch (type) {
    case 'EQUITY':
      return 'Stock';
    case 'ETF':
      return 'ETF';
    case 'INDEX':
      return 'Index';
    case 'CRYPTOCURRENCY':
      return 'Crypto';
    case 'CURRENCY':
      return 'Forex';
    case 'FUTURE':
      return 'Futures';
    case 'MUTUALFUND':
      return 'Fund';
    case 'OPTION':
      return 'Option';
    default:
      return type ?? '';
  }
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function downloadFile(name: string, content: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]+/g, '_');
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // iOS Safari / home-screen PWA prompts "Do you want to download?" and reads the blob only after the user confirms.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
