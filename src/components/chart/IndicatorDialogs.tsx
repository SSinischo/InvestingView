import { create } from 'zustand';
import { useMemo, useState } from 'react';
import { Code2, Search, Star, Trash2 } from 'lucide-react';
import { CATEGORIES, INDICATORS, INDICATOR_MAP, SOURCES, buildCtx, defaultInputs, type Bar } from '../../indicators/registry';
import { analyzeScript, SCRIPT_TEMPLATE } from '../../indicators/script';
import { useCharts, type IndicatorInstance, type PlotStyle } from '../../store/charts';
import { uid } from '../../lib/format';
import { Modal, Tabs, promptText, toast } from '../ui';
import { DRAW_COLORS } from './drawingTools';
import { controllers } from './chartUi';

// ------------------------------------------------------------------ host store
interface PickerOpts {
  onAdd: (inst: IndicatorInstance) => void;
  onApplyTemplate?: (list: IndicatorInstance[]) => void;
  current?: IndicatorInstance[];
  chartId?: string;
}
interface SettingsOpts {
  instance: IndicatorInstance;
  onSave: (patch: Partial<IndicatorInstance>) => void;
}
const useDlg = create<{ picker: PickerOpts | null; settings: SettingsOpts | null }>(() => ({ picker: null, settings: null }));
export const openIndicatorPicker = (o: PickerOpts) => useDlg.setState({ picker: o });
export const openIndicatorSettings = (o: SettingsOpts) => useDlg.setState({ settings: o });

export function IndicatorDialogsHost() {
  const { picker, settings } = useDlg();
  return (
    <>
      {picker && <IndicatorPicker opts={picker} onClose={() => useDlg.setState({ picker: null })} />}
      {settings && <IndicatorSettings key={settings.instance.id} opts={settings} onClose={() => useDlg.setState({ settings: null })} />}
    </>
  );
}

export function newInstance(type: string): IndicatorInstance {
  const def = INDICATOR_MAP[type];
  return { id: uid(), type, inputs: def ? defaultInputs(def) : {}, styles: {}, visible: true };
}

