import { useMemo, useState } from 'react';
import { fetchHistory } from '../../lib/api';
import { useAsync } from '../../hooks/common';
import { fmtPct, isNum } from '../../lib/format';
import { Empty, Spinner } from '../ui';
import { Section } from './SymbolTabs';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function cellColor(v: number | undefined) {
  if (!isNum(v)) return undefined;
  const a = Math.min(1, Math.abs(v) / 10) * 0.75 + 0.08;
  return v >= 0 ? `rgba(8,153,129,${a})` : `rgba(242,54,69,${a})`;
}

/**
 * Seasonality: monthly returns for each year plus the average and hit rate per month
 * (TradingView only offers Seasonals on paid plans).
 */
export function SeasonalsTab({ symbol }: { symbol: string }) {
  const [years, setYears] = useState(10);
  const hist = useAsync(() => fetchHistory({ symbol, interval: '1mo', prepost: false }), [symbol]);
  const table = useMemo(() => {
    const h = hist.data;
    if (!h?.t.length) return null;
    const byYear = new Map<number, (number | undefined)[]>();
    for (let i = 1; i < h.t.length; i++) {
      const prev = h.c[i - 1],
        cur = h.c[i];
      if (!isNum(prev) || !isNum(cur) || !prev) continue;
      const d = new Date(h.t[i] * 1000 + 12 * 3600_000); // monthly bars are stamped at the month start
      const y = d.getUTCFullYear();
      if (!byYear.has(y)) byYear.set(y, Array(12).fill(undefined));
      byYear.get(y)![d.getUTCMonth()] = ((cur - prev) / prev) * 100;
    }
    const all = [...byYear.entries()].sort((a, b) => b[0] - a[0]);
    const shown = all.slice(0, years);
    const stats = MONTHS.map((_, m) => {
      // Averages use completed months only, so the current partial month doesn't skew them.
      const now = new Date();
      const vals = shown.map(([y, r]) => (y === now.getUTCFullYear() && m >= now.getUTCMonth() ? undefined : r[m])).filter(isNum);
      const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : undefined;
      const sorted = [...vals].sort((a, b) => a - b);
      const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : undefined;
      const win = vals.length ? (vals.filter((v) => v > 0).length / vals.length) * 100 : undefined;
      return { avg, median, win, n: vals.length };
    });
    const yearTotal = (r: (number | undefined)[]) => {
      const vals = r.filter(isNum);
      return vals.length ? (vals.reduce((a, v) => a * (1 + v / 100), 1) - 1) * 100 : undefined;
    };
    return { shown, stats, yearTotal, available: all.length };
  }, [hist.data, years]);

  if (hist.loading && !hist.data) return <Spinner className="m-6" />;
  if (!table || !table.shown.length) return <Empty>Not enough history for seasonality.</Empty>;
  const curMonth = new Date().getUTCMonth();
  // Size the axis to the data so an all-positive year doesn't waste half the chart.
  const maxPos = Math.max(0, ...table.stats.map((s) => s.avg ?? 0));
  const maxNeg = Math.max(0, ...table.stats.map((s) => -(s.avg ?? 0)));
  const span = Math.max(0.5, maxPos + maxNeg);
  const base = (maxPos / span) * 100; // baseline position from the top, in %
  return (
    <div>
      <Section
        title="Average month"
        right={
          <div className="flex gap-1">
            {[5, 10, 20].map((n) => (
              <button key={n} className={`chip ${years === n ? 'active' : ''}`} disabled={n > table.available + 4} onClick={() => setYears(n)}>
                {n}Y
              </button>
            ))}
          </div>
        }
      >
        <div className="flex h-24 items-stretch gap-1">
          {table.stats.map((s, m) => (
            <div key={m} className="flex min-w-0 flex-1 flex-col items-center">
              <div className="relative w-full flex-1">
                <div className="absolute inset-x-0 h-px bg-line" style={{ top: `${base}%` }} />
                {isNum(s.avg) && (
                  <div
                    className={`absolute inset-x-[15%] rounded-sm ${s.avg >= 0 ? 'bg-up' : 'bg-down'}`}
                    style={
                      s.avg >= 0
                        ? { bottom: `${100 - base}%`, height: `${Math.max(1, (s.avg / span) * 100)}%` }
                        : { top: `${base}%`, height: `${Math.max(1, (-s.avg / span) * 100)}%` }
                    }
                    title={`${MONTHS[m]}: avg ${fmtPct(s.avg)} · up ${Math.round(s.win ?? 0)}% of ${s.n} years`}
                  />
                )}
              </div>
              <div className={`text-[10px] ${m === curMonth ? 'font-semibold text-accent' : 'text-muted'}`}>{MONTHS[m][0]}</div>
            </div>
          ))}
        </div>
        <p className="mt-1 text-xs text-muted">
          {MONTHS[curMonth]} has averaged <span className={(table.stats[curMonth].avg ?? 0) >= 0 ? 'up' : 'down'}>{fmtPct(table.stats[curMonth].avg)}</span> and finished higher in{' '}
          {Math.round(table.stats[curMonth].win ?? 0)}% of the last {table.stats[curMonth].n} years.
        </p>
      </Section>
      <Section title="Monthly returns">
        <div className="overflow-x-auto rounded border border-line">
          <table className="w-full min-w-[640px] text-[11px]">
            <thead>
              <tr className="border-b border-line text-muted">
                <th className="sticky left-0 bg-panel px-2 py-1.5 text-left font-medium">Year</th>
                {MONTHS.map((m, i) => (
                  <th key={m} className={`px-1 text-right font-medium ${i === curMonth ? 'text-accent' : ''}`}>
                    {m}
                  </th>
                ))}
                <th className="px-2 text-right font-medium">Year</th>
              </tr>
            </thead>
            <tbody>
              {table.shown.map(([y, r]) => {
                const tot = table.yearTotal(r);
                return (
                  <tr key={y} className="border-b border-line">
                    <td className="sticky left-0 bg-panel px-2 py-1 font-medium">{y}</td>
                    {r.map((v, i) => (
                      <td key={i} className="tabular px-1 text-right" style={{ background: cellColor(v) }}>
                        {isNum(v) ? v.toFixed(1) : ''}
                      </td>
                    ))}
                    <td className={`tabular px-2 text-right font-semibold ${(tot ?? 0) >= 0 ? 'up' : 'down'}`}>{isNum(tot) ? fmtPct(tot, 1) : ''}</td>
                  </tr>
                );
              })}
              <tr className="border-b border-line font-semibold">
                <td className="sticky left-0 bg-panel px-2 py-1">Avg</td>
                {table.stats.map((s, i) => (
                  <td key={i} className={`tabular px-1 text-right ${(s.avg ?? 0) >= 0 ? 'up' : 'down'}`}>
                    {isNum(s.avg) ? s.avg.toFixed(1) : ''}
                  </td>
                ))}
                <td />
              </tr>
              <tr className="border-b border-line text-muted">
                <td className="sticky left-0 bg-panel px-2 py-1">Median</td>
                {table.stats.map((s, i) => (
                  <td key={i} className="tabular px-1 text-right">
                    {isNum(s.median) ? s.median.toFixed(1) : ''}
                  </td>
                ))}
                <td />
              </tr>
              <tr className="text-muted">
                <td className="sticky left-0 bg-panel px-2 py-1">% up</td>
                {table.stats.map((s, i) => (
                  <td key={i} className="tabular px-1 text-right">
                    {isNum(s.win) ? Math.round(s.win) : ''}
                  </td>
                ))}
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
