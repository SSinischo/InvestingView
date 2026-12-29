import { yahoo, YahooError } from './yahoo.ts';
import { cached } from './cache.ts';
import { halfHourRanges } from './cnbc.ts';
import { cleanExtendedBars, doubtfulBars, holdToRange, type RangeBars } from './extBars.ts';
import { localDateUtc, nightBefore } from '../shared/tz.ts';
import { expiryStats } from '../shared/options.ts';
import type {
  CalendarResponse,
  HeatmapItem,
  HistoryResponse,
  NewsItem,
  OptionChain,
  OptionContract,
  OptionsOverview,
  OptionsResponse,
  Quote,
  ScreenerFilter,
  ScreenerRequest,
  ScreenerResponse,
  SearchResult,
} from '../shared/types.ts';

const num = (v: unknown): number | undefined => {
  if (v && typeof v === 'object' && 'raw' in (v as any)) v = (v as any).raw;
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};
const ms = (v: unknown) => {
  const n = num(v);
  return n === undefined ? undefined : n < 1e11 ? n * 1000 : n;
};

export function normQuote(q: any): Quote {
  const dy = num(q.dividendYield) ?? (num(q.trailingAnnualDividendYield) !== undefined ? num(q.trailingAnnualDividendYield)! * 100 : undefined);
  // Foreign listings (ADRs, OTC lines) often carry forward EPS unconverted: in the reporting currency or per
  // ordinary share against a USD price per ADR, giving forward P/Es like 0.01 or 1.3. Trailing EPS is converted,
  // so when the currencies differ the estimate is kept only within 3x of positive trailing EPS (correctly
  // converted ADRs such as TSM, TM and ASML sit around 0.7-1.6x).
  const eps = num(q.epsTrailingTwelveMonths),
    epsF = num(q.epsForward);
  const badFwd =
    epsF !== undefined && !!q.financialCurrency && q.financialCurrency !== q.currency && !(eps !== undefined && eps > 0 && Math.abs(epsF / eps) <= 3 && Math.abs(epsF / eps) >= 1 / 3);
  return {
    symbol: q.symbol,
    name: q.longName ?? q.shortName ?? q.displayName ?? q.symbol,
    shortName: q.shortName ?? q.displayName,
    type: q.quoteType ?? 'EQUITY',
    exchange: q.exchange ?? '',
    exchangeName: q.fullExchangeName ?? q.exchange ?? '',
    currency: q.currency ?? 'USD',
    price: num(q.regularMarketPrice) ?? 0,
    change: num(q.regularMarketChange) ?? 0,
    changePercent: num(q.regularMarketChangePercent) ?? 0,
    prevClose: num(q.regularMarketPreviousClose),
    open: num(q.regularMarketOpen),
    high: num(q.regularMarketDayHigh),
    low: num(q.regularMarketDayLow),
    volume: num(q.regularMarketVolume),
    avgVolume: num(q.averageDailyVolume3Month),
    avgVolume10d: num(q.averageDailyVolume10Day),
    bid: num(q.bid),
    ask: num(q.ask),
    bidSize: num(q.bidSize),
    askSize: num(q.askSize),
    marketCap: num(q.marketCap),
    pe: num(q.trailingPE),
    forwardPe: badFwd ? undefined : num(q.forwardPE),
    eps,
    epsForward: badFwd ? undefined : epsF,
    dividendYield: dy,
    dividendRate: num(q.dividendRate) ?? num(q.trailingAnnualDividendRate),
    dividendDate: ms(q.dividendDate),
    sharesOutstanding: num(q.sharesOutstanding),
    bookValue: num(q.bookValue),
    priceToBook: num(q.priceToBook),
    fiftyTwoWeekHigh: num(q.fiftyTwoWeekHigh),
    fiftyTwoWeekLow: num(q.fiftyTwoWeekLow),
    fiftyTwoWeekChangePercent: num(q.fiftyTwoWeekChangePercent),
    fiftyDayAverage: num(q.fiftyDayAverage),
    twoHundredDayAverage: num(q.twoHundredDayAverage),
    marketState: q.marketState,
    preMarketPrice: num(q.preMarketPrice),
    preMarketChange: num(q.preMarketChange),
    preMarketChangePercent: num(q.preMarketChangePercent),
    postMarketPrice: num(q.postMarketPrice),
    postMarketChange: num(q.postMarketChange),
    postMarketChangePercent: num(q.postMarketChangePercent),
    preMarketTime: ms(q.preMarketTime),
    postMarketTime: ms(q.postMarketTime),
    time: ms(q.regularMarketTime),
    // Yahoo's earningsTimestamp is the latest report, which is already in the past once a company has
    // reported; earningsTimestampStart/End hold the next (often estimated) date. Prefer the upcoming one.
    ...nextEarnings(q),
    analystRating: q.averageAnalystRating,
    timezone: q.exchangeTimezoneName,
    timezoneShort: q.exchangeTimezoneShortName,
    gmtOffset: num(q.gmtOffSetMilliseconds),
    // Yahoo reports exchangeDataDelayedBy=15 for Nasdaq/NYSE even when the source is a real-time feed
    // ("Nasdaq Real Time Price", "Free Realtime Quote"), so trust the source name first.
    delay: /real\s?time/i.test(q.quoteSourceName ?? '') ? 0 : num(q.exchangeDataDelayedBy),
    // Options trade in cents; Yahoo sometimes reports a 4-decimal hint for them.
    priceHint: q.quoteType === 'OPTION' ? 2 : num(q.priceHint),
    firstTradeDate: num(q.firstTradeDateMilliseconds),
    netAssets: num(q.netAssets),
    ytdReturn: num(q.ytdReturn),
    threeMonthReturn: num(q.trailingThreeMonthReturns),
    expenseRatio: num(q.netExpenseRatio),
    ...(q.quoteType === 'OPTION'
      ? {
          underlying: q.underlyingSymbol,
          strike: num(q.strike),
          optionType: /put/i.test(q.optionsType ?? '') ? ('put' as const) : ('call' as const),
          expireDate: ms(q.expireDate),
          openInterest: num(q.openInterest),
        }
      : {}),
  };
}

