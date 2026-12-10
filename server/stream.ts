import type { IncomingMessage, Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { decodePricingData, pricingToTick } from './protobuf.ts';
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
        for (const d of msg.data ?? []) this.onTick({ s: d.s, p: d.p, t: d.t, ls: d.v });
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
    return /^[A-Z][A-Z.]{0,6}$/.test(symbol);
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
          } else if (m.T === 't') this.onTick({ s: m.S, p: m.p, t: Date.parse(m.t), ls: m.s });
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
  private pollTimer: NodeJS.Timeout | null = null;

  constructor() {
    // Providers are tried in order; each symbol is claimed by the first provider that accepts it.
    if (process.env.ALPACA_KEY_ID && process.env.ALPACA_SECRET_KEY)
      this.providers.push(new AlpacaStreamProvider(process.env.ALPACA_KEY_ID, process.env.ALPACA_SECRET_KEY, process.env.ALPACA_FEED ?? 'iex'));
    if (process.env.FINNHUB_API_KEY) this.providers.push(new FinnhubStreamProvider(process.env.FINNHUB_API_KEY));
    if (process.env.DISABLE_YAHOO_STREAM !== '1') this.providers.push(new YahooStreamProvider());
    for (const p of this.providers) p.start((t) => this.onTick(t));
    const pollMs = Number(process.env.QUOTE_POLL_MS ?? 10_000);
    this.pollTimer = setInterval(() => this.poll(), pollMs);
    setInterval(() => this.flush(), Number(process.env.TICK_FLUSH_MS ?? 200));
  }

  get stats() {
    return { clients: this.clients.size, symbols: this.refs.size, providers: this.providers.map((p) => p.name) };
  }

  attach(server: Server, authorize: (req: IncomingMessage) => boolean = () => true) {
    const wss = new WebSocketServer({ server, path: '/ws', verifyClient: (info: { req: IncomingMessage }) => authorize(info.req) });
    wss.on('connection', (ws) => {
      const state: ClientState = { symbols: new Set(), pending: new Map() };
      this.clients.set(ws, state);
      let alive = true;
      ws.on('pong', () => (alive = true));
      const ping = setInterval(() => {
        if (!alive) return ws.terminate();
        alive = false;
        ws.ping();
      }, 30_000);
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          const syms: string[] = Array.isArray(msg.symbols)
            ? msg.symbols.map((s: unknown) => String(s).toUpperCase()).slice(0, 2000)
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
    const fresh = symbols.filter((s) => !state.symbols.has(s) && /^[A-Z0-9^=.\-]{1,24}$/.test(s)).slice(0, room);
    for (const s of fresh) {
      state.symbols.add(s);
      this.refs.set(s, (this.refs.get(s) ?? 0) + 1);
    }
    if (fresh.length) this.updateProviders();
    // Send a snapshot right away so the UI has full data.
    const known = fresh.map((s) => this.quotes.get(s)).filter(Boolean) as Quote[];
    if (known.length) this.send(ws, { type: 'quotes', d: known });
    const missing = fresh.filter((s) => !this.quotes.has(s));
    if (missing.length)
      getQuotes(missing)
        .then((qs) => {
          for (const q of qs) this.quotes.set(q.symbol, q);
          if (qs.length) this.send(ws, { type: 'quotes', d: qs });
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

  private onTick(tick: Tick) {
    const q = this.quotes.get(tick.s);
    if (q) {
      // Fill in change for providers that only send last price.
      if (tick.c === undefined && q.prevClose) {
        tick.c = tick.p - q.prevClose;
        tick.cp = (tick.c / q.prevClose) * 100;
      }
      const regular = tick.mh !== undefined ? tick.mh === 1 : q.marketState === 'REGULAR' || !['EQUITY', 'ETF'].includes(q.type);
      if (regular || ['CRYPTOCURRENCY', 'CURRENCY', 'FUTURE'].includes(q.type)) {
        q.price = tick.p;
        if (tick.c !== undefined) q.change = tick.c;
        if (tick.cp !== undefined) q.changePercent = tick.cp;
      }
      if (tick.v) q.volume = tick.v;
      q.time = tick.t;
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
    const symbols = [...this.refs.keys()];
    if (!symbols.length) return;
    try {
      const qs = await getQuotes(symbols, 5000);
      for (const q of qs) this.quotes.set(q.symbol, q);
      for (const [ws, state] of this.clients) {
        const mine = qs.filter((q) => state.symbols.has(q.symbol));
        if (mine.length) this.send(ws, { type: 'quotes', d: mine });
      }
    } catch {
      /* transient upstream failures are fine */
    }
  }

  private send(ws: WebSocket, msg: unknown) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  stop() {
    if (this.pollTimer) clearInterval(this.pollTimer);
  }
}
