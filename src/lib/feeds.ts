// Live quote sources the browser connects to directly. Used where the StonksView server can't stream (Amplify
// Hosting has no WebSockets) or when the user picks "browser" mode. Each symbol is claimed by the first enabled,
// working source that carries it; if a source fails or says it doesn't carry a symbol, the next one takes over.
import { create } from 'zustand';
import type { Tick } from '../../shared/types';
import { decodePricingData, pricingToTick } from '../../shared/yahooStream';
import type { FeedId } from '../store/feeds';

export type FeedState = 'off' | 'idle' | 'connecting' | 'live' | 'error';

export interface FeedStatus {
  state: FeedState;
  symbols: number;
  lastTick?: number;
  error?: string;
}

export const FEED_ORDER: FeedId[] = ['finnhub', 'coinbase', 'kraken', 'yahoo'];

export const useFeedStatus = create<Record<FeedId, FeedStatus>>(() => ({
  finnhub: { state: 'off', symbols: 0 },
  coinbase: { state: 'off', symbols: 0 },
  kraken: { state: 'off', symbols: 0 },
  yahoo: { state: 'off', symbols: 0 },
}));

/** Yahoo-style crypto pair (BTC-USD). */
const CRYPTO_USD = /^[A-Z0-9]{2,15}-USD$/;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

abstract class Feed {
  abstract readonly id: FeedId;
  /** Most symbols one connection may carry (Finnhub's free plan allows 50). */
  capacity = Infinity;
  /** Symbols this source said it doesn't carry; they go to the next source. */
  readonly rejected = new Set<string>();
  protected ws: WebSocket | null = null;
  protected want = new Set<string>();
  protected subscribed = new Set<string>();
  private backoff = 1000;
  private retry: number | null = null;
  private stableTimer: number | null = null;
  private failures = 0;
  private fatalError: string | null = null;
  status: FeedStatus = { state: 'idle', symbols: 0 };

  constructor(
    protected emit: (t: Tick) => void,
    private changed: (reassign: boolean) => void,
  ) {}

  abstract accepts(symbol: string): boolean;
  protected abstract url(): string;
  protected abstract send(add: string[], remove: string[]): void;
  protected abstract handle(data: string): void;
  protected onOpen() {
    this.sync();
  }

  /** Claims symbols only while not failing, so they fall through to the next source meanwhile. */
  get usable() {
    return this.status.state !== 'error';
  }

  setSymbols(symbols: string[]) {
    this.want = new Set(symbols);
    this.setStatus({ symbols: this.want.size }, false);
    if (!this.want.size) {
      // A failing source keeps retrying with no symbols, so it can take its symbols back once it recovers.
      if (this.status.state !== 'error') this.close();
      return;
    }
    if (!this.ws && this.retry === null) this.connect();
    else this.sync();
  }

  /** Reconnect now, e.g. when the page comes back to the foreground (phones drop sockets in the background). */
  wake(cycleZombie = false) {
    if (!this.want.size && this.status.state !== 'error') return;
    if (this.ws) {
      const stale = cycleZombie && (!this.status.lastTick || Date.now() - this.status.lastTick > 20_000);
      if (this.ws.readyState > 1 || stale) this.close();
      else return;
    }
    if (this.retry !== null) clearTimeout(this.retry);
    this.retry = null;
    this.backoff = 1000;
    this.connect();
  }

  /** Disconnect until symbols are assigned again. */
  park() {
    this.want.clear();
    this.failures = 0;
    this.close();
    this.setStatus({ state: 'idle', symbols: 0, error: undefined }, false);
  }

  stop() {
    this.park();
    this.setStatus({ state: 'off' }, false);
  }

  protected reject(symbol: string) {
    if (this.rejected.has(symbol)) return;
    this.rejected.add(symbol);
    this.subscribed.delete(symbol);
    this.changed(true);
  }

  protected tick(t: Tick) {
    this.failures = 0;
    this.backoff = 1000;
    this.status.lastTick = Date.now();
    if (this.status.state !== 'live') this.setStatus({ state: 'live', error: undefined }, true);
    this.emit(t);
  }

  /** Immediately fail this feed (e.g. invalid API key error frame) so symbols fail over to the next feed. */
  protected failNow(message: string) {
    this.fatalError = message;
    this.failures = Math.max(this.failures, 1);
    const ws = this.ws;
    if (ws) {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    } else {
      this.fail(message);
    }
  }

  protected setStatus(patch: Partial<FeedStatus>, reassign: boolean) {
    this.status = { ...this.status, ...patch };
    this.changed(reassign);
  }

