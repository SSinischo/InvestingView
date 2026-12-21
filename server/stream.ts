import type { IncomingMessage, Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { decodePricingData, pricingToTick } from '../shared/yahooStream.ts';
import { getQuotes } from './market.ts';
import type { Quote, Tick } from '../shared/types.ts';

interface StreamProvider {
  name: string;
  /** Return true if this provider should handle a symbol. */
  accepts(symbol: string): boolean;
  setSymbols(symbols: string[]): void;
  start(onTick: (t: Tick) => void): void;
}

/** Yahoo Finance streamer (protobuf over websocket). Free; real-time for most US equities & crypto. */
class YahooStreamProvider implements StreamProvider {
  name = 'yahoo';
  private ws: WebSocket | null = null;
  private symbols = new Set<string>();
  private subscribed = new Set<string>();
  private onTick: (t: Tick) => void = () => {};
  private backoff = 1000;
  private heartbeat: NodeJS.Timeout | null = null;

  accepts() {
    return true;
  }

  start(onTick: (t: Tick) => void) {
    this.onTick = onTick;
  }

  setSymbols(symbols: string[]) {
    this.symbols = new Set(symbols);
    if (!this.symbols.size) {
      // Keep connection but drop subscriptions.
      this.sync();
      return;
    }
    if (!this.ws) this.connect();
    else this.sync();
  }

  private connect() {
    const ws = new WebSocket('wss://streamer.finance.yahoo.com/?version=2', {
      headers: { Origin: 'https://finance.yahoo.com' },
    });
    this.ws = ws;
    ws.on('open', () => {
      this.backoff = 1000;
      this.subscribed.clear();
      this.sync();
      this.heartbeat = setInterval(() => {
        // Yahoo drops idle subscriptions; periodically re-send the full set.
        if (ws.readyState === WebSocket.OPEN && this.symbols.size) ws.send(JSON.stringify({ subscribe: [...this.symbols] }));
      }, 60_000);
    });
    ws.on('message', (data) => {
      try {
        const text = data.toString();
        const msg = text.startsWith('{') ? JSON.parse(text) : { message: text };
        if (!msg.message) return;
        const decoded = decodePricingData(Buffer.from(msg.message, 'base64'));
        const tick = pricingToTick(decoded);
        if (tick) this.onTick(tick);
      } catch {
        /* ignore malformed frames */
      }
    });
    const reconnect = () => {
      if (this.heartbeat) clearInterval(this.heartbeat);
      this.heartbeat = null;
      if (this.ws !== ws) return;
      this.ws = null;
      if (!this.symbols.size) return;
      setTimeout(() => {
        if (!this.ws && this.symbols.size) this.connect();
      }, this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    };
    ws.on('close', reconnect);
    ws.on('error', () => ws.close());
  }

  private sync() {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const add = [...this.symbols].filter((s) => !this.subscribed.has(s));
    const remove = [...this.subscribed].filter((s) => !this.symbols.has(s));
    if (add.length) ws.send(JSON.stringify({ subscribe: add }));
    if (remove.length) ws.send(JSON.stringify({ unsubscribe: remove }));
    this.subscribed = new Set(this.symbols);
  }
}

/** Finnhub trades websocket (free API key). Real-time last-sale for US stocks. Enabled with FINNHUB_API_KEY. */
class FinnhubStreamProvider implements StreamProvider {
  name = 'finnhub';
  private ws: WebSocket | null = null;
  private symbols = new Set<string>();
  private subscribed = new Set<string>();
  private onTick: (t: Tick) => void = () => {};
  constructor(private token: string) {}

  accepts(symbol: string) {
    // Plain US tickers only (no indices, futures, FX, crypto or foreign suffixes).
    return /^[A-Z][A-Z0-9.]{0,6}$/.test(symbol) && !symbol.includes('.');
  }
  start(onTick: (t: Tick) => void) {
    this.onTick = onTick;
  }
  setSymbols(symbols: string[]) {
    this.symbols = new Set(symbols);
    if (!this.ws && this.symbols.size) this.connect();
    else this.sync();
  }
  private connect() {
    const ws = new WebSocket(`wss://ws.finnhub.io?token=${this.token}`);
    this.ws = ws;
    ws.on('open', () => {
      this.subscribed.clear();
      this.sync();
    });
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type !== 'trade') return;
        for (const d of msg.data ?? []) {
          const p = Number(d.p);
          if (!d.s || !Number.isFinite(p) || p <= 0) continue;
          const t = Number(d.t);
          const ls = Number(d.v);
          this.onTick({ s: String(d.s), p, t: Number.isFinite(t) && t > 0 ? t : Date.now(), ls: Number.isFinite(ls) && ls > 0 ? ls : undefined });
        }
      } catch {
        /* ignore */
      }
    });
    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      setTimeout(() => this.symbols.size && !this.ws && this.connect(), 5000);
    });
    ws.on('error', () => ws.close());
  }
  private sync() {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    for (const s of this.symbols) if (!this.subscribed.has(s)) ws.send(JSON.stringify({ type: 'subscribe', symbol: s }));
    for (const s of this.subscribed) if (!this.symbols.has(s)) ws.send(JSON.stringify({ type: 'unsubscribe', symbol: s }));
    this.subscribed = new Set(this.symbols);
  }
}

