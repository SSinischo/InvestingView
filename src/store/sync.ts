import { create } from 'zustand';
import { useEffect } from 'react';
import { api, ApiError, TOKEN_KEY } from '../lib/api';
import { stream } from '../lib/stream';
import { migrateSettings, SETTINGS_VERSION, useSettings } from './settings';
import { useWatchlists } from './watchlists';
import { useAlerts } from './alerts';
import { useCharts } from './charts';
import { useDrawings } from './drawings';
import { usePaper } from './paper';
import { useScreens } from './screens';
import { useNotes } from './notes';
import { useOptions } from './options';
import { applyServerAlerts, setPushOnHere, useInbox, useNotifyPrefs } from './notify';
import { normalizeNotifyPrefs, type NotifyLogEntry } from '../../shared/notify';
import { toast } from '../components/ui';
import type { PushSubscriptionRecord } from '../../shared/types';
import { currentPushSubscription, toRecord, unsubscribePush } from '../lib/push';

// Each synced store must expose a numeric `updatedAt`.
const STORES = {
  settings: useSettings,
  watchlists: useWatchlists,
  alerts: useAlerts,
  charts: useCharts,
  drawings: useDrawings,
  paper: usePaper,
  screens: useScreens,
  notes: useNotes,
  options: useOptions,
  notify: useNotifyPrefs,
} as const;
type Key = keyof typeof STORES;

const strip = (state: object, key: Key) => {
  const plain = JSON.parse(JSON.stringify(state));
  if (key === 'drawings') {
    delete plain.past;
    delete plain.future;
  }
  if (key === 'settings') plain._v = SETTINGS_VERSION;
  return plain;
};

export interface AccountUser {
  id: number | string;
  /** Shown as "Signed in as …": the username, or the email address on Amplify. */
  username: string;
}

type RemoteState = Record<string, { value: any; updated: number }>;

/** Where accounts and synced state live. */
interface AccountBackend {
  /** 'email' accounts sign in with an email address, 'username' ones with a username. */
  idKind: 'email' | 'username';
  minPassword: number;
  status(): Promise<{ user: AccountUser | null; registrationOpen: boolean } | null>;
  signIn(id: string, password: string, register: boolean): Promise<AccountUser>;
  signOut(): Promise<void>;
  pull(): Promise<RemoteState>;
  push(key: string, value: unknown, keepalive?: boolean): Promise<void>;
  /** Stores this device's push subscription under the signed-in user (upsert). */
  savePush(sub: PushSubscriptionRecord): Promise<void>;
  deletePush(endpoint: string): Promise<void>;
  /** Authorization for this server's API calls made as the signed-in user, when api() doesn't add it itself. */
  authHeader(): Promise<string | undefined>;
  /** The notification list, newest first. */
  notifications(): Promise<NotifyLogEntry[]>;
  clearNotifications(): Promise<void>;
  /** Uploads a diagnostics report (Settings > Diagnostics) with optional screenshots as data URLs. */
  sendDiag(report: object, images: string[]): Promise<{ id: string }>;
}

/** This server's own accounts (SQLite in DATA_DIR): npm start, Docker. */
const serverBackend: AccountBackend = {
  idKind: 'username',
  minPassword: 6,
  status: () => api<{ user: AccountUser | null; registrationOpen: boolean }>('/auth/status').catch(() => null),
  async signIn(username, password, register) {
    const r = await api<{ token: string; user: AccountUser }>(`/auth/${register ? 'register' : 'login'}`, {
      method: 'POST',
      json: { username, password },
    });
    localStorage.setItem(TOKEN_KEY, r.token);
    stream.reconnect();
    return r.user;
  },
  async signOut() {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    localStorage.removeItem(TOKEN_KEY);
  },
  pull: () => api<RemoteState>('/state'),
  async push(key, value, keepalive = false) {
    await api(`/state/${key}`, { method: 'PUT', json: { value }, keepalive });
  },
  async savePush(sub) {
    await api('/push/subscription', { method: 'PUT', json: sub });
  },
  async deletePush(endpoint) {
    await api('/push/subscription', { method: 'DELETE', json: { endpoint } });
  },
  authHeader: async () => undefined,
  notifications: () => api<NotifyLogEntry[]>('/push/log?limit=200'),
  async clearNotifications() {
    await api('/push/log', { method: 'DELETE' });
  },
  sendDiag: (report, images) => api<{ id: string }>('/diag', { method: 'POST', json: { report, images }, timeoutMs: 60_000 }),
};

