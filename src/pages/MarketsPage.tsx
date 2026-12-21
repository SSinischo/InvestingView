import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { MarketStrip } from '../components/MarketStrip';
import { QuoteList } from '../components/QuoteList';
import { NEWS_FEEDS, NewsList } from '../components/NewsList';
import { Tabs } from '../components/ui';
import { useAsync, useIsMobile, useScrollMemory } from '../hooks/common';
import { fetchCalendar, fetchPredefined, fetchTrending } from '../lib/api';
import { useQuotesMap } from '../lib/stream';
import { changeClass, fmtCompact, fmtNum, fmtPct } from '../lib/format';
import { SymbolLogo } from '../components/SymbolLogo';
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
// Short row titles; indices and yields are named by displaySymbol (lib/symbols.ts).
const NAMES: Record<string, string> = {
  'ES=F': 'S&P 500 Futures',
  'NQ=F': 'Nasdaq Futures',
  'CL=F': 'Crude Oil',
  'GC=F': 'Gold',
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

function Card({ id, title, children, right, className = '', mobile }: { id?: string; title: string; children: ReactNode; right?: ReactNode; className?: string; mobile?: boolean }) {
  return (
    <section id={id} className={`overflow-hidden border-line bg-panel ${mobile ? 'scroll-mt-[44px]' : 'scroll-mt-2 rounded-lg border'} ${className}`}>
      <div className="flex items-center justify-between px-3 pb-1 pt-3">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Movers({ mobile }: { mobile: boolean }) {
  const [tab, setTab] = useState<'day_gainers' | 'day_losers' | 'most_actives' | 'trending'>('day_gainers');
  const data = useAsync(
    () => (tab === 'trending' ? fetchTrending().then((syms) => syms.filter((s) => !s.includes('.')).slice(0, 15)) : fetchPredefined(tab, 15).then((r) => r.quotes.map((q) => q.symbol))),
    [tab],
    60_000,
  );
  const nav = useNavigate();
  return (
    <Card id="mk-movers" title="Market movers" mobile={mobile} right={<button className="text-xs text-accent" onClick={() => nav('/screener')}>Screener →</button>}>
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
      {data.data ? (
        <QuoteList symbols={data.data} showVolume regularSession={tab !== 'trending'} />
      ) : data.error ? (
        <div className="flex flex-col items-center gap-2 py-8 text-sm text-muted">
          <span>Could not load movers</span>
          <button className="btn-outline h-7 text-xs" onClick={data.refresh}>
            Retry
          </button>
        </div>
      ) : (
        <div className="h-64 animate-pulse" />
      )}
    </Card>
  );
}

function localIso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Today's biggest reporters (TradingView's markets overview shows the same widget). */
function EarningsToday({ onEmpty, mobile }: { onEmpty?: (empty: boolean) => void; mobile: boolean }) {
  const nav = useNavigate();
  const today = localIso(new Date());
  const tomorrow = localIso(new Date(Date.now() + 86400_000));
  const data = useAsync(() => fetchCalendar('earnings', today, tomorrow, 0, 100), [today], 600_000);
  const rows = (data.data?.rows ?? [])
    .filter((r) => String(r.startdatetime ?? '').slice(0, 10) === today && typeof r.ticker === 'string')
    .sort((a, b) => Number(b.intradaymarketcap ?? 0) - Number(a.intradaymarketcap ?? 0))
    // The calendar can list a company twice (e.g. a call and a release); show it once.
    .filter((r, i, all) => all.findIndex((x) => x.ticker === r.ticker) === i)
    .slice(0, 8);
  const empty = !data.loading && !rows.length;
  useEffect(() => {
    onEmpty?.(empty);
  }, [empty, onEmpty]);
  if (empty) return null;
  return (
    <Card id="mk-earnings" title="Earnings today" mobile={mobile} right={<button className="text-xs text-accent" onClick={() => nav('/calendar')}>Calendar →</button>}>
      {!rows.length && <div className="h-32 animate-pulse" />}
      {rows.map((r) => (
        <button key={String(r.ticker)} className="flex w-full items-center gap-3 border-b border-line px-3 py-2 text-left last:border-0 hover:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(String(r.ticker))}`)}>
          <SymbolLogo symbol={String(r.ticker)} size={26} />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold">{String(r.ticker)}</div>
            <div className="truncate text-[11px] text-muted">
              {r.startdatetimetype === 'BMO' ? '☀ Before open' : r.startdatetimetype === 'AMC' ? '☾ After close' : 'Time TBD'} · {fmtCompact(r.intradaymarketcap as number)}
            </div>
          </div>
          <div className="tabular text-right text-[12px] leading-tight">
            <div>
              <span className="text-muted">Est </span>
              {fmtNum(r.epsestimate as number)}
            </div>
            {typeof r.epsactual === 'number' && (
              <div>
                <span className="text-muted">Act </span>
                <span className={changeClass((r.epssurprisepct as number) ?? 0)}>{fmtNum(r.epsactual)}</span>
              </div>
            )}
          </div>
        </button>
      ))}
    </Card>
  );
}

const SECTIONS: [string, string][] = [
  ['mk-indices', 'Indices'],
  ['mk-movers', 'Movers'],
  ['mk-earnings', 'Earnings'],
  ['mk-sectors', 'Sectors'],
  ['mk-futures', 'Futures'],
  ['mk-crypto', 'Crypto'],
  ['mk-fx', 'Forex'],
  ['mk-bonds', 'Yields'],
  ['mk-news', 'News'],
];

function SectorPerformance({ mobile }: { mobile: boolean }) {
  const quotes = useQuotesMap(SECTORS.map((s) => s[0]));
  const nav = useNavigate();
  const rows = SECTORS.map(([s, n]) => ({ s, n, v: quotes[s]?.reg ? quotes[s].reg!.changePercent : quotes[s]?.changePercent })).sort((a, b) => (b.v ?? -99) - (a.v ?? -99));
  const max = Math.max(0.5, ...rows.map((r) => Math.abs(r.v ?? 0)));
  return (
    <Card id="mk-sectors" title="Sector performance" mobile={mobile}>
      <div className="px-3 pb-3">
        {rows.map((r) => (
          <button key={r.s} className="flex w-full items-center gap-2 py-1.5 text-[13px] hover:bg-hover" onClick={() => nav(`/symbol/${r.s}`)}>
            <span className="w-32 truncate text-left sm:w-40">{r.n}</span>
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
  const [noEarnings, setNoEarnings] = useState(false);
  const scrollRef = useScrollMemory<HTMLDivElement>('markets');

  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const visibleSections = noEarnings ? SECTIONS.filter(([id]) => id !== 'mk-earnings') : SECTIONS;
  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {mobile && (
          <div className="pt-safe shrink-0 border-b border-line bg-panel">
            <div className="flex min-h-[44px] items-center gap-2 px-3">
              <h1 className="text-xl font-bold">Markets</h1>
              <div className="flex-1" />
              <button className="icon-btn h-9 w-9" aria-label="Search symbols" onClick={() => openSymbolSearch({ onSelect: (s) => nav(`/symbol/${encodeURIComponent(s)}`) })}>
                <Search size={20} />
              </button>
            </div>
          </div>
        )}
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <MarketStrip compact={mobile} />
          {mobile && (
            <div className="no-scrollbar sticky top-0 z-10 flex gap-1.5 overflow-x-auto border-y border-line bg-panel/95 px-3 py-1.5 backdrop-blur">
              {visibleSections.map(([id, label]) => (
                <button key={id} className="chip shrink-0" onClick={() => jump(id)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className={`grid pb-6 ${mobile ? 'gap-0' : 'gap-4 p-4 pt-2 xl:grid-cols-2'}`}>
            <Card
              id="mk-indices"
              title="Indices"
              mobile={mobile}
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
            <Movers mobile={mobile} />
            <EarningsToday mobile={mobile} onEmpty={setNoEarnings} />
            <SectorPerformance mobile={mobile} />
            <Card id="mk-futures" title="Futures & commodities" mobile={mobile}>
              <QuoteList symbols={FUTURES} names={NAMES} />
            </Card>
            <Card id="mk-crypto" title="Crypto" mobile={mobile}>
              <QuoteList symbols={CRYPTO} names={NAMES} showCap />
            </Card>
            <Card id="mk-fx" title="Currencies" mobile={mobile}>
              <QuoteList symbols={FX} names={NAMES} />
            </Card>
            <Card id="mk-bonds" title="US Treasury yields" mobile={mobile}>
              <QuoteList symbols={BONDS} names={NAMES} />
            </Card>
            <Card id="mk-news" title="Top stories" mobile={mobile} className={mobile ? '' : 'xl:col-span-2'} right={<button className="text-xs text-accent" onClick={() => nav('/news')}>All news →</button>}>
              <div className="px-3">
                <NewsList symbols={[...NEWS_FEEDS.top]} count={10} limit={12} compact />
              </div>
            </Card>
          </div>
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
