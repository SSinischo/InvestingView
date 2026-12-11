import { create } from 'zustand';
import { useEffect, useMemo } from 'react';
import type { Quote, Tick } from '../../shared/types';
import { fetchQuotes, TOKEN_KEY } from './api';
import { BrowserFeeds } from './feeds';
import { useFeedSettings } from '../store/feeds';

export type LiveQuote = Quote & { dir?: 1 | -1; tickAt?: number };

interface QuoteState {
  quotes: Record<string, LiveQuote>;
  /** Live data is flowing: the server's stream (ws), sources the browser connects to (browser), or REST polling. */
  connected: boolean;
  transport: 'ws' | 'browser' | 'poll' | null;
  applyQuotes: (qs: Quote[]) => void;
  applyTicks: (ts: Tick[]) => void;
}

export const useQuoteStore = create<QuoteState>((set) => ({
  quotes: {},
  connected: false,
  transport: null,
  applyQuotes: (qs) =>
    set((s) => {
      const next = { ...s.quotes };
      for (const q of qs) {
        const prev = next[q.symbol];
        // Keep the streamed (fresher) price if the REST snapshot is older, without blocking newer REST extended-hours updates.
        const prevRecent = prev?.time && q.time && prev.time > q.time && prev.tickAt && prev.time - q.time < 4 * 3600_000;
        if (prevRecent) {
          const sameReg = prev.marketState === 'REGULAR' || q.marketState === 'REGULAR';
          next[q.symbol] = {
            ...q,
            ...(sameReg ? { price: prev.price, change: prev.change, changePercent: prev.changePercent } : {}),
            bid: prev.bid ?? q.bid,
            ask: prev.ask ?? q.ask,
            preMarketPrice: q.preMarketPrice ?? prev.preMarketPrice,
            preMarketChange: q.preMarketChange ?? prev.preMarketChange,
            preMarketChangePercent: q.preMarketChangePercent ?? prev.preMarketChangePercent,
            postMarketPrice: q.postMarketPrice ?? prev.postMarketPrice,
            postMarketChange: q.postMarketChange ?? prev.postMarketChange,
            postMarketChangePercent: q.postMarketChangePercent ?? prev.postMarketChangePercent,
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

/** REST refresh of subscribed quotes while nothing streams, and alongside browser feeds (volume, day range, session). */
const POLL_MS = 5_000;
const POLL_WITH_FEEDS_MS = 10_000;
/** Longest wait between WebSocket retries on a host where /ws has never opened (serverless hosting). */
const MAX_WS_RETRY_NEVER_OPENED = 5 * 60_000;

/**
 * Live quotes. In order of preference: this server's WebSocket stream (/ws), which merges the server's providers;
 * sources the browser connects to directly (Yahoo, Coinbase, ...; see feeds.ts), where the server can't stream;
 * and REST polling of /api/quote, which also fills in the fields the feeds don't carry.
 */
class StreamClient {
  private ws: WebSocket | null = null;
  private refs = new Map<string, number>();
  private listeners = new Set<TickListener>();
  private backoff = 1000;
  private pendingSub = new Set<string>();
  private pendingUnsub = new Set<string>();
  private flushTimer: number | null = null;
  private everOpened = false;
  private wsFailed = false;
  private polling = false;
  private lastPoll = 0;
  private retryTimer: number | null = null;
  private pongTimer: number | null = null;
  private hiddenAt = 0;
  private feeds = new BrowserFeeds((ticks) => this.deliver(ticks));

  constructor() {
    if (typeof window === 'undefined') return;
    this.feeds.configure(useFeedSettings.getState());
    useFeedSettings.subscribe((cfg, prev) => {
      this.feeds.configure(cfg);
      if (cfg.mode !== prev.mode) {
        if (cfg.mode === 'browser') this.closeWs();
        else if (!this.ws) this.connect();
      }
      this.updateFeeds();
    });
    const onResume = (wasOffline = false) => {
      if (document.visibilityState !== 'visible') return;
      const sleptMs = this.hiddenAt ? Date.now() - this.hiddenAt : 0;
      this.hiddenAt = 0;
      if (wasOffline) this.backoff = 1000;
      // On mobile PWAs, sockets frequently survive as zombies (readyState === OPEN) after sleep.
      // Probe an open WS with an app-level ping and force-reconnect if it doesn't answer promptly.
      if (this.ws?.readyState === WebSocket.OPEN) {
        if (wasOffline || sleptMs > 5_000) this.probeWs();
      } else if ((!this.ws || this.ws.readyState > 1) && (this.everOpened || wasOffline || this.retryTimer === null)) {
        this.connect();
      }
      this.feeds.wake(wasOffline || sleptMs > 15_000);
      // Always pull a fresh REST snapshot immediately on wake/reconnect so prices catch up even before WS resumes.
      if (wasOffline || sleptMs > 5_000 || !this.streaming) this.poll(true, true);
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.hiddenAt = Date.now();
      else onResume(false);
    });
    window.addEventListener('online', () => onResume(true));
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) onResume(true);
    });
    window.setInterval(() => this.poll(), 1_000);
    // Pick the route at startup (server stream or browser feeds), so it's settled before the first subscription.
    window.setTimeout(() => {
      if (!this.ws) this.connect();
      this.updateFeeds();
    }, 0);
  }

  /** Verify an apparently-open WebSocket is alive; force-close & reconnect if silent for 3s. */
  private probeWs() {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    this.clearPongTimer();
    try {
      ws.send(JSON.stringify({ op: 'ping' }));
    } catch {
      ws.close();
      return;
    }
    this.pongTimer = window.setTimeout(() => {
      this.pongTimer = null;
      if (this.ws === ws) {
        this.backoff = 1000;
        this.closeWs();
        this.connect();
      }
    }, 3_000);
  }

  private clearPongTimer() {
    if (this.pongTimer !== null) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  /** Force a fresh connection and quote refresh (e.g. after sign-in or manual reconnect). */
  reconnect() {
    this.backoff = 1000;
    this.closeWs();
    if (this.mode !== 'browser') this.connect();
    this.feeds.wake(true);
    this.poll(true, true);
  }

  private get mode() {
    return useFeedSettings.getState().mode;
  }

  private get streaming() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Browser feeds run in "browser" mode, and in "auto" mode once the server's stream has proven unavailable. */
  private updateFeeds() {
    const mode = this.mode;
    const want = !this.streaming && (mode === 'browser' || (mode === 'auto' && this.wsFailed && !this.everOpened));
    if (want) {
      if (this.feeds.active) this.feeds.setSymbols([...this.refs.keys()]);
      else {
        this.feeds.start([...this.refs.keys()]);
        if (!useQuoteStore.getState().transport) useQuoteStore.setState({ transport: 'browser' });
      }
    } else if (this.feeds.active) {
      this.feeds.stop();
      if (useQuoteStore.getState().transport === 'browser') useQuoteStore.setState({ connected: false, transport: null });
    }
  }

  private deliver(ticks: Tick[]) {
    if (this.streaming) return;
    useQuoteStore.getState().applyTicks(ticks);
    for (const l of this.listeners) l(ticks);
    const st = useQuoteStore.getState();
    if (!st.connected || st.transport !== 'browser') useQuoteStore.setState({ connected: true, transport: 'browser' });
  }

  /** REST refresh of every subscribed symbol: the only source while nothing streams, a slower top-up beside feeds. */
  private poll(force = false, allowWhileStreaming = false) {
    if (this.polling || document.visibilityState !== 'visible') return;
    if (!allowWhileStreaming && this.streaming) return;
    const feedsLive = this.feeds.active && this.feeds.live;
    if (!force && Date.now() - this.lastPoll < (feedsLive ? POLL_WITH_FEEDS_MS : POLL_MS) - 250) return;
    const symbols = [...this.refs.keys()];
    if (!symbols.length) return;
    this.polling = true;
    this.lastPoll = Date.now();
    const batches: Promise<boolean>[] = [];
    for (let i = 0; i < symbols.length; i += 100)
      batches.push(
        fetchQuotes(symbols.slice(i, i + 100))
          .then((qs) => {
            const before = useQuoteStore.getState().quotes;
            // Without a feed, regular-session price changes also go to tick listeners so open charts keep moving.
            const ticks: Tick[] = [];
            if (!feedsLive && !this.streaming)
              for (const q of qs) {
                const prev = before[q.symbol];
                if (prev && q.price && q.time && q.price !== prev.price && q.time > (prev.time ?? 0))
                  ticks.push({ s: q.symbol, p: q.price, t: q.time, v: q.volume, mh: 1 });
              }
            useQuoteStore.getState().applyQuotes(qs);
            if (ticks.length) for (const l of this.listeners) l(ticks);
            return true;
          })
          .catch(() => false),
      );
    Promise.all(batches)
      .then((ok) => {
        if (this.streaming) return;
        if (this.feeds.active && this.feeds.live) {
          useQuoteStore.setState({ connected: true, transport: 'browser' });
          return;
        }
        const live = ok.some(Boolean);
        useQuoteStore.setState({ connected: live, transport: live ? 'poll' : null });
      })
      .finally(() => {
        this.polling = false;
      });
  }

  private closeWs() {
    this.clearPongTimer();
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null;
      ws.close();
    }
    if (useQuoteStore.getState().transport === 'ws') useQuoteStore.setState({ connected: false, transport: null });
  }

  private connect() {
    if (this.mode === 'browser') return;
    if (this.ws && this.ws.readyState <= 1) return;
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const token = localStorage.getItem(TOKEN_KEY);
    const ws = new WebSocket(`${proto}://${location.host}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`);
    this.ws = ws;
    ws.onopen = () => {
      this.backoff = 1000;
      this.everOpened = true;
      useQuoteStore.setState({ connected: true, transport: 'ws' });
      this.updateFeeds();
      if (this.refs.size) ws.send(JSON.stringify({ op: 'sub', symbols: [...this.refs.keys()] }));
      this.pendingSub.clear();
      this.pendingUnsub.clear();
    };
    ws.onmessage = (e) => {
      this.clearPongTimer();
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === 'pong') return;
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
      if (this.ws !== ws) return;
      this.clearPongTimer();
      this.ws = null;
      if (!this.everOpened) this.wsFailed = true;
      if (useQuoteStore.getState().transport === 'ws') useQuoteStore.setState({ connected: false, transport: null });
      this.updateFeeds();
      this.poll(true);
      this.retryTimer = window.setTimeout(() => {
        this.retryTimer = null;
        this.connect();
      }, this.backoff);
      // Hosts without WebSockets (Amplify answers the handshake with 400) never open: retry rarely.
      this.backoff = Math.min(this.backoff * 2, this.everOpened ? 20_000 : MAX_WS_RETRY_NEVER_OPENED);
    };
    ws.onerror = () => ws.close();
  }

  private scheduleFlush() {
    if (this.flushTimer !== null) return;
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = null;
      if (!this.ws && this.retryTimer === null) this.connect();
      if (this.ws?.readyState !== WebSocket.OPEN) {
        // onopen sends the full set; until then symbols come from the browser feeds and polling (new ones already
        // got a snapshot in subscribe()).
        this.pendingSub.clear();
        this.pendingUnsub.clear();
        this.updateFeeds();
        return;
      }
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
    // Load snapshots for anything missing or stale (e.g. re-visiting a symbol after a while).
    const now = Date.now();
    const quotes = useQuoteStore.getState().quotes;
    const missing = fresh.filter((s) => {
      const q = quotes[s];
      return !q || (!this.streaming && q.tickAt !== undefined && now - q.tickAt > 60_000);
    });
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
