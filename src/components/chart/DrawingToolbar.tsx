import { useState } from 'react';
import { Crosshair, Eye, EyeOff, Lock, Magnet, Trash2, Unlock, X, PencilRuler } from 'lucide-react';
import { TOOL_GROUPS, TOOL_MAP } from './drawingTools';
import type { DrawingType } from '../../store/drawings';
import { useDrawings } from '../../store/drawings';
import { useSettings } from '../../store/settings';
import { Popover, Modal, confirmDialog } from '../ui';

interface Props {
  tool: DrawingType | null;
  setTool: (t: DrawingType | null) => void;
  symbol: string;
  hidden: boolean;
  setHidden: (v: boolean) => void;
  keep: boolean;
  setKeep: (v: boolean) => void;
}

/** Vertical TradingView-style drawing toolbar (desktop). */
export function DrawingToolbar({ tool, setTool, symbol, hidden, setHidden, keep, setKeep }: Props) {
  const [last, setLast] = useState<Record<string, DrawingType>>({});
  const [open, setOpen] = useState<{ id: string; el: HTMLElement } | null>(null);
  const magnet = useSettings((s) => s.magnet);
  const set = useSettings((s) => s.set);
  const clear = useDrawings((s) => s.clear);

  return (
    <div className="no-scrollbar flex w-[46px] shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-line bg-panel py-1">
      <button className={`icon-btn h-9 w-9 ${!tool ? 'active' : ''}`} title="Cursor" onClick={() => setTool(null)}>
        <Crosshair size={19} />
      </button>
      <span className="my-1 h-px w-6 bg-line" />
      {TOOL_GROUPS.map((g) => {
        const current = last[g.id] ?? g.tools[0].type;
        const def = TOOL_MAP[current];
        const activeInGroup = tool && g.tools.some((t) => t.type === tool);
        const Icon = activeInGroup ? TOOL_MAP[tool!].icon : def.icon;
        return (
          <div key={g.id} className="group relative">
            <button
              className={`icon-btn h-9 w-9 ${activeInGroup ? 'active' : ''}`}
              title={`${def.label} (right-click for more)`}
              onClick={() => setTool(activeInGroup ? null : current)}
              onContextMenu={(e) => {
                e.preventDefault();
                setOpen({ id: g.id, el: e.currentTarget.parentElement! });
              }}
            >
              <Icon size={19} />
            </button>
            <button
              className="absolute bottom-0 right-0 flex h-4 w-3.5 items-end justify-end text-[8px] text-muted opacity-50 group-hover:opacity-100"
              onClick={(e) => setOpen({ id: g.id, el: e.currentTarget.parentElement! })}
              title="More tools"
            >
              ▸
            </button>
          </div>
        );
      })}
      <Popover anchor={open?.el ?? null} open={!!open} onClose={() => setOpen(null)}>
        {open && (
          <div className="w-56">
            <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase text-muted">{TOOL_GROUPS.find((g) => g.id === open.id)?.label}</div>
            {TOOL_GROUPS.find((g) => g.id === open.id)!.tools.map((t) => (
              <button
                key={t.type}
                className={`flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-hover ${tool === t.type ? 'text-accent' : ''}`}
                onClick={() => {
                  setLast((l) => ({ ...l, [open.id]: t.type }));
                  setTool(t.type);
                  setOpen(null);
                }}
              >
                <t.icon size={17} /> {t.label}
              </button>
            ))}
          </div>
        )}
      </Popover>
      <span className="my-1 h-px w-6 bg-line" />
      <button
        className={`icon-btn h-9 w-9 ${magnet !== 'off' ? 'active' : ''}`}
        title={`Magnet: ${magnet}`}
        onClick={() => set({ magnet: magnet === 'off' ? 'weak' : magnet === 'weak' ? 'strong' : 'off' })}
      >
        <Magnet size={19} />
        {magnet === 'strong' && <span className="absolute ml-5 mt-5 text-[8px] font-bold">S</span>}
      </button>
      <button className={`icon-btn h-9 w-9 ${keep ? 'active' : ''}`} title="Stay in drawing mode" onClick={() => setKeep(!keep)}>
        {keep ? <Lock size={19} /> : <Unlock size={19} />}
      </button>
      <button className={`icon-btn h-9 w-9 ${hidden ? 'active' : ''}`} title={hidden ? 'Show drawings' : 'Hide all drawings'} onClick={() => setHidden(!hidden)}>
        {hidden ? <EyeOff size={19} /> : <Eye size={19} />}
      </button>
      <button
        className="icon-btn h-9 w-9"
        title="Remove all drawings"
        onClick={async () => {
          if (await confirmDialog('Remove all drawings on this symbol?')) clear(symbol);
        }}
      >
        <Trash2 size={19} />
      </button>
    </div>
  );
}

/** Mobile: a floating button that opens a sheet of drawing tools. */
export function MobileDrawingButton({ tool, setTool, symbol }: { tool: DrawingType | null; setTool: (t: DrawingType | null) => void; symbol: string }) {
  const [open, setOpen] = useState(false);
  const clear = useDrawings((s) => s.clear);
  const magnet = useSettings((s) => s.magnet);
  const set = useSettings((s) => s.set);
  return (
    <>
      {tool ? (
        <button className="flex h-8 items-center gap-1 rounded-full bg-accent px-3 text-xs font-semibold text-white" onClick={() => setTool(null)}>
          {TOOL_MAP[tool].label} <X size={14} />
        </button>
      ) : (
        <button className="icon-btn" title="Drawing tools" onClick={() => setOpen(true)}>
          <PencilRuler size={18} />
        </button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Drawing tools">
        <div className="p-3">
          <div className="mb-3 flex gap-2">
            <button className={`chip ${magnet !== 'off' ? 'active' : ''}`} onClick={() => set({ magnet: magnet === 'off' ? 'strong' : 'off' })}>
              <Magnet size={13} /> Magnet {magnet !== 'off' ? 'on' : 'off'}
            </button>
            <button
              className="chip"
              onClick={async () => {
                if (await confirmDialog('Remove all drawings on this symbol?')) clear(symbol);
                setOpen(false);
              }}
            >
              <Trash2 size={13} /> Remove all
            </button>
          </div>
          {TOOL_GROUPS.map((g) => (
            <div key={g.id} className="mb-3">
              <div className="mb-1.5 text-xs font-semibold uppercase text-muted">{g.label}</div>
              <div className="grid grid-cols-4 gap-2">
                {g.tools.map((t) => (
                  <button
                    key={t.type}
                    className="flex flex-col items-center gap-1 rounded-lg border border-line p-2 text-[11px] hover:bg-hover"
                    onClick={() => {
                      setTool(t.type);
                      setOpen(false);
                    }}
                  >
                    <t.icon size={20} />
                    <span className="text-center leading-tight">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
          <p className="text-xs text-muted">Tip: tap to place points, or drag to draw two-point tools. Tap a drawing to edit, move or delete it.</p>
        </div>
      </Modal>
    </>
  );
}
