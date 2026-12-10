import { fetchNews } from '../lib/api';
import { useAsync } from '../hooks/common';
import { timeAgo } from '../lib/format';
import { Empty } from './ui';

export function NewsList({ symbols, count = 20, query }: { symbols?: string[]; count?: number; query?: string }) {
  const news = useAsync(() => fetchNews({ symbols, q: query, count }), [symbols?.join(','), query, count], 120_000);
  if (news.loading && !news.data)
    return (
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-16 animate-pulse rounded bg-panel2" />
        ))}
      </div>
    );
  if (!news.data?.length) return <Empty>No news found.</Empty>;
  return (
    <div>
      {news.data.map((n) => (
        <a key={n.id} href={n.link} target="_blank" rel="noreferrer" className="flex gap-3 border-b border-line py-3 hover:bg-hover/50">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] text-muted">
              {n.publisher} · {timeAgo(n.time)}
            </div>
            <div className="mt-0.5 line-clamp-3 text-[14px] font-medium leading-snug">{n.title}</div>
            {n.symbols && n.symbols.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {n.symbols.slice(0, 5).map((sym) => (
                  <span key={sym} className="rounded bg-panel2 px-1.5 py-0.5 text-[10px] text-muted">
                    {sym}
                  </span>
                ))}
              </div>
            )}
          </div>
          {n.thumbnail && <img src={n.thumbnail} alt="" loading="lazy" className="h-[72px] w-[72px] shrink-0 rounded-lg object-cover" />}
        </a>
      ))}
    </div>
  );
}
