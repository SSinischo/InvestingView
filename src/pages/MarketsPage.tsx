import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { MarketStrip } from '../components/MarketStrip';
import { QuoteList } from '../components/QuoteList';
import { NEWS_FEEDS, NewsList } from '../components/NewsList';
import { Tabs } from '../components/ui';
import { useAsync, useIsMobile } from '../hooks/common';
import { fetchPredefined, fetchTrending } from '../lib/api';
import { useQuotesMap } from '../lib/stream';
import { changeClass, fmtPct } from '../lib/format';
import { openSymbolSearch } from '../components/SymbolSearch';
import { Watchlist } from '../components/Watchlist';

const US_INDICES = ['^GSPC', '^IXIC', '^DJI', '^RUT', '^NYA', '^VIX', '^SOX'];
const WORLD = ['^FTSE', '^GDAXI', '^FCHI', '^STOXX50E', '^N225', '^HSI', '000001.SS', '^BSESN', '^GSPTSE', '^AXJO', '^KS11', '^BVSP'];
const FUTURES = ['ES=F', 'NQ=F', 'YM=F', 'RTY=F', 'CL=F', 'BZ=F', 'NG=F', 'GC=F', 'SI=F', 'HG=F', 'PL=F', 'ZC=F', 'ZW=F', 'ZS=F'];
const FX = ['EURUSD=X', 'JPY=X', 'GBPUSD=X', 'AUDUSD=X', 'USDCAD=X', 'CHF=X', 'CNY=X', 'MXN=X', 'DX-Y.NYB'];
const CRYPTO = ['BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD', 'BNB-USD', 'DOGE-USD', 'ADA-USD', 'AVAX-USD', 'LINK-USD', 'LTC-USD'];
const BONDS = ['^IRX', '^FVX', '^TNX', '^TYX'];
const SECTORS: [string, string][] = [
  ['XLK', 'Technology'],
  ['XLF', 'Financials'],
  ['XLV', 'Health care'],
  ['XLY', 'Consumer discretionary'],
  ['XLC', 'Communication'],
  ['XLI', 'Industrials'],
  ['XLP', 'Consumer staples'],
  ['XLE', 'Energy'],
  ['XLB', 'Materials'],
  ['XLRE', 'Real estate'],
  ['XLU', 'Utilities'],
];
const NAMES: Record<string, string> = {
  '^NYA': 'NYSE Composite',
  '^SOX': 'PHLX Semiconductor',
  '^FTSE': 'FTSE 100',
  '^GDAXI': 'DAX',
  '^FCHI': 'CAC 40',
  '^STOXX50E': 'Euro Stoxx 50',
  '^N225': 'Nikkei 225',
  '^HSI': 'Hang Seng',
  '000001.SS': 'SSE Composite',
  '^BSESN': 'BSE Sensex',
  '^GSPTSE': 'S&P/TSX',
  '^AXJO': 'ASX 200',
  '^KS11': 'KOSPI',
  '^BVSP': 'Ibovespa',
  'YM=F': 'Dow Futures',
  'RTY=F': 'Russell Futures',
  'BZ=F': 'Brent Crude',
  'NG=F': 'Natural Gas',
  'SI=F': 'Silver',
  'HG=F': 'Copper',
  'PL=F': 'Platinum',
  'ZC=F': 'Corn',
  'ZW=F': 'Wheat',
  'ZS=F': 'Soybeans',
  'GBPUSD=X': 'GBP/USD',
  'AUDUSD=X': 'AUD/USD',
  'USDCAD=X': 'USD/CAD',
  'CHF=X': 'USD/CHF',
  'CNY=X': 'USD/CNY',
  'MXN=X': 'USD/MXN',
  'JPY=X': 'USD/JPY',
  'DX-Y.NYB': 'US Dollar Index',
  '^IRX': '13-week T-bill',
  '^FVX': '5-year Treasury',
  '^TYX': '30-year Treasury',
  'ETH-USD': 'Ethereum',
  'SOL-USD': 'Solana',
  'XRP-USD': 'XRP',
  'BNB-USD': 'BNB',
  'DOGE-USD': 'Dogecoin',
  'ADA-USD': 'Cardano',
  'AVAX-USD': 'Avalanche',
  'LINK-USD': 'Chainlink',
  'LTC-USD': 'Litecoin',
};

