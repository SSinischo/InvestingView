import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AreaSeries, createChart, type UTCTimestamp } from 'lightweight-charts';
import { Plus, RotateCcw, X } from 'lucide-react';
import { usePaper, equityOf } from '../store/paper';
import { useQuote, useQuoteStore } from '../lib/stream';
import { changeClass, displaySymbol, fmtNum, fmtPct, fmtPrice, timeAgo } from '../lib/format';
import { SymbolLogo } from '../components/SymbolLogo';
import { Tabs, Empty, confirmDialog, promptText } from '../components/ui';
import { openOrderTicket } from '../components/OrderTicket';
import { resolvedDark, useSettings } from '../store/settings';

function EquityChart() {
  const ref = useRef<HTMLDivElement>(null);
  const history = usePaper((s) => s.equityHistory);
  const start = usePaper((s) => s.startingCash);
  const dark = resolvedDark(useSettings((s) => s.theme));
  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, {
      autoSize: true,
      layout: { background: { color: 'transparent' }, textColor: dark ? '#b2b5be' : '#131722', attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: dark ? 'rgba(42,46,57,0.5)' : '#f0f3fa' } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true },
      handleScroll: false,
      handleScale: false,
    });
    const pts = new Map<number, number>();
    for (const h of history) pts.set(Math.floor(h.t / 1000), h.v);
    const data = [...pts].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ time: t as UTCTimestamp, value: v }));
    const last = data[data.length - 1]?.value ?? start;
    const up = last >= start;
    const s = chart.addSeries(AreaSeries, {
      lineColor: up ? '#089981' : '#f23645',
      topColor: up ? 'rgba(8,153,129,0.3)' : 'rgba(242,54,69,0.3)',
      bottomColor: 'rgba(0,0,0,0)',
      lineWidth: 2,
      priceLineVisible: false,
    });
    s.setData(data);
    s.createPriceLine({ price: start, color: '#787b86', lineStyle: 2, lineWidth: 1, axisLabelVisible: false, title: 'Start' });
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [history, start, dark]);
  if (history.length < 2) return <div className="flex h-40 items-center justify-center text-sm text-muted">Equity history appears after your first trades.</div>;
  return <div ref={ref} className="h-48 w-full" />;
}

