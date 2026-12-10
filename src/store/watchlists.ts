import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { uid } from '../lib/format';
import { fmtStrike, fromTradingViewOption, parseOcc } from '../../shared/options';

/** Items are symbols; entries starting with "###" are section headers (TradingView export convention). */
export interface Watchlist {
  id: string;
  name: string;
  items: string[];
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
}

const touch = () => ({ updatedAt: Date.now() });

export const useWatchlists = create<WatchlistState>()(
  persist(
    (set, get) => {
      const update = (listId: string | undefined, fn: (items: string[]) => string[]) =>
        set((s) => ({
          ...touch(),
          lists: s.lists.map((l) => (l.id === (listId ?? s.activeId) ? { ...l, items: fn([...l.items]) } : l)),
        }));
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
          if (l) get().createList(`${l.name} (copy)`, [...l.items]);
        },
        deleteList: (id) =>
          set((s) => {
            const lists = s.lists.filter((l) => l.id !== id);
            if (!lists.length) lists.push({ id: uid(), name: 'Watchlist', items: [] });
            return { lists, activeId: s.activeId === id ? lists[0].id : s.activeId, ...touch() };
          }),
        addSymbol: (symbol, listId, index) =>
          update(listId, (items) => {
            if (items.includes(symbol)) return items;
            if (index === undefined) items.push(symbol);
            else items.splice(index, 0, symbol);
            return items;
          }),
        addSymbols: (symbols, listId) =>
          update(listId, (items) => [...items, ...symbols.filter((s, i) => !items.includes(s) && symbols.indexOf(s) === i)]),
        removeItem: (index, listId) => update(listId, (items) => items.filter((_, i) => i !== index)),
        removeSymbol: (symbol, listId) => update(listId, (items) => items.filter((s) => s !== symbol)),
        moveItem: (from, to, listId) =>
          update(listId, (items) => {
            const [it] = items.splice(from, 1);
            items.splice(Math.max(0, Math.min(to, items.length)), 0, it);
            return items;
          }),
        addSection: (name, listId, index) =>
          update(listId, (items) => {
            const it = '###' + name.toUpperCase();
            if (index === undefined) items.push(it);
            else items.splice(index, 0, it);
            return items;
          }),
        renameSection: (index, name, listId) =>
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
          const items = text
            .split(/[\s,;]+/)
            .map((t) => t.trim())
            .filter(Boolean)
            .map((t) => (isSection(t) ? t : (fromTradingViewOption(t) ?? (t.includes(':') ? t.split(':')[1] : t))).toUpperCase().replace(/^###/, '###'));
          return get().createList(name, [...new Set(items)]);
        },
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
