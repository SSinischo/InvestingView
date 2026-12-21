import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Layers, ListTree } from 'lucide-react';
import { bsPrice, daysTo, enrichContract, expiryTime, fmtExpiryLong, fmtStrike, parseOcc, strategyPnl, type Leg } from '../../../shared/options';
import { changeClass, displaySymbol, fmtNum, fmtPct, fmtPrice, isNum } from '../../lib/format';
import { useIsMobile } from '../../hooks/common';
import { useQuote } from '../../lib/stream';
import { SymbolLogo } from '../SymbolLogo';
import { Section, StatGrid } from '../symbol/SymbolTabs';
import { useOptions } from '../../store/options';
import { useEnv } from './data';
import { Legend, XYChart, useSeriesColors } from './charts';
import { fmtIv, fmtUsd, optPx } from './common';

/** Overview of a single option contract: underlying, pricing, greeks, payoff and time decay. */
export function ContractOverview({ symbol }: { symbol: string }) {
  const occ = parseOcc(symbol)!;
  const nav = useNavigate();
  const mobile = useIsMobile();
  const colors = useSeriesColors();
  const q = useQuote(symbol);
  const uq = useQuote(occ.underlying);
  const env = useEnv(occ.underlying);
  const [side, setSide] = useState<1 | -1>(1);

  const c = useMemo(
    () =>
      q && env
        ? enrichContract(
            {
              symbol,
              type: occ.type,
              strike: occ.strike,
              expiration: occ.expiry,
              last: q.price,
              change: q.change,
              changePct: q.changePercent,
              bid: q.bid,
              ask: q.ask,
              volume: q.volume,
              oi: q.openInterest,
            },
            env,
          )
        : undefined,
    [q, env, symbol, occ.type, occ.strike, occ.expiry],
  );

  const leg: Leg | undefined = c ? { kind: occ.type, qty: side, strike: occ.strike, expiry: occ.expiry, price: c.mid ?? c.last ?? 0, vol: c.vol } : undefined;
  const charts = useMemo(() => {
    if (!leg || !env) return null;
    const scen = { r: env.r, q: env.q };
    const sig = env.spot * (leg.vol ?? 0.3) * Math.sqrt(Math.max(1, daysTo(occ.expiry)) / 365);
    const lo = Math.max(0, Math.min(env.spot, occ.strike) - Math.max(sig * 2.5, Math.abs(env.spot - occ.strike) * 0.4));
    const hi = Math.max(env.spot, occ.strike) + Math.max(sig * 2.5, Math.abs(env.spot - occ.strike) * 0.4);
    const xs = Array.from({ length: 201 }, (_, i) => lo + ((hi - lo) * i) / 200);
    const now = Date.now() / 1000;
    const atExp = xs.map((x) => [x, strategyPnl([leg], x, expiryTime(occ.expiry), scen)] as [number, number]);
    const today = xs.map((x) => [x, strategyPnl([leg], x, now, scen)] as [number, number]);
    // Time decay: theoretical value from now to expiry at spot and ±1σ.
    const end = expiryTime(occ.expiry);
    const steps = 60;
    const loSpot = Math.max(0.01, env.spot - sig);
    const decay =
      end > now
        ? [loSpot, env.spot, env.spot + sig].map((s) =>
            Array.from({ length: steps + 1 }, (_, i) => {
              const t = now + ((end - now) * i) / steps;
              const yrs = Math.max(0, (end - t) / (365 * 86400));
              return [t, bsPrice({ type: occ.type, spot: s, strike: occ.strike, t: yrs, r: env.r, q: env.q, vol: leg.vol ?? 0.3 })] as [number, number];
            }),
          )
        : null;
    return { atExp, today, decay, sig, loSpot, range: [lo, hi] as [number, number] };
  }, [leg?.price, leg?.vol, side, env, occ.expiry, occ.strike, occ.type]); // eslint-disable-line react-hooks/exhaustive-deps

  const dte = daysTo(occ.expiry);
  const g = c?.greeks;
  const rows: [string, string][] = c
    ? [
        ['Bid × ask', `${optPx(c.bid)} × ${optPx(c.ask)}`],
        ['Mid', optPx(c.mid)],
        ['Spread', isNum(c.spreadPct) ? `${optPx(c.spread)} (${c.spreadPct.toFixed(0)}%)` : '—'],
        ['Volume', fmtNum(c.volume, 0)],
        ['Open interest', fmtNum(c.oi, 0)],
        ['Implied volatility', fmtIv(c.vol)],
        ['Delta', g ? g.delta.toFixed(3) : '—'],
        ['Gamma', g ? g.gamma.toFixed(4) : '—'],
        ['Theta (per day)', g ? g.theta.toFixed(3) : '—'],
        ['Vega (per IV pt)', g ? g.vega.toFixed(3) : '—'],
        ['Rho (per 1%)', g ? g.rho.toFixed(3) : '—'],
        ['Probability ITM', isNum(c.probItm) ? `${(c.probItm * 100).toFixed(1)}%` : '—'],
        ['Intrinsic value', optPx(c.intrinsic)],
        ['Time value', optPx(c.extrinsic)],
        ['Breakeven at expiry', isNum(c.breakeven) ? `${fmtPrice(c.breakeven, 2)} (${fmtPct(c.breakevenPct, 1)})` : '—'],
        ['Leverage', isNum(c.leverage) ? `${Math.abs(c.leverage).toFixed(1)}×` : '—'],
        ['Contract cost', isNum(c.mid) ? fmtUsd(c.mid * 100) : '—'],
        ['Notional', env ? fmtUsd(env.spot * 100) : '—'],
      ]
    : [];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-line p-3">
        <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => nav(`/symbol/${encodeURIComponent(occ.underlying)}`)}>
          <SymbolLogo symbol={occ.underlying} size={34} />
          <div className="min-w-0">
            <div className="text-[13px] text-muted">Underlying</div>
            <div className="truncate font-semibold">
              {displaySymbol(occ.underlying)} <span className="font-normal text-muted">{uq?.shortName ?? uq?.name}</span>
            </div>
          </div>
          <div className="ml-auto text-right">
            <div className="tabular font-semibold">{fmtPrice(uq?.price, uq?.priceHint)}</div>
            <div className={`tabular text-xs ${changeClass(uq?.changePercent)}`}>{fmtPct(uq?.changePercent)}</div>
          </div>
        </button>
        <div className="flex w-full gap-2 sm:w-auto">
          <button className="btn-outline flex-1 sm:flex-none" onClick={() => nav(`/options/${encodeURIComponent(occ.underlying)}?exp=${occ.expiry}`)}>
            <ListTree size={15} /> Chain
          </button>
          <button
            className="btn-primary flex-1 sm:flex-none"
            onClick={() => {
              if (c) useOptions.getState().addLeg(occ.underlying, { kind: occ.type, qty: side, strike: occ.strike, expiry: occ.expiry, price: c.mid ?? c.last ?? 0, vol: c.vol, symbol });
              nav(`/options/${encodeURIComponent(occ.underlying)}?tab=builder`);
            }}
          >
            <Layers size={15} /> Strategy builder
          </button>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(
          [
            ['Type', occ.type === 'call' ? 'Call' : 'Put'],
            ['Strike', `$${fmtStrike(occ.strike)}`],
            ['Expiration', fmtExpiryLong(occ.expiry)],
            ['Days to expiry', String(dte)],
          ] as [string, string][]
        ).map(([k, v]) => (
          <div key={k} className="rounded-lg bg-panel2 p-3">
            <div className="text-[11px] text-muted">{k}</div>
            <div className={`font-semibold ${k === 'Type' ? (occ.type === 'call' ? 'up' : 'down') : ''}`}>{v}</div>
          </div>
        ))}
      </div>

      <Section title="Pricing & greeks">
        <StatGrid rows={rows} tiles={mobile} />
        <p className="mt-2 text-[11px] text-muted">
          Greeks and probability use Black–Scholes with IV solved from the mid price, the 13-week T-bill rate and the underlying’s dividend yield. Quotes are delayed about 15 minutes.
        </p>
      </Section>

      {charts && env && leg && (
        <>
          <Section
            title="Payoff (1 contract)"
            right={
              <div className="flex gap-1">
                <button className={`chip ${side === 1 ? 'active' : ''}`} onClick={() => setSide(1)}>
                  Long
                </button>
                <button className={`chip ${side === -1 ? 'active' : ''}`} onClick={() => setSide(-1)}>
                  Short
                </button>
              </div>
            }
          >
            <Legend
              items={[
                { label: 'At expiry', color: colors[0] },
                { label: 'Today', color: colors[1], dashed: true },
              ]}
            />
            <XYChart
              height={mobile ? 220 : 260}
              lines={[
                { id: 'exp', label: 'At expiry', color: colors[0], points: charts.atExp },
                { id: 'now', label: 'Today', color: colors[1], points: charts.today, dashed: true },
              ]}
              plFill="exp"
              zero
              xDomain={charts.range}
              refLines={[
                { x: env.spot, label: 'Spot', color: 'var(--sv-accent)', dashed: false },
                ...(isNum(c?.breakeven) ? [{ x: c!.breakeven!, label: 'B/E' }] : []),
              ]}
              xFmt={(v) => fmtPrice(v, 2)}
              yFmt={(v) => fmtUsd(v)}
              xLabel="Price"
            />
          </Section>
          {charts.decay && (
            <Section title="Time decay">
              <Legend
                items={[
                  { label: `Spot −1σ (${fmtPrice(charts.loSpot, 2)})`, color: colors[2] },
                  { label: `At spot (${fmtPrice(env.spot, 2)})`, color: colors[0] },
                  { label: `Spot +1σ (${fmtPrice(env.spot + charts.sig, 2)})`, color: colors[3] },
                ]}
              />
              <XYChart
                height={mobile ? 200 : 240}
                lines={[
                  { id: 'lo', label: 'Spot −1σ', color: colors[2], points: charts.decay[0] },
                  { id: 'at', label: 'At spot', color: colors[0], points: charts.decay[1] },
                  { id: 'hi', label: 'Spot +1σ', color: colors[3], points: charts.decay[2] },
                ]}
                xFmt={(v) => new Date(v * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                yFmt={(v) => `$${v.toFixed(2)}`}
              />
              <p className="mt-1 text-[11px] text-muted">Theoretical value per share from today to expiry if the underlying stays at each price and IV is unchanged.</p>
            </Section>
          )}
        </>
      )}
      {!q && <div className="h-40 animate-pulse rounded-lg bg-panel2" />}
      {q && !c && <div className="text-sm text-muted">Waiting for the underlying’s price…</div>}
    </div>
  );
}
