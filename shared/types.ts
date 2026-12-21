// Types shared by the server and the client.

export type MarketState = 'PRE' | 'PREPRE' | 'REGULAR' | 'POST' | 'POSTPOST' | 'CLOSED' | string;

/** A browser's push subscription (PushSubscription.toJSON()), flattened for storage. */
export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface Quote {
  symbol: string;
  name: string;
  shortName?: string;
  type: string; // EQUITY, ETF, INDEX, CRYPTOCURRENCY, CURRENCY, FUTURE, MUTUALFUND, OPTION
  exchange: string;
  exchangeName: string;
  currency: string;
  price: number;
  change: number;
  changePercent: number;
  prevClose?: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
  avgVolume?: number;
  avgVolume10d?: number;
  bid?: number;
  ask?: number;
  bidSize?: number;
  askSize?: number;
  marketCap?: number;
  pe?: number;
  forwardPe?: number;
  eps?: number;
  epsForward?: number;
  dividendYield?: number;
  dividendRate?: number;
  dividendDate?: number;
  sharesOutstanding?: number;
  bookValue?: number;
  priceToBook?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  fiftyTwoWeekChangePercent?: number;
  fiftyDayAverage?: number;
  twoHundredDayAverage?: number;
  marketState?: MarketState;
  preMarketPrice?: number;
  preMarketChange?: number;
  preMarketChangePercent?: number;
  postMarketPrice?: number;
  postMarketChange?: number;
  postMarketChangePercent?: number;
  /** When the pre-market and post-market (or overnight) prices traded, ms. */
  preMarketTime?: number;
  postMarketTime?: number;
  time?: number; // ms
  /** Next earnings date when Yahoo has one (else the latest report), ms. */
  earningsTimestamp?: number;
  /** End of the window when the next date is only known as a range, ms. */
  earningsTimestampEnd?: number;
  /** The next earnings date is Yahoo's estimate, not confirmed by the company. */
  earningsEstimate?: boolean;
  analystRating?: string;
  timezone?: string;
  timezoneShort?: string;
  gmtOffset?: number; // ms
  delay?: number; // minutes
  priceHint?: number;
  firstTradeDate?: number; // ms
  // Funds (screener rows)
  netAssets?: number;
  ytdReturn?: number; // %
  threeMonthReturn?: number; // %
  expenseRatio?: number; // %
  // Option contracts
  underlying?: string;
  strike?: number;
  optionType?: 'call' | 'put';
  expireDate?: number; // ms (00:00 UTC of the expiry date)
  openInterest?: number;
}

/** Streaming tick (subset of quote fields). */
export interface Tick {
  s: string; // symbol
  p: number; // price
  t: number; // ms
  c?: number; // change
  cp?: number; // change percent
  v?: number; // day volume
  h?: number;
  l?: number;
  o?: number;
  pc?: number; // previous close
  b?: number;
  a?: number;
  bs?: number;
  as?: number;
  ls?: number; // last size
  mh?: number; // 0 pre, 1 regular, 2 post, 3 extended
}

export interface HistoryResponse {
  symbol: string;
  interval: string;
  currency?: string;
  timezone?: string;
  gmtOffset?: number;
  priceHint?: number;
  t: number[]; // seconds UTC
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
  dividends: { t: number; amount: number }[];
  splits: { t: number; ratio: string }[];
  /** true when the provider has no older data for this interval */
  noOlder?: boolean;
  earliest?: number; // earliest seconds the provider allows for this interval
  sessions?: { pre?: [number, number]; regular?: [number, number]; post?: [number, number] };
}

export interface SearchResult {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
  sector?: string;
  industry?: string;
}

export interface NewsItem {
  id: string;
  title: string;
  publisher: string;
  link: string;
  time: number; // ms
  thumbnail?: string;
  symbols?: string[];
}

export interface ScreenerFilter {
  field: string;
  op: 'gt' | 'lt' | 'gte' | 'lte' | 'eq' | 'btwn' | 'in';
  value: number | string | (number | string)[];
}

export interface ScreenerRequest {
  quoteType?: 'EQUITY' | 'ETF' | 'MUTUALFUND' | 'CRYPTOCURRENCY' | 'INDEX' | 'FUTURE';
  region?: string;
  filters: ScreenerFilter[];
  /** How the filters combine: all must match (default) or any one. Region always applies. */
  logic?: 'and' | 'or';
  sortField?: string;
  sortType?: 'ASC' | 'DESC';
  offset?: number;
  size?: number;
}

export interface ScreenerResponse {
  total: number;
  /** Set when a filter or sort Yahoo can't do (e.g. forward P/E) was applied to only this many of the largest matches. */
  scanLimit?: number;
  quotes: (Quote & Record<string, unknown>)[];
}

export interface HeatmapItem {
  symbol: string;
  name: string;
  sector: string;
  industry?: string;
  marketCap: number;
  changePercent: number;
  price: number;
}

export interface CalendarResponse {
  columns: { id: string; label: string; type: string }[];
  rows: Record<string, string | number | null>[];
  total: number;
}

/** One option contract in a chain. */
export interface OptionContract {
  symbol: string;
  type: 'call' | 'put';
  strike: number;
  /** Expiration date: 00:00 UTC of the expiry day, in seconds. */
  expiration: number;
  last?: number;
  change?: number;
  changePct?: number;
  bid?: number;
  ask?: number;
  volume?: number;
  oi?: number;
  /** The feed's implied volatility (0.25 = 25%). */
  iv?: number;
  itm?: boolean;
  lastTrade?: number; // ms
}

export interface OptionChain {
  expiration: number;
  calls: OptionContract[];
  puts: OptionContract[];
}

export interface OptionsResponse {
  underlying?: Quote;
  /** Every listed expiration (seconds). */
  expirations: number[];
  chains: OptionChain[];
  /** Risk-free rate (13-week T-bill) and the underlying's dividend yield, both as decimals. */
  rate: number;
  divYield: number;
}

export interface ExpirySummary {
  expiration: number;
  atmStrike?: number;
  atmIv?: number;
  straddle?: number;
  callVolume: number;
  putVolume: number;
  callOI: number;
  putOI: number;
  maxPain?: number;
  contracts: number;
}

export interface OptionsOverview {
  underlying?: Quote;
  rate: number;
  divYield: number;
  expirations: ExpirySummary[];
}
