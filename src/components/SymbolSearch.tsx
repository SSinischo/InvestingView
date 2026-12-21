import { create } from 'zustand';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Clock, Plus, Search, X } from 'lucide-react';
import type { SearchResult } from '../../shared/types';
import { searchSymbols } from '../lib/api';
import { parseOptionQuery, resolveOptionQuery } from '../lib/optionSearch';
import { displaySymbol, typeLabel } from '../lib/format';
import { Modal } from './ui';
import { SymbolLogo } from './SymbolLogo';
import { useActiveList, useWatchlists } from '../store/watchlists';

interface SearchOpts {
  title?: string;
  initial?: string;
  /** Called when a symbol row is chosen. */
  onSelect?: (symbol: string, item?: SearchResult) => void;
  /** Show "+" buttons for adding to the active watchlist and keep the dialog open. */
  addMode?: boolean;
}

const useSearchStore = create<{ open: boolean; opts: SearchOpts }>(() => ({ open: false, opts: {} }));
export const openSymbolSearch = (opts: SearchOpts = {}) => useSearchStore.setState({ open: true, opts });

const RECENT_KEY = 'sv-recent-symbols';
export function pushRecent(item: SearchResult) {
  try {
    const list: SearchResult[] = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    const next = [item, ...list.filter((x) => x.symbol !== item.symbol)].slice(0, 30);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}
export const getRecent = (): SearchResult[] => {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
  } catch {
    return [];
  }
};

const FILTERS: { id: string; label: string; types?: string[] }[] = [
  { id: 'all', label: 'All' },
  { id: 'stocks', label: 'Stocks', types: ['EQUITY'] },
  { id: 'funds', label: 'Funds', types: ['ETF', 'MUTUALFUND'] },
  { id: 'futures', label: 'Futures', types: ['FUTURE'] },
  { id: 'forex', label: 'Forex', types: ['CURRENCY'] },
  { id: 'crypto', label: 'Crypto', types: ['CRYPTOCURRENCY'] },
  { id: 'indices', label: 'Indices', types: ['INDEX'] },
  { id: 'options', label: 'Options', types: ['OPTION'] },
];

