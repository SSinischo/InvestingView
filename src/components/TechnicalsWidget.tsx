import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { fetchHistory } from '../lib/api';
import { useAsync } from '../hooks/common';
import { parseInterval, resample } from '../lib/intervals';
import type { Bar } from '../indicators/registry';
import { computeTechnicals, type GroupSummary, type RatingLabel, type SignalAction } from '../indicators/technicals';
import { fmtPrice, isNum } from '../lib/format';
import { useQuote } from '../lib/stream';

const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M'] as const;

function ratingColor(r: RatingLabel): string {
  if (r === 'Strong buy') return '#2962ff';
  if (r === 'Buy') return '#089981';
  if (r === 'Sell') return '#f23645';
  if (r === 'Strong sell') return '#d50000';
  return 'var(--sv-muted)';
}

function actionCls(a: SignalAction) {
  if (a === 'buy') return 'text-up';
  if (a === 'sell') return 'text-down';
  return 'text-muted';
}

/** TradingView-style semicircle technical speedometer gauge. */
export function TechnicalGauge({
  title,
  summary,
  size = 'md',
}: {
  title?: string;
  summary: Pick<GroupSummary, 'buy' | 'neutral' | 'sell' | 'score' | 'rating'>;
  size?: 'sm' | 'md';
}) {
  // Angle in degrees: -90 (Strong sell) .. 0 (Neutral) .. +90 (Strong buy)
  const angle = Math.max(-84, Math.min(84, summary.score * 84));
  const color = ratingColor(summary.rating);
  const w = size === 'sm' ? 180 : 220;
  const h = size === 'sm' ? 112 : 132;
  const cx = w / 2;
  const cy = h - 22;
  const r = size === 'sm' ? 66 : 82;

  const arc = (startDeg: number, endDeg: number) => {
    const rad = (d: number) => ((d - 90) * Math.PI) / 180;
    const x1 = cx + r * Math.cos(rad(startDeg));
    const y1 = cy + r * Math.sin(rad(startDeg));
    const x2 = cx + r * Math.cos(rad(endDeg));
    const y2 = cy + r * Math.sin(rad(endDeg));
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  };

  return (
    <div className="flex flex-col items-center">
      {title && <div className="mb-1 text-sm font-semibold">{title}</div>}
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible select-none">
        {/* 5 colored segments: Strong sell, Sell, Neutral, Buy, Strong buy */}
        <path d={arc(-90, -56)} fill="none" stroke="#d50000" strokeWidth={8} strokeLinecap="round" opacity={0.85} />
        <path d={arc(-52, -20)} fill="none" stroke="#f23645" strokeWidth={8} opacity={0.75} />
        <path d={arc(-16, 16)} fill="none" stroke="var(--sv-border)" strokeWidth={8} />
        <path d={arc(20, 52)} fill="none" stroke="#089981" strokeWidth={8} opacity={0.75} />
        <path d={arc(56, 90)} fill="none" stroke="#2962ff" strokeWidth={8} strokeLinecap="round" opacity={0.85} />

        {/* Labels around arc */}
        {size === 'md' && (
          <g className="fill-muted text-[9px] font-medium">
            <text x={cx - r - 4} y={cy + 13} textAnchor="middle">
              Sell
            </text>
            <text x={cx} y={cy - r - 10} textAnchor="middle">
              Neutral
            </text>
            <text x={cx + r + 4} y={cy + 13} textAnchor="middle">
              Buy
            </text>
          </g>
        )}

        {/* Needle */}
        <g style={{ transform: `rotate(${angle}deg)`, transformOrigin: `${cx}px ${cy}px`, transition: 'transform 0.35s cubic-bezier(0.22,1,0.36,1)' }}>
          <line x1={cx} y1={cy} x2={cx} y2={cy - r + 14} stroke="var(--sv-text)" strokeWidth={2.5} strokeLinecap="round" />
        </g>
        <circle cx={cx} cy={cy} r={5} fill="var(--sv-text)" />
        <circle cx={cx} cy={cy} r={2} fill="var(--sv-panel)" />
      </svg>
      <div className="mt-0.5 text-base font-bold" style={{ color }}>
        {summary.rating}
      </div>
      <div className="mt-1.5 flex items-center gap-4 text-xs">
        <div className="text-center">
          <div className="text-[10px] text-muted">Sell</div>
          <div className="tabular font-semibold text-down">{summary.sell}</div>
        </div>
        <div className="text-center">
          <div className="text-[10px] text-muted">Neutral</div>
          <div className="tabular font-semibold text-muted">{summary.neutral}</div>
        </div>
        <div className="text-center">
          <div className="text-[10px] text-muted">Buy</div>
          <div className="tabular font-semibold text-up">{summary.buy}</div>
        </div>
      </div>
    </div>
  );
}

function useTechnicalsData(symbol: string, timeframe: string) {
  const iv = useMemo(() => parseInterval(timeframe), [timeframe]);
  const res = useAsync(async () => {
    const h = await fetchHistory({ symbol, interval: iv.base, prepost: false });
    const raw: Bar[] = h.t.map((t, i) => ({ t, o: h.o[i], h: h.h[i], l: h.l[i], c: h.c[i], v: h.v[i] ?? 0 }));
    const bars = resample(raw, iv, h.gmtOffset ?? 0);
    return computeTechnicals(bars);
  }, [symbol, iv.id], 60_000);
  return res;
}

