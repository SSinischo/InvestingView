import { create } from 'zustand';
import { useEffect, useMemo } from 'react';
import type { Quote, Tick } from '../../shared/types';
import { ApiError, fetchQuotes, TOKEN_KEY } from './api';
import { BrowserFeeds } from './feeds';
import { useFeedSettings } from '../store/feeds';
import { markNextDay, tradingDay, type NextDay } from './session';

export type LiveQuote = Quote &
  NextDay & {
  dir?: 1 | -1;
  tickAt?: number;
  /** Last session's quote, loaded from this device at startup and not refreshed yet: show it, but don't act on it. */
  stale?: true;
};

/** Last-known quotes kept on this device, so a cold start shows prices at once while fresh ones load. */
const CACHE_KEY = 'sv-quotes';
const CACHE_MAX = 300;
const CACHE_MAX_AGE = 7 * 86400_000;

/** Quotes cached by versions that showed the overnight trade as the price kept the closing figures in `reg`: put them back. */
function closing(x: Quote): Quote {
  const { reg, rolled: _, ...q } = x as Quote & { reg?: Partial<Quote>; rolled?: string };
  return { ...q, ...reg };
}

function loadCachedQuotes(): Record<string, LiveQuote> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    const { at, q } = JSON.parse(raw) as { at?: number; q?: Quote[] };
    if (!Array.isArray(q) || !at || !(Date.now() - at < CACHE_MAX_AGE)) return {};
    const out: Record<string, LiveQuote> = {};
    for (const x of q) if (x && typeof x.symbol === 'string' && typeof x.price === 'number') out[x.symbol] = markNextDay({ ...closing(x), stale: true } as LiveQuote);
    return out;
  } catch {
    return {};
  }
}

interface QuoteState {
  quotes: Record<string, LiveQuote>;
  /** Live data is flowing: the server's stream (ws), sources the browser connects to (browser), or REST polling. */
  connected: boolean;
  transport: 'ws' | 'browser' | 'poll' | null;
  applyQuotes: (qs: Quote[]) => void;
  applyTicks: (ts: Tick[]) => void;
}

