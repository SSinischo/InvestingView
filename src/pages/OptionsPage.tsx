import { useEffect, useMemo, useRef } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { daysTo, historicalVol, parseOcc } from '../../shared/options';
import { PageHeader } from '../components/PageHeader';
import { SymbolLogo } from '../components/SymbolLogo';
import { openSymbolSearch } from '../components/SymbolSearch';
import { Tabs, confirmDialog, toast } from '../components/ui';
import { OptionChainView } from '../components/options/OptionChain';
import { StrategyBuilder, decodeLegs } from '../components/options/StrategyBuilder';
import { VolatilityTab, ivAtDays } from '../components/options/VolatilityTab';
import { OpenInterestTab } from '../components/options/OpenInterestTab';
import { OptionScreener } from '../components/options/OptionScreener';
import { useEnv, useOverview } from '../components/options/data';
import { fmtIv } from '../components/options/common';
import { useAsync } from '../hooks/common';
import { fetchHistory } from '../lib/api';
import { useQuote } from '../lib/stream';
import { changeClass, displaySymbol, fmtCompact, fmtPct, fmtPrice, isNum } from '../lib/format';
import { symbolName } from '../lib/symbols';
import { useOptions } from '../store/options';

const LAST_KEY = 'sv-options-symbol';
type Tab = 'chain' | 'builder' | 'volatility' | 'oi' | 'screener';
const TABS: { id: Tab; label: string }[] = [
  { id: 'chain', label: 'Chain' },
  { id: 'builder', label: 'Strategy builder' },
  { id: 'volatility', label: 'Volatility' },
  { id: 'oi', label: 'Open interest' },
  { id: 'screener', label: 'Screener' },
];

export default function OptionsPage() {
  const params = useParams();
  if (!params.symbol) {
    let saved = '';
    try {
      saved = (localStorage.getItem(LAST_KEY) ?? '').trim();
    } catch {
      /* ignore */
    }
    return <Navigate to={`/options/${encodeURIComponent(saved || 'SPY')}`} replace />;
  }
  const sym = decodeURIComponent(params.symbol).toUpperCase();
  return <OptionsFor key={sym} symbol={sym} />;
}

