import { useMemo, useState } from 'react';
import { fetchFinancials, fetchOptions, type Statement } from '../../lib/api';
import { useAsync } from '../../hooks/common';
import { changeClass, fmtCompact, fmtDate, fmtNum, fmtPct, fmtPrice, isNum } from '../../lib/format';
import { Empty, Spinner } from '../ui';

/** Read a Yahoo value that may be raw or {raw, fmt}. */
export const v = (x: unknown): number | undefined => {
  if (x && typeof x === 'object' && 'raw' in (x as Record<string, unknown>)) x = (x as { raw: unknown }).raw;
  return typeof x === 'number' && Number.isFinite(x) ? x : undefined;
};
export const s = (x: unknown): string | undefined =>
  typeof x === 'string' ? x : x && typeof x === 'object' && 'fmt' in x ? String((x as { fmt: unknown }).fmt ?? '') : undefined;
const pct = (x: unknown, d = 2) => (isNum(v(x)) ? fmtPct(v(x)! * 100, d, false) : '—');

export function StatGrid({ rows, cols = 2 }: { rows: [string, string | number | undefined | null][]; cols?: number }) {
  return (
    <div className={`grid gap-x-8 ${cols === 2 ? 'sm:grid-cols-2' : cols === 3 ? 'sm:grid-cols-3' : ''}`}>
      {rows.map(([k, val]) => (
        <div key={k} className="flex justify-between gap-3 border-b border-line py-2 text-[13px]">
          <span className="text-muted">{k}</span>
          <span className="tabular text-right font-medium">{val ?? '—'}</span>
        </div>
      ))}
    </div>
  );
}

export function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="mb-6">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-base font-semibold">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

// ------------------------------------------------------------------ Financials
const LABELS: Record<string, string> = {
  TotalRevenue: 'Total revenue',
  OperatingRevenue: 'Operating revenue',
  CostOfRevenue: 'Cost of revenue',
  GrossProfit: 'Gross profit',
  ResearchAndDevelopment: 'Research & development',
  SellingGeneralAndAdministration: 'SG&A',
  OperatingExpense: 'Operating expense',
  OperatingIncome: 'Operating income',
  InterestExpense: 'Interest expense',
  PretaxIncome: 'Pretax income',
  TaxProvision: 'Tax provision',
  NetIncome: 'Net income',
  NetIncomeCommonStockholders: 'Net income to common',
  EBITDA: 'EBITDA',
  EBIT: 'EBIT',
  BasicEPS: 'Basic EPS',
  DilutedEPS: 'Diluted EPS',
  BasicAverageShares: 'Basic avg shares',
  DilutedAverageShares: 'Diluted avg shares',
  TotalAssets: 'Total assets',
  CurrentAssets: 'Current assets',
  CashAndCashEquivalents: 'Cash & equivalents',
  CashCashEquivalentsAndShortTermInvestments: 'Cash & short-term investments',
  Receivables: 'Receivables',
  Inventory: 'Inventory',
  NetPPE: 'Net PP&E',
  Goodwill: 'Goodwill',
  TotalLiabilitiesNetMinorityInterest: 'Total liabilities',
  CurrentLiabilities: 'Current liabilities',
  LongTermDebt: 'Long-term debt',
  TotalDebt: 'Total debt',
  NetDebt: 'Net debt',
  StockholdersEquity: "Stockholders' equity",
  RetainedEarnings: 'Retained earnings',
  WorkingCapital: 'Working capital',
  TangibleBookValue: 'Tangible book value',
  OrdinarySharesNumber: 'Shares outstanding',
  OperatingCashFlow: 'Operating cash flow',
  InvestingCashFlow: 'Investing cash flow',
  FinancingCashFlow: 'Financing cash flow',
  CapitalExpenditure: 'Capital expenditure',
  FreeCashFlow: 'Free cash flow',
  RepurchaseOfCapitalStock: 'Share repurchases',
  CashDividendsPaid: 'Dividends paid',
  IssuanceOfDebt: 'Debt issued',
  RepaymentOfDebt: 'Debt repaid',
  StockBasedCompensation: 'Stock-based compensation',
  DepreciationAndAmortization: 'Depreciation & amortization',
  ChangeInWorkingCapital: 'Change in working capital',
  EndCashPosition: 'End cash position',
};

