import { create } from 'zustand';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, BookOpen, Check, Code2, Play, Search, Star, Trash2 } from 'lucide-react';
import { CATEGORIES, INDICATORS, INDICATOR_MAP, SOURCES, buildCtx, defaultInputs, type Bar } from '../../indicators/registry';
import { analyzeScript, storedMeta, SCRIPT_TEMPLATE, type ScriptLang, type ScriptMeta } from '../../indicators/script';
import { EXAMPLES, STARTER } from '../../indicators/lang/examples';
import { useCharts, type IndicatorInstance, type PlotStyle } from '../../store/charts';
import { uid } from '../../lib/format';
import { Modal, Tabs, confirmDialog, promptText, toast } from '../ui';
import { CodeEditor } from './CodeEditor';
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
        {tab !== 'scripts' && (
          <div className="flex items-center gap-2 border-b border-line px-4 py-2">
            <Search size={16} className="text-muted" />
            <input autoFocus className="h-9 flex-1 outline-none" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        )}
        <Tabs
          className="px-2"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'all', label: 'Technicals' },
            { id: 'favorites', label: 'Favorites' },
            { id: 'templates', label: 'Templates' },
            { id: 'scripts', label: 'Scripts' },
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
        {tab === 'scripts' && <ScriptEditor chartId={opts.chartId} onClose={onClose} onAdd={(i) => { opts.onAdd(i); onClose(); }} />}
      </div>
    </Modal>
  );
}

/** Bars to test a script on: the chart's own data when available, else a synthetic series. */
function scriptCtx(chartId?: string, instanceId?: string) {
  let eng = chartId ? controllers.get(chartId)?.engine : undefined;
  if (!eng && instanceId) for (const c of controllers.values()) if (c.engine.indicatorConfig.some((i) => i.id === instanceId)) eng = c.engine;
  if (eng?.bars.length) return eng.indicatorCtx();
  const bars: Bar[] = Array.from({ length: 300 }, (_, i) => {
    const c = 100 + Math.sin(i / 9) * 5 + Math.cos(i / 23) * 3;
    return { t: 1_700_000_000 + i * 86400, o: c - Math.sin(i) * 0.6, h: c + 1 + Math.abs(Math.sin(i / 3)), l: c - 1 - Math.abs(Math.cos(i / 4)), c, v: 1000 + (i % 13) * 90 };
  });
  return buildCtx(bars, 86400, false, 0);
}

function summary(m: ScriptMeta) {
  const parts: string[] = [];
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
  if (m.plots.length) parts.push(n(m.plots.length, 'plot'));
  if (m.levels.length) parts.push(n(m.levels.length, 'level'));
  if (m.drawn?.markers) parts.push(n(m.drawn.markers, 'marker'));
  if (m.drawn?.barColors) parts.push('bar colors');
  if (m.drawn?.background) parts.push('background');
  if (m.inputs.length) parts.push(n(m.inputs.length, 'input'));
  parts.push(m.overlay ? 'on the price chart' : 'in its own pane');
  return parts.join(' · ');
}

const hasOutput = (m: ScriptMeta) => m.plots.length > 0 || m.levels.length > 0 || !!m.drawn?.markers || !!m.drawn?.barColors || !!m.drawn?.background;

function ScriptResult({ meta, onJump }: { meta: ScriptMeta | null; onJump: (line: number) => void }) {
  if (!meta) return null;
  if (meta.error)
    return (
      <div className="flex items-start gap-2 rounded bg-down/10 px-3 py-2 text-sm text-down">
        <AlertTriangle size={15} className="mt-0.5 shrink-0" />
        <span className="min-w-0 flex-1 break-words">{meta.error}</span>
        {meta.errorLine && (
          <button className="shrink-0 underline" onClick={() => onJump(meta.errorLine!)}>
            Go to line
          </button>
        )}
      </div>
    );
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2 rounded bg-up/10 px-3 py-1.5 text-sm text-up">
        <Check size={15} className="shrink-0" />
        <span className="min-w-0 flex-1">{hasOutput(meta) ? summary(meta) : 'Runs, but draws nothing yet: call plot(), hline(), mark() or bar_color()'}</span>
      </div>
      {!!meta.logs?.length && (
        <pre className="max-h-28 overflow-auto rounded border border-line bg-panel2 px-3 py-1.5 font-mono text-[11.5px] leading-[18px] text-muted">{meta.logs.join('\n')}</pre>
      )}
    </div>
  );
}

