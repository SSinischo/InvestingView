import { useNavigate } from 'react-router-dom';
import { fetchNews } from '../lib/api';
import { useAsync } from '../hooks/common';
import { displaySymbol, timeAgo } from '../lib/format';
import { Empty } from './ui';

/**
 * News headlines. Topical feeds work best as a set of representative symbols (merged, de-duplicated and
 * sorted by time on the server); free-text queries are only a fallback because Yahoo's search news is sparse.
 */
export function NewsList({ symbols, count = 20, query, limit, compact }: { symbols?: string[]; count?: number; query?: string; limit?: number; compact?: boolean }) {
  const nav = useNavigate();
  const news = useAsync(() => fetchNews({ symbols, q: query, count, limit }), [symbols?.join(','), query, count, limit], 120_000);
  if (news.loading && !news.data)
    return (
      <div className="space-y-3 py-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-16 animate-pulse rounded bg-panel2" />
        ))}
      </div>
    );
  if (!news.data?.length) return <Empty>{news.error ? 'News is unavailable right now.' : 'No news found.'}</Empty>;
  return (
    <div>
      {news.data.map((n) => (
        <div key={n.id} className={`flex gap-3 border-b border-line last:border-0 ${compact ? 'py-2' : 'py-2.5'}`}>
          <div className="min-w-0 flex-1">
            <a href={n.link} target="_blank" rel="noreferrer" className="block hover:text-accent">
              <div className="text-[11px] text-muted">
                {n.publisher} · {timeAgo(n.time)}
              </div>
              <div className={`mt-0.5 font-medium leading-snug ${compact ? 'line-clamp-2 text-[13px]' : 'line-clamp-3 text-[14px]'}`}>{n.title}</div>
            </a>
            {n.symbols && n.symbols.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {n.symbols.slice(0, 5).map((sym) => (
                  <button
                    key={sym}
                    className="rounded bg-panel2 px-1.5 py-0.5 text-[10px] font-medium text-muted hover:bg-hover hover:text-fg"
                    onClick={() => nav(`/symbol/${encodeURIComponent(sym)}`)}
                  >
                    {displaySymbol(sym)}
                  </button>
                ))}
              </div>
            )}
          </div>
          {n.thumbnail && (
            <a href={n.link} target="_blank" rel="noreferrer" className="shrink-0" tabIndex={-1}>
              <img
                src={n.thumbnail}
                alt=""
                loading="lazy"
                className={`rounded-lg object-cover ${compact ? 'h-14 w-14' : 'h-16 w-16'}`}
                onError={(e) => {
                  (e.currentTarget.parentElement as HTMLElement).style.display = 'none';
                }}
              />
            </a>
          )}
        </div>
      ))}
    </div>
  );
}

/** Symbol sets that produce good topical feeds. */
export const NEWS_FEEDS = {
  top: ['^GSPC', '^IXIC', '^DJI', 'SPY', 'QQQ', 'DIA'],
  stocks: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'AVGO', 'JPM', 'BRK-B'],
  economy: ['^TNX', 'TLT', '^IRX', 'DX-Y.NYB', 'GLD'],
  tech: ['XLK', 'NVDA', 'MSFT', 'AVGO', 'AMD', 'ORCL', 'CRM', 'SMH'],
  commodities: ['CL=F', 'GC=F', 'SI=F', 'USO', 'XLE', 'NG=F'],
  crypto: ['BTC-USD', 'ETH-USD', 'SOL-USD', 'IBIT', 'COIN', 'MSTR'],
} as const;
