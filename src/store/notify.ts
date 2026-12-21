import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { defaultNotifyPrefs, normalizeNotifyPrefs, type NotifyLogEntry, type NotifyPrefs } from '../../shared/notify';
import { useAlerts } from './alerts';

const deviceZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';
  } catch {
    return 'America/New_York';
  }
};

interface NotifyPrefsState extends NotifyPrefs {
  /** Merges a change; the device's time zone is saved with it, for quiet hours. */
  setPrefs: (patch: Partial<NotifyPrefs>) => void;
}

/** What the server's notification checker pushes to this account's devices. Synced (user_state key "notify"). */
export const useNotifyPrefs = create<NotifyPrefsState>()(
  persist(
    (set, get) => ({
      ...defaultNotifyPrefs(deviceZone()),
      setPrefs: (patch) => {
        const { setPrefs: _, ...cur } = get();
        set({ ...normalizeNotifyPrefs({ ...cur, ...patch, timezone: deviceZone() }), updatedAt: Date.now() });
      },
    }),
    {
      name: 'sv-notify',
      version: 1,
      merge: (persisted, current) => ({ ...current, ...normalizeNotifyPrefs(persisted) }),
    },
  ),
);

/** Set on this device while push is on, so the open app doesn't show a second, local notification for alerts. */
export const PUSH_ON_KEY = 'sv-push-on';
export const pushOnHere = () => {
  try {
    return localStorage.getItem(PUSH_ON_KEY) === '1';
  } catch {
    return false;
  }
};
export const setPushOnHere = (on: boolean) => {
  try {
    if (on) localStorage.setItem(PUSH_ON_KEY, '1');
    else localStorage.removeItem(PUSH_ON_KEY);
  } catch {
    /* private mode */
  }
};

interface InboxState {
  items: NotifyLogEntry[];
  loaded: boolean;
  /** Newest createdAt the user has seen in the list. */
  seenAt: number;
  set: (items: NotifyLogEntry[]) => void;
  markSeen: () => void;
}

/** The notification list: what the server found for this account, pushed or not. Read from the server. */
export const useInbox = create<InboxState>()(
  persist(
    (set, get) => ({
      items: [],
      loaded: false,
      seenAt: 0,
      set: (items) => set({ items, loaded: true }),
      markSeen: () => set({ seenAt: Math.max(get().seenAt, ...get().items.map((i) => i.createdAt)) }),
    }),
    { name: 'sv-inbox', version: 1, partialize: (s) => ({ seenAt: s.seenAt }) },
  ),
);

/**
 * Price alerts the server fired while the app was closed: count the trigger on the alert here, as the app does
 * when it fires one itself, so a one-shot alert turns off and its log shows the event. Each event is applied once:
 * it names the trigger count it fired at.
 */
export function applyServerAlerts(items: NotifyLogEntry[]) {
  for (const e of [...items].reverse()) {
    if (e.kind !== 'alert') continue;
    const d = e.data as { alertId?: string; triggerCount?: number; price?: number; message?: string } | undefined;
    const { alerts, record } = useAlerts.getState();
    const a = d?.alertId ? alerts.find((x) => x.id === d.alertId) : undefined;
    if (!a || a.triggerCount !== d?.triggerCount || typeof d.price !== 'number') continue;
    record(a, d.price, d.message ?? e.body, e.createdAt);
  }
}
