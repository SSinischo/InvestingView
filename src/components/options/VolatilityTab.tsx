import { useMemo, useState } from 'react';
import { daysTo, fmtExpiryLong, fmtExpiryShort, historicalVol, type MarketEnv } from '../../../shared/options';
import type { OptionsOverview } from '../../../shared/types';
import { fmtPrice, isNum } from '../../lib/format';
import { useIsMobile } from '../../hooks/common';
import { Empty, Spinner } from '../ui';
import { Legend, MAX_SERIES, XYChart, useSeriesColors, type LineSeries } from './charts';
import { useChains, useEnrichedChains } from './data';
import { fmtIv } from './common';

const WINDOWS = [10, 20, 30, 60, 90, 120, 180, 252];

/** ATM IV interpolated (in variance-time) at `days`, from the per-expiry term structure. */
export function ivAtDays(ov: OptionsOverview | undefined, days: number): number | undefined {
  const pts = (ov?.expirations ?? [])
    .map((e) => ({ d: Math.max(daysTo(e.expiration), 0.5), iv: e.atmIv }))
    .filter((p): p is { d: number; iv: number } => isNum(p.iv) && p.iv > 0.01 && p.iv < 5 && p.d >= 1);
  if (!pts.length) return undefined;
  if (days <= pts[0].d) return pts[0].iv;
  for (let i = 1; i < pts.length; i++) {
    if (days <= pts[i].d) {
      const a = pts[i - 1],
        b = pts[i];
      const va = a.iv * a.iv * a.d,
        vb = b.iv * b.iv * b.d;
      const v = va + ((vb - va) * (days - a.d)) / (b.d - a.d);
      return Math.sqrt(Math.max(v, 0) / days);
    }
  }
  return pts[pts.length - 1].iv;
}

/** Rolling realized volatility percentiles per window (the "volatility cone"). */
export function hvCone(closes: number[]) {
  return WINDOWS.filter((w) => closes.length > w + 20).map((w) => {
    const vals: number[] = [];
    for (let end = w; end < closes.length; end++) {
      const v = historicalVol(closes, w, end);
      if (v !== undefined) vals.push(v);
    }
    const sorted = [...vals].sort((a, b) => a - b);
    const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
    const now = historicalVol(closes, w);
    const rank = now !== undefined ? sorted.filter((v) => v <= now).length / sorted.length : undefined;
    return { w, p10: pct(0.1), p50: pct(0.5), p90: pct(0.9), now, rank };
  });
}

