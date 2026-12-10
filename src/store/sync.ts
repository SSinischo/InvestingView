import { create } from 'zustand';
import { useEffect } from 'react';
import { api, TOKEN_KEY } from '../lib/api';
import { useSettings } from './settings';
import { useWatchlists } from './watchlists';
import { useAlerts } from './alerts';
import { useCharts } from './charts';
import { useDrawings } from './drawings';
import { usePaper } from './paper';
import { useScreens } from './screens';
import { useNotes } from './notes';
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

interface AuthState {
  user: { id: number; username: string } | null;
  registrationOpen: boolean;
  syncing: boolean;
  lastSync?: number;
  login: (username: string, password: string, register?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  registrationOpen: false,
  syncing: false,
  login: async (username, password, register = false) => {
    const r = await api<{ token: string; user: { id: number; username: string } }>(`/auth/${register ? 'register' : 'login'}`, {
      method: 'POST',
      json: { username, password },
    });
    localStorage.setItem(TOKEN_KEY, r.token);
    set({ user: r.user });
    await pullAndMerge();
  },
  logout: async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    localStorage.removeItem(TOKEN_KEY);
    set({ user: null });
  },
  refresh: async () => {
    const r = await api<{ user: AuthState['user']; registrationOpen: boolean }>('/auth/status').catch(() => null);
    if (r) set({ user: r.user, registrationOpen: r.registrationOpen });
    if (r?.user) await pullAndMerge();
  },
}));

let applyingRemote = false;

async function pullAndMerge() {
  useAuth.setState({ syncing: true });
  try {
    const remote = await api<Record<string, { value: any; updated: number }>>('/state');
    for (const key of Object.keys(STORES) as Key[]) {
      const store = STORES[key] as any;
      const local = store.getState();
      const r = remote[key];
      if (r && r.value && (r.value.updatedAt ?? r.updated) > (local.updatedAt ?? 0)) {
        applyingRemote = true;
        store.setState({ ...r.value });
        applyingRemote = false;
      } else if (!r || (local.updatedAt ?? 0) > (r.value?.updatedAt ?? 0)) {
        await push(key);
      }
    }
    useAuth.setState({ lastSync: Date.now() });
  } catch (e) {
    toast('Sync failed', String((e as Error).message), 'error');
  } finally {
    useAuth.setState({ syncing: false });
  }
}

async function push(key: Key) {
  const state = STORES[key].getState();
  await api(`/state/${key}`, { method: 'PUT', json: { value: strip(state, key) } });
  useAuth.setState({ lastSync: Date.now() });
}

const timers: Partial<Record<Key, ReturnType<typeof setTimeout>>> = {};

/** Keeps stores in sync with the server while signed in. */
export function SyncManager() {
  useEffect(() => {
    useAuth.getState().refresh();
    const unsubs = (Object.keys(STORES) as Key[]).map((key) =>
      (STORES[key] as any).subscribe((s: { updatedAt: number }, prev: { updatedAt: number }) => {
        if (applyingRemote || s.updatedAt === prev.updatedAt || !useAuth.getState().user) return;
        clearTimeout(timers[key]);
        timers[key] = setTimeout(() => push(key).catch(() => {}), 1500);
      }),
    );
    // Pull changes made on other devices when the tab regains focus.
    const onVis = () => document.visibilityState === 'visible' && useAuth.getState().user && pullAndMerge();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      unsubs.forEach((u) => u());
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
  return null;
}