  protected close() {
    if (this.retry !== null) clearTimeout(this.retry);
    this.retry = null;
    if (this.stableTimer !== null) clearTimeout(this.stableTimer);
    this.stableTimer = null;
    this.fatalError = null;
    const ws = this.ws;
    this.ws = null;
    this.subscribed.clear();
    if (ws) {
      ws.onclose = ws.onerror = ws.onmessage = ws.onopen = null;
      try {
        ws.close();
      } catch {
        /* already closed */
      }
    }
    if (this.status.state !== 'off') this.setStatus({ state: 'idle', error: undefined }, false);
  }

  private connect() {
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url());
    } catch (e) {
      this.fail(String(e));
      return;
    }
    this.ws = ws;
    // Keep failed feeds in 'error' until onopen succeeds so reassign() doesn't steal symbols prematurely.
    if (this.status.state !== 'live' && this.status.state !== 'error') this.setStatus({ state: 'connecting' }, false);
    let opened = false;
    this.fatalError = null;
    ws.onopen = () => {
      opened = true;
      this.subscribed.clear();
      // Only clear the failure count once the socket stays healthy for 15s (or delivers a tick), so an auth/plan
      // error that opens and immediately disconnects still triggers failover.
      if (this.stableTimer !== null) clearTimeout(this.stableTimer);
      this.stableTimer = window.setTimeout(() => {
        this.stableTimer = null;
        if (this.ws === ws) {
          this.failures = 0;
          this.backoff = 1000;
        }
      }, 15_000);
      // Connected counts as live even before the first price: markets can be quiet.
      this.setStatus({ state: 'live', error: undefined }, true);
      this.onOpen();
    };
    ws.onmessage = (e) => {
      try {
        this.handle(typeof e.data === 'string' ? e.data : '');
      } catch {
        /* ignore malformed frames */
      }
    };
    ws.onerror = () => ws.close();
    ws.onclose = () => {
      if (this.ws !== ws) return;
      if (this.stableTimer !== null) clearTimeout(this.stableTimer);
      this.stableTimer = null;
      this.ws = null;
      this.subscribed.clear();
      const err = this.fatalError;
      this.fatalError = null;
      this.fail(err ?? (opened ? 'Disconnected, reconnecting…' : this.connectError()));
    };
  }

  protected connectError() {
    return 'Could not connect';
  }

  private fail(message: string) {
    this.failures++;
    // One drop is normal (network change, phone sleep): only hand symbols to other sources after repeated failures.
    const state: FeedState = this.failures >= 2 ? 'error' : 'connecting';
    this.setStatus({ state, error: message }, state === 'error');
    if (!this.want.size && state !== 'error') return;
    this.retry = window.setTimeout(() => {
      this.retry = null;
      if (!this.ws && (this.want.size || this.status.state === 'error')) this.connect();
    }, this.backoff);
    this.backoff = Math.min(this.backoff * 2, 60_000);
  }

  protected sync() {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const add = [...this.want].filter((s) => !this.subscribed.has(s));
    const remove = [...this.subscribed].filter((s) => !this.want.has(s));
    if (add.length || remove.length) this.send(add, remove);
    this.subscribed = new Set(this.want);
  }

  protected raw(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
}

/** Yahoo Finance's public streamer: stocks, ETFs, indices, futures, FX and crypto. */
class YahooFeed extends Feed {
  readonly id = 'yahoo';
  private heartbeat: number | null = null;
  accepts() {
    return true;
  }
  protected url() {
    return 'wss://streamer.finance.yahoo.com/?version=2';
  }
  protected onOpen() {
    super.onOpen();
    if (this.heartbeat) clearInterval(this.heartbeat);
    // Yahoo drops idle subscriptions, so the full set is re-sent every minute.
    this.heartbeat = window.setInterval(() => {
      if (!this.ws) {
        if (this.heartbeat) clearInterval(this.heartbeat);
        this.heartbeat = null;
      } else if (this.want.size) this.raw({ subscribe: [...this.want] });
    }, 60_000);
  }
  protected close() {
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
    super.close();
  }
  protected send(add: string[], remove: string[]) {
    if (add.length) this.raw({ subscribe: add });
    if (remove.length) this.raw({ unsubscribe: remove });
  }
  protected handle(data: string) {
    const msg = data.startsWith('{') ? JSON.parse(data) : { message: data };
    if (!msg.message) return;
    const bin = atob(msg.message);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const t = pricingToTick(decodePricingData(bytes));
    if (t && this.want.has(t.s)) this.tick(t);
  }
}

