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
  // Phones: one header row (list name, live dot, search, alerts, add, menu) so the list starts high on screen.
  const headerRight = mobile ? (
    <>
      <span
        title={connected ? 'Live data connected' : 'Connecting…'}
        aria-label={connected ? 'Live data connected' : 'Connecting'}
        className={`mx-1 h-2 w-2 shrink-0 rounded-full ${connected ? 'bg-up' : 'animate-pulse bg-down'}`}
      />
      <button className="icon-btn h-9 w-9" onClick={() => openSymbolSearch({ onSelect: open })} aria-label="Search symbols" title="Search symbols">
        <Search size={20} />
      </button>
      <button className="icon-btn relative h-9 w-9" onClick={() => nav('/alerts')} aria-label="Alerts" title="Alerts">
        <Bell size={20} />
        {alertCount > 0 && <span className="absolute right-0.5 top-0.5 rounded-full bg-accent px-1 text-[10px] font-semibold text-white">{alertCount}</span>}
      </button>
    </>
  ) : undefined;
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col">
      {!mobile && (
        <div className="shrink-0">
          <MarketStrip />
        </div>
      )}
      <div className={`min-h-0 flex-1 ${mobile ? '' : 'md:m-3 md:mt-0 md:rounded-lg md:border md:border-line'}`}>
        <Watchlist
          variant="page"
          onOpen={open}
          onOpenChart={(s) => nav(`/chart/${encodeURIComponent(s)}`)}
          topSlot={mobile ? <MarketStrip compact /> : undefined}
          headerRight={headerRight}
        />
      </div>
    </div>
  );
}
