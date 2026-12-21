// The notification checks: pure functions from a user's preferences and this run's market data to the events
// due now. The runner (run.ts) fetches the data, de-duplicates events by key and sends them.
import { evaluateAlert, LEVEL_CONDITIONS, CONDITION_LABELS, type AlertCondition } from '../../shared/alertEval.ts';
import { symbolsInLists, type ListLike, type MoveRule, type NotifyEvent, type NotifyPrefs } from '../../shared/notify.ts';
import type { NewsItem, Quote } from '../../shared/types.ts';

// ------------------------------------------------------------------ time (US market, America/New_York)

export interface NyTime {
  /** YYYY-MM-DD in New York. */
  date: string;
  /** Minutes since midnight in New York. */
  min: number;
  /** 0 Sunday ... 6 Saturday. */
  dow: number;
}

const nyFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  weekday: 'short',
  hourCycle: 'h23',
});
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function nyTime(t: number): NyTime {
  const p = Object.fromEntries(nyFmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute), dow: DOW[p.weekday] ?? 0 };
}

export const nyDate = (t: number) => nyTime(t).date;
/** The calendar date of a UTC midnight timestamp (Yahoo's ex-dividend and split dates). */
export const utcDate = (t: number) => new Date(t).toISOString().slice(0, 10);

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The next weekday after `date` (market holidays aren't known here). */
export function nextWeekday(date: string): string {
  let d = addDays(date, 1);
  while ([0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) d = addDays(d, 1);
  return d;
}

export const isWeekday = (ny: NyTime) => ny.dow >= 1 && ny.dow <= 5;

/** Minutes since midnight in a time zone, for quiet hours. */
export function minutesIn(t: number, timeZone: string): number {
  try {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(t))
        .map((x) => [x.type, x.value]),
    );
    return Number(p.hour) * 60 + Number(p.minute);
  } catch {
    return nyTime(t).min;
  }
}

/** True inside the quiet window, which may span midnight (22:00–07:00). */
export function inQuietHours(t: number, quiet: NotifyPrefs['quiet'], timeZone: string): boolean {
  if (!quiet.enabled || quiet.start === quiet.end) return false;
  const m = minutesIn(t, timeZone);
  const [sh, sm] = quiet.start.split(':').map(Number);
  const [eh, em] = quiet.end.split(':').map(Number);
  const s = sh * 60 + sm;
  const e = eh * 60 + em;
  return s < e ? m >= s && m < e : m >= s || m < e;
}

// ------------------------------------------------------------------ formatting

const INDEX_NAMES: Record<string, string> = {
  '^GSPC': 'S&P 500',
  '^IXIC': 'Nasdaq',
  '^DJI': 'Dow',
  '^RUT': 'Russell 2000',
  '^VIX': 'VIX',
  'ES=F': 'S&P futures',
  'NQ=F': 'Nasdaq futures',
  'YM=F': 'Dow futures',
};

export function label(symbol: string): string {
  if (INDEX_NAMES[symbol]) return INDEX_NAMES[symbol];
  if (/^[A-Z0-9]+-(USD|USDT)$/.test(symbol)) return symbol.replace(/-(USD|USDT)$/, '');
  return symbol.replace(/=X$/, '');
}

export const pct = (v: number, digits = 1) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}%`;

export function money(v: number | undefined, currency = 'USD'): string {
  if (v === undefined || !Number.isFinite(v)) return '—';
  const digits = Math.abs(v) >= 1 ? 2 : 4;
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${v < 0 ? '−' : ''}${currency === 'USD' ? '$' : ''}${s}${currency !== 'USD' ? ` ${currency}` : ''}`;
}

