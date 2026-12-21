// Downloads diagnostics reports sent from Settings > Diagnostics (src/pages/DiagPage.tsx) into .diag/<id>/:
// report.json, the screenshots as image-N.jpg, and a short summary on stdout. Only reports newer than the last one
// fetched are downloaded unless --all is given.
//
//   node scripts/fetch-diag.mjs                 production (https://stocks.sinischo.com), new reports
//   node scripts/fetch-diag.mjs --all --limit 3
//   DIAG_BASE=http://localhost:3001 node scripts/fetch-diag.mjs
//   node scripts/fetch-diag.mjs --id 4 --quiet  one report, printing only its folder (the CI workflow's form:
//                                               its logs are public, so the note stays out of them)
//
// The server checks NOTIFY_SECRET: read from DIAG_SECRET or .secrets/notify-secret-production.txt.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const base = process.env.DIAG_BASE ?? 'https://stocks.sinischo.com';
const secretFile = path.resolve('.secrets/notify-secret-production.txt');
const secret = process.env.DIAG_SECRET ?? (existsSync(secretFile) ? readFileSync(secretFile, 'utf8').trim() : '');
if (!secret) {
  console.error('No secret: set DIAG_SECRET or create .secrets/notify-secret-production.txt');
  process.exit(1);
}
const outDir = path.resolve('.diag');
mkdirSync(outDir, { recursive: true });
const lastFile = path.join(outDir, 'last-id.txt');
const only = opt('--id');
if (only !== undefined && !/^\d+$/.test(only)) {
  console.error('--id takes a report number');
  process.exit(1);
}
const quiet = flag('--quiet');
const since = only ? String(Number(only) - 1) : flag('--all') ? undefined : existsSync(lastFile) ? readFileSync(lastFile, 'utf8').trim() : undefined;
const limit = only ? '1' : opt('--limit', '5');

const url = `${base}/api/diag?limit=${limit}${since ? `&since=${encodeURIComponent(since)}` : ''}`;
const res = await fetch(url, { headers: { 'x-notify-secret': secret } });
if (!res.ok) {
  console.error(`${res.status} ${res.statusText}: ${(await res.text()).slice(0, 300)}`);
  process.exit(1);
}
const rows = (await res.json()).filter((r) => !only || String(r.id) === only);
if (!rows.length) {
  if (only) {
    console.error(`Report #${only} not found.`);
    process.exit(1);
  }
  console.log(since ? `No reports newer than #${since}.` : 'No reports.');
  process.exit(0);
}
for (const r of rows) {
  const dir = path.join(outDir, String(r.id));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'report.json'), JSON.stringify({ id: r.id, created: r.created, ...r.report }, null, 1));
  const files = (r.images ?? []).map((src, i) => {
    const m = /^data:image\/(\w+);base64,(.*)$/.exec(src);
    if (!m) return null;
    const f = path.join(dir, `image-${i + 1}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
    writeFileSync(f, Buffer.from(m[2], 'base64'));
    return f;
  });
  if (quiet) {
    console.log(dir);
    continue;
  }
  const s = r.report?.snapshot ?? {};
  console.log(`#${r.id}  ${r.created}  ${s.path ?? ''}  ${s.window?.innerWidth}x${s.window?.innerHeight}  events ${r.report?.events?.length ?? 0}  errors ${r.report?.errors?.length ?? 0}`);
  if (r.report?.note) console.log(`   note: ${r.report.note}`);
  console.log(`   ${path.join(dir, 'report.json')}`);
  for (const f of files.filter(Boolean)) console.log(`   ${f}`);
}
const newest = rows.map((r) => r.id).sort((a, b) => Number(b) - Number(a))[0];
if (!only && (!since || Number(newest) > Number(since))) writeFileSync(lastFile, String(newest));
