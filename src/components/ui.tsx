import { create } from 'zustand';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import { useIsMobile, useKeyboardInset } from '../hooks/common';
import { uid } from '../lib/format';

// Track open overlays in a stack so pressing Escape only dismisses the topmost modal/popover.
const escapeStack: (() => void)[] = [];
let escapeListening = false;
function handleGlobalEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !escapeStack.length) return;
  const top = escapeStack[escapeStack.length - 1];
  e.preventDefault();
  top();
}
function useEscapeLayer(active: boolean, onClose: () => void) {
  const fnRef = useRef(onClose);
  fnRef.current = onClose;
  useEffect(() => {
    if (!active) return;
    if (!escapeListening && typeof window !== 'undefined') {
      window.addEventListener('keydown', handleGlobalEscape);
      escapeListening = true;
    }
    const handler = () => fnRef.current();
    escapeStack.push(handler);
    return () => {
      const idx = escapeStack.lastIndexOf(handler);
      if (idx >= 0) escapeStack.splice(idx, 1);
    };
  }, [active]);
}

/** Drag-down-to-dismiss touch handlers for mobile bottom-sheet handle bars. */
function useSheetDragDismiss(onClose: () => void, open = true) {
  const startY = useRef<number | null>(null);
  const content = useRef<number | null>(null);
  const dyRef = useRef(0);
  const [dy, setDy] = useState(0);
  const updateDy = (v: number) => {
    dyRef.current = v;
    setDy(v);
  };
  useEffect(() => {
    if (!open) {
      startY.current = null;
      content.current = null;
      updateDy(0);
    }
  }, [open]);
  return {
    dy,
    handleProps: {
      onTouchStart: (e: React.TouchEvent) => {
        if (e.touches.length !== 1) return;
        startY.current = e.touches[0].clientY;
        updateDy(0);
      },
      onTouchMove: (e: React.TouchEvent) => {
        if (startY.current === null) return;
        const delta = Math.max(0, e.touches[0].clientY - startY.current);
        updateDy(delta);
      },
      onTouchEnd: () => {
        if (startY.current === null) return;
        startY.current = null;
        if (dyRef.current > 72) onClose();
        updateDy(0);
      },
      onTouchCancel: () => {
        startY.current = null;
        updateDy(0);
      },
    },
    // Pulling down on the content while it's already at the top drags the sheet too, like an iOS sheet.
    contentProps: {
      onTouchStart: (e: React.TouchEvent<HTMLElement>) => {
        content.current = e.touches.length === 1 && canPullFrom(e.target as Element, e.currentTarget) ? e.touches[0].clientY : null;
      },
      onTouchMove: (e: React.TouchEvent<HTMLElement>) => {
        if (content.current === null) return;
        // An inner list that has scrolled since the touch began keeps the gesture for itself.
        if (!canPullFrom(e.target as Element, e.currentTarget)) {
          content.current = null;
          updateDy(0);
          return;
        }
        // A little slack so a scroll that starts with a twitch downwards doesn't move the sheet.
        const delta = e.touches[0].clientY - content.current - 10;
        updateDy(Math.max(0, delta));
      },
      onTouchEnd: () => {
        if (content.current === null) return;
        content.current = null;
        if (dyRef.current > 110) onClose();
        updateDy(0);
      },
      onTouchCancel: () => {
        content.current = null;
        updateDy(0);
      },
    },
  };
}

/**
 * A pull-down from `target` may drag its sheet: not from text fields, canvases or drag handles, nor inside a list
 * that is scrolled down.
 */
function canPullFrom(target: Element, sheet: Element) {
  if (sheet.scrollTop > 0) return false;
  for (let el: Element | null = target; el && el !== sheet; el = el.parentElement) {
    if (/^(INPUT|TEXTAREA|SELECT|CANVAS)$/.test(el.tagName) || (el as HTMLElement).isContentEditable) return false;
    // Drag handles and other elements running their own touch gestures.
    if (el.classList.contains('touch-none') || (el as HTMLElement).style?.touchAction === 'none') return false;
    if (el.scrollTop > 0) return false;
  }
  return true;
}