function compact(v: number): string {
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(0)}K`;
  return String(Math.round(v));
}

const symbolUrl = (s: string) => `/symbol/${encodeURIComponent(s)}`;

/** Stocks, ETFs, indices, crypto and so on, but not option contracts (they move tens of percent routinely). */
const tradable = (q: Quote | undefined): q is Quote => !!q && q.price > 0 && q.type !== 'OPTION';
const isStock = (q: Quote | undefined): q is Quote => !!q && (q.type === 'EQUITY' || q.type === 'ETF');

// ------------------------------------------------------------------ inputs

/** A synced price alert (src/store/alerts.ts), as far as the checker needs it. */
export interface AlertLike {
  id: string;
  symbol: string;
  condition: AlertCondition;
  value: number;
  value2?: number;
  message?: string;
  active: boolean;
  trigger: 'once' | 'every';
  expiresAt?: number;
  triggerCount: number;
}

export interface UserData {
  owner: string;
  prefs: NotifyPrefs;
  lists: ListLike[];
  alerts: AlertLike[];
  /** The user's "extended hours" chart setting: alerts then follow pre- and post-market prices. */
  extendedHours: boolean;
}

export type CalRow = Record<string, string | number | null>;
export interface AnalystRow {
  epochGradeDate: number;
  firm: string;
  toGrade?: string;
  fromGrade?: string;
  action?: string;
  priceTargetAction?: string;
  currentPriceTarget?: number;
  priorPriceTarget?: number;
}

/** Market data for one run. Fields a check needs but this run didn't fetch are null (that check skips). */
export interface RunData {
  now: number;
  ny: NyTime;
  quotes: Map<string, Quote>;
  /** Prices from the previous run, for crossing alerts: symbol, or symbol + '|x' for the extended-hours price. */
  last: Record<string, number>;
  /** Market-wide movers per `${threshold}|${minCapB}`. */
  movers: Map<string, Quote[]>;
  earnings: CalRow[] | null;
  economic: CalRow[] | null;
  splits: CalRow[] | null;
  ipos: CalRow[] | null;
  analyst: Map<string, AnalystRow[]> | null;
  news: NewsItem[] | null;
  /** Ex-dividend date (UTC midnight, ms) and yearly dividend per symbol. */
  dividends: Map<string, { exDate: number; rate?: number; yieldPct?: number }> | null;
}

// ------------------------------------------------------------------ price alerts

/** The price an alert compares: the pre- or post-market price for users who chart extended hours. */
export function alertPrice(q: Quote, extended: boolean): { px: number; ext: boolean } {
  if (extended && q.marketState === 'PRE' && q.preMarketPrice) return { px: q.preMarketPrice, ext: true };
  if (extended && (q.marketState === 'POST' || q.marketState === 'POSTPOST') && q.postMarketPrice) return { px: q.postMarketPrice, ext: true };
  return { px: q.price, ext: false };
}

export function checkAlerts(u: UserData, d: RunData): NotifyEvent[] {
  if (!u.prefs.alerts) return [];
  const out: NotifyEvent[] = [];
  for (const a of u.alerts) {
    if (!a?.active || !a.symbol || (a.expiresAt && d.now > a.expiresAt)) continue;
    const sym = a.symbol.toUpperCase();
    const q = d.quotes.get(sym);
    if (!q?.price) continue;
    const { px, ext } = alertPrice(q, u.extendedHours);
    const prev = u.extendedHours ? (d.last[`${sym}|ext`] ?? d.last[`${sym}|x`] ?? d.last[sym]) : d.last[sym];
    const activeDay = ext || !q.time || nyDate(q.time) === d.ny.date;
    const pctVal = ext
      ? q.marketState === 'PRE'
        ? q.preMarketChangePercent
        : q.postMarketChangePercent
      : activeDay
        ? q.changePercent
        : undefined;
    const volVal = !ext && activeDay ? q.volume : undefined;
    if (!evaluateAlert(a, prev, px, pctVal, volVal)) continue;
    const level = LEVEL_CONDITIONS.includes(a.condition);
    // A one-shot alert fires once per arming (the app counts triggers when it learns of this one); a repeating one
    // at most every 5 minutes for crossings and every hour while a level condition stays true.
    const bucket = a.trigger === 'once' ? '' : `:${Math.floor(d.now / (level ? 3_600_000 : 300_000))}`;
    const msg = a.message || `${label(a.symbol)} ${CONDITION_LABELS[a.condition]} ${a.value}${a.value2 !== undefined ? ` – ${a.value2}` : ''}`;
    out.push({
      key: `alert:${a.id}:${a.triggerCount}${bucket}`,
      kind: 'alert',
      title: `Alert: ${label(a.symbol)}`,
      body: `${msg} (price ${money(px, q.currency)})`,
      url: symbolUrl(a.symbol),
      symbol: a.symbol,
      data: { alertId: a.id, triggerCount: a.triggerCount, price: px, message: msg },
    });
  }
  return out;
}

// ------------------------------------------------------------------ price moves

/** The level a move has reached: the threshold, then each further step (5, 10, 15 ...); null below it. */
export function moveLevel(changePct: number, rule: Pick<MoveRule, 'threshold' | 'step' | 'direction'>): number | null {
  if (!Number.isFinite(changePct)) return null;
  if ((rule.direction === 'up' && changePct <= 0) || (rule.direction === 'down' && changePct >= 0)) return null;
  const a = Math.abs(changePct);
  if (a < rule.threshold) return null;
  return rule.step > 0 ? rule.threshold + Math.floor((a - rule.threshold) / rule.step + 1e-9) * rule.step : rule.threshold;
}

type Session = 'day' | 'pre' | 'post';

function moveEvent(rule: MoveRule, q: Quote, session: Session, change: number, date: string, why: string): NotifyEvent | null {
  const lvl = moveLevel(change, rule);
  if (lvl === null) return null;
  const dir = change > 0 ? 'up' : 'down';
  const when = session === 'pre' ? ' pre-market' : session === 'post' ? ' after hours' : ' today';
  const px = session === 'pre' ? q.preMarketPrice : session === 'post' ? q.postMarketPrice : q.price;
  return {
    key: `move:${rule.id}:${q.symbol}:${date}:${session}:${dir}:${lvl}`,
    kind: 'move',
    title: `${label(q.symbol)} ${dir} ${pct(change).replace(/^[+−]/, '')}${when}`,
    body: `${q.shortName || q.name || q.symbol} at ${q.type === 'INDEX' ? money(px, '').trim() : money(px, q.currency)} (${pct(change)})${why ? ` · ${why}` : ''}`,
    url: symbolUrl(q.symbol),
    symbol: q.symbol,
    data: { changePct: Math.round(change * 100) / 100, session },
  };
}

/** The moves one quote shows for a rule: the regular session, plus pre/post-market when the rule asks. */
function movesFor(rule: MoveRule, q: Quote, d: RunData, why: string): NotifyEvent[] {
  const out: NotifyEvent[] = [];
  // The regular session's change stays on the quote after the close and overnight: key it by its trading date.
  const day = moveEvent(rule, q, 'day', q.changePercent, nyDate(q.time ?? d.now), why);
  if (day) out.push(day);
  if (rule.extended && isStock(q)) {
    if (q.marketState === 'PRE' && q.preMarketChangePercent !== undefined) {
      const e = moveEvent(rule, q, 'pre', q.preMarketChangePercent, nyDate(q.preMarketTime ?? d.now), why);
      if (e) out.push(e);
    } else if ((q.marketState === 'POST' || q.marketState === 'POSTPOST') && q.postMarketChangePercent !== undefined) {
      const e = moveEvent(rule, q, 'post', q.postMarketChangePercent, nyDate(q.postMarketTime ?? d.now), why);
      if (e) out.push(e);
    }
  }
  return out;
}

export const moversKey = (rule: MoveRule) => `${rule.threshold}|${rule.minCapB ?? 10}`;

/** Most market-wide movers one rule notifies about in a run, the biggest first. */
const MARKET_MOVERS_PER_RUN = 5;

export function checkMoves(u: UserData, d: RunData): NotifyEvent[] {
  const out: NotifyEvent[] = [];
  // One notification per symbol, session and direction in a run, even when several rules match.
  const seen = new Set<string>();
  const add = (events: NotifyEvent[]) => {
    for (const e of events) {
      const m = e.data as { session: string; changePct: number };
      const id = `${e.symbol}:${m.session}:${m.changePct > 0 ? 'up' : 'down'}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(e);
    }
  };
  for (const rule of u.prefs.moves) {
    if (!rule.enabled) continue;
    if (rule.scope === 'market') {
      const movers = d.movers.get(moversKey(rule)) ?? [];
      const ranked = movers
        .filter((q) => moveLevel(q.changePercent, rule) !== null)
        .sort((a, b) => Math.abs(b.changePercent) - Math.abs(a.changePercent))
        .slice(0, MARKET_MOVERS_PER_RUN);
      for (const q of ranked) add(movesFor({ ...rule, extended: false }, q, d, 'Market mover'));
      continue;
    }
    const symbols = rule.scope === 'symbol' ? (rule.symbol ? [rule.symbol] : []) : symbolsInLists(u.lists, rule.lists ?? 'all');
    for (const s of symbols) {
      const q = d.quotes.get(s);
      if (tradable(q)) add(movesFor(rule, q, d, rule.scope === 'watchlist' ? 'On your watchlist' : ''));
    }
  }
  return out;
}

