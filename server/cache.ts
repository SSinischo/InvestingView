import { LRUCache } from 'lru-cache';

const store = new LRUCache<string, { value: unknown; expires: number }>({ max: 5000 });
const inflight = new Map<string, Promise<unknown>>();

/**
 * Memoize an async producer by key for `ttlMs`, de-duplicating concurrent calls.
 * If a refresh fails and a stale value exists, the stale value is served.
 */
export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>, staleMs = 0): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expires > now) return hit.value as T;
  const pending = inflight.get(key);
  const canServeStale = !!hit && staleMs > 0 && hit.expires + staleMs > now;
  // Stale-while-revalidate: serve a recently expired value at once and refresh it in the background,
  // so slow upstream calls (screeners, heatmaps, calendars) never block a page load once warmed.
  if (canServeStale) {
    if (!pending) void refresh(key, ttlMs, fn, hit, staleMs).catch(() => {});
    return hit.value as T;
  }
  if (pending) return pending as Promise<T>;
  return refresh(key, ttlMs, fn, canServeStale ? hit : undefined, staleMs);
}

function refresh<T>(
  key: string,
  ttlMs: number,
  fn: () => Promise<T>,
  hit: { value: unknown; expires: number } | undefined,
  staleMs: number,
): Promise<T> {
  const p = fn()
    .then((value) => {
      store.set(key, { value, expires: Date.now() + ttlMs });
      return value;
    })
    .catch((err) => {
      if (hit) {
        // Back off briefly before retrying a failing upstream so we don't hammer it on every request.
        const backoff = Math.min(30_000, Math.max(5_000, Math.floor(staleMs / 10)));
        store.set(key, { value: hit.value, expires: Date.now() + backoff });
        return hit.value as T;
      }
      throw err;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p as Promise<T>;
}