/**
 * Crypto exchanges report 24-hour change, high and low, while quotes use Yahoo's daily reference, so only the
 * price, bid and ask are taken from them; change is recomputed from the quote's previous close.
 */
function cryptoTick(s: string, p: number | undefined, extra: { b?: unknown; a?: unknown; bs?: unknown; as?: unknown; ls?: unknown; t?: unknown }): Tick | null {
  if (!p) return null;
  const tick: Tick = { s, p, t: (typeof extra.t === 'string' && Date.parse(extra.t)) || Date.now(), mh: 1 };
  const b = num(extra.b), a = num(extra.a), bs = num(extra.bs), as = num(extra.as), ls = num(extra.ls);
  if (b) tick.b = b;
  if (a) tick.a = a;
  if (bs) tick.bs = bs;
  if (as) tick.as = as;
  if (ls) tick.ls = ls;
  return tick;
}

/** Coinbase Exchange's public feed: trade-by-trade crypto prices with bid/ask. */
class CoinbaseFeed extends Feed {
  readonly id = 'coinbase';
  accepts(symbol: string) {
    return CRYPTO_USD.test(symbol);
  }
  protected url() {
    return 'wss://ws-feed.exchange.coinbase.com';
  }
  protected send(add: string[], remove: string[]) {
    if (add.length) this.raw({ type: 'subscribe', product_ids: add, channels: ['ticker'] });
    if (remove.length) this.raw({ type: 'unsubscribe', product_ids: remove, channels: ['ticker'] });
  }
  protected handle(data: string) {
    const m = JSON.parse(data);
    if (m.type === 'error') {
      // "XYZ-USD is not a valid product": the rest of the request still subscribes.
      const bad = /^(\S+) is not a valid product/.exec(m.reason ?? '')?.[1];
      if (bad) this.reject(bad.toUpperCase());
      return;
    }
    if (m.type !== 'ticker' || !m.product_id) return;
    const t = cryptoTick(m.product_id, num(m.price), { b: m.best_bid, a: m.best_ask, bs: m.best_bid_size, as: m.best_ask_size, ls: m.last_size, t: m.time });
    if (t && this.want.has(t.s)) this.tick(t);
  }
}

/** Kraken's public feed (v2): crypto prices with bid/ask, including pairs Coinbase doesn't list. */
class KrakenFeed extends Feed {
  readonly id = 'kraken';
  accepts(symbol: string) {
    return CRYPTO_USD.test(symbol);
  }
  protected url() {
    return 'wss://ws.kraken.com/v2';
  }
  private pair = (s: string) => s.replace('-', '/');
  protected send(add: string[], remove: string[]) {
    if (add.length) this.raw({ method: 'subscribe', params: { channel: 'ticker', symbol: add.map(this.pair) } });
    if (remove.length) this.raw({ method: 'unsubscribe', params: { channel: 'ticker', symbol: remove.map(this.pair) } });
  }
  protected handle(data: string) {
    const m = JSON.parse(data);
    if (m.method === 'subscribe' && m.success === false && typeof m.symbol === 'string') {
      this.reject(m.symbol.replace('/', '-'));
      return;
    }
    if (m.channel !== 'ticker' || !Array.isArray(m.data)) return;
    for (const d of m.data) {
      const t = cryptoTick(String(d.symbol).replace('/', '-'), num(d.last), { b: d.bid, a: d.ask, bs: d.bid_qty, as: d.ask_qty, t: d.timestamp });
      if (t && this.want.has(t.s)) this.tick(t);
    }
  }
}

/** Finnhub's trades feed for US stocks, with the user's own free API key. */
class FinnhubFeed extends Feed {
  readonly id = 'finnhub';
  capacity = 50;
  constructor(
    emit: (t: Tick) => void,
    changed: (reassign: boolean) => void,
    private key: string,
  ) {
    super(emit, changed);
  }
  accepts(symbol: string) {
    return /^[A-Z]{1,5}$/.test(symbol);
  }
  protected url() {
    return `wss://ws.finnhub.io?token=${encodeURIComponent(this.key)}`;
  }
  protected connectError() {
    return 'Could not connect: check the API key';
  }
  protected send(add: string[], remove: string[]) {
    for (const s of add) this.raw({ type: 'subscribe', symbol: s });
    for (const s of remove) this.raw({ type: 'unsubscribe', symbol: s });
  }
  protected handle(data: string) {
    const m = JSON.parse(data);
    if (m.type === 'error') {
      this.failNow(typeof m.msg === 'string' && m.msg ? m.msg : 'Finnhub error: check the API key');
      return;
    }
    if (m.type !== 'trade') return;
    // Trades carry only price and size; change is filled in from the quote's previous close.
    for (const d of m.data ?? []) if (this.want.has(d.s) && num(d.p)) this.tick({ s: d.s, p: d.p, t: d.t || Date.now(), ls: num(d.v) });
  }
}

