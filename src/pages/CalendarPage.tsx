import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { fetchCalendar } from '../lib/api';
import { useAsync, useIsMobile, useLocalState } from '../hooks/common';
import { changeClass, fmtCompact, fmtNum, fmtPct, fmtPrice, isNum } from '../lib/format';
import { SymbolLogo } from '../components/SymbolLogo';
import { Tabs, Toggle, Empty } from '../components/ui';
import { PageHeader } from '../components/PageHeader';
import { useWatchlists, isSection } from '../store/watchlists';

type Cal = 'earnings' | 'economic' | 'ipo' | 'splits';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const localIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function weekStart(d: Date) {
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x;
}

/** Earnings timing: before open, after close, or not announced yet. */
function earnTime(r: Record<string, unknown>, withDate = false) {
  const t = r.startdatetimetype;
  const label = t === 'BMO' ? '☀ Before open' : t === 'AMC' ? '☾ After close' : 'Time TBD';
  if (!withDate) return label;
  const d = new Date(String(r.startdatetime)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `${d} · ${label}`;
}

const FLAG: Record<string, string> = { US: '🇺🇸', GB: '🇬🇧', EU: '🇪🇺', DE: '🇩🇪', FR: '🇫🇷', JP: '🇯🇵', CN: '🇨🇳', CA: '🇨🇦', AU: '🇦🇺', IT: '🇮🇹', ES: '🇪🇸', CH: '🇨🇭', IN: '🇮🇳', BR: '🇧🇷', KR: '🇰🇷', NZ: '🇳🇿', MX: '🇲🇽', HK: '🇭🇰', SG: '🇸🇬', ZA: '🇿🇦', SE: '🇸🇪', NO: '🇳🇴' };

export default function CalendarPage() {
  const nav = useNavigate();
  const mobile = useIsMobile();
  const [cal, setCal] = useState<Cal>('earnings');
  const [week, setWeek] = useState(() => weekStart(new Date()));
  const [day, setDay] = useState<string | null>(() => localIso(new Date()));
  const [mine, setMine] = useLocalState('sv-cal-mine', false);
  const [country, setCountry] = useLocalState<string>('sv-cal-country', 'US');
  const todayIso = localIso(new Date());
  const shiftWeek = (deltaDays: number) => {
    const nextWeek = new Date(week.getTime() + deltaDays * 86400000);
    setWeek(nextWeek);
    if (day !== null) {
      const shifted = new Date(Date.parse(day + 'T00:00:00Z') + deltaDays * 86400000);
      setDay(iso(shifted));
    }
  };
  const lists = useWatchlists((s) => s.lists);
  const watch = useMemo(() => new Set(lists.flatMap((l) => l.items.filter((i) => !isSection(i)))), [lists]);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(week);
    d.setUTCDate(d.getUTCDate() + i);
    return d;
  });
  const from = iso(week);
  const to = iso(new Date(week.getTime() + 7 * 86400000));
  const weekLabel = (() => {
    const a = days[0],
      b = days[6];
    const ma = a.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
    const mb = b.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
    return ma === mb ? `${ma} ${b.getUTCFullYear()}` : `${ma} – ${mb} ${b.getUTCFullYear()}`;
  })();
  const thisWeek = iso(weekStart(new Date()));

  const data = useAsync(
    async () => {
      // Page through everything for the week (no arbitrary cap).
      const first = await fetchCalendar(cal, from, to, 0, 250);
      let rows = first.rows;
      for (let off = 250; off < Math.min(first.total, 2000); off += 250) rows = rows.concat((await fetchCalendar(cal, from, to, off, 250)).rows);
      return { ...first, rows };
    },
    [cal, from, to],
    300_000,
  );

  const filtered = useMemo(() => {
    let r = data.data?.rows ?? [];
    if (cal === 'earnings') {
      // Yahoo can list both a call and a release for the same company on the same day; show each once per date.
      const seen = new Set<string>();
      r = r.filter((x) => {
        const k = `${String(x.ticker ?? '')}|${String(x.startdatetime ?? '').slice(0, 10)}`;
        if (!x.ticker || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }
    if (mine && (cal === 'earnings' || cal === 'splits')) r = r.filter((x) => watch.has(String(x.ticker)));
    if (cal === 'economic' && country !== 'ALL') r = r.filter((x) => x.country_code === country);
    return r;
  }, [data.data, mine, watch, cal, country]);

  const rowDate = (x: Record<string, unknown>) =>
    cal === 'economic' ? new Date(String(x.startdatetime)).toLocaleDateString('en-CA') : String(x.startdatetime ?? '').slice(0, 10);

  const rows = useMemo(() => {
    if (!day) return filtered;
    return filtered.filter((x) => rowDate(x) === day);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, day, cal]);

  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const x of filtered) {
      const k = rowDate(x);
      m[k] = (m[k] ?? 0) + 1;
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, cal]);

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Calendars"
        sub={weekLabel}
        back
        right={
          <div className="flex items-center gap-1.5">
            {data.loading && <Loader2 size={15} className="animate-spin text-muted" />}
            {(from !== thisWeek || day !== todayIso) && (
              <button
                className="btn-outline h-7 px-2 text-xs"
                onClick={() => {
                  setWeek(weekStart(new Date()));
                  setDay(todayIso);
                }}
              >
                Today
              </button>
            )}
          </div>
        }
      >
        <Tabs
          className="px-1"
          value={cal}
          onChange={setCal}
          tabs={[
            { id: 'earnings', label: 'Earnings' },
            { id: 'economic', label: 'Economic' },
            { id: 'ipo', label: 'IPOs' },
            { id: 'splits', label: 'Splits' },
          ]}
        />
        <div className="flex items-center gap-1 px-1 py-1.5">
          <button className="icon-btn" title="Previous week" aria-label="Previous week" onClick={() => shiftWeek(-7)}>
            <ChevronLeft size={18} />
          </button>
          <div className="no-scrollbar flex flex-1 gap-1 overflow-x-auto">
            <button className={`chip ${day === null ? 'active' : ''}`} onClick={() => setDay(null)}>
              Week
            </button>
            {days.map((d) => {
              const k = iso(d);
              return (
                <button key={k} className={`chip flex-col !h-auto !px-2.5 py-0.5 ${day === k ? 'active' : ''} ${k === todayIso && day !== k ? 'border-accent/60' : ''}`} onClick={() => setDay(k)}>
                  <span className="text-[10px] uppercase">{d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}</span>
                  <span className="font-semibold">{d.getUTCDate()}</span>
                  {counts[k] ? <span className="text-[9px] text-muted">{counts[k]}</span> : null}
                </button>
              );
            })}
          </div>
          <button className="icon-btn" title="Next week" aria-label="Next week" onClick={() => shiftWeek(7)}>
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="flex items-center gap-3 px-3 pb-1.5 text-sm">
          {cal === 'economic' ? (
            <select className="input h-7 text-xs" value={country} onChange={(e) => setCountry(e.target.value)}>
              <option value="ALL">All countries</option>
              {Object.keys(FLAG).map((c) => (
                <option key={c} value={c}>
                  {FLAG[c]} {c}
                </option>
              ))}
            </select>
          ) : cal === 'ipo' ? (
            <span className="text-xs text-muted">Upcoming & recent IPOs</span>
          ) : (
            <div className="w-56">
              <Toggle label="My watchlists only" checked={mine} onChange={setMine} />
            </div>
          )}
          <span className="ml-auto text-xs text-muted">{rows.length} events</span>
        </div>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-auto">
        {data.error && !rows.length && !data.loading ? (
          <Empty>
            <div className="flex flex-col items-center gap-2">
              <span>Could not load calendar: {data.error}</span>
              <button className="btn-outline h-8 text-xs" onClick={data.refresh}>
                Retry
              </button>
            </div>
          </Empty>
        ) : (
          !rows.length && !data.loading && <Empty>No events for this selection.</Empty>
        )}
        {cal === 'earnings' && mobile && (
          <div>
            {rows.map((r, i) => (
              <button key={i} className="flex w-full items-center gap-2.5 border-b border-line px-3 py-2 text-left active:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(String(r.ticker))}`)}>
                <SymbolLogo symbol={String(r.ticker)} size={28} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-[14px] font-semibold">{String(r.ticker)}</span>
                    <span className="truncate text-[11px] text-muted">{earnTime(r, day === null)}</span>
                  </div>
                  <div className="truncate text-xs text-muted">
                    {String(r.companyshortname ?? '')}
                    {isNum(r.intradaymarketcap) ? ` · ${fmtCompact(r.intradaymarketcap as number)}` : ''}
                  </div>
                </div>
                <div className="tabular shrink-0 text-right text-[12px] leading-tight">
                  <div>
                    <span className="text-muted">Est </span>
                    {fmtNum(r.epsestimate as number)}
                  </div>
                  {isNum(r.epsactual) ? (
                    <div>
                      <span className="text-muted">Act </span>
                      <span className="font-semibold">{fmtNum(r.epsactual as number)}</span>
                      {isNum(r.epssurprisepct) && <span className={`ml-1 ${changeClass(r.epssurprisepct as number)}`}>{fmtPct(r.epssurprisepct as number, 1)}</span>}
                    </div>
                  ) : (
                    <div className="text-muted">Not reported</div>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
        {cal === 'earnings' && !mobile && (
          <table className="w-full min-w-[640px] text-[13px]">
            <thead className="sticky top-0 bg-panel text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-3 py-2 text-left font-medium">Company</th>
                <th className="px-2 text-left font-medium">Time</th>
                <th className="px-2 text-right font-medium">EPS est.</th>
                <th className="px-2 text-right font-medium">Reported</th>
                <th className="px-2 text-right font-medium">Surprise</th>
                <th className="px-3 text-right font-medium">Mkt cap</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="cursor-pointer border-b border-line hover:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(String(r.ticker))}`)}>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <SymbolLogo symbol={String(r.ticker)} size={22} />
                      <div className="min-w-0">
                        <div className="font-semibold">{r.ticker}</div>
                        <div className="max-w-[220px] truncate text-xs text-muted">{r.companyshortname}</div>
                      </div>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-2 text-xs">{earnTime(r, day === null)}</td>
                  <td className="tabular px-2 text-right">{fmtNum(r.epsestimate as number)}</td>
                  <td className="tabular px-2 text-right">{fmtNum(r.epsactual as number)}</td>
                  <td className={`tabular px-2 text-right ${changeClass(r.epssurprisepct as number)}`}>{isNum(r.epssurprisepct) ? fmtPct(r.epssurprisepct as number) : '—'}</td>
                  <td className="tabular px-3 text-right">{fmtCompact(r.intradaymarketcap as number)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {cal === 'economic' && mobile && (
          <div>
            {rows.map((r, i) => (
              <div key={i} className="flex items-center gap-2.5 border-b border-line px-3 py-2">
                <div className="w-14 shrink-0 text-[11px] leading-tight text-muted">
                  {new Date(String(r.startdatetime)).toLocaleString('en-US', { weekday: 'short' })}
                  <br />
                  {new Date(String(r.startdatetime)).toLocaleString('en-US', { hour: 'numeric', minute: '2-digit' })}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="line-clamp-2 text-[13px] leading-snug">
                    <span className="mr-1">{FLAG[String(r.country_code)] ?? r.country_code}</span>
                    {String(r.econ_release ?? '')}
                  </div>
                  <div className="text-[11px] text-muted">{String(r.period ?? '')}</div>
                </div>
                <div className="tabular shrink-0 text-right text-[11px] leading-tight text-muted">
                  <div>
                    Act <span className="text-[13px] font-semibold text-fg">{String(r.after_release_actual ?? '—')}</span>
                  </div>
                  <div>
                    Fcst {String(r.consensus_estimate ?? '—')} · Prior {String(r.prior_release_actual ?? '—')}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        {cal === 'economic' && !mobile && (
          <table className="w-full min-w-[600px] text-[13px]">
            <thead className="sticky top-0 bg-panel text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-3 py-2 text-left font-medium">Time</th>
                <th className="px-2 text-left font-medium">Event</th>
                <th className="px-2 text-right font-medium">Actual</th>
                <th className="px-2 text-right font-medium">Forecast</th>
                <th className="px-3 text-right font-medium">Prior</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-b border-line">
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-muted">
                    {new Date(String(r.startdatetime)).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
                  </td>
                  <td className="px-2">
                    <span className="mr-1.5">{FLAG[String(r.country_code)] ?? r.country_code}</span>
                    {r.econ_release} <span className="text-xs text-muted">{r.period}</span>
                  </td>
                  <td className="tabular px-2 text-right font-semibold">{r.after_release_actual ?? '—'}</td>
                  <td className="tabular px-2 text-right">{r.consensus_estimate ?? '—'}</td>
                  <td className="tabular px-3 text-right text-muted">{r.prior_release_actual ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {cal === 'ipo' && mobile && (
          <div>
            {rows.map((r, i) => (
              <button key={i} className="flex w-full items-center gap-2.5 border-b border-line px-3 py-2 text-left active:bg-hover" onClick={() => r.ticker && nav(`/symbol/${encodeURIComponent(String(r.ticker))}`)}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-[14px] font-semibold">{String(r.ticker ?? '—')}</span>
                    <span className="text-[11px] text-muted">
                      {String(r.exchange_short_name ?? '')} · {String(r.startdatetime ?? '').slice(5, 10)}
                    </span>
                  </div>
                  <div className="truncate text-xs text-muted">{String(r.companyshortname ?? '')}</div>
                </div>
                <div className="tabular shrink-0 text-right text-[12px] leading-tight">
                  <div>{isNum(r.offerprice) ? fmtPrice(r.offerprice as number) : isNum(r.pricefrom) ? `${fmtPrice(r.pricefrom as number)}–${fmtPrice(r.priceto as number)}` : '—'}</div>
                  <div className="text-muted">{String(r.dealtype ?? '')}</div>
                </div>
              </button>
            ))}
          </div>
        )}
        {cal === 'ipo' && !mobile && (
          <table className="w-full min-w-[600px] text-[13px]">
            <thead className="sticky top-0 bg-panel text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-3 py-2 text-left font-medium">Company</th>
                <th className="px-2 text-left font-medium">Exchange</th>
                <th className="px-2 text-left font-medium">Date</th>
                <th className="px-2 text-right font-medium">Price range</th>
                <th className="px-2 text-right font-medium">Shares</th>
                <th className="px-3 text-left font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="cursor-pointer border-b border-line hover:bg-hover" onClick={() => r.ticker && nav(`/symbol/${encodeURIComponent(String(r.ticker))}`)}>
                  <td className="px-3 py-2">
                    <div className="font-semibold">{r.ticker}</div>
                    <div className="max-w-[240px] truncate text-xs text-muted">{r.companyshortname}</div>
                  </td>
                  <td className="px-2">{r.exchange_short_name}</td>
                  <td className="px-2 text-xs">{String(r.startdatetime ?? '').slice(0, 10)}</td>
                  <td className="tabular px-2 text-right">{isNum(r.offerprice) ? fmtPrice(r.offerprice as number) : isNum(r.pricefrom) ? `${fmtPrice(r.pricefrom as number)}–${fmtPrice(r.priceto as number)}` : '—'}</td>
                  <td className="tabular px-2 text-right">{fmtCompact(r.shares as number)}</td>
                  <td className="px-3 text-xs">{r.dealtype}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {cal === 'splits' && (
          <table className="w-full text-[13px] md:min-w-[480px]">
            <thead className="sticky top-0 bg-panel text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-3 py-2 text-left font-medium">Company</th>
                <th className="px-2 text-left font-medium">Date</th>
                <th className="px-3 text-right font-medium">Ratio</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="cursor-pointer border-b border-line hover:bg-hover" onClick={() => r.ticker && nav(`/symbol/${encodeURIComponent(String(r.ticker))}`)}>
                  <td className="px-3 py-2">
                    <div className="font-semibold">{r.ticker ?? '—'}</div>
                    <div className="max-w-[240px] truncate text-xs text-muted">{r.companyshortname}</div>
                  </td>
                  <td className="px-2 text-xs">{String(r.startdatetime ?? '').slice(0, 10)}</td>
                  <td className="tabular px-3 text-right">
                    {r.share_worth != null && r.old_share_worth != null ? `${r.share_worth}:${r.old_share_worth}` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
