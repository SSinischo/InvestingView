// StonksScript parser: tokens -> AST (a small, Python-shaped grammar).
import { KEYWORDS, ScriptError, tokenize, type Token } from './lexer';

interface Pos {
  line: number;
  col: number;
}

export type Expr = Pos &
  (
    | { k: 'num'; v: number; /** written with a decimal point or exponent (3.0) */ float?: boolean }
    | { k: 'str'; v: string }
    | { k: 'bool'; v: boolean }
    | { k: 'none' }
    | { k: 'fstr'; parts: (string | { e: Expr; fmt?: string })[] }
    | { k: 'name'; id: string }
    | { k: 'list'; items: Expr[] }
    | { k: 'tuple'; items: Expr[] }
    | { k: 'unary'; op: '-' | '+' | 'not'; e: Expr }
    | { k: 'bin'; op: string; a: Expr; b: Expr }
    | { k: 'cmp'; first: Expr; ops: string[]; rest: Expr[] }
    | { k: 'bool_op'; op: 'and' | 'or'; a: Expr; b: Expr }
    | { k: 'ifexp'; test: Expr; a: Expr; b: Expr }
    | { k: 'call'; fn: Expr; args: Expr[]; kw: { name: string; v: Expr }[]; id: number }
    | { k: 'attr'; e: Expr; name: string }
    | { k: 'index'; e: Expr; idx: Expr; id: number }
  );

export type Stmt = Pos &
  (
    | { k: 'expr'; e: Expr }
    | { k: 'assign'; target: Expr; v: Expr }
    | { k: 'aug'; target: Expr; op: string; v: Expr }
    | { k: 'keep'; name: string; v: Expr }
    | { k: 'if'; test: Expr; body: Stmt[]; orelse: Stmt[] }
    | { k: 'for'; target: Expr; iter: Expr; body: Stmt[] }
    | { k: 'while'; test: Expr; body: Stmt[] }
    | { k: 'break' }
    | { k: 'continue' }
    | { k: 'pass' }
    | { k: 'def'; name: string; params: { name: string; def?: Expr }[]; body: Stmt[] }
    | { k: 'return'; v?: Expr }
  );

export interface Program {
  body: Stmt[];
  /** Number of call/index nodes, which each get a unique id for per-call-site state. */
  ids: number;
}

const HUMAN: Record<string, string> = { newline: 'the end of the line', indent: 'an indented block', dedent: 'the end of the block', eof: 'the end of the script' };
const show = (t: Token) => (t.type === 'op' || t.type === 'name' ? `'${t.value}'` : t.type === 'num' ? `the number ${t.value}` : t.type === 'str' || t.type === 'fstr' ? 'a text string' : HUMAN[t.type]);

export function parse(src: string): Program {
  return new Parser(tokenize(src)).program();
}

class Parser {
  private p = 0;
  private ids = 0;
  constructor(private toks: Token[]) {}

  private get t() {
    return this.toks[this.p];
  }
  private peek(o = 1) {
    return this.toks[Math.min(this.p + o, this.toks.length - 1)];
  }
  private is(type: Token['type'], value?: string) {
    const t = this.t;
    return t.type === type && (value === undefined || t.value === value);
  }
  private isOp(v: string) {
    return this.is('op', v);
  }
  private isKw(v: string) {
    return this.is('name', v);
  }
  private next() {
    return this.toks[this.p++];
  }
  private fail(msg: string, t: Token = this.t): never {
    throw new ScriptError(msg, t.line, t.col);
  }
  private expectOp(v: string, what?: string) {
    if (!this.isOp(v)) this.fail(`expected '${v}'${what ? ` ${what}` : ''} but found ${show(this.t)}`);
    return this.next();
  }
  private pos(t: Token): Pos {
    return { line: t.line, col: t.col };
  }

  program(): Program {
    const body: Stmt[] = [];
    while (!this.is('eof')) {
      if (this.is('newline')) {
        this.next();
        continue;
      }
      if (this.is('indent')) this.fail('this line is indented but nothing above it opens a block (blocks start after a line ending in ":")');
      body.push(this.statement());
    }
    return { body, ids: this.ids };
  }

