import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultNotifyPrefs, type NotifyEvent, type NotifyPrefs } from '../../shared/notify.ts';
import type { Quote } from '../../shared/types.ts';
import type { NotifyDb, NotifyUserRow } from './store.ts';

const quotes = new Map<string, Partial<Quote>>();
let failQuotes = false;
let failCalendar = false;
let newsItems: { id: string; title: string; publisher: string; link: string; time: number; symbols: string[] }[] = [];
vi.mock('../market.ts', () => ({
  getQuotes: vi.fn(async (symbols: string[]) => {
    if (failQuotes) throw new Error('yahoo down');
    return symbols.filter((s) => quotes.has(s)).map((s) => ({ symbol: s, name: s, type: 'EQUITY', currency: 'USD', price: 100, changePercent: 0, marketState: 'REGULAR', time: T - 60_000, ...quotes.get(s) }));
  }),
  getCalendar: vi.fn(async () => {
    if (failCalendar) throw new Error('calendar down');
    return { columns: [], rows: [], total: 0 };
  }),
  getNewsMulti: vi.fn(async () => newsItems),
  getSummary: vi.fn(async () => ({})),
  runScreener: vi.fn(async () => ({ total: 0, quotes: [] })),
}));
const sent: { endpoint: string; title: string }[] = [];
let gone = new Set<string>();
vi.mock('../push.ts', () => ({
  sendPush: vi.fn(async (sub: { endpoint: string }, p: { title: string }) => {
    if (gone.has(sub.endpoint)) return 'gone';
    sent.push({ endpoint: sub.endpoint, title: p.title });
    return 'sent';
  }),
}));

const { runNotifications } = await import('./run.ts');

// Tue 2026-12-15 14:00 New York.
const T = Date.parse('2026-12-15T19:00:00Z');

/** An in-memory NotifyDb with one user. */
function memoryDb(prefs: Partial<NotifyPrefs>, items: string[], endpoints = ['https://web.push.apple.com/a']) {
  const log: (NotifyEvent & { pushed: boolean; at: number })[] = [];
  const runtime = new Map<string, unknown>();
  const row: NotifyUserRow = {
    owner: 'u1',
    subs: endpoints.map((endpoint) => ({ endpoint, p256dh: 'k', auth: 'a' })),
    state: { notify: { ...defaultNotifyPrefs(), ...prefs }, watchlists: { lists: [{ id: 'l', name: 'L', items }] } },
  };
  let clock = T;
  const db: NotifyDb & { log: typeof log; row: NotifyUserRow; tick(ms: number): void } = {
    log,
    row,
    tick: (ms) => (clock += ms),
    users: async () => [row],
    getRuntime: async (k) => runtime.get(k),
    setRuntime: async (k, v) => void runtime.set(k, v),
    insertEvents: async (_o, events) => {
      const added = new Set<string>();
      for (const e of events) if (!log.some((x) => x.key === e.key)) (log.push({ ...e, pushed: false, at: clock }), added.add(e.key));
      return added;
    },
    markPushed: async (_o, keys) => log.forEach((e) => keys.includes(e.key) && (e.pushed = true)),
    countSince: async (_o, since, o = {}) => log.filter((e) => e.at >= since && (!o.kind || e.kind === o.kind) && (!o.pushed || e.pushed)).length,
    removeSubscription: async (_o, endpoint) => void (row.subs = row.subs.filter((s) => s.endpoint !== endpoint)),
  };
  return db;
}

const moves = (threshold = 5) => [{ id: 'r', enabled: true, scope: 'watchlist' as const, lists: 'all' as const, threshold, direction: 'both' as const, step: 5, extended: false }];
const quietPrefs = { earnings: { ...defaultNotifyPrefs().earnings, enabled: false }, week52: { enabled: false, lists: 'all' as const }, analyst: { enabled: false, lists: 'all' as const, targets: false }, splits: { enabled: false, lists: 'all' as const } };

beforeEach(() => {
  quotes.clear();
  failQuotes = false;
  failCalendar = false;
  newsItems = [];
  sent.length = 0;
  gone = new Set();
});

