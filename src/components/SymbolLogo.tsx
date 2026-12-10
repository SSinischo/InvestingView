import { memo, useEffect, useState } from 'react';
import { logoUrl } from '../lib/api';
import { displaySymbol } from '../lib/format';
import { useSettings } from '../store/settings';

const PALETTE = ['#2962ff', '#089981', '#f23645', '#ff9800', '#9c27b0', '#00bcd4', '#e91e63', '#4caf50', '#795548', '#607d8b'];
const failed = new Set<string>();
const bgCache = new Map<string, string>();

/** Choose a background that contrasts with a (possibly transparent) logo image. */
function pickBackground(img: HTMLImageElement): string {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 24;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(img, 0, 0, 24, 24);
    const d = x.getImageData(0, 0, 24, 24).data;
    let transparent = 0,
      lum = 0,
      n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) transparent++;
      else {
        lum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        n++;
      }
    }
    if (transparent < 20 || !n) return 'transparent';
    return lum / n > 200 ? '#131722' : '#ffffff';
  } catch {
    return '#ffffff';
  }
}

function colorFor(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
}

export const SymbolLogo = memo(function SymbolLogo({ symbol, size = 24, className = '' }: { symbol: string; size?: number; className?: string }) {
  const enabled = useSettings((s) => s.logoIcons);
  const [err, setErr] = useState(() => failed.has(symbol));
  const [bg, setBg] = useState(() => bgCache.get(symbol));
  const [loaded, setLoaded] = useState(() => bgCache.has(symbol));

  useEffect(() => {
    setErr(failed.has(symbol));
    setBg(bgCache.get(symbol));
    setLoaded(bgCache.has(symbol));
  }, [symbol]);

  const letter = displaySymbol(symbol).replace(/^\^/, '').charAt(0) || '?';
  const style = { width: size, height: size, minWidth: size };
  if (!enabled || err) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${className}`}
        style={{ ...style, background: colorFor(symbol), fontSize: size * 0.45 }}
      >
        {letter}
      </span>
    );
  }
  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${className}`} style={style}>
      {!loaded && (
        <span
          className="absolute inset-0 inline-flex items-center justify-center rounded-full font-semibold text-white"
          style={{ background: colorFor(symbol), fontSize: size * 0.45 }}
        >
          {letter}
        </span>
      )}
      <img
        key={symbol}
        src={logoUrl(symbol)}
        alt=""
        loading="lazy"
        draggable={false}
        className="h-full w-full rounded-full object-contain"
        style={{ background: bg ?? 'transparent', opacity: loaded ? 1 : 0 }}
        onLoad={(e) => {
          if (!bgCache.has(symbol)) bgCache.set(symbol, pickBackground(e.currentTarget));
          setBg(bgCache.get(symbol));
          setLoaded(true);
        }}
        onError={() => {
          failed.add(symbol);
          setErr(true);
        }}
      />
    </span>
  );
});