  private block(what: string): Stmt[] {
    this.expectOp(':', `at the end of the ${what} line`);
    if (!this.is('newline')) {
      // One-line form: "if x: y = 1"
      const s = this.simple();
      this.endLine();
      return [s];
    }
    this.next();
    if (!this.is('indent')) this.fail(`the ${what} needs an indented block on the next line`);
    this.next();
    const body: Stmt[] = [];
    while (!this.is('dedent') && !this.is('eof')) {
      if (this.is('newline')) {
        this.next();
        continue;
      }
      body.push(this.statement());
    }
    if (this.is('dedent')) this.next();
    return body;
  }

  private endLine() {
    if (this.is('newline')) this.next();
    else if (!this.is('eof') && !this.is('dedent')) this.fail(`expected the end of the line but found ${show(this.t)}`);
  }

  private statement(): Stmt {
    const t = this.t;
    if (t.type === 'name') {
      switch (t.value) {
        case 'if':
          return this.ifStmt();
        case 'for': {
          this.next();
          const target = this.targetList();
          if (!this.isKw('in')) this.fail("expected 'in' after the loop variable (for x in ...)");
          this.next();
          const iter = this.expr();
          return { k: 'for', target, iter, body: this.block('for'), ...this.pos(t) };
        }
        case 'while': {
          this.next();
          const test = this.expr();
          return { k: 'while', test, body: this.block('while'), ...this.pos(t) };
        }
        case 'def': {
          this.next();
          const name = this.next();
          if (name.type !== 'name' || KEYWORDS.has(name.value)) this.fail('expected a function name after def', name);
          this.expectOp('(', 'after the function name');
          const params: { name: string; def?: Expr }[] = [];
          while (!this.isOp(')')) {
            const pn = this.next();
            if (pn.type !== 'name') this.fail('expected a parameter name', pn);
            let def: Expr | undefined;
            if (this.isOp('=')) {
              this.next();
              def = this.expr();
            }
            params.push({ name: pn.value, def });
            if (!this.isOp(')')) this.expectOp(',', 'between parameters');
          }
          this.next();
          return { k: 'def', name: name.value, params, body: this.block('def'), ...this.pos(t) };
        }
        case 'else':
        case 'elif':
          this.fail(`'${t.value}' must line up with an 'if' above it`);
      }
    }
    const s = this.simple();
    this.endLine();
    return s;
  }

  private ifStmt(): Stmt {
    const t = this.next(); // if / elif
    const test = this.expr();
    const body = this.block(t.value);
    let orelse: Stmt[] = [];
    if (this.isKw('elif')) orelse = [this.ifStmt()];
    else if (this.isKw('else')) {
      this.next();
      orelse = this.block('else');
    }
    return { k: 'if', test, body, orelse, ...this.pos(t) };
  }

  private simple(): Stmt {
    const t = this.t;
    if (t.type === 'name') {
      switch (t.value) {
        case 'pass':
          this.next();
          return { k: 'pass', ...this.pos(t) };
        case 'break':
          this.next();
          return { k: 'break', ...this.pos(t) };
        case 'continue':
          this.next();
          return { k: 'continue', ...this.pos(t) };
        case 'return': {
          this.next();
          const v = this.is('newline') || this.is('eof') || this.is('dedent') ? undefined : this.exprList();
          return { k: 'return', v, ...this.pos(t) };
        }
        case 'keep': {
          this.next();
          const n = this.next();
          if (n.type !== 'name' || KEYWORDS.has(n.value)) this.fail('expected a variable name after keep (keep total = 0)', n);
          this.expectOp('=', `after 'keep ${n.value}' (keep needs a starting value)`);
          return { k: 'keep', name: n.value, v: this.expr(), ...this.pos(t) };
        }
        case 'var':
        case 'varip':
          if (this.peek().type === 'name') this.fail(`use 'keep' instead of '${t.value}' for a value that carries over from bar to bar`);
      }
    }
    const e = this.exprList();
    if (this.isOp('=')) {
      this.checkTarget(e);
      this.next();
      const v = this.exprList();
      if (this.isOp('=')) this.fail('chained assignment (a = b = 1) is not supported: assign each on its own line');
      return { k: 'assign', target: e, v, ...this.pos(t) };
    }
    for (const op of ['+=', '-=', '*=', '/=']) {
      if (this.isOp(op)) {
        if (e.k !== 'name' && e.k !== 'index') this.fail(`'${op}' needs a variable on its left`);
        this.next();
        return { k: 'aug', target: e, op: op[0], v: this.expr(), ...this.pos(t) };
      }
    }
    return { k: 'expr', e, ...this.pos(t) };
  }

