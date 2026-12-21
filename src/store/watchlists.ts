import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { uid } from '../lib/format';
import { fmtStrike, fromTradingViewOption, parseOcc } from '../../shared/options';
import type { FilterLogic, FilterVal } from './screens';

/** Items are symbols; entries starting with "###" are section headers (TradingView export convention). */
export interface Watchlist {
  id: string;
  name: string;
  items: string[];
  /** Set on a dynamic list: its items are rebuilt from a screener query plus the pinned symbols. */
  dynamic?: DynamicSpec;
}

/** A screener query whose matches fill a watchlist, refreshed while the list is open. */
export interface DynamicSpec {
  /** 'screen' runs the filters below; 'predefined' runs one of Yahoo's pre-built screens. */
  source: 'screen' | 'predefined';
  asset: 'EQUITY' | 'ETF';
  region: string;
  filters: Record<string, FilterVal>;
  logic: FilterLogic;
  predefined?: string;
  /** Yahoo sort field and direction. */
  sort: { field: string; dir: 'ASC' | 'DESC' };
  /** Most matches to show. */
  limit: number;
  /** Minutes between refreshes. */
  refresh: number;
  /** Always shown, above the matches, in the user's order. */
  pinned: string[];
  /** Matches the user removed; they stay off the list until restored. */
  hidden: string[];
  /** The last query's matches, in order. */
  results: string[];
  /** When the matches were last fetched (ms). */
  refreshed?: number;
}

export const PIN_HEADER = '###PINNED';
export const MATCH_HEADER = '###MATCHES';

/** The list items for a dynamic spec: pinned symbols, then the matches not pinned or hidden. */
export function dynamicItems(d: DynamicSpec): string[] {
  const pinned = new Set(d.pinned);
  const hidden = new Set(d.hidden);
  const matches = d.results.filter((s) => !pinned.has(s) && !hidden.has(s)).slice(0, d.limit);
  return [...(d.pinned.length ? [PIN_HEADER, ...d.pinned] : []), MATCH_HEADER, ...matches];
}

/** The pinned symbols implied by an edited item order: everything above the matches header. */
function pinnedFromItems(items: string[], d: DynamicSpec): string[] {
  const at = items.indexOf(MATCH_HEADER);
  const above = at < 0 ? items.filter((i) => !d.results.includes(i)) : items.slice(0, at);
  return [...new Set(above.filter((i) => !isSection(i)))];
}

export const FLAG_COLORS = ['#f23645', '#ff9800', '#fbc02d', '#089981', '#2962ff', '#9c27b0', '#e91e63'];