// ------------------------------------------------------------------ 52-week highs and lows, volume

export function checkWeek52(u: UserData, d: RunData): NotifyEvent[] {
  const p = u.prefs.week52;
  if (!p.enabled) return [];
  const out: NotifyEvent[] = [];
  for (const s of symbolsInLists(u.lists, p.lists)) {
    const q = d.quotes.get(s);
    if (!tradable(q) || q.type === 'INDEX' || !q.time || nyDate(q.time) !== d.ny.date) continue;
    // Yahoo's 52-week range includes today, so a day high at (or above) the 52-week high is a new high.
    if (q.high && q.fiftyTwoWeekHigh && q.high >= q.fiftyTwoWeekHigh * 0.9995 && q.price >= q.fiftyTwoWeekHigh * 0.98)
      out.push({
        key: `52h:${s}:${d.ny.date}`,
        kind: 'week52',
        title: `${label(s)} hits a 52-week high`,
        body: `${q.shortName || s} reached ${money(q.high, q.currency)}, now ${money(q.price, q.currency)} (${pct(q.changePercent)} today)`,
        url: symbolUrl(s),
        symbol: s,
      });
    else if (q.low && q.fiftyTwoWeekLow && q.low <= q.fiftyTwoWeekLow * 1.0005 && q.price <= q.fiftyTwoWeekLow * 1.02)
      out.push({
        key: `52l:${s}:${d.ny.date}`,
        kind: 'week52',
        title: `${label(s)} hits a 52-week low`,
        body: `${q.shortName || s} fell to ${money(q.low, q.currency)}, now ${money(q.price, q.currency)} (${pct(q.changePercent)} today)`,
        url: symbolUrl(s),
        symbol: s,
      });
  }
  return out;
}

