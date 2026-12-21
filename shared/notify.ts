// Push notification preferences: what each user wants to be told about. Edited in Settings > Notifications,
// synced like the other stores (user_state key "notify"), and read by the server's notification checker
// (server/notify/), which runs every minute and pushes to the user's devices.

/** Which watchlists a rule covers: every list, or the listed ids. */
export type ListScope = 'all' | string[];

/** "Stocks that move over X%": one symbol, the stocks on watchlists, or the whole market's larger stocks. */
export interface MoveRule {
  id: string;
  enabled: boolean;
  scope: 'symbol' | 'watchlist' | 'market';
  /** scope 'symbol'. */
  symbol?: string;
  /** scope 'watchlist'. */
  lists?: ListScope;
  /** Day change, in percent, that triggers the first notification. */
  threshold: number;
  direction: 'both' | 'up' | 'down';
  /** Notify again at each further step (5 → 10% → 15%); 0 notifies once a day. */
  step: number;
  /** Also pre-market and after-hours moves (US stocks). */
  extended: boolean;
  /** scope 'market': only companies at least this large, in billions of dollars. */
  minCapB?: number;
}

export interface NotifyPrefs {
  v: 1;
  /** Master switch for push to this account's devices. Off, nothing is sent or logged. */
  enabled: boolean;
  /** IANA time zone of the device that last saved, for quiet hours. */
  timezone: string;
  quiet: { enabled: boolean; start: string; end: string };
  /** Most pushes a day (0: no limit). Past it, events still appear in the notification list. */
  maxPerDay: number;
  /** Price alerts from the Alerts page, checked by the server even while the app is closed. */
  alerts: boolean;
  moves: MoveRule[];
  earnings: { enabled: boolean; lists: ListScope; upcoming: 'off' | 'day-before' | 'morning-of' | 'both'; results: boolean };
  week52: { enabled: boolean; lists: ListScope };
  volume: { enabled: boolean; lists: ListScope; multiple: number };
  analyst: { enabled: boolean; lists: ListScope; targets: boolean };
  news: { enabled: boolean; lists: ListScope; maxPerDay: number };
  dividends: { enabled: boolean; lists: ListScope };
  splits: { enabled: boolean; lists: ListScope };
  ipos: { enabled: boolean };
  economic: { enabled: boolean };
  digest: { premarket: boolean; close: boolean };
  updatedAt: number;
}

export const DEFAULT_MOVE_RULE: MoveRule = {
  id: 'watchlist-5',
  enabled: true,
  scope: 'watchlist',
  lists: 'all',
  threshold: 5,
  direction: 'both',
  step: 5,
  extended: false,
};

export function defaultNotifyPrefs(timezone = 'America/New_York'): NotifyPrefs {
  return {
    v: 1,
    enabled: true,
    timezone,
    quiet: { enabled: false, start: '22:00', end: '07:00' },
    maxPerDay: 40,
    alerts: true,
    moves: [{ ...DEFAULT_MOVE_RULE }],
    earnings: { enabled: true, lists: 'all', upcoming: 'morning-of', results: true },
    week52: { enabled: true, lists: 'all' },
    volume: { enabled: false, lists: 'all', multiple: 3 },
    analyst: { enabled: true, lists: 'all', targets: false },
    news: { enabled: false, lists: 'all', maxPerDay: 5 },
    dividends: { enabled: false, lists: 'all' },
    splits: { enabled: true, lists: 'all' },
    ipos: { enabled: false },
    economic: { enabled: false },
    digest: { premarket: false, close: false },
    updatedAt: 0,
  };
}

const num = (v: unknown, d: number, min: number, max: number) => {
  if (v === null || v === '' || typeof v === 'boolean') return d;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
};
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const hhmm = (v: unknown, d: string) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);
const lists = (v: unknown, d: ListScope): ListScope =>
  v === 'all' ? 'all' : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 100) : d;
const oneOf = <T extends string>(v: unknown, opts: readonly T[], d: T): T => (opts.includes(v as T) ? (v as T) : d);

function normRule(r: Partial<MoveRule>, i: number): MoveRule {
  const scope = oneOf(r.scope, ['symbol', 'watchlist', 'market'] as const, 'watchlist');
  return {
    id: typeof r.id === 'string' && r.id ? r.id.slice(0, 40) : `rule-${i}`,
    enabled: bool(r.enabled, true),
    scope,
    symbol: scope === 'symbol' && typeof r.symbol === 'string' ? r.symbol.trim().toUpperCase().slice(0, 40) : undefined,
    lists: scope === 'watchlist' ? lists(r.lists, 'all') : undefined,
    threshold: num(r.threshold, 5, 0.5, 100),
    direction: oneOf(r.direction, ['both', 'up', 'down'] as const, 'both'),
    step: num(r.step, 0, 0, 100),
    extended: bool(r.extended, false),
    minCapB: scope === 'market' ? num(r.minCapB, 10, 0, 10_000) : undefined,
  };
}

