import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { fetchCalendar } from '../lib/api';
import { useAsync } from '../hooks/common';
import { changeClass, fmtCompact, fmtNum, fmtPct, fmtPrice, isNum } from '../lib/format';
import { SymbolLogo } from '../components/SymbolLogo';
import { Tabs, Toggle, Empty } from '../components/ui';
import { useWatchlists, isSection } from '../store/watchlists';

type Cal = 'earnings' | 'economic' | 'ipo' | 'splits';

const iso = (d: Date) => d.toISOString().slice(0, 10);
function weekStart(d: Date) {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x;
}

const FLAG: Record<string, string> = { US: '🇺🇸', GB: '🇬🇧', EU: '🇪🇺', DE: '🇩🇪', FR: '🇫🇷', JP: '🇯🇵', CN: '🇨🇳', CA: '🇨🇦', AU: '🇦🇺', IT: '🇮🇹', ES: '🇪🇸', CH: '🇨🇭', IN: '🇮🇳', BR: '🇧🇷', KR: '🇰🇷', NZ: '🇳🇿', MX: '🇲🇽', HK: '🇭🇰', SG: '🇸🇬', ZA: '🇿🇦', SE: '🇸🇪', NO: '🇳🇴' };

export default function CalendarPage() {
  const nav = useNavigate();
  const [cal, setCal] = useState<Cal>('earnings');
  const [week, setWeek] = useState(() => weekStart(new Date()));
  const [day, setDay] = useState<string | null>(iso(new Date()));
  const [mine, setMine] = useState(false);
  const [country, setCountry] = useState<string>('US');
  const lists = useWatchlists((s) => s.lists);
  const watch = useMemo(() => new Set(lists.flatMap((l) => l.items.filter((i) => !isSection(i)))), [lists]);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(week);
    d.setUTCDate(d.getUTCDate() + i);
    return d;
  });
  const from = iso(week);
  const to = iso(new Date(week.getTime() + 7 * 86400000));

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

  const rows = useMemo(() => {
    let r = data.data?.rows ?? [];
    if (day) r = r.filter((x) => String(x.startdatetime ?? '').slice(0, 10) === day || (cal === 'economic' && new Date(String(x.startdatetime)).toLocaleDateString('en-CA') === day));
    if (mine && (cal === 'earnings' || cal === 'splits' || cal === 'ipo')) r = r.filter((x) => watch.has(String(x.ticker)));
    if (cal === 'economic' && country !== 'ALL') r = r.filter((x) => x.country_code === country);
    return r;
  }, [data.data, day, mine, watch, cal, country]);

  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const x of data.data?.rows ?? []) {
      const k = String(x.startdatetime ?? '').slice(0, 10);
      m[k] = (m[k] ?? 0) + 1;
    }
    return m;
  }, [data.data]);

  return (
    <div className="flex h-full flex-col">
      <div className="pt-safe shrink-0 border-b border-line">
        <div className="flex items-center gap-2 px-3 pt-2">
          <h1 className="text-lg font-bold">Calendars</h1>
          {data.loading && <Loader2 size={14} className="animate-spin text-muted" />}
        </div>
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
        <div className="flex items-center gap-1 px-2 py-2">
          <button className="icon-btn" onClick={() => setWeek(new Date(week.getTime() - 7 * 86400000))}>
            <ChevronLeft size={18} />
          </button>
          <div className="no-scrollbar flex flex-1 gap-1 overflow-x-auto">
            <button className={`chip ${day === null ? 'active' : ''}`} onClick={() => setDay(null)}>
              Week
            </button>
            {days.map((d) => {
              const k = iso(d);
              return (
                <button key={k} className={`chip flex-col !h-auto py-1 ${day === k ? 'active' : ''}`} onClick={() => setDay(k)}>
                  <span className="text-[10px] uppercase">{d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}</span>
                  <span className="font-semibold">{d.getUTCDate()}</span>
                  {counts[k] ? <span className="text-[9px] text-muted">{counts[k]}</span> : null}
                </button>
              );
            })}
          </div>
          <button className="icon-btn" onClick={() => setWeek(new Date(week.getTime() + 7 * 86400000))}>
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="flex items-center gap-3 px-3 pb-2 text-sm">
          {cal === 'economic' ? (
            <select className="input h-7 text-xs" value={country} onChange={(e) => setCountry(e.target.value)}>
              <option value="ALL">All countries</option>
              {Object.keys(FLAG).map((c) => (
                <option key={c} value={c}>
                  {FLAG[c]} {c}
                </option>
              ))}
            </select>
          ) : (
            <div className="w-56">
              <Toggle label="My watchlists only" checked={mine} onChange={setMine} />
            </div>
          )}
          <span className="ml-auto text-xs text-muted">{rows.length} events</span>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {!rows.length && !data.loading && <Empty>No events for this selection.</Empty>}
        {cal === 'earnings' && (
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
                  <td className="px-2 text-xs">
                    {r.startdatetimetype === 'BMO' ? '☀ Pre-market' : r.startdatetimetype === 'AMC' ? '☾ After close' : new Date(String(r.startdatetime)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                  </td>
                  <td className="tabular px-2 text-right">{fmtNum(r.epsestimate as number)}</td>
                  <td className="tabular px-2 text-right">{fmtNum(r.epsactual as number)}</td>
                  <td className={`tabular px-2 text-right ${changeClass(r.epssurprisepct as number)}`}>{isNum(r.epssurprisepct) ? fmtPct(r.epssurprisepct as number) : '—'}</td>
                  <td className="tabular px-3 text-right">{fmtCompact(r.intradaymarketcap as number)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {cal === 'economic' && (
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
        {cal === 'ipo' && (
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
          <table className="w-full min-w-[480px] text-[13px]">
            <thead className="sticky top-0 bg-panel text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-3 py-2 text-left font-medium">Company</th>
                <th className="px-2 text-left font-medium">Date</th>
                <th className="px-3 text-right font-medium">Ratio</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="cursor-pointer border-b border-line hover:bg-hover" onClick={() => nav(`/symbol/${encodeURIComponent(String(r.ticker))}`)}>
                  <td className="px-3 py-2">
                    <div className="font-semibold">{r.ticker}</div>
                    <div className="max-w-[240px] truncate text-xs text-muted">{r.companyshortname}</div>
                  </td>
                  <td className="px-2 text-xs">{String(r.startdatetime ?? '').slice(0, 10)}</td>
                  <td className="tabular px-3 text-right">
                    {r.share_worth}:{r.old_share_worth}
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
