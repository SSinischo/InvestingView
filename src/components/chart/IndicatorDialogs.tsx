import { create } from 'zustand';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, BookOpen, Check, Code2, Copy, Download, FilePlus2, Play, Search, Sparkles, Star, Trash2, Upload } from 'lucide-react';
import { CATEGORIES, INDICATORS, INDICATOR_MAP, SOURCES, buildCtx, defaultInputs, type Bar } from '../../indicators/registry';
import { analyzeScript, storedMeta, SCRIPT_TEMPLATE, type ScriptLang, type ScriptMeta } from '../../indicators/script';
import { toHex } from '../../indicators/lang/colors';
import { EXAMPLES, STARTER } from '../../indicators/lang/examples';
import { useCharts, type IndicatorInstance, type PlotStyle } from '../../store/charts';
import { downloadFile, fmtNum, uid } from '../../lib/format';
import { Modal, Tabs, confirmDialog, focusOnMount, promptText, toast } from '../ui';
import { CodeEditor, type CodeEditorHandle } from './CodeEditor';
import { DRAW_COLORS } from './drawingTools';
import { controllers } from './chartUi';

// ------------------------------------------------------------------ snippet catalog for fx inserter
interface Snippet {
  cat: string;
  label: string;
  code: string;
  desc: string;
}

