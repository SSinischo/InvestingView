import { create } from 'zustand';
import { useState } from 'react';
import { Modal, toast } from './ui';
import { usePaper, equityOf, contractMultiplier, type OrderType, type Side } from '../store/paper';
import { isOptionSymbol } from '../../shared/options';
import { useQuote } from '../lib/stream';
import { displaySymbol, fmtPrice, fmtNum, priceDecimals } from '../lib/format';
import { SymbolLogo } from './SymbolLogo';
import { openSymbolSearch } from './SymbolSearch';

interface TicketOpts {
  symbol: string;
  side?: Side;
  type?: OrderType;
  price?: number;
  qty?: number;
}
const useTicket = create<{ opts: TicketOpts | null }>(() => ({ opts: null }));
export const openOrderTicket = (opts: TicketOpts) => useTicket.setState({ opts });

export function OrderTicketHost() {
  const opts = useTicket((s) => s.opts);
  return opts ? (
    <OrderTicket key={`${opts.symbol}:${opts.side ?? ''}:${opts.type ?? ''}:${opts.price ?? ''}:${opts.qty ?? ''}`} opts={opts} onClose={() => useTicket.setState({ opts: null })} />
  ) : null;
}

function OrderTicket({ opts, onClose }: { opts: TicketOpts; onClose: () => void }) {
  const [symbol, setSymbol] = useState(opts.symbol);
  const q = useQuote(symbol);
  const [side, setSide] = useState<Side>(opts.side ?? 'buy');
  const [type, setType] = useState<OrderType>(opts.type ?? 'market');
  const [qty, setQty] = useState(String(opts.qty ?? (isOptionSymbol(opts.symbol) ? 1 : 10)));
  const initPx = opts.price !== undefined ? opts.price.toFixed(priceDecimals(opts.price)) : '';
  const [limit, setLimit] = useState(initPx);
  const [stop, setStop] = useState(initPx);
  const [tp, setTp] = useState('');
  const [sl, setSl] = useState('');
  const paper = usePaper();
  const pos = paper.positions[symbol];
  const price = type === 'limit' || type === 'stop_limit' ? Number(limit) : type === 'stop' ? Number(stop) : (q?.price ?? 0);
  const cost = Number(qty) * price * contractMultiplier(symbol);

  const submit = () => {
    const qNum = Number(qty.trim());
    if (!qty.trim() || !Number.isFinite(qNum) || qNum <= 0) return toast('Enter a valid quantity', undefined, 'error');
    if (isOptionSymbol(symbol) && !Number.isInteger(qNum)) return toast('Option quantity must be a whole number', undefined, 'error');
    const limNum = type === 'limit' || type === 'stop_limit' ? Number(limit.trim()) : undefined;
    if ((type === 'limit' || type === 'stop_limit') && (!limit.trim() || !Number.isFinite(limNum) || (limNum ?? 0) <= 0))
      return toast('Enter a valid limit price', undefined, 'error');
    const stpNum = type === 'stop' || type === 'stop_limit' ? Number(stop.trim()) : undefined;
    if ((type === 'stop' || type === 'stop_limit') && (!stop.trim() || !Number.isFinite(stpNum) || (stpNum ?? 0) <= 0))
      return toast('Enter a valid stop price', undefined, 'error');
    const tpNum = tp.trim() ? Number(tp.trim()) : undefined;
    if (tp.trim() && (!Number.isFinite(tpNum) || (tpNum ?? 0) <= 0)) return toast('Enter a valid take-profit price', undefined, 'error');
    const slNum = sl.trim() ? Number(sl.trim()) : undefined;
    if (sl.trim() && (!Number.isFinite(slNum) || (slNum ?? 0) <= 0)) return toast('Enter a valid stop-loss price', undefined, 'error');
    const o = paper.placeOrder({
      symbol,
      side,
      type,
      qty: qNum,
      limitPrice: limNum,
      stopPrice: stpNum,
      takeProfit: tpNum,
      stopLoss: slNum,
    });
    if (o.status === 'rejected') {
      toast('Order rejected', o.reason, 'error');
      return;
    }
    if (o.status === 'open') toast('Order placed', `${side.toUpperCase()} ${qty} ${displaySymbol(symbol)} ${type}`, 'success');
    onClose();
  };

  const color = side === 'buy' ? 'bg-accent' : 'bg-down';
  return (
    <Modal open onClose={onClose} title="Paper trading order" width={400}>
      <div className="space-y-3 p-4">
        <button
          className="input flex h-10 w-full items-center gap-2"
          onClick={() =>
            openSymbolSearch({
              onSelect: (next) => {
                setSymbol(next);
                setLimit('');
                setStop('');
                setTp('');
                setSl('');
                setQty(String(isOptionSymbol(next) ? 1 : 10));
              },
            })
          }
        >
          <SymbolLogo symbol={symbol} size={20} />
          <span className="min-w-0 truncate font-semibold">{displaySymbol(symbol)}</span>
          <span className="ml-auto shrink-0 text-sm text-muted">
            Bid {fmtPrice(q?.bid, q?.priceHint)} · Ask {fmtPrice(q?.ask, q?.priceHint)}
          </span>
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button className={`h-10 rounded font-semibold ${side === 'buy' ? 'bg-accent text-white' : 'bg-panel2'}`} onClick={() => setSide('buy')}>
            Buy {fmtPrice(q?.ask || q?.price, q?.priceHint)}
          </button>
          <button className={`h-10 rounded font-semibold ${side === 'sell' ? 'bg-down text-white' : 'bg-panel2'}`} onClick={() => setSide('sell')}>
            Sell {fmtPrice(q?.bid || q?.price, q?.priceHint)}
          </button>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {(['market', 'limit', 'stop', 'stop_limit'] as OrderType[]).map((t) => (
            <button
              key={t}
              className={`chip h-8 justify-center ${type === t ? 'active' : ''}`}
              onClick={() => {
                setType(t);
                if (q?.price) {
                  const def = q.price.toFixed(priceDecimals(q.price, q.priceHint));
                  if ((t === 'limit' || t === 'stop_limit') && !limit) setLimit(def);
                  if ((t === 'stop' || t === 'stop_limit') && !stop) setStop(def);
                }
              }}
            >
              {t === 'stop_limit' ? 'Stop limit' : t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
        <label className="block">
          <span className="text-xs text-muted">{isOptionSymbol(symbol) ? 'Contracts (×100 shares)' : 'Quantity'}</span>
          <input className="input h-10 w-full" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        {(type === 'limit' || type === 'stop_limit') && (
          <label className="block">
            <span className="text-xs text-muted">Limit price</span>
            <input className="input h-10 w-full" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
          </label>
        )}
        {(type === 'stop' || type === 'stop_limit') && (
          <label className="block">
            <span className="text-xs text-muted">Stop price</span>
            <input className="input h-10 w-full" inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} />
          </label>
        )}
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-xs text-muted">Take profit (optional)</span>
            <input className="input h-10 w-full" inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value)} />
          </label>
          <label className="block">
            <span className="text-xs text-muted">Stop loss (optional)</span>
            <input className="input h-10 w-full" inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value)} />
          </label>
        </div>
        <div className="space-y-1 rounded bg-panel2 p-3 text-sm">
          <div className="flex justify-between">
            <span className="text-muted">Order value</span>
            <span className="tabular">${fmtNum(cost)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">Cash / Equity</span>
            <span className="tabular">
              ${fmtNum(paper.cash)} / ${fmtNum(equityOf(paper))}
            </span>
          </div>
          {pos && (
            <div className="flex justify-between">
              <span className="text-muted">Current position</span>
              <span className="tabular">
                {fmtNum(pos.qty, pos.qty % 1 ? 4 : 0)} @ {fmtPrice(pos.avgPrice, q?.priceHint)}
              </span>
            </div>
          )}
        </div>
        <button className={`h-11 w-full rounded font-semibold text-white ${color}`} onClick={submit}>
          {side === 'buy' ? 'Buy' : 'Sell'} {qty} {displaySymbol(symbol)} {type !== 'market' ? `(${type.replace('_', ' ')})` : 'at market'}
        </button>
      </div>
    </Modal>
  );
}
