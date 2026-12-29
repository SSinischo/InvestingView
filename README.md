# StonksView

A self-hosted, TradingView-style market platform: Supercharts with 70+ indicators and 28 drawing tools, unlimited watchlists, full-market screener, heatmaps, calendars, news, alerts, paper trading and cross-device sync. Mobile-first: on phones the app opens on your watchlist, and tapping any stock, ETF, crypto, future, index or currency opens a detail page with a full interactive chart.

> Market data comes from Yahoo Finance and Coinbase Exchange by default (free, real-time for most US stocks and sub-100ms direct exchange ticks for 800+ crypto pairs). You can add Alpaca or Finnhub real-time US equity feeds with one environment variable. See [Market data options](#market-data-options).

## Features

| Area | What you get | TradingView limits removed |
| --- | --- | --- |
| **Supercharts** | 14 chart types (bars, candles, hollow, Heikin Ashi, line, line+markers, step, area, HLC area, baseline, columns, high-low, and volume-weighted **Volume candles** and **Equivolume**, whose bar widths show volume: choose volume, dollar volume or relative volume, a linear/square-root/log width scale, comparison against the bars on screen, the last N bars or all bars, outlier capping, and min/max width). Native and custom intervals (e.g. `3m`, `45m`, `4h`, `2D`, `6M`). Log, percent, indexed and inverted scales. Compare overlays. Extended-hours shading. Countdown to bar close. Dividend and split markers. Lazy-loaded history back to IPO. Bar replay. Screenshots. Go to date. Keyboard shortcuts. | Unlimited indicators per chart. Up to **16 charts per layout**. Unlimited saved layouts. Unlimited compare symbols. Custom intervals. Bar replay on every interval. |
| **Indicators** | 70+ built-in studies (MAs, BB, Keltner, Donchian, Ichimoku, SuperTrend, PSAR, VWAP with bands, pivots, RSI, MACD, Stoch, Stoch RSI, ADX/DMI, CCI, MFI, OBV, CMF, Squeeze Momentum, Connors RSI, Fisher, KST, Relative Volume, and more). Editable inputs and styles. Favorites. Templates. **Custom script indicators** in **StonksScript**, a Python-style language that runs once per bar like Pine Script (`keep` variables, `close[1]` history, 50+ built-in TA functions, `plot`/`hline`/`fill`, buy/sell markers, bar colors, backgrounds, typed inputs, `print()` console), with a syntax-highlighting editor, 12 examples, friendly line-numbered errors and a [full guide](docs/scripting-guide.md) that is also built into the app. Older JavaScript scripts still run. | No indicator cap. Unlimited templates and scripts. |
| **Drawings** | Trend line, ray, info line, extended line, arrow, horizontal line and ray, vertical line, cross line, parallel channel, pitchfork, Fib retracement and extension, rectangle, ellipse, triangle, path, brush, text, callout, arrow and flag marks, long and short positions, price, date and price+date ranges. Magnet mode, lock, hide, clone, undo/redo, object tree. Drawings are saved per symbol and shared across layouts. | Unlimited drawings. |
| **Watchlists** | Multiple lists with sections, flags (7 colors + flag filtering), quick search filter, sorting, drag-and-drop reordering, import/export (TradingView `.txt` format), live prices with tick flashes, an extended-hours quote (pre-market, after hours, overnight) below or beside the closing one, and an optional **day-chart sparkline preview** (1D, 5D or 1M). **Dynamic lists** fill themselves from a screen (your own filters, a saved screen or a pre-built one) and refresh on a timer, with pinned symbols that always show and matches you can hide; 14 presets such as top gainers, most active, 52-week leaders and high dividends. On mobile: edit mode with drag handles, swipe left to remove, swipe right to drag a row to a new place, long-press menus, and a tap-to-cycle badge (% change, change or market cap) that the extended-hours quote follows. | Unlimited lists and symbols. |
| **Symbol pages** | Live price with pre-market, after-hours and overnight prices. Interactive chart with Yahoo-style ranges, indicators and drawings. **TradingView-style Technicals gauges** (Oscillators, Moving Averages, Summary across 9 timeframes + Classic/Fib/Camarilla/Woodie pivot points). Key statistics, performance, earnings, analyst consensus and price targets, financial statements (annual and quarterly, with charts), estimates, upgrades and downgrades, options chain (straddle, calls or puts; near-the-money view centred on the underlying, days to expiry and Black-Scholes delta), holders and insider trades, ETF holdings and sectors, profile, related symbols, news. **Seasonals** (monthly returns over 5/10/20 years with average, median and % up) and **per-symbol notes** that autosave and sync. Swipe through the active watchlist with the header arrows. | |
| **Screener** | Stocks (~20,000 US plus 20 regions), ETFs (~6,000), crypto, and 15 pre-built screens. 20+ fundamental and technical filters, combined with AND (match all) or OR (match any). 50+ columns in 7 built-in sets, or build your own: add, remove and drag columns into any order, and save named column layouts. Server-side sorting, live prices, saved screens, CSV export, add-all-to-watchlist, save as a dynamic watchlist. | No result cap (page through everything). Unlimited saved screens and column layouts. |
| **Options** | A full options workspace for any optionable stock, ETF or index (`/options/AAPL`). **Chain:** every expiration as a collapsible section with ATM IV, expected move, put/call ratio, max pain and volume; side-by-side, stacked, calls-only or puts-only layouts; 8 to all strikes around the money; 24 selectable columns (last, change, bid, ask, mid, spread, volume, OI, Vol/OI, IV, delta, gamma, theta, vega, rho, smile-based theoretical value and edge, intrinsic/extrinsic, breakeven, probability ITM, leverage); volume/OI bars; click Bid to sell or Ask to buy into the builder. **Strategy builder:** 31 presets (spreads, condors, butterflies, calendars, diagonals, collars, ratio backspreads, jade lizard and more) at a chosen expiry and width, editable legs including shares, P&L chart at expiry and at any date with an IV shift, ±1σ bands, max profit/loss, breakevens, probability of profit, expected value, position greeks, a price × date P&L grid, saved strategies (synced), share links and one-click paper trading. **Volatility:** IV term structure against a 2-year realized-volatility cone, smiles for up to 5 expirations, 20/60-day HV history, IV/HV, HV rank and 25Δ skew. **Open interest:** OI, volume or estimated dealer gamma exposure by strike, call and put walls, most active contracts. **Screener:** scan up to 12 underlyings by DTE, delta, % OTM, volume, OI, IV and spread, with presets for unusual activity, covered calls, cash-secured puts and LEAPS, and CSV export. **Contracts everywhere:** search `AAPL 300c`, `SPY dec 19 600 put` or an OCC symbol; every contract has its own page (chart, greeks, payoff, time decay) and can be charted in Supercharts, alerted on, paper traded (×100, settled at expiry) and added to watchlists (TradingView `OPRA:` import/export). | Greeks use IV solved from the mid price with the 13-week T-bill rate and the dividend yield. Option quotes from Yahoo are delayed about 15 minutes. |
| **Heatmaps** | Stock (up to 2,750 stocks by sector), ETF and crypto treemaps with **click-to-zoom sectors** and live market breadth (advancers/decliners). Color by day change, 52-week change or distance from the 52-week high. Size by market cap, dollar volume or equal weight. | |
| **Markets & news** | Indices, movers, today's earnings, sector performance, futures, crypto, FX and bonds, with jump-to-section chips on phones. News by topic (top stories, your watchlist, stocks, earnings, economy, tech, commodities, crypto) with tappable ticker tags. | |
| **Calendars** | Earnings (before open/after close, estimates, surprise), economic events by country, IPOs and splits, with a "my watchlists only" filter. Phone-sized list layouts. | |
| **Alerts** | Crossing, crossing up/down, greater/less than, entering/exiting a channel, day % change and volume conditions. Trigger once or every time, expiry, custom message, toast + sound + browser notifications, alert log, and alert lines drawn on charts. The alert list shows how far each alert is from the live price and marks one-shot alerts that have fired. | Unlimited alerts with no expiry requirement. |
| **Paper trading** | Market, limit, stop and stop-limit orders, bracket orders (take-profit/stop-loss as OCO), long and short, configurable leverage and commission, live P&L, equity curve, order lines on charts, right-click "buy/sell limit at price". **Baskets:** your own ETF. Pick symbols (or start from a watchlist), weight them by hand, equally or by market cap, then buy a dollar amount, sell part or all, and rebalance back to your weights in one step, in fractional or whole shares. Each basket tracks its value, cost, P&L and drift from target. | Unlimited baskets. |
| **Accounts & sync** | Optional sign-in syncs watchlists, layouts, drawings, alerts, screens, notes, settings and paper trades between phone and desktop. Data also lives locally and works offline-first; JSON backup/restore is available. | |
| **Mobile / PWA** | Watchlist-first bottom-tab navigation (Watchlist · Markets · Chart · Screener · Menu), menus that open as bottom sheets, a one-row chart toolbar with an overflow sheet, compact list layouts for the screener, portfolio, calendars and heatmap (tap a tile for details), touch drawing (tap or drag), safe-area support, installable to the home screen. The Menu tab adds your paper account, recently viewed symbols and latest notes. | |

## Quick start

Requirements: Node.js 22.13 or newer (built-in `node:sqlite` is used for accounts).

```bash
npm install
npm run dev          # API on :3001 + Vite on :5173 (open http://localhost:5173)
```

Other scripts:

```bash
npm test             # indicator/TA unit tests (vitest)
npm run typecheck    # TypeScript
npm run build        # build the web app into dist/
npm start            # serve API + dist/ on $PORT (default 3001)
```

## Deploying to your website

### Docker (recommended)

```bash
docker build -t stonksview .
docker run -d --name stonksview -p 3000:3000 -v stonksview-data:/data --env-file .env stonksview
```

### Behind a reverse proxy

The app needs WebSocket support on `/ws`. With [Caddy](https://caddyserver.com) you get automatic HTTPS:

```caddy
stocks.example.com {
    reverse_proxy localhost:3000
}
```

With nginx, add:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
}
```

Platforms like Render, Railway and Fly.io work too: deploy the Dockerfile, mount a volume at `/data`, and set environment variables.

### AWS Amplify (Gen 3)

[amplify.jsonc](./amplify.jsonc) deploys the app with Amplify's Node.js adapter. `npm run build` also bundles the API server into `build/server.cjs`, which Amplify runs for `/api`; everything else is served from `dist/`. Pushes to `main` deploy to production. Amplify Hosting has two limits to know about:

- **No WebSockets on the server.** `/ws` is unavailable, so the browser connects to the live sources itself (Yahoo and Coinbase by default; see [Browser-direct sources](#browser-direct-sources)) and refreshes the other quote fields over `/api/quote`. If every source is unreachable, quotes refresh every 5 seconds.
- **Accounts and sync use Amplify's backend.** Amplify has no persistent disk for the server's SQLite file, so on Amplify builds (which set `AMPLIFY_BACKEND_URL`) the browser signs in with Amplify's managed email-and-password sign-in and syncs to the `user_state` table in Amplify's Postgres, where row level security limits each user to their own rows ([migrations/](./migrations)). Sign-up is open to anyone who finds the site; each account only ever sees its own data. To make it invite-only once your account exists, add `"disableSignUp": true` to `emailAndPassword` in `amplify.jsonc` and push. Each environment (`preview`, `production`) has its own users and data. Self-hosted installs (npm start, Docker) keep the server's own username accounts.

### Push notifications

Settings > Notifications turns on push notifications for a device, which arrive even while StonksView is closed, and chooses what they're about (synced across devices):

- **Price alerts** from charts and the Alerts page, checked by the server every minute.
- **Price moves** past a percentage, for one stock, watchlist stocks or any US stock above a market cap, up, down or both, once a day or again at each further step, optionally pre-market and after hours.
- **Earnings**: a reminder the evening before or the morning of, and the results against estimates with the share price reaction.
- **Watchlist events**: new 52-week highs and lows, unusual volume, analyst upgrades, downgrades, new coverage and price targets, news headlines (capped per day), ex-dividend reminders and stock splits.
- **Market**: major US economic releases, IPOs pricing today, a pre-market brief and a market close summary.
- **Delivery**: quiet hours and a daily limit. Everything found also appears in the Notifications tab of the Alerts page.

The checker (`server/notify/`) runs every minute. A self-hosted server runs it on a timer. Amplify runs nothing on a schedule, so an outside scheduler (for example an EventBridge rule with an API destination) must call `POST /api/notify/run` every minute with the header `x-notify-secret: <NOTIFY_SECRET>`.

On iPhone and iPad (iOS 16.4+) they work only in the app opened from the Home Screen (Safari: Share > Add to Home Screen). The device must be signed in: subscriptions are stored per account, in SQLite on a self-hosted server and in the `push_subscriptions` table on Amplify.

A self-hosted server creates its VAPID key pair on first use (`DATA_DIR/vapid.json`). On Amplify, set a pair per environment, the private key as a secret:

```bash
npx web-push generate-vapid-keys
aws amplifygen3 var set VAPID_PUBLIC_KEY <public key> -e production
printf %s "<private key>" | aws amplifygen3 var set VAPID_PRIVATE_KEY --secret -e production
printf %s "<random secret>" | aws amplifygen3 var set NOTIFY_SECRET --secret -e production
```

Replacing the VAPID keys later makes every device turn push off and on again.

### Privacy and security

- By default only the **first** account can be registered (`ALLOW_REGISTRATION=first`). Create yours right after deploying.
- Set `SITE_PASSWORD` to put the entire site behind HTTP basic auth. Because exchange data licenses generally cover **personal** use, keeping your instance private is the safest setup.
- Copy `.env.example` to `.env` to configure everything (the server loads it automatically).

## Configuration

See [.env.example](./.env.example). Key variables:

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port (default 3001; 3000 in Docker) |
| `DATA_DIR` | SQLite database and logo cache (default `./data`) |
| `ALLOW_REGISTRATION` | `first` (default), `true` or `false` |
| `SITE_PASSWORD` | Optional site-wide password |
| `ALPACA_KEY_ID`, `ALPACA_SECRET_KEY`, `ALPACA_FEED` | Alpaca real-time stream (`iex` free, `sip` paid) |
| `FINNHUB_API_KEY` | Finnhub real-time trades stream |
| `DISABLE_COINBASE_STREAM` | Set to `1` to disable Coinbase's free direct crypto stream |
| `DISABLE_YAHOO_STREAM` | Set to `1` to rely only on paid feeds |
| `QUOTE_POLL_MS` | Snapshot refresh interval for subscribed symbols (default 10s) |
| `TICK_FLUSH_MS` | WebSocket tick batch interval to clients (default 50ms) |

## Architecture

```
browser (React 19 + Vite + Tailwind 4 + Zustand)
  ├─ lightweight-charts v5 engine (custom primitives: band fills, session shading)
  ├─ SVG drawing layer, indicator engine (src/indicators), JS script runtime
  └─ WebSocket /ws  ──►  Node server (Express 5 + ws)
                           ├─ StreamHub: fans out ticks from Alpaca → Finnhub → Yahoo streamer (protobuf)
                           ├─ REST: quotes, history, search, summary, financials, options, screener,
                           │        heatmap, calendars, news, spark, logos (cached)
                           └─ node:sqlite: accounts + per-user state sync
```

- **History limits** come from the provider: Yahoo serves 1-minute bars for the last 30 days, other sub-hour bars for 60 days, hourly bars for 2 years, and daily/weekly/monthly bars back to the listing date. Older intraday history loads automatically as you scroll left, up to those limits.
- **Extended-hours prices are checked** for US stocks and ETFs. Yahoo's pre-market and after-hours bars include trades reported late or at an old price, which draw as spikes. The server compares them with CNBC's price ranges and with the minutes around them, so a lone bad price is dropped while a real move, such as an earnings reaction, stays (see [`server/extBars.ts`](./server/extBars.ts)). Hourly bars older than about two months have no shorter bars to compare with and can keep some spikes.
- **Logos** are resolved from several free icon sources, cached on disk, and fall back to lettered avatars.

## Market data options

The goal is the most up-to-date data possible. These are your options, roughly from cheapest to most complete. Prices were checked in December 2026; confirm them with each provider.

| Option | Latency / coverage | Cost | Status in StonksView |
| --- | --- | --- | --- |
| **Yahoo Finance** (default) | Real-time streaming for most US stocks and ETFs (including pre, post and overnight sessions), crypto and FX. Many indices and CME futures are delayed 10–15 minutes. Broad fundamentals, options, screener and calendars. | Free, unofficial API. It can change without notice and is intended for personal use. | ✅ Built in |
| **CNBC** (check only) | Half-hour price ranges of US stocks and ETFs, used to catch bad extended-hours prices from Yahoo. Never shown itself; charts load without the check when it is slow or down. | Free, unofficial API (no key) | ✅ Built in |
| **Alpaca – Basic** | Real-time **IEX only** (a small share of US volume), so prices are close to market but bars and volume aren't consolidated. 30 streaming symbols. | Free | ✅ Built in (`ALPACA_FEED=iex`) |
| **Alpaca – Algo Trader Plus** | Real-time **all US exchanges (SIP)**, unlimited streaming symbols, plus OPRA options. | $99/mo (needs a live brokerage account) | ✅ Built in (`ALPACA_FEED=sip`) |
| **Finnhub** | Real-time US trade prints over WebSocket. The free tier limits the number of symbols. | Free tier; paid plans for more | ✅ Built in |
| **Massive (formerly Polygon.io) – Stocks Advanced** | Real-time consolidated trades and quotes, 20+ years of history, WebSockets. Starter/Developer tiers are 15-minute delayed. | $199/mo (individual use) | Plug-in point: add a provider in `server/stream.ts` |
| **Broker APIs** (Schwab Trader API, Tradier, tastytrade, Interactive Brokers) | Real-time consolidated quotes and streaming for account holders; IBKR adds global markets and CME futures through low-cost non-professional subscriptions. | Free or a few dollars a month with a funded account | Plug-in point (each needs OAuth or a session) |
| **Databento** | Institutional-grade feeds (Nasdaq TotalView, CME Globex, OPRA) with microsecond timestamps; best for real-time futures. | From $199/mo per dataset | Plug-in point |
| **Coinbase Exchange** (default for crypto) | True sub-100ms real-time exchange trades & live bid/ask across 800+ crypto pairs (`BTC-USD`, `ETH-USD`, `SOL-USD`, etc.). | Free, public WebSocket (no API key) | ✅ Built in |
| **Kraken** | Real-time crypto prices and bid/ask, including pairs Coinbase doesn't list. | Free, public WebSocket (no API key) | ✅ Built in (browser-direct, off by default) |
| **Other crypto exchanges** (Binance) | Real-time order-book and trade streams for more altcoin pairs. | Free | Plug-in point |

**Recommendation**

1. **Free:** keep Yahoo (already real-time for most US stocks and crypto) and add a free Alpaca key. That gives you a second real-time source for US equities.
2. **Best value for full real-time US stocks:** Alpaca Algo Trader Plus ($99/mo) with `ALPACA_FEED=sip`. Every US stock tick is consolidated across exchanges, and Yahoo continues to provide fundamentals, screeners, news and non-US data.
3. **If you also want real-time futures and global markets:** use an Interactive Brokers account with non-professional data subscriptions, or Databento for CME.

Adding another provider means implementing the small `StreamProvider` interface in [`server/stream.ts`](./server/stream.ts) (`accepts`, `setSymbols`, `start`). Providers listed earlier take priority for the symbols they accept, and Yahoo fills in everything else.

### Browser-direct sources

Where the server can't stream (Amplify Hosting has no WebSockets), the browser connects to public sources itself. **Settings → Market data** lets each user turn sources on or off and choose the mode:

- **Automatic** (default): use the server's stream when it has one, otherwise connect from the browser.
- **Direct**: always connect from the browser.
- **Server only**: never connect from the browser; refresh every few seconds where the server can't stream.

| Source | Covers | Default |
| --- | --- | --- |
| Finnhub | US stocks, trade by trade, with the user's own free API key (up to 50 symbols). The key stays on that device and is not synced. | Off |
| Coinbase | Crypto, trade by trade | On |
| Kraken | Crypto, including pairs Coinbase doesn't list | Off |
| Yahoo Finance | Stocks, ETFs, indices, futures, FX and crypto | On |

Each symbol uses the first enabled source in that order that carries it. If a source fails twice in a row or says it doesn't carry a symbol, the symbol moves to the next source, and the failed source keeps retrying in the background so it can take its symbols back. Crypto exchanges supply the price and bid/ask only: change is measured from Yahoo's previous close, so it matches the rest of the app. Paid feeds that need a secret (Alpaca) stay server-side. Yahoo's streamer is unofficial and currently accepts browser connections from any site; if that changes, those symbols fall back to the 5-second refresh.

## Disclaimer

For personal research and education only; this is not investment advice. Market data is provided "as is" by third parties and may be delayed or inaccurate. Check each data provider's terms before exposing data publicly. Charts are powered by TradingView Lightweight Charts™ (Apache-2.0); attribution is shown on each chart as the license requires.