function OptionsFor({ symbol }: { symbol: string }) {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = (TABS.some((t) => t.id === sp.get('tab')) ? sp.get('tab') : 'chain') as Tab;
  const setTab = (t: Tab) =>
    setSp(
      (cur) => {
        const n = new URLSearchParams(cur);
        if (t === 'chain') n.delete('tab');
        else n.set('tab', t);
        n.delete('exp');
        return n;
      },
      { replace: true },
    );
  const q = useQuote(symbol);
  const ov = useOverview(symbol);
  const env = useEnv(symbol, ov.data);
  const hist = useAsync(() => fetchHistory({ symbol, interval: '1d', period1: Math.floor(Date.now() / 1000) - 3 * 366 * 86400 }), [symbol]);
  const closes = useMemo(() => hist.data?.c ?? [], [hist.data]);
  const times = useMemo(() => hist.data?.t ?? [], [hist.data]);

  useEffect(() => {
    try {
      localStorage.setItem(LAST_KEY, symbol);
    } catch {
      /* ignore */
    }
    document.title = `${displaySymbol(symbol)} options | StonksView`;
    return () => {
      document.title = 'StonksView';
    };
  }, [symbol]);

  // Shared strategy links: ?tab=builder&s=<legs>
  const shared = sp.get('s');
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!shared || handled.current === shared) return;
    handled.current = shared;
    const legs = decodeLegs(shared);
    (async () => {
      if (legs?.length) {
        const cur = useOptions.getState().drafts[symbol];
        if (!cur?.length || (await confirmDialog('Replace your current strategy with the shared one?'))) {
          useOptions.getState().setDraft(symbol, legs);
          toast('Strategy loaded', `${legs.length} leg${legs.length === 1 ? '' : 's'}`, 'success');
        }
      }
      setSp(
        (c) => {
          const n = new URLSearchParams(c);
          n.delete('s');
          n.set('tab', 'builder');
          return n;
        },
        { replace: true },
      );
    })();
  }, [shared]); // eslint-disable-line react-hooks/exhaustive-deps

  const exps = ov.data?.expirations ?? [];
  const next = exps.find((e) => daysTo(e.expiration) >= 1) ?? exps[0];
  const totals = exps.reduce((a, e) => ({ c: a.c + e.callOI, p: a.p + e.putOI, cv: a.cv + e.callVolume, pv: a.pv + e.putVolume }), { c: 0, p: 0, cv: 0, pv: 0 });
  const iv30 = ivAtDays(ov.data, 30);
  const hv30 = historicalVol(closes, 30);
  const price = q?.price ?? ov.data?.underlying?.price;
  const initialExp = Number(sp.get('exp')) || undefined;
  const legCount = useOptions((s) => s.drafts[symbol]?.length ?? 0);

  const stats: [string, string, string?][] = [
    ['IV 30d', fmtIv(iv30), 'At-the-money implied volatility interpolated to 30 days'],
    ['HV 30d', fmtIv(hv30), 'Realized volatility of the last 30 daily closes'],
    ['IV/HV', isNum(iv30) && isNum(hv30) && hv30 > 0 ? (iv30 / hv30).toFixed(2) : '—'],
    ['Exp. move', next && isNum(next.straddle) && price ? `±${((next.straddle / price) * 100).toFixed(1)}% (${daysTo(next.expiration)}d)` : '—', 'At-the-money straddle of the next expiration'],
    ['P/C vol', totals.cv ? (totals.pv / totals.cv).toFixed(2) : '—', 'Put/call volume ratio, all expirations'],
    ['P/C OI', totals.c ? (totals.p / totals.c).toFixed(2) : '—', 'Put/call open-interest ratio, all expirations'],
    ['Max pain', next && isNum(next.maxPain) ? fmtPrice(next.maxPain, 2) : '—', 'Max pain of the next expiration'],
    ['Open interest', fmtCompact(totals.c + totals.p), 'Contracts open across all expirations'],
  ];

  const pickSymbol = () =>
    openSymbolSearch({
      title: 'Options for…',
      onSelect: (s) => {
        const o = parseOcc(s);
        nav(o ? `/options/${encodeURIComponent(o.underlying)}?exp=${o.expiry}` : `/options/${encodeURIComponent(s)}${tab !== 'chain' ? `?tab=${tab}` : ''}`);
      },
    });

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        back
        title={
          <button className="flex max-w-full items-center gap-2 text-left" onClick={pickSymbol} title="Change underlying">
            <SymbolLogo symbol={symbol} size={24} />
            <span className="truncate">{displaySymbol(symbol)} options</span>
            <ChevronDown size={16} className="shrink-0 text-muted" />
          </button>
        }
        sub={
          <>
            <span className="tabular font-semibold text-fg">{fmtPrice(price, q?.priceHint)}</span>{' '}
            <span className={`tabular ${changeClass(q?.changePercent)}`}>{fmtPct(q?.changePercent)}</span> · {symbolName(symbol) ?? q?.shortName ?? q?.name ?? ''}
          </>
        }
        right={
          <button className="icon-btn h-9 w-9" title={`Open the ${displaySymbol(symbol)} page`} onClick={() => nav(`/symbol/${encodeURIComponent(symbol)}`)}>
            <ExternalLink size={17} />
          </button>
        }
      >
        <div className="no-scrollbar flex gap-4 overflow-x-auto px-3 pb-2 text-[12px]">
          {stats.map(([k, v, t]) => (
            <div key={k} className="shrink-0" title={t}>
              <div className="text-[10.5px] text-muted">{k}</div>
              <div className="tabular font-semibold">{v}</div>
            </div>
          ))}
        </div>
        <Tabs tabs={TABS} value={tab} onChange={setTab} className="px-1" />
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-[1500px] px-2 py-3 md:px-4">
          {ov.error && !exps.length && tab !== 'screener' && tab !== 'chain' ? (
            <div className="py-10 text-center text-sm text-muted">No options data for {displaySymbol(symbol)}. Options are listed for US stocks, ETFs and a few indices.</div>
          ) : tab === 'chain' ? (
            <>
              <OptionChainView symbol={symbol} initialExp={initialExp} />
              {legCount > 0 && (
                <div className="sticky bottom-2 z-10 mt-3 flex items-center gap-3 rounded-lg border border-accent bg-panel/95 px-3 py-2 shadow-lg backdrop-blur">
                  <span className="text-sm">
                    Strategy: <b>{legCount}</b> leg{legCount === 1 ? '' : 's'}
                  </span>
                  <span className="flex-1" />
                  <button className="btn-primary h-8" onClick={() => setTab('builder')}>
                    Analyze in builder →
                  </button>
                </div>
              )}
            </>
          ) : tab === 'builder' ? (
            <StrategyBuilder symbol={symbol} />
          ) : tab === 'volatility' ? (
            <VolatilityTab symbol={symbol} ov={ov.data} closes={closes} times={times} env={env} />
          ) : tab === 'oi' ? (
            <OpenInterestTab symbol={symbol} ov={ov.data} env={env} />
          ) : (
            <OptionScreener symbol={symbol} />
          )}
        </div>
      </div>
    </div>
  );
}
