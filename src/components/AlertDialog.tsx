import { create } from 'zustand';
import { useEffect, useRef, useState } from 'react';
import { CONDITION_LABELS, evaluateAlert, useAlerts, type AlertCondition, type PriceAlert } from '../store/alerts';
import { useQuoteStore, useSubscribe, useQuote } from '../lib/stream';
import { displaySymbol, fmtPrice, priceDecimals } from '../lib/format';
import { Modal, toast, useToasts } from './ui';
import { useSettings } from '../store/settings';
import { pushOnHere, useNotifyPrefs } from '../store/notify';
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
  return opts ? (
    <AlertDialog key={opts.editId ?? `${opts.symbol}:${opts.price ?? ''}`} opts={opts} onClose={() => useAlertDialog.setState({ opts: null })} />
  ) : null;
}

function AlertDialog({ opts, onClose }: { opts: DialogOpts; onClose: () => void }) {
  const existing = useAlerts((s) => s.alerts.find((a) => a.id === opts.editId));
  const [symbol, setSymbol] = useState(existing?.symbol ?? opts.symbol);
  const q = useQuote(symbol);
  const [condition, setCondition] = useState<AlertCondition>(existing?.condition ?? 'crossing');
  const [value, setValue] = useState<string>(existing ? String(existing.value) : opts.price !== undefined ? opts.price.toFixed(priceDecimals(opts.price)) : '');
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
  const valueTouched = useRef(existing !== undefined);
  const isPriceCond = (c: AlertCondition) => !c.startsWith('pct') && c !== 'volume_above';

  useEffect(() => {
    if (!valueTouched.current && !value && q?.price && isPriceCond(condition)) {
      setValue(q.price.toFixed(priceDecimals(q.price, q.priceHint)));
    }
  }, [q?.price, q?.priceHint, value, condition]);

  const save = () => {
    const trimmed = value.trim();
    let v = Number(trimmed);
    if (!trimmed || !Number.isFinite(v)) return toast('Enter a valid value', undefined, 'error');
    let v2: number | undefined;
    if (condition.includes('channel')) {
      const trimmed2 = value2.trim();
      v2 = Number(trimmed2);
      if (!trimmed2 || !Number.isFinite(v2)) return toast('Enter a valid upper bound', undefined, 'error');
      if (v > v2) [v, v2] = [v2, v];
    }
    const data = {
      symbol,
      condition,
      value: v,
      value2: v2,
      trigger,
      message: message || undefined,
      expiresAt: expiry ? new Date(expiry).getTime() : undefined,
    };
    if (existing) update(existing.id, { ...data, active: true, triggeredAt: undefined });
    else add(data);
    if (useSettings.getState().notifications && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    toast(existing ? 'Alert updated' : 'Alert created', `${displaySymbol(symbol)} ${CONDITION_LABELS[condition]} ${trimmed}`, 'success');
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
          <button
            className="input flex h-10 w-full items-center gap-2 text-left"
            onClick={() =>
              openSymbolSearch({
                onSelect: (s) => {
                  setSymbol(s);
                  valueTouched.current = false;
                  setValue('');
                },
              })
            }
          >
            <SymbolLogo symbol={symbol} size={20} />
            <span className="font-semibold">{displaySymbol(symbol)}</span>
            <span className="ml-auto text-muted">{fmtPrice(q?.price, q?.priceHint)}</span>
          </button>
        </Field>
        <Field label="Condition">
          <select
            className="input h-10 w-full"
            value={condition}
            onChange={(e) => {
              const next = e.target.value as AlertCondition;
              if (!valueTouched.current && isPriceCond(condition) !== isPriceCond(next)) {
                setValue(isPriceCond(next) && q?.price ? q.price.toFixed(priceDecimals(q.price, q.priceHint)) : '');
              }
              setCondition(next);
            }}
          >
            {Object.entries(CONDITION_LABELS).map(([k, l]) => (
              <option key={k} value={k}>
                {k.startsWith('pct') || k === 'volume_above' ? l : `Price ${l}`}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex gap-3">
          <Field label={condition.includes('channel') ? 'Lower bound' : condition.startsWith('pct') ? 'Percent' : condition === 'volume_above' ? 'Volume' : 'Value'}>
            <input
              className="input h-10 w-full"
              inputMode="decimal"
              value={value}
              onChange={(e) => {
                valueTouched.current = true;
                setValue(e.target.value);
              }}
            />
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
    <div className="flex-1">
      <div className="mb-1 text-xs font-medium text-muted">{label}</div>
      {children}
    </div>
  );
}

let audioCtx: AudioContext | null = null;
export function beep() {
  try {
    audioCtx ??= new AudioContext();
    const play = () => {
      if (!audioCtx) return;
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.connect(g);
      g.connect(audioCtx.destination);
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.15, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.6);
      o.start();
      o.stop(audioCtx.currentTime + 0.6);
    };
    if (audioCtx.state === 'suspended') audioCtx.resume().then(play).catch(() => {});
    else play();
  } catch {
    /* audio unavailable */
  }
}

const LAST_KEY = 'sv-alert-last';
type LastRec = { sym: string; price: number };
function loadLast(): Map<string, LastRec> {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_KEY) || '{}') as Record<string, LastRec>;
    return new Map(Object.entries(raw));
  } catch {
    return new Map();
  }
}

