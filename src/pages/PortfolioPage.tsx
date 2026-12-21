import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AreaSeries, createChart, type UTCTimestamp } from 'lightweight-charts';
import { Plus, RotateCcw, X } from 'lucide-react';
import { usePaper, equityOf, contractMultiplier } from '../store/paper';
import { useQuote, useQuoteStore } from '../lib/stream';
import { changeClass, displaySymbol, fmtNum, fmtPct, fmtPrice, timeAgo } from '../lib/format';
import { SymbolLogo } from '../components/SymbolLogo';
import { Tabs, Empty, confirmDialog, promptText, toast } from '../components/ui';
import { PageHeader } from '../components/PageHeader';
import { useIsMobile } from '../hooks/common';
import { openOrderTicket } from '../components/OrderTicket';
import { resolvedDark, useSettings } from '../store/settings';
import { BasketsPanel } from '../components/Baskets';

function EquityChart() {
  const ref = useRef<HTMLDivElement>(null);
  const history = usePaper((s) => s.equityHistory);
  const start = usePaper((s) => s.startingCash);
  const dark = resolvedDark(useSettings((s) => s.theme));
  const upColor = useSettings((s) => s.upColor);
  const downColor = useSettings((s) => s.downColor);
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
    const lineCol = up ? upColor : downColor;
    const s = chart.addSeries(AreaSeries, {
      lineColor: lineCol,
      topColor: `${lineCol}4d`,
      bottomColor: 'rgba(0,0,0,0)',
      lineWidth: 2,
      priceLineVisible: false,
    });
    s.setData(data);
    s.createPriceLine({ price: start, color: '#787b86', lineStyle: 2, lineWidth: 1, axisLabelVisible: false, title: 'Start' });
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [history, start, dark, upColor, downColor]);
  if (history.length < 2) return <div className="flex h-14 items-center justify-center text-xs text-muted">Your equity curve appears here after your first trades.</div>;
  return <div ref={ref} className="h-40 w-full md:h-48" />;
}