/** Alpaca market data websocket (free IEX feed or paid SIP). Enabled with ALPACA_KEY_ID + ALPACA_SECRET_KEY. */
class AlpacaStreamProvider implements StreamProvider {
  name = 'alpaca';
  private ws: WebSocket | null = null;
  private ready = false;
  private symbols = new Set<string>();
  private subscribed = new Set<string>();
  private onTick: (t: Tick) => void = () => {};
  constructor(
    private key: string,
    private secret: string,
    private feed: string,
  ) {}
  accepts(symbol: string) {
    // Plain US equities only — dot-suffix tickers like VOD.L, SAP.F, NESN.S are foreign exchanges.
    return /^[A-Z]{1,5}$/.test(symbol);
  }
  start(onTick: (t: Tick) => void) {
    this.onTick = onTick;
  }
  setSymbols(symbols: string[]) {
    this.symbols = new Set(symbols);
    if (!this.ws && this.symbols.size) this.connect();
    else this.sync();
  }
  private connect() {
    const ws = new WebSocket(`wss://stream.data.alpaca.markets/v2/${this.feed}`);
    this.ws = ws;
    this.ready = false;
    ws.on('message', (data) => {
      try {
        for (const m of JSON.parse(data.toString())) {
          if (m.T === 'success' && m.msg === 'connected') ws.send(JSON.stringify({ action: 'auth', key: this.key, secret: this.secret }));
          else if (m.T === 'success' && m.msg === 'authenticated') {
            this.ready = true;
            this.subscribed.clear();
            this.sync();
          } else if (m.T === 't') {
            const p = Number(m.p);
            if (!m.S || !Number.isFinite(p) || p <= 0) continue;
            const parsed = typeof m.t === 'string' ? Date.parse(m.t) : Number(m.t);
            const ls = Number(m.s);
            this.onTick({ s: String(m.S), p, t: Number.isFinite(parsed) && parsed > 0 ? parsed : Date.now(), ls: Number.isFinite(ls) && ls > 0 ? ls : undefined });
          }
        }
      } catch {
        /* ignore */
      }
    });
    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      setTimeout(() => this.symbols.size && !this.ws && this.connect(), 5000);
    });
    ws.on('error', () => ws.close());
  }
  private sync() {
    const ws = this.ws;
    if (!ws || !this.ready || ws.readyState !== WebSocket.OPEN) return;
    const add = [...this.symbols].filter((s) => !this.subscribed.has(s));
    const remove = [...this.subscribed].filter((s) => !this.symbols.has(s));
    if (add.length) ws.send(JSON.stringify({ action: 'subscribe', trades: add }));
    if (remove.length) ws.send(JSON.stringify({ action: 'unsubscribe', trades: remove }));
    this.subscribed = new Set(this.symbols);
  }
}

