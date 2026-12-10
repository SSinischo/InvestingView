import { useNavigate } from 'react-router-dom';
import { Bell, Search } from 'lucide-react';
import { Watchlist } from '../components/Watchlist';
import { MarketStrip } from '../components/MarketStrip';
import { openSymbolSearch } from '../components/SymbolSearch';
import { useIsMobile } from '../hooks/common';
import { useQuoteStore } from '../lib/stream';

export default function WatchlistPage() {
  const nav = useNavigate();
  const mobile = useIsMobile();
  const connected = useQuoteStore((s) => s.connected);
  const open = (s: string) => nav(`/symbol/${encodeURIComponent(s)}`);
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col">
      {mobile && (
        <div className="pt-safe flex shrink-0 items-center gap-2 px-3 pb-1 pt-2">
          <img src="/icon.svg" className="h-7 w-7" alt="" />
          <button
            className="flex h-9 flex-1 items-center gap-2 rounded-full bg-panel2 px-3 text-muted"
            onClick={() => openSymbolSearch({ onSelect: open })}
          >
            <Search size={16} /> Search symbols
          </button>
          <span className={`h-2 w-2 rounded-full ${connected ? 'bg-up' : 'animate-pulse bg-down'}`} />
          <button className="icon-btn h-9 w-9" onClick={() => nav('/alerts')}>
            <Bell size={20} />
          </button>
        </div>
      )}
      <div className="shrink-0">
        <MarketStrip compact={mobile} />
      </div>
      <div className="min-h-0 flex-1 md:m-3 md:mt-0 md:rounded-lg md:border md:border-line">
        <Watchlist variant="page" onOpen={open} onOpenChart={(s) => nav(`/chart/${encodeURIComponent(s)}`)} />
      </div>
    </div>
  );
}
