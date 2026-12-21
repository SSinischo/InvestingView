import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { ListScope, MoveRule } from '../../shared/notify';
import { uid } from '../lib/format';
import { useNotifyPrefs } from '../store/notify';
import { useWatchlists } from '../store/watchlists';
import { openSymbolSearch } from './SymbolSearch';
import { Toggle } from './ui';

/** Settings > Notifications: what the server pushes to this account's devices. Synced across devices. */
export function NotifySettings() {
  const p = useNotifyPrefs();
  const set = p.setPrefs;
  const updateRule = (id: string, patch: Partial<MoveRule>) => set({ moves: p.moves.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  const addRule = (scope: MoveRule['scope']) => {
    const base: MoveRule = { id: uid(), enabled: true, scope, threshold: scope === 'market' ? 8 : 5, direction: 'both', step: scope === 'market' ? 0 : 5, extended: false };
    if (scope === 'symbol')
      openSymbolSearch({ onSelect: (symbol) => set({ moves: [...useNotifyPrefs.getState().moves, { ...base, symbol, threshold: 3, step: 2 }] }) });
    else set({ moves: [...p.moves, scope === 'market' ? { ...base, minCapB: 10 } : { ...base, lists: 'all' }] });
  };

  return (
    <div className="mt-3 border-t border-line pt-3">
      <Toggle label={<span className="font-medium">Send push notifications</span>} checked={p.enabled} onChange={(enabled) => set({ enabled })} />
      {p.enabled && (
        <div className="space-y-4 pt-1">
          <Group title="Price alerts">
            <Toggle label="Alerts you set on charts and the Alerts page, even while the app is closed" checked={p.alerts} onChange={(alerts) => set({ alerts })} />
          </Group>

          <Group title="Price moves" hint="Day change, checked every minute. Steps notify again as a move grows (5%, then 10% …).">
            {p.moves.map((r) => (
              <MoveRuleRow key={r.id} rule={r} onChange={(patch) => updateRule(r.id, patch)} onRemove={() => set({ moves: p.moves.filter((x) => x.id !== r.id) })} />
            ))}
            <div className="flex flex-wrap gap-2 pt-1">
              <button className="btn-outline h-8" onClick={() => addRule('watchlist')}>
                <Plus size={14} /> Watchlist stocks
              </button>
              <button className="btn-outline h-8" onClick={() => addRule('symbol')}>
                <Plus size={14} /> One stock
              </button>
              <button className="btn-outline h-8" onClick={() => addRule('market')}>
                <Plus size={14} /> All stocks
              </button>
            </div>
          </Group>

          <Group title="Earnings">
            <Toggle label="Earnings for watchlist stocks" checked={p.earnings.enabled} onChange={(enabled) => set({ earnings: { ...p.earnings, enabled } })} />
            {p.earnings.enabled && (
              <>
                <Row label="Reminder">
                  <select className="input h-8" value={p.earnings.upcoming} onChange={(e) => set({ earnings: { ...p.earnings, upcoming: e.target.value as typeof p.earnings.upcoming } })}>
                    <option value="morning-of">Morning of the report</option>
                    <option value="day-before">Evening before</option>
                    <option value="both">Both</option>
                    <option value="off">None</option>
                  </select>
                </Row>
                <Toggle label="Results: EPS against estimates, with the share price reaction" checked={p.earnings.results} onChange={(results) => set({ earnings: { ...p.earnings, results } })} />
                <ListPicker value={p.earnings.lists} onChange={(lists) => set({ earnings: { ...p.earnings, lists } })} />
              </>
            )}
          </Group>

          <Group title="Watchlist events">
            <ScopedToggle label="New 52-week highs and lows" value={p.week52} onChange={(week52) => set({ week52 })} />
            <ScopedToggle label="Unusual volume" value={p.volume} onChange={(volume) => set({ volume })}>
              <Row label="When volume is on pace for">
                <select className="input h-8" value={p.volume.multiple} onChange={(e) => set({ volume: { ...p.volume, multiple: Number(e.target.value) } })}>
                  {[2, 3, 4, 5, 10].map((m) => (
                    <option key={m} value={m}>
                      {m}× average
                    </option>
                  ))}
                </select>
              </Row>
            </ScopedToggle>
            <ScopedToggle label="Analyst upgrades, downgrades and new coverage" value={p.analyst} onChange={(analyst) => set({ analyst })}>
              <Toggle label="Also price target changes" checked={p.analyst.targets} onChange={(targets) => set({ analyst: { ...p.analyst, targets } })} />
            </ScopedToggle>
            <ScopedToggle label="News headlines" value={p.news} onChange={(news) => set({ news })}>
              <Row label="At most">
                <select className="input h-8" value={p.news.maxPerDay} onChange={(e) => set({ news: { ...p.news, maxPerDay: Number(e.target.value) } })}>
                  {[1, 3, 5, 10, 20].map((n) => (
                    <option key={n} value={n}>
                      {n} a day
                    </option>
                  ))}
                </select>
              </Row>
            </ScopedToggle>
            <ScopedToggle label="Ex-dividend reminders (the day before)" value={p.dividends} onChange={(dividends) => set({ dividends })} />
            <ScopedToggle label="Stock splits" value={p.splits} onChange={(splits) => set({ splits })} />
          </Group>

          <Group title="Market">
            <Toggle label="Major US economic releases (CPI, jobs, Fed rate, GDP …)" checked={p.economic.enabled} onChange={(enabled) => set({ economic: { enabled } })} />
            <Toggle label="IPOs pricing today" checked={p.ipos.enabled} onChange={(enabled) => set({ ipos: { enabled } })} />
            <Toggle label="Pre-market brief (9:00 ET): futures and your biggest movers" checked={p.digest.premarket} onChange={(premarket) => set({ digest: { ...p.digest, premarket } })} />
            <Toggle label="Market close summary (4:05 PM ET)" checked={p.digest.close} onChange={(close) => set({ digest: { ...p.digest, close } })} />
          </Group>

          <Group title="Delivery" hint="Notifications held back still appear in the notification list on the Alerts page.">
            <Toggle label="Quiet hours" checked={p.quiet.enabled} onChange={(enabled) => set({ quiet: { ...p.quiet, enabled } })} />
            {p.quiet.enabled && (
              <Row label="From">
                <input type="time" className="input h-8" value={p.quiet.start} onChange={(e) => set({ quiet: { ...p.quiet, start: e.target.value } })} />
                <span className="text-muted">to</span>
                <input type="time" className="input h-8" value={p.quiet.end} onChange={(e) => set({ quiet: { ...p.quiet, end: e.target.value } })} />
              </Row>
            )}
            <Row label="At most">
              <select className="input h-8" value={p.maxPerDay} onChange={(e) => set({ maxPerDay: Number(e.target.value) })}>
                {[10, 20, 40, 80, 0].map((n) => (
                  <option key={n} value={n}>
                    {n ? `${n} a day` : 'No limit'}
                  </option>
                ))}
              </select>
            </Row>
          </Group>
        </div>
      )}
    </div>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</div>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      <div className="mt-1">{children}</div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 py-1 text-sm">
      <span>{label}</span>
      {children}
    </div>
  );
}

/** "All watchlists" or a chosen few. */
function ListPicker({ value, onChange }: { value: ListScope; onChange: (v: ListScope) => void }) {
  const lists = useWatchlists((s) => s.lists);
  const validIds = new Set(lists.map((l) => l.id));
  const chosen = value === 'all' ? [] : value.filter((id) => validIds.has(id));
  const effectiveAll = value === 'all' || chosen.length === 0;
  if (lists.length < 2 && effectiveAll) return null;
  const chip = (on: boolean) => `rounded-full border px-2.5 py-0.5 text-xs ${on ? 'border-accent bg-accent/15 text-accent' : 'border-line text-muted'}`;
  return (
    <div className="flex flex-wrap items-center gap-1.5 py-1">
      <button type="button" className={chip(effectiveAll)} onClick={() => onChange('all')}>
        All watchlists
      </button>
      {lists.map((l) => {
        const on = !effectiveAll && chosen.includes(l.id);
        return (
          <button
            key={l.id}
            type="button"
            className={chip(on)}
            onClick={() => {
              const next = on ? chosen.filter((id) => id !== l.id) : [...chosen, l.id];
              onChange(next.length ? next : 'all');
            }}
          >
            {l.name}
          </button>
        );
      })}
    </div>
  );
}

/** An on/off event type that applies to chosen watchlists, with optional extra settings. */
function ScopedToggle<T extends { enabled: boolean; lists: ListScope }>({ label, value, onChange, children }: { label: string; value: T; onChange: (v: T) => void; children?: React.ReactNode }) {
  return (
    <div>
      <Toggle label={label} checked={value.enabled} onChange={(enabled) => onChange({ ...value, enabled })} />
      {value.enabled && (
        <div className="mb-1 ml-3 border-l border-line pl-3">
          {children}
          <ListPicker value={value.lists} onChange={(lists) => onChange({ ...value, lists })} />
        </div>
      )}
    </div>
  );
}

function MoveRuleRow({ rule: r, onChange, onRemove }: { rule: MoveRule; onChange: (patch: Partial<MoveRule>) => void; onRemove: () => void }) {
  const [thr, setThr] = useState(String(r.threshold));
  const [cap, setCap] = useState(String(r.minCapB ?? 10));
  useEffect(() => setThr(String(r.threshold)), [r.threshold]);
  useEffect(() => setCap(String(r.minCapB ?? 10)), [r.minCapB]);
  const who =
    r.scope === 'symbol' ? (
      <button className="font-semibold text-accent" onClick={() => openSymbolSearch({ onSelect: (symbol) => onChange({ symbol }) })}>
        {r.symbol || 'Choose a stock'}
      </button>
    ) : r.scope === 'market' ? (
      <span className="font-medium">Any US stock</span>
    ) : (
      <span className="font-medium">Watchlist stocks</span>
    );
  const commitThr = () => {
    const n = Number(thr);
    if (thr.trim() && Number.isFinite(n)) onChange({ threshold: Math.min(100, Math.max(0.5, n)) });
    else setThr(String(r.threshold));
  };
  const commitCap = () => {
    const n = Number(cap);
    if (cap.trim() && Number.isFinite(n) && n >= 0) onChange({ minCapB: n });
    else setCap(String(r.minCapB ?? 10));
  };
  return (
    <div className={`mb-2 rounded-md border border-line p-2 ${r.enabled ? '' : 'opacity-60'}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
        <input type="checkbox" checked={r.enabled} onChange={(e) => onChange({ enabled: e.target.checked })} aria-label="On" />
        {who}
        <span className="text-muted">moving</span>
        <select className="input h-8" value={r.direction} onChange={(e) => onChange({ direction: e.target.value as MoveRule['direction'] })}>
          <option value="both">up or down</option>
          <option value="up">up</option>
          <option value="down">down</option>
        </select>
        <div className="flex items-center gap-1">
          <input
            type="text"
            inputMode="decimal"
            className="input h-8 w-14"
            value={thr}
            onChange={(e) => {
              const v = e.target.value;
              setThr(v);
              const n = Number(v);
              if (v.trim() && Number.isFinite(n) && n >= 0.5 && n <= 100 && !v.endsWith('.')) onChange({ threshold: n });
            }}
            onBlur={commitThr}
            aria-label="Percent"
          />
          <span className="text-muted">%</span>
        </div>
        <button className="icon-btn ml-auto" title="Remove" aria-label="Remove rule" onClick={onRemove}>
          <Trash2 size={15} />
        </button>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-6 text-sm">
        <select className="input h-8" value={r.step} onChange={(e) => onChange({ step: Number(e.target.value) })}>
          <option value={0}>Once a day</option>
          {[1, 2, 2.5, 5, 10].map((s) => (
            <option key={s} value={s}>
              Again every +{s}%
            </option>
          ))}
        </select>
        {r.scope === 'market' && (
          <label className="flex items-center gap-1">
            <span className="text-muted">worth at least $</span>
            <input
              type="text"
              inputMode="decimal"
              className="input h-8 w-20"
              value={cap}
              onChange={(e) => {
                const v = e.target.value;
                setCap(v);
                const n = Number(v);
                if (v.trim() && Number.isFinite(n) && n >= 0 && !v.endsWith('.')) onChange({ minCapB: n });
              }}
              onBlur={commitCap}
            />
            <span className="text-muted">B</span>
          </label>
        )}
        {r.scope !== 'market' && (
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={r.extended} onChange={(e) => onChange({ extended: e.target.checked })} />
            <span>Pre-market and after hours</span>
          </label>
        )}
      </div>
      {r.scope === 'watchlist' && (
        <div className="pl-6">
          <ListPicker value={r.lists ?? 'all'} onChange={(lists) => onChange({ lists })} />
        </div>
      )}
    </div>
  );
}
