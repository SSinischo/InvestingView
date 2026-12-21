import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { cleanMobileTabs, useSettings } from '../store/settings';

/**
 * Swipe in from the left edge to go back, for the home-screen app on phones. iOS gives standalone web apps no
 * back gesture of their own (Safari's lives in its browser chrome), so pages like a symbol's or Settings could
 * only be left through the small arrow at the top. Only detail pages take part, never the tab pages (going back
 * there would hop between tabs) or Supercharts (whose own touch gestures need the edge), and only when there is
 * somewhere in the app to go back to.
 */
const EDGE = 22; // px from the left edge a swipe must start within
const TRIGGER = 72; // px of travel that commits the back navigation
const MAX = 110;

export function EdgeSwipeBack() {
  const nav = useNavigate();
  const loc = useLocation();
  const tabs = useSettings((s) => s.mobileTabs);
  const [dx, setDx] = useState(0);
  const g = useRef<{ id: number; x0: number; y0: number; dx: number; locked: boolean } | null>(null);
  const navRef = useRef(nav);
  navRef.current = nav;

  const tabRoutes = new Set<string>(['/', '/more', '/watchlist', ...cleanMobileTabs(tabs)]);
  const p = loc.pathname;
  const eligible = !tabRoutes.has(p) && p !== '/chart' && !p.startsWith('/chart/');
  const eligibleRef = useRef(eligible);
  eligibleRef.current = eligible;

  useEffect(() => {
    if (!document.documentElement.classList.contains('standalone')) return;
    const canGoBack = () => !!(window.history.state as { idx?: number } | null)?.idx;
    const inMain = (t: EventTarget | null) => t instanceof Element && !!t.closest('main');
    // Claim edge touches before the page sees them (the symbol chart would otherwise start panning). Taps still
    // click, since click events are separate.
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || e.clientX > EDGE || !eligibleRef.current || !canGoBack() || !inMain(e.target)) return;
      e.stopPropagation();
    };
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      if (e.touches.length !== 1 || t.clientX > EDGE || !eligibleRef.current || !canGoBack() || !inMain(e.target)) return;
      g.current = { id: t.identifier, x0: t.clientX, y0: t.clientY, dx: 0, locked: false };
    };
    const move = (e: TouchEvent) => {
      const s = g.current;
      if (!s) return;
      const t = [...e.touches].find((x) => x.identifier === s.id);
      if (!t || e.touches.length > 1) return cancel();
      const ddx = t.clientX - s.x0,
        ddy = t.clientY - s.y0;
      if (!s.locked) {
        if (Math.hypot(ddx, ddy) < 8) return;
        // Mostly vertical: it's a scroll, let it be.
        if (Math.abs(ddy) > Math.abs(ddx) || ddx < 0) return cancel();
        s.locked = true;
      }
      e.preventDefault();
      s.dx = Math.max(0, Math.min(MAX, ddx));
      setDx(s.dx);
    };
    const end = () => {
      const s = g.current;
      g.current = null;
      setDx(0);
      if (s?.locked && s.dx >= TRIGGER) navRef.current(-1);
    };
    const cancel = () => {
      g.current = null;
      setDx(0);
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('touchstart', start, { capture: true, passive: true });
    window.addEventListener('touchmove', move, { capture: true, passive: false });
    window.addEventListener('touchend', end, true);
    window.addEventListener('touchcancel', cancel, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('touchstart', start, true);
      window.removeEventListener('touchmove', move, true);
      window.removeEventListener('touchend', end, true);
      window.removeEventListener('touchcancel', cancel, true);
    };
  }, []);

  if (!dx) return null;
  const ready = dx >= TRIGGER;
  return (
    <div
      className={`pointer-events-none fixed left-0 top-1/2 z-[80] flex h-11 w-11 items-center justify-center rounded-full shadow-lg transition-colors ${ready ? 'bg-accent text-white' : 'bg-panel2 text-fg'}`}
      style={{ transform: `translate(${dx - 44}px, -50%)`, opacity: Math.min(1, dx / 40) }}
    >
      <ChevronLeft size={22} />
    </div>
  );
}