// ---------------------------------------------------------------- quotes
export async function getQuotes(symbols: string[], ttl = 2000): Promise<Quote[]> {
  const uniq = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const chunks: string[][] = [];
  for (let i = 0; i < uniq.length; i += 100) chunks.push(uniq.slice(i, i + 100));
  const results = await Promise.all(
    chunks.map((chunk) =>
      cached(`quote:${chunk.join(',')}`, ttl, async () => {
        const j = await yahoo.request('/v7/finance/quote', {
          params: { symbols: chunk.join(','), formatted: false, lang: 'en-US', region: 'US' },
        });
        return (j?.quoteResponse?.result ?? []).map(normQuote) as Quote[];
      }),
    ),
  );
  return results.flat();
}

// ---------------------------------------------------------------- history
const INTERVAL_LIMITS: Record<string, { lookbackDays?: number; maxSpanDays?: number; defaultDays?: number }> = {
  '1m': { lookbackDays: 29, maxSpanDays: 7, defaultDays: 7 },
  '2m': { lookbackDays: 59, defaultDays: 59 },
  '5m': { lookbackDays: 59, defaultDays: 59 },
  '15m': { lookbackDays: 59, defaultDays: 59 },
  '30m': { lookbackDays: 59, defaultDays: 59 },
  '90m': { lookbackDays: 59, defaultDays: 59 },
  '60m': { lookbackDays: 729, defaultDays: 729 },
  '1h': { lookbackDays: 729, defaultDays: 729 },
  '1d': {},
  '5d': {},
  '1wk': {},
  '1mo': {},
  '3mo': {},
};

const INTERVAL_SECONDS: Record<string, number> = {
  '1m': 60,
  '2m': 120,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '60m': 3600,
  '1h': 3600,
  '90m': 5400,
};

async function fetchChart(symbol: string, interval: string, params: Record<string, string | number | boolean>) {
  const j = await yahoo.request(`/v8/finance/chart/${encodeURIComponent(symbol)}`, {
    params: { interval, events: 'div|split', ...params },
  });
  const r = j?.chart?.result?.[0];
  if (!r) throw new YahooError(j?.chart?.error?.description ?? 'No data', 404);
  return r;
}

interface HistoryOptions {
  symbol: string;
  interval: string;
  period1?: number;
  period2?: number;
  prepost?: boolean;
}

/** US stocks and ETFs: the symbols with extended hours, and the ones CNBC knows. */
const US_TICKER = /^[A-Z]{1,5}(-[A-Z]{1,2})?$/;
const DAY = 86400;
const WEEK = 7 * DAY;
/** How far (as a fraction) Yahoo's and CNBC's prices for the same time can be apart without one being wrong. */
const SAME_PRICE = 0.002;
/** Yahoo's short bars, finest first, and how many days back they can be counted on. */
const SHORT_BARS: [interval: string, days: number][] = [
  ['1m', 28],
  ['2m', 42],
  ['5m', 58],
];

/**
 * Remove Yahoo's stray prints from the extended-hours bars marked in `ext`, in place (extBars.ts explains how). `second`
 * is what CNBC says, already on its way.
 */
async function dropStrayPrints(symbol: string, bars: HistoryResponse, step: number, ext: boolean[], second: Promise<RangeBars | null>) {
  const now = Math.floor(Date.now() / 1000);
  // Shorter bars show best what stands alone. Only the stretches where something stands out are fetched.
  const doubtful = doubtfulBars(bars, ext);
  const windows = new Map<number, HistoryOptions>();
  let end = Infinity;
  for (const [interval, days] of SHORT_BARS) {
    if (INTERVAL_SECONDS[interval] >= step) break;
    const start = nightBefore(now - days * DAY);
    for (const t of doubtful) {
      if (t < start || t >= end) continue;
      // Yahoo gives a week of 1-minute bars per request.
      const week = nightBefore(t, WEEK);
      const [first, period2] = interval === '1m' ? [Math.max(start, week), week + WEEK] : [start, end];
      const period1 = Math.max(first, nightBefore(bars.t[0]));
      windows.set(period1, { symbol, interval, period1, period2 });
    }
    end = start;
  }
  const loading = [...windows.values()].map((w) => getHistory(w).catch(() => null));

  const ranges = await second;
  // CNBC can run a few minutes behind, and a move that is happening right now must not be held to an old range.
  if (ranges) holdToRange(bars, step, ext.map((x, i) => x && bars.t[i] + step < now - 3600), ranges, SAME_PRICE);
  const unsettled = [...ext];
  for (const short of await Promise.all(loading)) {
    if (!short) continue;
    const covered = holdToRange(bars, step, ext, { t: short.t, h: short.h, l: short.l, step: INTERVAL_SECONDS[short.interval] });
    covered.forEach((yes, i) => yes && (unsettled[i] = false));
  }
  cleanExtendedBars(bars, step, unsettled);
}