const OPEN = 9 * 60 + 30;
const CLOSE = 16 * 60;

export function checkVolume(u: UserData, d: RunData): NotifyEvent[] {
  const p = u.prefs.volume;
  // From 10:00, once half an hour of trading gives a fair pace.
  if (!p.enabled || !isWeekday(d.ny) || d.ny.min < OPEN + 30 || d.ny.min >= CLOSE) return [];
  const elapsed = (d.ny.min - OPEN) / (CLOSE - OPEN);
  const out: NotifyEvent[] = [];
  for (const s of symbolsInLists(u.lists, p.lists)) {
    const q = d.quotes.get(s);
    if (!isStock(q) || q.marketState !== 'REGULAR' || !q.volume || !q.avgVolume || q.avgVolume < 50_000) continue;
    const pace = q.volume / elapsed / q.avgVolume;
    if (pace < p.multiple) continue;
    out.push({
      key: `vol:${s}:${d.ny.date}`,
      kind: 'volume',
      title: `Heavy volume in ${label(s)}`,
      body: `${compact(q.volume)} shares so far, on pace for ${pace.toFixed(1)}× the 3-month average (${pct(q.changePercent)} today)`,
      url: symbolUrl(s),
      symbol: s,
    });
  }
  return out;
}

// ------------------------------------------------------------------ earnings

