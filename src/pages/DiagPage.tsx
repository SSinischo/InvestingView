import { useEffect, useRef, useState } from 'react';
import { Copy, ImagePlus, Send, X } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { toast } from '../components/ui';
import { useKeyboardInset } from '../hooks/common';
import { diagErrors, diagEvents, logDiag, type DiagEvent } from '../lib/diagLog';
import { sendDiagReport, useAuth } from '../store/sync';
import { useSettings } from '../store/settings';

/**
 * Settings > Diagnostics: what this device reports about its screen, viewport, safe areas and keyboard, live, plus
 * the event log kept since launch (src/lib/diagLog.ts). "Send report" uploads it with a note and optional screenshots
 * under the signed-in account, so a layout problem on a phone can be looked at without moving files off it.
 */

/** CSS lengths measured by probe elements: what env(), the viewport units and the app's own variables resolve to. */
function probe() {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;';
  const css: Record<string, string> = {
    'safe-top': 'padding-top: env(safe-area-inset-top, 0px)',
    'safe-right': 'padding-top: env(safe-area-inset-right, 0px)',
    'safe-bottom': 'padding-top: env(safe-area-inset-bottom, 0px)',
    'safe-left': 'padding-top: env(safe-area-inset-left, 0px)',
    '--safe-top': 'padding-top: var(--safe-top)',
    '--safe-bottom': 'padding-top: var(--safe-bottom)',
    '100vh': 'height: 100vh',
    '100svh': 'height: 100svh',
    '100lvh': 'height: 100lvh',
    '100dvh': 'height: 100dvh',
    '--app-h': 'height: var(--app-h, 0px)',
    '--dvh x100': 'height: calc(var(--dvh) * 100)',
  };
  const out: Record<string, number> = {};
  for (const [k, rule] of Object.entries(css)) {
    const el = document.createElement('div');
    el.style.cssText = rule;
    box.appendChild(el);
  }
  document.body.appendChild(box);
  Object.keys(css).forEach((k, i) => {
    const el = box.children[i] as HTMLElement;
    const cs = getComputedStyle(el);
    out[k] = Math.round(parseFloat(k.startsWith('safe') || k.startsWith('--safe') ? cs.paddingTop : cs.height) * 10) / 10;
  });
  box.remove();
  return out;
}

function snapshot(kb: { inset: number; height: number; top: number }) {
  const vv = window.visualViewport;
  const html = document.documentElement;
  const main = document.querySelector('main')?.getBoundingClientRect();
  const mq = (q: string) => matchMedia(q).matches;
  return {
    time: new Date().toISOString(),
    path: location.pathname,
    build: [...document.scripts].map((s) => s.src).find((s) => s.includes('/assets/'))?.split('/').pop() ?? 'dev',
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: { displayModeStandalone: mq('(display-mode: standalone)'), navigatorStandalone: (navigator as Navigator & { standalone?: boolean }).standalone ?? null },
    htmlClass: html.className,
    window: { innerWidth, innerHeight, outerWidth, outerHeight, scrollX, scrollY, devicePixelRatio },
    documentElement: { clientWidth: html.clientWidth, clientHeight: html.clientHeight },
    visualViewport: vv ? { width: vv.width, height: vv.height, offsetTop: vv.offsetTop, offsetLeft: vv.offsetLeft, pageTop: vv.pageTop, scale: vv.scale } : null,
    screen: { width: screen.width, height: screen.height, availWidth: screen.availWidth, availHeight: screen.availHeight, orientation: screen.orientation?.type ?? null },
    media: {
      portrait: mq('(orientation: portrait)'),
      pointerCoarse: mq('(pointer: coarse)'),
      hover: mq('(hover: hover)'),
      dark: mq('(prefers-color-scheme: dark)'),
      reducedMotion: mq('(prefers-reduced-motion: reduce)'),
    },
    css: probe(),
    mainRect: main ? { top: Math.round(main.top), bottom: Math.round(main.bottom), height: Math.round(main.height) } : null,
    keyboardInset: kb,
    activeElement: document.activeElement ? document.activeElement.tagName.toLowerCase() : null,
    notifications: typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
    serviceWorker: !!navigator.serviceWorker?.controller,
    settings: (() => {
      const s = useSettings.getState();
      return { theme: s.theme, uiScale: s.uiScale, uiDensity: s.uiDensity, standaloneTopGap: s.standaloneTopGap, chartLandscape: s.chartLandscape };
    })(),
  };
}

