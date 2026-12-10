type Events = {
  crosshair: { from: string; t: number | null };
  range: { from: string; t1: number; t2: number };
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const listeners = new Map<keyof Events, Set<(e: any) => void>>();

export const syncBus = {
  on<K extends keyof Events>(type: K, fn: (e: Events[K]) => void) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(fn);
    return () => {
      listeners.get(type)?.delete(fn);
    };
  },
  emit<K extends keyof Events>(type: K, e: Events[K]) {
    listeners.get(type)?.forEach((fn) => fn(e));
  },
};
