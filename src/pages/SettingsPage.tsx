import { useState } from 'react';
import { Cloud, Download, LogOut, RefreshCw, Upload } from 'lucide-react';
import { useAuth } from '../store/sync';
import { useSettings, type Theme } from '../store/settings';
import { Toggle, toast, confirmDialog } from '../components/ui';
import { useAsync } from '../hooks/common';
import { api } from '../lib/api';
import { downloadFile, timeAgo } from '../lib/format';
import { PageHeader } from '../components/PageHeader';

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-3 rounded-lg border border-line p-3 md:mb-4 md:p-4">
      <h2 className="mb-1.5 font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Account() {
  const auth = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [busy, setBusy] = useState(false);
  if (auth.user)
    return (
      <Card title="Account & sync">
        <div className="flex items-center gap-3">
          <Cloud className="text-accent" size={22} />
          <div className="flex-1">
            <div className="font-medium">Signed in as {auth.user.username}</div>
            <div className="text-xs text-muted">
              Watchlists, layouts, drawings, alerts, screens and paper trades sync across your devices.
              {auth.lastSync ? ` Last synced ${timeAgo(auth.lastSync)}.` : ''}
            </div>
          </div>
          <button className="btn-outline" onClick={() => auth.refresh().then(() => toast('Synced', undefined, 'success'))} disabled={auth.syncing}>
            <RefreshCw size={14} className={auth.syncing ? 'animate-spin' : ''} /> Sync
          </button>
          <button className="btn-ghost" onClick={() => auth.logout()}>
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </Card>
    );
  return (
    <Card title="Account & sync">
      <p className="mb-3 text-sm text-muted">
        Everything works without an account (saved in this browser). Sign in to sync watchlists, charts, drawings and alerts between your phone and computer.
      </p>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await auth.login(u, p, mode === 'register');
            toast(mode === 'register' ? 'Account created' : 'Signed in', undefined, 'success');
          } catch (err) {
            toast('Sign-in failed', (err as Error).message, 'error');
          } finally {
            setBusy(false);
          }
        }}
      >
        <input className="input h-10 flex-1" placeholder="Username" autoComplete="username" value={u} onChange={(e) => setU(e.target.value)} />
        <input className="input h-10 flex-1" placeholder="Password" type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={p} onChange={(e) => setP(e.target.value)} />
        <button className="btn-primary h-10" disabled={busy}>
          {mode === 'register' ? 'Create account' : 'Sign in'}
        </button>
      </form>
      {auth.registrationOpen && (
        <button className="mt-2 text-sm text-accent" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? 'No account? Create one' : 'Have an account? Sign in'}
        </button>
      )}
    </Card>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Ctrl/⌘ + K', 'Symbol search'],
  ['Type any letter (chart)', 'Change symbol'],
  ['Type a number (chart)', 'Change interval'],
  ['Space / Shift + Space', 'Next / previous symbol in active watchlist'],
  ['Alt + A', 'Create alert on active symbol'],
  ['Alt + T / H / V / F', 'Trend line / Horizontal / Vertical / Fib'],
  ['Alt + L / P / I', 'Toggle Log / Percent / Invert scale'],
  ['Alt + R', 'Reset chart view'],
  ['Ctrl/⌘ + Z / Y', 'Undo / redo drawings'],
  ['Delete', 'Remove selected drawing or watchlist row'],
  ['Esc', 'Cancel drawing / deselect'],
  ['↑ / ↓ (watchlist)', 'Previous / next symbol'],
  ['?', 'Show shortcuts on Supercharts'],
];