const POPULAR: SearchResult[] = [
  { symbol: '^GSPC', name: 'S&P 500', exchange: 'SNP', type: 'INDEX' },
  { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', type: 'EQUITY' },
  { symbol: 'NVDA', name: 'NVIDIA Corporation', exchange: 'NASDAQ', type: 'EQUITY' },
  { symbol: 'TSLA', name: 'Tesla, Inc.', exchange: 'NASDAQ', type: 'EQUITY' },
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust', exchange: 'NYSEArca', type: 'ETF' },
  { symbol: 'BTC-USD', name: 'Bitcoin USD', exchange: 'CCC', type: 'CRYPTOCURRENCY' },
  { symbol: 'ES=F', name: 'E-Mini S&P 500 Futures', exchange: 'CME', type: 'FUTURE' },
  { symbol: 'EURUSD=X', name: 'EUR/USD', exchange: 'CCY', type: 'CURRENCY' },
  { symbol: 'GC=F', name: 'Gold Futures', exchange: 'COMEX', type: 'FUTURE' },
];

export function SymbolSearchHost() {
  const { open, opts } = useSearchStore();
  const close = () => useSearchStore.setState({ open: false });
  return open ? <SymbolSearchDialog opts={opts} onClose={close} /> : null;
}

function SymbolSearchDialog({ opts, onClose }: { opts: SearchOpts; onClose: () => void }) {
  const [query, setQuery] = useState(opts.initial ?? '');
  const [filter, setFilter] = useState('all');
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [resultsFor, setResultsFor] = useState('');
  const [loading, setLoading] = useState(false);
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const touchY = useRef(0);
  const list = useActiveList();
  const addSymbol = useWatchlists((s) => s.addSymbol);
  const removeSymbol = useWatchlists((s) => s.removeSymbol);

  // Focus without scrolling. autoFocus fires while the sheet is still sliding up from below the screen, and iOS
  // then pans the whole page up to "reveal" the input, leaving the sheet's top cut off once it lands. Still
  // synchronous with the opening tap, so the phone keyboard opens.
  useLayoutEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults(null);
      setResultsFor('');
      setLoading(false);
      setSel(0);
      return;
    }
    let alive = true;
    setLoading(true);
    // Option contracts: "AAPL 300c", "SPY dec 19 600 put", OCC symbols; with the Options filter a bare ticker lists its contracts.
    const oq = parseOptionQuery(q, filter === 'options');
    const id = setTimeout(() => {
      Promise.all([searchSymbols(q, 40).catch(() => [] as SearchResult[]), oq ? resolveOptionQuery(oq).catch(() => [] as SearchResult[]) : Promise.resolve([] as SearchResult[])])
        .then(([found, opts]) => {
          if (!alive) return;
          const r = [...opts, ...found.filter((x) => !opts.some((o) => o.symbol === x.symbol))];
          // Allow direct entry of any ticker even if search misses it.
          const upper = q.toUpperCase().replace(/\s+/g, '');
          if (!oq && /^[A-Z0-9^=.\-]{1,15}$/.test(upper) && !r.some((x) => x.symbol === upper))
            r.push({ symbol: upper, name: 'Go to symbol', exchange: '', type: '' });
          setResults(r);
          setResultsFor(q);
          setSel(0);
        })
        .catch(() => {
          if (!alive) return;
          setResults([]);
          setResultsFor(q);
        })
        .finally(() => alive && setLoading(false));
    }, 140);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [query, filter]);

  const shown = useMemo(() => {
    const base = results ?? (query.trim() ? [] : [...getRecent(), ...POPULAR.filter((p) => !getRecent().some((r) => r.symbol === p.symbol))]);
    const f = FILTERS.find((x) => x.id === filter);
    return f?.types ? base.filter((r) => f.types!.includes(r.type)) : base;
  }, [results, filter, query]);

  // Feedback for the keyboard's return key in add mode, which adds the highlighted result.
  const [added, setAdded] = useState<{ symbol: string; already: boolean } | null>(null);
  const addedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(addedTimer.current), []);
  const addFromKey = (r: SearchResult) => {
    pushRecent(r);
    const already = list.items.includes(r.symbol);
    if (!already) addSymbol(r.symbol);
    setAdded({ symbol: r.symbol, already });
    window.clearTimeout(addedTimer.current);
    addedTimer.current = window.setTimeout(() => setAdded(null), 4000);
  };

  const choose = (r: SearchResult) => {
    pushRecent(r);
    if (opts.addMode && !opts.onSelect) {
      if (list.items.includes(r.symbol)) removeSymbol(r.symbol);
      else addSymbol(r.symbol);
      return;
    }
    opts.onSelect?.(r.symbol, r);
    if (!opts.addMode) onClose();
  };

  return (
    <Modal open onClose={onClose} title={opts.title ?? 'Symbol search'} width={680} full>
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2">
          <Search size={18} className="text-muted" />
          <input
            ref={inputRef}
            enterKeyHint={opts.addMode && !opts.onSelect ? 'go' : 'search'}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={filter === 'options' ? 'Ticker, or e.g. AAPL 300c Dec 18' : 'Search symbol, company or option (AAPL 300c)'}
            className="h-10 flex-1 text-base uppercase outline-none placeholder:normal-case"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                setSel((s) => Math.min(s + 1, shown.length - 1));
                e.preventDefault();
              } else if (e.key === 'ArrowUp') {
                setSel((s) => Math.max(s - 1, 0));
                e.preventDefault();
              } else if (e.key === 'Enter') {
                const qTrim = query.trim();
                const upper = qTrim.toUpperCase().replace(/\s+/g, '');
                // Never commit a stale result from an earlier query while the current search is still in flight.
                const fresh = !qTrim || resultsFor === qTrim;
                const exactInShown = qTrim ? shown.find((x) => x.symbol === upper) : undefined;
                const r = fresh
                  ? (shown[sel] ?? (qTrim ? { symbol: upper, name: '', exchange: '', type: '' } : null))
                  : (exactInShown ?? (qTrim ? { symbol: upper, name: '', exchange: '', type: '' } : null));
                // Adding to a watchlist: return adds (never removes) the highlighted result and clears the field for
                // the next ticker (type, Go, type, Go...).
                if (r && opts.addMode && !opts.onSelect) {
                  addFromKey(r);
                  setQuery('');
                } else if (r) choose(r);
              }
            }}
          />
          {query && (
            <button className="icon-btn" onClick={() => setQuery('')}>
              <X size={16} />
            </button>
          )}
        </div>
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto px-4 py-2">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              className={`chip ${filter === f.id ? 'active' : ''}`}
              onClick={() => {
                setFilter(f.id);
                setSel(0);
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
        {/* Dragging the results puts the keyboard away, like a native list, so more of them fit on screen. */}
        <div
          className="min-h-0 flex-1 overflow-auto"
          onTouchStart={(e) => (touchY.current = e.touches[0].clientY)}
          onTouchMove={(e) => {
            if (Math.abs(e.touches[0].clientY - touchY.current) > 12 && document.activeElement === inputRef.current) inputRef.current?.blur();
          }}
        >
          {!query.trim() && (
            <div className="flex items-center gap-1.5 px-4 pb-1 pt-2 text-xs font-semibold uppercase text-muted">
              <Clock size={12} /> Recent & popular
            </div>
          )}
          {loading && !results && <div className="px-4 py-6 text-center text-muted">Searching…</div>}
          {shown.map((r, i) => {
            const inList = list.items.includes(r.symbol);
            return (
              <div
                key={r.symbol + i}
                className={`flex cursor-pointer items-center gap-3 px-4 py-2.5 ${i === sel ? 'bg-hover' : 'hover:bg-hover'}`}
                onMouseEnter={() => setSel(i)}
                onClick={() => choose(r)}
              >
                <SymbolLogo symbol={r.symbol} size={28} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold">{displaySymbol(r.symbol)}</span>
                    {r.type && <span className="rounded bg-panel2 px-1 py-0.5 text-[10px] font-medium text-muted sm:hidden">{typeLabel(r.type)}</span>}
                  </div>
                  <div className="truncate text-xs text-muted">{r.name}</div>
                </div>
                <div className="hidden text-right text-xs text-muted sm:block">
                  <div>{typeLabel(r.type)}</div>
                  <div>{r.exchange}</div>
                </div>
                {opts.addMode && !opts.onSelect && i === sel && query.trim() !== '' && resultsFor === query.trim() && !inList && (
                  <span className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[10px] font-medium text-muted">Return adds</span>
                )}
                {opts.addMode && (
                  <button
                    className={`icon-btn h-9 w-9 ${inList ? 'text-accent' : ''}`}
                    title={inList ? 'Remove from watchlist' : 'Add to watchlist'}
                    onClick={(e) => {
                      e.stopPropagation();
                      pushRecent(r);
                      if (inList) removeSymbol(r.symbol);
                      else addSymbol(r.symbol);
                    }}
                  >
                    {inList ? <Check size={18} /> : <Plus size={18} />}
                  </button>
                )}
              </div>
            );
          })}
          {results && !shown.length && <div className="px-4 py-6 text-center text-muted">No symbols match your criteria</div>}
        </div>
        {opts.addMode && (
          <div className="flex min-h-[33px] items-center gap-2 border-t border-line px-4 py-1.5 text-xs text-muted">
            {added ? (
              <>
                <Check size={14} className="shrink-0 text-up" />
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-semibold text-fg">{displaySymbol(added.symbol)}</span> {added.already ? 'is already in' : 'added to'}{' '}
                  <span className="font-semibold text-fg">{list.name}</span>
                </span>
                {!added.already && (
                  <button
                    className="shrink-0 font-semibold text-accent"
                    onClick={() => {
                      removeSymbol(added.symbol);
                      setAdded(null);
                    }}
                  >
                    Undo
                  </button>
                )}
              </>
            ) : (
              <span>
                Adding to <span className="font-semibold text-fg">{list.name}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