function BarPair({ st, a, b }: { st: Statement; a: string; b: string }) {
  const ra = st.rows.find((r) => r.key === a),
    rb = st.rows.find((r) => r.key === b);
  if (!ra && !rb) return null;
  const vals = [...(ra?.values ?? []), ...(rb?.values ?? [])].filter(isNum).map(Math.abs);
  const max = Math.max(...vals, 1);
  return (
    <div className="mb-4">
      <div className="mb-2 flex gap-4 text-xs">
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-accent" /> {LABELS[a]}
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-[#ff9800]" /> {LABELS[b]}
        </span>
      </div>
      <div className="flex h-40 items-end gap-3 border-b border-line">
        {st.dates.map((d, i) => {
          const va = ra?.values[i],
            vb = rb?.values[i];
          return (
            <div key={d} className="flex h-36 flex-1 items-end justify-center gap-1">
              <div className="w-1/3 max-w-6 rounded-t bg-accent" style={{ height: `${(Math.abs(va ?? 0) / max) * 100}%`, opacity: (va ?? 0) < 0 ? 0.4 : 1 }} title={fmtCompact(va)} />
              <div className="w-1/3 max-w-6 rounded-t bg-[#ff9800]" style={{ height: `${(Math.abs(vb ?? 0) / max) * 100}%`, opacity: (vb ?? 0) < 0 ? 0.4 : 1 }} title={fmtCompact(vb)} />
            </div>
          );
        })}
      </div>
      <div className="flex gap-3 pt-1">
        {st.dates.map((d) => (
          <div key={d} className="flex-1 text-center text-[11px] text-muted">
            {d.slice(0, 7)}
          </div>
        ))}
      </div>
    </div>
  );
}

export function FinancialsTab({ symbol }: { symbol: string }) {
  const fin = useAsync(() => fetchFinancials(symbol), [symbol]);
  const [freq, setFreq] = useState<'annual' | 'quarterly'>('annual');
  const [stmt, setStmt] = useState<'income' | 'balance' | 'cashflow'>('income');
  if (fin.loading) return <Spinner className="m-6" />;
  if (!fin.data) return <Empty>Financial statements are not available for this symbol.</Empty>;
  const st = fin.data[freq][stmt];
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">
        {(['income', 'balance', 'cashflow'] as const).map((k) => (
          <button key={k} className={`chip ${stmt === k ? 'active' : ''}`} onClick={() => setStmt(k)}>
            {k === 'income' ? 'Income statement' : k === 'balance' ? 'Balance sheet' : 'Cash flow'}
          </button>
        ))}
        <span className="flex-1" />
        {(['annual', 'quarterly'] as const).map((k) => (
          <button key={k} className={`chip ${freq === k ? 'active' : ''}`} onClick={() => setFreq(k)}>
            {k === 'annual' ? 'Annual' : 'Quarterly'}
          </button>
        ))}
      </div>
      {!st.dates.length ? (
        <Empty>No data.</Empty>
      ) : (
        <>
          {stmt === 'income' && <BarPair st={st} a="TotalRevenue" b="NetIncome" />}
          {stmt === 'balance' && <BarPair st={st} a="TotalAssets" b="TotalLiabilitiesNetMinorityInterest" />}
          {stmt === 'cashflow' && <BarPair st={st} a="OperatingCashFlow" b="FreeCashFlow" />}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-[13px]">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="sticky left-0 bg-panel py-2 text-left font-medium">{freq === 'annual' ? 'Fiscal year' : 'Quarter'}</th>
                  {st.dates.map((d) => (
                    <th key={d} className="py-2 text-right font-medium">
                      {d}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {st.rows.map((r) => (
                  <tr key={r.key} className="border-b border-line">
                    <td className="sticky left-0 bg-panel py-2 pr-4">{LABELS[r.key] ?? r.key}</td>
                    {r.values.map((val, i) => {
                      const prev = r.values[i - 1];
                      const growth = isNum(val) && isNum(prev) && prev !== 0 ? ((val - prev) / Math.abs(prev)) * 100 : undefined;
                      return (
                        <td key={i} className="tabular py-2 text-right">
                          <div>{r.key.endsWith('EPS') ? fmtNum(val) : fmtCompact(val)}</div>
                          {isNum(growth) && <div className={`text-[10px] ${changeClass(growth)}`}>{fmtPct(growth, 1)}</div>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Analysis
export function AnalysisTab({ sum, price }: { sum: any; price?: number }) {
  const trend: any[] = sum?.recommendationTrend?.trend ?? [];
  const fd = sum?.financialData ?? {};
  const hist: any[] = sum?.earningsHistory?.history ?? [];
  const et: any[] = sum?.earningsTrend?.trend ?? [];
  const ud: any[] = sum?.upgradeDowngradeHistory?.history ?? [];
  const lo = v(fd.targetLowPrice),
    hi = v(fd.targetHighPrice),
    mean = v(fd.targetMeanPrice);
  const COLORS = ['#089981', '#4caf50', '#ff9800', '#f57c00', '#f23645'];
  const KEYS = ['strongBuy', 'buy', 'hold', 'sell', 'strongSell'];
  const epsAll = hist.flatMap((x) => [v(x.epsEstimate), v(x.epsActual)]).filter(isNum);
  const eMin = Math.min(...epsAll),
    eMax = Math.max(...epsAll);
  const ey = (val?: number) => (isNum(val) ? 90 - ((val - eMin) / (eMax - eMin || 1)) * 80 : 50);
  return (
    <div>
      {trend.length > 0 && (
        <Section title="Analyst recommendations" right={<span className="text-sm font-semibold text-accent">{s(fd.recommendationKey)?.replace('_', ' ').toUpperCase()}</span>}>
          <div className="flex h-44 items-end gap-4">
            {trend
              .slice()
              .reverse()
              .map((t) => {
                const total = KEYS.reduce((a, k) => a + (t[k] ?? 0), 0) || 1;
                return (
                  <div key={t.period} className="flex flex-1 flex-col items-center">
                    <div className="flex h-36 w-full max-w-16 flex-col-reverse overflow-hidden rounded">
                      {KEYS.map((k, i) => (
                        <div key={k} style={{ height: `${((t[k] ?? 0) / total) * 100}%`, background: COLORS[i] }} className="flex items-center justify-center text-[10px] text-white" title={`${k}: ${t[k]}`}>
                          {t[k] > 0 && t[k]}
                        </div>
                      ))}
                    </div>
                    <div className="mt-1 text-[11px] text-muted">{t.period === '0m' ? 'Now' : `${t.period.replace('-', '').replace('m', '')}m ago`}</div>
                  </div>
                );
              })}
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-[11px]">
            {['Strong buy', 'Buy', 'Hold', 'Sell', 'Strong sell'].map((l, i) => (
              <span key={l} className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm" style={{ background: COLORS[i] }} /> {l}
              </span>
            ))}
          </div>
        </Section>
      )}
      {isNum(lo) && isNum(hi) && (
        <Section title="Analyst price targets" right={<span className="text-xs text-muted">{v(fd.numberOfAnalystOpinions)} analysts</span>}>
          <div className="relative mx-6 mt-10 h-1.5 rounded bg-line">
            {[
              { val: lo, label: 'Low' },
              ...(isNum(mean) ? [{ val: mean, label: 'Average' }] : []),
              { val: hi, label: 'High' },
              ...(price ? [{ val: price, label: 'Current' }] : []),
            ].map((p) => {
              const min = Math.min(lo, price ?? lo),
                max = Math.max(hi, price ?? hi);
              const left = ((p.val - min) / (max - min || 1)) * 100;
              return (
                <div key={p.label} className="absolute -translate-x-1/2" style={{ left: `${left}%`, top: p.label === 'Current' ? 10 : -34 }}>
                  <div className={`whitespace-nowrap text-center text-[11px] ${p.label === 'Current' ? 'text-accent' : ''}`}>
                    <div className="font-semibold">{fmtPrice(p.val)}</div>
                    <div className="text-muted">{p.label}</div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="h-12" />
        </Section>
      )}
      {hist.length > 0 && (
        <Section
          title="Earnings history (EPS)"
          right={
            <span className="flex gap-3 text-[11px] text-muted">
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full border-2 border-muted" /> Estimate
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-up" /> Actual
              </span>
            </span>
          }
        >
          <div className="flex h-40 gap-4">
            {hist.map((h, i) => {
              const est = v(h.epsEstimate),
                act = v(h.epsActual);
              return (
                <div key={i} className="flex h-full flex-1 flex-col items-center">
                  <div className="relative w-full flex-1">
                    <span className="absolute left-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-muted" style={{ top: `${ey(est)}%` }} title={`Estimate ${est}`} />
                    <span
                      className={`absolute left-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full ${isNum(act) && isNum(est) && act >= est ? 'bg-up' : 'bg-down'}`}
                      style={{ top: `${ey(act)}%` }}
                      title={`Actual ${act}`}
                    />
                  </div>
                  <div className="text-[11px] text-muted">{s(h.quarter) ?? ''}</div>
                  <div className="tabular text-[11px]">{fmtNum(act)}</div>
                  <div className={`text-[10px] ${changeClass(v(h.surprisePercent))}`}>{isNum(v(h.surprisePercent)) ? fmtPct(v(h.surprisePercent)! * 100) : ''}</div>
                </div>
              );
            })}
          </div>
        </Section>
      )}
      {et.length > 0 && (
        <Section title="Estimates">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-[13px]">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="py-2 text-left font-medium">Period</th>
                  <th className="text-right font-medium">EPS avg</th>
                  <th className="text-right font-medium">EPS low / high</th>
                  <th className="text-right font-medium">Revenue avg</th>
                  <th className="text-right font-medium">Growth</th>
                </tr>
              </thead>
              <tbody>
                {et.map((t) => (
                  <tr key={t.period} className="border-b border-line">
                    <td className="py-2">
                      {({ '0q': 'Current qtr', '+1q': 'Next qtr', '0y': 'Current year', '+1y': 'Next year' } as Record<string, string>)[t.period] ?? t.period}{' '}
                      <span className="text-muted">({t.endDate})</span>
                    </td>
                    <td className="tabular text-right">{fmtNum(v(t.earningsEstimate?.avg))}</td>
                    <td className="tabular text-right">
                      {fmtNum(v(t.earningsEstimate?.low))} / {fmtNum(v(t.earningsEstimate?.high))}
                    </td>
                    <td className="tabular text-right">{fmtCompact(v(t.revenueEstimate?.avg))}</td>
                    <td className={`tabular text-right ${changeClass(v(t.growth))}`}>{isNum(v(t.growth)) ? fmtPct(v(t.growth)! * 100) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
      {ud.length > 0 && (
        <Section title="Upgrades & downgrades">
          {ud.slice(0, 30).map((u, i) => (
            <div key={i} className="flex items-center justify-between gap-2 border-b border-line py-2 text-[13px]">
              <div>
                <div className="font-medium">{u.firm}</div>
                <div className="text-xs text-muted">{fmtDate(u.epochGradeDate * 1000)}</div>
              </div>
              <div className="text-right">
                <div className={u.action === 'up' ? 'up' : u.action === 'down' ? 'down' : ''}>
                  {u.action === 'up' ? 'Upgrade' : u.action === 'down' ? 'Downgrade' : u.action === 'init' ? 'Initiated' : 'Maintains'}: {u.fromGrade ? `${u.fromGrade} → ` : ''}
                  {u.toGrade}
                </div>
                {u.currentPriceTarget > 0 && <div className="text-xs text-muted">Target {fmtPrice(u.currentPriceTarget)}</div>}
              </div>
            </div>
          ))}
        </Section>
      )}
      {!trend.length && !hist.length && !et.length && <Empty>No analyst data available.</Empty>}
    </div>
  );
}

// ------------------------------------------------------------------ Options
interface OptionRow {
  strike: number;
  lastPrice?: number;
  change?: number;
  percentChange?: number;
  bid?: number;
  ask?: number;
  volume?: number;
  openInterest?: number;
  impliedVolatility?: number;
}

function OptionCells({ o, itm }: { o?: OptionRow; itm: boolean }) {
  const bg = itm ? 'bg-accent/10' : '';
  if (!o)
    return (
      <td colSpan={7} className={`text-center text-muted ${bg}`}>
        —
      </td>
    );
  return (
    <>
      <td className={`tabular px-1 text-right ${bg}`}>{fmtPrice(o.lastPrice)}</td>
      <td className={`tabular px-1 text-right ${bg} ${changeClass(o.change)}`}>{fmtPct(o.percentChange, 1)}</td>
      <td className={`tabular px-1 text-right ${bg}`}>{fmtPrice(o.bid)}</td>
      <td className={`tabular px-1 text-right ${bg}`}>{fmtPrice(o.ask)}</td>
      <td className={`tabular px-1 text-right ${bg}`}>{fmtCompact(o.volume)}</td>
      <td className={`tabular px-1 text-right ${bg}`}>{fmtCompact(o.openInterest)}</td>
      <td className={`tabular px-1 text-right ${bg}`}>{isNum(o.impliedVolatility) ? fmtPct(o.impliedVolatility * 100, 1, false) : '—'}</td>
    </>
  );
}

export function OptionsTab({ symbol }: { symbol: string }) {
  const [date, setDate] = useState<number | undefined>();
  const [view, setView] = useState<'straddle' | 'calls' | 'puts'>('straddle');
  const opt = useAsync(() => fetchOptions(symbol, date), [symbol, date], 30_000);
  const d = opt.data;
  const rows = useMemo(() => {
    if (!d) return [];
    const calls = d.calls as OptionRow[],
      puts = d.puts as OptionRow[];
    const strikes = [...new Set([...calls.map((c) => c.strike), ...puts.map((p) => p.strike)])].sort((a, b) => a - b);
    const cm = new Map(calls.map((c) => [c.strike, c])),
      pm = new Map(puts.map((p) => [p.strike, p]));
    return strikes.map((k) => ({ k, c: cm.get(k), p: pm.get(k) }));
  }, [d]);
  if (opt.loading && !d) return <Spinner className="m-6" />;
  if (!d || !d.expirations.length) return <Empty>No options available for this symbol.</Empty>;
  const price = d.quote?.price;
  const head = (
    <>
      <th className="px-1 text-right font-medium">Last</th>
      <th className="px-1 text-right font-medium">Chg%</th>
      <th className="px-1 text-right font-medium">Bid</th>
      <th className="px-1 text-right font-medium">Ask</th>
      <th className="px-1 text-right font-medium">Vol</th>
      <th className="px-1 text-right font-medium">OI</th>
      <th className="px-1 text-right font-medium">IV</th>
    </>
  );
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select className="input" value={d.expiration ?? ''} onChange={(e) => setDate(Number(e.target.value))}>
          {d.expirations.map((e) => (
            <option key={e} value={e}>
              {new Date(e * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}
            </option>
          ))}
        </select>
        {(['straddle', 'calls', 'puts'] as const).map((k) => (
          <button key={k} className={`chip ${view === k ? 'active' : ''}`} onClick={() => setView(k)}>
            {k[0].toUpperCase() + k.slice(1)}
          </button>
        ))}
        <span className="text-xs text-muted">
          Underlying {fmtPrice(price)} · {d.calls.length + d.puts.length} contracts · shaded = in the money
        </span>
      </div>
      <div className="max-h-[70vh] overflow-auto rounded border border-line">
        <table className="w-full min-w-[640px] text-[12px]">
          <thead className="sticky top-0 z-[1] bg-panel text-muted">
            {view === 'straddle' && (
              <tr className="text-[11px]">
                <th colSpan={7} className="pt-1 text-center font-semibold text-up">
                  CALLS
                </th>
                <th />
                <th colSpan={7} className="pt-1 text-center font-semibold text-down">
                  PUTS
                </th>
              </tr>
            )}
            <tr className="border-b border-line">
              {view !== 'puts' && head}
              <th className="bg-panel2 px-2 text-center font-medium">Strike</th>
              {view !== 'calls' && head}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ k, c, p }) => (
              <tr key={k} className="border-b border-line hover:bg-hover">
                {view !== 'puts' && <OptionCells o={c} itm={isNum(price) && k < price} />}
                <td className="tabular bg-panel2 px-2 py-1.5 text-center font-semibold">{fmtPrice(k)}</td>
                {view !== 'calls' && <OptionCells o={p} itm={isNum(price) && k > price} />}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Holders
export function HoldersTab({ sum }: { sum: any }) {
  const mh = sum?.majorHoldersBreakdown;
  const inst: any[] = sum?.institutionOwnership?.ownershipList ?? [];
  const funds: any[] = sum?.fundOwnership?.ownershipList ?? [];
  const ins: any[] = sum?.insiderTransactions?.transactions ?? [];
  const top = sum?.topHoldings;
  if (top?.holdings?.length) {
    const sectors: [string, number][] = (top.sectorWeightings ?? []).map((o: Record<string, number>) => Object.entries(o)[0]).filter(Boolean);
    return (
      <div>
        <Section title="Top holdings">
          {top.holdings.map((h: any) => (
            <div key={h.symbol} className="flex items-center gap-3 border-b border-line py-2 text-[13px]">
              <span className="w-16 font-medium">{h.symbol}</span>
              <span className="flex-1 truncate text-muted">{h.holdingName}</span>
              <div className="hidden h-1.5 w-32 rounded bg-line sm:block">
                <div className="h-1.5 rounded bg-accent" style={{ width: `${Math.min(100, (v(h.holdingPercent) ?? 0) * 400)}%` }} />
              </div>
              <span className="tabular w-16 text-right">{pct(h.holdingPercent)}</span>
            </div>
          ))}
        </Section>
        {sectors.length > 0 && (
          <Section title="Sector weightings">
            {sectors
              .sort((a, b) => b[1] - a[1])
              .map(([k, val]) => (
                <div key={k} className="flex items-center gap-3 py-1.5 text-[13px]">
                  <span className="w-44 capitalize">{k.replace(/_/g, ' ')}</span>
                  <div className="h-2 flex-1 rounded bg-line">
                    <div className="h-2 rounded bg-accent" style={{ width: `${val * 100}%` }} />
                  </div>
                  <span className="tabular w-14 text-right">{fmtPct(val * 100, 1, false)}</span>
                </div>
              ))}
          </Section>
        )}
      </div>
    );
  }
  if (!mh && !inst.length) return <Empty>No holder data available.</Empty>;
  const table = (list: any[]) => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] text-[13px]">
        <thead>
          <tr className="border-b border-line text-muted">
            <th className="py-2 text-left font-medium">Holder</th>
            <th className="text-right font-medium">Shares</th>
            <th className="text-right font-medium">% held</th>
            <th className="text-right font-medium">Value</th>
            <th className="text-right font-medium">Change</th>
          </tr>
        </thead>
        <tbody>
          {list.map((h, i) => (
            <tr key={i} className="border-b border-line">
              <td className="py-2">{h.organization}</td>
              <td className="tabular text-right">{fmtCompact(v(h.position))}</td>
              <td className="tabular text-right">{pct(h.pctHeld)}</td>
              <td className="tabular text-right">{fmtCompact(v(h.value))}</td>
              <td className={`tabular text-right ${changeClass(v(h.pctChange))}`}>{isNum(v(h.pctChange)) ? fmtPct(v(h.pctChange)! * 100) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <div>
      {mh && (
        <Section title="Major holders">
          <StatGrid
            rows={[
              ['Insiders', pct(mh.insidersPercentHeld)],
              ['Institutions', pct(mh.institutionsPercentHeld)],
              ['Institutions (float)', pct(mh.institutionsFloatPercentHeld)],
              ['Number of institutions', fmtNum(v(mh.institutionsCount), 0)],
            ]}
          />
        </Section>
      )}
      {inst.length > 0 && <Section title="Top institutional holders">{table(inst)}</Section>}
      {funds.length > 0 && <Section title="Top mutual fund holders">{table(funds)}</Section>}
      {ins.length > 0 && (
        <Section title="Insider transactions">
          {ins.slice(0, 40).map((t, i) => (
            <div key={i} className="flex justify-between gap-3 border-b border-line py-2 text-[13px]">
              <div className="min-w-0">
                <div className="font-medium">
                  {t.filerName} <span className="text-xs text-muted">· {t.filerRelation}</span>
                </div>
                <div className="truncate text-xs text-muted">{t.transactionText || 'Transaction'}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className="tabular">{fmtCompact(v(t.shares))} sh</div>
                <div className="text-xs text-muted">{s(t.startDate)}</div>
              </div>
            </div>
          ))}
        </Section>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Profile
export function ProfileTab({ sum }: { sum: any }) {
  const p = sum?.assetProfile ?? sum?.summaryProfile;
  const fp = sum?.fundProfile;
  if (!p && !fp) return <Empty>No profile available.</Empty>;
  return (
    <div>
      {p && (
        <Section title="Profile">
          <StatGrid
            rows={[
              ['Sector', p.sector],
              ['Industry', p.industry],
              ['Employees', isNum(v(p.fullTimeEmployees)) ? fmtNum(v(p.fullTimeEmployees), 0) : '—'],
              ['Headquarters', [p.city, p.state, p.country].filter(Boolean).join(', ') || '—'],
              ['Phone', p.phone],
              ['Website', p.website ? new URL(p.website).hostname : '—'],
            ]}
          />
          <p className="mt-3 whitespace-pre-line text-sm leading-6 text-fg/90">{p.longBusinessSummary ?? p.description}</p>
        </Section>
      )}
      {fp && (
        <Section title="Fund profile">
          <StatGrid
            rows={[
              ['Family', fp.family],
              ['Category', fp.categoryName],
              ['Legal type', fp.legalType],
              ['Expense ratio', pct(fp.feesExpensesInvestment?.annualReportExpenseRatio, 3)],
              ['Turnover', pct(fp.feesExpensesInvestment?.annualHoldingsTurnover, 1)],
              ['Net assets', fmtCompact(v(sum?.summaryDetail?.totalAssets))],
            ]}
          />
        </Section>
      )}
      {p?.companyOfficers?.length > 0 && (
        <Section title="Key executives">
          {p.companyOfficers.map((o: any, i: number) => (
            <div key={i} className="flex justify-between gap-3 border-b border-line py-2 text-[13px]">
              <div>
                <div className="font-medium">{o.name}</div>
                <div className="text-xs text-muted">{o.title}</div>
              </div>
              <div className="tabular text-right text-muted">{v(o.totalPay) ? fmtCompact(v(o.totalPay)) : ''}</div>
            </div>
          ))}
        </Section>
      )}
    </div>
  );
}
