// A second source for US stock prices outside regular hours: CNBC's chart bars (free and unofficial, like Yahoo's).
// They are only used to check Yahoo's bars against (see extBars.ts), so whenever CNBC is down, slow or doesn't know a
// symbol, charts simply go without that check.
import { cached } from './cache.ts';
import { nightBefore } from '../shared/tz.ts';
import type { RangeBars } from './extBars.ts';

const HALF_HOUR = 1800;
const DAY = 86400;
/** One request serves at most about 99 days of half-hour bars. */
const BLOCK = 90 * DAY;
/** Not all of CNBC's servers have the whole past, and another start time may get an answer from another one. */
const TRIES = 8;
/** How long to make do with an incomplete answer. At times few of the complete servers can be reached. */
const RETRY_MS = 10 * 60_000;
/** Charts wait this long at most. A slower answer is still kept for the next time. */
const WAIT_MS = 1000;
const TIMEOUT_MS = 10_000;
/** After a failure CNBC is left alone for a while, so an outage doesn't slow every chart down. */
const PAUSE_MS = 5 * 60_000;
let pausedUntil = 0;

const newYork = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short', timeStyle: 'medium' });
const stamp = (t: number) => newYork.format(t * 1000).replace(/\D/g, '');

/** CNBC's bars from `from` to `to`, or null for a ticker it doesn't know. */
async function fetchBars(symbol: string, from: number, to: number): Promise<RangeBars | null> {
  const asked = Date.now();
  if (asked < pausedUntil) throw new Error('CNBC paused');
  try {
    const url = `https://ts-api.cnbc.com/harmony/app/bars/${encodeURIComponent(symbol.replace('-', '.'))}/30M/${stamp(from)}/${stamp(to)}/adjusted/EST5EDT.json`;
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j: any = await res.json();
    if (!j?.barData) return null;
    const out: RangeBars = { t: [], h: [], l: [], step: HALF_HOUR };
    for (const b of j.barData.priceBars ?? []) {
      const t = b.tradeTimeinMills / 1000;
      const h = Number(b.high);
      const l = Number(b.low);
      if (!(t > (out.t.at(-1) ?? 0)) || !(l > 0) || !(h >= l)) continue;
      out.t.push(t);
      out.h.push(h);
      out.l.push(l);
    }
    return out;
  } catch (e: any) {
    // A server that was put to sleep meanwhile finds its request broken off, which says nothing about CNBC.
    if (Date.now() >= pausedUntil && Date.now() - asked < 2 * TIMEOUT_MS) {
      pausedUntil = Date.now() + PAUSE_MS;
      console.warn(`[cnbc] not checking prices for ${PAUSE_MS / 60_000} minutes: ${e.message}`);
    }
    throw e;
  }
}

/** Whether a good part of the bars is missing. (One server lacks two weeks of 2026, which isn't worth asking again for.) */
const hasHole = (t: number[], from: number, to: number) => [...t, to].some((x, i) => x - (t[i - 1] ?? from) > 21 * DAY);

/**
 * The same for a stretch in the past, asked for again while there is a hole in the answer. Bars are counted from the
 * start time, so that moves by whole half hours to keep them on the clock like Yahoo's.
 */
async function fetchPast(symbol: string, from: number, to: number): Promise<RangeBars | null> {
  let best = await fetchBars(symbol, from, to);
  for (let i = 1; best && i < TRIES && hasHole(best.t, from, to); i++) {
    const again = await fetchBars(symbol, from - i * HALF_HOUR, to);
    if (again && again.t.length > best.t.length) best = again;
  }
  return best;
}

/**
 * The price range of each half hour from `from` to `to` (epoch seconds) for a US stock or ETF: as much of it as CNBC
 * knows and gets here in time, or null for none.
 */
export async function halfHourRanges(symbol: string, from: number, to: number): Promise<RangeBars | null> {
  const now = Date.now() / 1000;
  const blocks: Promise<RangeBars | null>[] = [];
  for (let start = nightBefore(from, BLOCK); start < Math.min(to, now); start += BLOCK) {
    const end = start + BLOCK;
    const block =
      end < now
        ? cached(`cnbc:${symbol}:${start}`, (b) => (b && hasHole(b.t, start, end) ? RETRY_MS : DAY * 1000), () => fetchPast(symbol, start, end))
        : cached(`cnbc:${symbol}:${start}:now`, PAUSE_MS, () => fetchBars(symbol, start, now));
    blocks.push(block.catch(() => null));
  }
  const late = new Promise<null>((resolve) => setTimeout(resolve, WAIT_MS, null));
  const out: RangeBars = { t: [], h: [], l: [], step: HALF_HOUR };
  for (const b of await Promise.all(blocks.map((b) => Promise.race([b, late])))) {
    // Blocks may overlap by a day.
    const skip = b ? b.t.findIndex((t) => t > (out.t.at(-1) ?? 0)) : -1;
    if (!b || skip < 0) continue;
    for (const k of ['t', 'h', 'l'] as const) for (let i = skip; i < b[k].length; i++) out[k].push(b[k][i]);
  }
  return out.t.length ? out : null;
}