export default function PortfolioPage() {
  const paper = usePaper();
  const nav = useNavigate();
  const [tab, setTab] = useState<'positions' | 'working' | 'history'>('positions');
  useQuoteStore((s) => s.quotes); // re-render on price changes for live P&L
  const equity = equityOf(paper);
  const positions = Object.values(paper.positions);
  const unrealized = positions.reduce((a, p) => a + ((useQuoteStore.getState().quotes[p.symbol]?.price ?? p.avgPrice) - p.avgPrice) * p.qty, 0);
  const gross = positions.reduce((a, p) => a + Math.abs(p.qty) * (useQuoteStore.getState().quotes[p.symbol]?.price ?? p.avgPrice), 0);
  const working = paper.orders.filter((o) => o.status === 'open');
  const history = paper.orders.filter((o) => o.status !== 'open');
  const total = equity - paper.startingCash;

  return (
    <div className="h-full overflow-y-auto">
      <div className="pt-safe mx-auto max-w-6xl p-3 md:p-6">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold">Paper Trading</h1>
          <span className="rounded bg-panel2 px-2 py-0.5 text-xs text-muted">Simulated account · no limits</span>
          <div className="flex-1" />
          <button className="btn-primary" onClick={() => openOrderTicket({ symbol: positions[0]?.symbol ?? 'AAPL' })}>
            <Plus size={16} /> New order
          </button>
          <button
            className="btn-outline"
            onClick={async () => {
              const v = await promptText('Reset account — starting balance ($)', String(paper.startingCash));
              if (v && Number(v) > 0 && (await confirmDialog('Reset the paper account? All positions and orders will be cleared.'))) paper.reset(Number(v));
            }}
          >
            <RotateCcw size={15} /> Reset
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
          {[
            ['Equity', `$${fmtNum(equity)}`, ''],
            ['Cash', `$${fmtNum(paper.cash)}`, ''],
            ['Buying power', `$${fmtNum(Math.max(0, equity * paper.leverage - gross))}`, ''],
            ['Unrealized P&L', `${unrealized >= 0 ? '+' : ''}${fmtNum(unrealized)}`, changeClass(unrealized)],
            ['Realized P&L', `${paper.realized >= 0 ? '+' : ''}${fmtNum(paper.realized)}`, changeClass(paper.realized)],
            ['Total return', `${fmtPct((total / paper.startingCash) * 100)}`, changeClass(total)],
          ].map(([k, v, c]) => (
            <div key={k} className="rounded-lg border border-line p-3">
              <div className="text-xs text-muted">{k}</div>
              <div className={`tabular text-lg font-semibold ${c}`}>{v}</div>
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-lg border border-line p-2">
          <EquityChart />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-muted">
          <label className="flex items-center gap-1">
            Commission per order $
            <input className="input h-7 w-20" type="number" min={0} step={0.01} value={paper.commission} onChange={(e) => paper.setConfig({ commission: Number(e.target.value) })} />
          </label>
          <label className="flex items-center gap-1">
            Leverage
            <select className="input h-7" value={paper.leverage} onChange={(e) => paper.setConfig({ leverage: Number(e.target.value) })}>
              {[1, 2, 4, 10, 20, 50, 100].map((l) => (
                <option key={l} value={l}>
                  {l}×
                </option>
              ))}
            </select>
          </label>
        </div>
        <Tabs
          className="mt-4"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'positions', label: `Positions (${positions.length})` },
            { id: 'working', label: `Working orders (${working.length})` },
            { id: 'history', label: `History (${history.length})` },
          ]}
        />
        {tab === 'positions' &&
          (positions.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-[13px]">
                <thead className="text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="py-2 text-left font-medium">Symbol</th>
                    <th className="text-right font-medium">Qty</th>
                    <th className="text-right font-medium">Avg price</th>
                    <th className="text-right font-medium">Last</th>
                    <th className="text-right font-medium">Market value</th>
                    <th className="text-right font-medium">Unrealized P&L</th>
                    <th className="text-right font-medium">Day</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {positions.map((p) => (
                    <PositionRow key={p.symbol} symbol={p.symbol} qty={p.qty} avg={p.avgPrice} onOpen={() => nav(`/symbol/${encodeURIComponent(p.symbol)}`)} onClose={() => paper.closePosition(p.symbol)} />
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>No open positions. Place an order from any chart, symbol page or with “New order”.</Empty>
          ))}
        {tab === 'working' &&
          (working.length ? (
            working.map((o) => (
              <div key={o.id} className="flex items-center gap-3 border-b border-line py-2 text-[13px]">
                <span className={`w-12 font-semibold ${o.side === 'buy' ? 'text-accent' : 'text-down'}`}>{o.side.toUpperCase()}</span>
                <span className="flex-1">
                  {o.qty} {displaySymbol(o.symbol)} · {o.type.replace('_', ' ')}
                  {o.limitPrice ? ` limit ${fmtPrice(o.limitPrice)}` : ''}
                  {o.stopPrice ? ` stop ${fmtPrice(o.stopPrice)}` : ''}
                  {o.oco ? ' · OCO' : ''}
                </span>
                <span className="text-xs text-muted">{timeAgo(o.createdAt)}</span>
                <button className="icon-btn" title="Cancel" onClick={() => paper.cancelOrder(o.id)}>
                  <X size={15} />
                </button>
              </div>
            ))
          ) : (
            <Empty>No working orders.</Empty>
          ))}
        {tab === 'history' &&
          (history.length ? (
            history.map((o) => (
              <div key={o.id} className="flex items-center gap-3 border-b border-line py-2 text-[13px]">
                <span className={`w-12 font-semibold ${o.side === 'buy' ? 'text-accent' : 'text-down'}`}>{o.side.toUpperCase()}</span>
                <span className="flex-1">
                  {o.qty} {displaySymbol(o.symbol)} · {o.type.replace('_', ' ')}
                  {o.fillPrice ? ` @ ${fmtPrice(o.fillPrice)}` : ''}
                </span>
                <span className={`text-xs ${o.status === 'filled' ? 'up' : o.status === 'rejected' ? 'down' : 'text-muted'}`}>
                  {o.status}
                  {o.reason ? ` (${o.reason})` : ''}
                </span>
                <span className="w-20 text-right text-xs text-muted">{timeAgo(o.filledAt ?? o.createdAt)}</span>
              </div>
            ))
          ) : (
            <Empty>No order history.</Empty>
          ))}
      </div>
    </div>
  );
}

function PositionRow({ symbol, qty, avg, onOpen, onClose }: { symbol: string; qty: number; avg: number; onOpen: () => void; onClose: () => void }) {
  const q = useQuote(symbol);
  const last = q?.price ?? avg;
  const pnl = (last - avg) * qty;
  const pct = ((last - avg) / avg) * 100 * Math.sign(qty);
  return (
    <tr className="border-b border-line hover:bg-hover">
      <td className="py-2">
        <button className="flex items-center gap-2" onClick={onOpen}>
          <SymbolLogo symbol={symbol} size={22} />
          <span className="font-semibold">{displaySymbol(symbol)}</span>
          <span className={`rounded px-1 text-[10px] ${qty > 0 ? 'bg-up/20 text-up' : 'bg-down/20 text-down'}`}>{qty > 0 ? 'LONG' : 'SHORT'}</span>
        </button>
      </td>
      <td className="tabular text-right">{fmtNum(Math.abs(qty), Math.abs(qty) % 1 ? 4 : 0)}</td>
      <td className="tabular text-right">{fmtPrice(avg)}</td>
      <td className="tabular text-right">{fmtPrice(last, q?.priceHint)}</td>
      <td className="tabular text-right">{fmtNum(last * qty)}</td>
      <td className={`tabular text-right ${changeClass(pnl)}`}>
        {pnl >= 0 ? '+' : ''}
        {fmtNum(pnl)} ({fmtPct(pct)})
      </td>
      <td className={`tabular text-right ${changeClass(q?.changePercent)}`}>{fmtPct(q?.changePercent)}</td>
      <td className="text-right">
        <button className="btn-ghost h-7 text-xs" onClick={onClose}>
          Close
        </button>
      </td>
    </tr>
  );
}
