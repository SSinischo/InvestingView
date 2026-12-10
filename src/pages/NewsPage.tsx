import { useMemo, useState } from 'react';
import { NewsList } from '../components/NewsList';
import { Tabs } from '../components/ui';
import { useActiveList, isSection } from '../store/watchlists';

type Tab = 'top' | 'watchlist' | 'stocks' | 'economy' | 'crypto' | 'earnings' | 'tech';

const QUERIES: Record<Exclude<Tab, 'watchlist'>, string> = {
  top: 'stock market',
  stocks: 'stocks',
  economy: 'economy federal reserve',
  crypto: 'crypto bitcoin',
  earnings: 'earnings',
  tech: 'technology stocks',
};

export default function NewsPage() {
  const [tab, setTab] = useState<Tab>('top');
  const list = useActiveList();
  const symbols = useMemo(() => list.items.filter((i) => !isSection(i)).slice(0, 30), [list.items]);
  return (
    <div className="flex h-full flex-col">
      <div className="pt-safe shrink-0 border-b border-line">
        <h1 className="px-3 pt-2 text-lg font-bold">News</h1>
        <Tabs
          className="px-1"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'top', label: 'Top stories' },
            { id: 'watchlist', label: 'My watchlist' },
            { id: 'stocks', label: 'Stocks' },
            { id: 'economy', label: 'Economy' },
            { id: 'earnings', label: 'Earnings' },
            { id: 'tech', label: 'Tech' },
            { id: 'crypto', label: 'Crypto' },
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-3">
          {tab === 'watchlist' ? <NewsList symbols={symbols} count={15} /> : <NewsList query={QUERIES[tab]} count={50} />}
        </div>
      </div>
    </div>
  );
}
