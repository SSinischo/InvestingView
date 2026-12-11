// The StonksScript guide, rendered from docs/scripting-guide.md so the app and the repo show the same text.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import guide from '../../docs/scripting-guide.md?raw';
import { PageHeader } from '../components/PageHeader';
import { highlight } from '../components/chart/CodeEditor';

type Block =
  | { k: 'h'; level: number; text: string; id: string }
  | { k: 'p'; text: string }
  | { k: 'code'; lang: string; code: string }
  | { k: 'ul' | 'ol'; items: string[] }
  | { k: 'table'; head: string[]; rows: string[][] }
  | { k: 'quote'; text: string };

const slug = (t: string) =>
  t
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

function parseMarkdown(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    let m: RegExpExecArray | null;
    if ((m = /^```(\w*)/.exec(l))) {
      const code: string[] = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      out.push({ k: 'code', lang: m[1], code: code.join('\n') });
    } else if ((m = /^(#{1,4})\s+(.*)/.exec(l))) out.push({ k: 'h', level: m[1].length, text: m[2], id: slug(m[2]) });
    else if (l.startsWith('|')) {
      const head = cells(l);
      const rows: string[][] = [];
      i++; // separator row
      while (i + 1 < lines.length && lines[i + 1].startsWith('|')) rows.push(cells(lines[++i]));
      out.push({ k: 'table', head, rows });
    } else if (/^\s*([-*]|\d+\.)\s/.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''));
      i--;
      out.push({ k: ordered ? 'ol' : 'ul', items });
    } else if (l.startsWith('>')) {
      const text: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) text.push(lines[i++].replace(/^>\s?/, ''));
      i--;
      out.push({ k: 'quote', text: text.join(' ') });
    } else {
      const text: string[] = [l];
      while (i + 1 < lines.length && lines[i + 1].trim() && !/^(```|#|\||>|\s*([-*]|\d+\.)\s)/.test(lines[i + 1])) text.push(lines[++i]);
      out.push({ k: 'p', text: text.join(' ') });
    }
  }
  return out;
}

/** Inline markdown: `code`, **bold**, _italic_ and [links](url). */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)]+)\)|(?<![\w])_([^_]+)_(?![\w])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(<code key={k++} className="rounded bg-panel2 px-1 py-px font-mono text-[0.88em]">{m[1]}</code>);
    else if (m[2] !== undefined) out.push(<strong key={k++}>{inline(m[2])}</strong>);
    else if (m[3] !== undefined) out.push(<a key={k++} className="text-accent underline" href={m[4]} target="_blank" rel="noreferrer">{m[3]}</a>);
    else out.push(<em key={k++}>{m[5]}</em>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);
  const lines = useMemo(() => highlight(code, lang === 'javascript' ? 'js' : 'stonks'), [code, lang]);
  return (
    <div className="my-3 overflow-hidden rounded-md border border-line bg-panel2">
      <div className="flex items-center justify-between border-b border-line px-3 py-1 text-[11px] text-muted">
        <span>{lang === 'javascript' ? 'JavaScript' : 'StonksScript'}</span>
        <button
          className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-hover hover:text-fg"
          onClick={() => {
            navigator.clipboard?.writeText(code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto px-3 py-2.5 font-mono text-[12.5px] leading-5">
        {lines.map((toks, i) => (
          <div key={i}>{toks.length ? toks.map((t, j) => (t.c ? <span key={j} className={t.c}>{t.t}</span> : t.t)) : ' '}</div>
        ))}
      </pre>
    </div>
  );
}

export default function ScriptingGuidePage() {
  const blocks = useMemo(() => parseMarkdown(guide), []);
  const scroller = useRef<HTMLDivElement>(null);
  const toc = blocks.filter((b): b is Extract<Block, { k: 'h' }> => b.k === 'h' && b.level === 2 && b.text !== 'Contents');
  const go = (id: string) => scroller.current?.querySelector(`#${CSS.escape(id)}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="StonksScript guide" sub="Write your own indicators" back="/more">
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto px-3 pb-2 lg:hidden">
          {toc.map((h) => (
            <button key={h.id} className="chip shrink-0" onClick={() => go(h.id)}>
              {h.text.replace(/`/g, '').replace(/:.*$/, '')}
            </button>
          ))}
        </div>
      </PageHeader>
      <div className="flex min-h-0 flex-1">
        <nav className="hidden w-60 shrink-0 overflow-y-auto border-r border-line p-3 lg:block">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">On this page</div>
          {toc.map((h) => (
            <button key={h.id} className="block w-full truncate rounded px-2 py-1 text-left text-[13px] hover:bg-hover" onClick={() => go(h.id)}>
              {h.text.replace(/`/g, '')}
            </button>
          ))}
        </nav>
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
          <article className="pb-safe mx-auto max-w-3xl px-4 py-4 text-[14.5px] leading-relaxed md:px-6">
            {blocks.map((b, i) => {
              switch (b.k) {
                case 'h': {
                  if (b.text === 'Contents') return null;
                  const cls = ['', 'text-2xl font-bold mt-1 mb-3', 'text-xl font-bold mt-8 mb-2 border-b border-line pb-1', 'text-[16px] font-semibold mt-5 mb-1.5', 'font-semibold mt-4 mb-1'][b.level];
                  const H = `h${b.level}` as 'h1';
                  return (
                    <H key={i} id={b.id} className={`scroll-mt-3 ${cls}`}>
                      {inline(b.text)}
                    </H>
                  );
                }
                case 'p':
                  // The numbered contents list duplicates the side navigation.
                  if (blocks[i - 1]?.k === 'h' && (blocks[i - 1] as { text: string }).text === 'Contents') return null;
                  return (
                    <p key={i} className="my-2.5">
                      {inline(b.text)}
                    </p>
                  );
                case 'code':
                  return <CodeBlock key={i} code={b.code} lang={b.lang} />;
                case 'ul':
                case 'ol': {
                  if (b.k === 'ol' && blocks[i - 2]?.k === 'h' && (blocks[i - 2] as { text: string }).text === 'Contents') return null;
                  const L = b.k;
                  return (
                    <L key={i} className={`my-2.5 space-y-1 pl-6 ${L === 'ol' ? 'list-decimal' : 'list-disc'}`}>
                      {b.items.map((it, j) => (
                        <li key={j}>{inline(it)}</li>
                      ))}
                    </L>
                  );
                }
                case 'table':
                  return (
                    <div key={i} className="my-3 overflow-x-auto rounded-md border border-line">
                      <table className="w-full border-collapse text-[13px]">
                        <thead className="bg-panel2">
                          <tr>
                            {b.head.map((h, j) => (
                              <th key={j} className="px-3 py-1.5 text-left font-semibold">
                                {inline(h)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {b.rows.map((r, j) => (
                            <tr key={j} className="border-t border-line align-top">
                              {r.map((c, x) => (
                                <td key={x} className={`px-3 py-1.5 ${x === 0 ? 'whitespace-nowrap' : ''}`}>
                                  {inline(c)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                case 'quote':
                  return (
                    <div key={i} className="my-3 rounded-md border-l-4 border-accent bg-accent/5 px-3 py-2 text-[13.5px]">
                      {inline(b.text)}
                    </div>
                  );
              }
            })}
          </article>
        </div>
      </div>
    </div>
  );
}