describe('runNotifications', () => {
  it('sends a new event once, and again only when the move reaches the next level', async () => {
    quotes.set('AAPL', { changePercent: 6 });
    const db = memoryDb({ ...quietPrefs, moves: moves() }, ['AAPL']);
    const r1 = await runNotifications(db, { subject: 'https://s.example', now: T });
    expect(r1).toMatchObject({ users: 1, events: 1, pushed: 1 });
    expect(sent.map((s) => s.title)).toEqual(['AAPL up 6.0% today']);

    await runNotifications(db, { subject: 'https://s.example', now: T + 60_000 });
    expect(sent).toHaveLength(1);

    quotes.set('AAPL', { changePercent: 10.5 });
    await runNotifications(db, { subject: 'https://s.example', now: T + 120_000 });
    expect(sent.map((s) => s.title)).toEqual(['AAPL up 6.0% today', 'AAPL up 10.5% today']);
  });

  it('logs but doesn’t push during quiet hours or past the daily limit', async () => {
    quotes.set('AAPL', { changePercent: 6 });
    const quiet = memoryDb({ ...quietPrefs, moves: moves(), quiet: { enabled: true, start: '13:00', end: '15:00' } }, ['AAPL']);
    const r = await runNotifications(quiet, { subject: 's', now: T });
    expect(r).toMatchObject({ events: 1, pushed: 0 });
    expect(quiet.log[0].pushed).toBe(false);

    quotes.set('NVDA', { changePercent: -7 });
    const capped = memoryDb({ ...quietPrefs, moves: moves(), maxPerDay: 1 }, ['AAPL', 'NVDA']);
    const r2 = await runNotifications(capped, { subject: 's', now: T });
    expect(r2).toMatchObject({ events: 2, pushed: 1 });
    expect(sent).toHaveLength(1);
  });

  it('folds a burst into a summary notification', async () => {
    const syms = ['A', 'B', 'C', 'D', 'E', 'F'];
    syms.forEach((s, i) => quotes.set(s, { changePercent: 6 + i }));
    const db = memoryDb({ ...quietPrefs, moves: moves() }, syms);
    const r = await runNotifications(db, { subject: 's', now: T });
    expect(r.pushed).toBe(6);
    expect(sent).toHaveLength(4);
    expect(sent[3].title).toBe('3 more notifications');
    expect(db.log.every((e) => e.pushed)).toBe(true);
  });

  it('removes a device whose subscription is gone and keeps sending to the others', async () => {
    quotes.set('AAPL', { changePercent: 6 });
    const db = memoryDb({ ...quietPrefs, moves: moves() }, ['AAPL'], ['https://web.push.apple.com/old', 'https://web.push.apple.com/new']);
    gone.add('https://web.push.apple.com/old');
    await runNotifications(db, { subject: 's', now: T });
    expect(db.row.subs.map((s) => s.endpoint)).toEqual(['https://web.push.apple.com/new']);
    expect(sent.map((s) => s.endpoint)).toEqual(['https://web.push.apple.com/new']);
  });

  it('does nothing for a user who turned notifications off', async () => {
    quotes.set('AAPL', { changePercent: 6 });
    const db = memoryDb({ ...quietPrefs, moves: moves(), enabled: false }, ['AAPL']);
    expect(await runNotifications(db, { subject: 's', now: T })).toMatchObject({ users: 0, events: 0 });
  });

  it('fires a price alert on the run after it crosses, even across a transient quote outage', async () => {
    const db = memoryDb({ ...quietPrefs, moves: [] }, []);
    db.row.state.alerts = { alerts: [{ id: 'a1', symbol: 'AAPL', condition: 'crossing_up', value: 200, active: true, trigger: 'once', triggerCount: 0 }] };
    quotes.set('AAPL', { price: 199 });
    await runNotifications(db, { subject: 's', now: T });
    expect(sent).toHaveLength(0);
    // Transient outage must not wipe the saved baseline of 199
    failQuotes = true;
    await runNotifications(db, { subject: 's', now: T + 60_000 });
    failQuotes = false;
    quotes.set('AAPL', { price: 201 });
    await runNotifications(db, { subject: 's', now: T + 120_000 });
    expect(sent.map((s) => s.title)).toEqual(['Alert: AAPL']);
  });

  it('does not starve fresh news headlines behind already-sent duplicates and retries failed slow gates', async () => {
    newsItems = [
      { id: 'n1', title: 'Old headline', publisher: 'Pub', link: 'https://example.com/1', time: T - 60_000, symbols: ['AAPL'] },
      { id: 'n2', title: 'Fresh headline', publisher: 'Pub', link: 'https://example.com/2', time: T - 30_000, symbols: ['AAPL'] },
      { id: 'n3', title: 'Extra headline', publisher: 'Pub', link: 'https://example.com/3', time: T - 10_000, symbols: ['AAPL'] },
    ];
    const db = memoryDb({ ...quietPrefs, moves: [], news: { enabled: true, lists: 'all', maxPerDay: 2 }, splits: { enabled: true, lists: 'all' } }, ['AAPL']);
    // Pre-populate n1 as already sent
    await db.insertEvents('u1', [{ key: 'news:n1', kind: 'news', title: 'AAPL · Pub', body: 'Old headline', url: '/symbol/AAPL', symbol: 'AAPL' }]);
    failCalendar = true;
    const r1 = await runNotifications(db, { subject: 's', now: T });
    // n1 was a duplicate so n2 must still be sent (bringing daily total to maxPerDay=2), and n3 stays capped
    expect(r1.events).toBe(1);
    expect(sent.map((s) => s.title)).toEqual(['AAPL · Pub']);
    expect(db.log.map((x) => x.key)).toEqual(['news:n1', 'news:n2']);
    // Failed splits fetch must NOT have locked the splits gate
    expect(r1.fetched).not.toContain('splits');
    failCalendar = false;
    const r2 = await runNotifications(db, { subject: 's', now: T + 60_000 });
    expect(r2.fetched).toContain('splits');
  });
});