const SNIPPETS: Snippet[] = [
  // Moving averages
  { cat: 'Moving averages', label: 'ema(close, 20)', code: 'ema(close, 20)', desc: 'Exponential moving average' },
  { cat: 'Moving averages', label: 'sma(close, 50)', code: 'sma(close, 50)', desc: 'Simple moving average' },
  { cat: 'Moving averages', label: 'hma(close, 20)', code: 'hma(close, 20)', desc: 'Hull moving average (low lag)' },
  { cat: 'Moving averages', label: 'alma(close, 9, 0.85, 6)', code: 'alma(close, 9, 0.85, 6)', desc: 'Arnaud Legoux moving average' },
  { cat: 'Moving averages', label: 'kama(close, 10)', code: 'kama(close, 10)', desc: 'Kaufman adaptive moving average' },
  { cat: 'Moving averages', label: 'vwma(close, 20)', code: 'vwma(close, 20)', desc: 'Volume-weighted moving average' },
  { cat: 'Moving averages', label: "vwap(hlc3, 'day')", code: "vwap(hlc3, 'day')", desc: 'Session/week/month anchored VWAP' },
  // Oscillators & momentum
  { cat: 'Oscillators', label: 'rsi(close, 14)', code: 'rsi(close, 14)', desc: 'Relative strength index (0-100)' },
  { cat: 'Oscillators', label: 'macd(close, 12, 26, 9)', code: 'line, sig, hist = macd(close, 12, 26, 9)', desc: 'MACD line, signal, and histogram' },
  { cat: 'Oscillators', label: 'stoch(14, 1, 3)', code: 'k, d = stoch(14, 1, 3)', desc: 'Stochastic %K and %D' },
  { cat: 'Oscillators', label: 'cci(hlc3, 20)', code: 'cci(hlc3, 20)', desc: 'Commodity Channel Index' },
  { cat: 'Oscillators', label: 'mfi(14)', code: 'mfi(14)', desc: 'Money Flow Index (volume-weighted RSI)' },
  { cat: 'Oscillators', label: 'wpr(14)', code: 'wpr(14)', desc: 'Williams %R (-100 to 0)' },
  { cat: 'Oscillators', label: 'percentrank(close, 20)', code: 'percentrank(close, 20)', desc: 'Percent rank over lookback window' },
  // Bands, trend & volatility
  { cat: 'Trend & bands', label: 'bollinger(close, 20, 2)', code: 'mid, up, lo = bollinger(close, 20, 2)', desc: 'Bollinger Bands (mid, upper, lower)' },
  { cat: 'Trend & bands', label: 'keltner(close, 20, 2, 10)', code: 'mid, up, lo = keltner(close, 20, 2, 10)', desc: 'Keltner Channels' },
  { cat: 'Trend & bands', label: 'donchian(20)', code: 'hi, lo, mid = donchian(20)', desc: 'Donchian price channels' },
  { cat: 'Trend & bands', label: 'supertrend(3, 10)', code: 'st, dir = supertrend(3, 10)', desc: 'SuperTrend line & direction (1/-1)' },
  { cat: 'Trend & bands', label: 'dmi(14, 14)', code: 'plus_di, minus_di, adx_val = dmi(14, 14)', desc: 'Directional Movement (+DI, -DI, ADX)' },
  { cat: 'Trend & bands', label: 'adx(14)', code: 'adx(14)', desc: 'Average Directional Index' },
  { cat: 'Trend & bands', label: 'psar(0.02, 0.02, 0.2)', code: 'psar(0.02, 0.02, 0.2)', desc: 'Parabolic SAR' },
  { cat: 'Trend & bands', label: 'atr(14)', code: 'atr(14)', desc: 'Average True Range' },
  { cat: 'Trend & bands', label: 'pivot_high(high, 5, 5)', code: 'pivot_high(high, 5, 5)', desc: 'Confirmed swing high' },
  // Plots, visuals & signals
  { cat: 'Plots & signals', label: 'plot(...)', code: 'plot(close, "Line", color=blue, width=2)', desc: 'Plot a line, histogram, step, area, or dots' },
  { cat: 'Plots & signals', label: 'hline(...)', code: 'hline(50, "Mid", color=gray, style="dashed")', desc: 'Draw a horizontal reference level' },
  { cat: 'Plots & signals', label: 'fill(a, b, ...)', code: 'fill(p1, p2, color=fade(green, 0.15), color_down=fade(red, 0.15))', desc: 'Shade between two plots (single or two-color cloud)' },
  { cat: 'Plots & signals', label: 'crossover + buy()', code: 'if crossover(fast, slow):\n    buy("Buy")', desc: 'Plot a buy arrow on bullish crossover' },
  { cat: 'Plots & signals', label: 'crossunder + sell()', code: 'if crossunder(fast, slow):\n    sell("Sell")', desc: 'Plot a sell arrow on bearish crossunder' },
  { cat: 'Plots & signals', label: 'bar_color(...)', code: 'bar_color(green if close > open else red)', desc: 'Color price candles conditionally' },
  { cat: 'Plots & signals', label: 'background(...)', code: 'background(fade(blue, 0.08))', desc: 'Tint chart background on condition' },
  // Inputs & state
  { cat: 'Inputs & state', label: 'input("Length", 14)', code: 'length = input("Length", 14, min=1, max=500)', desc: 'Editable numeric input in Settings' },
  { cat: 'Inputs & state', label: 'input.source(...)', code: 'src = input.source("Source", "close")', desc: 'Price source picker (close, hlc3, ...)' },
  { cat: 'Inputs & state', label: 'input.color(...)', code: 'col = input.color("Color", blue)', desc: 'Color picker input in Settings' },
  { cat: 'Inputs & state', label: 'keep var = 0', code: 'keep count = 0', desc: 'Persistent variable carried bar-to-bar' },
  { cat: 'Inputs & state', label: 'print(f"...")', code: 'if is_last:\n    print(f"{symbol} close={close:.2f}")', desc: 'Debug log to the Check console' },
];

