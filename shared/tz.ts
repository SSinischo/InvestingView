// Timezone helpers shared by the server and the client.
const offsetCache = new Map<string, number>();
const fmtCache = new Map<string, Intl.DateTimeFormat>();

/** Offset (seconds) of IANA zone `tz` from UTC at UTC time `t` (seconds). DST-aware, cached per half-hour. */
export function tzOffset(t: number, tz: string | undefined): number {
  if (!Number.isFinite(t) || !tz || tz === 'UTC' || tz === 'Etc/UTC') return 0;
  const key = `${tz}|${Math.floor(t / 1800)}`;
  const hit = offsetCache.get(key);
  if (hit !== undefined) return hit;
  let f = fmtCache.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    } catch {
      return 0;
    }
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(t * 1000)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) / 1000;
  const off = Math.round((asUtc - t) / 60) * 60;
  if (offsetCache.size > 50000) offsetCache.clear();
  offsetCache.set(key, off);
  return off;
}

/** 00:00 UTC of the exchange-local calendar date containing `t`. */
export function localDateUtc(t: number, tz: string | undefined, fallbackOffset = 0): number {
  const off = tz ? tzOffset(t, tz) : fallbackOffset;
  return Math.floor((t + off) / 86400) * 86400;
}