export interface FeedConfig {
  enabled: Record<FeedId, boolean>;
  finnhubKey: string;
}

/** Runs the enabled browser feeds and batches their ticks. */
export class BrowserFeeds {
  private feeds = new Map<FeedId, Feed>();
  private symbols: string[] = [];
  private pending = new Map<string, Tick>();
  private flushTimer: number | null = null;
  private statusTimer: number | null = null;
  private reassignQueued = false;
  private finnhubKey = '';
  active = false;

  constructor(private onTicks: (ticks: Tick[]) => void) {}

  /** True while at least one source is connected. */
  get live() {
    for (const f of this.feeds.values()) if (f.status.state === 'live') return true;
    return false;
  }

  configure(cfg: FeedConfig) {
    const key = cfg.finnhubKey.trim();
    for (const id of FEED_ORDER) {
      const on = cfg.enabled[id] && (id !== 'finnhub' || !!key);
      const existing = this.feeds.get(id);
      if (existing && (!on || (id === 'finnhub' && key !== this.finnhubKey))) {
        existing.stop();
        this.feeds.delete(id);
      }
      if (on && !this.feeds.has(id)) this.feeds.set(id, this.create(id, key));
    }
    this.finnhubKey = key;
    this.reassign();
    this.publishStatus();
  }

  start(symbols: string[]) {
    this.active = true;
    this.setSymbols(symbols);
  }

  stop() {
    this.active = false;
    for (const f of this.feeds.values()) f.park();
    this.pending.clear();
    this.publishStatus();
  }

  setSymbols(symbols: string[]) {
    this.symbols = symbols;
    if (this.active) this.reassign();
  }

  wake(cycleZombie = false) {
    if (this.active) for (const f of this.feeds.values()) f.wake(cycleZombie);
  }

  private create(id: FeedId, key: string): Feed {
    const emit = (t: Tick) => this.queue(t);
    const changed = (reassign: boolean) => {
      if (reassign) this.queueReassign();
      this.queueStatus();
    };
    switch (id) {
      case 'yahoo':
        return new YahooFeed(emit, changed);
      case 'coinbase':
        return new CoinbaseFeed(emit, changed);
      case 'kraken':
        return new KrakenFeed(emit, changed);
      case 'finnhub':
        return new FinnhubFeed(emit, changed, key);
    }
  }

  /** Give each symbol to the first enabled source, in priority order, that carries it and is working. */
  private reassign() {
    if (!this.active) return;
    const assigned = new Map<FeedId, string[]>();
    for (const s of this.symbols) {
      for (const id of FEED_ORDER) {
        const f = this.feeds.get(id);
        if (!f || !f.usable || !f.accepts(s) || f.rejected.has(s)) continue;
        const list = assigned.get(id) ?? [];
        if (list.length >= f.capacity) continue;
        list.push(s);
        assigned.set(id, list);
        break;
      }
    }
    for (const [id, f] of this.feeds) f.setSymbols(assigned.get(id) ?? []);
  }

  private queueReassign() {
    if (this.reassignQueued) return;
    this.reassignQueued = true;
    queueMicrotask(() => {
      this.reassignQueued = false;
      this.reassign();
    });
  }

  private queue(t: Tick) {
    const prev = this.pending.get(t.s);
    this.pending.set(t.s, prev ? { ...prev, ...t, ls: (prev.ls ?? 0) + (t.ls ?? 0) || undefined } : t);
    if (this.flushTimer === null)
      this.flushTimer = window.setTimeout(() => {
        this.flushTimer = null;
        const ticks = [...this.pending.values()];
        this.pending.clear();
        if (ticks.length) this.onTicks(ticks);
      }, 100);
  }

  /** Status for the settings page, at most a few times a second. */
  private queueStatus() {
    if (this.statusTimer !== null) return;
    this.statusTimer = window.setTimeout(() => {
      this.statusTimer = null;
      this.publishStatus();
    }, 250);
  }

  private publishStatus() {
    const next = {} as Record<FeedId, FeedStatus>;
    for (const id of FEED_ORDER) {
      const f = this.feeds.get(id);
      next[id] = f ? (this.active ? { ...f.status } : { ...f.status, state: 'idle', symbols: 0 }) : { state: 'off', symbols: 0 };
    }
    useFeedStatus.setState(next);
  }
}