// ------------------------------------------------------------------ picker
function IndicatorPicker({ opts, onClose }: { opts: PickerOpts; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'all' | 'favorites' | 'templates' | 'scripts'>('all');
  const [cat, setCat] = useState<string>('All');
  const favorites = useCharts((s) => s.favoriteIndicators);
  const toggleFav = useCharts((s) => s.toggleFavoriteIndicator);
  const templates = useCharts((s) => s.templates);
  const saveTemplate = useCharts((s) => s.saveTemplate);
  const deleteTemplate = useCharts((s) => s.deleteTemplate);
  const [added, setAdded] = useState<string[]>([]);

  const list = useMemo(() => {
    const needle = q.toLowerCase();
    return INDICATORS.filter(
      (d) =>
        (!needle || d.name.toLowerCase().includes(needle) || d.short.toLowerCase().includes(needle)) &&
        (tab !== 'favorites' || favorites.includes(d.id)) &&
        (cat === 'All' || d.category === cat),
    );
  }, [q, tab, cat, favorites]);

  const add = (type: string) => {
    opts.onAdd(newInstance(type));
    setAdded((a) => [...a, type]);
    toast(`Added ${INDICATOR_MAP[type].name}`, undefined, 'success', 1500);
  };

  return (
    <Modal open onClose={onClose} title="Indicators, metrics & strategies" width={720} full>
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2">
          <Search size={16} className="text-muted" />
          <input autoFocus className="h-9 flex-1 outline-none" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Tabs
          className="px-2"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'all', label: 'Technicals' },
            { id: 'favorites', label: 'Favorites' },
            { id: 'templates', label: 'Templates' },
            { id: 'scripts', label: 'My scripts' },
          ]}
        />
        {(tab === 'all' || tab === 'favorites') && (
          <>
            <div className="no-scrollbar flex gap-1.5 overflow-x-auto px-4 py-2">
              {['All', ...CATEGORIES.filter((c) => INDICATORS.some((d) => d.category === c))].map((c) => (
                <button key={c} className={`chip ${cat === c ? 'active' : ''}`} onClick={() => setCat(c)}>
                  {c}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              {list.map((d) => (
                <div key={d.id} className="group flex cursor-pointer items-center gap-2 px-4 py-2 hover:bg-hover" onClick={() => add(d.id)}>
                  <button
                    className={`p-1 ${favorites.includes(d.id) ? 'text-[#fbc02d]' : 'text-muted opacity-60 group-hover:opacity-100'}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFav(d.id);
                    }}
                  >
                    <Star size={15} fill={favorites.includes(d.id) ? 'currentColor' : 'none'} />
                  </button>
                  <span className="flex-1">{d.name}</span>
                  {added.filter((a) => a === d.id).length > 0 && <span className="text-xs text-accent">×{added.filter((a) => a === d.id).length}</span>}
                  <span className="text-xs text-muted">{d.category}</span>
                </div>
              ))}
              {!list.length && <div className="p-6 text-center text-muted">No indicators match</div>}
            </div>
          </>
        )}
        {tab === 'templates' && (
          <div className="min-h-0 flex-1 overflow-auto p-4">
            <button
              className="btn-outline mb-3"
              disabled={!opts.current?.length}
              onClick={async () => {
                const n = await promptText('Template name', 'My template');
                if (n && opts.current) {
                  saveTemplate(n, opts.current);
                  toast('Template saved', n, 'success');
                }
              }}
            >
              Save current indicators as template
            </button>
            {templates.map((t) => (
              <div key={t.id} className="flex items-center gap-2 border-b border-line py-2">
                <button
                  className="flex-1 text-left hover:text-accent"
                  onClick={() => {
                    opts.onApplyTemplate?.(t.indicators.map((i) => ({ ...structuredClone(i), id: uid() })));
                    onClose();
                  }}
                >
                  <div className="font-medium">{t.name}</div>
                  <div className="text-xs text-muted">{t.indicators.map((i) => INDICATOR_MAP[i.type]?.short ?? 'Script').join(', ')}</div>
                </button>
                <button className="icon-btn text-down" onClick={() => deleteTemplate(t.id)}>
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            {!templates.length && <div className="text-sm text-muted">No templates yet. Templates let you apply a set of indicators to any chart in one click.</div>}
          </div>
        )}
        {tab === 'scripts' && <ScriptEditor chartId={opts.chartId} onAdd={(i) => { opts.onAdd(i); onClose(); }} />}
      </div>
    </Modal>
  );
}

const SCRIPTS_KEY = 'sv-scripts';
function ScriptEditor({ onAdd, chartId, initial }: { onAdd: (i: IndicatorInstance) => void; chartId?: string; initial?: { name: string; code: string } }) {
  const [saved, setSaved] = useState<{ name: string; code: string }[]>(() => JSON.parse(localStorage.getItem(SCRIPTS_KEY) ?? '[]'));
  const [name, setName] = useState(initial?.name ?? 'My Script');
  const [code, setCode] = useState(initial?.code ?? SCRIPT_TEMPLATE);
  const [err, setErr] = useState<string>();
  const persist = (list: { name: string; code: string }[]) => {
    setSaved(list);
    localStorage.setItem(SCRIPTS_KEY, JSON.stringify(list));
  };
  const sampleCtx = () => {
    const eng = chartId ? controllers.get(chartId)?.engine : undefined;
    const bars: Bar[] = eng?.bars.length
      ? eng.bars
      : Array.from({ length: 300 }, (_, i) => ({ t: i * 86400, o: 100 + Math.sin(i / 10) * 5, h: 102 + Math.sin(i / 10) * 5, l: 98 + Math.sin(i / 10) * 5, c: 100 + Math.sin(i / 9) * 5, v: 1000 }));
    return buildCtx(bars, eng?.intervalSec ?? 86400, false, 0);
  };
  const addToChart = () => {
    const meta = analyzeScript(code, sampleCtx());
    if (meta.error) return setErr(meta.error);
    if (!meta.plots.length && !meta.levels.length) return setErr('Script must call plot() at least once');
    setErr(undefined);
    const inputs: Record<string, string | number | boolean> = { name };
    for (const i of meta.inputs) inputs[`in_${i.name}`] = i.default;
    onAdd({ id: uid(), type: 'script', script: code, scriptMeta: meta, inputs, styles: {}, visible: true });
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Code2 size={16} className="text-muted" />
        <input className="input flex-1" value={name} onChange={(e) => setName(e.target.value)} />
        <button
          className="btn-outline"
          onClick={() => {
            persist([...saved.filter((s) => s.name !== name), { name, code }]);
            toast('Script saved', name, 'success');
          }}
        >
          Save
        </button>
        <button className="btn-primary" onClick={addToChart}>
          Add to chart
        </button>
      </div>
      {saved.length > 0 && (
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
          {saved.map((s) => (
            <span key={s.name} className="chip">
              <button onClick={() => { setName(s.name); setCode(s.code); }}>{s.name}</button>
              <button className="text-muted hover:text-down" onClick={() => persist(saved.filter((x) => x.name !== s.name))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <textarea
        spellCheck={false}
        className="min-h-[260px] flex-1 resize-none rounded border border-line bg-panel2 p-3 font-mono text-[12.5px] leading-5 outline-none focus:border-accent"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Tab') {
            e.preventDefault();
            const t = e.currentTarget;
            const s = t.selectionStart;
            setCode(code.slice(0, s) + '  ' + code.slice(t.selectionEnd));
            requestAnimationFrame(() => (t.selectionStart = t.selectionEnd = s + 2));
          }
        }}
      />
      {err && <div className="rounded bg-down/10 px-3 py-2 text-sm text-down">Error: {err}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ settings
function IndicatorSettings({ opts, onClose }: { opts: SettingsOpts; onClose: () => void }) {
  const inst = opts.instance;
  const def = INDICATOR_MAP[inst.type];
  const [tab, setTab] = useState<'inputs' | 'style' | 'code'>(inst.type === 'script' ? 'code' : 'inputs');
  const [inputs, setInputs] = useState({ ...(def ? defaultInputs(def) : {}), ...inst.inputs });
  const [styles, setStyles] = useState<Record<string, PlotStyle>>({ ...inst.styles });
  const [code, setCode] = useState(inst.script ?? '');
  const plots = def?.plots ?? inst.scriptMeta?.plots ?? [];

  const save = () => {
    if (inst.type === 'script') {
      const ctxBars: Bar[] = Array.from({ length: 300 }, (_, i) => ({ t: i * 86400, o: 100, h: 101 + (i % 5), l: 99 - (i % 3), c: 100 + Math.sin(i / 7) * 3, v: 1000 }));
      const meta = analyzeScript(code, buildCtx(ctxBars, 86400, false, 0), inputs);
      if (meta.error) return toast('Script error', meta.error, 'error');
      opts.onSave({ inputs, styles, script: code, scriptMeta: meta });
    } else opts.onSave({ inputs, styles });
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={def?.name ?? String(inst.inputs.name ?? 'Script')}
      width={460}
      footer={
        <>
          {def && (
            <button className="btn-ghost mr-auto" onClick={() => { setInputs(defaultInputs(def)); setStyles({}); }}>
              Defaults
            </button>
          )}
          <button className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" onClick={save}>
            OK
          </button>
        </>
      }
    >
      <Tabs
        className="px-2"
        value={tab}
        onChange={setTab}
        tabs={inst.type === 'script' ? [{ id: 'code', label: 'Code' }, { id: 'inputs', label: 'Inputs' }, { id: 'style', label: 'Style' }] : [{ id: 'inputs', label: 'Inputs' }, { id: 'style', label: 'Style' }]}
      />
      <div className="space-y-3 p-4">
        {tab === 'inputs' &&
          (def
            ? def.inputs.map((i) => (
                <label key={i.id} className="flex items-center justify-between gap-3">
                  <span className="text-sm">{i.label}</span>
                  {i.type === 'bool' ? (
                    <input type="checkbox" checked={!!inputs[i.id]} onChange={(e) => setInputs({ ...inputs, [i.id]: e.target.checked })} />
                  ) : i.type === 'select' || i.type === 'source' ? (
                    <select className="input w-40" value={String(inputs[i.id])} onChange={(e) => setInputs({ ...inputs, [i.id]: e.target.value })}>
                      {(i.type === 'source' ? SOURCES : i.options).map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  ) : i.type === 'string' ? (
                    <input className="input w-40" value={String(inputs[i.id])} onChange={(e) => setInputs({ ...inputs, [i.id]: e.target.value })} />
                  ) : (
                    <input
                      type="number"
                      className="input w-40"
                      value={String(inputs[i.id])}
                      step={i.step ?? 1}
                      min={i.min}
                      onChange={(e) => setInputs({ ...inputs, [i.id]: e.target.value === '' ? '' : Number(e.target.value) })}
                    />
                  )}
                </label>
              ))
            : (inst.scriptMeta?.inputs ?? []).map((i) => (
                <label key={i.name} className="flex items-center justify-between gap-3">
                  <span className="text-sm">{i.name}</span>
                  <input
                    className="input w-40"
                    value={String(inputs[`in_${i.name}`] ?? i.default)}
                    onChange={(e) => setInputs({ ...inputs, [`in_${i.name}`]: typeof i.default === 'number' ? Number(e.target.value) : e.target.value })}
                  />
                </label>
              )))}
        {tab === 'style' &&
          plots.map((p) => {
            const st = styles[p.id] ?? {};
            const set = (patch: PlotStyle) => setStyles({ ...styles, [p.id]: { ...st, ...patch } });
            return (
              <div key={p.id} className="flex items-center gap-2">
                <input type="checkbox" checked={st.visible !== false} onChange={(e) => set({ visible: e.target.checked })} />
                <span className="flex-1 text-sm">{p.label}</span>
                <div className="flex gap-1">
                  {DRAW_COLORS.slice(0, 6).map((c) => (
                    <button key={c} className={`h-5 w-5 rounded border ${(st.color ?? p.color) === c ? 'border-fg' : 'border-line'}`} style={{ background: c }} onClick={() => set({ color: c })} />
                  ))}
                  <input type="color" className="h-5 w-6" value={(st.color ?? p.color).slice(0, 7)} onChange={(e) => set({ color: e.target.value })} />
                </div>
                <select className="input h-7 w-16 text-xs" value={st.width ?? ('width' in p ? (p as { width?: number }).width : undefined) ?? 1} onChange={(e) => set({ width: Number(e.target.value) })}>
                  {[1, 2, 3, 4].map((w) => (
                    <option key={w} value={w}>
                      {w}px
                    </option>
                  ))}
                </select>
                <select className="input h-7 w-16 text-xs" value={st.style ?? 0} onChange={(e) => set({ style: Number(e.target.value) as 0 })}>
                  <option value={0}>──</option>
                  <option value={2}>- -</option>
                  <option value={1}>···</option>
                </select>
              </div>
            );
          })}
        {tab === 'code' && (
          <textarea
            spellCheck={false}
            className="h-80 w-full resize-none rounded border border-line bg-panel2 p-3 font-mono text-[12.5px] leading-5 outline-none focus:border-accent"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        )}
      </div>
    </Modal>
  );
}