const AMPLIFY_URL: string = import.meta.env.AMPLIFY_BACKEND_URL ?? '';
const AMPLIFY_KEY: string = import.meta.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? '';

/** Messages for the Amplify sign-in error codes users can hit. */
const AUTH_ERRORS: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'Wrong email or password.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'An account with this email already exists. Sign in instead.',
  PASSWORD_TOO_SHORT: 'Use a password of at least 8 characters.',
  PASSWORD_TOO_LONG: 'That password is too long.',
  INVALID_EMAIL: 'Enter a valid email address.',
};
const authError = (e: { code?: string; message?: string } | null | undefined) =>
  new Error((e?.code && AUTH_ERRORS[e.code]) || e?.message || 'Something went wrong. Try again.');

let amplifyClient: Promise<any> | null = null;
/** The SDK loads only on builds with an Amplify backend. */
const amplify = () =>
  (amplifyClient ??= import('@aws-amplifygen3/backend-client-js').then(({ createClient }) => createClient(AMPLIFY_URL, AMPLIFY_KEY)));

const toUser = (u: { id: string; email?: string | null; name?: string | null }): AccountUser => ({ id: u.id, username: u.email || u.name || 'your account' });

/** Amplify's managed sign-in and Postgres (public.user_state, one row per store, owner-only by row level security). */
const amplifyBackend: AccountBackend = {
  idKind: 'email',
  minPassword: 8,
  async status() {
    const b = await amplify();
    const { data } = await b.auth.getSession();
    return { user: data?.session?.user ? toUser(data.session.user) : null, registrationOpen: true };
  },
  async signIn(email, password, register) {
    const b = await amplify();
    const { data, error } = register
      ? await b.auth.signUp.email({ email, password, name: email.split('@')[0] })
      : await b.auth.signIn.email({ email, password });
    if (error) throw authError(error);
    const user = data?.user ?? (await b.auth.getSession()).data?.session?.user;
    if (!user) throw new Error('Signed in, but no session came back. Try signing in again.');
    return toUser(user);
  },
  async signOut() {
    const b = await amplify();
    await b.auth.signOut();
  },
  async pull() {
    const b = await amplify();
    const { data, error } = await b.from('user_state').select('key, value, updated_at');
    if (error) throw new Error(error.message);
    return Object.fromEntries((data as { key: string; value: unknown; updated_at: string }[]).map((r) => [r.key, { value: r.value, updated: Date.parse(r.updated_at) }]));
  },
  async push(key, value) {
    const b = await amplify();
    const { error } = await b.from('user_state').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'owner_id,key' });
    if (error) throw new Error(error.message);
  },
  async savePush(sub) {
    const b = await amplify();
    const row = { ...sub, user_agent: navigator.userAgent.slice(0, 512), updated_at: new Date().toISOString() };
    const { error } = await b.from('push_subscriptions').upsert(row, { onConflict: 'owner_id,endpoint' });
    if (error) throw new Error(error.message);
  },
  async deletePush(endpoint) {
    const b = await amplify();
    const { error } = await b.from('push_subscriptions').delete().eq('endpoint', endpoint);
    if (error) throw new Error(error.message);
  },
  async authHeader() {
    // getSession() returns a fresh JWT (they last 15 minutes); the server reads the user's rows with it.
    const b = await amplify();
    const { data } = await b.auth.getSession();
    const token: string | undefined = data?.session?.access_token;
    return token ? `Bearer ${token}` : undefined;
  },
  async notifications() {
    const b = await amplify();
    const { data, error } = await b
      .from('push_log')
      .select('id, key, kind, title, body, url, symbol, data, pushed, created_at')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return (data as any[]).map((r) => ({ ...r, symbol: r.symbol ?? undefined, data: r.data ?? undefined, createdAt: Date.parse(r.created_at) }));
  },
  async clearNotifications() {
    const b = await amplify();
    const { error } = await b.from('push_log').delete().not('id', 'is', null);
    if (error) throw new Error(error.message);
  },
  async sendDiag(report, images) {
    const b = await amplify();
    const { data, error } = await b.from('diag_reports').insert({ report, images }).select('id').single();
    if (error) throw new Error(error.message);
    return { id: String(data.id) };
  },
};