/** Fills in missing fields and clamps values, so stored or synced prefs from any version are safe to use. */
export function normalizeNotifyPrefs(raw: unknown): NotifyPrefs {
  const d = defaultNotifyPrefs();
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<NotifyPrefs> & Record<string, any>;
  const sec = <K extends keyof NotifyPrefs>(k: K) => ({ ...(d[k] as object), ...((p[k] as object) ?? {}) }) as any;
  const e = sec('earnings'), w = sec('week52'), vo = sec('volume'), an = sec('analyst'), ne = sec('news');
  const dv = sec('dividends'), sp = sec('splits'), q = sec('quiet'), dg = sec('digest');
  return {
    v: 1,
    enabled: bool(p.enabled, d.enabled),
    timezone: typeof p.timezone === 'string' && p.timezone ? p.timezone.slice(0, 64) : d.timezone,
    quiet: { enabled: bool(q.enabled, false), start: hhmm(q.start, d.quiet.start), end: hhmm(q.end, d.quiet.end) },
    maxPerDay: num(p.maxPerDay, d.maxPerDay, 0, 500),
    alerts: bool(p.alerts, d.alerts),
    moves: Array.isArray(p.moves) ? p.moves.slice(0, 50).map((r, i) => normRule(r ?? {}, i)) : d.moves,
    earnings: {
      enabled: bool(e.enabled, true),
      lists: lists(e.lists, 'all'),
      upcoming: oneOf(e.upcoming, ['off', 'day-before', 'morning-of', 'both'] as const, 'morning-of'),
      results: bool(e.results, true),
    },
    week52: { enabled: bool(w.enabled, true), lists: lists(w.lists, 'all') },
    volume: { enabled: bool(vo.enabled, false), lists: lists(vo.lists, 'all'), multiple: num(vo.multiple, 3, 1.5, 50) },
    analyst: { enabled: bool(an.enabled, true), lists: lists(an.lists, 'all'), targets: bool(an.targets, false) },
    news: { enabled: bool(ne.enabled, false), lists: lists(ne.lists, 'all'), maxPerDay: num(ne.maxPerDay, 5, 1, 50) },
    dividends: { enabled: bool(dv.enabled, false), lists: lists(dv.lists, 'all') },
    splits: { enabled: bool(sp.enabled, true), lists: lists(sp.lists, 'all') },
    ipos: { enabled: bool(sec('ipos').enabled, false) },
    economic: { enabled: bool(sec('economic').enabled, false) },
    digest: { premarket: bool(dg.premarket, false), close: bool(dg.close, false) },
    updatedAt: num(p.updatedAt, 0, 0, Number.MAX_SAFE_INTEGER),
  };
}

/** The parts of a synced watchlist the checker needs. */
export interface ListLike {
  id: string;
  name: string;
  items: string[];
}

/** Symbols on the given watchlists, without section headers, in list order. */
export function symbolsInLists(all: ListLike[], scope: ListScope): string[] {
  const chosen = scope === 'all' ? all : all.filter((l) => scope.includes(l.id));
  const out = new Set<string>();
  for (const l of chosen) for (const s of l.items ?? []) if (typeof s === 'string' && s && !s.startsWith('###')) out.add(s.toUpperCase());
  return [...out];
}

/** Kinds of notification, for the notification list and its icons. */
export type NotifyKind =
  | 'alert'
  | 'move'
  | 'earnings'
  | 'week52'
  | 'volume'
  | 'analyst'
  | 'news'
  | 'dividend'
  | 'split'
  | 'ipo'
  | 'economic'
  | 'digest'
  | 'test';

/** One notification as stored in the user's notification list (push_log). */
export interface NotifyEvent {
  /** Unique per user: the same event is never sent twice. */
  key: string;
  kind: NotifyKind;
  title: string;
  body: string;
  /** App path a tap opens. */
  url: string;
  symbol?: string;
  /** Extra facts (alert id and price for price alerts). */
  data?: Record<string, unknown>;
}

export interface NotifyLogEntry extends NotifyEvent {
  id: number | string;
  createdAt: number;
  /** Pushed to devices (false: quiet hours, the daily limit, or no device). */
  pushed: boolean;
}