export const useQuoteStore = create<QuoteState>((set) => ({
  quotes: loadCachedQuotes(),
  connected: false,
  transport: null,
  applyQuotes: (qs) =>
    set((s) => {
      const next = { ...s.quotes };
      for (const q of qs) {
        const prev = next[q.symbol] as LiveQuote | undefined;
        // Keep the streamed (fresher) price if the REST snapshot is older, without blocking newer REST extended-hours updates.
        const prevRecent = prev?.time && q.time && prev.time > q.time && prev.tickAt && prev.time - q.time < 4 * 3600_000;
        let m: LiveQuote;
        if (prevRecent) {
          const sameReg = prev.marketState === 'REGULAR' || q.marketState === 'REGULAR';
          m = {
            ...q,
            ...(sameReg ? { price: prev.price, change: prev.change, changePercent: prev.changePercent } : {}),
            bid: prev.bid ?? q.bid,
            ask: prev.ask ?? q.ask,
            time: prev.time,
            dir: prev.dir,
            tickAt: prev.tickAt,
          };
        } else m = { ...prev, ...q, dir: prev?.dir, tickAt: prev?.tickAt, stale: undefined };
        next[q.symbol] = markNextDay(keepNewerExt(m, prev));
      }
      return { quotes: next };
    }),
  applyTicks: (ts) =>
    set((s) => {
      const next = { ...s.quotes };
      for (const t of ts) {
        const prev = next[t.s] as LiveQuote | undefined;
        if (!prev) continue;
        const q: LiveQuote = { ...prev, stale: undefined };
        const isCryptoLike = prev.type === 'CRYPTOCURRENCY' || prev.type === 'CURRENCY' || prev.type === 'FUTURE';
        // mh: 0 pre, 1 regular, 2 post, 3 extended, 4 overnight. Without a flag, fall back to the market state.
        const extended = t.mh !== undefined ? t.mh !== 1 : prev.marketState !== undefined && prev.marketState !== 'REGULAR';
        if (extended && !isCryptoLike) {
          if (t.mh === 0) q.marketState = 'PRE';
          else if (t.mh === 2) q.marketState = 'POST';
          else if (t.mh === 4) q.marketState = 'POSTPOST';
          const base = prev.price;
          // The price shown is the closing one, which this trade doesn't change: nothing to flash.
          q.dir = undefined;
          if (t.mh === 0 || (t.mh === undefined && prev.marketState === 'PRE')) {
            q.preMarketPrice = t.p;
            q.preMarketChange = t.p - base;
            q.preMarketChangePercent = base ? ((t.p - base) / base) * 100 : undefined;
            q.preMarketTime = Math.max(prev.preMarketTime ?? 0, t.t);
          } else {
            q.postMarketPrice = t.p;
            q.postMarketChange = t.p - base;
            q.postMarketChangePercent = base ? ((t.p - base) / base) * 100 : undefined;
            q.postMarketTime = Math.max(prev.postMarketTime ?? 0, t.t);
          }
        } else {
          if (!isCryptoLike && t.mh === 1) {
            q.marketState = 'REGULAR';
            // First regular-session tick of a new trading day: rotate prevClose to yesterday's close and clear stale OHLCV.
            const gmt = (prev.gmtOffset ?? 0) / 1000;
            if (prev.time && prev.price > 0 && (prev.timezone || prev.gmtOffset !== undefined) && tradingDay(t.t / 1000, prev.timezone, gmt) > tradingDay(prev.time / 1000, prev.timezone, gmt)) {
              q.prevClose = prev.price;
              q.open = t.o ?? t.p;
              q.high = t.h ?? t.p;
              q.low = t.l ?? t.p;
              q.volume = t.v;
            }
          }
          q.dir = t.p > prev.price ? 1 : t.p < prev.price ? -1 : prev.dir;
          q.price = t.p;
          const pc = q.prevClose;
          if (t.c !== undefined) q.change = t.c;
          else if (pc) q.change = t.p - pc;
          if (t.cp !== undefined) q.changePercent = t.cp;
          else if (pc) q.changePercent = ((t.p - pc) / pc) * 100;
          if (t.h) q.high = t.h;
          if (t.l) q.low = t.l;
          if (t.o) q.open = t.o;
          if (t.v) q.volume = t.v;
          q.time = Math.max(prev.time ?? 0, t.t);
        }
        if (t.b) q.bid = t.b;
        if (t.a) q.ask = t.a;
        // An extended-hours trade dates its own price, not the regular session's: the time stays the last regular
        // trade's, so the new trading day can be told apart (see session.ts).
        if (isCryptoLike) q.time = Math.max(prev.time ?? 0, t.t);
        q.tickAt = Date.now();
        next[t.s] = markNextDay(q);
      }
      return { quotes: next };
    }),
}));

/**
 * A REST snapshot's extended-hours fields can be older than the streamed ones (Yahoo's quote carries no overnight
 * trades, so its post-market price stops at 20:00): keep whichever side traded last.
 */
function keepNewerExt(m: LiveQuote, prev: LiveQuote | undefined): LiveQuote {
  if (!prev) return m;
  const out = { ...m };
  if ((prev.preMarketTime ?? 0) > (m.preMarketTime ?? 0) && prev.preMarketPrice !== undefined) {
    out.preMarketPrice = prev.preMarketPrice;
    out.preMarketChange = prev.preMarketChange;
    out.preMarketChangePercent = prev.preMarketChangePercent;
    out.preMarketTime = prev.preMarketTime;
  }
  if ((prev.postMarketTime ?? 0) > (m.postMarketTime ?? 0) && prev.postMarketPrice !== undefined) {
    out.postMarketPrice = prev.postMarketPrice;
    out.postMarketChange = prev.postMarketChange;
    out.postMarketChangePercent = prev.postMarketChangePercent;
    out.postMarketTime = prev.postMarketTime;
  }
  return out;
}

