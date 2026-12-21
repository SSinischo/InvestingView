import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { daysTo, fmtExpiryLong, maxPain, type EnrichedContract, type MarketEnv } from '../../../shared/options';
import type { OptionsOverview } from '../../../shared/types';
import { fmtCompact, fmtPrice, isNum } from '../../lib/format';
import { useIsMobile } from '../../hooks/common';
import { Empty, Spinner } from '../ui';
import { Legend, UP, DOWN, XYChart } from './charts';
import { useChains, useEnrichedChains } from './data';
import { fmtIv, optPx } from './common';

type Metric = 'oi' | 'volume' | 'gex';
const METRICS: { id: Metric; label: string }[] = [
  { id: 'oi', label: 'Open interest' },
  { id: 'volume', label: 'Volume' },
  { id: 'gex', label: 'Gamma exposure' },
];

/** Dealer gamma exposure per 1% move, assuming dealers are long calls and short puts sold to customers. */
const gex = (c: EnrichedContract, spot: number) => (c.greeks?.gamma ?? 0) * (c.oi ?? 0) * 100 * spot * spot * 0.01 * (c.type === 'call' ? 1 : -1);

export function OpenInterestTab({ symbol, ov, env }: { symbol: string; ov?: OptionsOverview; env?: MarketEnv }) {
  const mobile = useIsMobile();
  const nav = useNavigate();
  const exps = ov?.expirations ?? [];
  const [sel, setSel] = useState<string>('next30');
  const [metric, setMetric] = useState<Metric>('oi');
  const [width, setWidth] = useState(15);
  const dates = useMemo(() => {
    const ds = exps.map((e) => e.expiration);
    if (sel === 'next30') return ds.filter((d) => daysTo(d) <= 30).slice(0, 12);
    if (sel === 'next90') return ds.filter((d) => daysTo(d) <= 90).slice(0, 25);
    return [Number(sel)];
  }, [exps, sel]);
  const data = useChains(symbol, dates);
  const chains = useEnrichedChains(data.data?.chains, env);

  const agg = useMemo(() => {
    if (!env || !chains.length) return null;
    const calls = chains.flatMap((c) => c.calls),
      puts = chains.flatMap((c) => c.puts);
    const by = new Map<number, { c: number; p: number }>();
    const add = (k: number, side: 'c' | 'p', v: number) => {
      const e = by.get(k) ?? { c: 0, p: 0 };
      e[side] += v;
      by.set(k, e);
    };
    for (const c of calls) add(c.strike, 'c', metric === 'gex' ? gex(c, env.spot) : ((metric === 'oi' ? c.oi : c.volume) ?? 0));
    for (const p of puts) add(p.strike, 'p', metric === 'gex' ? gex(p, env.spot) : ((metric === 'oi' ? p.oi : p.volume) ?? 0));
    const lo = env.spot * (1 - width / 100),
      hi = env.spot * (1 + width / 100);
    const strikes = [...by.keys()].filter((k) => k >= lo && k <= hi).sort((a, b) => a - b);
    const sum = (l: EnrichedContract[], k: 'oi' | 'volume') => l.reduce((a, c) => a + (c[k] ?? 0), 0);
    const oiBy = (l: EnrichedContract[]) => {
      const m = new Map<number, number>();
      for (const c of l) m.set(c.strike, (m.get(c.strike) ?? 0) + (c.oi ?? 0));
      return m;
    };
    const cOi = oiBy(calls),
      pOi = oiBy(puts);
    const callWall = [...cOi.entries()].filter(([k, v]) => k >= env.spot && v > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
    const putWall = [...pOi.entries()].filter(([k, v]) => k <= env.spot && v > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
    const netGex = [...calls, ...puts].reduce((a, c) => a + gex(c, env.spot), 0);
    const active = [...calls, ...puts].filter((c) => (c.volume ?? 0) > 0).sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0)).slice(0, 12);
    return {
      strikes,
      by,
      callOI: sum(calls, 'oi'),
      putOI: sum(puts, 'oi'),
      callVol: sum(calls, 'volume'),
      putVol: sum(puts, 'volume'),
      maxPain: chains.length === 1 ? maxPain(calls, puts) : undefined,
      callWall,
      putWall,
      netGex,
      active,
    };
  }, [chains, env, metric, width]);

  if (!ov) return <Spinner className="m-6" />;
  if (!exps.length) return <Empty>No options are listed for {symbol}.</Empty>;
  const money = (v: number) => `${v < 0 ? '−' : ''}$${fmtCompact(Math.abs(v), 1)}`;
  const yFmt = metric === 'gex' ? money : (v: number) => fmtCompact(v, 1);
  const label = metric === 'gex' ? 'Gamma' : metric === 'oi' ? 'OI' : 'Volume';

  return (
    <div className="space-y-4">
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
        <select className="input h-7 shrink-0 text-xs" value={sel} onChange={(e) => setSel(e.target.value)}>
          <option value="next30">Next 30 days</option>
          <option value="next90">Next 90 days</option>
          {exps.map((e) => (
            <option key={e.expiration} value={e.expiration}>
              {fmtExpiryLong(e.expiration)} ({daysTo(e.expiration)}d)
            </option>
          ))}
        </select>
        {METRICS.map((m) => (
          <button key={m.id} className={`chip shrink-0 ${metric === m.id ? 'active' : ''}`} onClick={() => setMetric(m.id)}>
            {m.label}
          </button>
        ))}
        <select className="input h-7 shrink-0 text-xs" value={width} onChange={(e) => setWidth(Number(e.target.value))} title="Strike range around spot">
          {[5, 10, 15, 25, 40, 100].map((w) => (
            <option key={w} value={w}>
              ±{w}%
            </option>
          ))}
        </select>
      </div>

      {dates.length === 0 ? (
        <Empty>No expirations in the next {sel === 'next30' ? 30 : 90} days. Choose a wider range or a single expiration above.</Empty>
      ) : data.loading && !agg ? (
        <Spinner className="m-6" />
      ) : !agg || !env ? (
        <Empty>{data.error ?? 'No data.'}</Empty>
      ) : (
        <>
          <section className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {(
              [
                ['Put/call OI', agg.callOI ? (agg.putOI / agg.callOI).toFixed(2) : '—', `${fmtCompact(agg.putOI)} puts · ${fmtCompact(agg.callOI)} calls`],
                ['Put/call volume', agg.callVol ? (agg.putVol / agg.callVol).toFixed(2) : '—', `${fmtCompact(agg.putVol)} puts · ${fmtCompact(agg.callVol)} calls`],
                ['Max pain', isNum(agg.maxPain) ? fmtPrice(agg.maxPain, 2) : sel.startsWith('next') ? 'Pick one expiry' : '—', 'Strike where option holders collect the least'],
                ['Call wall', isNum(agg.callWall) ? fmtPrice(agg.callWall, 2) : '—', 'Largest call open interest at or above spot'],
                ['Put wall', isNum(agg.putWall) ? fmtPrice(agg.putWall, 2) : '—', 'Largest put open interest at or below spot'],
                ['Net gamma', `${money(agg.netGex)}/1%`, 'Dealer gamma exposure: positive tends to damp moves, negative to amplify them'],
              ] as [string, string, string][]
            ).map(([k, v, t]) => (
              <div key={k} className="rounded-lg bg-panel2 px-2.5 py-2" title={t}>
                <div className="text-[11px] text-muted">{k}</div>
                <div className="tabular text-[14px] font-semibold">{v}</div>
              </div>
            ))}
          </section>
          <section>
            <div className="mb-1 flex flex-wrap items-center gap-x-4">
              <h3 className="text-base font-semibold">
                {METRICS.find((m) => m.id === metric)!.label} by strike
              </h3>
              <Legend
                items={[
                  { label: metric === 'gex' ? 'Call gamma' : 'Calls', color: UP },
                  { label: metric === 'gex' ? 'Put gamma' : 'Puts', color: DOWN },
                ]}
              />
            </div>
            <XYChart
              height={mobile ? 260 : 340}
              stacked={metric === 'gex'}
              bars={agg.strikes.map((k) => ({
                x: k,
                values: [
                  { id: 'c', label: `Call ${label}`, color: UP, v: agg.by.get(k)!.c },
                  { id: 'p', label: `Put ${label}`, color: DOWN, v: agg.by.get(k)!.p },
                ],
              }))}
              refLines={[
                { x: env.spot, label: `Spot ${fmtPrice(env.spot, 2)}`, color: 'var(--sv-accent)', dashed: false },
                ...(isNum(agg.maxPain) ? [{ x: agg.maxPain, label: 'Max pain' }] : []),
              ]}
              xFmt={(v) => fmtPrice(v, v % 1 ? 2 : 0)}
              yFmt={yFmt}
              xLabel="Strike"
            />
            {metric === 'gex' && (
              <p className="mt-1 text-[11px] text-muted">
                Gamma × open interest × 100 × spot² × 1%, calls positive and puts negative (the common dealer-positioning assumption). It is an estimate: actual dealer positions are not public.
              </p>
            )}
          </section>
          {agg.active.length > 0 && (
            <section>
              <h3 className="mb-2 text-base font-semibold">Most active contracts</h3>
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="w-full min-w-[560px] text-[12px]">
                  <thead className="bg-panel2/60 text-muted">
                    <tr>
                      <th className="px-2 py-1.5 text-left font-medium">Contract</th>
                      <th className="px-2 text-right font-medium">Last</th>
                      <th className="px-2 text-right font-medium">Volume</th>
                      <th className="px-2 text-right font-medium">OI</th>
                      <th className="px-2 text-right font-medium">Vol/OI</th>
                      <th className="px-2 text-right font-medium">IV</th>
                    </tr>
                  </thead>
                  <tbody>
                    {agg.active.map((c) => (
                      <tr key={c.symbol} className="cursor-pointer border-t border-line hover:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(c.symbol)}`)}>
                        <td className="px-2 py-1.5">
                          <span className={`mr-1.5 font-semibold ${c.type === 'call' ? 'up' : 'down'}`}>{c.type === 'call' ? 'C' : 'P'}</span>
                          {fmtPrice(c.strike, c.strike % 1 ? 2 : 0)} · {fmtExpiryLong(c.expiration, false)}
                        </td>
                        <td className="tabular px-2 text-right">{optPx(c.last)}</td>
                        <td className="tabular px-2 text-right">{fmtCompact(c.volume)}</td>
                        <td className="tabular px-2 text-right">{fmtCompact(c.oi)}</td>
                        <td className={`tabular px-2 text-right ${c.oi && (c.volume ?? 0) > c.oi ? 'font-semibold text-[#e67700]' : ''}`}>{c.oi ? ((c.volume ?? 0) / c.oi).toFixed(2) : '—'}</td>
                        <td className="tabular px-2 text-right">{fmtIv(c.vol)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