export async function getHistory(opts: HistoryOptions): Promise<HistoryResponse> {
  const { symbol, prepost = true } = opts;
  const interval = opts.interval === '1h' ? '60m' : opts.interval;
  const limits = INTERVAL_LIMITS[interval];
  if (!limits) throw new YahooError(`Unsupported interval ${opts.interval}`, 400);
  const now = Math.floor(Date.now() / 1000);
  const earliest = limits.lookbackDays ? now - limits.lookbackDays * 86400 : undefined;
  let period2 = Math.min(opts.period2 ?? now + 60, now + 60);
  let period1 = opts.period1 ?? (limits.defaultDays ? now - limits.defaultDays * 86400 : 0);
  if (earliest !== undefined && period1 < earliest) period1 = earliest;
  const isIntraday = interval in INTERVAL_SECONDS;

  const key = `hist:${symbol}:${interval}:${Math.floor(period1 / 60)}:${Math.floor(period2 / 60)}:${prepost}`;
  // Recent windows refresh quickly; historical windows can be cached long.
  const ttl = period2 >= now - 120 ? (isIntraday ? 5_000 : 30_000) : 3600_000;

  return cached(key, ttl, async () => {
    // Asked for alongside Yahoo's bars, so checking them adds little wait.
    const second = prepost && isIntraday && US_TICKER.test(symbol) ? halfHourRanges(symbol, period1, period2) : Promise.resolve(null);
    const out: HistoryResponse = {
      symbol,
      interval: opts.interval,
      t: [],
      o: [],
      h: [],
      l: [],
      c: [],
      v: [],
      dividends: [],
      splits: [],
      earliest,
    };
    if (period1 >= period2) {
      out.noOlder = true;
      return out;
    }
    const windows: [number, number][] = [];
    if (limits.maxSpanDays) {
      for (let end = period2; end > period1; end -= limits.maxSpanDays * 86400) {
        windows.unshift([Math.max(period1, end - limits.maxSpanDays * 86400), end]);
      }
    } else windows.push([period1, period2]);

    let lastErr: unknown;
    const results = await Promise.all(
      windows.map(([p1, p2]) =>
        fetchChart(
          symbol,
          interval,
          p1 <= 0 && windows.length === 1
            ? { period1: -2208988800, period2: p2, includePrePost: false }
            : { period1: p1, period2: p2, includePrePost: prepost && isIntraday },
        ).catch((e) => {
          lastErr = e;
          if (windows.length > 1) return null;
          throw e;
        }),
      ),
    );
    if (results.every((r) => r === null) && lastErr) throw lastErr;
    const sameCalPeriod = (prevT: number, curT: number) => {
      if (curT <= prevT) return true;
      if (interval === '1wk') return Math.floor((Math.floor(prevT / 86400) + 3) / 7) === Math.floor((Math.floor(curT / 86400) + 3) / 7);
      if (interval === '1mo') {
        const a = new Date(prevT * 1000),
          b = new Date(curT * 1000);
        return a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth();
      }
      if (interval === '3mo') {
        const a = new Date(prevT * 1000),
          b = new Date(curT * 1000);
        return a.getUTCFullYear() === b.getUTCFullYear() && Math.floor(a.getUTCMonth() / 3) === Math.floor(b.getUTCMonth() / 3);
      }
      return false;
    };
    const step = INTERVAL_SECONDS[interval];
    const regular: [number, number][] = [];
    for (const r of results) {
      if (!r) continue;
      const meta = r.meta ?? {};
      for (const p of [meta.tradingPeriods?.regular ?? []].flat(2)) if (p?.start && p?.end) regular.push([p.start, p.end]);
      out.currency ??= meta.currency;
      out.timezone ??= meta.exchangeTimezoneName;
      out.gmtOffset ??= meta.gmtoffset;
      out.priceHint ??= meta.instrumentType === 'OPTION' ? 2 : meta.priceHint;
      if (!out.sessions && meta.currentTradingPeriod) {
        const ctp = meta.currentTradingPeriod;
        const pair = (p: any) => (p ? ([p.start, p.end] as [number, number]) : undefined);
        out.sessions = { pre: pair(ctp.pre), regular: pair(ctp.regular), post: pair(ctp.post) };
      }
      const ts: number[] = r.timestamp ?? [];
      const q = r.indicators?.quote?.[0] ?? {};
      const adj = r.indicators?.adjclose?.[0]?.adjclose;
      void adj;
      const gmt = meta.gmtoffset ?? 0;
      for (let i = 0; i < ts.length; i++) {
        const o = q.open?.[i],
          h = q.high?.[i],
          l = q.low?.[i],
          c = q.close?.[i];
        if (c == null || o == null || h == null || l == null) continue;
        let t = ts[i];
        if (!isIntraday) {
          // Normalize daily+ bars to the exchange-local calendar date (00:00 UTC of that date), DST-aware per bar.
          t = localDateUtc(t, meta.exchangeTimezoneName, gmt);
        } else if (out.t.length) {
          const prev = out.t[out.t.length - 1];
          // Only fold a live mid-bar quote tick into the current bar; preserve :00/:30 session transitions on 60m charts
          // (e.g. 9:00 pre-market -> 9:30 regular open -> 10:30, 15:30 -> 16:00 post-market).
          if (t > prev && t - prev < step && (step < 3600 || t % 1800 !== 0)) t = prev;
        }
        const n = out.t.length;
        const prevT = out.t[n - 1];
        const samePeriod = n > 0 && sameCalPeriod(prevT, t);
        if (samePeriod) {
          if (t < prevT) continue;
          // merge into previous bar (Yahoo sometimes emits a partial duplicate for the live period)
          out.h[n - 1] = Math.max(out.h[n - 1], h);
          out.l[n - 1] = Math.min(out.l[n - 1], l);
          out.c[n - 1] = c;
          out.v[n - 1] = Math.max(out.v[n - 1], q.volume?.[i] ?? 0);
          continue;
        }
        out.t.push(t);
        out.o.push(o);
        out.h.push(h);
        out.l.push(l);
        out.c.push(c);
        out.v.push(q.volume?.[i] ?? 0);
      }
      const ev = r.events ?? {};
      // Event dates use the same calendar-date normalization as daily bars so markers line up.
      const evT = (x: number) => (isIntraday ? x : localDateUtc(x, meta.exchangeTimezoneName, gmt));
      for (const d of Object.values<any>(ev.dividends ?? {})) out.dividends.push({ t: evT(d.date), amount: d.amount });
      for (const s of Object.values<any>(ev.splits ?? {}))
        out.splits.push({ t: evT(s.date), ratio: s.splitRatio ?? `${s.numerator}:${s.denominator}` });
    }
    if (prepost && isIntraday && regular.length) {
      const ext = out.t.map((t) => !regular.some(([s, e]) => t >= s && t < e));
      if (ext.includes(true)) await dropStrayPrints(symbol, out, step, ext, second);
    }
    out.dividends.sort((a, b) => a.t - b.t);
    out.splits.sort((a, b) => a.t - b.t);
    if (earliest !== undefined ? period1 <= earliest + 3600 : true) out.noOlder = true;
    if (!out.t.length && opts.period1 !== undefined) out.noOlder = true;
    return out;
  });
}

