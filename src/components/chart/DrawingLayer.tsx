import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Copy, Eye, EyeOff, Lock, Trash2, Type as TypeIcon, Unlock } from 'lucide-react';
import type { ChartEngine } from './ChartEngine';
import { useDrawings, type DPoint, type Drawing, type DrawingStyle, type DrawingType } from '../../store/drawings';
import { DEFAULT_STYLE, DRAW_COLORS, FIB_COLORS, FIB_LEVELS, TOOL_MAP } from './drawingTools';
import { fmtPrice } from '../../lib/format';
import { promptText } from '../ui';

interface Props {
  engine: ChartEngine | null;
  symbol: string;
  tool: DrawingType | null;
  setTool: (t: DrawingType | null) => void;
  magnet: 'off' | 'weak' | 'strong';
  hidden: boolean;
  keepDrawing: boolean;
  priceHint?: number;
  version: number;
  touch: boolean;
}

interface Px {
  x: number;
  y: number;
}

const EMPTY: Drawing[] = [];

export const DrawingLayer = memo(function DrawingLayer({ engine, symbol, tool, setTool, magnet, hidden, keepDrawing, priceHint, version, touch }: Props) {
  const drawings = useDrawings((s) => s.bySymbol[symbol] ?? EMPTY);
  const { add, update, remove } = useDrawings.getState();
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [draft, setDraft] = useState<{ type: DrawingType; points: DPoint[]; style: DrawingStyle } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const dragRef = useRef<{ mode: 'move' | 'point'; id: string; index: number; start: DPoint; startPx: Px; orig: DPoint[]; moved: boolean } | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const downRef = useRef<{ x: number; y: number; pressed: boolean } | null>(null);
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null);
  const committingRef = useRef(false);

  const needsOverlay = drawings.length > 0 || !!tool || !!draft;
  // Track pane size and re-render whenever the view changes; stay completely idle (0 RAF) when there are no drawings or active tool.
  useEffect(() => {
    if (!engine || !needsOverlay) return;
    let raf = 0;
    let sig = '';
    const loop = () => {
      const r = engine.getVisibleLogicalRange();
      const w = Math.max(0, (svgRef.current?.parentElement?.clientWidth ?? 0) - engine.priceScaleWidth());
      const h = engine.mainPaneHeight();
      const bars = engine.bars;
      const ref = bars.length ? bars[bars.length - 1].c : 1;
      const s = `${r?.from.toFixed(3)}|${r?.to.toFixed(3)}|${engine.priceToY(ref)?.toFixed(2)}|${engine.priceToY(ref * 1.1)?.toFixed(2)}|${w}|${h}|${bars.length}`;
      if (s !== sig) {
        sig = s;
        setSize((p) => (p.w !== w || p.h !== h ? { w, h } : p));
        setTick((n) => n + 1);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engine, version, needsOverlay]);

  useEffect(() => () => dragCleanupRef.current?.(), []);

  useEffect(() => {
    setSelected(null);
    setDraft(null);
  }, [symbol]);

  useEffect(() => {
    if (!tool) setDraft(null);
  }, [tool]);

  const toPx = useCallback(
    (p: DPoint): Px | null => {
      if (!engine) return null;
      const x = engine.timeToX(p.t);
      const y = engine.priceToY(p.p);
      return x === null || y === null ? null : { x, y };
    },
    [engine],
  );

  const toPoint = useCallback(
    (x: number, y: number, snap = true): DPoint | null => {
      if (!engine) return null;
      const t = engine.xToTime(x);
      let p: number | null = engine.yToPrice(y);
      if (t === null || p === null) return null;
      if (snap && magnet !== 'off') {
        const l = engine.xToLogical(x);
        const bar = l !== null ? engine.displayedBars[Math.round(l)] : undefined;
        if (bar) {
          const cands = [bar.o, bar.h, bar.l, bar.c];
          let best = cands[0],
            bd = Infinity;
          for (const c of cands) {
            const cy = engine.priceToY(c);
            const d = cy === null ? Infinity : Math.abs(cy - y);
            if (d < bd) {
              bd = d;
              best = c;
            }
          }
          if (magnet === 'strong' || bd < 18) {
            p = best;
            return { t: bar.t, p };
          }
        }
      }
      return { t, p };
    },
    [engine, magnet],
  );

  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const commit = useCallback(
    async (type: DrawingType, points: DPoint[], style: DrawingStyle) => {
      if (committingRef.current) return;
      committingRef.current = true;
      try {
        const s = { ...style };
        if ((type === 'text' || type === 'callout') && !s.text) {
          const txt = await promptText('Text', '');
          if (!txt) {
            setDraft(null);
            return;
          }
          s.text = txt;
        }
        const id = add(symbol, { type, points, style: s });
        setSelected(id);
        setDraft(null);
        if (!keepDrawing) setTool(null);
      } finally {
        committingRef.current = false;
      }
    },
    [add, symbol, keepDrawing, setTool],
  );

  const newStyle = (type: DrawingType): DrawingStyle => ({ ...DEFAULT_STYLE, ...(TOOL_MAP[type]?.style ?? {}) });

  // ------------------------------------------------------------------ creation pointer handlers
  const onPointerDown = (e: React.PointerEvent) => {
    if (!tool || !engine) return;
    e.preventDefault();
    e.stopPropagation();
    const { x, y } = local(e);
    const pt = toPoint(x, y);
    if (!pt) return;
    const def = TOOL_MAP[tool];
    downRef.current = { x, y, pressed: true };
    svgRef.current?.setPointerCapture(e.pointerId);
    if (def.points === 1) {
      if (tool === 'long' || tool === 'short') {
        const dir = tool === 'long' ? 1 : -1;
        const end = engine.logicalToTime((engine.xToLogical(x) ?? 0) + 25);
        commit(tool, [pt, { t: end, p: pt.p * (1 + 0.03 * dir) }, { t: end, p: pt.p * (1 - 0.015 * dir) }], newStyle(tool));
      } else commit(tool, [pt], newStyle(tool));
      return;
    }
    if (def.points === 0) {
      setDraft({ type: tool, points: [pt], style: newStyle(tool) });
      return;
    }
    if (!draft) {
      setDraft({ type: tool, points: [pt, pt], style: newStyle(tool) });
      return;
    }
    const pts = [...draft.points];
    pts[pts.length - 1] = pt;
    if (def.points === -1) {
      // PointerEvent.detail is 0 on pointerdown, so detect double-tap/double-click via timing and distance.
      const now = Date.now();
      const prevTap = lastTapRef.current;
      const isDouble = !!prevTap && now - prevTap.t < 380 && Math.hypot(x - prevTap.x, y - prevTap.y) < 20;
      lastTapRef.current = { t: now, x, y };
      if (isDouble && pts.length > 2) {
        lastTapRef.current = null;
        commit(tool, pts.slice(0, -1), draft.style);
      } else setDraft({ ...draft, points: [...pts, pt] });
      return;
    }
    if (pts.length >= def.points) commit(tool, pts, draft.style);
    else setDraft({ ...draft, points: [...pts, pt] });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!tool || !engine) return;
    const { x, y } = local(e);
    const pt = toPoint(x, y, TOOL_MAP[tool].points !== 0);
    if (!pt) return;
    const l = engine.xToLogical(x);
    if (l !== null) engine.setCrosshair(Math.max(0, Math.min(engine.barCount - 1, Math.round(l))));
    if (!draft) return;
    if (TOOL_MAP[tool].points === 0) {
      if (downRef.current?.pressed) setDraft({ ...draft, points: [...draft.points, pt] });
      return;
    }
    const pts = [...draft.points];
    pts[pts.length - 1] = pt;
    setDraft({ ...draft, points: pts });
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!tool || !draft) {
      if (downRef.current) downRef.current.pressed = false;
      return;
    }
    const d = downRef.current;
    const { x, y } = local(e);
    if (d) d.pressed = false;
    if (TOOL_MAP[tool].points === 0) {
      if (draft.points.length > 1) commit(tool, draft.points, draft.style);
      else setDraft(null);
      return;
    }
    // Drag-to-create (natural on touch screens): commit 2-point tools on release if the pointer moved.
    if (d && Math.hypot(x - d.x, y - d.y) > 8 && TOOL_MAP[tool].points === 2 && draft.points.length === 2) {
      const pt = toPoint(x, y);
      if (pt) commit(tool, [draft.points[0], pt], draft.style);
    }
  };

  // ------------------------------------------------------------------ editing
  const startDrag = (e: React.PointerEvent, d: Drawing, mode: 'move' | 'point', index = 0) => {
    if (tool || !engine) return;
    e.stopPropagation();
    e.preventDefault();
    setSelected(d.id);
    if (d.locked) return;
    const { x, y } = local(e);
    const start = toPoint(x, y, false);
    if (!start) return;
    dragCleanupRef.current?.();
    const pointerId = e.pointerId;
    dragRef.current = { mode, id: d.id, index, start, startPx: { x, y }, orig: d.points.map((p) => ({ ...p })), moved: false };
    engine.setInteractive(false);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const dr = dragRef.current;
      if (!dr) return;
      const p = local(ev);
      if (!dr.moved) {
        if (Math.hypot(p.x - dr.startPx.x, p.y - dr.startPx.y) < 3) return;
        dr.moved = true;
        useDrawings.getState().checkpoint(symbol);
      }
      if (dr.mode === 'point') {
        const pt = toPoint(p.x, p.y);
        if (!pt) return;
        const pts = dr.orig.map((q) => ({ ...q }));
        const type = d.type;
        if ((type === 'long' || type === 'short') && dr.index > 0) {
          // target/stop handles move vertically; the right edge also controls width
          pts[dr.index].p = pt.p;
          pts[1].t = pts[2].t = pt.t;
        } else if (type === 'hline' || type === 'hray') pts[0] = { t: dr.orig[0].t, p: pt.p };
        else if (type === 'vline') pts[0] = { t: pt.t, p: dr.orig[0].p };
        else pts[dr.index] = pt;
        update(symbol, d.id, { points: pts }, false);
      } else {
        const cur = toPoint(p.x, p.y, false);
        if (!cur) return;
        const dl = engine.timeToLogical(cur.t) - engine.timeToLogical(dr.start.t);
        const dp = cur.p - dr.start.p;
        update(
          symbol,
          d.id,
          { points: dr.orig.map((q) => ({ t: engine.logicalToTime(engine.timeToLogical(q.t) + dl), p: q.p + dp })) },
          false,
        );
      }
    };
    const up = (ev?: PointerEvent) => {
      if (ev && ev.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      engine.setInteractive(true);
      dragRef.current = null;
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = () => up();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  // Deselect on outside clicks, keyboard shortcuts
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const el = e.target as Element;
      if (!el.closest?.('[data-drawing],[data-drawing-toolbar]')) setSelected(null);
    };
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input,textarea,select')) return;
      if (e.key === 'Escape') {
        if (draft) setDraft(null);
        else if (tool) setTool(null);
        else setSelected(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        remove(symbol, selected);
        setSelected(null);
      } else if (e.key === 'Enter' && draft && TOOL_MAP[draft.type].points === -1 && draft.points.length > 2) {
        commit(draft.type, draft.points.slice(0, -1), draft.style);
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key);
    };
  }, [selected, draft, tool, setTool, remove, symbol, commit]);

  if (!engine) return null;
  const { w, h } = size;
  const fmt = (p: number) => fmtPrice(p, priceHint);
  const sel = drawings.find((d) => d.id === selected);
  const handleR = touch ? 9 : 5;

  const renderOne = (d: { id?: string; type: DrawingType; points: DPoint[]; style: DrawingStyle; locked?: boolean }, isDraft: boolean) => {
    const px = d.points.map(toPx);
    if (px.some((p) => !p)) return null;
    const P = px as Px[];
    const isSel = !isDraft && d.id === selected;
    const body = drawShape(d.type, P, d.points, d.style, { w, h, fmt, engine, isSel });
    const drawing = drawings.find((x) => x.id === d.id);
    return (
      <g
        key={d.id ?? 'draft'}
        data-drawing={d.id ?? 'draft'}
        style={{ pointerEvents: isDraft || tool ? 'none' : 'auto', cursor: d.locked ? 'default' : 'move', touchAction: 'none' }}
        onPointerDown={(e) => drawing && startDrag(e, drawing, 'move')}
      >
        {body}
        {isSel &&
          drawing &&
          handlePoints(d.type, P, w).map(({ x, y, i }) => (
            <circle
              key={i}
              cx={x}
              cy={y}
              r={handleR}
              fill="var(--sv-panel)"
              stroke={d.style.color}
              strokeWidth={1.5}
              style={{ cursor: 'pointer', touchAction: 'none' }}
              onPointerDown={(e) => startDrag(e, drawing, 'point', i)}
            />
          ))}
      </g>
    );
  };

  return (
    <>
      <svg
        ref={svgRef}
        className="absolute left-0 top-0 z-[2] overflow-hidden"
        width={w}
        height={h}
        style={{ pointerEvents: tool ? 'all' : 'none', cursor: tool ? 'crosshair' : undefined, touchAction: tool ? 'none' : 'auto' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          if (downRef.current) downRef.current.pressed = false;
          if (tool && TOOL_MAP[tool].points === 0) setDraft(null);
        }}
        onPointerLeave={() => tool && engine.clearCrosshair()}
      >
        <defs>
          <marker id="sv-arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
          </marker>
        </defs>
        {!hidden && drawings.filter((d) => !d.hidden).map((d) => renderOne(d, false))}
        {draft && renderOne(draft, true)}
      </svg>
      {draft && TOOL_MAP[draft.type].points === -1 && draft.points.length > 2 && (
        <div className="absolute bottom-10 left-1/2 z-[5] flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-panel px-3 py-1.5 text-xs shadow-lg">
          <button
            className="font-semibold text-accent"
            onClick={() => commit(draft.type, draft.points.slice(0, -1), draft.style)}
          >
            Finish path ({draft.points.length - 1} pts)
          </button>
          <button className="text-muted hover:text-fg" onClick={() => setDraft(null)}>
            Cancel
          </button>
        </div>
      )}
      {sel && !tool && <DrawingToolbar drawing={sel} symbol={symbol} onClose={() => setSelected(null)} />}
    </>
  );
});

