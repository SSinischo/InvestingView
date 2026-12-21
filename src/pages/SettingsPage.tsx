import { useState } from 'react';
import { Activity, Cloud, Download, LogOut, RefreshCw, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import { accountIdKind, minPasswordLength, useAuth } from '../store/sync';
import {
  cleanMobileTabs,
  DEFAULT_MOBILE_TABS,
  MOBILE_TAB_IDS,
  useSettings,
  type MobileTabId,
  type Theme,
  type UiDensity,
  type UiScale,
} from '../store/settings';
import { Toggle, toast, confirmDialog } from '../components/ui';
import { displaySymbol, downloadFile, timeAgo } from '../lib/format';
import { PageHeader } from '../components/PageHeader';
import { DataSources } from '../components/DataSources';
import { WatchlistDisplayOptions, resetWatchlistDisplay } from '../components/watchlistDisplay';
import { VolumeBarOptions } from '../components/chart/VolumeBarOptions';
import { MarketStripEditor, useStripSymbols } from '../components/MarketStrip';
import { PushSettings } from '../components/PushSettings';
import { NotifySettings } from '../components/NotifySettings';

const TAB_LABELS: Record<MobileTabId, string> = {
  '/': 'Watchlist',
  '/markets': 'Markets',
  '/chart': 'Chart',
  '/screener': 'Screener',
  '/options': 'Options',
  '/portfolio': 'Paper',
  '/alerts': 'Alerts',
  '/heatmap': 'Heatmap',
  '/news': 'News',
  '/calendar': 'Calendar',
};

const COLOR_PRESETS: { label: string; up: string; down: string }[] = [
  { label: 'Classic', up: '#089981', down: '#f23645' },
  { label: 'Colorblind', up: '#2962ff', down: '#ff9800' },
  { label: 'Red up', up: '#f23645', down: '#089981' },
];

const ACCENT_PRESETS: [string, string][] = [
  ['Blue', '#2962ff'],
  ['Indigo', '#6366f1'],
  ['Emerald', '#10b981'],
  ['Amber', '#f59e0b'],
  ['Rose', '#f43f5e'],
  ['Violet', '#8b5cf6'],
];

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
        <div className="flex flex-wrap items-center gap-3">
          <Cloud className="shrink-0 text-accent" size={22} />
          <div className="min-w-0 flex-1 basis-40">
            <div className="truncate font-medium">Signed in as {auth.user.username}</div>
            <div className="text-xs text-muted">
              Watchlists, layouts, drawings, alerts, screens and paper trades sync across your devices.
              {auth.lastSync ? ` Last synced ${timeAgo(auth.lastSync)}.` : ''}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button className="btn-outline" onClick={() => auth.refresh().then(() => toast('Synced', undefined, 'success'))} disabled={auth.syncing}>
              <RefreshCw size={14} className={auth.syncing ? 'animate-spin' : ''} /> Sync
            </button>
            <button className="btn-ghost" onClick={() => auth.logout()}>
              <LogOut size={14} /> Sign out
            </button>
          </div>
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
        <input
          className="input h-10 min-w-[140px] flex-1"
          placeholder={accountIdKind === 'email' ? 'Email' : 'Username'}
          type={accountIdKind === 'email' ? 'email' : 'text'}
          autoComplete={accountIdKind === 'email' ? 'email' : 'username'}
          autoCapitalize="none"
          required
          value={u}
          onChange={(e) => setU(e.target.value)}
        />
        <input
          className="input h-10 min-w-[140px] flex-1"
          placeholder={mode === 'register' ? `Password (${minPasswordLength}+ characters)` : 'Password'}
          type="password"
          autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
          minLength={mode === 'register' ? minPasswordLength : undefined}
          required
          value={p}
          onChange={(e) => setP(e.target.value)}
        />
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

/** Device-local state, not user data: the token, the cached quotes and whether this host has /ws. */
const NOT_BACKED_UP = new Set(['sv-token', 'sv-quotes', 'sv-no-ws']);

export default function SettingsPage() {
  const s = useSettings();
  const exportAll = () => {
    const data: Record<string, unknown> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (!k.startsWith('sv-') || NOT_BACKED_UP.has(k)) continue;
      if (k === 'sv-feeds') {
        // Strip device-local API keys from backup exports.
        try {
          const parsed = JSON.parse(localStorage.getItem(k) || '{}');
          if (parsed?.state) parsed.state.finnhubKey = '';
          data[k] = JSON.stringify(parsed);
        } catch {
          /* ignore */
        }
        continue;
      }
      data[k] = localStorage.getItem(k);
    }
    downloadFile(`stonksview-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), 'application/json');
  };
  const importAll = (file: File) =>
    file.text().then(async (t) => {
      let data: Record<string, string>;
      try {
        data = JSON.parse(t) as Record<string, string>;
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid backup format');
      } catch {
        toast('Import failed', 'Could not parse backup JSON file.', 'error');
        return;
      }
      const entries = Object.entries(data).filter(([k, v]) => k.startsWith('sv-') && !NOT_BACKED_UP.has(k) && typeof v === 'string');
      if (!entries.length) {
        toast('Import failed', 'No StonksView data found in that file.', 'error');
        return;
      }
      if (!(await confirmDialog('Replace all local StonksView data with this backup?'))) return;
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('sv-') && !NOT_BACKED_UP.has(k)) localStorage.removeItem(k);
      }
      const now = Date.now();
      for (const [k, v] of entries) {
        // Bump updatedAt on persisted Zustand stores so cloud sync pushes the restored backup instead of reverting it.
        let out = v;
        try {
          const parsed = JSON.parse(v);
          if (parsed && typeof parsed === 'object' && parsed.state && typeof parsed.state === 'object' && 'updatedAt' in parsed.state) {
            parsed.state.updatedAt = now;
            out = JSON.stringify(parsed);
          }
        } catch {
          /* non-JSON string value */
        }
        localStorage.setItem(k, out);
      }
      location.reload();
    });
  const mobileTabs = cleanMobileTabs(s.mobileTabs);
  const stripSymbols = useStripSymbols();
  const [stripEditor, setStripEditor] = useState(false);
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
          <Toggle label="OLED pure black (dark theme)" checked={s.oledBlack} onChange={(v) => s.set({ oledBlack: v })} />
          <div className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span>Accent color</span>
            <span className="flex items-center gap-1.5">
              {ACCENT_PRESETS.map(([name, hex]) => (
                <button
                  key={hex}
                  title={name}
                  className={`h-6 w-6 rounded-full border-2 ${s.accentColor.toLowerCase() === hex ? 'border-fg scale-110' : 'border-transparent'}`}
                  style={{ background: hex }}
                  onClick={() => s.set({ accentColor: hex })}
                />
              ))}
              <input type="color" value={s.accentColor} onChange={(e) => s.set({ accentColor: e.target.value })} />
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span>Up / down colors</span>
            <span className="flex flex-wrap items-center gap-1.5">
              {COLOR_PRESETS.map((p) => (
                <button
                  key={p.label}
                  className={`chip h-6 px-2 text-[11px] ${s.upColor.toLowerCase() === p.up && s.downColor.toLowerCase() === p.down ? 'active' : ''}`}
                  onClick={() => s.set({ upColor: p.up, downColor: p.down })}
                >
                  {p.label}
                </button>
              ))}
              <input type="color" value={s.upColor} onChange={(e) => s.set({ upColor: e.target.value })} />
              <input type="color" value={s.downColor} onChange={(e) => s.set({ downColor: e.target.value })} />
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span>Text size</span>
            <div className="flex flex-wrap gap-1">
              {([['sm', 'Small'], ['md', 'Default'], ['lg', 'Large'], ['xl', 'XL']] as [UiScale, string][]).map(([id, label]) => (
                <button key={id} className={`chip h-7 ${s.uiScale === id ? 'active' : ''}`} onClick={() => s.set({ uiScale: id })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 py-1.5">
            <span>UI density</span>
            <div className="flex gap-1">
              {([['normal', 'Default'], ['compact', 'Compact']] as [UiDensity, string][]).map(([id, label]) => (
                <button key={id} className={`chip h-7 ${s.uiDensity === id ? 'active' : ''}`} onClick={() => s.set({ uiDensity: id })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <Toggle label="Show company logos" checked={s.logoIcons} onChange={(v) => s.set({ logoIcons: v })} />
          <Toggle label="Haptic feedback on touch gestures" checked={s.haptics} onChange={(v) => s.set({ haptics: v })} />
        </Card>
        <Card title="Mobile & layout">
          <div className="py-1.5">
            <div className="mb-1.5 flex items-center justify-between">
              <div>
                <div>Bottom tab bar (4 slots + Menu)</div>
                <div className="text-xs text-muted">Pick which tabs appear along the bottom on phones</div>
              </div>
              <button className="text-xs text-accent" onClick={() => s.set({ mobileTabs: [...DEFAULT_MOBILE_TABS] })}>
                Reset
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {mobileTabs.map((tabId, idx) => (
                <label key={idx} className="block">
                  <span className="text-[11px] text-muted">Tab {idx + 1}</span>
                  <select
                    className="input mt-0.5 h-8 w-full text-xs"
                    value={tabId}
                    onChange={(e) => {
                      const nextId = e.target.value as MobileTabId;
                      const next = [...mobileTabs];
                      const swapIdx = next.indexOf(nextId);
                      if (swapIdx >= 0) next[swapIdx] = tabId;
                      next[idx] = nextId;
                      s.set({ mobileTabs: next });
                    }}
                  >
                    {MOBILE_TAB_IDS.map((id) => (
                      <option key={id} value={id}>
                        {TAB_LABELS[id]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>
          <label className="flex items-center justify-between py-1.5">
            <span>Mobile start screen</span>
            <select className="input" value={s.mobileStartTab} onChange={(e) => s.set({ mobileStartTab: e.target.value as MobileTabId })}>
              {MOBILE_TAB_IDS.map((id) => (
                <option key={id} value={id}>
                  {TAB_LABELS[id]}
                </option>
              ))}
            </select>
          </label>
          <Toggle label="Hide bottom tabs on Supercharts (full-screen chart)" checked={s.hideTabsOnChart} onChange={(v) => s.set({ hideTabsOnChart: v })} />
          <label className="flex items-center justify-between gap-3 py-1.5">
            <div>
              <div>Open Supercharts in landscape</div>
              <div className="text-xs text-muted">Ignores device rotation; upright again while typing</div>
            </div>
            <select className="input" value={s.chartLandscape} onChange={(e) => s.set({ chartLandscape: e.target.value as 'off' | 'cw' | 'ccw' })}>
              <option value="off">Off</option>
              <option value="cw">Phone turned left</option>
              <option value="ccw">Phone turned right</option>
            </select>
          </label>
          <div className="flex items-center justify-between gap-3 py-1.5">
            <div>
              <div>Home-screen top clearance (iOS)</div>
              <div className="text-xs text-muted">{s.standaloneTopGap === null ? 'Auto (14px)' : `${s.standaloneTopGap}px`} below status bar</div>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={28}
                step={2}
                value={s.standaloneTopGap ?? 14}
                onChange={(e) => s.set({ standaloneTopGap: Number(e.target.value) })}
                className="w-24 accent-[var(--sv-accent)]"
              />
              {s.standaloneTopGap !== null && (
                <button className="text-xs text-accent" onClick={() => s.set({ standaloneTopGap: null })}>
                  Auto
                </button>
              )}
            </div>
          </div>
          <Toggle
            label={
              <span>
                <span className="block">Reopen the last page (home-screen app)</span>
                <span className="block text-xs text-muted">Within 30 minutes of leaving. iOS can't tell a swiped-away app from one it closed in the background; off, every launch starts on the watchlist</span>
              </span>
            }
            checked={s.resumeLastPage}
            onChange={(v) => s.set({ resumeLastPage: v })}
          />
          <Toggle label="Show market index strip" checked={s.showMarketStrip} onChange={(v) => s.set({ showMarketStrip: v })} />
          {s.showMarketStrip && (
            <div className="flex items-center justify-between gap-3 py-1.5">
              <div className="min-w-0">
                <div>Market strip symbols</div>
                <div className="truncate text-xs text-muted">
                  {stripSymbols.length ? stripSymbols.map(displaySymbol).join(', ') : 'None'}
                </div>
              </div>
              <button className="btn-outline shrink-0" onClick={() => setStripEditor(true)}>
                Customize…
              </button>
            </div>
          )}
          <MarketStripEditor open={stripEditor} onClose={() => setStripEditor(false)} />
        </Card>
        <section className="mb-3 overflow-hidden rounded-lg border border-line md:mb-4">
          <div className="flex items-center justify-between px-3 pt-3 md:px-4 md:pt-4">
            <h2 className="font-semibold">Watchlist display</h2>
            <button className="text-xs text-accent" onClick={resetWatchlistDisplay}>
              Reset
            </button>
          </div>
          <WatchlistDisplayOptions scope="all" />
        </section>
        <Card title="Charts">
          <Toggle label="Extended hours (pre/post-market bars)" checked={s.extendedHours} onChange={(v) => s.set({ extendedHours: v })} />
          <Toggle label="Volume" checked={s.showVolume} onChange={(v) => s.set({ showVolume: v })} />
          <Toggle label="Grid lines" checked={s.showGrid} onChange={(v) => s.set({ showGrid: v })} />
          <Toggle label="Symbol watermark" checked={s.showWatermark} onChange={(v) => s.set({ showWatermark: v })} />
          <Toggle label="Countdown to bar close" checked={s.showBarCountdown} onChange={(v) => s.set({ showBarCountdown: v })} />
          <Toggle label="Previous close line" checked={s.showPrevClose} onChange={(v) => s.set({ showPrevClose: v })} />
          <Toggle label="Dividend & split markers" checked={s.showDividends} onChange={(v) => s.set({ showDividends: v })} />
          <Toggle label="Candle borders" checked={s.candleBorders} onChange={(v) => s.set({ candleBorders: v })} />
          <Toggle label="OHLC values in chart legend" checked={s.chartLegendOhlc} onChange={(v) => s.set({ chartLegendOhlc: v })} />
          <Toggle label="Indicator values in chart legend" checked={s.chartLegendIndValues} onChange={(v) => s.set({ chartLegendIndValues: v })} />
          <Toggle label="Indicator price-axis labels" checked={s.chartIndPriceLabels} onChange={(v) => s.set({ chartIndPriceLabels: v })} />
          <Toggle label="Collapse indicator list by default on mobile" checked={s.chartMobileCollapseInds} onChange={(v) => s.set({ chartMobileCollapseInds: v })} />
          <Toggle label="1D touch: change from the touched point to now" checked={s.chartScrubToNow} onChange={(v) => s.set({ chartScrubToNow: v })} />
          <Toggle label="Touch: snap to open, close, high, low and round times" checked={s.chartScrubSnap} onChange={(v) => s.set({ chartScrubSnap: v })} />
          <details className="group border-y border-line py-1.5">
            <summary className="flex cursor-pointer list-none items-center justify-between py-1">
              <span>
                Volume-weighted bars
                <span className="block text-xs text-muted">For the Volume candles and Equivolume chart types</span>
              </span>
              <span className="text-xs text-accent group-open:hidden">Edit</span>
              <span className="hidden text-xs text-accent group-open:inline">Done</span>
            </summary>
            <div className="pt-2">
              <VolumeBarOptions />
            </div>
          </details>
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
          <Toggle label="Show alerts as notifications while the app is open" checked={s.notifications} onChange={(v) => { s.set({ notifications: v }); if (v && 'Notification' in window) Notification.requestPermission(); }} />
          <Toggle label="Alert sound" checked={s.sound} onChange={(v) => s.set({ sound: v })} />
          <PushSettings />
          <NotifySettings />
        </Card>
        <Card title="Backup">
          <div className="flex flex-wrap gap-2">
            <button className="btn-outline" onClick={exportAll}>
              <Download size={15} /> Export all data
            </button>
            <label className="btn-outline cursor-pointer">
              <Upload size={15} /> Import backup
              <input
                type="file"
                accept="application/json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) importAll(f);
                }}
              />
            </label>
            <button
              className="btn-ghost text-down"
              onClick={async () => {
                if (await confirmDialog('Delete all local StonksView data (watchlists, layouts, drawings, alerts, paper account)?')) {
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
          <DataSources />
        </Card>
        <Card title="Diagnostics">
          <p className="mb-2 text-sm text-muted">Something on screen not right? Send a report of what this device reports about its screen and keyboard, with screenshots.</p>
          <Link to="/diag" className="btn-outline inline-flex">
            <Activity size={15} /> Open diagnostics
          </Link>
        </Card>
        <Card title="Keyboard shortcuts">
          {SHORTCUTS.map(([k, v]) => (
            <div key={k} className="flex items-center justify-between gap-3 border-b border-line py-1.5 text-sm last:border-0">
              <span className="min-w-0 text-muted">{v}</span>
              <kbd className="shrink-0 rounded bg-panel2 px-2 py-0.5 text-xs">{k}</kbd>
            </div>
          ))}
        </Card>
        <p className="pb-8 text-center text-xs text-muted">
          StonksView · charts powered by TradingView Lightweight Charts™ · data from Yahoo Finance. Not investment advice.
        </p>
      </div>
      </div>
    </div>
  );
}
