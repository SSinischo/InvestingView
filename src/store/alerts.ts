import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { uid } from '../lib/format';

export type AlertCondition =
  | 'crossing'
  | 'crossing_up'
  | 'crossing_down'
  | 'greater'
  | 'less'
  | 'entering_channel'
  | 'exiting_channel'
  | 'pct_up'
  | 'pct_down'
  | 'volume_above';

export const CONDITION_LABELS: Record<AlertCondition, string> = {
  crossing: 'Crossing',
  crossing_up: 'Crossing up',
  crossing_down: 'Crossing down',
  greater: 'Greater than',
  less: 'Less than',
  entering_channel: 'Entering channel',
  exiting_channel: 'Exiting channel',
  pct_up: 'Day change % ≥',
  pct_down: 'Day change % ≤ −',
  volume_above: 'Day volume ≥',
};

export interface PriceAlert {
  id: string;
  symbol: string;
  condition: AlertCondition;
  value: number;
  value2?: number;
  message?: string;
  active: boolean;
  trigger: 'once' | 'every';
  createdAt: number;
  expiresAt?: number;
  triggeredAt?: number;
  triggerCount: number;
}

export interface AlertLogEntry {
  id: string;
  alertId: string;
  symbol: string;
  message: string;
  price: number;
  time: number;
}

interface AlertState {
  alerts: PriceAlert[];
  log: AlertLogEntry[];
  updatedAt: number;
  add: (a: Omit<PriceAlert, 'id' | 'createdAt' | 'triggerCount' | 'active'> & { active?: boolean }) => string;
  update: (id: string, patch: Partial<PriceAlert>) => void;
  remove: (id: string) => void;
  clearLog: () => void;
  record: (alert: PriceAlert, price: number, message: string) => void;
}

export const useAlerts = create<AlertState>()(
  persist(
    (set) => ({
      alerts: [],
      log: [],
      updatedAt: 0,
      add: (a) => {
        const id = uid();
        set((s) => ({ alerts: [...s.alerts, { active: true, ...a, id, createdAt: Date.now(), triggerCount: 0 }], updatedAt: Date.now() }));
        return id;
      },
      update: (id, patch) => set((s) => ({ alerts: s.alerts.map((a) => (a.id === id ? { ...a, ...patch } : a)), updatedAt: Date.now() })),
      remove: (id) => set((s) => ({ alerts: s.alerts.filter((a) => a.id !== id), updatedAt: Date.now() })),
      clearLog: () => set({ log: [], updatedAt: Date.now() }),
      record: (alert, price, message) =>
        set((s) => ({
          updatedAt: Date.now(),
          log: [{ id: uid(), alertId: alert.id, symbol: alert.symbol, message, price, time: Date.now() }, ...s.log].slice(0, 1000),
          alerts: s.alerts.map((a) =>
            a.id === alert.id ? { ...a, triggeredAt: Date.now(), triggerCount: a.triggerCount + 1, active: a.trigger === 'every' } : a,
          ),
        })),
    }),
    { name: 'sv-alerts', version: 1 },
  ),
);

/** Returns true when the alert condition fires for a price move prev -> price. */
export function evaluateAlert(a: PriceAlert, prev: number | undefined, price: number, changePct?: number, volume?: number): boolean {
  switch (a.condition) {
    case 'crossing':
      return prev !== undefined && ((prev < a.value && price >= a.value) || (prev > a.value && price <= a.value));
    case 'crossing_up':
      return prev !== undefined && prev < a.value && price >= a.value;
    case 'crossing_down':
      return prev !== undefined && prev > a.value && price <= a.value;
    case 'greater':
      return price > a.value;
    case 'less':
      return price < a.value;
    case 'entering_channel': {
      const lo = Math.min(a.value, a.value2 ?? a.value),
        hi = Math.max(a.value, a.value2 ?? a.value);
      return prev !== undefined && (prev < lo || prev > hi) && price >= lo && price <= hi;
    }
    case 'exiting_channel': {
      const lo = Math.min(a.value, a.value2 ?? a.value),
        hi = Math.max(a.value, a.value2 ?? a.value);
      return prev !== undefined && prev >= lo && prev <= hi && (price < lo || price > hi);
    }
    case 'pct_up':
      return changePct !== undefined && changePct >= a.value;
    case 'pct_down':
      return changePct !== undefined && changePct <= -Math.abs(a.value);
    case 'volume_above':
      return volume !== undefined && volume >= a.value;
  }
}
