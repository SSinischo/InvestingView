import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Live sources the browser can connect to directly, without the StonksView server. */
export type FeedId = 'finnhub' | 'coinbase' | 'kraken' | 'yahoo';

/**
 * - auto: use this server's stream (/ws) when it is available, else connect to the sources from the browser
 *   (hosts without WebSockets, such as Amplify);
 * - browser: always connect to the sources from the browser;
 * - server: only use the server's stream, refreshing over REST when it is unavailable.
 */
export type StreamMode = 'auto' | 'browser' | 'server';

export interface FeedSettings {
  mode: StreamMode;
  enabled: Record<FeedId, boolean>;
  /** The user's own Finnhub API key. Kept on this device only: this store is not synced to the account. */
  finnhubKey: string;
  set: (patch: Partial<Omit<FeedSettings, 'set' | 'enabled'>>) => void;
  toggle: (id: FeedId, on: boolean) => void;
}

export const useFeedSettings = create<FeedSettings>()(
  persist(
    (set) => ({
      mode: 'auto',
      enabled: { finnhub: false, coinbase: true, kraken: false, yahoo: true },
      finnhubKey: '',
      set: (patch) => set(patch),
      toggle: (id, on) => set((s) => ({ enabled: { ...s.enabled, [id]: on } })),
    }),
    { name: 'sv-feeds', version: 1 },
  ),
);
