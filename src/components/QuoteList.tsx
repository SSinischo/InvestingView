import { memo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuote } from '../lib/stream';
import { changeClass, displaySymbol, fmtCompact, fmtPct, fmtPrice } from '../lib/format';
import { SymbolLogo } from './SymbolLogo';
import { Sparkline } from './Sparkline';
import { friendlyName } from './MarketStrip';
import { useSettings } from '../store/settings';

/** Compact list of live quotes with optional sparklines (Markets page sections). */
export function QuoteList({ symbols, names, showVolume, showCap, spark = true }: { symbols: string[]; names?: Record<string, string>; showVolume?: boolean; showCap?: boolean; spark?: boolean }) {
  return (
    <div>
      {symbols.map((s) => (
        <QuoteRow key={s} symbol={s} name={names?.[s]} showVolume={showVolume} showCap={showCap} spark={spark} />
      ))}
    </div>
  );
}

const QuoteRow = memo(function QuoteRow({ symbol, name, showVolume, showCap, spark }: { symbol: string; name?: string; showVolume?: boolean; showCap?: boolean; spark: boolean }) {
  const q = useQuote(symbol);
  const nav = useNavigate();
  const showSpark = useSettings((s) => s.showSparklines) && spark;
  return (
    <button className="flex w-full items-center gap-3 border-b border-line px-3 py-2 text-left last:border-0 hover:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(symbol)}`)}>
      <SymbolLogo symbol={symbol} size={26} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-semibold">{name ?? friendlyName(symbol) ?? displaySymbol(symbol)}</div>
        <div className="truncate text-[11px] text-muted">{name || friendlyName(symbol) ? displaySymbol(symbol) : (q?.shortName ?? q?.name ?? '')}</div>
      </div>
      {showSpark && <Sparkline symbol={symbol} width={64} height={26} livePrice={q?.price} className="hidden sm:block" />}
      {showVolume && <span className="tabular hidden w-16 text-right text-xs text-muted sm:inline">{fmtCompact(q?.volume)}</span>}
      {showCap && <span className="tabular hidden w-16 text-right text-xs text-muted sm:inline">{fmtCompact(q?.marketCap)}</span>}
      <div className="w-[92px] text-right">
        <div key={q?.tickAt} className={`tabular text-[13px] font-medium ${q?.tickAt && Date.now() - q.tickAt < 1000 ? (q.dir === 1 ? 'flash-up' : 'flash-down') : ''}`}>
          {fmtPrice(q?.price, q?.priceHint)}
        </div>
        <div className={`tabular text-[12px] ${changeClass(q?.changePercent)}`}>{fmtPct(q?.changePercent)}</div>
      </div>
    </button>
  );
});