// ------------------------------------------------------------------ geometry & rendering
function extend(a: Px, b: Px, w: number, h: number, left: boolean, right: boolean): [Px, Px] {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return [a, b];
  const big = (w + h) * 4;
  const len = Math.hypot(dx, dy);
  const ux = dx / len,
    uy = dy / len;
  return [left ? { x: a.x - ux * big, y: a.y - uy * big } : a, right ? { x: b.x + ux * big, y: b.y + uy * big } : b];
}

function dashArray(dash: number, width: number) {
  return dash === 1 ? `${width * 1.5} ${width * 2.5}` : dash === 2 ? `${width * 4} ${width * 3}` : undefined;
}

function Label({ x, y, text, color, bg, anchor = 'middle', size = 11 }: { x: number; y: number; text: string; color: string; bg?: string; anchor?: 'start' | 'middle' | 'end'; size?: number }) {
  const lines = text.split('\n');
  const wPx = Math.max(...lines.map((l) => l.length)) * size * 0.6 + 10;
  const hPx = lines.length * (size + 3) + 6;
  const x0 = anchor === 'middle' ? x - wPx / 2 : anchor === 'end' ? x - wPx : x;
  return (
    <g style={{ pointerEvents: 'none' }}>
      {bg && <rect x={x0} y={y - hPx / 2} width={wPx} height={hPx} rx={3} fill={bg} />}
      {lines.map((l, i) => (
        <text key={i} x={x0 + wPx / 2} y={y - hPx / 2 + 3 + (i + 1) * (size + 3) - 3} fill={color} fontSize={size} textAnchor="middle" fontFamily="inherit">
          {l}
        </text>
      ))}
    </g>
  );
}

