import { LRUCache } from 'lru-cache';

interface CacheEntry {
  value: unknown;
  expires: number;
  staleUntil: number;
}

const store = new LRUCache<string, CacheEntry>({ max: 5000 });
const inflight = new Map<string, Promise<unknown>>();

/**
 * Memoize an async producer by key for `ttlMs` (which may depend on the value), de-duplicating concurrent calls.
 * If a refresh fails and a recent stale value exists, the stale value is served until `staleUntil`.
 */
export async function cached<T>(key: string, ttlMs: number | ((value: T) => number), fn: () => Promise<T>, staleMs = 0): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expires > now) return hit.value as T;
  const pending = inflight.get(key);
  const canServeStale = !!hit && staleMs > 0 && hit.staleUntil > now;
  // Stale-while-revalidate: serve a recently expired value at once and refresh it in the background,
  // so slow upstream calls (screeners, heatmaps, calendars) never block a page load once warmed.
  if (canServeStale) {
    if (!pending) void refresh(key, ttlMs, fn, hit, staleMs).catch(() => {});
    return hit.value as T;
  }
  if (pending) return pending as Promise<T>;
  return refresh(key, ttlMs, fn, hit && hit.staleUntil > now ? hit : undefined, staleMs);
}

function refresh<T>(
  key: string,
  ttlMs: number | ((value: T) => number),
  fn: () => Promise<T>,
  hit: CacheEntry | undefined,
  staleMs: number,
): Promise<T> {
  const p = fn()
    .then((value) => {
      const now = Date.now();
      const ttl = typeof ttlMs === 'function' ? ttlMs(value) : ttlMs;
      const maxStale = staleMs > 0 ? staleMs : Math.min(300_000, Math.max(60_000, ttl * 3));
      store.set(key, { value, expires: now + ttl, staleUntil: now + ttl + maxStale });
      return value;
    })
    .catch((err) => {
      const now = Date.now();
      if (hit && hit.staleUntil > now) {
        // Back off briefly before retrying a failing upstream, capped by staleUntil so stale data never lives forever.
        const backoff = Math.min(30_000, Math.max(5_000, Math.floor(staleMs / 10)));
        store.set(key, { value: hit.value, expires: Math.min(hit.staleUntil, now + backoff), staleUntil: hit.staleUntil });
        return hit.value as T;
      }
      throw err;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p as Promise<T>;
}
