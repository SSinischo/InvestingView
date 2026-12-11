// A small code editor for indicator scripts: syntax colors, line numbers, Python-style auto-indent,
// an error-line marker, and a key row with the symbols phone keyboards hide.
import { useEffect, useMemo, useRef } from 'react';
import { BUILTIN_NAMES } from '../../indicators/lang/runtime';
import { KEYWORDS } from '../../indicators/lang/lexer';
import { useIsMobile } from '../../hooks/common';

const INDENT = '    ';
const JS_KEYWORDS = new Set(['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'true', 'false', 'null', 'new', 'of', 'in', 'break', 'continue']);

type Tok = { t: string; c?: string };

/** Splits code into colored tokens, one array per line. */
export function highlight(code: string, lang: 'stonks' | 'js'): Tok[][] {
  const kw = lang === 'stonks' ? KEYWORDS : JS_KEYWORDS;
  const comment = lang === 'stonks' ? /^#.*/ : /^\/\/.*/;
  return code.split('\n').map((line) => {
    const out: Tok[] = [];
    let i = 0;
    while (i < line.length) {
      const rest = line.slice(i);
      let m: RegExpExecArray | null;
      if ((m = comment.exec(rest))) out.push({ t: m[0], c: 'text-muted italic' });
      else if ((m = /^[fF]?("([^"\\]|\\.)*"?|'([^'\\]|\\.)*'?)/.exec(rest))) out.push({ t: m[0], c: 'text-[#22ab94]' });
      else if ((m = /^\d[\d_]*(\.\d+)?([eE][+-]?\d+)?/.exec(rest))) out.push({ t: m[0], c: 'text-[#f57c00] dark:text-[#ffb74d]' });
      else if ((m = /^[A-Za-z_]\w*/.exec(rest))) {
        const w = m[0];
        const next = line.slice(i + w.length).trimStart()[0];
        out.push({
          t: w,
          c: kw.has(w)
            ? 'text-[#9c27b0] dark:text-[#ce93d8] font-medium'
            : lang === 'stonks' && BUILTIN_NAMES.has(w)
              ? next === '('
                ? 'text-[#2962ff] dark:text-[#82b1ff]'
                : 'text-[#00897b] dark:text-[#4dd0e1]'
              : undefined,
        });
      } else {
        m = /^[^A-Za-z_\d"'#/]+|^./.exec(rest)!;
        out.push({ t: m[0] });
      }
      i += m[0].length;
    }
    return out;
  });
}

export function CodeEditor({
  value,
  onChange,
  lang = 'stonks',
  errorLine,
  className = '',
  minHeight = 260,
  jumpTo,
}: {
  value: string;
  onChange: (v: string) => void;
  lang?: 'stonks' | 'js';
  errorLine?: number;
  className?: string;
  minHeight?: number;
  /** Changing this moves the cursor to the start of that line. */
  jumpTo?: { line: number; n: number };
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const pre = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const mobile = useIsMobile();
  const lines = useMemo(() => highlight(value, lang), [value, lang]);
  const unit = lang === 'stonks' ? INDENT : '  ';

  const sync = () => {
    const t = ta.current;
    if (!t) return;
    if (pre.current) {
      pre.current.scrollTop = t.scrollTop;
      pre.current.scrollLeft = t.scrollLeft;
    }
    if (gutter.current) gutter.current.scrollTop = t.scrollTop;
  };
  useEffect(sync, [value]);

  useEffect(() => {
    const t = ta.current;
    if (!t || !jumpTo) return;
    const starts = value.split('\n').slice(0, jumpTo.line - 1).join('\n').length + (jumpTo.line > 1 ? 1 : 0);
    t.focus();
    t.setSelectionRange(starts, starts);
    t.scrollTop = Math.max(0, (jumpTo.line - 4) * 20);
    sync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpTo]);

  /** Replaces the selection and puts the cursor at `cursor` (relative to the start of the selection). */
  const edit = (text: string, cursor = text.length, selStart?: number, selEnd?: number) => {
    const t = ta.current!;
    const s = selStart ?? t.selectionStart;
    const e = selEnd ?? t.selectionEnd;
    onChange(value.slice(0, s) + text + value.slice(e));
    requestAnimationFrame(() => {
      t.focus();
      t.selectionStart = t.selectionEnd = s + cursor;
    });
  };

  const lineStart = (pos: number) => value.lastIndexOf('\n', pos - 1) + 1;

  const indentSelection = (out: boolean) => {
    const t = ta.current!;
    const s = lineStart(t.selectionStart);
    const e = t.selectionEnd;
    const block = value.slice(s, e);
    const changed = block
      .split('\n')
      .map((l) => (out ? l.replace(new RegExp(`^ {1,${unit.length}}`), '') : unit + l))
      .join('\n');
    onChange(value.slice(0, s) + changed + value.slice(e));
    requestAnimationFrame(() => {
      t.focus();
      if (t.selectionStart === t.selectionEnd || !block.includes('\n')) {
        const delta = changed.length - block.length;
        t.selectionStart = t.selectionEnd = Math.max(s, e + delta);
      } else {
        t.selectionStart = s;
        t.selectionEnd = s + changed.length;
      }
    });
  };

  const onKeyDown = (ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const t = ev.currentTarget;
    if (ev.key === 'Tab') {
      ev.preventDefault();
      if (ev.shiftKey || t.value.slice(t.selectionStart, t.selectionEnd).includes('\n')) indentSelection(ev.shiftKey);
      else edit(unit);
      return;
    }
    if (ev.key === 'Enter' && !ev.ctrlKey && !ev.metaKey) {
      ev.preventDefault();
      const s = t.selectionStart;
      const line = value.slice(lineStart(s), s);
      let indent = /^\s*/.exec(line)![0];
      const trimmed = line.replace(/#.*$/, '').trimEnd();
      if (lang === 'stonks' ? trimmed.endsWith(':') : trimmed.endsWith('{')) indent += unit;
      else if (lang === 'stonks' && /^\s*(return|break|continue|pass)\b/.test(line)) indent = indent.slice(0, Math.max(0, indent.length - unit.length));
      edit('\n' + indent);
      return;
    }
    if (ev.key === 'Backspace' && t.selectionStart === t.selectionEnd) {
      // Delete a whole indent step when only spaces are before the cursor.
      const s = t.selectionStart;
      const before = value.slice(lineStart(s), s);
      if (before.length && /^ +$/.test(before)) {
        ev.preventDefault();
        const n = before.length % unit.length || unit.length;
        edit('', 0, s - n, s);
      }
    }
  };

  const keys: [string, () => void][] = [
    ['⇥', () => indentSelection(false)],
    ['⇤', () => indentSelection(true)],
    [':', () => edit(':')],
    ['( )', () => edit('()', 1)],
    ['[ ]', () => edit('[]', 1)],
    ['"', () => edit('""', 1)],
    ['=', () => edit(' = ')],
    ['_', () => edit('_')],
    ['#', () => edit('# ')],
    ['<', () => edit(' < ')],
    ['>', () => edit(' > ')],
  ];

  const font = 'font-mono text-[12.5px] leading-5';
  return (
    <div className={`flex min-h-0 flex-col overflow-hidden rounded border border-line bg-panel2 focus-within:border-accent ${className}`} style={{ minHeight }}>
      <div className="relative flex min-h-0 flex-1">
        <div ref={gutter} className={`no-scrollbar w-9 shrink-0 select-none overflow-hidden border-r border-line py-2 pr-1.5 text-right text-muted/70 ${font}`}>
          {lines.map((_, i) => (
            <div key={i} className={errorLine === i + 1 ? 'bg-down/20 font-semibold text-down' : ''}>
              {i + 1}
            </div>
          ))}
          <div className="h-8" />
        </div>
        <div className="relative min-w-0 flex-1">
          <pre ref={pre} aria-hidden className={`pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre px-3 py-2 ${font}`}>
            {lines.map((toks, i) => (
              <div key={i} className={errorLine === i + 1 ? 'bg-down/10' : ''}>
                {toks.length ? toks.map((k, j) => (k.c ? <span key={j} className={k.c}>{k.t}</span> : k.t)) : ' '}
              </div>
            ))}
            <div className="h-8" />
          </pre>
          <textarea
            ref={ta}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            wrap="off"
            className={`absolute inset-0 h-full w-full resize-none overflow-auto whitespace-pre bg-transparent px-3 py-2 pb-10 text-transparent outline-none selection:bg-accent/30 ${font}`}
            style={{ caretColor: 'var(--sv-text)', WebkitTextFillColor: 'transparent' }}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onScroll={sync}
            onKeyDown={onKeyDown}
          />
        </div>
      </div>
      {mobile && (
        <div className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto border-t border-line bg-panel px-1.5 py-1">
          {keys.map(([label, fn]) => (
            <button
              key={label}
              type="button"
              className="h-8 min-w-9 shrink-0 rounded border border-line bg-panel2 px-2 font-mono text-[13px] active:bg-hover"
              // Keep the textarea focused (and the keyboard open) while tapping a key.
              onMouseDown={(e) => e.preventDefault()}
              onPointerDown={(e) => e.preventDefault()}
              onClick={fn}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