const rowDate = (r: CalRow) => (typeof r.startdatetime === 'string' ? Date.parse(r.startdatetime) : NaN);
const rowTicker = (r: CalRow) => String(r.ticker ?? '').toUpperCase();

function timingWords(type: unknown, t: number): string {
  if (type === 'BMO') return 'before the open';
  if (type === 'AMC') return 'after the close';
  const m = nyTime(t).min;
  if (type === 'TAS' || type === 'TNS' || !type) return m < OPEN ? 'before the open' : m >= CLOSE ? 'after the close' : '';
  return '';
}

export function checkEarnings(u: UserData, d: RunData): NotifyEvent[] {
  const p = u.prefs.earnings;
  if (!p.enabled) return [];
  const out: NotifyEvent[] = [];
  const symbols = symbolsInLists(u.lists, p.lists);
  const rows = new Map<string, CalRow>();
  for (const r of d.earnings ?? []) rows.set(rowTicker(r), r);

  // Reminders: the evening before (from 17:00) and the morning of (from 07:00), for confirmed dates only.
  const tomorrow = nextWeekday(d.ny.date);
  for (const s of p.upcoming === 'off' ? [] : symbols) {
    const q = d.quotes.get(s);
    if (!q || q.type !== 'EQUITY' || !q.earningsTimestamp || q.earningsEstimate) continue;
    const date = nyDate(q.earningsTimestamp);
    const row = rows.get(s);
    const when = timingWords(row?.startdatetimetype, q.earningsTimestamp);
    const est = typeof row?.epsestimate === 'number' ? ` EPS estimate ${money(row.epsestimate)}.` : '';
    const morning = isWeekday(d.ny) && (p.upcoming === 'morning-of' || p.upcoming === 'both') && date === d.ny.date && d.ny.min >= 7 * 60 && d.ny.min < CLOSE + 60;
    const evening = isWeekday(d.ny) && (p.upcoming === 'day-before' || p.upcoming === 'both') && date === tomorrow && d.ny.min >= 17 * 60;
    if (morning || evening) {
      const dayLabel = morning ? 'today' : tomorrow === addDays(d.ny.date, 1) ? 'tomorrow' : 'next trading day';
      out.push({
        key: `earn-${morning ? 'today' : 'next'}:${s}:${date}`,
        kind: 'earnings',
        title: `${label(s)} reports earnings ${dayLabel}${when ? ` ${when}` : ''}`,
        body: `${q.shortName || s}.${est}`.replace(/\.\./g, '.'),
        url: symbolUrl(s),
        symbol: s,
      });
    }
  }

  // Results: once the reported EPS is in the calendar, within a day and a half of the report.
  if (p.results && d.earnings) {
    const wanted = new Set(symbols);
    for (const r of d.earnings) {
      const s = rowTicker(r);
      const t = rowDate(r);
      if (!wanted.has(s) || typeof r.epsactual !== 'number' || !(d.now - t < 36 * 3_600_000) || t > d.now + 3_600_000) continue;
      const est = typeof r.epsestimate === 'number' ? r.epsestimate : undefined;
      const surprise = typeof r.epssurprisepct === 'number' ? r.epssurprisepct : undefined;
      const verdict = est === undefined ? 'results are out' : r.epsactual > est ? 'beat estimates' : r.epsactual < est ? 'missed estimates' : 'met estimates';
      const q = d.quotes.get(s);
      const reaction =
        q?.marketState === 'POST' || q?.marketState === 'POSTPOST'
          ? q.postMarketChangePercent !== undefined ? ` Shares ${pct(q.postMarketChangePercent)} after hours.` : ''
          : q?.marketState === 'PRE'
            ? q.preMarketChangePercent !== undefined ? ` Shares ${pct(q.preMarketChangePercent)} pre-market.` : ''
            : q ? ` Shares ${pct(q.changePercent)} today.` : '';
      out.push({
        key: `earn-result:${s}:${nyDate(t)}`,
        kind: 'earnings',
        title: `${label(s)} ${verdict}`,
        body: `EPS ${money(r.epsactual)}${est !== undefined ? ` vs ${money(est)} expected` : ''}${surprise !== undefined ? ` (${pct(surprise)} surprise)` : ''}.${reaction}`,
        url: symbolUrl(s),
        symbol: s,
      });
    }
  }
  return out;
}

