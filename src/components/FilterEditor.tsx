import { useState } from 'react';
import { Popover } from './ui';
import { isNum } from '../lib/format';
import type { FieldDef } from '../lib/screenerFields';
import type { FilterVal, RangeVal } from '../store/screens';

/** Popover for one screener filter: preset chips and a custom range, or checkboxes for a multi-select field. */
export function FilterEditor({ def, anchor, value, onChange, onClose }: { def: FieldDef; anchor: HTMLElement; value: FilterVal | undefined; onChange: (v: FilterVal | null) => void; onClose: () => void }) {
  const range = (value && !Array.isArray(value) ? value : {}) as RangeVal;
  const [min, setMin] = useState(isNum(range.min) ? String(range.min) : '');
  const [max, setMax] = useState(isNum(range.max) ? String(range.max) : '');
  const multi = Array.isArray(value) ? value : [];
  return (
    <Popover anchor={anchor} open onClose={onClose} title={def.label}>
      <div className="w-64 p-3 pt-1 md:pt-3">
        <div className="mb-2 hidden text-sm font-semibold md:block">{def.label}</div>
        {def.kind === 'multi' ? (
          <div className="max-h-72 space-y-1 overflow-auto">
            {def.options!.map((o) => (
              <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-hover">
                <input type="checkbox" checked={multi.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...multi, o.value] : multi.filter((x) => x !== o.value))} />
                {o.label}
              </label>
            ))}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-1">
              {def.presets?.map((p) => (
                <button
                  key={p.label}
                  className={`chip ${range.min === p.min && range.max === p.max ? 'active' : ''}`}
                  onClick={() => {
                    onChange({ min: p.min, max: p.max });
                    setMin(p.min !== undefined ? String(p.min) : '');
                    setMax(p.max !== undefined ? String(p.max) : '');
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="mt-3 text-xs text-muted">Custom range {def.unit === '%' ? '(%)' : def.unit === '$' ? '($)' : ''}</div>
            <div className="mt-1 flex gap-2">
              <input className="input w-full" placeholder="Min" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} />
              <input className="input w-full" placeholder="Max" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} />
            </div>
            <button
              className="btn-primary mt-2 w-full"
              onClick={() => {
                const parse = (s: string) => {
                  const m = /^([-\d.]+)\s*([kmbt])?$/i.exec(s.trim());
                  if (!m) return undefined;
                  const mult = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[(m[2] ?? '').toLowerCase()] ?? 1;
                  return Number(m[1]) * mult;
                };
                onChange({ min: parse(min), max: parse(max) });
                onClose();
              }}
            >
              Apply
            </button>
          </>
        )}
      </div>
    </Popover>
  );
}
