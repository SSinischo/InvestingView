import { ArrowDown, ArrowUp, CalendarClock } from 'lucide-react';
import { create } from 'zustand';
import { cleanSummaryOrder, SUMMARY_SECTION_IDS, useSettings, type SummarySectionId } from '../../store/settings';
import { fmtCompact, fmtDate, fmtNum, isNum } from '../../lib/format';
import type { LiveQuote } from '../../lib/stream';
import { Modal } from '../ui';
import { v } from './SymbolTabs';

// ------------------------------------------------------------------ Section layout
export const SUMMARY_SECTIONS: Record<SummarySectionId, { label: string; hint?: string }> = {
  trade: { label: 'Buy / Sell buttons', hint: 'Paper trading, on phones' },
  earnings: { label: 'Upcoming earnings', hint: 'Stocks only' },
  performance: { label: 'Performance' },
  notes: { label: 'Notes' },
  technicals: { label: 'Technicals' },
  keyStats: { label: 'Key statistics', hint: 'Sidebar on wide screens' },
  analysts: { label: 'Analyst consensus', hint: 'Stocks only' },
  about: { label: 'About' },
  related: { label: 'People also watch', hint: 'Sidebar on wide screens' },
  news: { label: 'Recent news' },
};

/** The summary sections to show, in the user's order. */
export function useSummarySections(): SummarySectionId[] {
  const order = useSettings((st) => st.summaryOrder);
  const hidden = useSettings((st) => st.summaryHidden);
  const off = new Set(hidden ?? []);
  return cleanSummaryOrder(order).filter((id) => !off.has(id));
}

const useCustomize = create<{ open: boolean }>(() => ({ open: false }));
export const openSummaryCustomizer = () => useCustomize.setState({ open: true });

export function SummaryCustomizer() {
  const open = useCustomize((st) => st.open);
  const set = useSettings((st) => st.set);
  const order = cleanSummaryOrder(useSettings((st) => st.summaryOrder));
  const hidden = new Set(useSettings((st) => st.summaryHidden) ?? []);
  const close = () => useCustomize.setState({ open: false });
  const move = (i: number, d: -1 | 1) => {
    const next = [...order];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    set({ summaryOrder: next });
  };
  const toggle = (id: SummarySectionId) => set({ summaryHidden: hidden.has(id) ? [...hidden].filter((x) => x !== id) : [...hidden, id] });
  return (
    <Modal
      open={open}
      onClose={close}
      title="Customize summary"
      width={440}
      footer={
        <div className="flex w-full justify-between gap-2">
          <button className="btn-outline" onClick={() => set({ summaryOrder: [...SUMMARY_SECTION_IDS], summaryHidden: [] })}>
            Reset
          </button>
          <button className="btn-primary" onClick={close}>
            Done
          </button>
        </div>
      }
    >
      <div className="p-4">
      <div className="mb-2 text-xs text-muted">Choose which sections appear on a symbol's overview, and in what order. The earnings date under the price is always shown for stocks.</div>
      <div className="overflow-hidden rounded-md border border-line">
        {order.map((id, i) => (
          <div key={id} className={`flex items-center gap-2 border-b border-line px-2.5 py-1 last:border-b-0 ${hidden.has(id) ? 'text-muted' : ''}`}>
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-0.5">
              <input type="checkbox" className="accent-[var(--sv-accent)]" checked={!hidden.has(id)} onChange={() => toggle(id)} aria-label={`Show ${SUMMARY_SECTIONS[id].label}`} />
              <span className="min-w-0 flex-1 truncate">
                {SUMMARY_SECTIONS[id].label}
                {SUMMARY_SECTIONS[id].hint && <span className="ml-1.5 text-xs text-muted">{SUMMARY_SECTIONS[id].hint}</span>}
              </span>
            </label>
            <button className="icon-btn h-7 min-w-7 text-muted disabled:opacity-30" disabled={i === 0} title="Move up" onClick={() => move(i, -1)}>
              <ArrowUp size={14} />
            </button>
            <button className="icon-btn h-7 min-w-7 text-muted disabled:opacity-30" disabled={i === order.length - 1} title="Move down" onClick={() => move(i, 1)}>
              <ArrowDown size={14} />
            </button>
          </div>
        ))}
      </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Earnings
export interface NextEarnings {
  /** ms */
  start: number;
  /** ms, when only a window is known */
  end?: number;
  estimate: boolean;
}

const DAY = 86_400_000;

/**
 * The next earnings date: the summary's calendar first (it carries the company's confirmed date), then the
 * quote. A report earlier today still counts as "next" until the day is over.
 */
export function nextEarnings(q: LiveQuote | undefined, sum: any): NextEarnings | null {
  const cutoff = Date.now() - DAY / 2;
  const ce = sum?.calendarEvents?.earnings;
  const dates = ((ce?.earningsDate ?? []) as unknown[])
    .map((d) => v(d))
    .filter(isNum)
    .map((d) => (d < 1e11 ? d * 1000 : d))
    .sort((a, b) => a - b);
  if (dates.length && dates[0] >= cutoff) {
    const last = dates[dates.length - 1];
    return { start: dates[0], end: last > dates[0] + DAY / 2 ? last : undefined, estimate: ce?.isEarningsDateEstimate === true };
  }
  if (q?.earningsTimestamp && q.earningsTimestamp >= cutoff) {
    const end = q.earningsTimestampEnd && q.earningsTimestampEnd > q.earningsTimestamp + DAY / 2 ? q.earningsTimestampEnd : undefined;
    return { start: q.earningsTimestamp, end, estimate: !!q.earningsEstimate };
  }
  return null;
}

export function fmtEarnings(e: NextEarnings, tz?: string) {
  let zone = tz;
  if (zone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: zone });
    } catch {
      zone = undefined;
    }
  }
  const o: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric', timeZone: zone };
  return e.end ? `${fmtDate(e.start, { ...o, year: undefined })} – ${fmtDate(e.end, o)}` : fmtDate(e.start, o);
}