// ------------------------------------------------------------------ analyst ratings, news

const ACTION_WORDS: Record<string, string> = { up: 'upgraded', down: 'downgraded', init: 'coverage started' };

export function checkAnalyst(u: UserData, d: RunData): NotifyEvent[] {
  const p = u.prefs.analyst;
  if (!p.enabled || !d.analyst) return [];
  const out: NotifyEvent[] = [];
  for (const s of symbolsInLists(u.lists, p.lists)) {
    for (const r of d.analyst.get(s) ?? []) {
      const t = r.epochGradeDate * 1000;
      if (!(d.now - t < 24 * 3_600_000)) continue;
      const action = ACTION_WORDS[r.action ?? ''];
      const targetMove = r.priceTargetAction === 'Raises' || r.priceTargetAction === 'Lowers';
      if (!action && !(p.targets && targetMove && r.currentPriceTarget)) continue;
      const target = r.currentPriceTarget
        ? `price target ${r.priorPriceTarget ? `${money(r.priorPriceTarget)} → ` : ''}${money(r.currentPriceTarget)}`
        : '';
      const grades = r.fromGrade && r.toGrade && r.fromGrade !== r.toGrade ? `${r.fromGrade} → ${r.toGrade}` : r.toGrade ?? '';
      out.push({
        key: `analyst:${s}:${r.epochGradeDate}:${r.firm}`.slice(0, 200),
        kind: 'analyst',
        title: action
          ? action === 'coverage started'
            ? `${r.firm} starts covering ${label(s)}`
            : `${label(s)} ${action} by ${r.firm}`
          : `${r.firm} ${r.priceTargetAction === 'Raises' ? 'raises' : 'lowers'} ${label(s)} target`,
        body: [grades, target].filter(Boolean).join(', ') || r.firm,
        url: symbolUrl(s),
        symbol: s,
      });
    }
  }
  return out;
}

export function checkNews(u: UserData, d: RunData, sentToday: number): NotifyEvent[] {
  const p = u.prefs.news;
  if (!p.enabled || !d.news || sentToday >= p.maxPerDay) return [];
  const wanted = new Set(symbolsInLists(u.lists, p.lists));
  const out: NotifyEvent[] = [];
  for (const n of d.news) {
    if (!(d.now - n.time < 45 * 60_000)) continue;
    const s = (n.symbols ?? []).map((x) => x.toUpperCase()).find((x) => wanted.has(x));
    if (!s) continue;
    out.push({ key: `news:${n.id}`.slice(0, 200), kind: 'news', title: `${label(s)} · ${n.publisher}`, body: n.title, url: symbolUrl(s), symbol: s });
    if (out.length >= 50) break;
  }
  return out;
}

// ------------------------------------------------------------------ dividends, splits, IPOs, economy

export function checkDividends(u: UserData, d: RunData): NotifyEvent[] {
  const p = u.prefs.dividends;
  if (!p.enabled || !d.dividends || d.ny.min < 7 * 60) return [];
  const tomorrow = nextWeekday(d.ny.date);
  const out: NotifyEvent[] = [];
  for (const s of symbolsInLists(u.lists, p.lists)) {
    const x = d.dividends.get(s);
    if (!x || utcDate(x.exDate) !== tomorrow) continue;
    const rate = x.rate ? ` Annual dividend ${money(x.rate)}${x.yieldPct ? ` (${x.yieldPct.toFixed(2)}% yield)` : ''}.` : '';
    out.push({
      key: `exdiv:${s}:${tomorrow}`,
      kind: 'dividend',
      title: `${label(s)} goes ex-dividend ${tomorrow === addDays(d.ny.date, 1) ? 'tomorrow' : 'next trading day'}`,
      body: `Shares bought from the ex-date on don’t get the next payment.${rate}`,
      url: symbolUrl(s),
      symbol: s,
    });
  }
  return out;
}

