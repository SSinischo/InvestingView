import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronRight, Loader2, MoreHorizontal, Pencil, Plus, Scale, ShoppingBasket, Trash2, X } from 'lucide-react';
import { Empty, Menu, Modal, Toggle, confirmDialog, toast, useMenu } from './ui';
import { SymbolLogo } from './SymbolLogo';
import { openSymbolSearch } from './SymbolSearch';
import { fetchQuotes } from '../lib/api';
import { useQuoteStore, useSubscribe } from '../lib/stream';
import { changeClass, displaySymbol, fmtNum, fmtPct, fmtPrice } from '../lib/format';
import {
  basketValue,
  equalWeights,
  heldQty,
  normalizeWeights,
  planBuy,
  planRebalance,
  planSell,
  weightTotal,
  weightsBy,
  weightsValid,
  type Basket,
  type BasketItem,
  type Leg,
  type PositionQty,
  type Prices,
} from '../lib/baskets';
import { buyingPower, usePaper } from '../store/paper';
import { isSection, useWatchlists } from '../store/watchlists';

const money = (v: number) => `${v < 0 ? '-' : ''}$${fmtNum(Math.abs(v))}`;
const signed = (v: number) => `${v >= 0 ? '+' : '-'}$${fmtNum(Math.abs(v))}`;
const shares = (q: number) => fmtNum(q, q % 1 ? 4 : 0);
/** Options and other multi-unit contracts don't belong in a basket. */
const basketable = (s: string) => /^[A-Z0-9.^=-]{1,12}$/.test(s) && !/\d{6}[CP]\d{8}$/.test(s);

function usePrices(symbols: string[]): Prices {
  useSubscribe(symbols);
  const quotes = useQuoteStore((s) => s.quotes);
  const key = symbols.join(',');
  // A REST snapshot first so prices are there before the stream delivers anything.
  useEffect(() => {
    if (!key) return;
    fetchQuotes(key.split(','))
      .then((qs) => useQuoteStore.getState().applyQuotes(qs))
      .catch(() => {});
  }, [key]);
  return useMemo(() => Object.fromEntries(symbols.map((s) => [s, quotes[s]?.price])), [quotes, key]); // eslint-disable-line react-hooks/exhaustive-deps
}

function usePositionQty(): PositionQty {
  const positions = usePaper((s) => s.positions);
  return useMemo(() => Object.fromEntries(Object.values(positions).map((p) => [p.symbol, p.qty])), [positions]);
}

// ------------------------------------------------------------------ Panel

