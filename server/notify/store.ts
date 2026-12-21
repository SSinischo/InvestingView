// Where the notification checker reads users and records what it sent: this server's SQLite (db.ts) or
// Amplify's Postgres, read as service_role (amplify.ts).
import type { NotifyEvent, NotifyLogEntry } from '../../shared/notify.ts';
import type { PushSubscriptionRecord } from '../../shared/types.ts';

/** A user with at least one device, and the synced state the checks read (notify, watchlists, alerts, settings). */
export interface NotifyUserRow {
  owner: string;
  state: Record<string, unknown>;
  subs: PushSubscriptionRecord[];
}

export interface NotifyDb {
  users(): Promise<NotifyUserRow[]>;
  getRuntime(key: string): Promise<unknown>;
  setRuntime(key: string, value: unknown): Promise<void>;
  /** Adds events not sent before (by key) and returns the keys it added. */
  insertEvents(owner: string, events: NotifyEvent[]): Promise<Set<string>>;
  markPushed(owner: string, keys: string[]): Promise<void>;
  /** Events since `since` (ms), optionally of one kind or only those pushed. */
  countSince(owner: string, since: number, opts?: { kind?: string; pushed?: boolean }): Promise<number>;
  removeSubscription(owner: string, endpoint: string): Promise<void>;
}

/** The state keys the checks read. */
export const STATE_KEYS = ['notify', 'watchlists', 'alerts', 'settings'];

export type { NotifyLogEntry };