function ScriptEditor({ onAdd, chartId, onClose }: { onAdd: (i: IndicatorInstance) => void; chartId?: string; onClose: () => void }) {
  const scripts = useCharts((s) => s.scripts);
  const saveScript = useCharts((s) => s.saveScript);
  const deleteScript = useCharts((s) => s.deleteScript);
  const nav = useNavigate();
  const [id, setId] = useState<string>();
  const [name, setName] = useState('My Script');
  const [lang, setLang] = useState<ScriptLang>('stonks');
  const [code, setCode] = useState(STARTER);
  const [result, setResult] = useState<ScriptMeta | null>(null);
  const [jump, setJump] = useState<{ line: number; n: number }>();

  const check = () => {
    const meta = analyzeScript(code, scriptCtx(chartId), {}, lang);
    setResult(meta);
    return meta;
  };
  const load = (n: string, c: string, l: ScriptLang, sid?: string) => {
    setName(n);
    setCode(c);
    setLang(l);
    setId(sid);
    setResult(null);
  };
  const addToChart = () => {
    const meta = check();
    if (meta.error) return setJump({ line: meta.errorLine ?? 1, n: Date.now() });
    if (!hasOutput(meta)) return;
    const title = name.trim() && name !== 'My Script' ? name.trim() : meta.title ?? (name.trim() || 'Script');
    const inputs: Record<string, string | number | boolean> = { name: title };
    for (const i of meta.inputs) inputs[`in_${i.name}`] = i.default;
    onAdd({ id: uid(), type: 'script', script: code, scriptLang: lang, scriptMeta: storedMeta(meta), inputs, styles: {}, visible: true });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Code2 size={16} className="shrink-0 text-muted" />
        <input className="input min-w-0 flex-1" value={name} onChange={(e) => setName(e.target.value)} aria-label="Script name" />
        <select
          className="input w-auto"
          value={lang}
          onChange={(e) => {
            const l = e.target.value as ScriptLang;
            setLang(l);
            setResult(null);
            if (code === STARTER || code === SCRIPT_TEMPLATE) setCode(l === 'stonks' ? STARTER : SCRIPT_TEMPLATE);
          }}
          aria-label="Language"
        >
          <option value="stonks">StonksScript</option>
          <option value="js">JavaScript</option>
        </select>
      </div>
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
        <select
          className="chip shrink-0"
          value=""
          onChange={(e) => {
            const ex = EXAMPLES.find((x) => x.name === e.target.value);
            if (ex) load(ex.name, ex.code, 'stonks');
          }}
          aria-label="Load an example"
        >
          <option value="">Examples…</option>
          {EXAMPLES.map((ex) => (
            <option key={ex.name} value={ex.name}>
              {ex.name}
            </option>
          ))}
        </select>
        <button
          className="chip shrink-0"
          onClick={() => {
            onClose();
            nav('/guide/scripting');
          }}
        >
          <BookOpen size={13} /> Guide
        </button>
        {scripts.map((s) => (
          <span key={s.id} className={`chip shrink-0 ${s.id === id ? 'active' : ''}`}>
            <button onClick={() => load(s.name, s.code, s.lang, s.id)}>{s.name}</button>
            <button
              className="text-muted hover:text-down"
              aria-label={`Delete ${s.name}`}
              onClick={async () => {
                if (await confirmDialog(`Delete the script "${s.name}"?`)) {
                  deleteScript(s.id);
                  if (id === s.id) setId(undefined);
                }
              }}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <CodeEditor className="flex-1" value={code} onChange={setCode} lang={lang} errorLine={result?.errorLine} jumpTo={jump} />
      <ScriptResult meta={result} onJump={(line) => setJump({ line, n: Date.now() })} />
      <div className="flex items-center gap-2">
        <button className="btn-ghost" onClick={check}>
          <Play size={14} /> Check
        </button>
        <button
          className="btn-outline ml-auto"
          onClick={() => {
            setId(saveScript({ id, name: name.trim() || 'Script', code, lang }));
            toast('Script saved', name, 'success');
          }}
        >
          Save
        </button>
        <button className="btn-primary" onClick={addToChart}>
          Add to chart
        </button>
      </div>
    </div>
  );
}

function ScriptInputs({ meta, inputs, setInputs }: { meta?: ScriptMeta; inputs: Record<string, string | number | boolean>; setInputs: (v: Record<string, string | number | boolean>) => void }) {
  const list = meta?.inputs ?? [];
  if (!list.length) return <div className="text-sm text-muted">This script has no inputs. Add some with input("Name", default).</div>;
  return (
    <>
      {list.map((i) => {
        const key = `in_${i.name}`;
        const v = inputs[key] ?? i.default;
        const set = (x: string | number | boolean) => setInputs({ ...inputs, [key]: x });
        return (
          <label key={i.name} className="flex items-center justify-between gap-3">
            <span className="min-w-0 flex-1 truncate text-sm">{i.name}</span>
            {i.type === 'bool' || typeof i.default === 'boolean' ? (
              <input type="checkbox" checked={v === true || v === 'true'} onChange={(e) => set(e.target.checked)} />
            ) : i.type === 'select' || i.type === 'source' ? (
              <select className="input w-40" value={String(v)} onChange={(e) => set(e.target.value)}>
                {(i.type === 'source' ? [...SOURCES, 'volume'] : i.options ?? []).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : i.type === 'color' ? (
              <input type="color" className="h-8 w-14" value={String(v).slice(0, 7)} onChange={(e) => set(e.target.value)} />
            ) : i.type === 'int' || i.type === 'float' || typeof i.default === 'number' ? (
              <input
                type="number"
                inputMode="decimal"
                className="input w-40"
                value={String(v)}
                min={i.min}
                max={i.max}
                step={i.step ?? (i.type === 'int' ? 1 : 'any')}
                onChange={(e) => set(e.target.value === '' ? '' : Number(e.target.value))}
              />
            ) : (
              <input className="input w-40" value={String(v)} onChange={(e) => set(e.target.value)} />
            )}
          </label>
        );
      })}
    </>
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
  const [result, setResult] = useState<ScriptMeta | null>(null);
  const [jump, setJump] = useState<{ line: number; n: number }>();
  const lang = inst.scriptLang ?? 'js';
  const plots = def?.plots ?? inst.scriptMeta?.plots ?? [];

  const save = () => {
    if (inst.type === 'script') {
      const meta = analyzeScript(code, scriptCtx(undefined, inst.id), inputs, lang);
      if (meta.error) {
        setResult(meta);
        setTab('code');
        setJump({ line: meta.errorLine ?? 1, n: Date.now() });
        return;
      }
      opts.onSave({ inputs, styles, script: code, scriptMeta: storedMeta(meta) });
    } else opts.onSave({ inputs, styles });
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={def?.name ?? String(inst.inputs.name ?? 'Script')}
      width={inst.type === 'script' ? 640 : 460}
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
            : <ScriptInputs meta={inst.scriptMeta} inputs={inputs} setInputs={setInputs} />)}
        {tab === 'inputs' && inst.type === 'script' && (
          <label className="flex items-center justify-between gap-3 border-t border-line pt-3">
            <span className="text-sm">Name</span>
            <input className="input w-40" value={String(inputs.name ?? '')} onChange={(e) => setInputs({ ...inputs, name: e.target.value })} />
          </label>
        )}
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
          <>
            <CodeEditor className="h-[min(55dvh,420px)]" minHeight={220} value={code} onChange={setCode} lang={lang} errorLine={result?.errorLine} jumpTo={jump} />
            <ScriptResult meta={result} onJump={(line) => setJump({ line, n: Date.now() })} />
            <div className="flex items-center gap-2">
              <button className="btn-ghost" onClick={() => setResult(analyzeScript(code, scriptCtx(undefined, inst.id), inputs, lang))}>
                <Play size={14} /> Check
              </button>
              <span className="text-xs text-muted">{lang === 'stonks' ? 'StonksScript' : 'JavaScript'}</span>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