type TickListener = (ticks: Tick[]) => void;

/**
 * How much a subscriber needs its prices: a single-symbol display (a quote header, a row that subscribes itself),
 * a list (all of a watchlist's or a page's symbols, on screen or not), or background work (alerts, paper trading).
 * Rows actually on screen (see visibleRef) come before all of these.
 */
export type SubPriority = 'focus' | 'list' | 'background';
const TIER: Record<SubPriority, number> = { focus: 1, list: 2, background: 3 };

/** REST refresh of subscribed quotes while nothing streams, and alongside browser feeds (volume, day range, session). */
const POLL_MS = 5_000;
const POLL_WITH_FEEDS_MS = 10_000;
/** Quote requests give up sooner than other API calls: after a phone wakes, a dead connection can hang a request. */
const QUOTE_TIMEOUT_MS = 6_000;
/** Most symbols per quote request (the server's Yahoo batch size). */
const BATCH = 100;
/** Longest wait between WebSocket retries on a host where /ws has never opened (serverless hosting). */
const MAX_WS_RETRY_NEVER_OPENED = 5 * 60_000;
/**
 * Set when this host's /ws refused to open (Amplify has no WebSockets). Next start goes straight to the browser
 * feeds and checks /ws again only after startup, instead of waiting for it to fail first.
 */
const NO_WS_KEY = 'sv-no-ws';
const NO_WS_TTL = 7 * 86400_000;
const NO_WS_PROBE_MS = 30_000;

function noWsKnown() {
  try {
    const at = Number(localStorage.getItem(NO_WS_KEY));
    return at > 0 && Date.now() - at < NO_WS_TTL;
  } catch {
    return false;
  }
}

/**
 * Live quotes. In order of preference: this server's WebSocket stream (/ws), which merges the server's providers;
 * sources the browser connects to directly (Yahoo, Coinbase, ...; see feeds.ts), where the server can't stream;
 * and REST polling of /api/quote, which also fills in the fields the feeds don't carry.
 * Requests go out in order of need: symbols on screen first, then single-symbol displays, lists, background work.
 */
class StreamClient {
  private ws: WebSocket | null = null;
  private refs = new Map<string, number>();
  /** Subscription counts per symbol for each tier (focus, list, background). */
  private tiers = new Map<string, [number, number, number]>();
  private listeners = new Set<TickListener>();
  private backoff = 1000;
  private pendingSub = new Set<string>();
  private pendingUnsub = new Set<string>();
  private flushTimer: number | null = null;
  private everOpened = false;
  private wsFailed = false;
  private polling = false;
  private pollCtl: AbortController | null = null;
  private lastPoll = 0;
  /** Symbols that need a first (or fresh) snapshot, sent together once the rows they belong to have laid out. */
  private pendingSnap = new Set<string>();
  private snapScheduled = false;
  private snapCtls = new Set<AbortController>();
  /** Symbols with a quote request in flight, so a new subscriber doesn't ask for them again. */
  private inflight = new Map<string, number>();
  private retryTimer: number | null = null;
  private pongTimer: number | null = null;
  private hiddenAt = 0;
  private feeds = new BrowserFeeds((ticks) => this.deliver(ticks));
  // Elements showing a symbol, and which of them are on screen.
  private io: IntersectionObserver | null = null;
  private observed = new Map<Element, string>();
  private onScreen = new Set<Element>();
  private visible = new Map<string, number>();
  private visTimer: number | null = null;

