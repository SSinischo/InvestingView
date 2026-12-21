import { memo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuoteStore, useSubscribe, visibleRef } from '../lib/stream';
import { changeClass, displaySymbol, fmtCompact, fmtPct, fmtPrice } from '../lib/format';
import { SymbolLogo } from './SymbolLogo';
import { Sparkline } from './Sparkline';
import { indexName, symbolName } from '../lib/symbols';
import { useSettings } from '../store/settings';

/** Compact list of live quotes with optional sparklines (Markets page sections). */
export function QuoteList({
  symbols,
  names,
  showVolume,
  showCap,
  spark = true,
  regularSession = false,
}: {
  symbols: string[];
  names?: Record<string, string>;
  showVolume?: boolean;
  showCap?: boolean;
  spark?: boolean;
  /** When true, show the last regular session's price/change/volume even after overnight rollover (e.g. Day Gainers/Losers). */
  regularSession?: boolean;
}) {
  useSubscribe(symbols, 'list');
  return (
    <div>
      {symbols.map((s) => (
        <QuoteRow key={s} symbol={s} name={names?.[s]} showVolume={showVolume} showCap={showCap} spark={spark} regularSession={regularSession} />
      ))}
    </div>
  );
}

const QuoteRow = memo(function QuoteRow({
  symbol,
  name,
  showVolume,
  showCap,
  spark,
  regularSession,
}: {
  symbol: string;
  name?: string;
  showVolume?: boolean;
  showCap?: boolean;
  spark: boolean;
  regularSession: boolean;
}) {
  const q = useQuoteStore((s) => s.quotes[symbol]);
  const nav = useNavigate();
  const showSpark = useSettings((s) => s.showSparklines) && spark;
  const flashOn = useSettings((s) => s.wlFlash);
  const ticker = displaySymbol(symbol);
  const label = name ?? symbolName(symbol);
  const price = regularSession && q?.reg ? q.reg.price : q?.price;
  const changePct = regularSession && q?.reg ? q.reg.changePercent : q?.changePercent;
  const vol = regularSession && q?.reg ? q.reg.volume : q?.volume;
  // Indices already display by name ("S&P 500"), so they keep it as the title and show the full name below.
  const [title, subtitle] = indexName(symbol)
    ? [ticker, label ?? q?.name ?? '']
    : label
      ? [label, ticker]
      : [ticker, q?.shortName ?? q?.name ?? ''];
  return (
    <button ref={visibleRef(symbol)} data-stale={q?.stale} className="flex w-full items-center gap-3 border-b border-line px-3 py-2 text-left last:border-0 hover:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(symbol)}`)}>
      <SymbolLogo symbol={symbol} size={26} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-semibold">{title}</div>
        <div className="truncate text-[11px] text-muted">{subtitle}</div>
      </div>
      {showSpark && <Sparkline symbol={symbol} width={64} height={26} livePrice={q?.reg ? undefined : q?.price} className="hidden sm:block" />}
      {showVolume && <span className="tabular hidden w-16 text-right text-xs text-muted sm:inline">{fmtCompact(vol)}</span>}
      {showCap && <span className="tabular hidden w-16 text-right text-xs text-muted sm:inline">{fmtCompact(q?.marketCap)}</span>}
      <div className="w-[92px] text-right">
        <div key={flashOn ? q?.tickAt : undefined} className={`tabular text-[13px] font-medium ${flashOn && q?.tickAt && Date.now() - q.tickAt < 1000 ? (q.dir === 1 ? 'flash-up' : q.dir === -1 ? 'flash-down' : '') : ''}`}>
          {fmtPrice(price, q?.priceHint)}
        </div>
        <div className={`tabular text-[12px] ${changeClass(changePct)}`}>{fmtPct(changePct)}</div>
      </div>
    </button>
  );
});
