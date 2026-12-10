import { create } from 'zustand';
import { useEffect, useRef, useState } from 'react';
import { CONDITION_LABELS, evaluateAlert, useAlerts, type AlertCondition, type PriceAlert } from '../store/alerts';
import { useQuoteStore, useSubscribe, useQuote } from '../lib/stream';
import { displaySymbol, fmtPrice } from '../lib/format';
import { Modal, toast, useToasts } from './ui';
import { useSettings } from '../store/settings';
import { openSymbolSearch } from './SymbolSearch';
import { SymbolLogo } from './SymbolLogo';

interface DialogOpts {
  symbol: string;
  price?: number;
  editId?: string;
}
const useAlertDialog = create<{ opts: DialogOpts | null }>(() => ({ opts: null }));
export const openAlertDialog = (opts: DialogOpts) => useAlertDialog.setState({ opts });

export function AlertDialogHost() {
  const opts = useAlertDialog((s) => s.opts);
  return opts ? <AlertDialog opts={opts} onClose={() => useAlertDialog.setState({ opts: null })} /> : null;
}

function AlertDialog({ opts, onClose }: { opts: DialogOpts; onClose: () => void }) {
  const existing = useAlerts((s) => s.alerts.find((a) => a.id === opts.editId));
  const [symbol, setSymbol] = useState(existing?.symbol ?? opts.symbol);
  const q = useQuote(symbol);
  const [condition, setCondition] = useState<AlertCondition>(existing?.condition ?? 'crossing');
  const [value, setValue] = useState<string>(existing ? String(existing.value) : opts.price !== undefined ? opts.price.toFixed(2) : '');
  const [value2, setValue2] = useState<string>(existing?.value2 !== undefined ? String(existing.value2) : '');
  const [trigger, setTrigger] = useState<'once' | 'every'>(existing?.trigger ?? 'once');
  const [message, setMessage] = useState(existing?.message ?? '');
  const [expiry, setExpiry] = useState(() => {
    if (!existing?.expiresAt) return '';
    // datetime-local expects local wall-clock time, not UTC.
    const d = new Date(existing.expiresAt);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const add = useAlerts((s) => s.add);
  const update = useAlerts((s) => s.update);

  useEffect(() => {
    if (!value && q?.price) setValue(q.price.toFixed(q.price < 1 ? 4 : 2));
  }, [q?.price, value]);

  const save = () => {
    const v = Number(value);
    if (!Number.isFinite(v)) return toast('Enter a valid value', undefined, 'error');
    const data = {
      symbol,
      condition,
      value: v,
      value2: condition.includes('channel') ? Number(value2) : undefined,
      trigger,
      message: message || undefined,
      expiresAt: expiry ? new Date(expiry).getTime() : undefined,
    };
    if (existing) update(existing.id, { ...data, active: true });
    else add(data);
    if (useSettings.getState().notifications && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    toast(existing ? 'Alert updated' : 'Alert created', `${displaySymbol(symbol)} ${CONDITION_LABELS[condition]} ${value}`, 'success');
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={existing ? 'Edit alert' : 'Create alert'}
      width={440}
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" onClick={save}>
            {existing ? 'Save' : 'Create'}
          </button>
        </>
      }
    >
      <div className="space-y-4 p-4">
        <Field label="Symbol">
          <button className="input flex h-10 w-full items-center gap-2 text-left" onClick={() => openSymbolSearch({ onSelect: setSymbol })}>
            <SymbolLogo symbol={symbol} size={20} />
            <span className="font-semibold">{displaySymbol(symbol)}</span>
            <span className="ml-auto text-muted">{fmtPrice(q?.price, q?.priceHint)}</span>
          </button>
        </Field>
        <Field label="Condition">
          <select className="input h-10 w-full" value={condition} onChange={(e) => setCondition(e.target.value as AlertCondition)}>
            {Object.entries(CONDITION_LABELS).map(([k, l]) => (
              <option key={k} value={k}>
                Price {l}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex gap-3">
          <Field label={condition.includes('channel') ? 'Lower bound' : condition.startsWith('pct') ? 'Percent' : condition === 'volume_above' ? 'Volume' : 'Value'}>
            <input className="input h-10 w-full" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>
          {condition.includes('channel') && (
            <Field label="Upper bound">
              <input className="input h-10 w-full" inputMode="decimal" value={value2} onChange={(e) => setValue2(e.target.value)} />
            </Field>
          )}
        </div>
        <Field label="Trigger">
          <div className="flex gap-2">
            {(['once', 'every'] as const).map((t) => (
              <button key={t} className={`chip h-9 flex-1 justify-center ${trigger === t ? 'active' : ''}`} onClick={() => setTrigger(t)}>
                {t === 'once' ? 'Only once' : 'Every time'}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Expiration (optional — open-ended by default)">
          <input type="datetime-local" className="input h-10 w-full" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
        </Field>
        <Field label="Message">
          <textarea className="input h-20 w-full py-2" placeholder={`${displaySymbol(symbol)} ${CONDITION_LABELS[condition]} ${value}`} value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block flex-1">
      <div className="mb-1 text-xs font-medium text-muted">{label}</div>
      {children}
    </label>
  );
}

let audioCtx: AudioContext | null = null;
export function beep() {
  try {
    audioCtx ??= new AudioContext();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.connect(g);
    g.connect(audioCtx.destination);
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.15, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.6);
    o.start();
    o.stop(audioCtx.currentTime + 0.6);
  } catch {
    /* audio unavailable */
  }
}

/** Watches live quotes and fires alerts. Mounted once at the app root. */
export function AlertEngine() {
  const alerts = useAlerts((s) => s.alerts);
  const active = alerts.filter((a) => a.active);
  useSubscribe([...new Set(active.map((a) => a.symbol))]);
  const last = useRef(new Map<string, number>());

  useEffect(() => {
    return useQuoteStore.subscribe((state) => {
      const { alerts, record, update } = useAlerts.getState();
      for (const a of alerts) {
        if (!a.active) continue;
        if (a.expiresAt && Date.now() > a.expiresAt) {
          update(a.id, { active: false });
          continue;
        }
        const q = state.quotes[a.symbol];
        if (!q?.price) continue;
        const prev = last.current.get(a.id);
        const level = ['pct_up', 'pct_down', 'volume_above', 'greater', 'less'].includes(a.condition);
        if (prev === q.price && !level) continue;
        // Level-type alerts that repeat are rate-limited to once a minute.
        if (level && a.triggeredAt && Date.now() - a.triggeredAt < 60_000) continue;
        last.current.set(a.id, q.price);
        if (evaluateAlert(a, prev, q.price, q.changePercent, q.volume)) fire(a, q.price, record);
      }
    });
  }, []);
  return null;
}

function fire(a: PriceAlert, price: number, record: (a: PriceAlert, p: number, m: string) => void) {
  const msg = a.message || `${displaySymbol(a.symbol)} ${CONDITION_LABELS[a.condition]} ${a.value}${a.value2 !== undefined ? ' – ' + a.value2 : ''}`;
  record(a, price, msg);
  const s = useSettings.getState();
  useToasts.getState().push({ title: `Alert: ${displaySymbol(a.symbol)}`, body: `${msg} (price ${fmtPrice(price)})`, kind: 'alert' }, 15000);
  if (s.sound) beep();
  if (s.notifications && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(`StonksView alert: ${displaySymbol(a.symbol)}`, { body: `${msg}\nPrice: ${fmtPrice(price)}`, tag: a.id });
    } catch {
      /* some mobile browsers require a service worker for notifications */
      navigator.serviceWorker?.ready.then((r) => r.showNotification(`StonksView alert: ${displaySymbol(a.symbol)}`, { body: msg, tag: a.id }));
    }
  }
}