function Card({ title, children, right, className = '' }: { title: string; children: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <section className={`overflow-hidden border-line bg-panel md:rounded-lg md:border ${className}`}>
      <div className="flex items-center justify-between px-3 pb-1 pt-3">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Movers() {
  const [tab, setTab] = useState<'day_gainers' | 'day_losers' | 'most_actives' | 'trending'>('day_gainers');
  const data = useAsync(
    () => (tab === 'trending' ? fetchTrending().then((syms) => syms.filter((s) => !s.includes('.')).slice(0, 15)) : fetchPredefined(tab, 15).then((r) => r.quotes.map((q) => q.symbol))),
    [tab],
    60_000,
  );
  const nav = useNavigate();
  return (
    <Card title="Market movers" right={<button className="text-xs text-accent" onClick={() => nav('/screener')}>Screener →</button>}>
      <Tabs
        className="px-1"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'day_gainers', label: 'Gainers' },
          { id: 'day_losers', label: 'Losers' },
          { id: 'most_actives', label: 'Most active' },
          { id: 'trending', label: 'Trending' },
        ]}
      />
      {data.data ? <QuoteList symbols={data.data} showVolume /> : <div className="h-64 animate-pulse" />}
    </Card>
  );
}

function SectorPerformance() {
  const quotes = useQuotesMap(SECTORS.map((s) => s[0]));
  const nav = useNavigate();
  const rows = SECTORS.map(([s, n]) => ({ s, n, v: quotes[s]?.changePercent })).sort((a, b) => (b.v ?? -99) - (a.v ?? -99));
  const max = Math.max(0.5, ...rows.map((r) => Math.abs(r.v ?? 0)));
  return (
    <Card title="Sector performance">
      <div className="px-3 pb-3">
        {rows.map((r) => (
          <button key={r.s} className="flex w-full items-center gap-2 py-1.5 text-[13px] hover:bg-hover" onClick={() => nav(`/symbol/${r.s}`)}>
            <span className="w-40 truncate text-left">{r.n}</span>
            <div className="relative h-3 flex-1">
              <div className="absolute inset-y-0 left-1/2 w-px bg-line" />
              <div
                className={`absolute inset-y-0 rounded-sm ${(r.v ?? 0) >= 0 ? 'bg-up' : 'bg-down'}`}
                style={(r.v ?? 0) >= 0 ? { left: '50%', width: `${(Math.abs(r.v ?? 0) / max) * 50}%` } : { right: '50%', width: `${(Math.abs(r.v ?? 0) / max) * 50}%` }}
              />
            </div>
            <span className={`tabular w-16 text-right ${changeClass(r.v)}`}>{fmtPct(r.v)}</span>
          </button>
        ))}
      </div>
    </Card>
  );
}

export default function MarketsPage() {
  const mobile = useIsMobile();
  const nav = useNavigate();
  const [region, setRegion] = useState<'us' | 'world'>('us');
  return (
    <div className="flex h-full">
      <div className="min-w-0 flex-1 overflow-y-auto">
        {mobile && (
          <div className="pt-safe flex items-center gap-2 px-3 pb-1 pt-2">
            <h1 className="text-xl font-bold">Markets</h1>
            <div className="flex-1" />
            <button className="icon-btn h-9 w-9" onClick={() => openSymbolSearch({ onSelect: (s) => nav(`/symbol/${encodeURIComponent(s)}`) })}>
              <Search size={20} />
            </button>
          </div>
        )}
        <MarketStrip />
        <div className="grid gap-0 pb-6 md:gap-4 md:p-4 md:pt-2 xl:grid-cols-2">
          <Card
            title="Indices"
            right={
              <div className="flex gap-1">
                <button className={`chip ${region === 'us' ? 'active' : ''}`} onClick={() => setRegion('us')}>
                  US
                </button>
                <button className={`chip ${region === 'world' ? 'active' : ''}`} onClick={() => setRegion('world')}>
                  World
                </button>
              </div>
            }
          >
            <QuoteList symbols={region === 'us' ? US_INDICES : WORLD} names={NAMES} />
          </Card>
          <Movers />
          <SectorPerformance />
          <Card title="Futures & commodities">
            <QuoteList symbols={FUTURES} names={NAMES} />
          </Card>
          <Card title="Crypto">
            <QuoteList symbols={CRYPTO} names={NAMES} showCap />
          </Card>
          <Card title="Currencies">
            <QuoteList symbols={FX} names={NAMES} />
          </Card>
          <Card title="US Treasury yields">
            <QuoteList symbols={BONDS} names={NAMES} />
          </Card>
          <Card title="Top stories" className="xl:col-span-2" right={<button className="text-xs text-accent" onClick={() => nav('/news')}>All news →</button>}>
            <div className="px-3">
              <NewsList symbols={[...NEWS_FEEDS.top]} count={10} limit={12} compact />
            </div>
          </Card>
        </div>
      </div>
      {!mobile && (
        <aside className="hidden w-[340px] shrink-0 border-l border-line lg:block">
          <Watchlist onOpen={(s) => nav(`/symbol/${encodeURIComponent(s)}`)} onOpenChart={(s) => nav(`/chart/${encodeURIComponent(s)}`)} />
        </aside>
      )}
    </div>
  );
}
