// Files a GitHub issue for each new diagnostics report, which starts the fix workflow
// (.github/workflows/diag-report.yml). It runs from /api/notify/run, which the EventBridge scheduler calls every
// minute, so a report reaches GitHub within about a minute. Only where GITHUB_ISSUES_TOKEN is set (production).
//
// Anyone with an account can send a report, and each issue starts a Claude run, so only reports from the accounts in
// DIAG_BOT_OWNERS (comma-separated user ids: the app's owner) are filed. Unset, nothing is filed.
//
// The repository is public, so the issue carries only the report's number and time: the workflow reads the report
// itself, screenshots included, from /api/diag with the operator secret.
import { listDiagReports } from './diag.ts';

const REPO = process.env.GITHUB_REPO ?? 'SSinischo/InvestingView';
const LABEL = 'diag';
/** Highest report id already filed; learned from GitHub on a cold start. */
let lastFiled: number | undefined;

async function gh(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${process.env.GITHUB_ISSUES_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'stonksview-diag',
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const idOf = (title: string) => Number(/#(\d+)/.exec(title)?.[1] ?? NaN);

const owners = () => new Set((process.env.DIAG_BOT_OWNERS ?? '').split(',').map((s) => s.trim()).filter(Boolean));

export async function fileNewDiagIssues(): Promise<{ filed: number[]; skipped?: number } | undefined> {
  const allowed = owners();
  if (!process.env.GITHUB_ISSUES_TOKEN || !allowed.size) return undefined;
  if (lastFiled === undefined) {
    const issues = (await gh(`/issues?labels=${LABEL}&state=all&sort=created&direction=desc&per_page=20`)) as { title: string }[];
    const filed = issues.map((i) => idOf(i.title)).filter(Number.isFinite);
    if (filed.length) lastFiled = Math.max(...filed);
    else {
      // First run ever: start from the newest report rather than filing the whole backlog.
      const [newest] = await listDiagReports(1, false);
      lastFiled = newest ? Number(newest.id) : 0;
      return { filed: [] };
    }
  }
  const rows = (await listDiagReports(10, false, String(lastFiled))).sort((a, b) => Number(a.id) - Number(b.id));
  const filed: number[] = [];
  let skipped = 0;
  for (const r of rows) {
    const id = Number(r.id);
    if (!r.owner || !allowed.has(r.owner)) {
      // Someone else's report: it stays readable with scripts/fetch-diag.mjs, but starts nothing.
      lastFiled = Math.max(lastFiled, id);
      skipped++;
      continue;
    }
    await gh('/issues', {
      method: 'POST',
      body: JSON.stringify({
        title: `Diagnostics report #${id}`,
        labels: [LABEL],
        body: `Sent from the app at ${r.created}. The report and its screenshots are private: the diagnostics workflow reads them with the operator secret.`,
      }),
    });
    lastFiled = id;
    filed.push(id);
  }
  return skipped ? { filed, skipped } : { filed };
}
