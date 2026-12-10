import { useNavigate } from 'react-router-dom';
import { Bell, Search } from 'lucide-react';
import { Watchlist } from '../components/Watchlist';
import { MarketStrip } from '../components/MarketStrip';
import { openSymbolSearch } from '../components/SymbolSearch';
import { useIsMobile } from '../hooks/common';
import { useQuoteStore } from '../lib/stream';
import { useAlerts } from '../store/alerts';

export default function WatchlistPage() {
  const nav = useNavigate();
  const mobile = useIsMobile();
  const connected = useQuoteStore((s) => s.connected);
  const alertCount = useAlerts((s) => s.alerts.filter((a) => a.active).length);
  const open = (s: string) => nav(`/symbol/${encodeURIComponent(s)}`);
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col">
      {mobile && (
        <div className="pt-safe flex shrink-0 items-center gap-2 border-b border-line bg-panel px-3 pb-2 pt-2">
          <img src="/icon.svg" className="h-7 w-7 shrink-0" alt="" />
          <button
            className="flex h-9 flex-1 items-center gap-2 rounded-full bg-panel2 px-3 text-sm text-muted active:bg-hover"
            onClick={() => openSymbolSearch({ onSelect: open })}
          >
            <Search size={16} /> Search stocks, crypto, futures…
          </button>
          <span
            title={connected ? 'Live data connected' : 'Connecting…'}
            className={`h-2 w-2 shrink-0 rounded-full ${connected ? 'bg-up' : 'animate-pulse bg-down'}`}
          />
          <button className="icon-btn relative h-9 w-9" onClick={() => nav('/alerts')} aria-label="Alerts">
            <Bell size={20} />
            {alertCount > 0 && (
              <span className="absolute right-0.5 top-0.5 rounded-full bg-accent px-1 text-[10px] font-semibold text-white">
                {alertCount}
              </span>
            )}
          </button>
        </div>
      )}
      {!mobile && (
        <div className="shrink-0">
          <MarketStrip />
        </div>
      )}
      <div className="min-h-0 flex-1 md:m-3 md:mt-0 md:rounded-lg md:border md:border-line">
        <Watchlist
          variant="page"
          onOpen={open}
          onOpenChart={(s) => nav(`/chart/${encodeURIComponent(s)}`)}
          topSlot={mobile ? <MarketStrip compact /> : undefined}
        />
      </div>
    </div>
  );
}