const backend: AccountBackend = AMPLIFY_URL && AMPLIFY_KEY ? amplifyBackend : serverBackend;
export const accountIdKind = backend.idKind;
export const minPasswordLength = backend.minPassword;

interface AuthState {
  user: AccountUser | null;
  registrationOpen: boolean;
  syncing: boolean;
  lastSync?: number;
  login: (id: string, password: string, register?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  registrationOpen: false,
  syncing: false,
  login: async (id, password, register = false) => {
    const user = await backend.signIn(id.trim(), password, register);
    set({ user });
    await pullAndMerge();
    void refreshPushSubscription();
    void loadNotifications();
  },
  logout: async () => {
    // Push any pending local edits before signing out so recent changes aren't lost.
    const pending = new Set<Key>(dirty);
    for (const k of Object.keys(timers) as Key[]) pending.add(k);
    clearAllTimers();
    if (pending.size && useAuth.getState().user) {
      await Promise.allSettled([...pending].map((k) => push(k)));
    }
    dirty.clear();
    // This device stops getting the account's notifications once it's signed out.
    await disablePush().catch(() => {});
    await backend.signOut().catch(() => {});
    useInbox.setState({ items: [], loaded: false });
    set({ user: null });
  },
  refresh: async () => {
    const r = await backend.status().catch(() => null);
    if (r) {
      if (!r.user && localStorage.getItem(TOKEN_KEY)) localStorage.removeItem(TOKEN_KEY);
      set({ user: r.user, registrationOpen: r.registrationOpen });
    }
    if (r?.user) {
      await pullAndMerge();
      void refreshPushSubscription();
    }
    void loadNotifications();
  },
}));

// ------------------------------------------------------------------ push notifications

/** Subscribes this device (see lib/push.ts) and stores the subscription under the signed-in user. */
export async function savePushSubscription(sub: PushSubscriptionRecord) {
  if (!useAuth.getState().user) throw new Error('Sign in to turn on push notifications.');
  await backend.savePush(sub);
}

/** Turns push off on this device: unsubscribes the browser and deletes its stored row. */
export async function disablePush() {
  setPushOnHere(false);
  const endpoint = await unsubscribePush();
  if (endpoint && useAuth.getState().user) await backend.deletePush(endpoint);
}

/** Sends a test notification to every device of the signed-in user. */
export async function sendTestPush() {
  const auth = await backend.authHeader();
  return api<{ sent: number; removed: number; errors: string[] }>('/push/test', {
    method: 'POST',
    headers: auth ? { Authorization: auth } : undefined,
  });
}

/** Loads the notification list and applies price alerts the server fired while the app was closed. */
export async function loadNotifications(rethrow = false) {
  if (!useAuth.getState().user) return;
  try {
    const items = await backend.notifications();
    useInbox.getState().set(items);
    applyServerAlerts(items);
  } catch (e) {
    if (rethrow) throw e;
    /* the list stays as it was; tried again on the next resume */
  }
}

export async function clearNotifications() {
  await backend.clearNotifications();
  useInbox.getState().set([]);
}

/**
 * Re-saves this device's subscription after sign-in: it may be new to this account, and browsers sometimes
 * replace a subscription, which leaves the stored copy pointing at an endpoint that no longer delivers.
 */
async function refreshPushSubscription() {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const sub = await currentPushSubscription();
    if (sub && useAuth.getState().user) await backend.savePush(toRecord(sub));
  } catch {
    /* tried again at the next start */
  }
}

let applyingRemote = false;
let pullPromise: Promise<void> | null = null;
const timers: Partial<Record<Key, ReturnType<typeof setTimeout>>> = {};
const dirty = new Set<Key>();

function clearAllTimers() {
  for (const key of Object.keys(timers) as Key[]) {
    clearTimeout(timers[key]);
    delete timers[key];
  }
}

