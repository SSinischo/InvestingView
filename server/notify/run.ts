// The notification checker. Runs every minute: on Amplify an outside scheduler calls POST /api/notify/run
// (Amplify invokes nothing on a schedule); on a self-hosted server a timer in index.ts calls it.
// Each run reads the users who have a device, fetches only the market data their preferences need (slow
// sources on their own, longer cadence), runs the checks, records new events and pushes them.
import { normalizeNotifyPrefs, symbolsInLists, type ListLike, type NotifyEvent } from '../../shared/notify.ts';
import type { Quote } from '../../shared/types.ts';
import { getCalendar, getNewsMulti, getQuotes, getSummary, runScreener } from '../market.ts';
import { sendPush, type PushPayload } from '../push.ts';
import {
  alertPrice,
  checkNews,
  CHECKS,
  isWeekday,
  inQuietHours,
  moversKey,
  nyTime,
  symbolsNeeded,
  type AlertLike,
  type AnalystRow,
  type CalRow,
  type RunData,
  type UserData,
} from './checks.ts';
import type { NotifyDb, NotifyUserRow } from './store.ts';

export interface RunSummary {
  users: number;
  events: number;
  pushed: number;
  fetched: string[];
  errors: string[];
  ms: number;
}

/** Above this many new events for one user in a run, the rest are folded into one summary push. */
const MAX_PUSHES_PER_RUN = 4;
/** Amplify cuts a request off at 60 s: slow sources are skipped once a run has used this much. */
const SLOW_BUDGET_MS = 30_000;
const DAY = 86_400_000;

function toUser(row: NotifyUserRow): UserData {
  const s = row.state as Record<string, any>;
  return {
    owner: row.owner,
    prefs: normalizeNotifyPrefs(s.notify),
    lists: (Array.isArray(s.watchlists?.lists) ? s.watchlists.lists : []).filter((l: ListLike) => l && Array.isArray(l.items)),
    alerts: (Array.isArray(s.alerts?.alerts) ? s.alerts.alerts : []) as AlertLike[],
    extendedHours: s.settings?.extendedHours === true,
  };
}

const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);

async function calendarRows(type: string, from: string, to: string, pages = 1): Promise<CalRow[]> {
  const out: CalRow[] = [];
  for (let p = 0; p < pages; p++) {
    const r = await getCalendar(type, from, to, p * 250, 250);
    out.push(...(r.rows as CalRow[]));
    if (out.length >= r.total || r.rows.length < 250) break;
  }
  return out;
}

async function mapLimit<T, R>(items: T[], fn: (t: T) => Promise<R>): Promise<(R | undefined)[]> {
  return Promise.all(items.map((t) => fn(t).catch(() => undefined)));
}