  constructor() {
    if (typeof window === 'undefined') return;
    this.wsFailed = noWsKnown();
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
      // Requests left over from before the phone slept may never answer: drop them rather than wait them out.
      if (wasOffline || sleptMs > 5_000 || !this.streaming) {
        for (const c of this.snapCtls) c.abort();
        this.poll(true, true, true);
      }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.hiddenAt = Date.now();
        this.saveCache();
      } else onResume(false);
    });
    window.addEventListener('pagehide', () => this.saveCache());
    window.addEventListener('online', () => onResume(true));
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) onResume(true);
    });
    window.setInterval(() => this.poll(), 1_000);
    // Pick the route at startup (server stream or browser feeds), so it's settled before the first subscription.
    window.setTimeout(() => {
      if (this.wsFailed && this.mode === 'auto' && !this.ws) {
        // /ws didn't open on this host last time: stream from the browser now and look at /ws again off the startup path.
        this.updateFeeds();
        this.backoff = 60_000;
        this.retryTimer = window.setTimeout(() => {
          this.retryTimer = null;
          this.connect();
        }, NO_WS_PROBE_MS);
        return;
      }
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
    this.poll(true, true, true);
  }

  private get mode() {
    return useFeedSettings.getState().mode;
  }

  private get streaming() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  private pollInterval() {
    return this.feeds.active && this.feeds.live ? POLL_WITH_FEEDS_MS : POLL_MS;
  }

  // ------------------------------------------------------------------ priority

  /** 0 on screen, then the most urgent tier among the symbol's subscribers. */
  private rank(symbol: string): number {
    if (this.visible.has(symbol)) return 0;
    const t = this.tiers.get(symbol);
    if (t) for (let i = 0; i < 3; i++) if (t[i] > 0) return i + 1;
    return 3;
  }

  /** The symbols, most urgent first (stable within a tier, so list order is kept). */
  private ranked(symbols: Iterable<string>): string[] {
    const withRank = [...symbols].map((s) => [this.rank(s), s] as const);
    withRank.sort((a, b) => a[0] - b[0]);
    return withRank.map((x) => x[1]);
  }

  /** Start tracking whether an element showing `symbol` is on screen. */
  observe(el: Element, symbol: string) {
    if (typeof IntersectionObserver === 'undefined') return;
    this.io ??= new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const e of entries) {
          const s = this.observed.get(e.target);
          if (!s) continue;
          if (e.isIntersecting && !this.onScreen.has(e.target)) {
            this.onScreen.add(e.target);
            this.visible.set(s, (this.visible.get(s) ?? 0) + 1);
            changed = true;
          } else if (!e.isIntersecting && this.onScreen.has(e.target)) {
            this.onScreen.delete(e.target);
            this.dropVisible(s);
            changed = true;
          }
        }
        if (changed) this.visibilityChanged();
      },
      // Rows just past the edge count too: they're a flick away.
      { rootMargin: '200px 0px' },
    );
    this.observed.set(el, symbol);
    this.io.observe(el);
  }

  unobserve(el: Element) {
    this.io?.unobserve(el);
    const s = this.observed.get(el);
    this.observed.delete(el);
    if (s && this.onScreen.delete(el)) {
      this.dropVisible(s);
      this.visibilityChanged();
    }
  }

  private dropVisible(s: string) {
    const n = (this.visible.get(s) ?? 1) - 1;
    if (n > 0) this.visible.set(s, n);
    else this.visible.delete(s);
  }

  /** Re-rank the browser feeds' symbols (Finnhub's free plan carries only 50: those on screen get them). */
  private visibilityChanged() {
    if (this.visTimer !== null) return;
    this.visTimer = window.setTimeout(() => {
      this.visTimer = null;
      if (this.feeds.active) this.feeds.setSymbols(this.ranked(this.refs.keys()));
    }, 250);
  }

  // ------------------------------------------------------------------ browser feeds

  /** Browser feeds run in "browser" mode, and in "auto" mode once the server's stream has proven unavailable. */
  private updateFeeds() {
    const mode = this.mode;
    const want = !this.streaming && (mode === 'browser' || (mode === 'auto' && this.wsFailed && !this.everOpened));
    if (want) {
      if (this.feeds.active) this.feeds.setSymbols(this.ranked(this.refs.keys()));
      else {
        this.feeds.start(this.ranked(this.refs.keys()));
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

  // ------------------------------------------------------------------ REST

  private track(symbols: string[], d: 1 | -1) {
    for (const s of symbols) {
      const n = (this.inflight.get(s) ?? 0) + d;
      if (n > 0) this.inflight.set(s, n);
      else this.inflight.delete(s);
    }
  }

  /** One quote request, retried once: right after a phone wakes, the first request often fails or hangs. */
  private async fetchBatch(batch: string[], signal: AbortSignal): Promise<Quote[]> {
    try {
      return await fetchQuotes(batch, { signal, timeoutMs: QUOTE_TIMEOUT_MS });
    } catch (e) {
      if (signal.aborted || (e instanceof ApiError && e.status < 500)) throw e;
      await new Promise((r) => setTimeout(r, 400));
      if (signal.aborted) throw e;
      return fetchQuotes(batch, { signal, timeoutMs: QUOTE_TIMEOUT_MS });
    }
  }

  /**
   * Fetch quotes most urgent first: what's on screen (and single-symbol displays) goes out alone, so it isn't
   * held up by off-screen rows, then the rest in parallel. `apply` gets each batch as it arrives.
   */
  private async fetchRanked(symbols: string[], signal: AbortSignal, apply: (qs: Quote[]) => void): Promise<boolean[]> {
    let ranked = this.ranked(symbols);
    const run = (batch: string[]) =>
      this.fetchBatch(batch, signal).then(
        (qs) => {
          if (signal.aborted) return false;
          apply(qs);
          return true;
        },
        () => false,
      );
    const results: boolean[] = [];
    let lead = 0;
    while (lead < ranked.length && lead < BATCH && this.rank(ranked[lead]) <= 1) lead++;
    if (lead > 0 && lead < ranked.length) {
      results.push(await run(ranked.slice(0, lead)));
      if (signal.aborted) return results;
      ranked = ranked.slice(lead);
    }
    const batches: Promise<boolean>[] = [];
    for (let i = 0; i < ranked.length; i += BATCH) batches.push(run(ranked.slice(i, i + BATCH)));
    results.push(...(await Promise.all(batches)));
    return results;
  }

  /**
   * REST refresh of every subscribed symbol: the only source while nothing streams, a slower top-up beside feeds.
   * `restart` replaces a refresh still in flight (after the phone slept, it may never answer).
   */
  private poll(force = false, allowWhileStreaming = false, restart = false) {
    if (document.visibilityState !== 'visible') return;
    if (this.polling && !restart) return;
    if (!allowWhileStreaming && this.streaming) return;
    const feedsLive = this.feeds.active && this.feeds.live;
    if (!force && Date.now() - this.lastPoll < this.pollInterval() - 250) return;
    const symbols = [...this.refs.keys()];
    if (!symbols.length) return;
    this.pollCtl?.abort();
    const ctl = new AbortController();
    this.pollCtl = ctl;
    this.polling = true;
    this.lastPoll = Date.now();
    this.track(symbols, 1);
    this.fetchRanked(symbols, ctl.signal, (qs) => {
      const before = useQuoteStore.getState().quotes;
      // Without a feed, regular-session price changes also go to tick listeners so open charts keep moving.
      const ticks: Tick[] = [];
      if (!feedsLive && !this.streaming)
        for (const q of qs) {
          const prev = before[q.symbol];
          if (prev && !prev.stale && q.price && q.time && q.price !== prev.price && q.time > (prev.time ?? 0))
            ticks.push({ s: q.symbol, p: q.price, t: q.time, v: q.volume, mh: 1 });
        }
      useQuoteStore.getState().applyQuotes(qs);
      if (ticks.length) for (const l of this.listeners) l(ticks);
    })
      .then((ok) => {
        if (ctl.signal.aborted || this.streaming) return;
        if (this.feeds.active && this.feeds.live) {
          useQuoteStore.setState({ connected: true, transport: 'browser' });
          return;
        }
        const live = ok.some(Boolean);
        useQuoteStore.setState({ connected: live, transport: live ? 'poll' : null });
        // Nothing came back (often the network is still waking up): try again in a couple of seconds.
        if (!live) this.lastPoll = Date.now() - this.pollInterval() + 2_000;
      })
      .finally(() => {
        this.track(symbols, -1);
        if (this.pollCtl === ctl) {
          this.pollCtl = null;
          this.polling = false;
        }
      });
  }

  /** Wait two frames, so rows mounted with these subscriptions have reported whether they're on screen. */
  private scheduleSnapshot() {
    if (this.snapScheduled) return;
    this.snapScheduled = true;
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      this.snapScheduled = false;
      this.runSnapshot();
    };
    requestAnimationFrame(() => requestAnimationFrame(run));
    window.setTimeout(run, 150);
  }

  /** One request for everything that subscribed since the last one, instead of one per component. */
  private runSnapshot() {
    const want = [...this.pendingSnap].filter((s) => this.refs.has(s) && !this.inflight.has(s));
    this.pendingSnap.clear();
    if (!want.length) return;
    // Nothing polled yet (startup) or a poll is nearly due: refresh everything subscribed in one go.
    if (!this.streaming && !this.polling && document.visibilityState === 'visible' && Date.now() - this.lastPoll > this.pollInterval() - 1_500) {
      this.poll(true);
      return;
    }
    const ctl = new AbortController();
    this.snapCtls.add(ctl);
    this.track(want, 1);
    this.fetchRanked(want, ctl.signal, (qs) => useQuoteStore.getState().applyQuotes(qs)).finally(() => {
      this.snapCtls.delete(ctl);
      this.track(want, -1);
    });
  }

  /** Keep the quotes in use for the next cold start. */
  private saveCache() {
    try {
      const quotes = useQuoteStore.getState().quotes;
      const subscribed = this.ranked(this.refs.keys());
      const inUse = new Set(subscribed);
      const others = Object.keys(quotes)
        .filter((s) => !inUse.has(s))
        .sort((a, b) => (quotes[b].time ?? 0) - (quotes[a].time ?? 0));
      const out: Quote[] = [];
      for (const s of [...subscribed, ...others]) {
        const q = quotes[s];
        if (!q) continue;
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { dir, tickAt, stale, ...rest } = q;
        out.push(rest);
        if (out.length >= CACHE_MAX) break;
      }
      localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), q: out }));
    } catch {
      /* storage full or unavailable */
    }
  }

  // ------------------------------------------------------------------ server stream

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
      try {
        localStorage.removeItem(NO_WS_KEY);
      } catch {
        /* unavailable */
      }
      useQuoteStore.setState({ connected: true, transport: 'ws' });
      this.updateFeeds();
      if (this.refs.size) ws.send(JSON.stringify({ op: 'sub', symbols: this.ranked(this.refs.keys()) }));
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
      if (!this.everOpened) {
        this.wsFailed = true;
        // Remember it (online only: offline, every host fails), so the next start doesn't wait for this again.
        if (navigator.onLine !== false)
          try {
            localStorage.setItem(NO_WS_KEY, String(Date.now()));
          } catch {
            /* unavailable */
          }
      }
      if (useQuoteStore.getState().transport === 'ws') useQuoteStore.setState({ connected: false, transport: null });
      this.updateFeeds();
      // Switch to polling at once, unless a refresh just went out (e.g. the startup snapshot).
      if (Date.now() - this.lastPoll > 2_000) this.poll(true);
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
        // onopen sends the full set; until then symbols come from the browser feeds and polling (new ones get a
        // snapshot from scheduleSnapshot()).
        this.pendingSub.clear();
        this.pendingUnsub.clear();
        this.updateFeeds();
        return;
      }
      if (this.pendingSub.size) this.ws.send(JSON.stringify({ op: 'sub', symbols: this.ranked(this.pendingSub) }));
      if (this.pendingUnsub.size) this.ws.send(JSON.stringify({ op: 'unsub', symbols: [...this.pendingUnsub] }));
      this.pendingSub.clear();
      this.pendingUnsub.clear();
    }, 25);
  }

  subscribe(symbols: string[], priority: SubPriority = 'list'): () => void {
    const tier = TIER[priority] - 1;
    const fresh: string[] = [];
    for (const s of symbols) {
      const n = this.refs.get(s) ?? 0;
      this.refs.set(s, n + 1);
      const t = this.tiers.get(s) ?? [0, 0, 0];
      t[tier]++;
      this.tiers.set(s, t);
      if (n === 0) {
        fresh.push(s);
        if (this.pendingUnsub.has(s)) this.pendingUnsub.delete(s);
        else this.pendingSub.add(s);
      }
    }
    // Load snapshots for anything missing or stale (e.g. re-visiting a symbol after a while, or last session's cache).
    const now = Date.now();
    const quotes = useQuoteStore.getState().quotes;
    for (const s of fresh) {
      const q = quotes[s];
      if (!q || q.stale || (!this.streaming && q.tickAt !== undefined && now - q.tickAt > 60_000)) this.pendingSnap.add(s);
    }
    if (this.pendingSnap.size && typeof window !== 'undefined') this.scheduleSnapshot();
    if (fresh.length && typeof window !== 'undefined') this.scheduleFlush();
    return () => {
      for (const s of symbols) {
        const t = this.tiers.get(s);
        if (t) {
          t[tier] = Math.max(0, t[tier] - 1);
          if (!t[0] && !t[1] && !t[2]) this.tiers.delete(s);
        }
        const n = (this.refs.get(s) ?? 1) - 1;
        if (n <= 0) {
          this.refs.delete(s);
          if (this.pendingSub.has(s)) this.pendingSub.delete(s);
          else this.pendingUnsub.add(s);
        } else this.refs.set(s, n);
      }
      if (typeof window !== 'undefined') this.scheduleFlush();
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
export function useSubscribe(symbols: (string | undefined)[], priority: SubPriority = 'list') {
  const key = symbols.filter(Boolean).join(',');
  useEffect(() => {
    if (!key) return;
    return stream.subscribe(key.split(','), priority);
  }, [key, priority]);
}

export function useQuote(symbol: string | undefined): LiveQuote | undefined {
  useSubscribe([symbol], 'focus');
  return useQuoteStore((s) => (symbol ? s.quotes[symbol] : undefined));
}

export function useQuotesMap(symbols: string[]): Record<string, LiveQuote> {
  useSubscribe(symbols);
  const key = symbols.join(',');
  const quotes = useQuoteStore((s) => s.quotes);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => Object.fromEntries(symbols.map((s) => [s, quotes[s]])), [key, quotes]);
}

type VisibleRef = (el: Element | null) => (() => void) | undefined;
const visibleRefs = new Map<string, VisibleRef>();

/**
 * Ref for an element that shows `symbol` (a watchlist row, a quote card): while it is on screen, that symbol's
 * quotes are requested ahead of everything else. One stable callback per symbol, so it can be used inside maps.
 */
export function visibleRef(symbol: string): VisibleRef {
  let fn = visibleRefs.get(symbol);
  if (!fn) {
    fn = (el) => {
      if (!el) return undefined;
      stream.observe(el, symbol);
      return () => stream.unobserve(el);
    };
    visibleRefs.set(symbol, fn);
  }
  return fn;
}
