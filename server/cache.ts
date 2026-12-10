import { LRUCache } from 'lru-cache';

const store = new LRUCache<string, { value: unknown; expires: number }>({ max: 5000 });
const inflight = new Map<string, Promise<unknown>>();

/**
 * Memoize an async producer by key for `ttlMs`, de-duplicating concurrent calls.
 * If a refresh fails and a stale value exists, the stale value is served.
 */
export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.expires > Date.now()) return hit.value as T;
  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;
  const p = fn()
    .then((value) => {
      store.set(key, { value, expires: Date.now() + ttlMs });
      return value;
    })
    .catch((err) => {
      if (hit) return hit.value as T;
      throw err;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
