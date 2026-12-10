import { useNavigate } from 'react-router-dom';
import { BarChart3, Bell, CandlestickChart, Check, ExternalLink, Minus, Plus, Star } from 'lucide-react';
import type { EnrichedContract } from '../../../shared/options';
import { isNum } from '../../lib/format';
import { Menu, toast, useMenu } from '../ui';
import { useActiveList, useWatchlists } from '../../store/watchlists';
import { useOptions } from '../../store/options';
import { openAlertDialog } from '../AlertDialog';

/** Option premiums: two decimals (cents), no extra precision for sub-$1 prices. */
export const optPx = (v?: number) => (isNum(v) ? v.toFixed(2) : '—');
export const fmtIv = (v?: number) => (isNum(v) ? `${(v * 100).toFixed(1)}%` : '—');
export const fmtUsd = (v: number | undefined, digits = 0) =>
  !isNum(v)
    ? '—'
    : v === Infinity
      ? 'Unlimited'
      : v === -Infinity
        ? 'Unlimited'
        : `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
export const fmtSigned = (v: number | undefined, digits = 2) => (!isNum(v) ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}`);

/** Add an option to the strategy builder draft for its underlying. */
export function addContractLeg(underlying: string, c: EnrichedContract, side: 1 | -1) {
  const price = side === 1 ? (c.ask && c.ask > 0 ? c.ask : c.mid) : c.bid && c.bid > 0 ? c.bid : c.mid;
  useOptions.getState().addLeg(underlying, {
    kind: c.type,
    qty: side,
    strike: c.strike,
    expiry: c.expiration,
    price: c.mid ?? price ?? 0,
    vol: c.vol,
    symbol: c.symbol,
  });
  toast(`${side === 1 ? 'Bought' : 'Sold'} ${c.type} ${c.strike} in the strategy builder`, undefined, 'success', 2500);
}

/** Context menu for a contract: trade into the builder, open its page or chart, watchlist, alert. */
export function useContractMenu(underlying: string, onBuilder?: () => void) {
  const menu = useMenu<EnrichedContract>();
  const nav = useNavigate();
  const list = useActiveList();
  const { addSymbol, removeSymbol } = useWatchlists.getState();
  const c = menu.data;
  const inList = c ? list.items.includes(c.symbol) : false;
  const element = (
    <Menu
      {...menu}
      title={c ? `${c.type === 'call' ? 'Call' : 'Put'} ${c.strike}` : undefined}
      items={
        c
          ? [
              {
                label: `Buy at ${optPx(c.ask || c.mid)}`,
                icon: <Plus size={15} />,
                onClick: () => {
                  addContractLeg(underlying, c, 1);
                  onBuilder?.();
                },
              },
              {
                label: `Sell at ${optPx(c.bid || c.mid)}`,
                icon: <Minus size={15} />,
                onClick: () => {
                  addContractLeg(underlying, c, -1);
                  onBuilder?.();
                },
              },
              { divider: true },
              { label: 'Contract details', icon: <BarChart3 size={15} />, onClick: () => nav(`/symbol/${encodeURIComponent(c.symbol)}`) },
              { label: 'Open in Supercharts', icon: <CandlestickChart size={15} />, onClick: () => nav(`/chart/${encodeURIComponent(c.symbol)}`) },
              {
                label: inList ? `Remove from ${list.name}` : `Add to ${list.name}`,
                icon: inList ? <Check size={15} /> : <Star size={15} />,
                onClick: () => {
                  if (inList) removeSymbol(c.symbol);
                  else {
                    addSymbol(c.symbol);
                    toast(`Added to ${list.name}`, undefined, 'success', 2500);
                  }
                },
              },
              { label: 'Create alert', icon: <Bell size={15} />, onClick: () => openAlertDialog({ symbol: c.symbol, price: c.mid }) },
              { label: 'View on Yahoo Finance', icon: <ExternalLink size={15} />, onClick: () => window.open(`https://finance.yahoo.com/quote/${encodeURIComponent(c.symbol)}`, '_blank') },
            ]
          : []
      }
    />
  );
  return { show: menu.show, element };
}