  private checkTarget(e: Expr) {
    if (e.k === 'name') {
      if (KEYWORDS.has(e.id)) this.fail(`'${e.id}' is a reserved word and can't be used as a variable name`, e as never);
      return;
    }
    if (e.k === 'index') return;
    if (e.k === 'tuple' || e.k === 'list') return e.items.forEach((x) => this.checkTarget(x));
    throw new ScriptError("the left side of '=' must be a variable name", e.line, e.col);
  }

  private targetList(): Expr {
    const t = this.t;
    const items: Expr[] = [];
    do {
      if (items.length) this.next();
      const n = this.next();
      if (n.type !== 'name' || KEYWORDS.has(n.value)) this.fail('expected a loop variable name', n);
      items.push({ k: 'name', id: n.value, ...this.pos(n) });
    } while (this.isOp(','));
    return items.length === 1 ? items[0] : { k: 'tuple', items, ...this.pos(t) };
  }

  /** a, b, c  -> tuple (used for assignment sides and return values). */
  private exprList(): Expr {
    const t = this.t;
    const first = this.expr();
    if (!this.isOp(',')) return first;
    const items = [first];
    while (this.isOp(',')) {
      this.next();
      if (this.isOp('=') || this.is('newline')) break;
      items.push(this.expr());
    }
    return { k: 'tuple', items, ...this.pos(t) };
  }

  expr(): Expr {
    const t = this.t;
    const a = this.orExpr();
    if (this.isKw('if')) {
      this.next();
      const test = this.orExpr();
      if (!this.isKw('else')) this.fail("an inline 'if' needs an 'else' (a if condition else b)");
      this.next();
      const b = this.expr();
      return { k: 'ifexp', test, a, b, ...this.pos(t) };
    }
    return a;
  }

  private orExpr(): Expr {
    let a = this.andExpr();
    while (this.isKw('or')) {
      const t = this.next();
      a = { k: 'bool_op', op: 'or', a, b: this.andExpr(), ...this.pos(t) };
    }
    return a;
  }

  private andExpr(): Expr {
    let a = this.notExpr();
    while (this.isKw('and')) {
      const t = this.next();
      a = { k: 'bool_op', op: 'and', a, b: this.notExpr(), ...this.pos(t) };
    }
    return a;
  }

  private notExpr(): Expr {
    if (this.isKw('not')) {
      const t = this.next();
      return { k: 'unary', op: 'not', e: this.notExpr(), ...this.pos(t) };
    }
    return this.comparison();
  }

  private comparison(): Expr {
    const t = this.t;
    const first = this.arith();
    const ops: string[] = [];
    const rest: Expr[] = [];
    for (;;) {
      let op: string | null = null;
      if (this.t.type === 'op' && ['<', '>', '==', '!=', '<=', '>='].includes(this.t.value)) op = this.next().value;
      else if (this.isKw('in')) {
        this.next();
        op = 'in';
      } else if (this.isKw('not') && this.peek().type === 'name' && this.peek().value === 'in') {
        this.next();
        this.next();
        op = 'not in';
      } else if (this.isKw('is')) {
        this.next();
        op = '==';
        if (this.isKw('not')) {
          this.next();
          op = '!=';
        }
      }
      if (!op) break;
      ops.push(op);
      rest.push(this.arith());
    }
    return ops.length ? { k: 'cmp', first, ops, rest, ...this.pos(t) } : first;
  }

  private arith(): Expr {
    let a = this.term();
    while (this.isOp('+') || this.isOp('-')) {
      const t = this.next();
      a = { k: 'bin', op: t.value, a, b: this.term(), ...this.pos(t) };
    }
    return a;
  }

  private term(): Expr {
    let a = this.unary();
    while (this.isOp('*') || this.isOp('/') || this.isOp('//') || this.isOp('%')) {
      const t = this.next();
      a = { k: 'bin', op: t.value, a, b: this.unary(), ...this.pos(t) };
    }
    return a;
  }

  private unary(): Expr {
    if (this.isOp('-') || this.isOp('+')) {
      const t = this.next();
      return { k: 'unary', op: t.value as '-' | '+', e: this.unary(), ...this.pos(t) };
    }
    return this.power();
  }

  private power(): Expr {
    const a = this.postfix();
    if (this.isOp('**')) {
      const t = this.next();
      return { k: 'bin', op: '**', a, b: this.unary(), ...this.pos(t) };
    }
    return a;
  }