// ---------------------------------------------------------------- search
export async function search(q: string, count = 20): Promise<{ quotes: SearchResult[]; news: NewsItem[] }> {
  return cached(`search:${q}:${count}`, 60_000, async () => {
    const j = await yahoo.request('/v1/finance/search', {
      params: { q, quotesCount: count, newsCount: 0, enableFuzzyQuery: true, lang: 'en-US', region: 'US' },
      crumb: false,
    });
    return {
      quotes: (j.quotes ?? [])
        .filter((x: any) => x.symbol && x.isYahooFinance !== false)
        .map((x: any) => ({
          symbol: x.symbol,
          name: x.longname ?? x.shortname ?? x.symbol,
          exchange: x.exchDisp ?? x.exchange ?? '',
          type: x.quoteType ?? x.typeDisp ?? '',
          sector: x.sector,
          industry: x.industry,
        })),
      news: [],
    };
  });
}

function normNews(n: any): NewsItem {
  const res = n.thumbnail?.resolutions ?? [];
  const thumb = res.find((r: any) => r.tag === '140x140') ?? res[res.length - 1];
  return {
    id: n.uuid,
    title: n.title,
    publisher: n.publisher,
    link: n.link,
    time: (n.providerPublishTime ?? 0) * 1000,
    thumbnail: thumb?.url,
    symbols: n.relatedTickers,
  };
}

export async function getNews(query: string, count = 30): Promise<NewsItem[]> {
  return cached(`news:${query}:${count}`, 120_000, async () => {
    const run = async (q: string) => {
      const j = await yahoo.request('/v1/finance/search', {
        params: { q, quotesCount: 0, newsCount: count, lang: 'en-US', region: 'US' },
        crumb: false,
      });
      return (j.news ?? []).map(normNews) as NewsItem[];
    };
    let items = await run(query);
    // Crypto/FX/futures/index tickers (BTC-USD, EURUSD=X, ES=F, ^GSPC) often have no news under the raw symbol.
    const base = query.replace(/^\^/, '').replace(/=[FX]$/, '').replace(/-(USD|USDT|EUR|GBP)$/, '');
    if (!items.length && base && base !== query) items = await run(base);
    return items;
  }, 600_000);
}

export async function getNewsMulti(queries: string[], count = 15, limit = 100): Promise<NewsItem[]> {
  const lists = await Promise.all(queries.map((q) => getNews(q, count).catch(() => [] as NewsItem[])));
  const seen = new Set<string>();
  // Syndicated stories often appear under several tickers with different ids: de-duplicate by title too.
  const key = (n: NewsItem) => {
    const k = n.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return k ? `t:${k}` : `i:${n.id}`;
  };
  return lists
    .flat()
    .filter((n) => {
      const k = key(n);
      if (seen.has(n.id) || seen.has(k)) return false;
      seen.add(n.id);
      seen.add(k);
      return true;
    })
    .sort((a, b) => b.time - a.time)
    .slice(0, limit);
}

// ---------------------------------------------------------------- spark (mini charts)
export async function getSpark(
  symbols: string[],
  range = '1d',
  interval = '5m',
): Promise<Record<string, { t: number[]; c: number[]; prevClose?: number; sessionLen?: number }>> {
  const uniq = [...new Set(symbols.map((s) => s.toUpperCase()))];
  const chunks: string[][] = [];
  for (let i = 0; i < uniq.length; i += 20) chunks.push(uniq.slice(i, i + 20));
  const parts = await Promise.all(
    chunks.map((chunk) =>
      cached(`spark:${chunk.join(',')}:${range}:${interval}`, 60_000, async () => {
        const j = await yahoo.request('/v7/finance/spark', {
          params: { symbols: chunk.join(','), range, interval, includePrePost: false },
        });
        const out: Record<string, { t: number[]; c: number[]; prevClose?: number; sessionLen?: number }> = {};
        for (const r of j?.spark?.result ?? []) {
          const resp = r.response?.[0];
          if (!resp) continue;
          const t: number[] = [];
          const c: number[] = [];
          const closes = resp.indicators?.quote?.[0]?.close ?? [];
          (resp.timestamp ?? []).forEach((ts: number, i: number) => {
            if (closes[i] != null) {
              t.push(ts);
              c.push(closes[i]);
            }
          });
          // The regular hours of the last day shown, which are shorter on half days.
          const session = resp.meta?.tradingPeriods?.at?.(-1)?.[0];
          const sessionLen = session?.end > session?.start ? session.end - session.start : undefined;
          out[r.symbol] = { t, c, prevClose: resp.meta?.chartPreviousClose ?? resp.meta?.previousClose, sessionLen };
        }
        return out;
      }),
    ),
  );
  return Object.assign({}, ...parts);
}

function nextEarnings(q: any): { earningsTimestamp?: number; earningsTimestampEnd?: number; earningsEstimate?: boolean } {
  const last = num(q.earningsTimestamp);
  const start = num(q.earningsTimestampStart);
  if (start !== undefined && (last === undefined || start >= last)) {
    const end = num(q.earningsTimestampEnd);
    return { earningsTimestamp: ms(start), earningsTimestampEnd: end !== undefined && end > start ? ms(end) : undefined, earningsEstimate: q.isEarningsDateEstimate === true };
  }
  return { earningsTimestamp: ms(last), ...(last !== undefined ? { earningsEstimate: q.isEarningsDateEstimate === true } : {}) };
}