/** Compact summary card for Symbol Overview and Chart Sidebar. */
export function TechnicalsSummaryCard({ symbol, onDetails }: { symbol: string; onDetails?: () => void }) {
  const [tf, setTf] = useState<string>('1D');
  const { data, loading } = useTechnicalsData(symbol, tf);
  return (
    <div>
      <div className="mb-2 flex items-center gap-1">
        <div className="no-scrollbar flex flex-1 gap-1 overflow-x-auto">
          {(['5m', '15m', '1h', '4h', '1D', '1W'] as const).map((t) => (
            <button key={t} className={`rounded px-2 py-0.5 text-xs font-medium ${tf === t ? 'bg-accent/15 text-accent' : 'text-muted hover:text-fg'}`} onClick={() => setTf(t)}>
              {t}
            </button>
          ))}
        </div>
        {loading && <Loader2 size={12} className="animate-spin text-muted" />}
        {onDetails && (
          <button className="shrink-0 text-xs text-accent" onClick={onDetails}>
            Details →
          </button>
        )}
      </div>
      {data ? (
        <div className="rounded-lg border border-line bg-panel2/30 py-3">
          <TechnicalGauge summary={data.summary} size="sm" />
        </div>
      ) : (
        <div className="h-36 animate-pulse rounded-lg bg-panel2" />
      )}
    </div>
  );
}

/** Full TradingView-style Technicals tab with 3 gauges, indicator tables, and pivot points. */
export function TechnicalsTab({ symbol }: { symbol: string }) {
  const [tf, setTf] = useState<string>('1D');
  const { data, loading, error } = useTechnicalsData(symbol, tf);
  const q = useQuote(symbol);
  const hint = q?.priceHint;

  return (
    <div className="space-y-6">
      <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
        {TIMEFRAMES.map((t) => (
          <button key={t} className={`chip ${tf === t ? 'active' : ''}`} onClick={() => setTf(t)}>
            {t}
          </button>
        ))}
        {loading && <Loader2 size={14} className="ml-2 animate-spin text-muted" />}
      </div>

      {error && <div className="text-sm text-down">{error}</div>}
      {!data && loading && <div className="h-44 animate-pulse rounded-lg bg-panel2" />}

      {data && (
        <>
          <div className="grid gap-4 rounded-lg border border-line bg-panel2/20 p-4 md:grid-cols-3">
            <TechnicalGauge title="Oscillators" summary={data.oscillators} />
            <TechnicalGauge title="Summary" summary={data.summary} />
            <TechnicalGauge title="Moving Averages" summary={data.movingAverages} />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <SignalTable title="Oscillators" group={data.oscillators} hint={2} />
            <SignalTable title="Moving Averages" group={data.movingAverages} hint={hint} />
          </div>

          {data.pivots.length > 0 && (
            <section>
              <h3 className="mb-2 text-[15px] font-semibold">Pivot points</h3>
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="w-full min-w-[560px] text-[13px]">
                  <thead className="border-b border-line bg-panel2/40 text-xs text-muted">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Method</th>
                      {['S3', 'S2', 'S1', 'P', 'R1', 'R2', 'R3'].map((k) => (
                        <th key={k} className="px-2 py-2 text-right font-medium">
                          {k}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.pivots.map((pv) => (
                      <tr key={pv.method} className="border-b border-line last:border-0 hover:bg-hover">
                        <td className="px-3 py-2 font-medium">{pv.method}</td>
                        {[pv.s3, pv.s2, pv.s1, pv.p, pv.r1, pv.r2, pv.r3].map((val, idx) => (
                          <td key={idx} className={`tabular px-2 py-2 text-right ${idx === 3 ? 'font-semibold' : ''}`}>
                            {fmtPrice(val, hint)}
                          </td>
                        ))}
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

function SignalTable({ title, group, hint }: { title: string; group: GroupSummary; hint?: number }) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[15px] font-semibold">{title}</h3>
        <span className="text-xs text-muted">
          <span className="text-up">{group.buy} Buy</span> · {group.neutral} Neutral · <span className="text-down">{group.sell} Sell</span>
        </span>
      </div>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-[13px]">
          <thead className="border-b border-line bg-panel2/40 text-xs text-muted">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Name</th>
              <th className="px-3 py-2 text-right font-medium">Value</th>
              <th className="px-3 py-2 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody>
            {group.rows.map((r) => (
              <tr key={r.name} className="border-b border-line last:border-0 hover:bg-hover">
                <td className="px-3 py-1.5">{r.name}</td>
                <td className="tabular px-3 py-1.5 text-right">{isNum(r.value) ? fmtPrice(r.value, hint) : '—'}</td>
                <td className={`px-3 py-1.5 text-right font-medium capitalize ${actionCls(r.action)}`}>{r.value === null ? '—' : r.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