export async function runNotifications(db: NotifyDb, opts: { subject: string; now?: number }): Promise<RunSummary> {
  const started = Date.now();
  const now = opts.now ?? started;
  const ny = nyTime(now);
  const summary: RunSummary = { users: 0, events: 0, pushed: 0, fetched: [], errors: [], ms: 0 };
  const rows = await db.users();
  const users = rows.map(toUser).filter((u) => u.prefs.enabled);
  const subsByOwner = new Map(rows.map((r) => [r.owner, r.subs]));
  summary.users = users.length;
  if (!users.length) return { ...summary, ms: Date.now() - started };

  // When each slow source last ran. Only advance a gate after its fetch succeeds so transient errors retry.
  const gates = ((await db.getRuntime('gates').catch(() => undefined)) ?? {}) as Record<string, number>;
  const isDue = (name: string, everyMin: number, when = true) =>
    when && Date.now() - started <= SLOW_BUDGET_MS && now - (gates[name] ?? 0) >= everyMin * 60_000 - 10_000;
  const markDone = (name: string) => {
    gates[name] = now;
    summary.fetched.push(name);
  };
  const any = (pick: (u: UserData) => boolean) => users.some(pick);
  const scopeSymbols = (pick: (u: UserData) => false | Parameters<typeof symbolsInLists>[1]) => {
    const out = new Set<string>();
    for (const u of users) {
      const scope = pick(u);
      if (scope) symbolsInLists(u.lists, scope).forEach((s) => out.add(s));
    }
    return [...out];
  };
  const fetchOr = async <T>(name: string, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (e) {
      summary.errors.push(`${name}: ${(e as Error).message}`);
      return null;
    }
  };

  // Quotes for every symbol any check needs.
  const symbols = [...new Set(users.flatMap(symbolsNeeded))].slice(0, 3000);
  const quotes = new Map<string, Quote>();
  for (const q of (await fetchOr('quotes', () => getQuotes(symbols, 20_000))) ?? []) quotes.set(q.symbol.toUpperCase(), q);
  const last = ((await db.getRuntime('last').catch(() => undefined)) ?? {}) as Record<string, number>;

  const weekdayHours = (from: number, to: number) => isWeekday(ny) && ny.min >= from * 60 && ny.min < to * 60;
  const data: RunData = { now, ny, quotes, last, movers: new Map(), earnings: null, economic: null, splits: null, ipos: null, analyst: null, news: null, dividends: null };

  // Market-wide movers, every 5 minutes in the regular session.
  const marketRules = users.flatMap((u) => u.prefs.moves.filter((r) => r.enabled && r.scope === 'market'));
  if (marketRules.length && isDue('movers', 5, weekdayHours(9.5, 16))) {
    let ok = false;
    for (const rule of marketRules) {
      const key = moversKey(rule);
      if (data.movers.has(key)) continue;
      const cap = { field: 'intradaymarketcap', op: 'gte' as const, value: (rule.minCapB ?? 10) * 1e9 };
      const [up, down] = await Promise.all([
        fetchOr('movers', () => runScreener({ filters: [{ field: 'percentchange', op: 'gte', value: rule.threshold }, cap], sortField: 'percentchange', sortType: 'DESC', size: 25 })),
        fetchOr('movers', () => runScreener({ filters: [{ field: 'percentchange', op: 'lte', value: -rule.threshold }, cap], sortField: 'percentchange', sortType: 'ASC', size: 25 })),
      ]);
      if (up || down) ok = true;
      data.movers.set(key, [...(up?.quotes ?? []), ...(down?.quotes ?? [])]);
    }
    if (ok) markDone('movers');
  }
  // Earnings calendar (reported EPS, timing), every 5 minutes from 06:00 to 21:00.
  if (any((u) => u.prefs.earnings.enabled) && isDue('earnings', 5, weekdayHours(6, 21))) {
    data.earnings = await fetchOr('earnings', () => calendarRows('earnings', ymd(now - DAY), ymd(now + 2 * DAY), 4));
    if (data.earnings !== null) markDone('earnings');
  }
  if (any((u) => u.prefs.economic.enabled) && isDue('economic', 5, weekdayHours(8, 17))) {
    data.economic = await fetchOr('economic', () => calendarRows('economic', ymd(now - DAY), ymd(now + DAY), 2));
    if (data.economic !== null) markDone('economic');
  }
  if (any((u) => u.prefs.splits.enabled) && isDue('splits', 360)) {
    data.splits = await fetchOr('splits', () => calendarRows('splits', ymd(now), ymd(now + 8 * DAY), 2));
    if (data.splits !== null) markDone('splits');
  }
  if (any((u) => u.prefs.ipos.enabled) && isDue('ipos', 360, weekdayHours(8, 20))) {
    data.ipos = await fetchOr('ipos', () => calendarRows('ipo', ymd(now - DAY), ymd(now + 2 * DAY)));
    if (data.ipos !== null) markDone('ipos');
  }

  const equities = (list: string[]) => list.filter((s) => quotes.get(s)?.type === 'EQUITY' || !quotes.has(s)).filter((s) => /^[A-Z0-9.\-]+$/.test(s));
  if (any((u) => u.prefs.analyst.enabled) && isDue('analyst', 30, ny.min >= 6 * 60 && ny.min < 22 * 60)) {
    const list = equities(scopeSymbols((u) => u.prefs.analyst.enabled && u.prefs.analyst.lists)).slice(0, 300);
    const res = await mapLimit(list, (s) => getSummary(s, ['upgradeDowngradeHistory']));
    if (!list.length || res.some((x) => x !== undefined)) {
      data.analyst = new Map(list.map((s, i) => [s, ((res[i] as any)?.upgradeDowngradeHistory?.history ?? []) as AnalystRow[]]));
      markDone('analyst');
    }
  }
  if (any((u) => u.prefs.news.enabled) && isDue('news', 10)) {
    const list = scopeSymbols((u) => u.prefs.news.enabled && u.prefs.news.lists).slice(0, 150);
    data.news = await fetchOr('news', () => getNewsMulti(list, 10, 500));
    if (data.news !== null) markDone('news');
  }
  if (any((u) => u.prefs.dividends.enabled) && isDue('dividends', 720, ny.min >= 7 * 60)) {
    const list = equities(scopeSymbols((u) => u.prefs.dividends.enabled && u.prefs.dividends.lists)).slice(0, 300);
    const res = await mapLimit(list, (s) => getSummary(s, ['calendarEvents', 'summaryDetail']));
    if (!list.length || res.some((x) => x !== undefined)) {
      data.dividends = new Map();
      list.forEach((s, i) => {
        const r = res[i] as any;
        const ex = r?.calendarEvents?.exDividendDate;
        if (typeof ex === 'number' && ex > 0)
          data.dividends!.set(s, { exDate: ex * 1000, rate: r?.summaryDetail?.dividendRate, yieldPct: r?.summaryDetail?.dividendYield ? r.summaryDetail.dividendYield * 100 : undefined });
      });
      markDone('dividends');
    }
  }

  // Run the checks per user, record what's new and push it.
  for (const u of users) {
    try {
      const rawEvents: NotifyEvent[] = [];
      for (const check of CHECKS) rawEvents.push(...check(u, data));
      // Deduplicate by key within a single run before DB insert so duplicate keys never push twice.
      const seenKeys = new Set<string>();
      const events = rawEvents.filter((e) => !seenKeys.has(e.key) && seenKeys.add(e.key));
      const added = events.length ? await db.insertEvents(u.owner, events) : new Set<string>();
      const fresh = events.filter((e) => added.has(e.key));
      // News is capped after deduplication so already-seen headlines never starve newer ones.
      if (u.prefs.news.enabled && data.news) {
        const sentNews = await db.countSince(u.owner, now - DAY, { kind: 'news' });
        let remaining = Math.max(0, u.prefs.news.maxPerDay - sentNews);
        for (const ne of checkNews(u, data, sentNews)) {
          if (remaining <= 0) break;
          if (seenKeys.has(ne.key)) continue;
          seenKeys.add(ne.key);
          const got = await db.insertEvents(u.owner, [ne]);
          if (got.has(ne.key)) {
            fresh.push(ne);
            remaining--;
          }
        }
      }
      if (!fresh.length) continue;
      summary.events += fresh.length;
      const subs = subsByOwner.get(u.owner) ?? [];
      if (!fresh.length || !subs.length || inQuietHours(now, u.prefs.quiet, u.prefs.timezone)) continue;
      let allowance = fresh.length;
      if (u.prefs.maxPerDay > 0) allowance = Math.max(0, u.prefs.maxPerDay - (await db.countSince(u.owner, now - DAY, { pushed: true })));
      const toPush = fresh.slice(0, allowance);
      if (!toPush.length) continue;
      const payloads: PushPayload[] = (toPush.length > MAX_PUSHES_PER_RUN ? toPush.slice(0, MAX_PUSHES_PER_RUN - 1) : toPush).map((e) => ({
        title: e.title,
        body: e.body,
        url: e.url,
        tag: e.kind === 'alert' ? `alert:${(e.data as { alertId?: string })?.alertId}` : e.symbol ? `${e.kind}:${e.symbol}` : e.key,
      }));
      if (toPush.length > MAX_PUSHES_PER_RUN) {
        const rest = toPush.slice(MAX_PUSHES_PER_RUN - 1);
        payloads.push({ title: `${rest.length} more notifications`, body: rest.map((e) => e.title).join(' · ').slice(0, 300), url: '/alerts?tab=notifications', tag: 'summary' });
      }
      let delivered = 0;
      for (const sub of subs) {
        for (const p of payloads) {
          try {
            if ((await sendPush(sub, p, opts.subject)) === 'gone') {
              await db.removeSubscription(u.owner, sub.endpoint);
              break;
            }
            delivered++;
          } catch (e) {
            summary.errors.push(`push: ${(e as Error).message}`);
            break;
          }
        }
      }
      if (delivered) {
        await db.markPushed(u.owner, toPush.map((e) => e.key));
        summary.pushed += toPush.length;
      }
    } catch (e) {
      summary.errors.push(`user: ${(e as Error).message}`);
    }
  }

  // Prices for next run's crossing alerts (keep prior baselines for any symbol missed by a transient fetch error).
  const nextLast: Record<string, number> = {};
  const keepSet = new Set(symbols);
  for (const [k, v] of Object.entries(last)) {
    if (keepSet.has(k.split('|')[0])) nextLast[k] = v;
  }
  for (const [s, q] of quotes) {
    if (!q.price) continue;
    nextLast[s] = q.price;
    nextLast[`${s}|ext`] = alertPrice(q, true).px;
  }
  await db.setRuntime('last', nextLast).catch((e) => summary.errors.push(`runtime: ${e.message}`));
  await db.setRuntime('gates', gates).catch((e) => summary.errors.push(`runtime: ${e.message}`));
  return { ...summary, ms: Date.now() - started };
}
