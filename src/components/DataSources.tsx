// Settings → Market data: how live quotes arrive, and which sources the browser may connect to.
import { useEffect, useState } from 'react';
import { Toggle } from './ui';
import { useAsync } from '../hooks/common';
import { api } from '../lib/api';
import { useQuoteStore } from '../lib/stream';
import { FEED_ORDER, useFeedStatus, type FeedStatus } from '../lib/feeds';
import { useFeedSettings, type FeedId, type StreamMode } from '../store/feeds';

const MODES: { id: StreamMode; label: string; help: string }[] = [
  { id: 'auto', label: 'Automatic', help: "Uses this server's stream when it has one; otherwise your browser connects to the sources below." },
  { id: 'browser', label: 'Direct', help: 'Your browser always connects to the sources below, even when the server can stream.' },
  { id: 'server', label: 'Server only', help: "Only the server's stream; where it has none, quotes refresh every few seconds." },
];

const SOURCES: Record<FeedId, { name: string; covers: string }> = {
  finnhub: { name: 'Finnhub', covers: 'US stocks, trade by trade (your free API key, up to 50 symbols)' },
  coinbase: { name: 'Coinbase', covers: 'Crypto, trade by trade' },
  kraken: { name: 'Kraken', covers: 'Crypto, including pairs Coinbase doesn’t list' },
  yahoo: { name: 'Yahoo Finance', covers: 'Stocks, ETFs, indices, futures, FX and crypto' },
};

function ago(t: number | undefined, now: number) {
  if (!t) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  return s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`;
}

function StatusLine({ st, now }: { st: FeedStatus; now: number }) {
  const dot = { live: 'bg-up', connecting: 'bg-amber-500 animate-pulse', error: 'bg-down', idle: 'bg-line', off: 'bg-line' }[st.state];
  let text: string;
  if (st.state === 'live') text = `Live · ${st.symbols} symbol${st.symbols === 1 ? '' : 's'}${st.lastTick ? ` · last price ${ago(st.lastTick, now)}` : ''}`;
  else if (st.state === 'connecting') text = st.error ?? 'Connecting…';
  else if (st.state === 'error') text = `${st.error ?? 'Unavailable'}; using the next source`;
  else if (st.state === 'idle') text = 'Standing by';
  else text = 'Off';
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted">
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
      {text}
    </div>
  );
}

export function DataSources() {
  const cfg = useFeedSettings();
  const status = useFeedStatus();
  const transport = useQuoteStore((s) => s.transport);
  const health = useAsync(() => api<{ stream: { providers: string[] } }>('/health'), []);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const [key, setKey] = useState(cfg.finnhubKey);

  const current =
    transport === 'ws'
      ? `Streaming from this server (${health.data?.stream.providers.join(', ') ?? '…'})`
      : transport === 'browser'
        ? 'Streaming directly from the sources below'
        : transport === 'poll'
          ? 'Refreshing every few seconds (no stream connected)'
          : 'Connecting…';
  const browserInUse = transport !== 'ws' && cfg.mode !== 'server';

  return (
    <div className="space-y-3 text-sm">
      <div>
        <span className="text-muted">Live quotes: </span>
        <span className="font-medium">{current}</span>
      </div>

      <div>
        <div className="mb-1.5 flex gap-2">
          {MODES.map((m) => (
            <button key={m.id} className={`chip h-9 flex-1 justify-center ${cfg.mode === m.id ? 'active' : ''}`} onClick={() => cfg.set({ mode: m.id })}>
              {m.label}
            </button>
          ))}
        </div>
        <div className="text-xs text-muted">{MODES.find((m) => m.id === cfg.mode)?.help}</div>
      </div>

      <div className={cfg.mode === 'server' ? 'pointer-events-none opacity-50' : ''}>
        <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Sources, in order of preference</div>
        {FEED_ORDER.map((id) => (
          <div key={id} className="border-b border-line py-1 last:border-0">
            <Toggle
              label={
                <span>
                  <span className="font-medium">{SOURCES[id].name}</span>
                  <span className="block text-xs text-muted">{SOURCES[id].covers}</span>
                </span>
              }
              checked={cfg.enabled[id]}
              onChange={(v) => cfg.toggle(id, v)}
            />
            {id === 'finnhub' && cfg.enabled.finnhub && (
              <div className="mb-1.5 flex gap-2">
                <input
                  className="input h-9 min-w-0 flex-1"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Finnhub API key"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  onBlur={() => key.trim() !== cfg.finnhubKey && cfg.set({ finnhubKey: key.trim() })}
                  onKeyDown={(e) => e.key === 'Enter' && cfg.set({ finnhubKey: key.trim() })}
                />
                <a className="chip h-9 shrink-0" href="https://finnhub.io/register" target="_blank" rel="noreferrer">
                  Get a key
                </a>
              </div>
            )}
            {cfg.enabled[id] && browserInUse && (id !== 'finnhub' || cfg.finnhubKey) && <StatusLine st={status[id]} now={now} />}
            {id === 'finnhub' && cfg.enabled.finnhub && !cfg.finnhubKey && <div className="text-xs text-muted">Add a key to use Finnhub. It stays on this device.</div>}
          </div>
        ))}
        <div className="mt-2 text-xs text-muted">
          Each symbol uses the first source above that carries it; if a source fails, the next one takes over. Quotes are also refreshed from
          Yahoo every few seconds for volume, day range and session. Some exchanges, indices and futures are delayed by the provider; the
          delay is shown on each symbol page.
        </div>
      </div>
    </div>
  );
}