// ---------------------------------------------------------------- summary / fundamentals
const SUMMARY_MODULES = [
  'assetProfile',
  'summaryProfile',
  'summaryDetail',
  'price',
  'defaultKeyStatistics',
  'financialData',
  'calendarEvents',
  'earnings',
  'earningsHistory',
  'earningsTrend',
  'recommendationTrend',
  'upgradeDowngradeHistory',
  'majorHoldersBreakdown',
  'institutionOwnership',
  'fundOwnership',
  'insiderHolders',
  'insiderTransactions',
  'netSharePurchaseActivity',
  'fundProfile',
  'topHoldings',
  'fundPerformance',
  'quoteType',
];

export async function getSummary(symbol: string, modules?: string[]) {
  const mods = (modules?.length ? modules : SUMMARY_MODULES).join(',');
  return cached(`summary:${symbol}:${mods}`, 300_000, async () => {
    const j = await yahoo.request(`/v10/finance/quoteSummary/${encodeURIComponent(symbol)}`, {
      params: { modules: mods, formatted: false, lang: 'en-US', region: 'US' },
    });
    const r = j?.quoteSummary?.result?.[0];
    if (!r) throw new YahooError('No summary data', 404);
    if (r.upgradeDowngradeHistory?.history) r.upgradeDowngradeHistory.history = r.upgradeDowngradeHistory.history.slice(0, 60);
    return r;
  }, 1_800_000);
}

const FIN_TYPES = {
  income: [
    'TotalRevenue',
    'OperatingRevenue',
    'CostOfRevenue',
    'GrossProfit',
    'ResearchAndDevelopment',
    'SellingGeneralAndAdministration',
    'OperatingExpense',
    'OperatingIncome',
    'InterestExpense',
    'PretaxIncome',
    'TaxProvision',
    'NetIncome',
    'NetIncomeCommonStockholders',
    'EBITDA',
    'EBIT',
    'BasicEPS',
    'DilutedEPS',
    'BasicAverageShares',
    'DilutedAverageShares',
  ],
  balance: [
    'TotalAssets',
    'CurrentAssets',
    'CashAndCashEquivalents',
    'CashCashEquivalentsAndShortTermInvestments',
    'Receivables',
    'Inventory',
    'NetPPE',
    'Goodwill',
    'TotalLiabilitiesNetMinorityInterest',
    'CurrentLiabilities',
    'LongTermDebt',
    'TotalDebt',
    'NetDebt',
    'StockholdersEquity',
    'RetainedEarnings',
    'WorkingCapital',
    'TangibleBookValue',
    'OrdinarySharesNumber',
  ],
  cashflow: [
    'OperatingCashFlow',
    'InvestingCashFlow',
    'FinancingCashFlow',
    'CapitalExpenditure',
    'FreeCashFlow',
    'RepurchaseOfCapitalStock',
    'CashDividendsPaid',
    'IssuanceOfDebt',
    'RepaymentOfDebt',
    'StockBasedCompensation',
    'DepreciationAndAmortization',
    'ChangeInWorkingCapital',
    'EndCashPosition',
  ],
};

export type FinancialStatements = Record<
  'annual' | 'quarterly',
  Record<keyof typeof FIN_TYPES, { dates: string[]; rows: { key: string; values: (number | null)[] }[] }>
>;

export async function getFinancials(symbol: string): Promise<FinancialStatements> {
  return cached(`fin:${symbol}`, 3600_000, async () => {
    const all = Object.values(FIN_TYPES).flat();
    const types = [...all.map((t) => 'annual' + t), ...all.map((t) => 'quarterly' + t)];
    const now = Math.floor(Date.now() / 1000);
    // Yahoo limits the number of types per call; split into batches.
    const batches: string[][] = [];
    for (let i = 0; i < types.length; i += 25) batches.push(types.slice(i, i + 25));
    const series: Record<string, { date: string; value: number }[]> = {};
    await Promise.all(
      batches.map(async (b) => {
        const j = await yahoo.request(`/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}`, {
          params: { symbol, type: b.join(','), period1: 493590046, period2: now, merge: false, padTimeSeries: true },
        });
        for (const r of j?.timeseries?.result ?? []) {
          const k = r.meta?.type?.[0];
          if (!k || !r[k]) continue;
          series[k] = r[k]
            .filter((x: any) => x && x.reportedValue)
            .map((x: any) => ({ date: x.asOfDate, value: x.reportedValue.raw }));
        }
      }),
    );
    const build = (freq: 'annual' | 'quarterly') => {
      const out: any = {};
      for (const [stmt, keys] of Object.entries(FIN_TYPES)) {
        const dates = new Set<string>();
        for (const k of keys) for (const p of series[freq + k] ?? []) dates.add(p.date);
        const sorted = [...dates].sort();
        const rows = keys
          .map((k) => {
            const m = new Map((series[freq + k] ?? []).map((p) => [p.date, p.value]));
            return { key: k, values: sorted.map((d) => m.get(d) ?? null) };
          })
          .filter((r) => r.values.some((v) => v !== null));
        // Fall back to operating revenue when total revenue is unavailable.
        if (stmt === 'income' && !rows.find((r) => r.key === 'TotalRevenue')) {
          const op = rows.find((r) => r.key === 'OperatingRevenue');
          if (op) op.key = 'TotalRevenue';
        }
        out[stmt] = { dates: sorted, rows };
      }
      return out;
    };
    return { annual: build('annual'), quarterly: build('quarterly') };
  }, 21_600_000);
}

function normContract(c: any, type: 'call' | 'put'): OptionContract {
  return {
    symbol: c.contractSymbol,
    type,
    strike: num(c.strike) ?? 0,
    expiration: num(c.expiration) ?? 0,
    last: num(c.lastPrice),
    change: num(c.change),
    changePct: num(c.percentChange),
    bid: num(c.bid),
    ask: num(c.ask),
    volume: num(c.volume),
    oi: num(c.openInterest),
    iv: num(c.impliedVolatility),
    itm: c.inTheMoney,
    lastTrade: ms(c.lastTradeDate),
  };
}

