import { memo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuote } from '../lib/stream';
import { changeClass, displaySymbol, fmtPct, fmtPrice } from '../lib/format';
import { Sparkline } from './Sparkline';

export const INDEX_STRIP = ['^GSPC', '^IXIC', '^DJI', '^RUT', '^VIX', 'ES=F', 'NQ=F', 'CL=F', 'GC=F', 'BTC-USD', '^TNX', 'EURUSD=X'];
const NAMES: Record<string, string> = {
  '^GSPC': 'S&P 500',
  '^IXIC': 'Nasdaq',
  '^DJI': 'Dow 30',
  '^RUT': 'Russell 2000',
  '^VIX': 'VIX',
  'ES=F': 'S&P Futures',
  'NQ=F': 'Nasdaq Futures',
  'CL=F': 'Crude Oil',
  'GC=F': 'Gold',
  'BTC-USD': 'Bitcoin',
  '^TNX': '10-Yr Yield',
  'EURUSD=X': 'EUR/USD',
};
export const friendlyName = (s: string) => NAMES[s];

/** Horizontally scrolling cards for major markets (Yahoo Finance app style). */
export function MarketStrip({ symbols = INDEX_STRIP, compact = false }: { symbols?: string[]; compact?: boolean }) {
  return (
    <div className={`no-scrollbar flex gap-2 overflow-x-auto px-3 ${compact ? 'py-1.5' : 'py-2'}`}>
      {symbols.map((s) => (
        <MarketCard key={s} symbol={s} compact={compact} />
      ))}
    </div>
  );
}

const MarketCard = memo(function MarketCard({ symbol, compact }: { symbol: string; compact: boolean }) {
  const q = useQuote(symbol);
  const nav = useNavigate();
  return (
    <button
      onClick={() => nav(`/symbol/${encodeURIComponent(symbol)}`)}
      className={`flex shrink-0 flex-col rounded-lg border border-line bg-panel text-left transition-transform hover:bg-hover active:scale-[0.98] ${
        compact ? 'px-2.5 py-1.5' : 'px-3 py-2'
      }`}
      style={{ width: compact ? 124 : 150 }}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="truncate text-[11px] font-semibold">{NAMES[symbol] ?? displaySymbol(symbol)}</span>
      </div>
      <div className={`tabular font-semibold ${compact ? 'text-[13px]' : 'mt-0.5 text-sm'}`}>{fmtPrice(q?.price, q?.priceHint)}</div>
      <div className="flex items-center justify-between gap-1">
        <span className={`tabular text-[11px] font-medium ${changeClass(q?.changePercent)}`}>{fmtPct(q?.changePercent)}</span>
        {compact && <Sparkline symbol={symbol} width={44} height={16} livePrice={q?.price} />}
      </div>
      {!compact && <Sparkline symbol={symbol} width={124} height={26} className="mt-1" livePrice={q?.price} />}
    </button>
  );
});
