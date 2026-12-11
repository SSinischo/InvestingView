import { useEffect, useState } from 'react';

const MOBILE_QUERY = '(max-width: 767px)';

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

export function useInterval(fn: () => void, ms: number | null) {
  useEffect(() => {
    if (ms === null) return;
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }, [fn, ms]);
}

/** Simple async data hook with refresh interval. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], refreshMs?: number) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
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
  }, deps);
  return state;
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
    localStorage.setItem(key, JSON.stringify(v));
  }, [key, v]);
  return [v, setV] as const;
}

/**
 * How much of the layout viewport the on-screen keyboard covers, and the height left above it (px).
 * iOS Safari and recent Android Chrome shrink only the visual viewport when the keyboard opens, so a bottom
 * sheet pinned to the layout viewport would otherwise sit behind the keyboard.
 */
export function useKeyboardInset(active = true): { inset: number; height: number } {
  const [state, setState] = useState({ inset: 0, height: 0 });
  useEffect(() => {
    const vv = window.visualViewport;
    if (!active || !vv) return;
    const update = () => {
      const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      // Ignore small differences (browser toolbars collapsing); only a keyboard covers this much.
      const next = inset > 80 ? { inset, height: Math.round(vv.height) } : { inset: 0, height: 0 };
      setState((s) => (s.inset === next.inset && s.height === next.height ? s : next));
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