/** Screenshots are shrunk to at most 1600px on the long side as JPEG, a few hundred KB each. */
async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c.toDataURL('image/jpeg', 0.82);
}

const fmtTime = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour12: false }) + '.' + String(t % 1000).padStart(3, '0');
const eventLine = (e: DiagEvent) =>
  `${fmtTime(e.t)} ${e.type.padEnd(13)} in ${e.iw}x${e.ih}${e.vh !== undefined ? ` vv ${e.vw}x${e.vh} top ${e.vt}` : ''}${e.sy ? ` sy ${e.sy}` : ''}${e.el ? ` ${e.el}` : ''}${e.type === 'route' || e.type === 'launch' ? ` ${e.path}` : ''}`;

export default function DiagPage() {
  const user = useAuth((s) => s.user);
  const kb = useKeyboardInset(true);
  const [snap, setSnap] = useState(() => snapshot(kb));
  const [events, setEvents] = useState(diagEvents);
  const [note, setNote] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('sv-diag-sent') ?? '[]');
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const kbRef = useRef(kb);
  kbRef.current = kb;

  // Live: re-probe on viewport/resize events; refresh the event list on a gentle timer without mutating the DOM.
  useEffect(() => {
    const refreshSnap = () => {
      setSnap(snapshot(kbRef.current));
      setEvents(diagEvents());
    };
    const id = setInterval(() => setEvents(diagEvents()), 1000);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', refreshSnap);
    vv?.addEventListener('scroll', refreshSnap);
    addEventListener('resize', refreshSnap);
    return () => {
      clearInterval(id);
      vv?.removeEventListener('resize', refreshSnap);
      vv?.removeEventListener('scroll', refreshSnap);
      removeEventListener('resize', refreshSnap);
    };
  }, []);

  const report = () => ({ note, snapshot: snapshot(kbRef.current), events: diagEvents(), errors: diagErrors() });

  const send = async () => {
    setSending(true);
    try {
      logDiag('diag-send');
      const { id } = await sendDiagReport(report(), images);
      const next = [id, ...sent].slice(0, 10);
      setSent(next);
      localStorage.setItem('sv-diag-sent', JSON.stringify(next));
      setNote('');
      setImages([]);
      toast('Report sent', `Report #${id}`, 'success');
    } catch (e) {
      toast("Couldn't send the report", (e as Error).message, 'error', 8000);
    } finally {
      setSending(false);
    }
  };

  const rows: [string, string][] = [
    ['Window (inner)', `${snap.window.innerWidth} × ${snap.window.innerHeight}`],
    ['Visual viewport', snap.visualViewport ? `${Math.round(snap.visualViewport.width)} × ${Math.round(snap.visualViewport.height)}, top ${Math.round(snap.visualViewport.offsetTop)}, scale ${snap.visualViewport.scale}` : '—'],
    ['Document', `${snap.documentElement.clientWidth} × ${snap.documentElement.clientHeight}, scrollY ${Math.round(snap.window.scrollY)}`],
    ['Screen', `${snap.screen.width} × ${snap.screen.height} @${snap.window.devicePixelRatio}x, ${snap.screen.orientation ?? (snap.media.portrait ? 'portrait' : 'landscape')}`],
    ['Safe area (t r b l)', `${snap.css['safe-top']} ${snap.css['safe-right']} ${snap.css['safe-bottom']} ${snap.css['safe-left']}`],
    ['App --safe-top / bottom', `${snap.css['--safe-top']} / ${snap.css['--safe-bottom']}`],
    ['vh / svh / lvh / dvh', `${snap.css['100vh']} / ${snap.css['100svh']} / ${snap.css['100lvh']} / ${snap.css['100dvh']}`],
    ['App --app-h / --dvh×100', `${snap.css['--app-h'] || '—'} / ${snap.css['--dvh x100']}`],
    ['Main area', snap.mainRect ? `top ${snap.mainRect.top}, bottom ${snap.mainRect.bottom}` : '—'],
    ['Keyboard', kb.inset ? `${kb.inset}px, ${kb.height}px left above it, top ${kb.top}` : 'closed'],
    ['Home-screen app', snap.standalone.displayModeStandalone || snap.standalone.navigatorStandalone ? 'yes' : 'no (browser)'],
    ['Build', snap.build],
  ];

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Diagnostics" back="/settings" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl p-3">
          <p className="mb-3 text-sm text-muted">
            Something look wrong? Make it happen anywhere in the app, then come back here and send a report: it includes the last few minutes of screen, keyboard and
            rotation changes. Add a note and screenshots from your Photos if it helps.
          </p>

          <section className="mb-3 rounded-lg border border-line">
            {rows.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 border-b border-line px-3 py-1.5 text-[13px] last:border-0">
                <span className="shrink-0 text-muted">{k}</span>
                <span className="tabular min-w-0 text-right">{v}</span>
              </div>
            ))}
          </section>

          <label className="mb-1 block text-xs font-semibold uppercase text-muted">Keyboard test</label>
          <input className="input mb-3 h-10 w-full" placeholder="Tap here to open the keyboard; the values above update live" enterKeyHint="done" />

          <label className="mb-1 block text-xs font-semibold uppercase text-muted">What happened?</label>
          <textarea
            className="input mb-2 min-h-[72px] w-full resize-y py-1.5 text-sm"
            placeholder="e.g. adding a stock, the search bar slid up under the status bar"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />

          <div className="mb-3 flex flex-wrap items-center gap-2">
            {images.map((src, i) => (
              <div key={i} className="relative">
                <img src={src} alt="" className="h-24 rounded border border-line" />
                <button
                  className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full bg-panel2 text-fg shadow"
                  aria-label="Remove screenshot"
                  onClick={() => setImages(images.filter((_, j) => j !== i))}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            {images.length < 4 && (
              <label className="btn-outline cursor-pointer">
                <ImagePlus size={15} /> Add screenshot
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={async (e) => {
                    const files = [...(e.target.files ?? [])].slice(0, 4 - images.length);
                    e.target.value = '';
                    try {
                      const shrunk = await Promise.all(files.map(shrink));
                      setImages((cur) => [...cur, ...shrunk].slice(0, 4));
                    } catch {
                      toast("Couldn't read that image", undefined, 'error');
                    }
                  }}
                />
              </label>
            )}
          </div>

          <div className="mb-2 flex flex-wrap gap-2">
            <button className="btn-primary" disabled={sending || !user} onClick={send}>
              <Send size={15} /> {sending ? 'Sending…' : 'Send report'}
            </button>
            <button
              className="btn-outline"
              onClick={() =>
                navigator.clipboard
                  ?.writeText(JSON.stringify(report(), null, 1))
                  .then(() => toast('Report copied'))
                  .catch(() => toast("Couldn't copy", undefined, 'error'))
              }
            >
              <Copy size={15} /> Copy as text
            </button>
          </div>
          {!user && <p className="mb-3 text-xs text-down">Sign in (Settings › Account & sync) to send reports; they're stored under your account.</p>}
          {sent.length > 0 && <p className="mb-3 text-xs text-muted">Sent from this device: {sent.map((id) => `#${id}`).join(', ')}</p>}

          <details className="mb-6 rounded-lg border border-line">
            <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">
              Event log ({events.length}){diagErrors().length ? ` · ${diagErrors().length} errors` : ''}
            </summary>
            <pre className="max-h-80 overflow-auto whitespace-pre px-3 pb-3 text-[10.5px] leading-4 text-muted">
              {diagErrors()
                .map((e) => `${fmtTime(e.t)} ERROR ${e.msg}`)
                .concat(events.slice(-120).reverse().map(eventLine))
                .join('\n')}
            </pre>
          </details>
        </div>
      </div>
    </div>
  );
}