function hit(d: string, extra?: ReactNode) {
  return (
    <>
      <path d={d} stroke="transparent" strokeWidth={14} fill="none" style={{ pointerEvents: 'stroke' }} />
      {extra}
    </>
  );
}

const line = (a: Px, b: Px) => `M${a.x},${a.y}L${b.x},${b.y}`;

function drawShape(
  type: DrawingType,
  P: Px[],
  pts: DPoint[],
  s: DrawingStyle,
  o: { w: number; h: number; fmt: (p: number) => string; engine: ChartEngine; isSel: boolean },
): ReactNode {
  const stroke = { stroke: s.color, strokeWidth: s.width, strokeDasharray: dashArray(s.dash, s.width), fill: 'none' };
  const fill = s.fill ?? s.color;
  const fo = s.fillOpacity ?? 0.12;
  const { w, h, fmt, engine } = o;
  const pctChange = (a: number, b: number) => ((b - a) / a) * 100;
  const bars = (a: DPoint, b: DPoint) => Math.round(engine.timeToLogical(b.t) - engine.timeToLogical(a.t));
  const span = (a: DPoint, b: DPoint) => {
    const sec = Math.abs(b.t - a.t);
    const d = Math.floor(sec / 86400),
      hr = Math.floor((sec % 86400) / 3600),
      m = Math.floor((sec % 3600) / 60);
    return d ? `${d}d ${hr}h` : hr ? `${hr}h ${m}m` : `${m}m`;
  };
  switch (type) {
    case 'trendline':
    case 'ray':
    case 'extended':
    case 'arrow':
    case 'infoline': {
      const [a, b] = extend(P[0], P[1], w, h, type === 'extended' || !!s.extendLeft, type === 'ray' || type === 'extended' || !!s.extendRight);
      const d = line(a, b);
      const ch = pts[1].p - pts[0].p;
      return (
        <>
          {hit(d)}
          <path d={d} {...stroke} markerEnd={type === 'arrow' ? 'url(#sv-arrowhead)' : undefined} />
          {(type === 'infoline' || s.showLabel) && (
            <Label
              x={(P[0].x + P[1].x) / 2}
              y={Math.min(P[0].y, P[1].y) - 26}
              text={`${ch >= 0 ? '+' : ''}${fmt(ch)} (${pctChange(pts[0].p, pts[1].p).toFixed(2)}%)\n${bars(pts[0], pts[1])} bars, ${span(pts[0], pts[1])}`}
              color="#fff"
              bg={s.color}
            />
          )}
        </>
      );
    }
    case 'hline':
    case 'hray': {
      const d = line({ x: type === 'hray' ? P[0].x : 0, y: P[0].y }, { x: w, y: P[0].y });
      return (
        <>
          {hit(d)}
          <path d={d} {...stroke} />
          <Label x={w - 4} y={P[0].y - 10} text={fmt(pts[0].p)} color="#fff" bg={s.color} anchor="end" />
        </>
      );
    }
    case 'vline': {
      const d = line({ x: P[0].x, y: 0 }, { x: P[0].x, y: h });
      return (
        <>
          {hit(d)}
          <path d={d} {...stroke} />
        </>
      );
    }
    case 'crossline': {
      const d = `${line({ x: P[0].x, y: 0 }, { x: P[0].x, y: h })}${line({ x: 0, y: P[0].y }, { x: w, y: P[0].y })}`;
      return (
        <>
          {hit(d)}
          <path d={d} {...stroke} />
        </>
      );
    }
    case 'channel': {
      if (P.length < 3) return <path d={line(P[0], P[1])} {...stroke} />;
      const slope = (P[1].y - P[0].y) / (P[1].x - P[0].x || 1e-9);
      const off = P[2].y - (P[0].y + slope * (P[2].x - P[0].x));
      const a2 = { x: P[0].x, y: P[0].y + off },
        b2 = { x: P[1].x, y: P[1].y + off };
      const m1 = { x: P[0].x, y: P[0].y + off / 2 },
        m2 = { x: P[1].x, y: P[1].y + off / 2 };
      const d = `${line(P[0], P[1])}${line(a2, b2)}`;
      return (
        <>
          <polygon points={`${P[0].x},${P[0].y} ${P[1].x},${P[1].y} ${b2.x},${b2.y} ${a2.x},${a2.y}`} fill={fill} fillOpacity={fo} style={{ pointerEvents: 'visiblePainted' }} />
          {hit(d)}
          <path d={d} {...stroke} />
          <path d={line(m1, m2)} stroke={s.color} strokeWidth={1} strokeDasharray="4 4" fill="none" />
        </>
      );
    }
    case 'pitchfork': {
      if (P.length < 3) return <path d={line(P[0], P[1])} {...stroke} />;
      const mid = { x: (P[1].x + P[2].x) / 2, y: (P[1].y + P[2].y) / 2 };
      const [, mEnd] = extend(P[0], mid, w, h, false, true);
      const dx = mEnd.x - P[0].x,
        dy = mEnd.y - P[0].y;
      const t1 = { x: P[1].x + dx, y: P[1].y + dy },
        t2 = { x: P[2].x + dx, y: P[2].y + dy };
      const d = `${line(P[0], mEnd)}${line(P[1], t1)}${line(P[2], t2)}${line(P[1], P[2])}`;
      return (
        <>
          <polygon points={`${P[1].x},${P[1].y} ${t1.x},${t1.y} ${t2.x},${t2.y} ${P[2].x},${P[2].y}`} fill={s.color} fillOpacity={0.06} style={{ pointerEvents: 'none' }} />
          {hit(d)}
          <path d={d} {...stroke} />
        </>
      );
    }
    case 'fib':
    case 'fibext': {
      const levels = s.levels ?? FIB_LEVELS;
      let base: number, diff: number, x0: number, x1: number;
      if (type === 'fib') {
        base = pts[1].p;
        diff = pts[0].p - pts[1].p;
        x0 = Math.min(P[0].x, P[1].x);
        x1 = Math.max(P[0].x, P[1].x);
      } else {
        if (P.length < 3) return <path d={line(P[0], P[1])} {...stroke} strokeDasharray="4 4" />;
        base = pts[2].p;
        diff = pts[1].p - pts[0].p;
        x0 = Math.min(P[2].x, P[1].x);
        x1 = Math.max(P[2].x, P[1].x) + 60;
      }
      const xe = s.extendRight ? w : x1;
      const rows = levels.map((lv, i) => {
        const price = base + diff * (type === 'fib' ? lv : lv);
        const y = engine.priceToY(price) ?? 0;
        return { lv, price, y, color: FIB_COLORS[FIB_LEVELS.indexOf(lv)] ?? FIB_COLORS[i % FIB_COLORS.length] };
      });
      return (
        <>
          {rows.slice(0, -1).map((r, i) => (
            <rect key={'f' + i} x={x0} width={Math.max(0, xe - x0)} y={Math.min(r.y, rows[i + 1].y)} height={Math.abs(rows[i + 1].y - r.y)} fill={r.color} fillOpacity={fo} style={{ pointerEvents: 'visiblePainted' }} />
          ))}
          {rows.map((r, i) => (
            <g key={i}>
              {hit(line({ x: x0, y: r.y }, { x: xe, y: r.y }))}
              <path d={line({ x: x0, y: r.y }, { x: xe, y: r.y })} stroke={r.color} strokeWidth={1} fill="none" />
              <text x={x0 - 4} y={r.y + 4} fontSize={10} fill={r.color} textAnchor="end" style={{ pointerEvents: 'none' }}>
                {r.lv} ({fmt(r.price)})
              </text>
            </g>
          ))}
          <path d={type === 'fib' ? line(P[0], P[1]) : `${line(P[0], P[1])}${line(P[1], P[2])}`} stroke={s.color} strokeWidth={1} strokeDasharray="4 4" fill="none" />
        </>
      );
    }
    case 'rect': {
      const x = Math.min(P[0].x, P[1].x),
        y = Math.min(P[0].y, P[1].y);
      const x2 = s.extendRight ? w : Math.max(P[0].x, P[1].x);
      return <rect x={x} y={y} width={x2 - x} height={Math.abs(P[1].y - P[0].y)} {...stroke} fill={fill} fillOpacity={fo} style={{ pointerEvents: 'visiblePainted' }} />;
    }
    case 'ellipse':
      return (
        <ellipse
          cx={(P[0].x + P[1].x) / 2}
          cy={(P[0].y + P[1].y) / 2}
          rx={Math.abs(P[1].x - P[0].x) / 2}
          ry={Math.abs(P[1].y - P[0].y) / 2}
          {...stroke}
          fill={fill}
          fillOpacity={fo}
          style={{ pointerEvents: 'visiblePainted' }}
        />
      );
    case 'triangle':
      return <polygon points={P.map((p) => `${p.x},${p.y}`).join(' ')} {...stroke} fill={fill} fillOpacity={fo} style={{ pointerEvents: 'visiblePainted' }} />;
    case 'path':
    case 'brush': {
      const d = P.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join('');
      return (
        <>
          {hit(d)}
          <path d={d} {...stroke} strokeLinejoin="round" strokeLinecap="round" markerEnd={type === 'path' ? 'url(#sv-arrowhead)' : undefined} />
        </>
      );
    }
    case 'long':
    case 'short': {
      if (P.length < 3) return null;
      const x0 = P[0].x,
        x1 = P[1].x;
      const entry = pts[0].p,
        target = pts[1].p,
        stop = pts[2].p;
      const reward = Math.abs(target - entry),
        risk = Math.abs(entry - stop);
      const yT = P[1].y,
        yS = P[2].y,
        yE = P[0].y;
      return (
        <>
          <rect x={x0} y={Math.min(yE, yT)} width={Math.max(1, x1 - x0)} height={Math.abs(yT - yE)} fill="#089981" fillOpacity={0.2} style={{ pointerEvents: 'visiblePainted' }} />
          <rect x={x0} y={Math.min(yE, yS)} width={Math.max(1, x1 - x0)} height={Math.abs(yS - yE)} fill="#f23645" fillOpacity={0.2} style={{ pointerEvents: 'visiblePainted' }} />
          <path d={line({ x: x0, y: yE }, { x: x1, y: yE })} stroke="#787b86" strokeWidth={1} />
          <Label x={(x0 + x1) / 2} y={yT + (type === 'long' ? -12 : 12)} text={`Target: ${fmt(target)} (${pctChange(entry, target).toFixed(2)}%)`} color="#fff" bg="#089981" />
          <Label x={(x0 + x1) / 2} y={yS + (type === 'long' ? 12 : -12)} text={`Stop: ${fmt(stop)} (${pctChange(entry, stop).toFixed(2)}%)`} color="#fff" bg="#f23645" />
          <Label x={(x0 + x1) / 2} y={yE} text={`${type === 'long' ? 'Long' : 'Short'} ${fmt(entry)}  R:R ${risk ? (reward / risk).toFixed(2) : '∞'}`} color="#fff" bg="#5d606b" />
        </>
      );
    }
    case 'pricerange':
    case 'daterange':
    case 'measure': {
      const x = Math.min(P[0].x, P[1].x),
        y = Math.min(P[0].y, P[1].y);
      const ww = Math.abs(P[1].x - P[0].x),
        hh = Math.abs(P[1].y - P[0].y);
      const up = pts[1].p >= pts[0].p;
      const col = type === 'measure' ? (up ? '#2962ff' : '#f23645') : s.color;
      const ch = pts[1].p - pts[0].p;
      const txt =
        type === 'daterange'
          ? `${bars(pts[0], pts[1])} bars, ${span(pts[0], pts[1])}`
          : type === 'pricerange'
            ? `${ch >= 0 ? '+' : ''}${fmt(ch)} (${pctChange(pts[0].p, pts[1].p).toFixed(2)}%)`
            : `${ch >= 0 ? '+' : ''}${fmt(ch)} (${pctChange(pts[0].p, pts[1].p).toFixed(2)}%)\n${bars(pts[0], pts[1])} bars, ${span(pts[0], pts[1])}`;
      return (
        <>
          <rect x={x} y={y} width={ww} height={hh} fill={col} fillOpacity={0.15} style={{ pointerEvents: 'visiblePainted' }} />
          {type !== 'daterange' && <path d={line({ x: x + ww / 2, y: P[0].y }, { x: x + ww / 2, y: P[1].y })} stroke={col} strokeWidth={1.5} markerEnd="url(#sv-arrowhead)" />}
          {type !== 'pricerange' && <path d={line({ x: P[0].x, y: y + hh / 2 }, { x: P[1].x, y: y + hh / 2 })} stroke={col} strokeWidth={1.5} markerEnd="url(#sv-arrowhead)" />}
          <Label x={x + ww / 2} y={(up ? y : y + hh) + (up ? -22 : 22)} text={txt} color="#fff" bg={col} />
        </>
      );
    }
    case 'text':
      return (
        <text x={P[0].x} y={P[0].y} fill={s.color} fontSize={s.fontSize ?? 14} fontWeight={600} style={{ pointerEvents: 'visiblePainted', userSelect: 'none' }}>
          {s.text ?? 'Text'}
        </text>
      );
    case 'callout': {
      const fs = s.fontSize ?? 13;
      const txt = s.text ?? 'Callout';
      const bw = txt.length * fs * 0.6 + 16,
        bh = fs + 14;
      return (
        <>
          <path d={line(P[0], { x: P[1].x, y: P[1].y + bh / 2 })} stroke={s.color} strokeWidth={1.5} />
          <rect x={P[1].x - bw / 2} y={P[1].y - bh / 2} width={bw} height={bh} rx={4} fill={s.color} style={{ pointerEvents: 'visiblePainted' }} />
          <text x={P[1].x} y={P[1].y + fs / 3} fill="#fff" fontSize={fs} textAnchor="middle" style={{ pointerEvents: 'none' }}>
            {txt}
          </text>
        </>
      );
    }
    case 'arrowup':
    case 'arrowdown': {
      const dir = type === 'arrowup' ? 1 : -1;
      const { x, y } = P[0];
      const c = type === 'arrowup' ? '#089981' : '#f23645';
      return (
        <path
          d={`M${x},${y} l${-9},${dir * 11} l${5},0 l0,${dir * 12} l${8},0 l0,${-dir * 12} l${5},0 z`}
          fill={s.color === DEFAULT_STYLE.color ? c : s.color}
          style={{ pointerEvents: 'visiblePainted' }}
        />
      );
    }
    case 'flag': {
      const { x, y } = P[0];
      return (
        <g style={{ pointerEvents: 'visiblePainted' }}>
          <path d={`M${x},${y} l0,-26`} stroke={s.color} strokeWidth={2} />
          <path d={`M${x},${y - 26} l16,5 l-16,6 z`} fill={s.color} />
        </g>
      );
    }
  }
  return null;
}

