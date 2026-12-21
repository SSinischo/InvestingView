import { useMemo } from 'react';
import type { OptionChain, OptionsOverview, OptionsResponse } from '../../../shared/types';
import { addTheo, enrichContract, type EnrichedContract, type MarketEnv } from '../../../shared/options';
import { fetchOptions, fetchOptionsOverview } from '../../lib/api';
import { useAsync } from '../../hooks/common';
import { useQuote } from '../../lib/stream';

/** Chains for `dates` ('all', a list, [] for none, or undefined for the nearest), refreshed every 30 s. */
export function useChains(symbol: string, dates?: number[] | 'all') {
  const empty = Array.isArray(dates) && dates.length === 0;
  const key = empty ? 'none' : dates === 'all' ? 'all' : dates ? [...dates].sort((a, b) => a - b).join(',') : '';
  return useAsync<OptionsResponse | undefined>(
    () => (empty ? Promise.resolve(undefined) : fetchOptions(symbol, dates)),
    [symbol, key],
    empty ? undefined : 30_000,
  );
}

export function useOverview(symbol: string) {
  return useAsync<OptionsOverview>(() => fetchOptionsOverview(symbol), [symbol], 60_000);
}

/** Live spot with the rate and dividend yield from an options response. */
export function useEnv(symbol: string, meta?: { rate: number; divYield: number; underlying?: { price: number } }): MarketEnv | undefined {
  const q = useQuote(symbol);
  const irx = useQuote(meta ? undefined : '^IRX');
  const spot = q?.price || meta?.underlying?.price;
  const r = meta?.rate ?? (irx?.price && irx.price > 0 && irx.price < 25 ? irx.price / 100 : 0.04);
  const qy = meta?.divYield ?? (q?.dividendYield && q.dividendYield > 0 && q.dividendYield < 30 ? q.dividendYield / 100 : 0);
  // Round spot to limit recomputation on every tick to cent-level changes.
  const s = spot ? Math.round(spot * 100) / 100 : undefined;
  return useMemo(() => (s ? { spot: s, r, q: qy } : undefined), [s, r, qy]);
}

export interface EnrichedChain {
  expiration: number;
  calls: EnrichedContract[];
  puts: EnrichedContract[];
  strikes: number[];
}

export function enrichChain(c: OptionChain, env: MarketEnv): EnrichedChain {
  const calls = c.calls.map((x) => enrichContract(x, env));
  const puts = c.puts.map((x) => enrichContract(x, env));
  addTheo(calls, puts, env);
  const strikes = [...new Set([...calls, ...puts].map((x) => x.strike))].sort((a, b) => a - b);
  return { expiration: c.expiration, calls, puts, strikes };
}

export function useEnrichedChains(chains: OptionChain[] | undefined, env: MarketEnv | undefined): EnrichedChain[] {
  return useMemo(() => (chains && env ? chains.map((c) => enrichChain(c, env)) : []), [chains, env]);
}