/** Coinbase Exchange public websocket (free, no API key). Sub-100ms real-time crypto trades & bid/ask. */
class CoinbaseStreamProvider implements StreamProvider {
  name = 'coinbase';
  private ws: WebSocket | null = null;
  private symbols = new Set<string>();
  private subscribed = new Set<string>();
  private onTick: (t: Tick) => void = () => {};
  private onProductsReady?: () => void;
  private backoff = 1000;
  private products = new Set<string>([
    'BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD', 'DOGE-USD', 'ADA-USD', 'AVAX-USD', 'LINK-USD', 'LTC-USD',
    'BCH-USD', 'DOT-USD', 'UNI-USD', 'NEAR-USD', 'ATOM-USD', 'XLM-USD', 'HBAR-USD', 'SUI-USD', 'AAVE-USD',
    'SHIB-USD', 'PEPE-USD', 'ARB-USD', 'OP-USD', 'APT-USD', 'ICP-USD', 'ETC-USD', 'FIL-USD', 'ALGO-USD',
  ]);

  constructor(onProductsReady?: () => void) {
    this.onProductsReady = onProductsReady;
  }

  private async loadProducts() {
    try {
      const r = await fetch('https://api.exchange.coinbase.com/products', {
        headers: { 'User-Agent': 'StonksView/1.0' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) return;
      const list = (await r.json()) as { id?: string; status?: string; trading_disabled?: boolean }[];
      const next = new Set<string>();
      for (const p of list) {
        if (p.id && p.status === 'online' && !p.trading_disabled) next.add(p.id.toUpperCase());
      }
      if (next.size) {
        this.products = next;
        this.onProductsReady?.();
      }
    } catch {
      /* keep built-in popular pairs fallback */
    }
  }

  accepts(symbol: string) {
    return this.products.has(symbol);
  }

  start(onTick: (t: Tick) => void) {
    this.onTick = onTick;
    void this.loadProducts();
  }

  setSymbols(symbols: string[]) {
    this.symbols = new Set(symbols);
    if (!this.symbols.size) {
      this.sync();
      return;
    }
    if (!this.ws) this.connect();
    else this.sync();
  }

  private connect() {
    const ws = new WebSocket('wss://ws-feed.exchange.coinbase.com');
    this.ws = ws;
    ws.on('open', () => {
      this.backoff = 1000;
      this.subscribed.clear();
      this.sync();
    });
    ws.on('message', (data) => {
      try {
        const m = JSON.parse(data.toString());
        if (m.type !== 'ticker' || !m.product_id) return;
        const p = Number(m.price);
        if (!Number.isFinite(p) || p <= 0) return;
        const tick: Tick = {
          s: m.product_id,
          p,
          t: m.time ? Date.parse(m.time) || Date.now() : Date.now(),
          mh: 1,
        };
        // Omit Coinbase's rolling 24h open/change/high/low so they don't oscillate against Yahoo's UTC-day reference.
        const bid = Number(m.best_bid), ask = Number(m.best_ask);
        if (Number.isFinite(bid) && bid > 0) tick.b = bid;
        if (Number.isFinite(ask) && ask > 0) tick.a = ask;
        const bs = Number(m.best_bid_size), as = Number(m.best_ask_size), ls = Number(m.last_size);
        if (Number.isFinite(bs) && bs > 0) tick.bs = bs;
        if (Number.isFinite(as) && as > 0) tick.as = as;
        if (Number.isFinite(ls) && ls > 0) tick.ls = ls;
        this.onTick(tick);
      } catch {
        /* ignore */
      }
    });
    const reconnect = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (!this.symbols.size) return;
      setTimeout(() => {
        if (!this.ws && this.symbols.size) this.connect();
      }, this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    };
    ws.on('close', reconnect);
    ws.on('error', () => ws.close());
  }

  private sync() {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const add = [...this.symbols].filter((s) => !this.subscribed.has(s));
    const remove = [...this.subscribed].filter((s) => !this.symbols.has(s));
    if (add.length) ws.send(JSON.stringify({ type: 'subscribe', product_ids: add, channels: ['ticker'] }));
    if (remove.length) ws.send(JSON.stringify({ type: 'unsubscribe', product_ids: remove, channels: ['ticker'] }));
    this.subscribed = new Set(this.symbols);
  }
}

interface ClientState {
  symbols: Set<string>;
  pending: Map<string, Tick>;
}

const MAX_SYMBOLS_PER_CLIENT = Number(process.env.MAX_SYMBOLS_PER_CLIENT ?? 3000);

export class StreamHub {
  private clients = new Map<WebSocket, ClientState>();
  private refs = new Map<string, number>();
  private providers: StreamProvider[] = [];
  private quotes = new Map<string, Quote>();
  private quoteAt = new Map<string, number>();
  private pollMs = Number(process.env.QUOTE_POLL_MS ?? 10_000);
  private pollTimer: NodeJS.Timeout | null = null;
  private flushTimer: NodeJS.Timeout | null = null;
  private polling = false;

  constructor() {
    // Providers are tried in order; each symbol is claimed by the first provider that accepts it.
    if (process.env.ALPACA_KEY_ID && process.env.ALPACA_SECRET_KEY)
      this.providers.push(new AlpacaStreamProvider(process.env.ALPACA_KEY_ID, process.env.ALPACA_SECRET_KEY, process.env.ALPACA_FEED ?? 'iex'));
    if (process.env.FINNHUB_API_KEY) this.providers.push(new FinnhubStreamProvider(process.env.FINNHUB_API_KEY));
    if (process.env.DISABLE_COINBASE_STREAM !== '1') this.providers.push(new CoinbaseStreamProvider(() => this.updateProviders()));
    if (process.env.DISABLE_YAHOO_STREAM !== '1') this.providers.push(new YahooStreamProvider());
  }

  /**
   * Upstream feeds and timers start with the first browser connection, so a host without WebSockets
   * (serverless, where clients poll /api/quote instead) never opens upstream sockets or runs background loops.
   */
  private ensureStarted() {
    if (this.pollTimer) return;
    for (const p of this.providers) p.start((t) => this.onTick(t));
    this.pollTimer = setInterval(() => this.poll(), this.pollMs);
    this.flushTimer = setInterval(() => this.flush(), Number(process.env.TICK_FLUSH_MS ?? 50));
  }

  get stats() {
    return { clients: this.clients.size, symbols: this.refs.size, providers: this.providers.map((p) => p.name) };
  }

  attach(server: Server, authorize: (req: IncomingMessage) => boolean = () => true) {
    const wss = new WebSocketServer({ server, path: '/ws', verifyClient: (info: { req: IncomingMessage }) => authorize(info.req) });
    wss.on('connection', (ws) => {
      this.ensureStarted();
      const state: ClientState = { symbols: new Set(), pending: new Map() };
      this.clients.set(ws, state);
      let alive = true;
      ws.on('pong', () => (alive = true));
      ws.on('error', () => ws.terminate());
      const ping = setInterval(() => {
        if (!alive) return ws.terminate();
        alive = false;
        try {
          ws.ping();
        } catch {
          ws.terminate();
        }
      }, 30_000);
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.op === 'ping') {
            this.send(ws, { type: 'pong', t: Date.now() });
            return;
          }
          const syms: string[] = Array.isArray(msg.symbols)
            ? msg.symbols.map((s: unknown) => String(s).toUpperCase()).slice(0, MAX_SYMBOLS_PER_CLIENT)
            : [];
          if (msg.op === 'sub') this.subscribe(ws, state, syms);
          else if (msg.op === 'unsub') this.unsubscribe(state, syms);
        } catch {
          /* ignore */
        }
      });
      ws.on('close', () => {
        clearInterval(ping);
        this.unsubscribe(state, [...state.symbols]);
        this.clients.delete(ws);
      });
    });
  }

  private subscribe(ws: WebSocket, state: ClientState, symbols: string[]) {
    // Bound the total per connection so one client can't inflate upstream subscriptions indefinitely.
    const room = Math.max(0, MAX_SYMBOLS_PER_CLIENT - state.symbols.size);
    const seen = new Set<string>();
    const fresh: string[] = [];
    for (const s of symbols) {
      if (fresh.length >= room) break;
      if (seen.has(s) || state.symbols.has(s) || !/^[A-Z0-9^=.\-]{1,24}$/.test(s)) continue;
      seen.add(s);
      fresh.push(s);
    }
    for (const s of fresh) {
      state.symbols.add(s);
      this.refs.set(s, (this.refs.get(s) ?? 0) + 1);
    }
    if (fresh.length) this.updateProviders();
    // Send a snapshot right away so the UI has full data; refresh any missing or stale entries.
    const now = Date.now();
    const known = fresh.map((s) => this.quotes.get(s)).filter(Boolean) as Quote[];
    if (known.length) this.send(ws, { type: 'quotes', d: known });
    const needFetch = fresh.filter((s) => !this.quotes.has(s) || now - (this.quoteAt.get(s) ?? 0) > this.pollMs);
    if (needFetch.length)
      getQuotes(needFetch)
        .then((qs) => {
          const merged = qs.map((q) => this.mergePolledQuote(q));
          if (merged.length) this.send(ws, { type: 'quotes', d: merged });
        })
        .catch(() => {});
  }

  private unsubscribe(state: ClientState, symbols: string[]) {
    let changed = false;
    for (const s of symbols) {
      if (!state.symbols.delete(s)) continue;
      const n = (this.refs.get(s) ?? 1) - 1;
      if (n <= 0) {
        this.refs.delete(s);
        changed = true;
      } else this.refs.set(s, n);
    }
    if (changed) this.updateProviders();
  }

  private updateProviders() {
    const all = [...this.refs.keys()];
    const claimed = new Set<string>();
    for (const p of this.providers) {
      const mine = all.filter((s) => !claimed.has(s) && p.accepts(s));
      mine.forEach((s) => claimed.add(s));
      p.setSymbols(mine);
    }
  }

  private mergePolledQuote(q: Quote): Quote {
    const prev = this.quotes.get(q.symbol);
    let out = q;
    // Preserve fresher streamed prices when the REST snapshot lags behind WS ticks,
    // without blocking newer REST extended-hours quotes or carrying stale prices across sessions.
    const prevRecent = prev?.time && q.time && prev.time > q.time && prev.time - q.time < 4 * 3600_000;
    if (prevRecent) {
      const sameReg = prev.marketState === 'REGULAR' || q.marketState === 'REGULAR';
      out = {
        ...q,
        ...(sameReg ? { price: prev.price, change: prev.change, changePercent: prev.changePercent, time: prev.time } : {}),
        bid: prev.bid ?? q.bid,
        ask: prev.ask ?? q.ask,
      };
    }
    if (prev) {
      if ((prev.preMarketTime ?? 0) > (out.preMarketTime ?? 0) && prev.preMarketPrice !== undefined) {
        out = {
          ...out,
          preMarketPrice: prev.preMarketPrice,
          preMarketChange: prev.preMarketChange,
          preMarketChangePercent: prev.preMarketChangePercent,
          preMarketTime: prev.preMarketTime,
        };
      }
      if ((prev.postMarketTime ?? 0) > (out.postMarketTime ?? 0) && prev.postMarketPrice !== undefined) {
        out = {
          ...out,
          postMarketPrice: prev.postMarketPrice,
          postMarketChange: prev.postMarketChange,
          postMarketChangePercent: prev.postMarketChangePercent,
          postMarketTime: prev.postMarketTime,
        };
      }
    }
    this.quotes.set(q.symbol, out);
    this.quoteAt.set(q.symbol, Date.now());
    return out;
  }

  private onTick(tick: Tick) {
    const q = this.quotes.get(tick.s);
    if (q) {
      const isCryptoLike = ['CRYPTOCURRENCY', 'CURRENCY', 'FUTURE'].includes(q.type);
      const regular = tick.mh !== undefined ? tick.mh === 1 : q.marketState === 'REGULAR' || !['EQUITY', 'ETF'].includes(q.type);
      if (regular || isCryptoLike) {
        if (!isCryptoLike && tick.mh === 1) q.marketState = 'REGULAR';
        // Fill in change for regular-session providers that only send last price.
        if (tick.c === undefined && q.prevClose) {
          tick.c = tick.p - q.prevClose;
          tick.cp = (tick.c / q.prevClose) * 100;
        }
        q.price = tick.p;
        if (tick.c !== undefined) q.change = tick.c;
        if (tick.cp !== undefined) q.changePercent = tick.cp;
        if (tick.v) q.volume = tick.v;
        q.time = Math.max(q.time ?? 0, tick.t);
      } else {
        if (tick.mh === 0) q.marketState = 'PRE';
        else if (tick.mh === 2) q.marketState = 'POST';
        else if (tick.mh === 4) q.marketState = 'POSTPOST';
        const base = q.price;
        if (tick.mh === 0 || (tick.mh === undefined && q.marketState === 'PRE')) {
          q.preMarketPrice = tick.p;
          q.preMarketTime = Math.max(q.preMarketTime ?? 0, tick.t);
          if (base) {
            q.preMarketChange = tick.p - base;
            q.preMarketChangePercent = ((tick.p - base) / base) * 100;
          }
        } else {
          q.postMarketPrice = tick.p;
          q.postMarketTime = Math.max(q.postMarketTime ?? 0, tick.t);
          if (base) {
            q.postMarketChange = tick.p - base;
            q.postMarketChangePercent = ((tick.p - base) / base) * 100;
          }
        }
      }
      if (tick.b) q.bid = tick.b;
      if (tick.a) q.ask = tick.a;
      this.quoteAt.set(tick.s, Date.now());
    }
    for (const state of this.clients.values()) {
      if (state.symbols.has(tick.s)) {
        const prev = state.pending.get(tick.s);
        state.pending.set(tick.s, prev ? { ...prev, ...tick, ls: (prev.ls ?? 0) + (tick.ls ?? 0) || undefined } : tick);
      }
    }
  }

  private flush() {
    for (const [ws, state] of this.clients) {
      if (!state.pending.size) continue;
      const d = [...state.pending.values()];
      state.pending.clear();
      this.send(ws, { type: 'ticks', d });
    }
  }

  private async poll() {
    if (this.polling) return;
    // Periodically prune cached quotes for unsubscribed symbols so memory stays bounded.
    if (this.quotes.size > Math.max(500, this.refs.size * 2)) {
      const cutoff = Date.now() - 10 * 60_000;
      for (const [s, at] of this.quoteAt) {
        if (!this.refs.has(s) && at < cutoff) {
          this.quotes.delete(s);
          this.quoteAt.delete(s);
        }
      }
    }
    const symbols = [...this.refs.keys()];
    if (!symbols.length) return;
    this.polling = true;
    try {
      const qs = await getQuotes(symbols, 5000);
      const merged = qs.map((q) => this.mergePolledQuote(q));
      for (const [ws, state] of this.clients) {
        const mine = merged.filter((q) => state.symbols.has(q.symbol));
        if (mine.length) this.send(ws, { type: 'quotes', d: mine });
      }
    } catch {
      /* transient upstream failures are fine */
    } finally {
      this.polling = false;
    }
  }

  private send(ws: WebSocket, msg: unknown) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg), () => {});
  }

  stop() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.pollTimer = this.flushTimer = null;
  }
}