// ------------------------------------------------------------------ draft persistence across modal / guide trips
const DRAFT_KEY = 'sv-script-draft';
interface ScriptDraft {
  id?: string;
  name: string;
  lang: ScriptLang;
  code: string;
}
function loadDraft(): ScriptDraft {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ScriptDraft>;
      if (typeof parsed.code === 'string') {
        return { id: parsed.id, name: parsed.name || 'My Script', lang: parsed.lang === 'js' ? 'js' : 'stonks', code: parsed.code };
      }
    }
  } catch {
    /* ignore */
  }
  return { name: 'My Script', lang: 'stonks', code: STARTER };
}
function saveDraft(d: ScriptDraft) {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* ignore */
  }
}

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
    <Modal open onClose={onClose} title="Indicators, metrics & strategies" width={760} full>
      <div className="flex h-full flex-col">
        {tab !== 'scripts' && (
          <div className="flex items-center gap-2 border-b border-line px-4 py-2">
            <Search size={16} className="text-muted" />
            <input ref={focusOnMount} className="h-9 flex-1 outline-none" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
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
        {/* Keep ScriptEditor mounted across tab switches so unsaved code is never lost. */}
        <div className={tab === 'scripts' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <ScriptEditor chartId={opts.chartId} onClose={onClose} onAdd={(i) => { opts.onAdd(i); onClose(); }} />
        </div>
      </div>
    </Modal>
  );
}

/** Bars to test a script on: the chart's own data when available, else a synthetic series. */
function scriptCtxInfo(chartId?: string, instanceId?: string) {
  let eng = chartId ? controllers.get(chartId)?.engine : undefined;
  if (!eng && instanceId) for (const c of controllers.values()) if (c.engine.indicatorConfig.some((i) => i.id === instanceId)) eng = c.engine;
  if (eng?.bars.length) {
    const ctx = eng.indicatorCtx();
    return { ctx, label: `${ctx.symbol || 'Active chart'} · ${eng.bars.length} bars` };
  }
  const bars: Bar[] = Array.from({ length: 300 }, (_, i) => {
    const c = 100 + Math.sin(i / 9) * 5 + Math.cos(i / 23) * 3;
    return { t: 1_700_000_000 + i * 86400, o: c - Math.sin(i) * 0.6, h: c + 1 + Math.abs(Math.sin(i / 3)), l: c - 1 - Math.abs(Math.cos(i / 4)), c, v: 1000 + (i % 13) * 90 };
  });
  return { ctx: buildCtx(bars, 86400, false, 0, { symbol: 'SAMPLE' }), label: 'Sample data · 300 bars' };
}

function summary(m: ScriptMeta) {
  const parts: string[] = [];
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
  if (m.plots.length) parts.push(n(m.plots.length, 'plot'));
  if (m.levels.length) parts.push(n(m.levels.length, 'level'));
  if (m.drawn?.markers) {
    const b = m.drawn.buys ?? 0;
    const s = m.drawn.sells ?? 0;
    parts.push(b || s ? `${n(m.drawn.markers, 'marker')} (${b}↑/${s}↓)` : n(m.drawn.markers, 'marker'));
  }
  if (m.drawn?.barColors) parts.push('bar colors');
  if (m.drawn?.background) parts.push('background');
  if (m.inputs.length) parts.push(n(m.inputs.length, 'input'));
  parts.push(m.overlay ? 'on price chart' : 'own pane');
  if (m.drawn?.ms !== undefined) parts.push(`${m.drawn.ms}ms`);
  return parts.join(' · ');
}

const hasOutput = (m: ScriptMeta) => m.plots.length > 0 || m.levels.length > 0 || !!m.drawn?.markers || !!m.drawn?.barColors || !!m.drawn?.background;

function ScriptResult({ meta, contextLabel, onJump }: { meta: ScriptMeta | null; contextLabel?: string; onJump: (line: number) => void }) {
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
  const allNanPlots = (meta.drawn?.plotStats ?? []).filter((p) => p.valid === 0);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded bg-up/10 px-3 py-1.5 text-xs text-up sm:text-sm">
        <Check size={15} className="shrink-0" />
        <span className="min-w-0 flex-1">{hasOutput(meta) ? summary(meta) : 'Runs cleanly (no visible output on current bars yet)'}</span>
        {contextLabel && <span className="text-[11px] text-muted">{contextLabel}</span>}
      </div>
      {allNanPlots.length > 0 && (
        <div className="flex items-center gap-1.5 rounded bg-[#ff9800]/15 px-3 py-1 text-xs text-[#ff9800]">
          <AlertTriangle size={13} className="shrink-0" />
          <span>All values are na for: {allNanPlots.map((p) => p.label).join(', ')}</span>
        </div>
      )}
      {!!meta.drawn?.plotStats?.length && (
        <div className="no-scrollbar flex gap-2 overflow-x-auto rounded border border-line bg-panel2/60 px-2.5 py-1 text-[11px]">
          {meta.drawn.plotStats.map((p) => (
            <span key={p.id} className="shrink-0 whitespace-nowrap text-muted">
              <span className="font-medium text-fg">{p.label}:</span>{' '}
              <span className="tabular">{Number.isFinite(p.last) ? fmtNum(p.last) : 'na'}</span>
              {p.valid > 0 && (
                <span className="ml-1 opacity-75">
                  ({fmtNum(p.min)}..{fmtNum(p.max)})
                </span>
              )}
            </span>
          ))}
        </div>
      )}
      {!!meta.logs?.length && (
        <pre className="max-h-24 overflow-auto rounded border border-line bg-panel2 px-3 py-1.5 font-mono text-[11.5px] leading-[18px] text-muted">{meta.logs.join('\n')}</pre>
      )}
    </div>
  );
}