export function VolatilityTab({ symbol, ov, closes, times, env }: { symbol: string; ov?: OptionsOverview; closes: number[]; times: number[]; env?: MarketEnv }) {
  const mobile = useIsMobile();
  const colors = useSeriesColors();
  const exps = ov?.expirations ?? [];
  const [picked, setPicked] = useState<number[] | null>(null);
  const [xMode, setXMode] = useState<'strike' | 'moneyness'>('strike');
  // Default smile set: nearest, ~1 month, ~3 months.
  const chosen = useMemo(() => {
    if (picked) return picked;
    const ds = exps.map((e) => e.expiration);
    const near = (d: number) => ds.reduce((b, e) => (Math.abs(daysTo(e) - d) < Math.abs(daysTo(b) - d) ? e : b), ds[0]);
    return [...new Set([near(7), near(30), near(90)].filter(isNum))];
  }, [picked, exps]);
  const skewExp = useMemo(() => {
    const ds = exps.map((e) => e.expiration);
    return ds.length ? ds.reduce((b, e) => (Math.abs(daysTo(e) - 30) < Math.abs(daysTo(b) - 30) ? e : b), ds[0]) : undefined;
  }, [exps]);
  const smileData = useChains(symbol, chosen);
  const smileChains = useEnrichedChains(smileData.data?.chains, env);
  const skewOnlyData = useChains(symbol, skewExp && !chosen.includes(skewExp) ? [skewExp] : []);
  const skewOnlyChains = useEnrichedChains(skewOnlyData.data?.chains, env);
  const cone = useMemo(() => hvCone(closes), [closes]);
  // HV history: 20- and 60-day realized vol over the last year.
  const hist = useMemoHist(closes, times);

  if (!ov) return <Spinner className="m-6" />;
  if (!exps.length) return <Empty>No options are listed for {symbol}.</Empty>;

  const iv30 = ivAtDays(ov, 30);
  const hv = (w: number) => historicalVol(closes, w);
  const hv30 = hv(30);
  const c30 = cone.find((c) => c.w === 30);

  // 25-delta skew on the expiry nearest 30 days (independent of which smile chips are toggled).
  const skewChain = smileChains.find((c) => c.expiration === skewExp) ?? skewOnlyChains[0];
  const near25 = (list: { greeks?: { delta: number }; vol?: number }[], target: number) =>
    list.filter((c) => c.greeks && c.vol).reduce<(typeof list)[number] | undefined>((b, c) => (!b || Math.abs(c.greeks!.delta - target) < Math.abs(b.greeks!.delta - target) ? c : b), undefined);
  const p25 = skewChain && near25(skewChain.puts, -0.25),
    c25 = skewChain && near25(skewChain.calls, 0.25);
  const skew = p25?.vol && c25?.vol ? p25.vol - c25.vol : undefined;

  const term: LineSeries = {
    id: 'iv',
    label: 'Implied (ATM)',
    color: colors[0],
    dots: true,
    points: exps.filter((e) => isNum(e.atmIv) && e.atmIv! > 0.01 && daysTo(e.expiration) >= 1).map((e) => [daysTo(e.expiration), e.atmIv! * 100] as [number, number]),
  };
  const coneLines: LineSeries[] = cone.length
    ? [
        { id: 'now', label: 'Realized now', color: colors[1], points: cone.filter((c) => isNum(c.now)).map((c) => [c.w * (365 / 252), c.now! * 100]) },
        { id: 'med', label: 'Realized median', color: colors[2], dashed: true, points: cone.map((c) => [c.w * (365 / 252), c.p50 * 100]) },
        { id: 'p90', label: 'Realized 90th pct', color: colors[3], dashed: true, points: cone.map((c) => [c.w * (365 / 252), c.p90 * 100]) },
        { id: 'p10', label: 'Realized 10th pct', color: colors[3], dashed: true, points: cone.map((c) => [c.w * (365 / 252), c.p10 * 100]) },
      ]
    : [];
  const maxDays = Math.min(400, Math.max(60, ...term.points.map((p) => p[0])));

  const smileLines: LineSeries[] = smileChains.map((c, i) => {
    const pts: [number, number][] = [];
    for (const k of c.strikes) {
      const o = k >= (env?.spot ?? 0) ? c.calls.find((x) => x.strike === k) : c.puts.find((x) => x.strike === k);
      if (o?.vol && o.vol > 0.01 && o.vol < 4 && (o.bid ?? 0) > 0) pts.push([xMode === 'strike' ? k : ((k - (env?.spot ?? k)) / (env?.spot ?? k)) * 100, o.vol * 100]);
    }
    return { id: String(c.expiration), label: `${fmtExpiryShort(c.expiration)} (${daysTo(c.expiration)}d)`, color: colors[chosen.indexOf(c.expiration) % MAX_SERIES] ?? colors[i], points: pts };
  });
  const sp = env?.spot ?? 0;
  const smileDomain: [number, number] | undefined = sp ? (xMode === 'strike' ? [sp * 0.7, sp * 1.3] : [-30, 30]) : undefined;

  const tiles: [string, string, string][] = [
    ['IV (30-day)', fmtIv(iv30), 'At-the-money implied volatility interpolated to 30 days'],
    ['HV (30-day)', fmtIv(hv30), 'Realized volatility of daily closes over 30 trading days'],
    ['IV / HV', isNum(iv30) && isNum(hv30) && hv30 > 0 ? (iv30 / hv30).toFixed(2) : '—', 'Above 1: options price more movement than recently realized'],
    ['HV rank (2y)', isNum(c30?.rank) ? `${Math.round(c30!.rank! * 100)}%` : '—', 'Where today’s 30-day realized vol sits in its 2-year range'],
    ['25Δ skew', isNum(skew) ? `${(skew * 100).toFixed(1)} pts` : '—', '25-delta put IV minus 25-delta call IV (≈30-day expiry)'],
    ['Expected move (30d)', isNum(iv30) && sp ? `±${fmtPrice(sp * iv30 * Math.sqrt(30 / 365), 2)}` : '—', 'One standard deviation over 30 days from IV'],
  ];

  return (
    <div className="space-y-5">
      <section className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map(([k, v, t]) => (
          <div key={k} className="rounded-lg bg-panel2 px-2.5 py-2" title={t}>
            <div className="text-[11px] text-muted">{k}</div>
            <div className="tabular text-[14px] font-semibold">{v}</div>
          </div>
        ))}
      </section>

      <section>
        <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1">
          <h3 className="text-base font-semibold">Term structure vs realized volatility</h3>
          <Legend items={[term, ...coneLines.filter((l) => l.id !== 'p10')].map((l) => ({ label: l.id === 'p90' ? 'Realized 10th–90th pct' : l.label, color: l.color, dashed: l.dashed }))} />
        </div>
        <XYChart height={mobile ? 220 : 280} lines={[...coneLines, term]} xDomain={[0, maxDays]} xFmt={(v) => `${Math.round(v)}d`} yFmt={(v) => `${v.toFixed(0)}%`} xLabel="Days" />
        <p className="mt-1 text-[11px] text-muted">
          Implied volatility by expiration against the 2-year range of realized volatility over the same horizon. IV above the realized band means options are expensive by history.
        </p>
      </section>

      <section>
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <h3 className="mr-2 text-base font-semibold">Volatility smile</h3>
          <button className={`chip ${xMode === 'strike' ? 'active' : ''}`} onClick={() => setXMode('strike')}>
            Strike
          </button>
          <button className={`chip ${xMode === 'moneyness' ? 'active' : ''}`} onClick={() => setXMode('moneyness')}>
            % from spot
          </button>
        </div>
        <div className="no-scrollbar mb-2 flex gap-1.5 overflow-x-auto pb-0.5">
          {exps.map((e) => {
            const on = chosen.includes(e.expiration);
            const idx = chosen.indexOf(e.expiration);
            return (
              <button
                key={e.expiration}
                className={`chip shrink-0 ${on ? 'active' : ''}`}
                disabled={!on && chosen.length >= MAX_SERIES}
                onClick={() => setPicked(on ? chosen.filter((x) => x !== e.expiration) : [...chosen, e.expiration].sort((a, b) => a - b))}
              >
                {on && <span className="h-2 w-2 rounded-sm" style={{ background: colors[idx % MAX_SERIES] }} />}
                {fmtExpiryShort(e.expiration)}
              </button>
            );
          })}
        </div>
        <Legend items={smileLines.map((l) => ({ label: l.label, color: l.color }))} />
        {chosen.length === 0 ? (
          <Empty>Select one or more expirations above.</Empty>
        ) : smileData.loading && !smileChains.length ? (
          <Spinner className="m-6" />
        ) : (
          <XYChart
            height={mobile ? 240 : 300}
            lines={smileLines}
            xDomain={smileDomain}
            directLabels
            refLines={sp ? [{ x: xMode === 'strike' ? sp : 0, label: 'Spot', color: 'var(--sv-accent)', dashed: false }] : []}
            xFmt={(v) => (xMode === 'strike' ? fmtPrice(v, v >= 1000 ? 0 : 2) : `${v > 0 ? '+' : ''}${v.toFixed(0)}%`)}
            yFmt={(v) => `${v.toFixed(0)}%`}
            xLabel={xMode === 'strike' ? 'Strike' : ''}
          />
        )}
        <p className="mt-1 text-[11px] text-muted">Out-of-the-money IV per strike (puts below spot, calls above), contracts with a bid only. Up to {MAX_SERIES} expirations.</p>
      </section>

      {hist.hv20.length > 0 && (
        <section>
          <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1">
            <h3 className="text-base font-semibold">Realized volatility, past year</h3>
            <Legend
              items={[
                { label: '20-day', color: colors[0] },
                { label: '60-day', color: colors[1] },
              ]}
            />
          </div>
          <XYChart
            height={mobile ? 200 : 240}
            lines={[
              { id: 'hv20', label: '20-day', color: colors[0], points: hist.hv20 },
              { id: 'hv60', label: '60-day', color: colors[1], points: hist.hv60 },
            ]}
            refLines={isNum(iv30) ? [{ y: iv30 * 100, label: `IV 30d ${fmtIv(iv30)}`, color: 'var(--sv-accent)' }] : []}
            xFmt={(v) => new Date(v * 1000).toLocaleDateString('en-US', { month: 'short', year: '2-digit' })}
            yFmt={(v) => `${v.toFixed(0)}%`}
          />
        </section>
      )}

      <section>
        <h3 className="mb-2 text-base font-semibold">By expiration</h3>
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[520px] text-[12px]">
            <thead className="bg-panel2/60 text-muted">
              <tr>
                <th className="px-2 py-1.5 text-left font-medium">Expiration</th>
                <th className="px-2 text-right font-medium">DTE</th>
                <th className="px-2 text-right font-medium">ATM strike</th>
                <th className="px-2 text-right font-medium">ATM IV</th>
                <th className="px-2 text-right font-medium">Straddle</th>
                <th className="px-2 text-right font-medium">Expected move</th>
              </tr>
            </thead>
            <tbody>
              {exps.map((e) => (
                <tr key={e.expiration} className="border-t border-line">
                  <td className="px-2 py-1.5">{fmtExpiryLong(e.expiration)}</td>
                  <td className="tabular px-2 text-right">{daysTo(e.expiration)}</td>
                  <td className="tabular px-2 text-right">{isNum(e.atmStrike) ? fmtPrice(e.atmStrike, 2) : '—'}</td>
                  <td className="tabular px-2 text-right">{fmtIv(e.atmIv)}</td>
                  <td className="tabular px-2 text-right">{isNum(e.straddle) ? e.straddle.toFixed(2) : '—'}</td>
                  <td className="tabular px-2 text-right">{isNum(e.straddle) && sp ? `±${((e.straddle / sp) * 100).toFixed(1)}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function useMemoHist(closes: number[], times: number[]) {
  return useMemo(() => {
    const hv20: [number, number][] = [],
      hv60: [number, number][] = [];
    const start = Math.max(60, closes.length - 252);
    for (let i = start; i < closes.length; i++) {
      const a = historicalVol(closes, 20, i),
        b = historicalVol(closes, 60, i);
      if (a !== undefined) hv20.push([times[i], a * 100]);
      if (b !== undefined) hv60.push([times[i], b * 100]);
    }
    return { hv20, hv60 };
  }, [closes, times]);
}