/** Watches live quotes and fires alerts. Mounted once at the app root. */
export function AlertEngine() {
  const alerts = useAlerts((s) => s.alerts);
  const active = alerts.filter((a) => a.active);
  useSubscribe([...new Set(active.map((a) => a.symbol))], 'background');
  const last = useRef<Map<string, LastRec>>(loadLast());

  // Seed initial baseline for newly active crossing alerts so the very first tick can trigger them accurately.
  useEffect(() => {
    const quotes = useQuoteStore.getState().quotes;
    const ext = useSettings.getState().extendedHours;
    for (const a of active) {
      const cur = last.current.get(a.id);
      if (cur && cur.sym === a.symbol) continue;
      const q = quotes[a.symbol];
      if (!q?.price || q.stale) continue;
      const px = q.reg
        ? ext
          ? q.price
          : q.reg.price
        : ext && q.marketState === 'PRE' && q.preMarketPrice
          ? q.preMarketPrice
          : ext && (q.marketState === 'POST' || q.marketState === 'POSTPOST') && q.postMarketPrice
            ? q.postMarketPrice
            : q.price;
      last.current.set(a.id, { sym: a.symbol, price: px });
    }
  }, [active]);

  useEffect(() => {
    // Expire overdue alerts periodically even if no ticks arrive for their symbol.
    const expireTimer = setInterval(() => {
      const { alerts: list, update } = useAlerts.getState();
      const now = Date.now();
      for (const a of list) {
        if (a.active && a.expiresAt && now > a.expiresAt) update(a.id, { active: false });
      }
    }, 60_000);
    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    const persistLast = () => {
      if (saveTimer) return;
      saveTimer = setTimeout(() => {
        saveTimer = null;
        try {
          localStorage.setItem(LAST_KEY, JSON.stringify(Object.fromEntries(last.current)));
        } catch {
          /* storage full */
        }
      }, 2000);
    };
    const unsub = useQuoteStore.subscribe((state) => {
      const { alerts: list, record, update } = useAlerts.getState();
      const ext = useSettings.getState().extendedHours;
      const now = Date.now();
      const activeIds = new Set<string>();
      for (const a of list) {
        if (!a.active) continue;
        activeIds.add(a.id);
        if (a.expiresAt && now > a.expiresAt) {
          update(a.id, { active: false });
          continue;
        }
        const q = state.quotes[a.symbol];
        // Last session's cached price isn't a market move: wait for a fresh one.
        if (!q?.price || q.stale) continue;
        // Once the next trading day has rolled, the quote's price already is the extended-hours trade.
        const px = q.reg
          ? ext
            ? q.price
            : q.reg.price
          : ext && q.marketState === 'PRE' && q.preMarketPrice
            ? q.preMarketPrice
            : ext && (q.marketState === 'POST' || q.marketState === 'POSTPOST') && q.postMarketPrice
              ? q.postMarketPrice
              : q.price;
        const rec = last.current.get(a.id);
        // Reset baseline if the alert's symbol was edited.
        const prev = rec && rec.sym === a.symbol ? rec.price : undefined;
        const level = ['pct_up', 'pct_down', 'volume_above', 'greater', 'less'].includes(a.condition);
        if (prev === px && !level) continue;
        last.current.set(a.id, { sym: a.symbol, price: px });
        persistLast();
        // Rate-limit repeating alerts (60s for level conditions, 30s for crossings to prevent bid/ask bounce storms).
        if (a.triggeredAt && now - a.triggeredAt < (level ? 60_000 : 30_000)) continue;
        const pct = q.reg
          ? ext
            ? q.changePercent
            : q.reg.changePercent
          : ext && q.marketState === 'PRE' && q.preMarketChangePercent !== undefined
            ? q.preMarketChangePercent
            : ext && (q.marketState === 'POST' || q.marketState === 'POSTPOST') && q.postMarketChangePercent !== undefined
              ? q.postMarketChangePercent
              : q.changePercent;
        const vol = q.reg && !ext ? q.reg.volume : q.volume;
        if (evaluateAlert(a, prev, px, pct, vol)) fire(a, px, record);
      }
      // Prune deleted/inactive alert baselines so re-activating later doesn't falsely cross stale prices.
      for (const id of [...last.current.keys()]) {
        if (!activeIds.has(id)) {
          last.current.delete(id);
          persistLast();
        }
      }
    });
    return () => {
      clearInterval(expireTimer);
      if (saveTimer) clearTimeout(saveTimer);
      unsub();
    };
  }, []);
  return null;
}

function fire(a: PriceAlert, price: number, record: (a: PriceAlert, p: number, m: string) => void) {
  const msg = a.message || `${displaySymbol(a.symbol)} ${CONDITION_LABELS[a.condition]} ${a.value}${a.value2 !== undefined ? ' – ' + a.value2 : ''}`;
  record(a, price, msg);
  const s = useSettings.getState();
  useToasts.getState().push({ title: `Alert: ${displaySymbol(a.symbol)}`, body: `${msg} (price ${fmtPrice(price)})`, kind: 'alert' }, 15000);
  if (s.sound) beep();
  // With push on here, the server sends this alert as a push: don't show it twice.
  const pushed = pushOnHere() && useNotifyPrefs.getState().enabled && useNotifyPrefs.getState().alerts;
  if (s.notifications && !pushed && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(`StonksView alert: ${displaySymbol(a.symbol)}`, { body: `${msg}\nPrice: ${fmtPrice(price)}`, tag: a.id });
    } catch {
      /* some mobile browsers require a service worker for notifications */
      navigator.serviceWorker?.ready
        .then((r) => r.showNotification(`StonksView alert: ${displaySymbol(a.symbol)}`, { body: msg, tag: a.id }))
        .catch(() => {});
    }
  }
}