async function pullAndMerge() {
  if (pullPromise) return pullPromise;
  pullPromise = (async () => {
    useAuth.setState({ syncing: true });
    try {
      const remote = await backend.pull();
      for (const key of Object.keys(STORES) as Key[]) {
        const store = STORES[key] as any;
        const local = store.getState();
        const r = remote[key];
        const remoteAt = r?.value ? (r.value.updatedAt ?? r.updated ?? 0) : 0;
        const localAt = local.updatedAt ?? 0;
        if (r && r.value && remoteAt > localAt) {
          clearTimeout(timers[key]);
          delete timers[key];
          dirty.delete(key);
          const payload =
            key === 'settings'
              ? migrateSettings({ ...r.value }, r.value._v ?? 2)
              : key === 'notify'
                ? normalizeNotifyPrefs(r.value)
                : key === 'drawings'
                  ? { ...r.value, past: [], future: [] }
                  : { ...r.value };
          applyingRemote = true;
          try {
            store.setState(payload);
          } finally {
            applyingRemote = false;
          }
        } else if (!r || localAt > remoteAt || dirty.has(key)) {
          await push(key);
        }
      }
      useAuth.setState({ lastSync: Date.now() });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        clearAllTimers();
        dirty.clear();
        useAuth.setState({ user: null });
        return;
      }
      toast('Sync failed', String((e as Error).message), 'error');
    } finally {
      useAuth.setState({ syncing: false });
    }
  })().finally(() => {
    pullPromise = null;
  });
  return pullPromise;
}

async function push(key: Key, keepalive = false) {
  if (!useAuth.getState().user) return;
  dirty.delete(key);
  try {
    const state = STORES[key].getState();
    const payload = strip(state, key);
    // fetch(..., { keepalive: true }) fails above 64 KiB; fall back to a regular request for large stores.
    const ka = keepalive && new Blob([JSON.stringify({ value: payload })]).size < 60_000;
    await backend.push(key, payload, ka);
    useAuth.setState({ lastSync: Date.now() });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      localStorage.removeItem(TOKEN_KEY);
      clearAllTimers();
      dirty.clear();
      useAuth.setState({ user: null });
      return;
    }
    dirty.add(key);
    throw e;
  }
}

function flushDirty(keepalive = false) {
  if (!useAuth.getState().user) return;
  const keys = new Set<Key>(dirty);
  for (const k of Object.keys(timers) as Key[]) {
    clearTimeout(timers[k]);
    delete timers[k];
    keys.add(k);
  }
  for (const k of keys) push(k, keepalive).catch(() => {});
}

/** Keeps stores in sync with the server while signed in. */
export function SyncManager() {
  useEffect(() => {
    useAuth.getState().refresh();
    const unsubs = (Object.keys(STORES) as Key[]).map((key) =>
      (STORES[key] as any).subscribe((s: { updatedAt: number }, prev: { updatedAt: number }) => {
        if (applyingRemote || s.updatedAt === prev.updatedAt || !useAuth.getState().user) return;
        dirty.add(key);
        clearTimeout(timers[key]);
        timers[key] = setTimeout(() => {
          delete timers[key];
          push(key).catch(() => {});
        }, 1500);
      }),
    );
    // Flush pending edits before iOS/mobile suspends the PWA, and pull changes made on other devices on resume.
    const onVis = () => {
      if (document.visibilityState === 'hidden') flushDirty(true);
      else if (document.visibilityState === 'visible' && useAuth.getState().user) pullAndMerge().then(() => loadNotifications());
    };
    const onPageHide = () => flushDirty(true);
    const onOnline = () => {
      if (!useAuth.getState().user) return;
      if (dirty.size) flushDirty(false);
      else pullAndMerge();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('online', onOnline);
    return () => {
      clearAllTimers();
      unsubs.forEach((u) => u());
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('online', onOnline);
    };
  }, []);
  return null;
}

/** Uploads a diagnostics report as the signed-in user (Settings > Diagnostics). */
export async function sendDiagReport(report: object, images: string[]) {
  if (!useAuth.getState().user) throw new Error('Sign in first (Settings > Account & sync): reports are stored under your account.');
  return backend.sendDiag(report, images);
}