// ------------------------------------------------------------------ Modal / bottom sheet
export function Modal({
  open,
  onClose,
  title,
  children,
  width = 520,
  footer,
  sheet = true,
  full = false,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
  sheet?: boolean;
  full?: boolean;
}) {
  const mobile = useIsMobile();
  const kb = useKeyboardInset(open && mobile && sheet);
  const drag = useSheetDragDismiss(onClose, open);
  const backdropDown = useRef(false);
  useEscapeLayer(open, onClose);
  if (!open) return null;
  const asSheet = mobile && sheet;
  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex bg-black/50 ${asSheet ? 'items-end' : 'items-center justify-center p-4'}`}
      // With the keyboard up, cover exactly the visible area (the visual viewport) so the sheet's top can't be
      // pushed above the screen edge however iOS has panned the page.
      style={asSheet && kb.inset ? kbOverlay(kb) : undefined}
      onMouseDown={(e) => {
        backdropDown.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && backdropDown.current) onClose();
        backdropDown.current = false;
      }}
    >
      <div
        className={`flex flex-col overflow-hidden bg-panel text-fg shadow-2xl ${
          asSheet
            ? `animate-slide-up w-full rounded-t-2xl pb-safe ${full ? 'h-[calc(var(--dvh)*92)]' : 'max-h-[calc(var(--dvh)*88)]'}`
            : `max-h-[calc(var(--vh)*85)] w-full rounded-lg border border-line ${full ? 'h-[calc(var(--vh)*85)]' : ''}`
        }`}
        // With the keyboard up, the sheet sits on top of it and fits in the space that's left.
        style={
          asSheet
            ? {
                ...(kb.inset ? { maxHeight: kbSheetMax(kb, 8), ...(full ? { height: kbSheetMax(kb, 8) } : {}), paddingBottom: 0 } : {}),
                ...(drag.dy ? { transform: `translateY(${drag.dy}px)`, transition: 'none' } : {}),
              }
            : { maxWidth: width }
        }
      >
        {asSheet && (
          <div className="flex shrink-0 cursor-grab justify-center pb-1 pt-2 touch-none" {...drag.handleProps}>
            <div className="h-1 w-10 rounded-full bg-line" />
          </div>
        )}
        {title !== undefined && (
          <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-3" {...(asSheet ? drag.handleProps : {})}>
            <div className="text-base font-semibold">{title}</div>
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-auto" {...(asSheet ? drag.contentProps : {})}>
          {children}
        </div>
        {footer && <div className="flex shrink-0 justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/**
 * A sheet's backdrop while the keyboard is up: it covers exactly the visible area (the visual viewport), so the
 * sheet's top can't be pushed above the screen edge however iOS has panned the page. The visible area starts at
 * the screen's top, under the status bar and iOS's frosted band, so the sheet keeps clear of that. The shadow
 * dims what shows outside it too, such as the page behind the keyboard's translucent toolbar.
 */
function kbOverlay(kb: { top: number; height: number }): CSSProperties {
  return { top: kb.top, bottom: 'auto', height: kb.height, paddingTop: 'var(--safe-top)', boxShadow: '0 0 0 100vmax rgb(0 0 0 / 0.5)' };
}
/** The tallest a sheet can be above the keyboard, below the status bar. */
const kbSheetMax = (kb: { height: number }, gap: number) => `calc(${kb.height - gap}px - var(--safe-top))`;

// ------------------------------------------------------------------ Popover menu
export interface MenuItem {
  label?: ReactNode;
  icon?: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  checked?: boolean;
  divider?: boolean;
  header?: boolean;
  disabled?: boolean;
  right?: ReactNode;
  /** Free-form row (e.g. a color swatch picker); receives `close` to dismiss the menu. */
  render?: (close: () => void) => ReactNode;
}

/**
 * Anchored popover on desktop; on phones it becomes a bottom sheet (large touch targets, thumb reach,
 * and the backdrop swallows the dismissing tap so nothing underneath is activated by accident).
 */
export function Popover({
  anchor,
  open,
  onClose,
  children,
  align = 'left',
  className = '',
  title,
  sheet = true,
}: {
  anchor: { x: number; y: number } | HTMLElement | null;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  align?: 'left' | 'right';
  className?: string;
  title?: ReactNode;
  /** Set false to keep the anchored popover on phones too. */
  sheet?: boolean;
}) {
  const mobile = useIsMobile();
  const asSheet = mobile && sheet;
  const kb = useKeyboardInset(open && asSheet);
  const drag = useSheetDragDismiss(onClose, open);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEscapeLayer(open, onClose);
  useLayoutEffect(() => {
    if (!open || asSheet || !anchor || !ref.current) return;
    const el = ref.current.getBoundingClientRect();
    let left: number, top: number;
    if (anchor instanceof HTMLElement) {
      const r = anchor.getBoundingClientRect();
      left = align === 'right' ? r.right - el.width : r.left;
      top = r.bottom + 4;
      if (top + el.height > innerHeight - 8) top = Math.max(8, r.top - el.height - 4);
    } else {
      left = anchor.x;
      top = anchor.y;
      if (top + el.height > innerHeight - 8) top = Math.max(8, innerHeight - el.height - 8);
    }
    left = Math.max(8, Math.min(left, innerWidth - el.width - 8));
    setPos({ left, top });
  }, [open, anchor, align, asSheet]);
  useEffect(() => {
    if (!open || asSheet) return;
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) && !(anchor instanceof HTMLElement && anchor.contains(e.target as Node))) onClose();
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [open, onClose, anchor, asSheet]);
  useEffect(() => {
    if (!open) setPos(null);
  }, [open]);
  if (!open) return null;
  if (asSheet)
    return createPortal(
      <div className="fixed inset-0 z-[60] flex items-end bg-black/50" style={kb.inset ? kbOverlay(kb) : undefined} onClick={(e) => e.target === e.currentTarget && onClose()}>
        <div
          ref={ref}
          style={{
            ...(kb.inset ? { maxHeight: kbSheetMax(kb, 12), paddingBottom: 0 } : {}),
            ...(drag.dy ? { transform: `translateY(${drag.dy}px)`, transition: 'none' } : {}),
          }}
          {...drag.contentProps}
          className={`animate-slide-up pb-safe max-h-[calc(var(--dvh)*82)] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-panel text-[15px] text-fg shadow-2xl [&>*]:!w-full ${className}`}
        >
          <div className="sticky top-0 z-[1] bg-panel pb-1 pt-2 touch-none" {...drag.handleProps}>
            <div className="mx-auto h-1 w-10 rounded-full bg-line" />
            {title && <div className="truncate px-4 pt-2 text-[15px] font-semibold">{title}</div>}
          </div>
          {children}
        </div>
      </div>,
      document.body,
    );
  return createPortal(
    <div
      ref={ref}
      className={`fixed z-[60] max-h-[calc(var(--vh)*70)] overflow-auto rounded-md border border-line bg-panel py-1 text-sm shadow-xl ${className}`}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}
    >
      {children}
    </div>,
    document.body,
  );
}

export function Menu(props: {
  anchor: { x: number; y: number } | HTMLElement | null;
  open: boolean;
  onClose: () => void;
  items: MenuItem[];
  align?: 'left' | 'right';
  minWidth?: number;
  title?: ReactNode;
}) {
  const mobile = useIsMobile();
  return (
    <Popover {...props}>
      <div style={{ minWidth: mobile ? undefined : (props.minWidth ?? 200) }} className={mobile ? 'pb-2' : ''}>
        {props.items.map((it, i) =>
          it.divider ? (
            <div key={i} className="my-1 border-t border-line" />
          ) : it.render ? (
            <div key={i}>{it.render(props.onClose)}</div>
          ) : it.header ? (
            <div key={i} className={`pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted ${mobile ? 'px-4' : 'px-3'}`}>
              {it.label}
            </div>
          ) : (
            <button
              key={i}
              disabled={it.disabled}
              className={`flex w-full items-center gap-2.5 text-left hover:bg-hover active:bg-hover ${mobile ? 'min-h-[46px] px-4 py-2.5' : 'px-3 py-2'} ${it.danger ? 'text-down' : ''} ${
                it.checked ? 'text-accent' : ''
              }`}
              onClick={() => {
                it.onClick?.();
                props.onClose();
              }}
            >
              {it.icon && <span className="flex w-5 justify-center text-muted">{it.icon}</span>}
              <span className="flex-1">{it.label}</span>
              {it.right && <span className="text-xs text-muted">{it.right}</span>}
              {mobile && it.checked && <Check size={17} className="shrink-0 text-accent" />}
            </button>
          ),
        )}
      </div>
    </Popover>
  );
}

/** Small helper to manage a menu's anchor state. */
export function useMenu<T = undefined>() {
  const [state, setState] = useState<{ anchor: HTMLElement | { x: number; y: number }; data?: T } | null>(null);
  const close = useCallback(() => setState(null), []);
  const show = useCallback((anchor: HTMLElement | { x: number; y: number }, data?: T) => setState({ anchor, data }), []);
  return {
    open: !!state,
    anchor: state?.anchor ?? null,
    data: state?.data,
    show,
    close,
    onClose: close,
  };
}

// ------------------------------------------------------------------ Toasts
interface Toast {
  id: string;
  title: string;
  body?: string;
  kind?: 'info' | 'success' | 'error' | 'alert';
  onClick?: () => void;
}
export const useToasts = create<{ toasts: Toast[]; push: (t: Omit<Toast, 'id'>, ms?: number) => void; dismiss: (id: string) => void }>(
  (set, get) => ({
    toasts: [],
    push: (t, ms = 5000) => {
      const id = uid();
      set((s) => ({ toasts: [...s.toasts.slice(-4), { ...t, id }] }));
      if (ms > 0) setTimeout(() => get().dismiss(id), ms);
    },
    dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  }),
);
export const toast = (title: string, body?: string, kind: Toast['kind'] = 'info', ms?: number) =>
  useToasts.getState().push({ title, body, kind }, ms);

export function Toasts() {
  const { toasts, dismiss } = useToasts();
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--safe-top)+8px)] z-[70] flex flex-col items-center gap-2 px-2 md:bottom-4 md:left-auto md:right-4 md:top-auto md:items-end">
      {toasts.map((t) => (
        <div
          key={t.id}
          onClick={() => {
            t.onClick?.();
            dismiss(t.id);
          }}
          className={`pointer-events-auto w-full max-w-sm cursor-pointer rounded-lg border border-line bg-panel2 px-4 py-3 shadow-xl ${
            t.kind === 'error' ? 'border-l-4 border-l-down' : t.kind === 'success' ? 'border-l-4 border-l-up' : t.kind === 'alert' ? 'border-l-4 border-l-[#ff9800]' : 'border-l-4 border-l-accent'
          }`}
        >
          <div className="font-semibold">{t.title}</div>
          {t.body && <div className="mt-0.5 text-sm text-muted">{t.body}</div>}
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ misc
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1.5">
      {label && <span>{label}</span>}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? 'bg-accent' : 'bg-line'}`}
      >
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
      </button>
    </label>
  );
}

