import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { uid } from '../lib/format';
import { CONDITION_LABELS, evaluateAlert, type AlertCondition } from '../../shared/alertEval';

export { CONDITION_LABELS, evaluateAlert, type AlertCondition };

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
  record: (alert: PriceAlert, price: number, message: string, time?: number) => void;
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
      record: (alert, price, message, time = Date.now()) =>
        set((s) => ({
          updatedAt: Date.now(),
          log: [{ id: uid(), alertId: alert.id, symbol: alert.symbol, message, price, time }, ...s.log].slice(0, 1000),
          alerts: s.alerts.map((a) =>
            a.id === alert.id
              ? { ...a, triggeredAt: Math.max(a.triggeredAt ?? 0, time), triggerCount: a.triggerCount + 1, active: a.trigger === 'every' ? a.active : false }
              : a,
          ),
        })),
    }),
    { name: 'sv-alerts', version: 1 },
  ),
);