/** One expiration of a chain (the nearest when `date` is omitted), with the list of all expirations. */
async function getOptionChain(symbol: string, date?: number) {
  return cached(
    `opt:${symbol}:${date ?? ''}`,
    30_000,
    async () => {
      const j = await yahoo.request(`/v7/finance/options/${encodeURIComponent(symbol)}`, {
        params: { date, formatted: false },
      });
      const r = j?.optionChain?.result?.[0];
      if (!r) throw new YahooError('No options data', 404);
      const o = r.options?.[0];
      const chain: OptionChain = {
        expiration: num(o?.expirationDate) ?? date ?? r.expirationDates?.[0] ?? 0,
        calls: (o?.calls ?? []).map((c: any) => normContract(c, 'call')),
        puts: (o?.puts ?? []).map((c: any) => normContract(c, 'put')),
      };
      return { underlying: r.quote ? normQuote(r.quote) : undefined, expirations: (r.expirationDates ?? []) as number[], chain };
    },
    120_000,
  );
}

/** Risk-free rate from the 13-week T-bill yield (^IRX), as a decimal. */
async function riskFreeRate(): Promise<number> {
  return cached(
    'rate:irx',
    3600_000,
    async () => {
      const [q] = await getQuotes(['^IRX'], 60_000);
      return q?.price > 0 && q.price < 25 ? q.price / 100 : 0.04;
    },
    86_400_000,
  ).catch(() => 0.04);
}

const divYieldOf = (q?: Quote) => (q?.dividendYield && q.dividendYield > 0 && q.dividendYield < 30 ? q.dividendYield / 100 : 0);

/**
 * Option chains for `dates` (seconds; 'all' for every expiration; omitted for the nearest). Unknown dates are dropped:
 * Yahoo returns an empty chain for a date it does not list.
 */
export async function getOptions(symbol: string, dates?: number[] | 'all'): Promise<OptionsResponse> {
  const base = await getOptionChain(symbol);
  if (!base.expirations.length) {
    return { underlying: base.underlying, expirations: [], chains: [], rate: await riskFreeRate(), divYield: divYieldOf(base.underlying) };
  }
  const want = dates === 'all' ? base.expirations : [...new Set((dates ?? []).filter((d) => base.expirations.includes(d)))];
  let chains: OptionChain[];
  if (want.length) {
    const settled = await Promise.allSettled(
      want.map((d) => (d === base.chain.expiration ? Promise.resolve(base.chain) : getOptionChain(symbol, d).then((x) => x.chain))),
    );
    chains = settled.filter((r): r is PromiseFulfilledResult<OptionChain> => r.status === 'fulfilled' && r.value.expiration > 0).map((r) => r.value);
    if (!chains.length && settled[0]?.status === 'rejected') throw settled[0].reason;
  } else {
    chains = dates === undefined || !dates.length ? (base.chain.expiration > 0 ? [base.chain] : []) : [];
  }
  return { underlying: base.underlying, expirations: base.expirations, chains, rate: await riskFreeRate(), divYield: divYieldOf(base.underlying) };
}

/** Per-expiration summary of the whole chain: ATM IV and straddle, volume, open interest and max pain. */
export async function getOptionsOverview(symbol: string): Promise<OptionsOverview> {
  return cached(
    `optov:${symbol}`,
    60_000,
    async () => {
      const all = await getOptions(symbol, 'all');
      const spot = all.underlying?.price ?? 0;
      const env = { spot, r: all.rate, q: all.divYield };
      return {
        underlying: all.underlying,
        rate: all.rate,
        divYield: all.divYield,
        expirations: all.chains.map((c) => ({ expiration: c.expiration, ...expiryStats(c.calls, c.puts, env) })),
      };
    },
    300_000,
  );
}

export async function getRecommendations(symbol: string): Promise<string[]> {
  return cached(`rec:${symbol}`, 3600_000, async () => {
    const j = await yahoo.request(`/v6/finance/recommendationsbysymbol/${encodeURIComponent(symbol)}`);
    return (j?.finance?.result?.[0]?.recommendedSymbols ?? []).map((x: any) => x.symbol);
  }, 21_600_000);
}

export async function getTrending(region = 'US'): Promise<string[]> {
  const r = /^[A-Z]{2}$/i.test(region) ? region.toUpperCase() : 'US';
  return cached(`trending:${r}`, 300_000, async () => {
    const j = await yahoo.request(`/v1/finance/trending/${encodeURIComponent(r)}`, { params: { count: 25 } });
    return (j?.finance?.result?.[0]?.quotes ?? []).map((x: any) => x.symbol);
  }, 1_800_000);
}

// ---------------------------------------------------------------- screener
export async function getPredefinedScreener(id: string, count = 100, offset = 0): Promise<ScreenerResponse> {
  return cached(`scr:${id}:${count}:${offset}`, 30_000, async () => {
    const j = await yahoo.request('/v1/finance/screener/predefined/saved', {
      params: { scrIds: id, count, start: offset, formatted: false, lang: 'en-US', region: 'US' },
    });
    const r = j?.finance?.result?.[0];
    if (!r) throw new YahooError('Unknown screener', 404);
    return { total: r.total ?? r.count ?? 0, quotes: (r.quotes ?? []).map(normQuote) };
  }, 300_000);
}

/**
 * Screener fields Yahoo cannot filter or sort on (its screener has no forward P/E), evaluated here on the
 * quotes it returns instead. A non-positive forward P/E (forecast losses) counts as missing, as Yahoo does
 * for trailing P/E, so "cheapest first" is not led by loss-makers.
 */
