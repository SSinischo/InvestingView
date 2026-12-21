// Diagnostics reports from Settings > Diagnostics (src/pages/DiagPage.tsx). On Amplify the phone writes them to
// public.diag_reports itself (owner-only by row level security) and this reads them back as service_role. Locally,
// without Amplify, the local server stores them as files under DATA_DIR/diag.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './env.ts';
import { admin } from './notify/amplify.ts';
import { AuthError } from './db.ts';

export interface DiagReportRow {
  id: string;
  owner?: string;
  created: string;
  report: unknown;
  images: string[];
}

const amplifyConfigured = () => !!process.env.AMPLIFY_BACKEND_URL;
const LOCAL_DIR = path.join(DATA_DIR, 'diag');

/** The newest reports, newest first. `withImages: false` leaves the screenshots out (they can be large). */
export async function listDiagReports(limit: number, withImages: boolean, sinceId?: string): Promise<DiagReportRow[]> {
  if (amplifyConfigured()) {
    const b = await admin();
    let q = b
      .from('diag_reports')
      .select(withImages ? 'id, owner_id, report, images, created_at' : 'id, owner_id, report, created_at')
      .order('id', { ascending: false })
      .limit(limit);
    if (sinceId) q = q.gt('id', sinceId);
    const { data, error } = await q;
    if (error) throw new Error(`diag_reports: ${error.message}`);
    return (data as any[]).map((r) => ({ id: String(r.id), owner: r.owner_id, created: r.created_at, report: r.report, images: r.images ?? [] }));
  }
  let files: string[] = [];
  try {
    files = readdirSync(LOCAL_DIR).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  return files
    .sort()
    .reverse()
    .filter((f) => !sinceId || f.replace('.json', '') > sinceId)
    .slice(0, limit)
    .map((f) => {
      const r = JSON.parse(readFileSync(path.join(LOCAL_DIR, f), 'utf8')) as DiagReportRow;
      return withImages ? r : { ...r, images: [] };
    });
}

/** Local-server store (no Amplify): one JSON file per report, named by time so they sort. */
export function saveLocalDiagReport(report: unknown, images: unknown, owner?: string): { id: string } {
  if (!report || typeof report !== 'object' || Array.isArray(report)) throw new AuthError('Missing report', 400);
  const imgs = Array.isArray(images)
    ? images.filter((x): x is string => typeof x === 'string' && x.startsWith('data:image/') && x.length <= 4_000_000).slice(0, 4)
    : [];
  const id = `${Date.now()}-${randomBytes(3).toString('hex')}`;
  mkdirSync(LOCAL_DIR, { recursive: true });
  const row: DiagReportRow = { id, owner, created: new Date().toISOString(), report, images: imgs };
  const serialized = JSON.stringify(row);
  if (serialized.length > 16_000_000) throw new AuthError('Diagnostics report too large', 413);
  writeFileSync(path.join(LOCAL_DIR, `${id}.json`), serialized);
  return { id };
}
