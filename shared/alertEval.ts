// Price alert conditions, evaluated by the app while it's open (components/AlertDialog.tsx) and by the
// server's notification checker while it's closed (server/notify/).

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

/** The fields of a price alert that decide whether it fires. */
export interface AlertRule {
  condition: AlertCondition;
  value: number;
  value2?: number;
}

/** Level conditions fire while true; the others fire on a move across a level. */
export const LEVEL_CONDITIONS: AlertCondition[] = ['pct_up', 'pct_down', 'volume_above', 'greater', 'less'];

/** Returns true when the alert condition fires for a price move prev -> price. */
export function evaluateAlert(a: AlertRule, prev: number | undefined, price: number, changePct?: number, volume?: number): boolean {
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
