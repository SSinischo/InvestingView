import { create } from 'zustand';
import { useEffect, useMemo } from 'react';
import type { Quote, Tick } from '../../shared/types';
import { fetchQuotes, TOKEN_KEY } from './api';

export type LiveQuote = Quote & { dir?: 1 | -1; tickAt?: number };

interface QuoteState {
  quotes: Record<string, LiveQuote>;
  connected: boolean;
  applyQuotes: (qs: Quote[]) => void;
  applyTicks: (ts: Tick[]) => void;
}

export const useQuoteStore = create<QuoteState>((set) => ({
  quotes: {},
  connected: false,
  applyQuotes: (qs) =>
    set((s) => {
      const next = { ...s.quotes };
      for (const q of qs) {
        const prev = next[q.symbol];
        // Keep the streamed (fresher) price & extended-hours fields if the REST snapshot is older.
        if (prev?.time && q.time && prev.time > q.time && prev.tickAt) {
          next[q.symbol] = {
            ...q,
            price: prev.price,
            change: prev.change,
            changePercent: prev.changePercent,
            bid: prev.bid ?? q.bid,
            ask: prev.ask ?? q.ask,
            preMarketPrice: prev.preMarketPrice ?? q.preMarketPrice,
            preMarketChange: prev.preMarketChange ?? q.preMarketChange,
            preMarketChangePercent: prev.preMarketChangePercent ?? q.preMarketChangePercent,
            postMarketPrice: prev.postMarketPrice ?? q.postMarketPrice,
            postMarketChange: prev.postMarketChange ?? q.postMarketChange,
            postMarketChangePercent: prev.postMarketChangePercent ?? q.postMarketChangePercent,
            time: prev.time,
            dir: prev.dir,
            tickAt: prev.tickAt,
          };
        } else next[q.symbol] = { ...prev, ...q, dir: prev?.dir, tickAt: prev?.tickAt };
      }
      return { quotes: next };
    }),
  applyTicks: (ts) =>
    set((s) => {
      const next = { ...s.quotes };
      for (const t of ts) {
        const prev = next[t.s];
        if (!prev) continue;
        const q: LiveQuote = { ...prev };
        const isCryptoLike = prev.type === 'CRYPTOCURRENCY' || prev.type === 'CURRENCY' || prev.type === 'FUTURE';
        // mh: 0 pre, 1 regular, 2 post, 3 extended, 4 overnight. Without a flag, fall back to the market state.
        const extended = t.mh !== undefined ? t.mh !== 1 : prev.marketState !== undefined && prev.marketState !== 'REGULAR';
        if (extended && !isCryptoLike) {
          const base = prev.price;
          if (t.mh === 0 || (t.mh === undefined && prev.marketState === 'PRE')) {
            const old = prev.preMarketPrice ?? base;
            q.dir = t.p > old ? 1 : t.p < old ? -1 : prev.dir;
            q.preMarketPrice = t.p;
            q.preMarketChange = t.p - base;
            q.preMarketChangePercent = base ? ((t.p - base) / base) * 100 : undefined;
          } else {
            const old = prev.postMarketPrice ?? base;
            q.dir = t.p > old ? 1 : t.p < old ? -1 : prev.dir;
            q.postMarketPrice = t.p;
            q.postMarketChange = t.p - base;
            q.postMarketChangePercent = base ? ((t.p - base) / base) * 100 : undefined;
          }
        } else {
          q.dir = t.p > prev.price ? 1 : t.p < prev.price ? -1 : prev.dir;
          q.price = t.p;
          if (t.c !== undefined) q.change = t.c;
          else if (prev.prevClose) q.change = t.p - prev.prevClose;
          if (t.cp !== undefined) q.changePercent = t.cp;
          else if (prev.prevClose) q.changePercent = ((t.p - prev.prevClose) / prev.prevClose) * 100;
          if (t.h) q.high = t.h;
          if (t.l) q.low = t.l;
          if (t.o) q.open = t.o;
          if (t.v) q.volume = t.v;
        }
        if (t.b) q.bid = t.b;
        if (t.a) q.ask = t.a;
        q.time = Math.max(prev.time ?? 0, t.t);
        q.tickAt = Date.now();
        next[t.s] = q;
      }
      return { quotes: next };
    }),
}));