export function Spinner({ className = '' }: { className?: string }) {
  return <div className={`h-5 w-5 animate-spin rounded-full border-2 border-line border-t-accent ${className}`} />;
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  className = '',
}: {
  tabs: { id: T; label: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={`no-scrollbar flex gap-1 overflow-x-auto border-b border-line ${className}`}>
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={`relative shrink-0 whitespace-nowrap px-3 py-2.5 text-sm font-medium transition-colors ${
            value === t.id ? 'text-fg' : 'text-muted hover:text-fg'
          }`}
        >
          {t.label}
          {value === t.id && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded bg-accent" />}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10 text-center text-sm text-muted">{children}</div>;
}

/** Prompt dialog replacement that works nicely on mobile. */
interface PromptState {
  open: boolean;
  title: string;
  value: string;
  resolve?: (v: string | null) => void;
}
const usePromptStore = create<PromptState>(() => ({ open: false, title: '', value: '' }));
export function promptText(title: string, value = ''): Promise<string | null> {
  usePromptStore.getState().resolve?.(null);
  return new Promise((resolve) => usePromptStore.setState({ open: true, title, value, resolve }));
}
const useConfirmStore = create<{ open: boolean; title: string; resolve?: (v: boolean) => void }>(() => ({ open: false, title: '' }));
export function confirmDialog(title: string): Promise<boolean> {
  useConfirmStore.getState().resolve?.(false);
  return new Promise((resolve) => useConfirmStore.setState({ open: true, title, resolve }));
}

export function DialogHost() {
  const p = usePromptStore();
  const c = useConfirmStore();
  const [v, setV] = useState('');
  useEffect(() => setV(p.value), [p.open, p.value]);
  const closeP = (val: string | null) => {
    p.resolve?.(val);
    usePromptStore.setState({ open: false, resolve: undefined });
  };
  const closeC = (val: boolean) => {
    c.resolve?.(val);
    useConfirmStore.setState({ open: false, resolve: undefined });
  };
  return (
    <>
      <Modal
        open={p.open}
        onClose={() => closeP(null)}
        title={p.title}
        width={400}
        footer={
          <>
            <button className="btn-ghost" onClick={() => closeP(null)}>
              Cancel
            </button>
            <button className="btn-primary" onClick={() => closeP(v)}>
              OK
            </button>
          </>
        }
      >
        <form
          className="p-4"
          onSubmit={(e) => {
            e.preventDefault();
            closeP(v);
          }}
        >
          <input ref={focusOnMount} className="input h-10 w-full" value={v} onChange={(e) => setV(e.target.value)} />
        </form>
      </Modal>
      <Modal
        open={c.open}
        onClose={() => closeC(false)}
        title="Confirm"
        width={400}
        footer={
          <>
            <button className="btn-ghost" onClick={() => closeC(false)}>
              Cancel
            </button>
            <button className="btn-primary" autoFocus onClick={() => closeC(true)}>
              Confirm
            </button>
          </>
        }
      >
        <div className="p-4">{c.title}</div>
      </Modal>
    </>
  );
}

/**
 * Ref callback that focuses an input when it mounts without scrolling anything, in place of autoFocus. Inside a
 * sheet that is still sliding up from below the screen, autoFocus makes iOS pan the whole page to "reveal" the
 * input, which leaves the sheet's top cut off once it lands. Still runs synchronously with the opening tap, so the
 * phone keyboard opens. Keep it a stable reference, so React calls it only on mount.
 */
export const focusOnMount = (el: HTMLElement | null) => el?.focus({ preventScroll: true });
