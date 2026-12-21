/**
 * A small always-on recorder for Settings > Diagnostics: the last few hundred viewport, keyboard, focus, rotation
 * and visibility events (with the sizes at that moment) and recent script errors, kept in memory only. Reproduce a
 * layout problem anywhere in the app, then open Diagnostics and send: the log shows what the phone reported while it
 * happened. Installed once from main.tsx; costs one small object per event.
 */
export interface DiagEvent {
  t: number;
  type: string;
  path: string;
  /** innerWidth x innerHeight */
  iw: number;
  ih: number;
  /** visualViewport width, height, offsetTop, pageTop, scale */
  vw?: number;
  vh?: number;
  vt?: number;
  vp?: number;
  vs?: number;
  /** window.scrollY */
  sy: number;
  /** Focused element, for focus events */
  el?: string;
}

const MAX_EVENTS = 300;
const events: DiagEvent[] = [];
const errors: { t: number; msg: string }[] = [];
let installed = false;
let lastScrollLog = 0;

const r1 = (n: number) => Math.round(n * 10) / 10;
const describe = (el: Element | null) =>
  el ? `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''}${(el as HTMLInputElement).placeholder ? `("${(el as HTMLInputElement).placeholder.slice(0, 30)}")` : ''}` : undefined;

export function logDiag(type: string, extra: Partial<DiagEvent> = {}) {
  const vv = window.visualViewport;
  events.push({
    t: Date.now(),
    type,
    path: location.pathname,
    iw: innerWidth,
    ih: innerHeight,
    ...(vv ? { vw: r1(vv.width), vh: r1(vv.height), vt: r1(vv.offsetTop), vp: r1(vv.pageTop), vs: r1(vv.scale) } : {}),
    sy: r1(scrollY),
    ...extra,
  });
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
}

export function installDiagLog() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const vv = window.visualViewport;
  vv?.addEventListener('resize', () => logDiag('vv-resize'));
  // Panning fires many scroll events; one every 80ms is plenty to follow it.
  vv?.addEventListener('scroll', () => {
    const now = Date.now();
    if (now - lastScrollLog < 80) return;
    lastScrollLog = now;
    logDiag('vv-scroll');
  });
  addEventListener('resize', () => logDiag('resize'));
  addEventListener('orientationchange', () => logDiag('orientation'));
  document.addEventListener('visibilitychange', () => logDiag(`visibility-${document.visibilityState}`));
  document.addEventListener('focusin', (e) => logDiag('focusin', { el: describe(e.target as Element) }));
  document.addEventListener('focusout', (e) => logDiag('focusout', { el: describe(e.target as Element) }));
  addEventListener('error', (e) => pushError(`${e.message} @ ${(e.filename ?? '').split('/').pop()}:${e.lineno}:${e.colno}`));
  addEventListener('unhandledrejection', (e) => pushError(`unhandled rejection: ${String((e.reason as Error)?.message ?? e.reason)}`));
  logDiag('launch');
}

function pushError(msg: string) {
  errors.push({ t: Date.now(), msg: msg.slice(0, 500) });
  if (errors.length > 30) errors.shift();
}

export const diagEvents = () => events.slice();
export const diagErrors = () => errors.slice();