type TickListener = (ticks: Tick[]) => void;

class StreamClient {
  private ws: WebSocket | null = null;
  private refs = new Map<string, number>();
  private listeners = new Set<TickListener>();
  private backoff = 1000;
  private pendingSub = new Set<string>();
  private pendingUnsub = new Set<string>();
  private flushTimer: number | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && (!this.ws || this.ws.readyState > 1)) this.connect();
      });
    }
  }

  private connect() {
    if (this.ws && this.ws.readyState <= 1) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const token = localStorage.getItem(TOKEN_KEY);
    const ws = new WebSocket(`${proto}://${location.host}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`);
    this.ws = ws;
    ws.onopen = () => {
      this.backoff = 1000;
      useQuoteStore.setState({ connected: true });
      if (this.refs.size) ws.send(JSON.stringify({ op: 'sub', symbols: [...this.refs.keys()] }));
      this.pendingSub.clear();
      this.pendingUnsub.clear();
    };
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === 'quotes') useQuoteStore.getState().applyQuotes(msg.d);
        else if (msg.type === 'ticks') {
          useQuoteStore.getState().applyTicks(msg.d);
          for (const l of this.listeners) l(msg.d);
        }
      } catch {
        /* ignore */
      }
    };
    ws.onclose = () => {
      useQuoteStore.setState({ connected: false });
      if (this.ws !== ws) return;
      this.ws = null;
      setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 20_000);
    };
    ws.onerror = () => ws.close();
  }

  private scheduleFlush() {
    if (this.flushTimer !== null) return;
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = null;
      if (!this.ws) this.connect();
      if (this.ws?.readyState !== WebSocket.OPEN) return; // onopen sends the full set
      if (this.pendingSub.size) this.ws.send(JSON.stringify({ op: 'sub', symbols: [...this.pendingSub] }));
      if (this.pendingUnsub.size) this.ws.send(JSON.stringify({ op: 'unsub', symbols: [...this.pendingUnsub] }));
      this.pendingSub.clear();
      this.pendingUnsub.clear();
    }, 25);
  }

  subscribe(symbols: string[]): () => void {
    const fresh: string[] = [];
    for (const s of symbols) {
      const n = this.refs.get(s) ?? 0;
      this.refs.set(s, n + 1);
      if (n === 0) {
        fresh.push(s);
        if (this.pendingUnsub.has(s)) this.pendingUnsub.delete(s);
        else this.pendingSub.add(s);
      }
    }
    // Load snapshots for anything not yet in the store.
    const missing = fresh.filter((s) => !useQuoteStore.getState().quotes[s]);
    if (missing.length) {
      for (let i = 0; i < missing.length; i += 100)
        fetchQuotes(missing.slice(i, i + 100))
          .then((qs) => useQuoteStore.getState().applyQuotes(qs))
          .catch(() => {});
    }
    if (fresh.length) this.scheduleFlush();
    return () => {
      for (const s of symbols) {
        const n = (this.refs.get(s) ?? 1) - 1;
        if (n <= 0) {
          this.refs.delete(s);
          if (this.pendingSub.has(s)) this.pendingSub.delete(s);
          else this.pendingUnsub.add(s);
        } else this.refs.set(s, n);
      }
      this.scheduleFlush();
    };
  }

  onTicks(fn: TickListener) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
}

export const stream = new StreamClient();

/** Subscribe to live data for a set of symbols for the lifetime of the component. */
export function useSubscribe(symbols: (string | undefined)[]) {
  const key = symbols.filter(Boolean).join(',');
  useEffect(() => {
    if (!key) return;
    return stream.subscribe(key.split(','));
  }, [key]);
}

export function useQuote(symbol: string | undefined): LiveQuote | undefined {
  useSubscribe([symbol]);
  return useQuoteStore((s) => (symbol ? s.quotes[symbol] : undefined));
}

export function useQuotesMap(symbols: string[]): Record<string, LiveQuote> {
  useSubscribe(symbols);
  const key = symbols.join(',');
  const quotes = useQuoteStore((s) => s.quotes);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => Object.fromEntries(symbols.map((s) => [s, quotes[s]])), [key, quotes]);
}
