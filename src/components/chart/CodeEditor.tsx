// A small code editor for indicator scripts: syntax colors, line numbers, Python-style auto-indent,
// undo/redo history, an error-line marker, and a key row with the symbols phone keyboards hide.
import { useEffect, useImperativeHandle, useMemo, useRef, type Ref } from 'react';
import { BUILTIN_NAMES } from '../../indicators/lang/runtime';
import { KEYWORDS } from '../../indicators/lang/lexer';
import { useIsMobile } from '../../hooks/common';

const INDENT = '    ';
const JS_KEYWORDS = new Set(['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'true', 'false', 'null', 'new', 'of', 'in', 'break', 'continue']);

type Tok = { t: string; c?: string };

export interface CodeEditorHandle {
  insert: (snippet: string, cursorOffset?: number) => void;
  undo: () => void;
  redo: () => void;
}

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
  onRun,
  onSave,
  editorRef,
}: {
  value: string;
  onChange: (v: string) => void;
  lang?: 'stonks' | 'js';
  errorLine?: number;
  className?: string;
  minHeight?: number;
  /** Changing this moves the cursor to the start of that line. */
  jumpTo?: { line: number; n: number };
  onRun?: () => void;
  onSave?: () => void;
  editorRef?: Ref<CodeEditorHandle>;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const pre = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const mobile = useIsMobile();
  const lines = useMemo(() => highlight(value, lang), [value, lang]);
  const unit = lang === 'stonks' ? INDENT : '  ';

  // Local undo/redo stack so programmatic edits (Tab, Enter, mobile keybar, snippet insertion) remain undoable.
  const past = useRef<{ v: string; s: number; e: number }[]>([]);
  const future = useRef<{ v: string; s: number; e: number }[]>([]);

  const pushHistory = (prevVal: string, s: number, e: number) => {
    const top = past.current[past.current.length - 1];
    if (!top || top.v !== prevVal) {
      past.current.push({ v: prevVal, s, e });
      if (past.current.length > 100) past.current.shift();
    }
    future.current = [];
  };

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
    const t = ta.current;
    const s = selStart ?? t?.selectionStart ?? value.length;
    const e = selEnd ?? t?.selectionEnd ?? value.length;
    pushHistory(value, s, e);
    const next = value.slice(0, s) + text + value.slice(e);
    onChange(next);
    requestAnimationFrame(() => {
      if (!t) return;
      t.focus();
      const pos = s + cursor;
      t.selectionStart = t.selectionEnd = pos;
      // Keep caret visible after pressing Enter near the bottom.
      const lineIdx = next.slice(0, pos).split('\n').length - 1;
      const lineY = lineIdx * 20;
      if (lineY > t.scrollTop + t.clientHeight - 40) t.scrollTop = Math.max(0, lineY - t.clientHeight + 60);
      sync();
    });
  };

  const undo = () => {
    const prev = past.current.pop();
    if (!prev) return;
    const t = ta.current;
    future.current.push({ v: value, s: t?.selectionStart ?? value.length, e: t?.selectionEnd ?? value.length });
    onChange(prev.v);
    requestAnimationFrame(() => {
      if (!t) return;
      t.focus();
      t.setSelectionRange(prev.s, prev.e);
      sync();
    });
  };

  const redo = () => {
    const next = future.current.pop();
    if (!next) return;
    const t = ta.current;
    past.current.push({ v: value, s: t?.selectionStart ?? value.length, e: t?.selectionEnd ?? value.length });
    onChange(next.v);
    requestAnimationFrame(() => {
      if (!t) return;
      t.focus();
      t.setSelectionRange(next.s, next.e);
      sync();
    });
  };

  useImperativeHandle(editorRef, () => ({
    insert: (snippet: string, cursorOffset?: number) => edit(snippet, cursorOffset ?? snippet.length),
    undo,
    redo,
  }));

  const lineStart = (pos: number) => value.lastIndexOf('\n', pos - 1) + 1;

  const indentSelection = (out: boolean) => {
    const t = ta.current;
    if (!t) return;
    const origStart = t.selectionStart;
    const origEnd = t.selectionEnd;
    const hadSelection = origStart !== origEnd;
    const s = lineStart(origStart);
    const e = origEnd;
    const block = value.slice(s, e);
    const changed = block
      .split('\n')
      .map((l) => (out ? l.replace(new RegExp(`^ {1,${unit.length}}`), '') : unit + l))
      .join('\n');
    pushHistory(value, origStart, origEnd);
    onChange(value.slice(0, s) + changed + value.slice(e));
    requestAnimationFrame(() => {
      t.focus();
      if (!hadSelection || !block.includes('\n')) {
        const delta = changed.length - block.length;
        t.selectionStart = t.selectionEnd = Math.max(s, e + delta);
      } else {
        t.selectionStart = s;
        t.selectionEnd = s + changed.length;
      }
      sync();
    });
  };

  const onKeyDown = (ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const t = ev.currentTarget;
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && onRun) {
      ev.preventDefault();
      onRun();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's' && onSave) {
      ev.preventDefault();
      onSave();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
      if (ev.shiftKey ? future.current.length : past.current.length) {
        ev.preventDefault();
        if (ev.shiftKey) redo();
        else undo();
        return;
      }
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y' && future.current.length) {
      ev.preventDefault();
      redo();
      return;
    }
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
    ['↶', undo],
    ['↷', redo],
    ['⇥', () => indentSelection(false)],
    ['⇤', () => indentSelection(true)],
    [':', () => edit(':')],
    [',', () => edit(', ')],
    ['( )', () => edit('()', 1)],
    ['[ ]', () => edit('[]', 1)],
    ['"', () => edit('""', 1)],
    ['=', () => edit(' = ')],
    ['_', () => edit('_')],
    ['+', () => edit(' + ')],
    ['-', () => edit(' - ')],
    ['*', () => edit(' * ')],
    ['/', () => edit(' / ')],
    ['#', () => edit('# ')],
    ['<', () => edit(' < ')],
    ['>', () => edit(' > ')],
  ];

  const font = 'font-mono text-[12.5px] leading-5';
  const effectiveMinH = mobile ? Math.min(minHeight, 110) : minHeight;
  return (
    <div className={`flex min-h-0 flex-col overflow-hidden rounded border border-line bg-panel2 focus-within:border-accent ${className}`} style={{ minHeight: effectiveMinH }}>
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
          <pre
            ref={pre}
            aria-hidden
            style={{ tabSize: 4 }}
            className={`pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre px-3 py-2 ${font}`}
          >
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
            style={{ caretColor: 'var(--sv-text)', WebkitTextFillColor: 'transparent', tabSize: 4 }}
            value={value}
            onChange={(e) => {
              const t = e.currentTarget;
              pushHistory(value, t.selectionStart, t.selectionEnd);
              onChange(e.target.value);
            }}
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
              className="h-8 min-w-8 shrink-0 rounded border border-line bg-panel2 px-2 font-mono text-[13px] active:bg-hover"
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
