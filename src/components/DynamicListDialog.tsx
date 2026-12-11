import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { ArrowDown, ArrowUp, Eye, Loader2, Pin, Plus, X, Zap } from 'lucide-react';
import { Menu, Modal, toast, useMenu } from './ui';
import { FilterEditor } from './FilterEditor';
import { openSymbolSearch } from './SymbolSearch';
import { displaySymbol, fmtCompact } from '../lib/format';
import { FIELDS, PREDEFINED, REGIONS, describe } from '../lib/screenerFields';
import { DYNAMIC_PRESETS, DYNAMIC_SORTS, REFRESH_CHOICES, blankSpec, runDynamic, specFromScreen } from '../lib/dynamicLists';
import { useWatchlists, type DynamicSpec } from '../store/watchlists';
import { useScreens, type FilterVal } from '../store/screens';

interface DialogState {
  open: boolean;
  /** The list being edited; none to create one. */
  listId?: string;
  /** A starting point for a new list (e.g. from the screener). */
  seed?: { name: string; spec: DynamicSpec };
}

const useDynamicDialog = create<DialogState>(() => ({ open: false }));

export const openDynamicListDialog = (opts: Omit<DialogState, 'open'> = {}) => useDynamicDialog.setState({ open: true, ...opts });

export function DynamicListDialogHost() {
  const st = useDynamicDialog();
  if (!st.open) return null;
  return <DynamicListDialog key={st.listId ?? 'new'} listId={st.listId} seed={st.seed} onClose={() => useDynamicDialog.setState({ open: false, listId: undefined, seed: undefined })} />;
}

