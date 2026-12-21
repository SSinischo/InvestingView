import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

// Treat both narrow screens and landscape phones (coarse pointer with short viewport) as mobile so rotating a phone
// never abruptly swaps Watchlist/MobileTabs for the desktop layout.
const MOBILE_QUERY = '(max-width: 767px), (pointer: coarse) and (max-height: 500px)';

export function useMediaQuery(query: string) {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const fn = () => setMatch(m.matches);
    fn();
    m.addEventListener('change', fn);
    return () => m.removeEventListener('change', fn);
  }, [query]);
  return match;
}

export const useIsMobile = () => useMediaQuery(MOBILE_QUERY);

export const isStandalone = () =>
  typeof window !== 'undefined' &&
  (matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

export function useInterval(fn: () => void, ms: number | null) {
  useEffect(() => {
    if (ms === null) return;
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }, [fn, ms]);
}

/** Simple async data hook with refresh interval and manual refresh(). */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], refreshMs?: number) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [nonce, setNonce] = useState(0);
  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = (initial: boolean) => {
      if (initial) setState((s) => ({ ...s, loading: true, error: undefined }));
      fn()
        .then((data) => alive && setState({ data, loading: false }))
        .catch((e) => alive && setState((s) => ({ data: initial ? undefined : s.data, error: String(e.message ?? e), loading: false })))
        .finally(() => {
          if (alive && refreshMs) timer = setTimeout(() => run(false), refreshMs);
        });
    };
    run(true);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  return { ...state, refresh };
}

export function useLocalState<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* storage unavailable or full */
    }
  }, [key, v]);
  return [v, setV] as const;
}

/**
 * How much of the layout viewport the on-screen keyboard covers, and the height left above it (px).
 * iOS Safari and recent Android Chrome shrink only the visual viewport when the keyboard opens, so a bottom
 * sheet pinned to the layout viewport would otherwise sit behind the keyboard.
 */
export function useKeyboardInset(active = true): { inset: number; height: number; top: number } {
  const [state, setState] = useState({ inset: 0, height: 0, top: 0 });
  useEffect(() => {
    const vv = window.visualViewport;
    if (!active || !vv) {
      setState((s) => (s.inset === 0 && s.height === 0 && s.top === 0 ? s : { inset: 0, height: 0, top: 0 }));
      return;
    }
    const update = () => {
      // Compare visual viewport against the un-panned layout height: on iOS 26/27 standalone, panning window.scrollY
      // shrinks window.innerHeight while documentElement.clientHeight stays at the layout height, and subtracting
      // vv.offsetTop would drop inset to 0 whenever iOS pans down for a lower input.
      const layoutH = Math.max(window.innerHeight, document.documentElement.clientHeight);
      const inset = Math.max(0, Math.round(layoutH - vv.height * vv.scale));
      // Ignore small differences (browser toolbars collapsing) or pinch-zoom; only a keyboard covers this much.
      // `top` is how far iOS has panned the visual viewport down the layout viewport. Overlays position themselves
      // from it and `height` instead of from innerHeight, which is wrong in iOS home-screen mode (see main.tsx).
      const next = inset > 80 ? { inset, height: Math.round(vv.height), top: Math.max(0, Math.round(vv.offsetTop)) } : { inset: 0, height: 0, top: 0 };
      setState((s) => (s.inset === next.inset && s.height === next.height && s.top === next.top ? s : next));
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [active]);
  return state;
}

const scrollMemory = new Map<string, number>();
/**
 * Remembers where a scroll pane was, per key, across unmounts, so going back from a symbol page lands on the
 * same row of a long list instead of the top. Rows often arrive a moment after mounting, so restoring keeps
 * trying for about a second until the pane is tall enough, and stops as soon as the user scrolls.
 */
export function useScrollMemory<T extends HTMLElement>(key: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const want = scrollMemory.get(key) ?? 0;
    let raf = 0;
    let tries = 0;
    let restoring = want > 0;
    // Switching to an unvisited tab/list reusing the same scroll element starts at the top.
    if (want === 0) el.scrollTop = 0;
    const restore = () => {
      if (!restoring) return;
      el.scrollTop = want;
      if (el.scrollHeight - el.clientHeight >= want || ++tries > 60) restoring = false;
      else raf = requestAnimationFrame(restore);
    };
    restore();
    const onScroll = () => {
      if (!restoring) scrollMemory.set(key, el.scrollTop);
    };
    const stop = () => {
      restoring = false;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('touchstart', stop, { passive: true });
    el.addEventListener('wheel', stop, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('touchstart', stop);
      el.removeEventListener('wheel', stop);
    };
  }, [key]);
  return ref;
}
