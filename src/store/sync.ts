import { create } from 'zustand';
import { useEffect } from 'react';
import { api, ApiError, TOKEN_KEY } from '../lib/api';
import { stream } from '../lib/stream';
import { migrateSettings, useSettings } from './settings';
import { useWatchlists } from './watchlists';
import { useAlerts } from './alerts';
import { useCharts } from './charts';
import { useDrawings } from './drawings';
import { usePaper } from './paper';
import { useScreens } from './screens';
import { useNotes } from './notes';
import { useOptions } from './options';
import { toast } from '../components/ui';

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
} as const;
type Key = keyof typeof STORES;

const strip = (state: object, key: Key) => {
  const plain = JSON.parse(JSON.stringify(state));
  if (key === 'drawings') {
    delete plain.past;
    delete plain.future;
  }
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
  },
  logout: async () => {
    clearAllTimers();
    dirty.clear();
    await backend.signOut().catch(() => {});
    set({ user: null });
  },
  refresh: async () => {
    const r = await backend.status().catch(() => null);
    if (r) {
      if (!r.user && localStorage.getItem(TOKEN_KEY)) localStorage.removeItem(TOKEN_KEY);
      set({ user: r.user, registrationOpen: r.registrationOpen });
    }
    if (r?.user) await pullAndMerge();
  },
}));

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
          const payload = key === 'settings' ? migrateSettings({ ...r.value }, r.value._v ?? 2) : { ...r.value };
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
    await backend.push(key, strip(state, key), keepalive);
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
      else if (document.visibilityState === 'visible' && useAuth.getState().user) pullAndMerge();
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
