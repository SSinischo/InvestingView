import type {
  CalendarResponse,
  HeatmapItem,
  HistoryResponse,
  NewsItem,
  OptionsOverview,
  OptionsResponse,
  Quote,
  ScreenerRequest,
  ScreenerResponse,
  SearchResult,
} from '../../shared/types';

export const TOKEN_KEY = 'sv-token';

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** Aborts when either does (AbortSignal.any is missing before Safari 17.4, which would drop the timeout). */
function anySignal(a: AbortSignal, b: AbortSignal): AbortSignal {
  if ('any' in AbortSignal) return AbortSignal.any([a, b]);
  const ctl = new AbortController();
  const abort = () => ctl.abort();
  if (a.aborted || b.aborted) abort();
  a.addEventListener('abort', abort, { once: true });
  b.addEventListener('abort', abort, { once: true });
  return ctl.signal;
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;
  const { json, timeoutMs = 15_000, ...rest } = init;
  if (json !== undefined) {
    headers['content-type'] = 'application/json';
    rest.body = JSON.stringify(json);
  }
  // Prevent hung mobile network requests from stalling polling/sync indefinitely.
  const timeoutSignal = timeoutMs > 0 && typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(timeoutMs) : undefined;
  const signal = rest.signal && timeoutSignal ? anySignal(rest.signal, timeoutSignal) : (rest.signal ?? timeoutSignal);
  const res = await fetch(`/api${path}`, { ...rest, headers, signal });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      msg = (await res.json()).error ?? msg;
    } catch {
      /* not json */
    }
    throw new ApiError(msg, res.status);
  }
  return res.json() as Promise<T>;
}

const q = (params: Record<string, string | number | boolean | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') s.set(k, String(v));
  return s.toString();
};

export const fetchQuotes = (symbols: string[], init: { signal?: AbortSignal; timeoutMs?: number } = {}) =>
  symbols.length ? api<Quote[]>(`/quote?${q({ symbols: symbols.join(',') })}`, init) : Promise.resolve([]);

export const fetchHistory = (p: { symbol: string; interval: string; period1?: number; period2?: number; prepost?: boolean }) =>
  api<HistoryResponse>(`/history?${q(p)}`);

export const searchSymbols = (query: string, count = 20) =>
  api<{ quotes: SearchResult[] }>(`/search?${q({ q: query, count })}`).then((r) => r.quotes);

/** `sessionLen`: seconds of regular trading in the last day shown (shorter on half days). */
export type SparkData = Record<string, { t: number[]; c: number[]; prevClose?: number; sessionLen?: number }>;
export const fetchSpark = (symbols: string[], range = '1d', interval = '5m') =>
  api<SparkData>(`/spark?${q({ symbols: symbols.join(','), range, interval })}`);

export const fetchSummary = (symbol: string, modules?: string[]) =>
  api<any>(`/summary/${encodeURIComponent(symbol)}?${q({ modules: modules?.join(',') })}`);

export interface Statement {
  dates: string[];
  rows: { key: string; values: (number | null)[] }[];
}
export type Financials = Record<'annual' | 'quarterly', Record<'income' | 'balance' | 'cashflow', Statement>>;
export const fetchFinancials = (symbol: string) => api<Financials>(`/financials/${encodeURIComponent(symbol)}`);

/** Chains for the given expirations ('all' for every one); omit for the nearest expiration. */
export const fetchOptions = (symbol: string, dates?: number[] | 'all') =>
  api<OptionsResponse>(`/options/${encodeURIComponent(symbol)}?${q({ dates: dates === 'all' ? 'all' : dates?.join(',') })}`);

export const fetchOptionsOverview = (symbol: string) => api<OptionsOverview>(`/options/${encodeURIComponent(symbol)}/overview`);

export const fetchNews = (p: { symbols?: string[]; q?: string; count?: number; limit?: number }) =>
  api<NewsItem[]>(`/news?${q({ symbols: p.symbols?.join(','), q: p.q, count: p.count, limit: p.limit })}`);

export const fetchTrending = () => api<string[]>('/trending');
export const fetchRecommendations = (symbol: string) => api<string[]>(`/recommendations/${encodeURIComponent(symbol)}`);
export const fetchPredefined = (id: string, count = 100, offset = 0) =>
  api<ScreenerResponse>(`/screener/predefined/${id}?${q({ count, offset })}`);
export const runScreener = (req: ScreenerRequest) => api<ScreenerResponse>('/screener', { method: 'POST', json: req });
export const fetchHeatmap = (perSector = 60) => api<HeatmapItem[]>(`/heatmap?${q({ perSector })}`);
export const fetchCalendar = (type: string, from: string, to: string, offset = 0, size = 100) =>
  api<CalendarResponse>(`/calendar/${type}?${q({ from, to, offset, size })}`);

export const logoUrl = (symbol: string) => `/api/logo/${encodeURIComponent(symbol)}`;
