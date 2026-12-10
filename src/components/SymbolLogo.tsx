import { memo, useEffect, useState, type ReactNode } from 'react';
import { logoUrl } from '../lib/api';
import { displaySymbol } from '../lib/format';
import { symbolIcon, type IconShape, type IconSpec } from '../lib/symbols';
import { parseOcc } from '../../shared/options';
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

const SHAPES: Record<IconShape, (fg: string) => ReactNode> = {
  drop: (fg) => <path d="M12 4.5c-2.7 3.7-5 6.6-5 9.4a5 5 0 0 0 10 0c0-2.8-2.3-5.7-5-9.4z" fill={fg} />,
  flame: (fg) => (
    <path d="M12.5 4c.6 2.7-.9 4.2-2.3 5.8C9 11.2 8 12.6 8 14.5a4 4 0 0 0 8 0c0-1.6-.6-2.8-1.5-3.9-.2 1.1-.8 1.8-1.6 2.1.5-3-.3-6.2-.4-8.7z" fill={fg} />
  ),
  zigzag: (fg) => <polyline points="4.5,15 8,10 11,14 14,6.5 17,12.5 19.5,9.5" fill="none" stroke={fg} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />,
  chip: (fg) => (
    <g fill="none" stroke={fg} strokeWidth={1.4} strokeLinecap="round">
      <rect x={8} y={8} width={8} height={8} rx={1.2} />
      <path d="M10 5.5v2.5M14 5.5v2.5M10 16v2.5M14 16v2.5M5.5 10h2.5M5.5 14h2.5M16 10h2.5M16 14h2.5" />
    </g>
  ),
  grain: (fg) => (
    <g fill={fg}>
      <path d="M12 9.5v10" stroke={fg} strokeWidth={1.2} strokeLinecap="round" />
      <ellipse cx={12} cy={6.6} rx={1.5} ry={2.4} />
      {[10, 13.2, 16.4].map((y) => (
        <g key={y}>
          <ellipse cx={10.2} cy={y} rx={1.4} ry={2.3} transform={`rotate(-35 10.2 ${y})`} />
          <ellipse cx={13.8} cy={y} rx={1.4} ry={2.3} transform={`rotate(35 13.8 ${y})`} />
        </g>
      ))}
    </g>
  ),
  bean: (fg) => (
    <g transform="rotate(-30 12 12)">
      <ellipse cx={12} cy={12} rx={4.6} ry={6.4} fill={fg} />
      <path d="M12 6.2c-1.6 2-1.6 3.8 0 5.8s1.6 3.8 0 5.8" fill="none" stroke="rgba(0,0,0,0.35)" strokeWidth={1.2} strokeLinecap="round" />
    </g>
  ),
};

/** Built-in badge for indices, futures and yields, drawn locally so it needs no logo lookup. */
function SpecialIcon({ spec, size, className }: { spec: IconSpec; size: number; className: string }) {
  // Same colours → same definition, so a shared id is safe wherever several copies are on the page.
  const id = `sv-metal-${(spec.bg + (spec.bg2 ?? '')).replace(/[^a-zA-Z0-9]/g, '')}`;
  const fg = spec.fg ?? '#ffffff';
  const text = spec.text ?? '';
  const fontSize = text.length <= 2 ? 10.5 : text.length === 3 ? 8.6 : 7;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={`shrink-0 ${className}`} style={{ minWidth: size }} aria-hidden>
      {spec.bg2 && (
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={spec.bg} />
            <stop offset="1" stopColor={spec.bg2} />
          </linearGradient>
        </defs>
      )}
      <circle cx={12} cy={12} r={12} fill={spec.bg2 ? `url(#${id})` : spec.bg} />
      {spec.shape
        ? SHAPES[spec.shape](fg)
        : text && (
            <text x={12} y={12} dy="0.36em" textAnchor="middle" fontSize={fontSize} fontWeight={700} fill={fg} style={{ fontFamily: 'inherit', letterSpacing: '-0.02em' }}>
              {text}
            </text>
          )}
    </svg>
  );
}

/** Option contracts wear their underlying's logo with a small call/put badge. */
export const SymbolLogo = memo(function SymbolLogo({ symbol, size = 24, className = '' }: { symbol: string; size?: number; className?: string }) {
  const occ = parseOcc(symbol);
  if (!occ) return <BaseLogo symbol={symbol} size={size} className={className} />;
  const b = Math.max(10, Math.round(size * 0.46));
  return (
    <span className={`relative inline-flex shrink-0 ${className}`} style={{ width: size, height: size, minWidth: size }}>
      <BaseLogo symbol={occ.underlying} size={size} />
      <span
        className={`absolute -bottom-0.5 -right-0.5 flex items-center justify-center rounded-full border border-panel font-bold leading-none text-white ${occ.type === 'call' ? 'bg-up' : 'bg-down'}`}
        style={{ width: b, height: b, fontSize: b * 0.62 }}
        aria-label={occ.type}
      >
        {occ.type === 'call' ? 'C' : 'P'}
      </span>
    </span>
  );
});

function BaseLogo({ symbol, size = 24, className = '' }: { symbol: string; size?: number; className?: string }) {
  const enabled = useSettings((s) => s.logoIcons);
  const special = symbolIcon(symbol);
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
  if (enabled && special) return <SpecialIcon spec={special} size={size} className={className} />;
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
}