  private postfix(): Expr {
    let e = this.atom();
    for (;;) {
      if (this.isOp('(')) {
        const t = this.next();
        const args: Expr[] = [];
        const kw: { name: string; v: Expr }[] = [];
        while (!this.isOp(')')) {
          if (this.t.type === 'name' && this.peek().type === 'op' && this.peek().value === '=') {
            const name = this.next().value;
            this.next();
            kw.push({ name, v: this.expr() });
          } else {
            if (kw.length) this.fail('positional values must come before named ones (like color=...)');
            args.push(this.expr());
          }
          if (!this.isOp(')')) this.expectOp(',', 'between function arguments');
        }
        this.next();
        e = { k: 'call', fn: e, args, kw, id: this.ids++, ...this.pos(t) };
      } else if (this.isOp('[')) {
        const t = this.next();
        const idx = this.expr();
        this.expectOp(']', 'to close the [ ]');
        e = { k: 'index', e, idx, id: this.ids++, ...this.pos(t) };
      } else if (this.isOp('.')) {
        this.next();
        const n = this.next();
        if (n.type !== 'name') this.fail("expected a name after '.'", n);
        e = { k: 'attr', e, name: n.value, ...this.pos(n) };
      } else return e;
    }
  }

  private atom(): Expr {
    const t = this.next();
    const pos = this.pos(t);
    switch (t.type) {
      case 'num':
        return { k: 'num', v: Number(t.value), float: /[.eE]/.test(t.value) || undefined, ...pos };
      case 'str': {
        let v = t.value;
        while (this.is('str')) v += this.next().value; // "a" "b" concatenation
        return { k: 'str', v, ...pos };
      }
      case 'fstr':
        return { k: 'fstr', parts: this.fstring(t), ...pos };
      case 'name':
        if (t.value === 'True' || t.value === 'true') return { k: 'bool', v: true, ...pos };
        if (t.value === 'False' || t.value === 'false') return { k: 'bool', v: false, ...pos };
        if (t.value === 'None') return { k: 'none', ...pos };
        if (KEYWORDS.has(t.value)) this.fail(`'${t.value}' can't be used here`, t);
        return { k: 'name', id: t.value, ...pos };
      case 'op':
        if (t.value === '(') {
          if (this.isOp(')')) {
            this.next();
            return { k: 'tuple', items: [], ...pos };
          }
          const e = this.exprList();
          this.expectOp(')', 'to close the ( )');
          return e;
        }
        if (t.value === '[') {
          const items: Expr[] = [];
          while (!this.isOp(']')) {
            items.push(this.expr());
            if (!this.isOp(']')) this.expectOp(',', 'between list items');
          }
          this.next();
          return { k: 'list', items, ...pos };
        }
    }
    this.p--;
    return this.fail(`unexpected ${show(t)}`, t);
  }

  private fstring(t: Token): (string | { e: Expr; fmt?: string })[] {
    const parts: (string | { e: Expr; fmt?: string })[] = [];
    const s = t.value;
    let buf = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '{' && s[i + 1] === '{') {
        buf += '{';
        i++;
      } else if (c === '}' && s[i + 1] === '}') {
        buf += '}';
        i++;
      } else if (c === '{') {
        const end = s.indexOf('}', i);
        if (end < 0) this.fail("an f-string '{' is missing its '}'", t);
        let inner = s.slice(i + 1, end);
        let fmt: string | undefined;
        const colon = inner.lastIndexOf(':');
        if (colon > 0 && /^[+.,0-9a-z%]*$/i.test(inner.slice(colon + 1))) {
          fmt = inner.slice(colon + 1);
          inner = inner.slice(0, colon);
        }
        if (buf) parts.push(buf);
        buf = '';
        let sub: Parser;
        try {
          sub = new Parser(tokenize(inner));
        } catch (e) {
          throw new ScriptError(`inside f-string: ${(e as Error).message}`, t.line, t.col);
        }
        sub.ids = this.ids;
        const e = sub.expr();
        this.ids = sub.ids;
        relocate(e, t);
        parts.push({ e, fmt });
        i = end;
      } else buf += c;
    }
    if (buf) parts.push(buf);
    return parts;
  }
}

/** Gives every node of an f-string expression the f-string's own position. */
function relocate(e: unknown, t: Token) {
  if (!e || typeof e !== 'object') return;
  const o = e as Record<string, unknown>;
  if ('line' in o) {
    o.line = t.line;
    o.col = t.col;
  }
  for (const v of Object.values(o)) if (v && typeof v === 'object') relocate(v, t);
}
