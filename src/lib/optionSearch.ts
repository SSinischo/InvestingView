// Free-text option lookup for the symbol search: "AAPL 300c", "aapl dec 18 300 put", "SPY 12/19 600P",
// "TSLA calls", OCC (AAPL261218C00300000) and TradingView (AAPL261218C300) spellings.
import type { SearchResult } from '../../shared/types';
import { daysTo, fromTradingViewOption, parseOcc, type OptionKind } from '../../shared/options';
import { fetchOptions } from './api';
import { symbolName } from './symbols';

export interface OptionQuery {
  underlying: string;
  type?: OptionKind;
  strike?: number;
  /** Requested expiry as month/day (and optional year). */
  month?: number;
  day?: number;
  year?: number;
  /** An exact contract symbol was typed. */
  exact?: string;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/** Parse an option query, or null when the text doesn't look like one. `force` treats a bare ticker as one. */
export function parseOptionQuery(text: string, force = false): OptionQuery | null {
  const t = text.trim();
  const compact = t.toUpperCase().replace(/\s+/g, '');
  // A full OCC symbol wins; otherwise try TradingView's unpadded strike (AAPL261218C300).
  const exact = parseOcc(compact) ? compact : fromTradingViewOption(compact);
  const occ = exact ? parseOcc(exact) : null;
  if (occ) {
    const d = new Date(occ.expiry * 1000);
    return { underlying: occ.underlying, type: occ.type, strike: occ.strike, month: d.getUTCMonth() + 1, day: d.getUTCDate(), year: d.getUTCFullYear(), exact: exact! };
  }
  const tokens = t.split(/[\s,]+/).filter(Boolean);
  if (!tokens.length || !/^\^?[A-Za-z][A-Za-z0-9.\-]{0,9}$/.test(tokens[0])) return null;
  const q: OptionQuery = { underlying: tokens[0].toUpperCase() };
  let intent = false;
  for (let i = 1; i < tokens.length; i++) {
    const w = tokens[i].toLowerCase();
    let m: RegExpExecArray | null;
    if (/^(options?|chain)$/.test(w)) intent = true;
    else if (/^(c|calls?)$/.test(w)) (q.type = 'call'), (intent = true);
    else if (/^(p|puts?)$/.test(w)) (q.type = 'put'), (intent = true);
    else if ((m = /^\$?(\d+(?:\.\d+)?)([cp])$/.exec(w))) {
      q.strike = +m[1];
      q.type = m[2] === 'c' ? 'call' : 'put';
      intent = true;
    } else if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(w))) {
      q.month = +m[1];
      q.day = +m[2];
      if (m[3]) q.year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
      intent = true;
    } else if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(w))) {
      q.year = +m[1];
      q.month = +m[2];
      q.day = +m[3];
      intent = true;
    } else if (MONTH_MAP[w] !== undefined) {
      q.month = MONTH_MAP[w];
      const next = tokens[i + 1];
      if (next && /^\d{1,2}$/.test(next) && +next >= 1 && +next <= 31) {
        q.day = +next;
        i++;
      }
      const yr = tokens[i + 1];
      if (yr) {
        const curYY = new Date().getUTCFullYear() % 100;
        const is4DigitYear = /^\d{4}$/.test(yr) && +yr >= 2020 && +yr <= 2040;
        const hasLaterStrike = tokens.slice(i + 2).some((tok) => /^\$?\d+(?:\.\d+)?[cp]?$/i.test(tok));
        const is2DigitYear = /^\d{2}$/.test(yr) && +yr >= curYY - 1 && +yr <= curYY + 5 && (q.strike !== undefined || hasLaterStrike);
        if (is4DigitYear || is2DigitYear) {
          q.year = yr.length === 2 ? 2000 + +yr : +yr;
          i++;
        }
      }
      intent = true;
    } else if ((m = /^\$?(\d+(?:\.\d+)?)$/.exec(w))) {
      q.strike = +m[1];
      intent = true;
    } else return null;
  }
  return intent || force ? q : null;
}

const result = (symbol: string): SearchResult => ({ symbol, name: symbolName(symbol) ?? symbol, exchange: 'OPRA', type: 'OPTION' });

/** Contracts matching a parsed query, nearest strikes and expirations first. */
export async function resolveOptionQuery(q: OptionQuery, limit = 24): Promise<SearchResult[]> {
  if (q.exact) return [result(q.exact)];
  const base = await fetchOptions(q.underlying);
  const spot = base.underlying?.price ?? 0;
  let exps = base.expirations;
  if (q.month) {
    // Target date: the next such month/day (this year or next) unless a year was given; then the closest expirations.
    const now = new Date();
    let year = q.year ?? now.getUTCFullYear();
    let target = Date.UTC(year, q.month - 1, q.day ?? 15) / 1000;
    if (!q.year && target < Date.now() / 1000 - 86400 * (q.day ? 1 : 20)) target = Date.UTC(++year, q.month - 1, q.day ?? 15) / 1000;
    const t = new Date(target * 1000);
    const exact = q.day
      ? exps.filter((e) => e === target)
      : exps.filter((e) => new Date(e * 1000).getUTCMonth() === t.getUTCMonth() && new Date(e * 1000).getUTCFullYear() === t.getUTCFullYear());
    exps = exact.length ? exact : [...exps].sort((a, b) => Math.abs(a - target) - Math.abs(b - target)).slice(0, q.day ? 2 : 4).sort((a, b) => a - b);
  }
  // Without a date: the next few expirations (skip ones expiring today when later ones exist).
  const dates = (q.month ? exps : exps.filter((e) => daysTo(e) >= 1).concat(exps)).filter((v, i, a) => a.indexOf(v) === i).slice(0, q.month ? 3 : q.strike ? 4 : 2);
  if (!dates.length) return [];
  const res = await fetchOptions(q.underlying, dates);
  const out: { sym: string; score: number }[] = [];
  res.chains.forEach((ch, ei) => {
    for (const c of [...(q.type !== 'put' ? ch.calls : []), ...(q.type !== 'call' ? ch.puts : [])]) {
      const target = q.strike ?? spot;
      const absDist = Math.abs(c.strike - target);
      const dist = absDist / (target || 1);
      if (q.strike !== undefined && absDist > Math.max(target * 0.05, 1)) continue;
      out.push({ sym: c.symbol, score: ei * 0.02 + dist + (c.type === 'put' ? 0.0001 : 0) });
    }
  });
  return out
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((x) => result(x.sym));
}