function handlePoints(type: DrawingType, P: Px[], w: number): { x: number; y: number; i: number }[] {
  if (type === 'hline') return [{ x: Math.min(w - 40, Math.max(20, P[0].x)), y: P[0].y, i: 0 }];
  if (type === 'vline') return [{ x: P[0].x, y: 30, i: 0 }];
  if (type === 'brush') return [];
  if (type === 'long' || type === 'short') return [{ ...P[0], i: 0 }, { x: P[1].x, y: P[1].y, i: 1 }, { x: P[2].x, y: P[2].y, i: 2 }];
  return P.map((p, i) => ({ ...p, i }));
}

// ------------------------------------------------------------------ floating toolbar
function DrawingToolbar({ drawing, symbol, onClose }: { drawing: Drawing; symbol: string; onClose: () => void }) {
  const { update, remove, add } = useDrawings.getState();
  const [colors, setColors] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => setColors(false), [drawing.id]);
  const s = drawing.style;
  const set = (patch: Partial<DrawingStyle>) => update(symbol, drawing.id, { style: { ...s, ...patch } });
  const lineLike = ['trendline', 'ray', 'extended', 'infoline', 'arrow'].includes(drawing.type);
  const filled = ['rect', 'ellipse', 'triangle', 'channel'].includes(drawing.type);
  const texty = drawing.type === 'text' || drawing.type === 'callout';
  return (
    <div
      ref={ref}
      data-drawing-toolbar
      className="absolute left-1/2 top-2 z-[5] flex max-w-[calc(100%-16px)] -translate-x-1/2 flex-wrap items-center justify-center gap-0.5 rounded-md border border-line bg-panel px-1 py-1 shadow-lg"
    >
      <div className="relative">
        <button className="icon-btn" title="Color" onClick={() => setColors((v) => !v)}>
          <span className="h-4 w-4 rounded" style={{ background: s.color }} />
        </button>
        {colors && (
          <div className="absolute left-0 top-9 grid w-44 grid-cols-6 gap-1 rounded-md border border-line bg-panel p-2 shadow-lg">
            {DRAW_COLORS.map((c) => (
              <button key={c} className="h-6 w-6 rounded border border-line" style={{ background: c }} onClick={() => set({ color: c, fill: filled ? c : s.fill })} />
            ))}
            <input type="color" className="col-span-6 h-6 w-full" value={s.color} onChange={(e) => set({ color: e.target.value })} />
          </div>
        )}
      </div>
      <select className="h-8 rounded bg-panel px-1 text-xs text-fg" value={s.width} onChange={(e) => set({ width: Number(e.target.value) })} title="Line width">
        {[1, 2, 3, 4].map((v) => (
          <option key={v} value={v}>
            {v}px
          </option>
        ))}
      </select>
      <select className="h-8 rounded bg-panel px-1 text-xs text-fg" value={s.dash} onChange={(e) => set({ dash: Number(e.target.value) as 0 })} title="Line style">
        <option value={0}>──</option>
        <option value={2}>- - -</option>
        <option value={1}>·····</option>
      </select>
      {lineLike && (
        <>
          <button className={`icon-btn px-1 text-xs ${s.extendLeft ? 'active' : ''}`} onClick={() => set({ extendLeft: !s.extendLeft })} title="Extend left">
            ←
          </button>
          <button className={`icon-btn px-1 text-xs ${s.extendRight ? 'active' : ''}`} onClick={() => set({ extendRight: !s.extendRight })} title="Extend right">
            →
          </button>
          <button className={`icon-btn px-1 text-xs ${s.showLabel ? 'active' : ''}`} onClick={() => set({ showLabel: !s.showLabel })} title="Show stats">
            %
          </button>
        </>
      )}
      {(drawing.type === 'fib' || drawing.type === 'fibext' || drawing.type === 'rect') && (
        <button className={`icon-btn px-1 text-xs ${s.extendRight ? 'active' : ''}`} onClick={() => set({ extendRight: !s.extendRight })} title="Extend right">
          →
        </button>
      )}
      {filled && (
        <select className="h-8 rounded bg-panel px-1 text-xs text-fg" value={s.fillOpacity ?? 0.12} onChange={(e) => set({ fillOpacity: Number(e.target.value) })} title="Fill">
          {[0, 0.05, 0.12, 0.25, 0.5].map((v) => (
            <option key={v} value={v}>
              Fill {Math.round(v * 100)}%
            </option>
          ))}
        </select>
      )}
      {texty && (
        <>
          <button
            className="icon-btn"
            title="Edit text"
            onClick={async () => {
              const t = await promptText('Text', s.text ?? '');
              if (t !== null) set({ text: t });
            }}
          >
            <TypeIcon size={15} />
          </button>
          <select className="h-8 rounded bg-panel px-1 text-xs text-fg" value={s.fontSize ?? 14} onChange={(e) => set({ fontSize: Number(e.target.value) })}>
            {[10, 12, 14, 16, 20, 24, 32].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </>
      )}
      <span className="mx-0.5 h-5 w-px bg-line" />
      <button className="icon-btn" title={drawing.locked ? 'Unlock' : 'Lock'} onClick={() => update(symbol, drawing.id, { locked: !drawing.locked })}>
        {drawing.locked ? <Lock size={15} /> : <Unlock size={15} />}
      </button>
      <button className="icon-btn" title="Hide" onClick={() => update(symbol, drawing.id, { hidden: !drawing.hidden })}>
        {drawing.hidden ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
      <button
        className="icon-btn"
        title="Clone"
        onClick={() => add(symbol, { type: drawing.type, style: { ...s }, points: drawing.points.map((p) => ({ t: p.t, p: p.p * 0.995 })) })}
      >
        <Copy size={15} />
      </button>
      <button
        className="icon-btn text-down"
        title="Delete"
        onClick={() => {
          remove(symbol, drawing.id);
          onClose();
        }}
      >
        <Trash2 size={15} />
      </button>
    </div>
  );
}