function daysUntil(ms: number, tz?: string) {
  // Compare calendar days in the exchange's time zone.
  const day = (t: number) => {
    try {
      return new Date(new Date(t).toLocaleDateString('en-CA', { timeZone: tz || undefined })).getTime();
    } catch {
      return new Date(new Date(t).toLocaleDateString('en-CA')).getTime();
    }
  };
  const n = Math.round((day(ms) - day(Date.now())) / DAY);
  return n < 0 ? 'yesterday' : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`;
}

/** One-line "Next earnings" note under the price; shown on every stock's page. */
export function NextEarningsLine({ q, sum, loading }: { q: LiveQuote; sum: any; loading?: boolean }) {
  const e = nextEarnings(q, sum);
  if (!e && loading) return null;
  return (
    <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
      <CalendarClock size={13} className="shrink-0" />
      {e ? (
        <span>
          Next earnings <span className="font-medium text-fg">{fmtEarnings(e, q.timezone)}</span> · {daysUntil(e.start, q.timezone)}
          {e.estimate ? ' · estimated' : ''}
        </span>
      ) : (
        <span>Next earnings date not announced yet</span>
      )}
    </div>
  );
}

/** Upcoming-earnings tiles for the overview. */
export function UpcomingEarnings({ q, sum }: { q: LiveQuote | undefined; sum: any }) {
  const e = nextEarnings(q, sum);
  const ce = sum?.calendarEvents?.earnings;
  // The calendar's estimates belong to its own date; don't pair them with a different date from the quote.
  const fromCalendar = !!e && (ce?.earningsDate ?? []).some((d: unknown) => {
    const t = v(d);
    return isNum(t) && Math.abs((t < 1e11 ? t * 1000 : t) - e.start) < DAY;
  });
  const range = fromCalendar && isNum(v(ce.earningsLow)) && isNum(v(ce.earningsHigh)) ? `${fmtNum(v(ce.earningsLow))} – ${fmtNum(v(ce.earningsHigh))}` : undefined;
  const tiles: [string, string, string?][] = [
    ['Date', e ? fmtEarnings(e, q?.timezone) : 'Not announced', e ? daysUntil(e.start, q?.timezone) : undefined],
    ['Status', e ? (e.estimate ? 'Estimated' : 'Confirmed') : '—'],
    ['EPS estimate', fromCalendar ? fmtNum(v(ce.earningsAverage)) : '—', range],
    ['Revenue est.', fromCalendar ? fmtCompact(v(ce.revenueAverage)) : '—'],
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {tiles.map(([k, val, sub]) => (
        <div key={k} className="rounded-lg bg-panel2 p-3">
          <div className="text-[11px] text-muted">{k}</div>
          <div className="tabular font-semibold">{val}</div>
          {sub && <div className="tabular text-[11px] text-muted">{sub}</div>}
        </div>
      ))}
    </div>
  );
}