export default function PortfolioPage() {
  const paper = usePaper();
  const nav = useNavigate();
  const mobile = useIsMobile();
  const [tab, setTab] = useState<'positions' | 'baskets' | 'working' | 'history'>('positions');
  const [commStr, setCommStr] = useState(String(paper.commission));
  useEffect(() => setCommStr(String(paper.commission)), [paper.commission]);
  useQuoteStore((s) => s.quotes); // re-render on price changes for live P&L
  const equity = equityOf(paper);
  const positions = Object.values(paper.positions);
  const unrealized = positions.reduce((a, p) => a + ((useQuoteStore.getState().quotes[p.symbol]?.price ?? p.avgPrice) - p.avgPrice) * p.qty * contractMultiplier(p.symbol), 0);
  const gross = positions.reduce((a, p) => a + Math.abs(p.qty) * contractMultiplier(p.symbol) * (useQuoteStore.getState().quotes[p.symbol]?.price ?? p.avgPrice), 0);
  const working = paper.orders.filter((o) => o.status === 'open');
  const history = paper.orders.filter((o) => o.status !== 'open');
  const total = equity - paper.startingCash;

  const resetAccount = async () => {
    const v = await promptText('Reset account — starting balance ($)', String(paper.startingCash));
    if (v === null) return;
    const n = Number(v.replace(/[$,\s]/g, ''));
    if (!Number.isFinite(n) || n <= 0) {
      toast('Enter a positive starting balance', undefined, 'error');
      return;
    }
    if (await confirmDialog('Reset the paper account? All positions and orders will be cleared.')) paper.reset(n);
  };
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Paper Trading"
        sub="Simulated account · no limits"
        back
        right={
          <>
            <button className="btn-primary h-8 px-2.5" onClick={() => openOrderTicket({ symbol: positions[0]?.symbol ?? 'AAPL' })}>
              <Plus size={16} /> Order
            </button>
            <button className="icon-btn h-8 w-8" title="Reset account" aria-label="Reset account" onClick={resetAccount}>
              <RotateCcw size={16} />
            </button>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto max-w-6xl p-3 md:p-6">
        <div className="grid grid-cols-3 gap-1.5 md:grid-cols-6 md:gap-2">
          {[
            ['Equity', `$${fmtNum(equity)}`, ''],
            ['Cash', `$${fmtNum(paper.cash)}`, ''],
            ['Buying power', `$${fmtNum(Math.max(0, equity * paper.leverage - gross))}`, ''],
            ['Unrealized P&L', `${unrealized > 0 ? '+' : ''}${fmtNum(Math.abs(unrealized) < 0.005 ? 0 : unrealized)}`, changeClass(Math.abs(unrealized) < 0.005 ? 0 : unrealized)],
            ['Realized P&L', `${paper.realized > 0 ? '+' : ''}${fmtNum(Math.abs(paper.realized) < 0.005 ? 0 : paper.realized)}`, changeClass(Math.abs(paper.realized) < 0.005 ? 0 : paper.realized)],
            ['Total return', `${fmtPct((total / paper.startingCash) * 100)}`, changeClass(total)],
          ].map(([k, v, c]) => (
            <div key={k} className="min-w-0 rounded-lg border border-line px-2 py-1.5 md:p-3">
              <div className="truncate text-[10px] text-muted md:text-xs">{k}</div>
              <div className={`tabular truncate text-[13px] font-semibold md:text-lg ${c}`}>{v}</div>
            </div>
          ))}
        </div>
        <div className="mt-2 rounded-lg border border-line p-1.5 md:mt-4 md:p-2">
          <EquityChart />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
          <label className="flex items-center gap-1">
            Commission $
            <input
              className="input h-7 w-16"
              type="text"
              inputMode="decimal"
              value={commStr}
              onChange={(e) => {
                const v = e.target.value;
                setCommStr(v);
                const n = Number(v);
                if (v.trim() && Number.isFinite(n) && n >= 0 && !v.endsWith('.')) paper.setConfig({ commission: n });
              }}
              onBlur={() => {
                const n = Number(commStr);
                if (commStr.trim() && Number.isFinite(n) && n >= 0) paper.setConfig({ commission: n });
                else setCommStr(String(paper.commission));
              }}
            />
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
          className="mt-3"
          value={tab}
          onChange={setTab}
          tabs={[
            // Phones drop the counts so all four tabs fit; working orders keep theirs since they need attention.
            { id: 'positions', label: mobile ? 'Positions' : `Positions (${positions.length})` },
            { id: 'baskets', label: mobile || !paper.baskets.length ? 'Baskets' : `Baskets (${paper.baskets.length})` },
            { id: 'working', label: mobile ? `Orders${working.length ? ` (${working.length})` : ''}` : `Working orders (${working.length})` },
            { id: 'history', label: mobile ? 'History' : `History (${history.length})` },
          ]}
        />
        {tab === 'positions' &&
          (positions.length ? (
            mobile ? (
              <div>
                {positions.map((p) => (
                  <PositionCard
                    key={p.symbol}
                    symbol={p.symbol}
                    qty={p.qty}
                    avg={p.avgPrice}
                    onOpen={() => nav(`/symbol/${encodeURIComponent(p.symbol)}`)}
                    onClose={async () => {
                      if (await confirmDialog(`Close ${fmtNum(Math.abs(p.qty), Math.abs(p.qty) % 1 ? 4 : 0)} ${displaySymbol(p.symbol)} at market?`)) paper.closePosition(p.symbol);
                    }}
                  />
                ))}
              </div>
            ) : (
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
                    <PositionRow
                      key={p.symbol}
                      symbol={p.symbol}
                      qty={p.qty}
                      avg={p.avgPrice}
                      onOpen={() => nav(`/symbol/${encodeURIComponent(p.symbol)}`)}
                      onClose={async () => {
                        if (await confirmDialog(`Close ${fmtNum(Math.abs(p.qty), Math.abs(p.qty) % 1 ? 4 : 0)} ${displaySymbol(p.symbol)} at market?`)) paper.closePosition(p.symbol);
                      }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            )
          ) : (
            <Empty>No open positions. Place an order from any chart, symbol page or with “+ Order”.</Empty>
          ))}
        {tab === 'baskets' && <BasketsPanel />}
        {tab === 'working' &&
          (working.length ? (
            working.map((o) => (
              <div key={o.id} className="flex items-center gap-3 border-b border-line py-2 text-[13px]">
                <span className={`w-12 font-semibold ${o.side === 'buy' ? 'text-accent' : 'text-down'}`}>{o.side.toUpperCase()}</span>
                <span className="flex-1">
                  {fmtNum(o.qty, o.qty % 1 ? 4 : 0)} {displaySymbol(o.symbol)} · {o.type.replace('_', ' ')}
                  {o.limitPrice ? ` limit ${fmtPrice(o.limitPrice)}` : ''}
                  {o.stopPrice ? ` stop ${fmtPrice(o.stopPrice)}` : ''}
                  {o.oco ? ' · OCO' : ''}
                  <BasketTag id={o.basket} />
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
                  {fmtNum(o.qty, o.qty % 1 ? 4 : 0)} {displaySymbol(o.symbol)} · {o.type.replace('_', ' ')}
                  {o.fillPrice ? ` @ ${fmtPrice(o.fillPrice)}` : ''}
                  <BasketTag id={o.basket} />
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
    </div>
  );
}

function BasketTag({ id }: { id?: string }) {
  const name = usePaper((s) => (id ? (s.baskets.find((b) => b.id === id)?.name ?? 'basket') : undefined));
  if (!name) return null;
  return <span className="ml-1.5 rounded bg-accent/15 px-1 py-px text-[10px] font-medium text-accent">{name}</span>;
}

function PositionCard({ symbol, qty, avg, onOpen, onClose }: { symbol: string; qty: number; avg: number; onOpen: () => void; onClose: () => void }) {
  const q = useQuote(symbol);
  const last = q?.price ?? avg;
  const pnl = (last - avg) * qty * contractMultiplier(symbol);
  const pct = avg ? ((last - avg) / avg) * 100 * Math.sign(qty) : 0;
  return (
    <div className="flex items-center gap-2.5 border-b border-line py-2">
      <button className="flex min-w-0 flex-1 items-center gap-2.5 text-left" onClick={onOpen}>
        <SymbolLogo symbol={symbol} size={30} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[14px] font-semibold">{displaySymbol(symbol)}</span>
            <span className={`rounded px-1 text-[9px] font-semibold ${qty > 0 ? 'bg-up/20 text-up' : 'bg-down/20 text-down'}`}>{qty > 0 ? 'LONG' : 'SHORT'}</span>
          </div>
          <div className="tabular truncate text-[11px] text-muted">
            {fmtNum(Math.abs(qty), Math.abs(qty) % 1 ? 4 : 0)} @ {fmtPrice(avg)} · Last {fmtPrice(last, q?.priceHint)}
          </div>
        </div>
      </button>
      <div className="tabular text-right leading-tight">
        <div className={`text-[14px] font-semibold ${changeClass(pnl)}`}>
          {pnl >= 0 ? '+' : ''}
          {fmtNum(pnl)}
        </div>
        <div className={`text-[11px] ${changeClass(pct)}`}>{fmtPct(pct)}</div>
      </div>
      <button className="btn-outline h-8 px-2 text-xs" onClick={onClose}>
        Close
      </button>
    </div>
  );
}

function PositionRow({ symbol, qty, avg, onOpen, onClose }: { symbol: string; qty: number; avg: number; onOpen: () => void; onClose: () => void }) {
  const q = useQuote(symbol);
  const last = q?.price ?? avg;
  const pnl = (last - avg) * qty * contractMultiplier(symbol);
  const pct = avg ? ((last - avg) / avg) * 100 * Math.sign(qty) : 0;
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
      <td className="tabular text-right">{fmtNum(last * qty * contractMultiplier(symbol))}</td>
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
