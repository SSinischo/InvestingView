// StonksScript lexer: Python-style tokens with INDENT/DEDENT for blocks.

export type TokType = 'name' | 'num' | 'str' | 'fstr' | 'op' | 'newline' | 'indent' | 'dedent' | 'eof';

export interface Token {
  type: TokType;
  value: string;
  line: number;
  col: number;
}

export class ScriptError extends Error {
  constructor(
    message: string,
    public line?: number,
    public col?: number,
  ) {
    super(message);
  }
  /** "Line 4: message" when the position is known. */
  get pretty() {
    return this.line ? `Line ${this.line}: ${this.message}` : this.message;
  }
}

export const KEYWORDS = new Set([
  'if', 'elif', 'else', 'for', 'in', 'while', 'break', 'continue', 'def', 'return', 'pass',
  'and', 'or', 'not', 'is', 'True', 'False', 'None', 'keep',
]);

// Longest first so that "**=" style prefixes match before their parts.
const OPS = ['**', '//', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', ':=', '+', '-', '*', '/', '%', '<', '>', '=', '(', ')', '[', ']', '{', '}', ',', ':', '.'];

const HINTS: Record<string, string> = {
  '&&': "use 'and' instead of '&&'",
  '||': "use 'or' instead of '||'",
  '!': "use 'not' instead of '!'",
  '?': "use 'a if condition else b' instead of 'condition ? a : b'",
  ';': 'put each statement on its own line (no semicolons needed)',
};

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  const indents = [0];
  let depth = 0; // bracket nesting: newlines and indentation are ignored inside brackets
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  let continued = false; // previous physical line ended with a backslash

  for (let ln = 0; ln < lines.length; ln++) {
    const line = lines[ln];
    const lineNo = ln + 1;
    let i = 0;
    // Indentation (only at the start of a logical line).
    if (depth === 0 && !continued) {
      let width = 0;
      while (i < line.length && (line[i] === ' ' || line[i] === '\t')) {
        width += line[i] === '\t' ? 4 - (width % 4) : 1;
        i++;
      }
      const rest = line.slice(i);
      if (rest === '' || rest.startsWith('#')) continue; // blank or comment-only line
      if (rest.startsWith('//')) throw new ScriptError("comments start with '#', not '//'", lineNo, i + 1);
      const top = indents[indents.length - 1];
      if (width > top) {
        indents.push(width);
        out.push({ type: 'indent', value: '', line: lineNo, col: 1 });
      } else if (width < top) {
        while (indents[indents.length - 1] > width) {
          indents.pop();
          out.push({ type: 'dedent', value: '', line: lineNo, col: 1 });
        }
        if (indents[indents.length - 1] !== width)
          throw new ScriptError("this line's indentation doesn't line up with any block above it", lineNo, 1);
      }
    }
    continued = false;

    while (i < line.length) {
      const ch = line[i];
      const col = i + 1;
      if (ch === ' ' || ch === '\t') {
        i++;
        continue;
      }
      if (ch === '#') break;
      if (ch === '\\' && line.slice(i + 1).trim() === '') {
        continued = true;
        break;
      }
      // Numbers: 12, 1.5, .5, 1e3, 1_000
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(line[i + 1] ?? ''))) {
        const m = /^(?:\d[\d_]*)?(?:\.\d[\d_]*|\.)?(?:[eE][+-]?\d+)?/.exec(line.slice(i))!;
        out.push({ type: 'num', value: m[0].replace(/_/g, ''), line: lineNo, col });
        i += m[0].length;
        continue;
      }
      // Names, keywords and f-string / string prefixes
      if (/[A-Za-z_]/.test(ch)) {
        const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(line.slice(i))!;
        const word = m[0];
        const next = line[i + word.length];
        if ((word === 'f' || word === 'F') && (next === '"' || next === "'")) {
          const s = readString(line, i + 1, lineNo);
          out.push({ type: 'fstr', value: s.value, line: lineNo, col });
          i = s.end;
          continue;
        }
        out.push({ type: 'name', value: word, line: lineNo, col });
        i += word.length;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const s = readString(line, i, lineNo);
        out.push({ type: 'str', value: s.value, line: lineNo, col });
        i = s.end;
        continue;
      }
      const two = line.slice(i, i + 2);
      if (HINTS[two]) throw new ScriptError(HINTS[two], lineNo, col);
      if (two === '//' && line.slice(0, i).trim() === '') throw new ScriptError("comments start with '#', not '//'", lineNo, col);
      const op = OPS.find((o) => line.startsWith(o, i));
      if (!op) {
        if (HINTS[ch]) throw new ScriptError(HINTS[ch], lineNo, col);
        throw new ScriptError(`unexpected character '${ch}'`, lineNo, col);
      }
      if (op === '(' || op === '[' || op === '{') depth++;
      if (op === ')' || op === ']' || op === '}') depth = Math.max(0, depth - 1);
      // Pine habit: ":=" reassignment means plain "=" here.
      out.push({ type: 'op', value: op === ':=' ? '=' : op, line: lineNo, col });
      i += op.length;
    }
    if (depth === 0 && !continued) {
      const last = out[out.length - 1];
      if (last && last.type !== 'newline' && last.type !== 'indent' && last.type !== 'dedent') out.push({ type: 'newline', value: '', line: lineNo, col: line.length + 1 });
    }
  }
  const endLine = lines.length;
  if (depth > 0) throw new ScriptError('a bracket was opened but never closed', endLine, 1);
  const last = out[out.length - 1];
  if (last && last.type !== 'newline' && last.type !== 'dedent') out.push({ type: 'newline', value: '', line: endLine, col: 1 });
  while (indents.length > 1) {
    indents.pop();
    out.push({ type: 'dedent', value: '', line: endLine, col: 1 });
  }
  out.push({ type: 'eof', value: '', line: endLine, col: 1 });
  return out;
}

function readString(line: string, start: number, lineNo: number) {
  const q = line[start];
  let i = start + 1;
  let value = '';
  while (i < line.length && line[i] !== q) {
    if (line[i] === '\\' && i + 1 < line.length) {
      const e = line[i + 1];
      value += e === 'n' ? '\n' : e === 't' ? '\t' : e;
      i += 2;
      continue;
    }
    value += line[i++];
  }
  if (i >= line.length) throw new ScriptError('this text string is missing its closing quote', lineNo, start + 1);
  return { value, end: i + 1 };
}