export function checkSplits(u: UserData, d: RunData): NotifyEvent[] {
  const p = u.prefs.splits;
  if (!p.enabled || !d.splits) return [];
  const wanted = new Set(symbolsInLists(u.lists, p.lists));
  const out: NotifyEvent[] = [];
  for (const r of d.splits) {
    const s = rowTicker(r);
    const t = rowDate(r);
    if (!wanted.has(s) || !Number.isFinite(t)) continue;
    const date = utcDate(t);
    const ratio = r.share_worth && r.old_share_worth ? `${r.share_worth}-for-${r.old_share_worth}` : '';
    const reverse = Number(r.share_worth) < Number(r.old_share_worth);
    out.push({
      key: `split:${s}:${date}`,
      kind: 'split',
      title: `${label(s)} ${reverse ? 'reverse ' : ''}stock split`,
      body: `${ratio ? `${ratio} split` : 'Split'} on ${new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })}.`,
      url: symbolUrl(s),
      symbol: s,
    });
  }
  return out;
}

const US_EXCHANGES = /NYSE|NASDAQ|NMS|NYQ|NGM|NCM|AMEX|ASE|ARCA|BATS|CBOE/i;

export function checkIpos(u: UserData, d: RunData): NotifyEvent[] {
  if (!u.prefs.ipos.enabled || !d.ipos || !isWeekday(d.ny) || d.ny.min < 8 * 60) return [];
  const today = d.ipos.filter((r) => Number.isFinite(rowDate(r)) && nyDate(rowDate(r)) === d.ny.date && US_EXCHANGES.test(String(r.exchange_short_name ?? '')));
  if (!today.length) return [];
  const describe = (r: CalRow) => {
    const price =
      typeof r.offerprice === 'number' ? money(r.offerprice) : r.pricefrom && r.priceto ? `${money(Number(r.pricefrom))}–${money(Number(r.priceto))}` : '';
    return `${rowTicker(r) || r.companyshortname}${price ? ` ${price}` : ''}`;
  };
  return [
    {
      key: `ipo:${d.ny.date}`,
      kind: 'ipo',
      title: `${today.length} IPO${today.length === 1 ? '' : 's'} today`,
      body: today.slice(0, 5).map(describe).join(', ') + (today.length > 5 ? ` and ${today.length - 5} more` : ''),
      url: '/calendar',
    },
  ];
}

/** Market-moving US releases. Yahoo's names: "CPI YY", "Non-Farm Payrolls", "Fed Funds Tgt Rate", ... */
export const MAJOR_RELEASES =
  /^(core )?(cpi|pce|ppi)\b|non-?farm payrolls|unemployment rate|fed funds|fomc|interest rate decision|^gdp|retail sales|ism (manufacturing|n-?mfg|services)|initial jobless/i;

export function checkEconomic(u: UserData, d: RunData): NotifyEvent[] {
  if (!u.prefs.economic.enabled || !d.economic) return [];
  const out: NotifyEvent[] = [];
  for (const r of d.economic) {
    const name = String(r.econ_release ?? '').replace(/\*$/, '');
    const t = rowDate(r);
    if (String(r.country_code ?? '').toUpperCase() !== 'US' || !MAJOR_RELEASES.test(name)) continue;
    if (r.after_release_actual == null || r.after_release_actual === '') continue;
    if (!Number.isFinite(t) || t > d.now || d.now - t > 6 * 3_600_000) continue;
    const parts = [r.consensus_estimate != null ? `estimate ${r.consensus_estimate}` : '', r.prior_release_actual != null ? `prior ${r.prior_release_actual}` : '']
      .filter(Boolean)
      .join(', ');
    out.push({
      key: `econ:${name}:${r.period ?? ''}:${nyDate(t)}`.slice(0, 200),
      kind: 'economic',
      title: `US ${name}: ${r.after_release_actual}`,
      body: `${r.period ? `${r.period}. ` : ''}${parts ? parts[0].toUpperCase() + parts.slice(1) + '.' : ''}`.trim() || 'Just released.',
      url: '/calendar',
    });
  }
  return out;
}

