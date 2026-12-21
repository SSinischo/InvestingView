import { useMemo, useState } from 'react';
import { NEWS_FEEDS, NewsList } from '../components/NewsList';
import { PageHeader } from '../components/PageHeader';
import { Tabs } from '../components/ui';
import { useActiveList, isSection } from '../store/watchlists';
import { useAsync, useScrollMemory } from '../hooks/common';
import { fetchCalendar } from '../lib/api';

type Tab = 'top' | 'watchlist' | 'stocks' | 'earnings' | 'economy' | 'tech' | 'commodities' | 'crypto';

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Tickers reporting around today (largest first), used as the Earnings news feed. */
function useEarningsTickers(enabled: boolean) {
  return useAsync(
    async () => {
      if (!enabled) return [] as string[];
      const from = iso(new Date(Date.now() - 2 * 86400_000));
      const to = iso(new Date(Date.now() + 3 * 86400_000));
      const r = await fetchCalendar('earnings', from, to, 0, 100);
      return r.rows
        .filter((x) => typeof x.ticker === 'string' && !String(x.ticker).includes('.'))
        .sort((a, b) => Number(b.intradaymarketcap ?? 0) - Number(a.intradaymarketcap ?? 0))
        .slice(0, 12)
        .map((x) => String(x.ticker));
    },
    [enabled],
  );
}

export default function NewsPage() {
  const [tab, setTab] = useState<Tab>('top');
  const scrollRef = useScrollMemory<HTMLDivElement>(`news:${tab}`);
  const list = useActiveList();
  const symbols = useMemo(() => list.items.filter((i) => !isSection(i)).slice(0, 30), [list.items]);
  const earn = useEarningsTickers(tab === 'earnings');
  const feed = tab === 'watchlist' ? symbols : tab === 'earnings' ? (earn.data ?? []) : [...NEWS_FEEDS[tab]];
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="News" back>
        <Tabs
          className="border-b-0 px-1"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'top', label: 'Top stories' },
            { id: 'watchlist', label: 'My watchlist' },
            { id: 'stocks', label: 'Stocks' },
            { id: 'earnings', label: 'Earnings' },
            { id: 'economy', label: 'Economy & rates' },
            { id: 'tech', label: 'Tech' },
            { id: 'commodities', label: 'Commodities' },
            { id: 'crypto', label: 'Crypto' },
          ]}
        />
      </PageHeader>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-3xl px-3">
          {feed.length ? (
            <NewsList key={tab} symbols={feed} count={tab === 'watchlist' ? 10 : 20} limit={80} />
          ) : tab === 'earnings' && earn.loading ? (
            <div className="space-y-3 py-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-16 animate-pulse rounded bg-panel2" />
              ))}
            </div>
          ) : (
            <div className="py-10 text-center text-sm text-muted">{tab === 'watchlist' ? 'Add symbols to your watchlist to see their news here.' : 'No news found.'}</div>
          )}
        </div>
      </div>
    </div>
  );
}