/** Inline searchable function & snippet inserter panel so authors never have to leave the editor. */
function SnippetDrawer({ onInsert, onClose }: { onInsert: (code: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  const cats = useMemo(() => ['All', ...new Set(SNIPPETS.map((s) => s.cat))], []);
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return SNIPPETS.filter(
      (s) => (cat === 'All' || s.cat === cat) && (!n || s.label.toLowerCase().includes(n) || s.desc.toLowerCase().includes(n) || s.cat.toLowerCase().includes(n)),
    );
  }, [q, cat]);
  return (
    <div className="flex max-h-52 flex-col overflow-hidden rounded border border-accent/40 bg-panel">
      <div className="flex items-center gap-2 border-b border-line px-2 py-1">
        <Sparkles size={13} className="shrink-0 text-accent" />
        <input
          ref={focusOnMount}
          className="h-6 min-w-0 flex-1 text-xs outline-none"
          placeholder="Search TA functions, plots, inputs…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className="text-xs text-muted hover:text-fg" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="no-scrollbar flex gap-1 overflow-x-auto border-b border-line px-2 py-1">
        {cats.map((c) => (
          <button key={c} className={`chip h-6 px-2 text-[11px] ${cat === c ? 'active' : ''}`} onClick={() => setCat(c)}>
            {c}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
        {shown.map((s) => (
          <button
            key={s.label}
            type="button"
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-hover"
            onClick={() => {
              onInsert(s.code);
              onClose();
            }}
          >
            <code className="shrink-0 font-mono text-[11.5px] text-accent">{s.label}</code>
            <span className="min-w-0 flex-1 truncate text-[11px] text-muted">{s.desc}</span>
          </button>
        ))}
        {!shown.length && <div className="p-3 text-center text-xs text-muted">No matching functions</div>}
      </div>
    </div>
  );
}

function ScriptEditor({ onAdd, chartId, onClose }: { onAdd: (i: IndicatorInstance) => void; chartId?: string; onClose: () => void }) {
  const scripts = useCharts((s) => s.scripts);
  const saveScript = useCharts((s) => s.saveScript);
  const deleteScript = useCharts((s) => s.deleteScript);
  const nav = useNavigate();
  const initial = useMemo(loadDraft, []);
  const [id, setId] = useState<string | undefined>(initial.id);
  const [name, setName] = useState(initial.name);
  const [lang, setLang] = useState<ScriptLang>(initial.lang);
  const [code, setCode] = useState(initial.code);
  const [result, setResult] = useState<ScriptMeta | null>(null);
  const [ctxLabel, setCtxLabel] = useState<string>();
  const [jump, setJump] = useState<{ line: number; n: number }>();
  const [fxOpen, setFxOpen] = useState(false);
  const editorRef = useRef<CodeEditorHandle>(null);

  const updateCode = (c: string) => {
    setCode(c);
    saveDraft({ id, name, lang, code: c });
  };
  const updateName = (n: string) => {
    setName(n);
    saveDraft({ id, name: n, lang, code });
  };

  const check = () => {
    const info = scriptCtxInfo(chartId);
    const meta = analyzeScript(code, info.ctx, {}, lang);
    setResult(meta);
    setCtxLabel(info.label);
    return meta;
  };
  const load = (n: string, c: string, l: ScriptLang, sid?: string) => {
    setName(n);
    setCode(c);
    setLang(l);
    setId(sid);
    setResult(null);
    saveDraft({ id: sid, name: n, lang: l, code: c });
  };
  const doSave = (asNew = false) => {
    const clean = name.trim() || 'Script';
    const nextName = asNew && id ? `${clean} (copy)` : clean;
    const savedId = saveScript({ id: asNew ? undefined : id, asNew, name: nextName, code, lang });
    setId(savedId);
    setName(nextName);
    saveDraft({ id: savedId, name: nextName, lang, code });
    toast(asNew ? 'Saved as copy' : 'Script saved', nextName, 'success');
  };
  const addToChart = () => {
    const meta = check();
    if (meta.error) return setJump({ line: meta.errorLine ?? 1, n: Date.now() });
    const title = name.trim() && name !== 'My Script' ? name.trim() : meta.title ?? (name.trim() || 'Script');
    // Only store the script name; let script code defaults apply unless the user overrides an input in Settings.
    const inputs: Record<string, string | number | boolean> = { name: title };
    onAdd({ id: uid(), type: 'script', script: code, scriptLang: lang, scriptMeta: storedMeta(meta), inputs, styles: {}, visible: true });
  };

  const importFile = (file: File) =>
    file.text().then((txt) => {
      const base = file.name.replace(/\.(stonks|py|js|txt)$/i, '') || 'Imported Script';
      const l: ScriptLang = /\.js$/i.test(file.name) ? 'js' : 'stonks';
      load(base, txt, l, undefined);
      toast('Script imported', base, 'success');
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Code2 size={16} className="shrink-0 text-muted" />
        <input className="input min-w-0 flex-1" value={name} onChange={(e) => updateName(e.target.value)} aria-label="Script name" />
        <select
          className="input w-auto"
          value={lang}
          onChange={(e) => {
            const l = e.target.value as ScriptLang;
            setLang(l);
            setResult(null);
            const nextCode = code === STARTER || code === SCRIPT_TEMPLATE ? (l === 'stonks' ? STARTER : SCRIPT_TEMPLATE) : code;
            setCode(nextCode);
            saveDraft({ id, name, lang: l, code: nextCode });
          }}
          aria-label="Language"
        >
          <option value="stonks">StonksScript</option>
          <option value="js">JavaScript</option>
        </select>
      </div>
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
        <button
          className={`chip shrink-0 ${fxOpen ? 'active' : ''}`}
          title="Insert TA functions, plots & inputs"
          onClick={() => setFxOpen((v) => !v)}
        >
          <Sparkles size={13} /> fx
        </button>
        <button
          className="chip shrink-0"
          title="New script"
          onClick={() => load('My Script', lang === 'stonks' ? STARTER : SCRIPT_TEMPLATE, lang, undefined)}
        >
          <FilePlus2 size={13} /> New
        </button>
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
          title="Copy script code"
          onClick={() => navigator.clipboard?.writeText(code).then(() => toast('Copied to clipboard', undefined, 'success', 1500)).catch(() => {})}
        >
          <Copy size={13} /> Copy
        </button>
        <button
          className="chip shrink-0"
          title="Export script file"
          onClick={() => downloadFile(`${(name.trim() || 'script').replace(/[^\w.-]+/g, '_')}.${lang === 'js' ? 'js' : 'stonks'}`, code, 'text/plain')}
        >
          <Download size={13} /> Export
        </button>
        <label className="chip shrink-0 cursor-pointer" title="Import script file">
          <Upload size={13} /> Import
          <input type="file" accept=".stonks,.py,.js,.txt,text/plain" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
        </label>
        <button
          className="chip shrink-0"
          onClick={() => {
            saveDraft({ id, name, lang, code });
            onClose();
            nav('/guide/scripting');
          }}
        >
          <BookOpen size={13} /> Guide
        </button>
        {scripts.map((s) => (
          <span key={s.id} className={`chip shrink-0 pr-1.5 ${s.id === id ? 'active' : ''}`}>
            <button onClick={() => load(s.name, s.code, s.lang, s.id)}>{s.name}</button>
            <button
              className="ml-0.5 flex h-5 w-5 items-center justify-center rounded-full text-muted hover:bg-down/15 hover:text-down"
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
      {fxOpen && (
        <SnippetDrawer
          onInsert={(snip) => editorRef.current?.insert(snip)}
          onClose={() => setFxOpen(false)}
        />
      )}
      <CodeEditor
        className="flex-1"
        editorRef={editorRef}
        value={code}
        onChange={updateCode}
        lang={lang}
        errorLine={result?.errorLine}
        jumpTo={jump}
        onRun={check}
        onSave={() => doSave(false)}
      />
      <ScriptResult meta={result} contextLabel={ctxLabel} onJump={(line) => setJump({ line, n: Date.now() })} />
      <div className="flex flex-wrap items-center gap-1.5">
        <button className="btn-ghost px-2.5" onClick={check} title="Check script (Ctrl/Cmd+Enter)">
          <Play size={14} /> Check
        </button>
        <div className="ml-auto flex items-center gap-1.5">
          {id && (
            <button className="btn-ghost px-2 text-xs" onClick={() => doSave(true)} title="Save as a new copy">
              Save copy
            </button>
          )}
          <button className="btn-outline px-2.5" onClick={() => doSave(false)} title="Save script (Ctrl/Cmd+S)">
            Save
          </button>
          <button className="btn-primary px-3" onClick={addToChart}>
            Add to chart
          </button>
        </div>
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
              <input type="color" className="h-8 w-14" value={toHex(String(v))} onChange={(e) => set(e.target.value)} />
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
  const saveScript = useCharts((s) => s.saveScript);
  const [tab, setTab] = useState<'inputs' | 'style' | 'code'>(inst.type === 'script' ? 'code' : 'inputs');
  const [inputs, setInputs] = useState({ ...(def ? defaultInputs(def) : {}), ...inst.inputs });
  const [styles, setStyles] = useState<Record<string, PlotStyle>>({ ...inst.styles });
  const [code, setCode] = useState(inst.script ?? '');
  const [result, setResult] = useState<ScriptMeta | null>(null);
  const [ctxLabel, setCtxLabel] = useState<string>();
  const [jump, setJump] = useState<{ line: number; n: number }>();
  const [fxOpen, setFxOpen] = useState(false);
  const editorRef = useRef<CodeEditorHandle>(null);
  const lang = inst.scriptLang ?? 'js';
  const activeMeta = result && !result.error ? result : inst.scriptMeta;
  const plots = def?.plots ?? activeMeta?.plots ?? [];

  const sanitizeInputs = () => {
    const cleaned = { ...inputs };
    if (def) {
      for (const i of def.inputs) {
        if (i.type === 'int' || i.type === 'float') {
          const raw = cleaned[i.id];
          let n = typeof raw === 'number' ? raw : raw === '' || raw === undefined ? i.default : Number(raw);
          if (!Number.isFinite(n)) n = i.default;
          if (i.min !== undefined) n = Math.max(i.min, n);
          if (i.max !== undefined) n = Math.min(i.max, n);
          if (i.type === 'int') n = Math.round(n);
          cleaned[i.id] = n;
        }
      }
    } else if (activeMeta?.inputs) {
      for (const i of activeMeta.inputs) {
        const key = `in_${i.name}`;
        if (cleaned[key] === '' || cleaned[key] === undefined) {
          delete cleaned[key];
          continue;
        }
        if (i.type === 'int' || i.type === 'float' || typeof i.default === 'number') {
          let n = Number(cleaned[key]);
          if (!Number.isFinite(n)) {
            delete cleaned[key];
            continue;
          }
          if (i.min !== undefined) n = Math.max(i.min, n);
          if (i.max !== undefined) n = Math.min(i.max, n);
          if (i.type === 'int') n = Math.round(n);
          cleaned[key] = n;
        }
      }
    }
    return cleaned;
  };

  const runCheck = () => {
    const cleaned = sanitizeInputs();
    const info = scriptCtxInfo(undefined, inst.id);
    const meta = analyzeScript(code, info.ctx, cleaned, lang);
    setResult(meta);
    setCtxLabel(info.label);
    return { meta, cleaned };
  };

  const apply = (closeAfter: boolean) => {
    const cleaned = sanitizeInputs();
    if (inst.type === 'script') {
      const info = scriptCtxInfo(undefined, inst.id);
      const meta = analyzeScript(code, info.ctx, cleaned, lang);
      setResult(meta);
      setCtxLabel(info.label);
      if (meta.error) {
        setTab('code');
        setJump({ line: meta.errorLine ?? 1, n: Date.now() });
        return;
      }
      opts.onSave({ inputs: cleaned, styles, script: code, scriptMeta: storedMeta(meta) });
    } else {
      opts.onSave({ inputs: cleaned, styles });
    }
    if (closeAfter) onClose();
    else toast('Applied to chart', undefined, 'success', 1400);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={def?.name ?? String(inputs.name ?? 'Script')}
      width={inst.type === 'script' ? 680 : 460}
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
          <button className="btn-outline" onClick={() => apply(false)} title="Preview changes without closing">
            Apply
          </button>
          <button className="btn-primary" onClick={() => apply(true)}>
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
                      max={i.max}
                      onChange={(e) => setInputs({ ...inputs, [i.id]: e.target.value === '' ? '' : Number(e.target.value) })}
                    />
                  )}
                </label>
              ))
            : <ScriptInputs meta={activeMeta} inputs={inputs} setInputs={setInputs} />)}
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
                  <input type="color" className="h-5 w-6" value={toHex(st.color ?? p.color)} onChange={(e) => set({ color: e.target.value })} />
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
            <div className="flex items-center gap-1.5">
              <button className={`chip h-7 ${fxOpen ? 'active' : ''}`} onClick={() => setFxOpen((v) => !v)}>
                <Sparkles size={13} /> fx
              </button>
              <button
                className="chip h-7"
                onClick={() => {
                  const title = String(inputs.name ?? activeMeta?.title ?? 'Script').trim() || 'Script';
                  saveScript({ name: title, code, lang });
                  toast('Saved to script library', title, 'success');
                }}
              >
                Save to library
              </button>
              <button
                className="chip h-7"
                onClick={() => navigator.clipboard?.writeText(code).then(() => toast('Copied', undefined, 'success', 1500)).catch(() => {})}
              >
                <Copy size={13} /> Copy
              </button>
              <span className="ml-auto text-xs text-muted">{lang === 'stonks' ? 'StonksScript' : 'JavaScript'}</span>
            </div>
            {fxOpen && <SnippetDrawer onInsert={(snip) => editorRef.current?.insert(snip)} onClose={() => setFxOpen(false)} />}
            <CodeEditor
              className="h-[min(calc(var(--dvh)*48),380px)]"
              minHeight={160}
              editorRef={editorRef}
              value={code}
              onChange={setCode}
              lang={lang}
              errorLine={result?.errorLine}
              jumpTo={jump}
              onRun={() => apply(false)}
            />
            <ScriptResult meta={result} contextLabel={ctxLabel} onJump={(line) => setJump({ line, n: Date.now() })} />
            <div className="flex items-center gap-2">
              <button className="btn-ghost" onClick={runCheck}>
                <Play size={14} /> Check
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