// ------------------------------------------------------------------ daily summaries

export const DIGEST_SYMBOLS = ['^GSPC', '^IXIC', '^DJI', 'ES=F', 'NQ=F'];

function topMovers(symbols: string[], d: RunData, change: (q: Quote) => number | undefined, n = 3): string {
  return symbols
    .map((s) => d.quotes.get(s))
    .filter(isStock)
    .map((q) => [q, change(q)] as const)
    .filter((x): x is readonly [Quote, number] => x[1] !== undefined && Number.isFinite(x[1]))
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, n)
    .map(([q, c]) => `${label(q.symbol)} ${pct(c)}`)
    .join(', ');
}

export function checkDigest(u: UserData, d: RunData): NotifyEvent[] {
  const p = u.prefs.digest;
  if (!isWeekday(d.ny) || (!p.premarket && !p.close)) return [];
  const out: NotifyEvent[] = [];
  const watch = symbolsInLists(u.lists, 'all');
  const spx = d.quotes.get('^GSPC');
  if (p.premarket && d.ny.min >= 9 * 60 && d.ny.min < OPEN && spx?.marketState === 'PRE') {
    const fut = ['ES=F', 'NQ=F']
      .map((s) => d.quotes.get(s))
      .filter((q): q is Quote => !!q)
      .map((q) => `${label(q.symbol)} ${pct(q.changePercent)}`)
      .join(', ');
    const movers = topMovers(watch, d, (q) => q.preMarketChangePercent);
    out.push({
      key: `digest:pre:${d.ny.date}`,
      kind: 'digest',
      title: 'Pre-market',
      body: [fut, movers ? `Your movers: ${movers}` : ''].filter(Boolean).join('. ') || 'Markets open in 30 minutes.',
      url: '/markets',
    });
  }
  // After the close, on days the market traded (holidays leave the S&P's last trade on an earlier date).
  if (p.close && d.ny.min >= CLOSE + 5 && d.ny.min < 20 * 60 && spx?.time && nyDate(spx.time) === d.ny.date) {
    const idx = ['^GSPC', '^IXIC', '^DJI']
      .map((s) => d.quotes.get(s))
      .filter((q): q is Quote => !!q)
      .map((q) => `${label(q.symbol)} ${pct(q.changePercent)}`)
      .join(', ');
    const movers = topMovers(watch, d, (q) => q.changePercent);
    out.push({
      key: `digest:close:${d.ny.date}`,
      kind: 'digest',
      title: 'Market close',
      body: [idx, movers ? `Your movers: ${movers}` : ''].filter(Boolean).join('. '),
      url: '/markets',
    });
  }
  return out;
}

/** Every check except news (which needs today's count), in the order events are listed. */
export const CHECKS = [checkAlerts, checkMoves, checkEarnings, checkWeek52, checkVolume, checkAnalyst, checkDividends, checkSplits, checkIpos, checkEconomic, checkDigest];

/** The symbols whose quotes this user's checks need. */
export function symbolsNeeded(u: UserData): string[] {
  const p = u.prefs;
  const out = new Set<string>();
  const addLists = (l: Parameters<typeof symbolsInLists>[1]) => symbolsInLists(u.lists, l).forEach((s) => out.add(s));
  if (p.alerts) for (const a of u.alerts) if (a?.active && a.symbol) out.add(a.symbol.toUpperCase());
  for (const r of p.moves) {
    if (!r.enabled) continue;
    if (r.scope === 'symbol' && r.symbol) out.add(r.symbol);
    if (r.scope === 'watchlist') addLists(r.lists ?? 'all');
  }
  if (p.earnings.enabled) addLists(p.earnings.lists);
  if (p.week52.enabled) addLists(p.week52.lists);
  if (p.volume.enabled) addLists(p.volume.lists);
  if (p.digest.premarket || p.digest.close) {
    addLists('all');
    DIGEST_SYMBOLS.forEach((s) => out.add(s));
  }
  return [...out];
}