export function BasketsPanel() {
  const baskets = usePaper((s) => s.baskets);
  const [editing, setEditing] = useState<Basket | 'new' | null>(null);
  const [trading, setTrading] = useState<{ id: string; mode: TradeMode } | null>(null);
  const symbols = useMemo(() => [...new Set(baskets.flatMap((b) => [...b.items.map((i) => i.symbol), ...Object.keys(b.holdings)]))], [baskets]);
  const prices = usePrices(symbols);
  const positions = usePositionQty();

  return (
    <div className="pt-2">
      <div className="mb-2 flex items-start gap-3">
        <p className="min-w-0 flex-1 text-xs text-muted">
          A basket is your own ETF: pick stocks, set a weight for each, then buy or sell them all in one go. Rebalance any time to get back to your weights.
        </p>
        <button className="btn-primary h-8 shrink-0 px-2.5" onClick={() => setEditing('new')}>
          <Plus size={15} /> New basket
        </button>
      </div>
      {baskets.length ? (
        <div className="space-y-2">
          {baskets.map((b) => (
            <BasketCard key={b.id} basket={b} prices={prices} positions={positions} onEdit={() => setEditing(b)} onTrade={(mode) => setTrading({ id: b.id, mode })} />
          ))}
        </div>
      ) : (
        <Empty>
          <div className="flex flex-col items-center gap-3">
            <ShoppingBasket size={28} className="text-muted" />
            <div>No baskets yet. Build one from a few symbols or straight from a watchlist.</div>
            <button className="btn-outline" onClick={() => setEditing('new')}>
              <Plus size={15} /> Create a basket
            </button>
          </div>
        </Empty>
      )}
      {editing && <BasketEditor basket={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={(id, buy) => buy && setTrading({ id, mode: 'buy' })} />}
      {trading && <BasketTrade id={trading.id} initialMode={trading.mode} onClose={() => setTrading(null)} />}
    </div>
  );
}

function BasketCard({ basket: b, prices, positions, onEdit, onTrade }: { basket: Basket; prices: Prices; positions: PositionQty; onEdit: () => void; onTrade: (m: TradeMode) => void }) {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const menu = useMenu();
  const quotes = useQuoteStore((s) => s.quotes);
  const del = usePaper((s) => s.deleteBasket);
  const { value, cost, unrealized } = basketValue(b, prices, positions);
  const invested = value > 0;
  // The basket's own move today, like an ETF's daily change: holdings weighted by value. (A dollar figure would
  // count the whole day's move on shares bought minutes ago.)
  const rowPrice = (s: string) => {
    const h = b.holdings[s];
    return prices[s] ?? (h?.qty ? h.cost / h.qty : 0);
  };
  const dayPct = value > 0 ? Object.keys(b.holdings).reduce((a, s) => a + heldQty(b, s, positions) * rowPrice(s) * (quotes[s]?.changePercent ?? 0), 0) / value : 0;
  const rows = [...new Set([...b.items.map((i) => i.symbol), ...Object.keys(b.holdings)])];
  const target = new Map(b.items.map((i) => [i.symbol, i.weight]));
  const drift = invested ? Math.max(...rows.map((s) => Math.abs(((heldQty(b, s, positions) * rowPrice(s)) / value) * 100 - (target.get(s) ?? 0)))) : 0;

  return (
    <div className="rounded-lg border border-line">
      <div className="flex items-start gap-2 p-3">
        <button className="flex min-w-0 flex-1 items-start gap-1.5 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? <ChevronDown size={16} className="mt-0.5 shrink-0 text-muted" /> : <ChevronRight size={16} className="mt-0.5 shrink-0 text-muted" />}
          <span className="min-w-0">
            <span className="block truncate font-semibold">{b.name}</span>
            <span className="block truncate text-xs text-muted">
              {b.items.length} symbol{b.items.length === 1 ? '' : 's'} · {b.items.slice(0, 4).map((i) => displaySymbol(i.symbol)).join(', ')}
              {b.items.length > 4 ? '…' : ''}
            </span>
          </span>
        </button>
        <div className="tabular shrink-0 text-right leading-tight">
          {invested ? (
            <>
              <div className="font-semibold">{money(value)}</div>
              <div className={`text-xs ${changeClass(unrealized)}`}>
                {signed(unrealized)} ({fmtPct(cost ? (unrealized / cost) * 100 : 0)})
              </div>
            </>
          ) : (
            <div className="text-xs text-muted">Not invested</div>
          )}
        </div>
        <button className="icon-btn h-8 w-8 shrink-0" aria-label={`${b.name} options`} onClick={(e) => menu.show(e.currentTarget)}>
          <MoreHorizontal size={17} />
        </button>
      </div>
      {invested && (
        <div className="tabular flex flex-wrap gap-x-4 gap-y-0.5 px-3 pb-2 text-xs text-muted">
          <span>
            Today <span className={changeClass(dayPct)}>{fmtPct(dayPct)}</span>
          </span>
          <span>Cost {money(cost)}</span>
          {b.realized !== 0 && (
            <span>
              Realized <span className={changeClass(b.realized)}>{signed(b.realized)}</span>
            </span>
          )}
          {drift >= 1 && <span className="text-amber-500">Off target by up to {drift.toFixed(1)}%</span>}
        </div>
      )}
      <div className="flex gap-1.5 px-3 pb-3">
        <button className="btn-primary h-8 flex-1 px-2 text-xs sm:flex-none" onClick={() => onTrade('buy')} disabled={!weightsValid(b.items)}>
          Buy
        </button>
        <button className="btn-outline h-8 flex-1 px-2 text-xs sm:flex-none" onClick={() => onTrade('sell')} disabled={!invested}>
          Sell
        </button>
        <button className="btn-outline h-8 flex-1 px-2 text-xs sm:flex-none" onClick={() => onTrade('rebalance')} disabled={!invested || !weightsValid(b.items)}>
          <Scale size={13} /> Rebalance
        </button>
      </div>
      {open && (
        <div className="border-t border-line">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-3 px-3 py-1.5 text-[11px] text-muted sm:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto]">
            <span>Symbol</span>
            <span className="text-right">Target</span>
            <span className="text-right">Actual</span>
            <span className="hidden text-right sm:block">Shares</span>
            <span className="text-right">Value</span>
          </div>
          {rows.map((s) => {
            const q = heldQty(b, s, positions);
            const v = q * rowPrice(s);
            const t = target.get(s);
            const actual = value ? (v / value) * 100 : 0;
            const h = b.holdings[s];
            const pnl = h && h.qty ? v - (h.cost * q) / h.qty : 0;
            return (
              <button
                key={s}
                className="tabular grid w-full grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-3 border-t border-line/60 px-3 py-1.5 text-left text-[13px] hover:bg-hover sm:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto]"
                onClick={() => nav(`/symbol/${encodeURIComponent(s)}`)}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <SymbolLogo symbol={s} size={20} />
                  <span className="truncate font-semibold">{displaySymbol(s)}</span>
                  <span className={`hidden text-xs sm:inline ${changeClass(quotes[s]?.changePercent)}`}>{fmtPct(quotes[s]?.changePercent)}</span>
                </span>
                <span className="text-right text-muted">{t !== undefined ? `${t}%` : 'removed'}</span>
                <span className={`text-right ${invested && Math.abs(actual - (t ?? 0)) >= 1 ? 'text-amber-500' : ''}`}>{invested ? `${actual.toFixed(1)}%` : '—'}</span>
                <span className="hidden text-right sm:block">{q ? shares(q) : '—'}</span>
                <span className="text-right leading-tight">
                  {q ? money(v) : '—'}
                  {q > 0 && <span className={`block text-[11px] ${changeClass(pnl)}`}>{signed(pnl)}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <Menu
        {...menu}
        items={[
          { label: 'Edit basket', icon: <Pencil size={16} />, onClick: onEdit },
          {
            label: 'Delete basket',
            icon: <Trash2 size={16} />,
            danger: true,
            onClick: async () => {
              const msg = invested ? `Delete "${b.name}"? Its shares stay in your account as regular positions.` : `Delete "${b.name}"?`;
              if (await confirmDialog(msg)) del(b.id);
            },
          },
        ]}
      />
    </div>
  );
}

// ------------------------------------------------------------------ Editor

function BasketEditor({ basket, onClose, onSaved }: { basket?: Basket; onClose: () => void; onSaved: (id: string, buyNow: boolean) => void }) {
  const save = usePaper((s) => s.saveBasket);
  const lists = useWatchlists((s) => s.lists);
  const [name, setName] = useState(basket?.name ?? 'My basket');
  const [items, setItems] = useState<BasketItem[]>(basket?.items ?? []);
  const [text, setText] = useState<Record<string, string>>({});
  const prices = usePrices(items.map((i) => i.symbol));
  const quotes = useQuoteStore((s) => s.quotes);
  const total = weightTotal(items);
  const ok = weightsValid(items) && name.trim().length > 0;
  const held = basket ? Object.keys(basket.holdings) : [];

  const setAll = (next: BasketItem[]) => {
    setItems(next);
    setText({});
  };
  const add = (sym: string) => {
    if (!basketable(sym)) return toast('Options can’t go in a basket', displaySymbol(sym), 'error');
    if (items.some((i) => i.symbol === sym)) return;
    // A new symbol joins at an equal share; the rest keep their proportions.
    const rest = normalizeWeights(items).map((i) => ({ ...i, weight: i.weight * items.length }));
    setAll(normalizeWeights([...rest, { symbol: sym, weight: 100 }]));
  };
  const fromList = (id: string) => {
    const l = lists.find((x) => x.id === id);
    if (!l) return;
    const syms = [...new Set(l.items.filter((i) => !isSection(i) && basketable(i) && !i.startsWith('^') && !i.includes('=')))].slice(0, 50);
    if (!syms.length) return toast('No stocks or ETFs in that list', l.name, 'error');
    setAll(equalWeights(syms));
    if (!basket) setName(l.name);
  };
  const byCap = async () => {
    const syms = items.map((i) => i.symbol);
    const qs = await fetchQuotes(syms).catch(() => []);
    const cap = Object.fromEntries(qs.map((q) => [q.symbol, q.marketCap ?? q.netAssets]));
    setText({});
    setItems((cur) => weightsBy(cur.map((i) => i.symbol), (s) => cap[s] ?? quotes[s]?.marketCap ?? quotes[s]?.netAssets));
  };

  return (
    <Modal
      open
      onClose={onClose}
      width={560}
      full
      title={basket ? 'Edit basket' : 'New basket'}
      footer={
        <>
          <button className="btn mr-auto" onClick={onClose}>
            Cancel
          </button>
          {!basket && (
            <button
              className="btn-outline"
              disabled={!ok}
              onClick={() => {
                onSaved(save({ name: name.trim(), items }), false);
                onClose();
              }}
            >
              Save
            </button>
          )}
          <button
            className="btn-primary"
            disabled={!ok}
            onClick={() => {
              const id = save({ id: basket?.id, name: name.trim(), items });
              onSaved(id, !basket);
              onClose();
            }}
          >
            {basket ? 'Save' : 'Save & buy'}
          </button>
        </>
      }
    >
      <div className="space-y-4 p-4">
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted">Name</span>
          <input className="input w-full" value={name} maxLength={50} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="flex-1 text-xs font-semibold uppercase tracking-wide text-muted">Symbols & weights</span>
            <select className="input h-8 w-auto max-w-[45%] text-xs" value="" onChange={(e) => fromList(e.target.value)}>
              <option value="">From watchlist…</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          {items.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              <button className="chip" onClick={() => setAll(equalWeights(items.map((i) => i.symbol)))}>
                Equal weight
              </button>
              <button className="chip" onClick={byCap}>
                By market cap
              </button>
              {!weightsValid(items) && total > 0 && (
                <button className="chip" onClick={() => setAll(normalizeWeights(items))}>
                  Scale to 100%
                </button>
              )}
            </div>
          )}
          <div className="divide-y divide-line/60 rounded-md border border-line">
            {items.map((it) => (
              <div key={it.symbol} className="flex items-center gap-2 px-2.5 py-1.5">
                <SymbolLogo symbol={it.symbol} size={24} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{displaySymbol(it.symbol)}</div>
                  <div className="truncate text-[11px] text-muted">
                    {prices[it.symbol] ? fmtPrice(prices[it.symbol], quotes[it.symbol]?.priceHint) : '…'} {quotes[it.symbol]?.shortName ?? quotes[it.symbol]?.name ?? ''}
                  </div>
                </div>
                <div className="relative">
                  <input
                    className="input h-8 w-[84px] pr-6 text-right tabular"
                    inputMode="decimal"
                    aria-label={`${it.symbol} weight`}
                    value={text[it.symbol] ?? String(it.weight)}
                    onChange={(e) => {
                      const v = e.target.value;
                      setText((t) => ({ ...t, [it.symbol]: v }));
                      const n = Number(v);
                      setItems((xs) => xs.map((x) => (x.symbol === it.symbol ? { ...x, weight: Number.isFinite(n) ? n : 0 } : x)));
                    }}
                  />
                  <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted">%</span>
                </div>
                <button className="icon-btn h-8 w-8" aria-label={`Remove ${it.symbol}`} onClick={() => setItems((xs) => xs.filter((x) => x.symbol !== it.symbol))}>
                  <X size={15} />
                </button>
              </div>
            ))}
            <button className="flex w-full items-center gap-2 px-3 py-2.5 text-sm text-accent hover:bg-hover" onClick={() => openSymbolSearch({ title: 'Add to basket', onSelect: add })}>
              <Plus size={15} /> Add symbol
            </button>
          </div>
          <div className={`flex items-center justify-between text-sm ${items.length && !weightsValid(items) ? 'text-down' : 'text-muted'}`}>
            <span>{items.length && !weightsValid(items) ? (items.some((i) => !(i.weight > 0)) ? 'Every weight must be above 0%' : 'Weights must add up to 100%') : `${items.length} symbol${items.length === 1 ? '' : 's'}`}</span>
            <span className="tabular font-semibold">Total {Math.round(total * 100) / 100}%</span>
          </div>
          {basket && held.some((s) => !items.some((i) => i.symbol === s)) && (
            <p className="text-xs text-muted">Symbols you remove that the basket still holds are sold the next time you rebalance.</p>
          )}
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Trade

type TradeMode = 'buy' | 'sell' | 'rebalance';

function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: [T, ReactNode][]; onChange: (v: T) => void }) {
  return (
    <span className="flex flex-wrap gap-1">
      {options.map(([v, label]) => (
        <button key={String(v)} type="button" className={`chip !px-2.5 ${value === v ? 'active' : ''}`} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </span>
  );
}

function BasketTrade({ id, initialMode, onClose }: { id: string; initialMode: TradeMode; onClose: () => void }) {
  const paper = usePaper();
  const b = paper.baskets.find((x) => x.id === id);
  const [mode, setMode] = useState<TradeMode>(initialMode);
  const [amountText, setAmountText] = useState('1000');
  const [fraction, setFraction] = useState(1);
  const [fractional, setFractional] = useState(true);
  const [busy, setBusy] = useState(false);
  const symbols = useMemo(() => (b ? [...new Set([...b.items.map((i) => i.symbol), ...Object.keys(b.holdings)])] : []), [b]);
  const prices = usePrices(symbols);
  const positions = usePositionQty();
  if (!b) return null;

  const amount = Number(amountText.replace(/[$,\s]/g, '')) || 0;
  const { value } = basketValue(b, prices, positions);
  const plan =
    mode === 'buy'
      ? planBuy(b, amount, prices, fractional)
      : { legs: mode === 'sell' ? planSell(b, fraction, prices, positions, fractional) : planRebalance(b, prices, positions, fractional), skipped: [] };
  const buys = plan.legs.filter((l) => l.side === 'buy').reduce((a, l) => a + l.value, 0);
  const sells = plan.legs.filter((l) => l.side === 'sell').reduce((a, l) => a + l.value, 0);
  const estComm = paper.commission * plan.legs.length;
  const cashAfter = paper.cash - buys + sells - estComm;
  const bp = buyingPower(paper);
  const short = buys - sells + estComm > bp + 0.01;
  const missing = symbols.filter((s) => !prices[s]);
  const loadingPrices = missing.length > 0 && missing.length === symbols.length;

  const submit = async () => {
    setBusy(true);
    // Fetch fresh prices, then recompute leg quantities against them before executing.
    await fetchQuotes(symbols)
      .then((qs) => useQuoteStore.getState().applyQuotes(qs))
      .catch(() => {});
    const freshQuotes = useQuoteStore.getState().quotes;
    const freshPrices: Record<string, number | undefined> = { ...prices };
    for (const s of symbols) if (freshQuotes[s]?.price) freshPrices[s] = freshQuotes[s].price;
    const curPaper = usePaper.getState();
    const freshPos: Record<string, number> = {};
    for (const [s, p] of Object.entries(curPaper.positions)) freshPos[s] = p.qty;
    const freshLegs =
      mode === 'buy'
        ? planBuy(b, amount, freshPrices, fractional).legs
        : mode === 'sell'
          ? planSell(b, fraction, freshPrices, freshPos, fractional)
          : planRebalance(b, freshPrices, freshPos, fractional);
    const r = curPaper.tradeBasket(id, freshLegs);
    setBusy(false);
    const verb = mode === 'buy' ? 'bought' : mode === 'sell' ? 'sold' : 'rebalanced';
    if (!r.filled && !r.rejected.length) toast('No orders placed', 'Nothing met the trade rules at current prices.');
    else if (!r.rejected.length) toast(`${b.name} ${verb}`, `${r.filled} order${r.filled === 1 ? '' : 's'} filled${r.spent ? ` · spent ${money(r.spent)}` : ''}${r.received ? ` · received ${money(r.received)}` : ''}`, 'success', 6000);
    else
      toast(
        r.filled ? `${b.name} partly ${verb}` : `${b.name} not ${verb}`,
        `${r.filled} filled, ${r.rejected.length} rejected: ${r.rejected.map((x) => `${displaySymbol(x.symbol)} (${x.reason})`).join(', ')}`,
        'error',
        9000,
      );
    onClose();
  };

  const label = mode === 'buy' ? `Buy ${money(buys)}` : mode === 'sell' ? `Sell ${money(sells)}` : `Place ${plan.legs.length} order${plan.legs.length === 1 ? '' : 's'}`;

  return (
    <Modal
      open
      onClose={onClose}
      width={560}
      full
      title={b.name}
      footer={
        <>
          <button className="btn mr-auto" onClick={onClose}>
            Cancel
          </button>
          <button className={mode === 'sell' ? 'btn-outline !border-down !text-down' : 'btn-primary'} disabled={!plan.legs.length || short || busy} onClick={submit}>
            {busy && <Loader2 size={15} className="animate-spin" />}
            {label}
          </button>
        </>
      }
    >
      <div className="space-y-4 p-4">
        <Seg
          value={mode}
          options={[
            ['buy', 'Buy'],
            ['sell', 'Sell'],
            ['rebalance', 'Rebalance'],
          ]}
          onChange={setMode}
        />
        {mode === 'buy' && (
          <div className="space-y-2">
            <label className="block text-xs font-semibold uppercase tracking-wide text-muted">Amount to invest</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">$</span>
              <input className="input h-10 w-full pl-6 text-lg tabular" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} aria-label="Amount to invest" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[1000, 5000, 10000, 25000].map((v) => (
                <button key={v} className={`chip ${amount === v ? 'active' : ''}`} onClick={() => setAmountText(String(v))}>
                  ${fmtNum(v, 0)}
                </button>
              ))}
              <button className="chip" onClick={() => setAmountText(String(Math.floor(Math.max(0, paper.cash))))}>
                All cash
              </button>
            </div>
          </div>
        )}
        {mode === 'sell' && (
          <div className="space-y-2">
            <label className="block text-xs font-semibold uppercase tracking-wide text-muted">How much to sell · worth {money(value)}</label>
            <Seg
              value={fraction}
              options={[
                [0.25, '25%'],
                [0.5, '50%'],
                [0.75, '75%'],
                [1, 'Everything'],
              ]}
              onChange={setFraction}
            />
          </div>
        )}
        {mode === 'rebalance' && <p className="text-sm text-muted">Sells what’s above its target weight and buys what’s below, so the basket matches your weights again. Moves under 0.25% are skipped.</p>}
        <div className="flex items-center justify-between gap-3 text-sm">
          <span>
            Fractional shares
            <span className="block text-xs text-muted">Off: whole shares only, so some cash is left over</span>
          </span>
          <Toggle checked={fractional} onChange={setFractional} />
        </div>

        <div className="rounded-md border border-line">
          <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-x-3 border-b border-line px-3 py-1.5 text-[11px] text-muted">
            <span>Order</span>
            <span />
            <span className="text-right">Shares</span>
            <span className="w-20 text-right">Est. value</span>
          </div>
          {loadingPrices ? (
            <div className="flex items-center justify-center gap-2 p-4 text-sm text-muted">
              <Loader2 size={14} className="animate-spin" /> Getting prices…
            </div>
          ) : plan.legs.length ? (
            plan.legs.map((l: Leg) => (
              <div key={l.symbol + l.side} className="tabular grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 border-b border-line/50 px-3 py-1.5 text-[13px] last:border-0">
                <span className={`w-9 text-xs font-semibold ${l.side === 'buy' ? 'text-accent' : 'text-down'}`}>{l.side.toUpperCase()}</span>
                <span className="truncate">
                  <span className="font-semibold">{displaySymbol(l.symbol)}</span> <span className="text-xs text-muted">@ {fmtPrice(l.price)}</span>
                </span>
                <span className="text-right">{shares(l.qty)}</span>
                <span className="w-20 text-right">{money(l.value)}</span>
              </div>
            ))
          ) : (
            <div className="p-4 text-center text-sm text-muted">
              {mode === 'rebalance' ? 'Already on target. Nothing to do.' : mode === 'buy' ? 'Enter an amount to see the orders.' : 'Nothing to sell.'}
            </div>
          )}
          {plan.skipped.length > 0 && (
            <div className="border-t border-line px-3 py-1.5 text-xs text-muted">
              Skipped: {plan.skipped.map((s) => `${displaySymbol(s.symbol)} (${s.reason.toLowerCase()})`).join(', ')}
            </div>
          )}
        </div>

        <div className="tabular space-y-1 text-sm">
          {buys > 0 && (
            <div className="flex justify-between">
              <span className="text-muted">Buying</span>
              <span>{money(buys)}</span>
            </div>
          )}
          {sells > 0 && (
            <div className="flex justify-between">
              <span className="text-muted">Selling</span>
              <span>{money(sells)}</span>
            </div>
          )}
          {estComm > 0 && (
            <div className="flex justify-between">
              <span className="text-muted">Commission ({plan.legs.length} orders)</span>
              <span>{money(estComm)}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-muted">Cash after (est.)</span>
            <span className={cashAfter < 0 ? 'text-amber-500' : ''}>{money(cashAfter)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">Buying power</span>
            <span>{money(bp)}</span>
          </div>
          {short && <div className="text-down">Not enough buying power for this order.</div>}
          {!short && cashAfter < 0 && <div className="text-xs text-amber-500">This uses margin: your cash goes below zero.</div>}
          <p className="pt-1 text-xs text-muted">Each symbol is a separate market order at the live price. Fills can differ a little from these estimates.</p>
        </div>
      </div>
    </Modal>
  );
}