const LOCAL_FIELDS: Record<string, (q: Quote) => number | undefined> = {
  forward_pe: (q) => (q.forwardPe !== undefined && q.forwardPe > 0 ? q.forwardPe : undefined),
};
/** Yahoo sort fields, read back off the quote, for sorting rows that were filtered here. */
const SORT_GETTERS: Record<string, (q: Quote) => number | undefined> = {
  ...LOCAL_FIELDS,
  intradaymarketcap: (q) => q.marketCap,
  fundnetassets: (q) => q.netAssets,
  intradayprice: (q) => q.price,
  percentchange: (q) => q.changePercent,
  dayvolume: (q) => q.volume,
  avgdailyvol3m: (q) => q.avgVolume,
  'peratio.lasttwelvemonths': (q) => q.pe,
  'pricebookratio.quarterly': (q) => q.priceToBook,
  forward_dividend_yield: (q) => q.dividendYield,
  fiftytwowkpercentchange: (q) => q.fiftyTwoWeekChangePercent,
};
/**
 * Rows scanned when a local field is in play: the largest by market cap (or net assets), where analyst
 * estimates live. Yahoo stops paging at 10,000; 5,000 keeps a cold scan to two rounds of requests.
 */
const SCAN_MAX = 5000;
const SCAN_PAGE = 250;

function yahooCond(f: ScreenerFilter): any | undefined {
  if (f.op === 'in' && Array.isArray(f.value)) {
    if (!f.value.length) return undefined;
    return { operator: 'or', operands: f.value.map((v) => ({ operator: 'eq', operands: [f.field, v] })) };
  }
  if (f.op === 'btwn' && Array.isArray(f.value)) return { operator: 'btwn', operands: [f.field, f.value[0], f.value[1]] };
  return { operator: f.op, operands: [f.field, f.value] };
}

function localMatch(f: ScreenerFilter, q: Quote): boolean {
  const v = LOCAL_FIELDS[f.field](q);
  if (v === undefined) return false;
  const x = Array.isArray(f.value) ? f.value.map(Number) : [Number(f.value)];
  switch (f.op) {
    case 'gt': return v > x[0];
    case 'gte': return v >= x[0];
    case 'lt': return v < x[0];
    case 'lte': return v <= x[0];
    case 'eq': return v === x[0];
    case 'btwn': return v >= Math.min(x[0], x[1]) && v <= Math.max(x[0], x[1]);
    case 'in': return x.includes(v);
  }
  return false;
}

async function screenPage(body: object): Promise<ScreenerResponse> {
  return cached(`screen:${JSON.stringify(body)}`, 20_000, async () => {
    const j = await yahoo.request('/v1/finance/screener', {
      params: { formatted: false, lang: 'en-US', region: 'US' },
      body,
    });
    if (j?.finance?.error) throw new YahooError(j.finance.error.description ?? 'Screener error', 400);
    const r = j?.finance?.result?.[0];
    return { total: r?.total ?? 0, quotes: (r?.quotes ?? []).map(normQuote) };
  });
}

/** Up to SCAN_MAX rows of a query, largest first, plus how many Yahoo matched in all. */
async function scanAll(quoteType: string, query: any): Promise<ScreenerResponse> {
  const sortField = quoteType === 'ETF' || quoteType === 'MUTUALFUND' ? 'fundnetassets' : 'intradaymarketcap';
  const page = (offset: number) => screenPage({ size: SCAN_PAGE, offset, sortField, sortType: 'DESC', quoteType, query, userId: '', userIdType: 'guid' });
  const first = await page(0);
  const offsets: number[] = [];
  for (let o = SCAN_PAGE; o < Math.min(first.total, SCAN_MAX); o += SCAN_PAGE) offsets.push(o);
  const rest = await Promise.all(offsets.map(page));
  const seen = new Set<string>();
  const quotes = [first, ...rest].flatMap((r) => r.quotes).filter((q) => !seen.has(q.symbol) && seen.add(q.symbol));
  return { total: first.total, quotes };
}

export async function runScreener(req: ScreenerRequest): Promise<ScreenerResponse> {
  if (!req || typeof req !== 'object') throw new YahooError('Invalid screener request', 400);
  const quoteType = typeof req.quoteType === 'string' ? req.quoteType : 'EQUITY';
  const scope: any[] = [];
  const region = (typeof req.region === 'string' ? req.region : 'us').toLowerCase();
  if (region !== 'any' && quoteType !== 'CRYPTOCURRENCY') scope.push({ operator: 'eq', operands: ['region', region] });
  if (quoteType === 'CRYPTOCURRENCY') scope.push({ operator: 'eq', operands: ['exchange', 'CCC'] });
  const filters = (Array.isArray(req.filters) ? req.filters : []).filter(
    (f): f is ScreenerFilter => !!f && typeof f === 'object' && typeof f.field === 'string' && typeof f.op === 'string',
  );
  const local = filters.filter((f) => f.field in LOCAL_FIELDS);
  const conds = filters.filter((f) => !(f.field in LOCAL_FIELDS)).map(yahooCond).filter(Boolean);
  const or = req.logic === 'or';
  // "Match any" ORs the user's filters together; the region and asset scope above still apply to every row.
  const queryOf = (cs: any[]) => {
    const ops = [...scope, ...(or && cs.length > 1 ? [{ operator: 'or', operands: cs }] : cs)];
    if (!ops.length) return { operator: 'gt', operands: ['intradayprice', 0] };
    return ops.length === 1 ? ops[0] : { operator: 'and', operands: ops };
  };
  const sortField = typeof req.sortField === 'string' ? req.sortField : 'intradaymarketcap';
  const sortType = req.sortType === 'ASC' ? 'ASC' : 'DESC';
  const size = Math.min(Math.max(Number(req.size) || 100, 1), 250);
  const offset = Math.max(Number(req.offset) || 0, 0);

  if (!local.length && !(sortField in LOCAL_FIELDS)) {
    return screenPage({ size, offset, sortField, sortType, quoteType, query: queryOf(conds), userId: '', userIdType: 'guid' });
  }

  // A local field is involved: scan the largest matches of Yahoo's part of the query, then filter and sort here.
  const key = `scan:${JSON.stringify({ quoteType, region, conds, local, or, sortField, sortType })}`;
  const all = await cached(key, 60_000, async () => {
    let total: number, rows: ScreenerResponse['quotes'];
    if (!or || (!conds.length && !local.length)) {
      const r = await scanAll(quoteType, queryOf(conds));
      total = r.total;
      rows = local.length ? r.quotes.filter((q) => local.every((f) => localMatch(f, q))) : r.quotes;
    } else {
      // Match any: rows Yahoo matched on its filters, plus scope rows matching a local filter.
      const [a, b] = await Promise.all([
        conds.length ? scanAll(quoteType, queryOf(conds)) : undefined,
        local.length ? scanAll(quoteType, queryOf([])) : undefined,
      ]);
      total = Math.max(a?.total ?? 0, b?.total ?? 0);
      const seen = new Set<string>();
      rows = [...(a?.quotes ?? []), ...(b?.quotes ?? []).filter((q) => local.some((f) => localMatch(f, q)))].filter(
        (q) => !seen.has(q.symbol) && seen.add(q.symbol),
      );
    }
    const get = SORT_GETTERS[sortField];
    if (get) {
      const dir = sortType === 'ASC' ? 1 : -1;
      // Missing values sink to the bottom whichever way the list is sorted.
      rows.sort((x, y) => {
        const vx = get(x),
          vy = get(y);
        if (vx === undefined || vy === undefined) return vx === vy ? 0 : vx === undefined ? 1 : -1;
        return (vx - vy) * dir;
      });
    }
    return { total: rows.length, quotes: rows, ...(total > SCAN_MAX ? { scanLimit: SCAN_MAX } : {}) };
  }, 300_000);
  return { ...all, quotes: all.quotes.slice(offset, offset + size) };
}

