// Settings for Volume candles and Equivolume charts, with a live preview of how bar widths come out.
import { useMemo, type ReactNode } from 'react';
import { useSettings } from '../../store/settings';
import { VOLUME_BAR_DEFAULTS, bounds, curve, rollingBounds, widthBasis, widthFractions, type VolumeBarData, type VolumeBarSettings } from './volumeBars';

function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, ReactNode][]; onChange: (v: T) => void }) {
  return (
    <span className="flex flex-wrap justify-end gap-1">
      {options.map(([v, text]) => (
        <button key={v} type="button" className={`chip !px-2.5 ${value === v ? 'active' : ''}`} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </span>
  );
}

function Row({ label, hint, children, disabled }: { label: ReactNode; hint?: ReactNode; children: ReactNode; disabled?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 py-1.5 ${disabled ? 'pointer-events-none opacity-40' : ''}`}>
      <span className="min-w-0">
        <span className="block">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      {children}
    </div>
  );
}

// A fixed sample (a quiet stretch, a spike, a fade) so changes in the settings are easy to see.
const SAMPLE: VolumeBarData[] = [3, 4, 3.5, 5, 4, 6, 18, 9, 7, 5, 4.5, 4, 6, 5, 3, 2.5, 4, 8, 6, 5].map((v, i) => {
  const o = 100 + Math.sin(i / 2) * 3 + i * 0.3;
  const c = o + (i % 3 === 1 ? -1.6 : 1.4) * (v > 7 ? 2 : 1);
  return { time: i as never, open: o, close: c, high: Math.max(o, c) + 0.8, low: Math.min(o, c) - 0.8, volume: v * 1e6 };
});

function Preview({ s, mode, up, down }: { s: VolumeBarSettings; mode: 'candles' | 'equivolume'; up: string; down: string }) {
  const frac = useMemo(() => {
    const scaled = widthBasis(SAMPLE, s).map((v) => curve(v, s.curve));
    const rolling = s.compare === 'lookback' ? rollingBounds(scaled, Math.max(2, Math.min(SAMPLE.length, Math.round(s.lookback)))) : undefined;
    return widthFractions(scaled, s, 0, SAMPLE.length - 1, rolling, s.compare === 'all' ? bounds(scaled, s.cap) : undefined);
  }, [s]);
  const W = 300,
    H = 90,
    slot = W / SAMPLE.length;
  const lo = Math.min(...SAMPLE.map((b) => b.low)),
    hi = Math.max(...SAMPLE.map((b) => b.high));
  const y = (p: number) => 6 + ((hi - p) / (hi - lo)) * (H - 12);
  const minW = Math.min(s.minWidth, s.maxWidth) / 100,
    maxW = Math.max(s.minWidth, s.maxWidth) / 100;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-[90px] w-full rounded border border-line bg-panel2" role="img" aria-label="Preview of bar widths">
      {SAMPLE.map((b, i) => {
        const upBar = mode === 'equivolume' ? i === 0 || b.close >= SAMPLE[i - 1].close : b.close >= b.open;
        const color = upBar ? up : down;
        const w = Math.max(1, slot * (minW + (maxW - minW) * frac[i]));
        const cx = slot * (i + 0.5);
        if (mode === 'equivolume') return <rect key={i} x={cx - w / 2} y={y(b.high)} width={w} height={y(b.low) - y(b.high)} fill={color} />;
        return (
          <g key={i} fill={color}>
            <rect x={cx - 0.5} y={y(b.high)} width={1} height={y(b.low) - y(b.high)} />
            <rect x={cx - w / 2} y={y(Math.max(b.open, b.close))} width={w} height={Math.max(1, Math.abs(y(b.open) - y(b.close)))} />
          </g>
        );
      })}
    </svg>
  );
}

export function VolumeBarOptions({ mode = 'candles' }: { mode?: 'candles' | 'equivolume' }) {
  const stored = useSettings((st) => st.volumeBars);
  const up = useSettings((st) => st.upColor);
  const down = useSettings((st) => st.downColor);
  const set = useSettings((st) => st.set);
  const s = { ...VOLUME_BAR_DEFAULTS, ...stored };
  const patch = (p: Partial<VolumeBarSettings>) => set({ volumeBars: { ...s, ...p } });
  const num = (v: string, lo: number, hi: number, d: number) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };

  return (
    <div>
      <Preview s={s} mode={mode} up={up} down={down} />
      <Row label="Width from" hint={s.basis === 'relative' ? 'Volume divided by its recent average' : s.basis === 'dollar' ? 'Volume × closing price' : 'Shares or contracts traded'}>
        <Seg
          value={s.basis}
          options={[
            ['volume', 'Volume'],
            ['dollar', 'Dollar vol.'],
            ['relative', 'Relative'],
          ]}
          onChange={(basis) => patch({ basis })}
        />
      </Row>
      {s.basis === 'relative' && (
        <Row label="Average length" hint="Bars in the volume average">
          <input type="number" inputMode="numeric" className="input w-20" min={2} max={500} value={s.avgLength} onChange={(e) => patch({ avgLength: num(e.target.value, 2, 500, 20) })} />
        </Row>
      )}
      <Row label="Width scale" hint={s.curve === 'linear' ? 'Width grows in step with volume' : s.curve === 'sqrt' ? 'Square root: big spikes stand out less' : 'Logarithmic: differences are evened out the most'}>
        <Seg
          value={s.curve}
          options={[
            ['linear', 'Linear'],
            ['sqrt', 'Sqrt'],
            ['log', 'Log'],
          ]}
          onChange={(curve) => patch({ curve })}
        />
      </Row>
      <Row label="Compared with" hint={s.compare === 'visible' ? 'Widths update as you scroll and zoom' : s.compare === 'lookback' ? 'Each bar against the bars just before it' : 'Every loaded bar, so widths stay fixed'}>
        <Seg
          value={s.compare}
          options={[
            ['visible', 'On screen'],
            ['lookback', 'Last N'],
            ['all', 'All bars'],
          ]}
          onChange={(compare) => patch({ compare })}
        />
      </Row>
      {s.compare === 'lookback' && (
        <Row label="Lookback" hint="Bars each bar is compared with">
          <input type="number" inputMode="numeric" className="input w-20" min={2} max={2000} value={s.lookback} onChange={(e) => patch({ lookback: num(e.target.value, 2, 2000, 100) })} />
        </Row>
      )}
      <Row label="Ignore outliers" hint="Keeps one huge bar from squeezing the rest" disabled={s.compare === 'lookback'}>
        <select className="input w-32" value={s.cap} onChange={(e) => patch({ cap: Number(e.target.value) })}>
          <option value={100}>Off</option>
          <option value={99}>Top 1%</option>
          <option value={98}>Top 2%</option>
          <option value={95}>Top 5%</option>
          <option value={90}>Top 10%</option>
        </select>
      </Row>
      <Row label="Narrowest bar" hint="Share of the space between bars">
        <span className="flex items-center gap-2">
          <input type="range" min={0} max={90} step={5} value={s.minWidth} onChange={(e) => patch({ minWidth: Number(e.target.value), maxWidth: Math.max(s.maxWidth, Number(e.target.value) + 10) })} className="w-28 accent-[var(--sv-accent)]" />
          <span className="w-9 text-right text-xs tabular-nums text-muted">{s.minWidth}%</span>
        </span>
      </Row>
      <Row label="Widest bar">
        <span className="flex items-center gap-2">
          <input type="range" min={10} max={100} step={5} value={s.maxWidth} onChange={(e) => patch({ maxWidth: Number(e.target.value), minWidth: Math.min(s.minWidth, Number(e.target.value) - 10) })} className="w-28 accent-[var(--sv-accent)]" />
          <span className="w-9 text-right text-xs tabular-nums text-muted">{s.maxWidth}%</span>
        </span>
      </Row>
      <div className="flex justify-end pt-1">
        <button type="button" className="text-xs text-accent" onClick={() => set({ volumeBars: { ...VOLUME_BAR_DEFAULTS } })}>
          Reset
        </button>
      </div>
    </div>
  );
}
