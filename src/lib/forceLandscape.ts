/**
 * Forced landscape for the mobile Supercharts page.
 *
 * Android (installed app or fullscreen) can lock the real screen orientation, so that is tried first. iOS has no
 * orientation lock for web pages, so while the device is held upright the whole <body> is rotated 90 degrees with
 * CSS instead (see `html.force-landscape` in index.css). <body> rather than the chart is rotated so that portalled
 * menus, sheets and dialogs, which all mount in <body>, turn with it.
 *
 * A CSS rotation changes nothing about how the browser reports geometry: event coordinates, getBoundingClientRect
 * and innerWidth/innerHeight stay in upright screen space, while the chart library, drawing layer and popovers
 * compute positions as `clientX - rect.left` against the rotated layout. While the rotation is on, those APIs are
 * patched to report the rotated frame's own coordinates, so every caller sees an ordinary landscape viewport.
 *
 * Text entry is the exception: the on-screen keyboard still opens along the upright bottom edge, so the rotation
 * is suspended while a text field has focus.
 */

/** Which way the page turns: 'cw' puts the top of the page along the screen's right edge (phone turned left). */
export type LandscapeDir = 'cw' | 'ccw';

type Frame = { dir: LandscapeDir; w: number; h: number };

/** Upright screen size and rotation while the CSS rotation is applied; null when it is not. */
let frame: Frame | null = null;
let wanted: LandscapeDir | null = null;
let suspended = false;
let patched = false;
let locked = false;

function toLocal(f: Frame, x: number, y: number): [number, number] {
  return f.dir === 'cw' ? [y, f.w - x] : [f.h - y, x];
}

function toScreen(f: Frame, x: number, y: number): [number, number] {
  return f.dir === 'cw' ? [f.w - y, x] : [y, f.h - x];
}

function rectToLocal(f: Frame, r: DOMRect): DOMRect {
  const [ax, ay] = toLocal(f, r.left, r.top);
  const [bx, by] = toLocal(f, r.right, r.bottom);
  return new DOMRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
}

/** Replace the x/y getter pair on `proto` with versions that map into the rotated frame. */
function patchPair(proto: object | undefined, xKey: string, yKey: string) {
  if (!proto) return;
  const dx = Object.getOwnPropertyDescriptor(proto, xKey);
  const dy = Object.getOwnPropertyDescriptor(proto, yKey);
  const gx = dx?.get;
  const gy = dy?.get;
  if (!gx || !gy) return;
  Object.defineProperty(proto, xKey, {
    ...dx,
    get(this: object) {
      return frame ? toLocal(frame, gx.call(this), gy.call(this))[0] : gx.call(this);
    },
  });
  Object.defineProperty(proto, yKey, {
    ...dy,
    get(this: object) {
      return frame ? toLocal(frame, gx.call(this), gy.call(this))[1] : gy.call(this);
    },
  });
}

/** Look a property up on the window object first, then along its prototype chain. */
function windowDescriptor(key: string): PropertyDescriptor | undefined {
  for (let o: object | null = window; o; o = Object.getPrototypeOf(o)) {
    const d = Object.getOwnPropertyDescriptor(o, key);
    if (d) return d;
  }
  return undefined;
}

function installPatches() {
  if (patched) return;
  patched = true;

  for (const proto of [Element.prototype, typeof Range !== 'undefined' ? Range.prototype : undefined]) {
    if (!proto) continue;
    const orig = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: Element & Range) {
      const r = orig.call(this);
      return frame ? rectToLocal(frame, r) : r;
    };
    const origRects = proto.getClientRects;
    if (origRects) {
      // lightweight-charts' fancy-canvas sizes bitmaps via getClientRects()[0] on Safari (no devicePixelContentBoxSize).
      proto.getClientRects = function (this: Element & Range) {
        const list = origRects.call(this);
        if (!frame || !list.length) return list;
        const mapped = Array.from(list, (r) => rectToLocal(frame!, r));
        return Object.assign(mapped, { item: (i: number) => mapped[i] ?? null }) as unknown as DOMRectList;
      };
    }
  }

  const pairs: [string, string][] = [
    ['clientX', 'clientY'],
    ['pageX', 'pageY'],
    ['x', 'y'],
  ];
  for (const [x, y] of pairs) patchPair(MouseEvent.prototype, x, y);
  if (typeof Touch !== 'undefined') for (const [x, y] of pairs.slice(0, 2)) patchPair(Touch.prototype, x, y);

  for (const name of ['elementFromPoint', 'elementsFromPoint'] as const) {
    const orig = Document.prototype[name] as (x: number, y: number) => unknown;
    if (!orig) continue;
    (Document.prototype as unknown as Record<string, unknown>)[name] = function (this: Document, x: number, y: number) {
      if (!frame) return orig.call(this, x, y);
      const [sx, sy] = toScreen(frame, x, y);
      return orig.call(this, sx, sy);
    };
  }

  // The rotated frame is as wide as the screen is tall, and the other way round.
  for (const [key, local] of [
    ['innerWidth', (f: Frame) => f.h],
    ['innerHeight', (f: Frame) => f.w],
  ] as const) {
    const d = windowDescriptor(key);
    const get = d?.get;
    if (!get || !d.configurable) continue;
    try {
      Object.defineProperty(window, key, {
        configurable: true,
        enumerable: d.enumerable,
        get() {
          return frame ? local(frame) : get.call(window);
        },
        set: d.set,
      });
    } catch {
      /* leave the browser's own value */
    }
  }
}