function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: [T, ReactNode][]; onChange: (v: T) => void }) {
  return (
    <span className="flex flex-wrap gap-1">
      {options.map(([v, text]) => (
        <button key={String(v)} type="button" className={`chip !px-2.5 ${value === v ? 'active' : ''}`} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </span>
  );
}

function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">
        {label}
        {hint && <span className="ml-1.5 font-normal normal-case tracking-normal">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function DynamicListDialog({ listId, seed, onClose }: { listId?: string; seed?: DialogState['seed']; onClose: () => void }) {
  const wl = useWatchlists();
  const screens = useScreens((s) => s.screens);
  const existing = listId ? wl.lists.find((l) => l.id === listId) : undefined;
  const [name, setName] = useState(existing?.name ?? seed?.name ?? 'Top gainers');
  const [spec, setSpec] = useState<DynamicSpec>(() => existing?.dynamic ?? seed?.spec ?? blankSpec(DYNAMIC_PRESETS[0].spec));
  const [preset, setPreset] = useState<string | null>(existing || seed ? null : DYNAMIC_PRESETS[0].id);
  const [editing, setEditing] = useState<{ id: string; el: HTMLElement } | null>(null);
  const addMenu = useMenu();
  const [preview, setPreview] = useState<{ symbols: string[]; total: number; loading: boolean; error?: string }>({ symbols: [], total: 0, loading: true });

  const set = (patch: Partial<DynamicSpec>) => {
    setPreset(null);
    setSpec((s) => ({ ...s, ...patch }));
  };
  const applyPreset = (id: string) => {
    const p = DYNAMIC_PRESETS.find((x) => x.id === id)!;
    setPreset(id);
    setName(p.name);
    setSpec((s) => blankSpec({ ...p.spec, pinned: s.pinned }));
  };

  // Live preview of the matches, a moment after the last change.
  const queryJson = JSON.stringify([spec.source, spec.asset, spec.region, spec.filters, spec.logic, spec.sort, spec.limit, spec.predefined, spec.hidden]);
  useEffect(() => {
    let live = true;
    setPreview((p) => ({ ...p, loading: true }));
    const t = setTimeout(async () => {
      try {
        const r = await runDynamic(spec);
        if (live) setPreview({ ...r, loading: false });
      } catch (e) {
        if (live) setPreview({ symbols: [], total: 0, loading: false, error: (e as Error).message });
      }
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryJson]);

  const fields = FIELDS.filter((f) => f.assets.includes(spec.asset));
  const active = fields.filter((f) => spec.filters[f.id] !== undefined);
  const sorts = DYNAMIC_SORTS.filter((s) => s.assets.includes(spec.asset));
  const shown = useMemo(() => preview.symbols.filter((s) => !spec.pinned.includes(s) && !spec.hidden.includes(s)).slice(0, spec.limit), [preview.symbols, spec.pinned, spec.hidden, spec.limit]);

  const setFilter = (id: string, v: FilterVal | null) => {
    const f = { ...spec.filters };
    if (v === null) delete f[id];
    else f[id] = v;
    set({ filters: f });
  };

  const setAsset = (asset: DynamicSpec['asset']) => {
    const ok = DYNAMIC_SORTS.find((s) => s.field === spec.sort.field)?.assets.includes(asset);
    set({ asset, sort: ok ? spec.sort : { field: asset === 'ETF' ? 'fundnetassets' : 'intradaymarketcap', dir: 'DESC' } });
  };

  const addPinned = () =>
    openSymbolSearch({
      title: 'Always show',
      onSelect: (sym) => setSpec((s) => ({ ...s, pinned: s.pinned.includes(sym) ? s.pinned : [...s.pinned, sym], hidden: s.hidden.filter((h) => h !== sym) })),
    });

  const save = () => {
    const n = name.trim() || 'Dynamic list';
    const next = { ...spec, results: preview.loading || preview.error ? spec.results : preview.symbols, refreshed: preview.loading || preview.error ? spec.refreshed : Date.now() };
    if (existing) {
      if (n !== existing.name) wl.renameList(existing.id, n);
      wl.updateDynamic(existing.id, next);
      toast('Dynamic list updated', n, 'success');
    } else {
      wl.createDynamic(n, next);
      toast('Dynamic list created', n, 'success');
    }
    onClose();
  };

  const presetGrid = !existing && !seed && (
    <Field label="Start from">
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {DYNAMIC_PRESETS.map((p) => (
          <button
            key={p.id}
            className={`rounded-md border px-2.5 py-2 text-left transition-colors ${preset === p.id ? 'border-accent bg-accent/10' : 'border-line hover:bg-hover'}`}
            onClick={() => applyPreset(p.id)}
          >
            <div className="text-sm font-semibold">{p.name}</div>
            <div className="line-clamp-2 text-[11px] leading-tight text-muted">{p.desc}</div>
          </button>
        ))}
      </div>
      {screens.length > 0 && (
        <select
          className="input mt-1.5 w-full"
          value=""
          onChange={(e) => {
            const s = screens.find((x) => x.id === e.target.value);
            if (!s) return;
            setPreset(null);
            setName(s.name);
            setSpec((cur) => ({ ...specFromScreen(s), pinned: cur.pinned }));
          }}
        >
          <option value="">Or use a saved screen…</option>
          {screens.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );

  return (
    <Modal
      open
      onClose={onClose}
      width={620}
      full
      title={
        <span className="flex items-center gap-2">
          <Zap size={16} className="text-accent" /> {existing ? 'Edit dynamic list' : 'New dynamic list'}
        </span>
      }
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" onClick={save}>
            {existing ? 'Save' : 'Create list'}
          </button>
        </>
      }
    >
      <div className="space-y-5 p-4">
        <p className="text-sm text-muted">A dynamic list fills itself from a screen and refreshes on its own. Pinned symbols always stay at the top.</p>
        {presetGrid}
        <Field label="Name">
          <input className="input w-full" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </Field>

        <Field label="Matches from">
          <Seg
            value={spec.source}
            options={[
              ['screen', 'My filters'],
              ['predefined', 'Pre-built screen'],
            ]}
            onChange={(source) => set({ source, predefined: spec.predefined ?? 'day_gainers' })}
          />
        </Field>

        {spec.source === 'predefined' ? (
          <Field label="Screen">
            <select className="input w-full" value={spec.predefined} onChange={(e) => set({ predefined: e.target.value })}>
              {PREDEFINED.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Asset">
                <Seg
                  value={spec.asset}
                  options={[
                    ['EQUITY', 'Stocks'],
                    ['ETF', 'ETFs'],
                  ]}
                  onChange={setAsset}
                />
              </Field>
              <Field label="Region">
                <select className="input w-full" value={spec.region} onChange={(e) => set({ region: e.target.value })}>
                  {REGIONS.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Filters" hint={active.length > 1 ? undefined : active.length ? '' : '— none: every match in the region'}>
              <div className="flex flex-wrap items-center gap-1.5">
                {active.map((f) => (
                  <span key={f.id} className="chip active h-8 gap-1 !pr-1">
                    <button className="flex items-center gap-1" onClick={(e) => setEditing({ id: f.id, el: e.currentTarget })}>
                      <span className="text-muted">{f.label}:</span> {describe(f, spec.filters[f.id])}
                    </button>
                    <button className="rounded p-0.5 hover:bg-hover" aria-label={`Remove ${f.label} filter`} onClick={() => setFilter(f.id, null)}>
                      <X size={13} />
                    </button>
                  </span>
                ))}
                <button className="chip h-8" onClick={(e) => addMenu.show(e.currentTarget)}>
                  <Plus size={13} /> Add filter
                </button>
              </div>
              {active.length > 1 && (
                <div className="flex items-center gap-2 pt-1 text-sm">
                  <span className="text-muted">Match</span>
                  <Seg
                    value={spec.logic}
                    options={[
                      ['AND', 'all filters'],
                      ['OR', 'any filter'],
                    ]}
                    onChange={(logic) => set({ logic })}
                  />
                </div>
              )}
            </Field>
            <Field label="Sort by">
              <div className="flex gap-1.5">
                <select className="input min-w-0 flex-1" value={spec.sort.field} onChange={(e) => set({ sort: { ...spec.sort, field: e.target.value } })}>
                  {sorts.map((s) => (
                    <option key={s.field} value={s.field}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <button className="btn-outline shrink-0" onClick={() => set({ sort: { ...spec.sort, dir: spec.sort.dir === 'DESC' ? 'ASC' : 'DESC' } })}>
                  {spec.sort.dir === 'DESC' ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
                  {spec.sort.dir === 'DESC' ? 'High → low' : 'Low → high'}
                </button>
              </div>
            </Field>
          </>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Show up to">
            <Seg value={spec.limit} options={[10, 25, 50, 100].map((n) => [n, String(n)] as [number, string])} onChange={(limit) => set({ limit })} />
          </Field>
          <Field label="Refresh every">
            <Seg value={spec.refresh} options={REFRESH_CHOICES.map((m) => [m, m < 60 ? `${m} min` : '1 hr'] as [number, string])} onChange={(refresh) => setSpec((s) => ({ ...s, refresh }))} />
          </Field>
        </div>

        <Field label={<span className="inline-flex items-center gap-1"><Pin size={12} /> Always shown</span>} hint="— pinned above the matches, whether they match or not">
          <div className="flex flex-wrap items-center gap-1.5">
            {spec.pinned.map((s) => (
              <span key={s} className="chip h-8 gap-1 !pr-1">
                {displaySymbol(s)}
                <button className="rounded p-0.5 hover:bg-hover" aria-label={`Unpin ${s}`} onClick={() => setSpec((x) => ({ ...x, pinned: x.pinned.filter((p) => p !== s) }))}>
                  <X size={13} />
                </button>
              </span>
            ))}
            <button className="chip h-8" onClick={addPinned}>
              <Plus size={13} /> Add symbol
            </button>
          </div>
        </Field>

        {spec.hidden.length > 0 && (
          <Field label={<span className="inline-flex items-center gap-1"><Eye size={12} /> Hidden matches</span>} hint="— removed from the list; tap to bring back">
            <div className="flex flex-wrap gap-1.5">
              {spec.hidden.map((s) => (
                <button key={s} className="chip h-8 line-through decoration-muted" onClick={() => setSpec((x) => ({ ...x, hidden: x.hidden.filter((h) => h !== s) }))}>
                  {displaySymbol(s)}
                </button>
              ))}
            </div>
          </Field>
        )}

        <Field
          label="Preview"
          hint={
            preview.loading ? (
              <Loader2 size={12} className="inline animate-spin" />
            ) : preview.error ? undefined : (
              `— ${fmtCompact(preview.total)} match${preview.total === 1 ? '' : 'es'}${preview.total > shown.length ? `, showing ${shown.length}` : ''}`
            )
          }
        >
          {preview.error ? (
            <div className="text-sm text-down">{preview.error}</div>
          ) : (
            <div className={`flex flex-wrap gap-1 ${preview.loading ? 'opacity-50' : ''}`}>
              {spec.pinned.map((s) => (
                <span key={s} className="inline-flex items-center gap-0.5 rounded bg-accent/15 px-1.5 py-0.5 text-xs font-medium">
                  <Pin size={10} />
                  {displaySymbol(s)}
                </span>
              ))}
              {shown.map((s) => (
                <span key={s} className="rounded bg-panel2 px-1.5 py-0.5 text-xs">
                  {displaySymbol(s)}
                </span>
              ))}
              {!preview.loading && !shown.length && <span className="text-sm text-muted">Nothing matches right now. The list fills in when something does.</span>}
            </div>
          )}
        </Field>
      </div>
      <Menu
        {...addMenu}
        items={fields
          .filter((f) => spec.filters[f.id] === undefined)
          .map((f) => ({
            label: f.label,
            onClick: () => {
              const anchor = addMenu.anchor as HTMLElement;
              setFilter(f.id, f.kind === 'multi' ? [] : {});
              setTimeout(() => setEditing({ id: f.id, el: anchor }), 0);
            },
          }))}
        title="Add filter"
      />
      {editing && (
        <FilterEditor
          key={editing.id}
          def={FIELDS.find((f) => f.id === editing.id)!}
          anchor={editing.el}
          value={spec.filters[editing.id]}
          onChange={(v) => setFilter(editing.id, v)}
          onClose={() => setEditing(null)}
        />
      )}
    </Modal>
  );
}