export const SECTORS = [
  'Technology',
  'Financial Services',
  'Healthcare',
  'Consumer Cyclical',
  'Communication Services',
  'Industrials',
  'Consumer Defensive',
  'Energy',
  'Basic Materials',
  'Real Estate',
  'Utilities',
];

export async function getHeatmap(perSector = 60, region = 'us'): Promise<HeatmapItem[]> {
  return cached(`heatmap:${perSector}:${region}`, 30_000, async () => {
    let succeeded = 0;
    let lastErr: unknown;
    const lists = await Promise.all(
      SECTORS.map(async (sector) => {
        try {
          const r = await runScreener({
            region,
            filters: [
              { field: 'sector', op: 'eq', value: sector },
              { field: 'intradaymarketcap', op: 'gt', value: 2e9 },
              ...(region === 'us' ? [{ field: 'exchange', op: 'in' as const, value: ['NMS', 'NYQ', 'NGM', 'NCM', 'ASE', 'BTS', 'PCX'] }] : []),
            ],
            sortField: 'intradaymarketcap',
            sortType: 'DESC',
            size: perSector,
          });
          succeeded++;
          return r.quotes.map((q) => ({
            symbol: q.symbol,
            name: q.shortName ?? q.name,
            sector,
            marketCap: q.marketCap ?? 0,
            changePercent: q.changePercent,
            price: q.price,
          }));
        } catch (e) {
          lastErr = e;
          return [];
        }
      }),
    );
    if (!succeeded && lastErr) throw lastErr;
    return lists.flat().filter((x) => x.marketCap > 0);
  }, 600_000);
}

// ---------------------------------------------------------------- calendars
const CAL_FIELDS: Record<string, { entity: string; fields: string[]; sort: string; regionFilter?: boolean }> = {
  earnings: {
    entity: 'sp_earnings',
    fields: [
      'ticker',
      'companyshortname',
      'eventname',
      'startdatetime',
      'startdatetimetype',
      'epsestimate',
      'epsactual',
      'epssurprisepct',
      'intradaymarketcap',
    ],
    sort: 'intradaymarketcap',
    regionFilter: true,
  },
  economic: {
    entity: 'economic_event',
    fields: [
      'econ_release',
      'country_code',
      'startdatetime',
      'period',
      'after_release_actual',
      'consensus_estimate',
      'prior_release_actual',
      'originally_reported_actual',
    ],
    sort: 'startdatetime',
  },
  ipo: {
    entity: 'ipo_info',
    fields: [
      'ticker',
      'companyshortname',
      'exchange_short_name',
      'filingdate',
      'startdatetime',
      'amendeddate',
      'pricefrom',
      'priceto',
      'offerprice',
      'currencyname',
      'shares',
      'dealtype',
    ],
    sort: 'startdatetime',
  },
  splits: {
    entity: 'splits',
    fields: ['ticker', 'companyshortname', 'startdatetime', 'optionable', 'old_share_worth', 'share_worth'],
    sort: 'startdatetime',
  },
};

export async function getCalendar(
  type: string,
  from: string,
  to: string,
  offset = 0,
  size = 100,
  region = 'us',
): Promise<CalendarResponse> {
  const def = CAL_FIELDS[type];
  if (!def) throw new YahooError('Unknown calendar', 404);
  return cached(`cal:${type}:${from}:${to}:${offset}:${size}:${region}`, 300_000, async () => {
    const operands: any[] = [
      { operator: 'gte', operands: ['startdatetime', from] },
      { operator: 'lt', operands: ['startdatetime', to] },
    ];
    if (def.regionFilter && region !== 'any') operands.push({ operator: 'eq', operands: ['region', region] });
    const j = await yahoo.request('/v1/finance/visualization', {
      params: { lang: 'en-US', region: 'US' },
      body: {
        offset,
        size: Math.min(size, 250),
        sortField: def.sort,
        sortType: def.sort === 'startdatetime' ? 'ASC' : 'DESC',
        entityIdType: def.entity,
        includeFields: def.fields,
        query: { operator: 'and', operands },
      },
    });
    const res = j?.finance?.result?.[0];
    const doc = res?.documents?.[0];
    const columns = doc?.columns ?? [];
    const rows = (doc?.rows ?? []).map((row: any[]) =>
      Object.fromEntries(columns.map((c: any, i: number) => [c.id, row[i] ?? null])),
    );
    return { columns, rows, total: res?.total ?? rows.length };
  }, 1_800_000);
}
