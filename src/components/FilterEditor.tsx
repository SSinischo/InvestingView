import { useState } from 'react';
import { Popover } from './ui';
import { isNum } from '../lib/format';
import type { FieldDef } from '../lib/screenerFields';
import type { FilterVal, RangeVal } from '../store/screens';

/** 300000000 → "300M": the range inputs read K, M, B and T suffixes back. */
function short(v: number): string {
  for (const [d, u] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) if (Math.abs(v) >= d && Number.isInteger((v / d) * 100)) return `${+(v / d).toFixed(2)}${u}`;
  return String(v);
}

/** Popover for one screener filter: preset chips and a custom range, or checkboxes for a multi-select field. */
export function FilterEditor({ def, anchor, value, onChange, onClose }: { def: FieldDef; anchor: HTMLElement; value: FilterVal | undefined; onChange: (v: FilterVal | null) => void; onClose: () => void }) {
  const range = (value && !Array.isArray(value) ? value : {}) as RangeVal;
  const [min, setMin] = useState(isNum(range.min) ? short(range.min) : '');
  const [max, setMax] = useState(isNum(range.max) ? short(range.max) : '');
  const multi = Array.isArray(value) ? value : [];
  return (
    <Popover anchor={anchor} open onClose={onClose} title={def.label}>
      <div className="w-64 p-3 pt-1 md:pt-3">
        <div className="mb-2 hidden text-sm font-semibold md:block">{def.label}</div>
        {def.kind === 'multi' ? (
          <div className="max-h-72 space-y-1 overflow-auto">
            {def.options!.map((o) => (
              <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-hover">
                <input
                  type="checkbox"
                  checked={multi.includes(o.value)}
                  onChange={(e) => {
                    const next = e.target.checked ? [...multi, o.value] : multi.filter((x) => x !== o.value);
                    onChange(next.length ? next : null);
                  }}
                />
                {o.label}
              </label>
            ))}
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parse = (s: string) => {
                const cleaned = s.trim().replace(/[$,%\s,+]/g, (m) => (m === ',' || m === '$' || m === '%' || m === '+' ? '' : m));
                const m = /^(-?(?:\d+\.?\d*|\.\d+))\s*([kmbt])?$/i.exec(cleaned.trim());
                if (!m) return undefined;
                const mult = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[(m[2] ?? '').toLowerCase()] ?? 1;
                const n = Number(m[1]) * mult;
                return Number.isFinite(n) ? n : undefined;
              };
              let lo = parse(min);
              let hi = parse(max);
              if (lo !== undefined && hi !== undefined && lo > hi) [lo, hi] = [hi, lo];
              onChange(lo === undefined && hi === undefined ? null : { min: lo, max: hi });
              onClose();
            }}
          >
            <div className="flex flex-wrap gap-1">
              {def.presets?.map((p) => (
                <button
                  type="button"
                  key={p.label}
                  className={`chip ${range.min === p.min && range.max === p.max ? 'active' : ''}`}
                  onClick={() => {
                    onChange({ min: p.min, max: p.max });
                    setMin(p.min !== undefined ? short(p.min) : '');
                    setMax(p.max !== undefined ? short(p.max) : '');
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="mt-3 text-xs text-muted">Custom range {def.unit === '%' ? '(%)' : def.unit === '$' ? '($)' : ''}</div>
            <div className="mt-1 flex gap-2">
              <input className="input w-full" placeholder="Min (e.g. -5, 300M)" inputMode="text" value={min} onChange={(e) => setMin(e.target.value)} />
              <input className="input w-full" placeholder="Max (e.g. 2B)" inputMode="text" value={max} onChange={(e) => setMax(e.target.value)} />
            </div>
            <button type="submit" className="btn-primary mt-2 w-full">
              Apply
            </button>
          </form>
        )}
      </div>
    </Popover>
  );
}