export const isSection = (item: string) => item.startsWith('###');
export const sectionName = (item: string) => item.replace(/^###/, '');

const DEFAULT_LIST: Watchlist = {
  id: 'default',
  name: 'My Watchlist',
  items: [
    '###INDICES',
    '^GSPC',
    '^IXIC',
    '^DJI',
    '^RUT',
    '^VIX',
    '###STOCKS',
    'AAPL',
    'MSFT',
    'NVDA',
    'AMZN',
    'GOOGL',
    'META',
    'TSLA',
    '###FUTURES',
    'ES=F',
    'NQ=F',
    'CL=F',
    'GC=F',
    '###FOREX',
    'EURUSD=X',
    'JPY=X',
    '###CRYPTO',
    'BTC-USD',
    'ETH-USD',
    'SOL-USD',
  ],
};

interface WatchlistState {
  lists: Watchlist[];
  activeId: string;
  flags: Record<string, string>; // symbol -> color
  updatedAt: number;
  setActive: (id: string) => void;
  createList: (name: string, items?: string[]) => string;
  renameList: (id: string, name: string) => void;
  duplicateList: (id: string) => void;
  deleteList: (id: string) => void;
  addSymbol: (symbol: string, listId?: string, index?: number) => void;
  addSymbols: (symbols: string[], listId?: string) => void;
  removeItem: (index: number, listId?: string) => void;
  removeSymbol: (symbol: string, listId?: string) => void;
  moveItem: (from: number, to: number, listId?: string) => void;
  addSection: (name: string, listId?: string, index?: number) => void;
  renameSection: (index: number, name: string, listId?: string) => void;
  sortList: (compare: (a: string, b: string) => number, listId?: string) => void;
  setItems: (items: string[], listId?: string) => void;
  setFlag: (symbol: string, color: string | null) => void;
  importText: (name: string, text: string) => string;
  createDynamic: (name: string, spec: DynamicSpec) => string;
  /** Change a dynamic list's query or settings; a changed query keeps the old matches until the next fetch. */
  updateDynamic: (id: string, patch: Partial<DynamicSpec>) => void;
  /** Store fresh matches; does nothing (and syncs nothing) when they haven't changed. */
  setDynamicResults: (id: string, results: string[]) => void;
  pin: (symbol: string, pinned: boolean, listId?: string) => void;
  /** Turn a dynamic list into an ordinary one holding its current symbols. */
  freezeList: (id: string) => void;
}

const touch = () => ({ updatedAt: Date.now() });

export const useWatchlists = create<WatchlistState>()(
  persist(
    (set, get) => {
      const withDynamic = (l: Watchlist, d: DynamicSpec): Watchlist => ({ ...l, dynamic: d, items: dynamicItems(d) });
      const patchList = (listId: string | undefined, fn: (l: Watchlist) => Watchlist) =>
        set((s) => ({ ...touch(), lists: s.lists.map((l) => (l.id === (listId ?? s.activeId) ? fn(l) : l)) }));
      // On a dynamic list an edit decides what's pinned: whatever ends up above the matches header.
      // Symbols that drop off the list are hidden (matches) or unpinned (pins).
      const update = (listId: string | undefined, fn: (items: string[]) => string[]) =>
        patchList(listId, (l) => {
          const items = fn([...l.items]);
          const d = l.dynamic;
          if (!d) return { ...l, items };
          const pinned = pinnedFromItems(items, d);
          const kept = new Set(items);
          const hidden = [...new Set([...d.hidden.filter((h) => !kept.has(h)), ...l.items.filter((i) => !isSection(i) && !kept.has(i) && d.results.includes(i) && !d.pinned.includes(i))])];
          return withDynamic(l, { ...d, pinned, hidden });
        });
      const dyn = (listId: string | undefined) => {
        const s = get();
        return s.lists.find((l) => l.id === (listId ?? s.activeId))?.dynamic;
      };
      return {
        lists: [DEFAULT_LIST],
        activeId: 'default',
        flags: {},
        updatedAt: 0,
        setActive: (id) => set({ activeId: id, ...touch() }),
        createList: (name, items = []) => {
          const id = uid();
          set((s) => ({ lists: [...s.lists, { id, name, items }], activeId: id, ...touch() }));
          return id;
        },
        renameList: (id, name) => set((s) => ({ lists: s.lists.map((l) => (l.id === id ? { ...l, name } : l)), ...touch() })),
        duplicateList: (id) => {
          const l = get().lists.find((x) => x.id === id);
          if (l?.dynamic) get().createDynamic(`${l.name} (copy)`, JSON.parse(JSON.stringify(l.dynamic)));
          else if (l) get().createList(`${l.name} (copy)`, [...l.items]);
        },
        deleteList: (id) =>
          set((s) => {
            const lists = s.lists.filter((l) => l.id !== id);
            if (!lists.length) lists.push({ id: uid(), name: 'Watchlist', items: [] });
            return { lists, activeId: s.activeId === id ? lists[0].id : s.activeId, ...touch() };
          }),
        addSymbol: (symbol, listId, index) =>
          dyn(listId)
            ? get().pin(symbol, true, listId)
            : update(listId, (items) => {
            if (items.includes(symbol)) return items;
            if (index === undefined) items.push(symbol);
            else items.splice(index, 0, symbol);
            return items;
          }),
        addSymbols: (symbols, listId) =>
          dyn(listId)
            ? patchList(listId, (l) => {
                const d = l.dynamic;
                if (!d) return l;
                const addSet = new Set(symbols);
                const pinned = [...d.pinned, ...symbols.filter((sym, i) => !d.pinned.includes(sym) && symbols.indexOf(sym) === i)];
                const hidden = d.hidden.filter((h) => !addSet.has(h));
                return withDynamic(l, { ...d, pinned, hidden });
              })
            : update(listId, (items) => [...items, ...symbols.filter((s, i) => !items.includes(s) && symbols.indexOf(s) === i)]),
        removeItem: (index, listId) => update(listId, (items) => items.filter((_, i) => i !== index)),
        removeSymbol: (symbol, listId) => update(listId, (items) => items.filter((s) => s !== symbol)),
        moveItem: (from, to, listId) =>
          update(listId, (items) => {
            if (from < 0 || from >= items.length) return items;
            const [it] = items.splice(from, 1);
            items.splice(Math.max(0, Math.min(to, items.length)), 0, it);
            return items;
          }),
        addSection: (name, listId, index) =>
          !dyn(listId) &&
          update(listId, (items) => {
            const it = '###' + name.toUpperCase();
            if (index === undefined) items.push(it);
            else items.splice(index, 0, it);
            return items;
          }),
        renameSection: (index, name, listId) =>
          !dyn(listId) &&
          update(listId, (items) => items.map((it, i) => (i === index ? '###' + name.toUpperCase() : it))),
        sortList: (compare, listId) =>
          update(listId, (items) => {
            // Sort symbols within each section independently.
            const out: string[] = [];
            let chunk: string[] = [];
            const flush = () => {
              out.push(...chunk.sort(compare));
              chunk = [];
            };
            for (const it of items) {
              if (isSection(it)) {
                flush();
                out.push(it);
              } else chunk.push(it);
            }
            flush();
            return out;
          }),
        setItems: (items, listId) => update(listId, () => items),
        setFlag: (symbol, color) =>
          set((s) => {
            const flags = { ...s.flags };
            if (color) flags[symbol] = color;
            else delete flags[symbol];
            return { flags, ...touch() };
          }),
        importText: (name, text) => {
          // Split by commas/semicolons/newlines first so multi-word section headers (###BIG TECH) stay intact.
          const rawTokens = text
            .split(/[\r\n,;]+/)
            .map((t) => t.trim().replace(/^["']+|["']+$/g, '').trim())
            .filter(Boolean)
            .flatMap((t) => (isSection(t) ? [t] : t.split(/\s+/).filter(Boolean)));
          const items = rawTokens
            .map((t) => (isSection(t) ? t : (fromTradingViewOption(t) ?? (t.includes(':') ? t.split(':').slice(1).join(':') : t))).trim().toUpperCase().replace(/^###/, '###'))
            .filter((t) => t && t !== '###');
          return get().createList(name, [...new Set(items)]);
        },
        createDynamic: (name, spec) => {
          const id = uid();
          set((s) => ({ lists: [...s.lists, { id, name, items: dynamicItems(spec), dynamic: spec }], activeId: id, ...touch() }));
          return id;
        },
        updateDynamic: (id, patch) => patchList(id, (l) => (l.dynamic ? withDynamic(l, { ...l.dynamic, ...patch }) : l)),
        setDynamicResults: (id, results) => {
          const d = get().lists.find((l) => l.id === id)?.dynamic;
          if (!d) return;
          const same = d.results.length === results.length && d.results.every((r, i) => r === results[i]);
          // Unchanged matches only bump the timestamp locally: no sync round-trip every few minutes.
          if (same) set((s) => ({ lists: s.lists.map((l) => (l.id === id ? { ...l, dynamic: { ...d, refreshed: Date.now() } } : l)) }));
          else patchList(id, (l) => withDynamic(l, { ...d, results, refreshed: Date.now() }));
        },
        pin: (symbol, pinned, listId) =>
          patchList(listId, (l) => {
            const d = l.dynamic;
            if (!d) return l;
            return withDynamic(l, {
              ...d,
              pinned: pinned ? (d.pinned.includes(symbol) ? d.pinned : [...d.pinned, symbol]) : d.pinned.filter((p) => p !== symbol),
              hidden: d.hidden.filter((h) => h !== symbol),
            });
          }),
        freezeList: (id) =>
          patchList(id, (l) => {
            if (!l.dynamic) return l;
            const syms = l.items.filter((i) => !isSection(i));
            return { id: l.id, name: l.name, items: syms };
          }),
      };
    },
    { name: 'sv-watchlists', version: 1 },
  ),
);

export function useActiveList() {
  return useWatchlists((s) => s.lists.find((l) => l.id === s.activeId) ?? s.lists[0]);
}

export function exportListText(list: Watchlist) {
  // Option contracts in TradingView's spelling (OPRA:AAPL261218C300.0) so the file imports there too.
  return list.items
    .map((it) => {
      const o = parseOcc(it);
      return o ? `OPRA:${it.slice(0, -8)}${fmtStrike(o.strike)}${Number.isInteger(o.strike) ? '.0' : ''}` : it;
    })
    .join(',');
}