const portrait = () => matchMedia('(orientation: portrait)').matches;

function isTextField(el: Element | null): boolean {
  if (!el) return false;
  if ((el as HTMLElement).isContentEditable || el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  return !/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/i.test((el as HTMLInputElement).type);
}

/** Apply or remove the CSS rotation to match the current request, device orientation and focus. */
function sync() {
  const root = document.documentElement;
  const dir = wanted && !suspended && portrait() ? wanted : null;
  root.classList.remove('force-landscape', 'force-landscape-cw', 'force-landscape-ccw');
  frame = null;
  if (!dir) {
    root.style.removeProperty('--fl-w');
    root.style.removeProperty('--fl-h');
  } else {
    installPatches();
    // <html> is never rotated and spans the upright screen (iOS home-screen mode sizes it via --app-h).
    const r = root.getBoundingClientRect();
    const w = Math.round(r.width);
    const h = Math.round(r.height);
    root.style.setProperty('--fl-w', `${h}px`);
    root.style.setProperty('--fl-h', `${w}px`);
    root.classList.add('force-landscape', `force-landscape-${dir}`);
    frame = { dir, w, h };
  }
  // Charts and other size-dependent widgets listen for resize; the body's box just changed under them.
  window.dispatchEvent(new Event('resize'));
}

let resyncTimer: ReturnType<typeof setTimeout> | undefined;
function resyncSoon() {
  clearTimeout(resyncTimer);
  // Orientation changes report their final size a moment late on iOS.
  resyncTimer = setTimeout(() => wanted && sync(), 250);
}

function onResize(e: Event) {
  // Ignore the synthetic event sync() itself dispatches.
  if (e.isTrusted) resyncSoon();
}

function onFocusIn(e: FocusEvent) {
  if (!suspended && isTextField(e.target as Element)) {
    suspended = true;
    sync();
  }
}

function onFocusOut() {
  setTimeout(() => {
    if (suspended && !isTextField(document.activeElement)) {
      suspended = false;
      sync();
    }
  }, 120);
}

async function tryLock() {
  const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
  if (!o?.lock) return;
  try {
    await o.lock('landscape');
    if (!wanted) {
      try {
        screen.orientation.unlock();
      } catch {
        /* nothing to undo */
      }
      return;
    }
    locked = true;
  } catch {
    // iOS, and Android browser tabs outside fullscreen: the CSS rotation covers these.
  }
}

/** Turn forced landscape on (in the given direction) or off. Safe to call repeatedly with the same value. */
export function setForcedLandscape(dir: LandscapeDir | null) {
  if (dir === wanted) return;
  const was = wanted;
  wanted = dir;
  if (dir && !was) {
    suspended = isTextField(document.activeElement);
    addEventListener('resize', onResize);
    addEventListener('orientationchange', resyncSoon);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    void tryLock();
  } else if (!dir && was) {
    removeEventListener('resize', onResize);
    removeEventListener('orientationchange', resyncSoon);
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('focusout', onFocusOut);
    clearTimeout(resyncTimer);
    suspended = false;
    if (locked) {
      locked = false;
      try {
        screen.orientation.unlock();
      } catch {
        /* nothing to undo */
      }
    }
  }
  sync();
}