export default function SettingsPage() {
  const s = useSettings();
  const health = useAsync(() => api<{ stream: { providers: string[]; clients: number; symbols: number } }>('/health'), []);
  const exportAll = () => {
    const data: Record<string, unknown> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (k.startsWith('sv-') && k !== 'sv-token') data[k] = localStorage.getItem(k);
    }
    downloadFile(`stockview-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), 'application/json');
  };
  const importAll = (file: File) =>
    file.text().then(async (t) => {
      const data = JSON.parse(t) as Record<string, string>;
      if (!(await confirmDialog('Replace all local StockView data with this backup?'))) return;
      for (const [k, v] of Object.entries(data)) if (k.startsWith('sv-')) localStorage.setItem(k, v);
      location.reload();
    });
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Settings" back />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto max-w-3xl p-3 md:p-6">
        <Account />
        <Card title="Appearance">
          <div className="mb-2 flex gap-2">
            {(['dark', 'light', 'system'] as Theme[]).map((t) => (
              <button key={t} className={`chip h-9 flex-1 justify-center capitalize ${s.theme === t ? 'active' : ''}`} onClick={() => s.set({ theme: t })}>
                {t}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between py-1.5">
            <span>Up / down colors</span>
            <span className="flex items-center gap-2">
              <input type="color" value={s.upColor} onChange={(e) => s.set({ upColor: e.target.value })} />
              <input type="color" value={s.downColor} onChange={(e) => s.set({ downColor: e.target.value })} />
              <button className="text-xs text-accent" onClick={() => s.set({ upColor: '#089981', downColor: '#f23645' })}>
                Reset
              </button>
            </span>
          </div>
          <Toggle label="Show company logos" checked={s.logoIcons} onChange={(v) => s.set({ logoIcons: v })} />
        </Card>
        <Card title="Watchlist">
          <Toggle label="Chart preview next to each symbol" checked={s.showSparklines} onChange={(v) => s.set({ showSparklines: v })} />
          {s.showSparklines ? (
            <>
              <label className="flex items-center justify-between py-1.5">
                <span>Preview range</span>
                <select className="input" value={s.sparkRange} onChange={(e) => s.set({ sparkRange: e.target.value as '1d' })}>
                  <option value="1d">1 day</option>
                  <option value="5d">5 days</option>
                  <option value="1mo">1 month</option>
                </select>
              </label>
              <label className="flex items-center justify-between py-1.5">
                <span>Preview height</span>
                <select className="input" value={s.sparkHeight} onChange={(e) => s.set({ sparkHeight: e.target.value as 'md' })}>
                  <option value="sm">Small</option>
                  <option value="md">Medium</option>
                  <option value="lg">Large</option>
                  <option value="xl">Extra large</option>
                </select>
              </label>
            </>
          ) : (
            <Toggle label="Compact rows" checked={s.compactRows} onChange={(v) => s.set({ compactRows: v })} />
          )}
          <Toggle label="Show pre/post-market prices" checked={s.watchlistColumns.extended} onChange={(v) => s.set({ watchlistColumns: { ...s.watchlistColumns, extended: v } })} />
          <label className="flex items-center justify-between py-1.5">
            <span>Mobile change badge shows</span>
            <select className="input" value={s.watchlistDisplay} onChange={(e) => s.set({ watchlistDisplay: e.target.value as 'percent' })}>
              <option value="percent">% change</option>
              <option value="change">Price change</option>
              <option value="marketCap">Market cap</option>
            </select>
          </label>
        </Card>
        <Card title="Charts">
          <Toggle label="Extended hours (pre/post-market bars)" checked={s.extendedHours} onChange={(v) => s.set({ extendedHours: v })} />
          <Toggle label="Volume" checked={s.showVolume} onChange={(v) => s.set({ showVolume: v })} />
          <Toggle label="Grid lines" checked={s.showGrid} onChange={(v) => s.set({ showGrid: v })} />
          <Toggle label="Symbol watermark" checked={s.showWatermark} onChange={(v) => s.set({ showWatermark: v })} />
          <Toggle label="Countdown to bar close" checked={s.showBarCountdown} onChange={(v) => s.set({ showBarCountdown: v })} />
          <Toggle label="Previous close line" checked={s.showPrevClose} onChange={(v) => s.set({ showPrevClose: v })} />
          <Toggle label="Dividend & split markers" checked={s.showDividends} onChange={(v) => s.set({ showDividends: v })} />
          <Toggle label="Candle borders" checked={s.candleBorders} onChange={(v) => s.set({ candleBorders: v })} />
          <label className="flex items-center justify-between py-1.5">
            <span>Time zone</span>
            <select className="input" value={s.timezone} onChange={(e) => s.set({ timezone: e.target.value })}>
              <option value="exchange">Exchange</option>
              <option value="local">Local (browser)</option>
              <option value="UTC">UTC</option>
              {['America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin', 'Asia/Tokyo', 'Asia/Hong_Kong', 'Australia/Sydney'].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
        </Card>
        <Card title="Notifications">
          <Toggle label="Browser notifications for alerts" checked={s.notifications} onChange={(v) => { s.set({ notifications: v }); if (v && 'Notification' in window) Notification.requestPermission(); }} />
          <Toggle label="Alert sound" checked={s.sound} onChange={(v) => s.set({ sound: v })} />
        </Card>
        <Card title="Backup">
          <div className="flex flex-wrap gap-2">
            <button className="btn-outline" onClick={exportAll}>
              <Download size={15} /> Export all data
            </button>
            <label className="btn-outline cursor-pointer">
              <Upload size={15} /> Import backup
              <input type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importAll(e.target.files[0])} />
            </label>
            <button
              className="btn-ghost text-down"
              onClick={async () => {
                if (await confirmDialog('Delete all local StockView data (watchlists, layouts, drawings, alerts, paper account)?')) {
                  Object.keys(localStorage)
                    .filter((k) => k.startsWith('sv-'))
                    .forEach((k) => localStorage.removeItem(k));
                  location.reload();
                }
              }}
            >
              Clear local data
            </button>
          </div>
        </Card>
        <Card title="Market data">
          <div className="space-y-1 text-sm">
            <div>
              Streaming providers: <span className="font-medium">{health.data?.stream.providers.join(', ') ?? '…'}</span>
            </div>
            <div className="text-muted">
              Quotes stream in real time where the provider allows (most US stocks, ETFs, crypto and FX). Some exchanges, indices and futures are delayed by the provider; the delay is shown on each symbol page. See README → “Market data options” for upgrading to direct real-time feeds.
            </div>
          </div>
        </Card>
        <Card title="Keyboard shortcuts">
          {SHORTCUTS.map(([k, v]) => (
            <div key={k} className="flex justify-between border-b border-line py-1.5 text-sm last:border-0">
              <span className="text-muted">{v}</span>
              <kbd className="rounded bg-panel2 px-2 text-xs">{k}</kbd>
            </div>
          ))}
        </Card>
        <p className="pb-8 text-center text-xs text-muted">
          StockView · charts powered by TradingView Lightweight Charts™ · data from Yahoo Finance. Not investment advice.
        </p>
      </div>
      </div>
    </div>
  );
}
