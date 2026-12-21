import './env.ts';
import express, { type NextFunction, type Request, type Response } from 'express';
import compression from 'compression';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  getCalendar,
  getFinancials,
  getHeatmap,
  getHistory,
  getNews,
  getNewsMulti,
  getOptions,
  getOptionsOverview,
  getPredefinedScreener,
  getQuotes,
  getRecommendations,
  getSpark,
  getSummary,
  getTrending,
  runScreener,
  search,
} from './market.ts';
import { getLogo } from './logos.ts';
import { StreamHub } from './stream.ts';
import {
  AuthError,
  clearPushLog,
  deletePushSubscription,
  getState,
  listPushLog,
  listPushSubscriptions,
  login,
  logout,
  putState,
  register,
  savePushSubscription,
  sqliteNotifyDb,
  userCount,
  userFromToken,
} from './db.ts';
import { runNotifications } from './notify/run.ts';
import { amplifyNotifyDb } from './notify/amplify.ts';
import { amplifyPushStore, isPushEndpoint, parseSubscription, PushError, sendToAll, vapidPublicKey, type PushStore } from './push.ts';
import { yahoo, YahooError } from './yahoo.ts';
import { listDiagReports, saveLocalDiagReport } from './diag.ts';
import { fileNewDiagIssues } from './diagIssues.ts';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(compression());
app.use(express.json({ limit: '25mb' }));

// Optional site-wide password (HTTP basic auth) for private deployments.
const SITE_PASSWORD = process.env.SITE_PASSWORD;

/** True if the request carries the site password (Basic auth) or a valid session token. */
function hasSiteAccess(authorization: string | undefined, tokenParam?: string | null): boolean {
  if (!SITE_PASSWORD) return true;
  const h = authorization ?? '';
  if (h.startsWith('Basic ')) {
    const decoded = Buffer.from(h.slice(6), 'base64').toString();
    const pass = Buffer.from(decoded.slice(decoded.indexOf(':') + 1));
    const expected = Buffer.from(SITE_PASSWORD);
    if (pass.length === expected.length && timingSafeEqual(pass, expected)) return true;
  }
  if (h.startsWith('Bearer ') && userFromToken(h.slice(7))) return true;
  if (tokenParam && userFromToken(tokenParam)) return true;
  return false;
}

function hasOperatorSecret(req: Request): boolean {
  const secret = process.env.NOTIFY_SECRET ?? '';
  const given = Buffer.from(str(req.headers['x-notify-secret']) ?? '');
  const expected = Buffer.from(secret);
  return !!secret && given.length === expected.length && timingSafeEqual(given, expected);
}

if (SITE_PASSWORD) {
  app.use((req, res, next) => {
    if (hasSiteAccess(req.headers.authorization)) return next();
    if ((req.path === '/api/notify/run' || req.path === '/api/diag') && hasOperatorSecret(req)) return next();
    res.setHeader('WWW-Authenticate', 'Basic realm="StonksView"');
    res.status(401).send('Authentication required');
  });
}

// Simple fixed-window rate limit for auth endpoints (per IP).
const authHits = new Map<string, { n: number; reset: number }>();
function authRateLimit(req: Request, res: Response, next: NextFunction) {
  const key = req.ip ?? 'unknown';
  const now = Date.now();
  const e = authHits.get(key);
  if (!e || e.reset < now) authHits.set(key, { n: 1, reset: now + 60_000 });
  else if (++e.n > 10) return res.status(429).json({ error: 'Too many attempts, try again in a minute' });
  if (authHits.size > 10_000) {
    for (const [k, v] of authHits) if (v.reset < now) authHits.delete(k);
    while (authHits.size > 10_000) {
      const oldest = authHits.keys().next().value;
      if (oldest === undefined) break;
      authHits.delete(oldest);
    }
  }
  next();
}

type Handler = (req: Request, res: Response) => Promise<unknown>;
const h =
  (fn: Handler, cacheSeconds = 0) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await fn(req, res);
      if (res.headersSent) return;
      if (cacheSeconds) res.setHeader('Cache-Control', `public, max-age=${cacheSeconds}`);
      res.json(data);
    } catch (e) {
      next(e);
    }
  };

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const int = (v: unknown) => {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const list = (v: unknown) =>
  (str(v) ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const api = express.Router();

const clamp = (v: number | undefined, def: number, min: number, max: number) => Math.max(min, Math.min(max, v ?? def));

api.get('/health', h(async () => ({ ok: true, time: Date.now(), stream: hub.stats })));
api.get('/quote', h(async (req) => getQuotes(list(req.query.symbols).slice(0, 1000))));
api.get(
  '/history',
  h(async (req) => {
    const symbol = str(req.query.symbol)?.toUpperCase();
    if (!symbol) throw new YahooError('symbol is required', 400);
    return getHistory({
      symbol,
      interval: str(req.query.interval) ?? '1d',
      period1: int(req.query.period1),
      period2: int(req.query.period2),
      prepost: req.query.prepost !== 'false',
    });
  }),
);
api.get('/search', h(async (req) => search(str(req.query.q) ?? '', clamp(int(req.query.count), 20, 1, 50)), 60));
api.get(
  '/spark',
  h(
    async (req) => getSpark(list(req.query.symbols).slice(0, 500), str(req.query.range), str(req.query.interval)),
    30,
  ),
);
api.get(
  '/summary/:symbol',
  h(async (req) => getSummary(String(req.params.symbol).toUpperCase(), list(req.query.modules)), 120),
);
api.get('/financials/:symbol', h(async (req) => getFinancials(String(req.params.symbol).toUpperCase()), 3600));
api.get(
  '/options/:symbol/overview',
  h(async (req) => getOptionsOverview(String(req.params.symbol).toUpperCase()), 30),
);
api.get(
  '/options/:symbol',
  h(async (req) => {
    // ?dates=all, ?dates=1797552000,1798156800 or ?date=1797552000; none returns the nearest expiration.
    const raw = str(req.query.dates) ?? str(req.query.date);
    const dates = raw === 'all' ? 'all' : raw ? list(raw).map(Number).filter(Number.isFinite).slice(0, 80) : undefined;
    return getOptions(String(req.params.symbol).toUpperCase(), dates);
  }, 15),
);
api.get(
  '/news',
  h(async (req) => {
    const symbols = list(req.query.symbols);
    const count = clamp(int(req.query.count), 20, 1, 100);
    if (symbols.length) return getNewsMulti(symbols.slice(0, 30), count, clamp(int(req.query.limit), 100, 1, 200));
    return getNews(str(req.query.q) ?? 'stock market', count);
  }, 60),
);
api.get('/trending', h(async (req) => getTrending(str(req.query.region) ?? 'US'), 120));
api.get('/recommendations/:symbol', h(async (req) => getRecommendations(String(req.params.symbol).toUpperCase()), 3600));
api.get(
  '/screener/predefined/:id',
  h(async (req) =>
    getPredefinedScreener(String(req.params.id), clamp(int(req.query.count), 100, 1, 250), Math.max(0, int(req.query.offset) ?? 0)),
  ),
);
api.post('/screener', h(async (req) => runScreener(req.body ?? {})));
api.get(
  '/heatmap',
  h(async (req) => getHeatmap(clamp(int(req.query.perSector), 60, 1, 250), str(req.query.region) ?? 'us'), 20),
);
api.get(
  '/calendar/:type',
  h(async (req) => {
    const today = new Date().toISOString().slice(0, 10);
    const week = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
    return getCalendar(
      String(req.params.type),
      str(req.query.from) ?? today,
      str(req.query.to) ?? week,
      Math.max(0, int(req.query.offset) ?? 0),
      clamp(int(req.query.size), 100, 1, 250),
      str(req.query.region) ?? 'us',
    );
  }, 120),
);
api.get('/logo/:symbol', async (req, res) => {
  const logo = await getLogo(String(req.params.symbol)).catch(() => null);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  if (!logo) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(404).end();
  }
  res.setHeader('Cache-Control', 'public, max-age=604800');
  res.type(logo.type).send(logo.data);
});

// --- accounts & sync
const bearer = (req: Request) => {
  const a = req.headers.authorization ?? '';
  return a.startsWith('Bearer ') ? a.slice(7) : str(req.query.token);
};
const requireUser = (req: Request) => {
  const u = userFromToken(bearer(req));
  if (!u) throw new AuthError('Not signed in', 401);
  return u;
};
api.get(
  '/auth/status',
  h(async (req) => ({
    user: userFromToken(bearer(req)),
    registrationOpen:
      (process.env.ALLOW_REGISTRATION ?? 'first') === 'true' ||
      ((process.env.ALLOW_REGISTRATION ?? 'first') === 'first' && userCount() === 0),
  })),
);
api.post('/auth/register', authRateLimit, h(async (req) => register(req.body?.username, req.body?.password)));
api.post('/auth/login', authRateLimit, h(async (req) => login(req.body?.username, req.body?.password)));
api.post(
  '/auth/logout',
  h(async (req) => {
    const t = bearer(req);
    if (t) logout(t);
    return { ok: true };
  }),
);
api.get('/state', h(async (req) => getState(requireUser(req).id)));
api.put(
  '/state/:key',
  h(async (req) => ({ updated: putState(requireUser(req).id, String(req.params.key), req.body?.value) })),
);

// --- push notifications
// The browser subscribes with this key (Settings > Notifications).
api.get(
  '/push/key',
  h(async (req) => {
    rememberHost(req);
    const key = vapidPublicKey();
    if (!key) throw new PushError('Push notifications are not set up on this server (VAPID keys are missing)', 503);
    return { key };
  }),
);
// This server's own accounts keep subscriptions in SQLite. On Amplify the browser writes its row in Postgres itself.
api.put(
  '/push/subscription',
  h(async (req) => {
    rememberHost(req);
    savePushSubscription(requireUser(req).id, parseSubscription(req.body), str(req.headers['user-agent']));
    return { ok: true };
  }),
);
api.delete(
  '/push/subscription',
  h(async (req) => {
    const endpoint = req.body?.endpoint;
    if (!isPushEndpoint(endpoint)) throw new PushError('Not a supported push service');
    deletePushSubscription(requireUser(req).id, endpoint);
    return { ok: true };
  }),
);

/** The signed-in user's devices: an Amplify session JWT reads them from Postgres, a server token from SQLite. */
async function pushStoreFor(req: Request): Promise<PushStore> {
  const token = bearer(req);
  if (process.env.AMPLIFY_BACKEND_URL && token && token.split('.').length === 3) return amplifyPushStore(token);
  const userId = requireUser(req).id;
  return {
    list: async () => listPushSubscriptions(userId),
    remove: async (endpoint) => deletePushSubscription(userId, endpoint),
  };
}

/** Contact push services may use about this sender: VAPID_SUBJECT, else this site's own address. */
let lastHost = '';
const validHost = (host: string | undefined) => !!host && host !== 'localhost' && /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host) && host.includes('.');
const rememberHost = (req?: Request) => {
  if (validHost(req?.hostname)) lastHost = req!.hostname;
};
const pushSubject = (req?: Request) => {
  rememberHost(req);
  const host = validHost(req?.hostname) ? req!.hostname : lastHost || 'localhost';
  return process.env.VAPID_SUBJECT?.trim() || `https://${host}`;
};

api.post(
  '/push/test',
  authRateLimit,
  h(async (req) => {
    const store = await pushStoreFor(req);
    const result = await sendToAll(
      store,
      { title: 'StonksView', body: 'Test notification: push notifications work on this device.', url: '/settings', tag: 'test' },
      pushSubject(req),
    );
    if (!result.sent && result.errors.length) throw new PushError(result.errors[0], 502);
    return result;
  }),
);

// The notification list (this server's own accounts; on Amplify the browser reads push_log itself).
api.get('/push/log', h(async (req) => listPushLog(requireUser(req).id, clamp(int(req.query.limit), 200, 1, 500))));
api.delete(
  '/push/log',
  h(async (req) => {
    clearPushLog(requireUser(req).id);
    return { ok: true };
  }),
);

// --- notification checker (server/notify/): price alerts, moves, earnings and more, pushed while the app is closed.
const AMPLIFY = !!process.env.AMPLIFY_BACKEND_URL;
const notifyDb = AMPLIFY ? amplifyNotifyDb : sqliteNotifyDb;
let notifyRunning = false;
async function notifyRun(req?: Request) {
  if (notifyRunning) return { skipped: 'a run is already in progress' };
  notifyRunning = true;
  try {
    return await runNotifications(notifyDb, { subject: pushSubject(req) });
  } finally {
    notifyRunning = false;
  }
}
/** Server-operator calls (the notification scheduler, reading diagnostics) carry NOTIFY_SECRET in x-notify-secret. */
const requireOperator = (req: Request) => {
  if (!hasOperatorSecret(req)) throw new AuthError('Not allowed', 403);
};
// Amplify runs nothing on a schedule: an outside scheduler (EventBridge) calls this every minute with the secret.
api.post(
  '/notify/run',
  h(async (req) => {
    requireOperator(req);
    // The same minute tick files new diagnostics reports as GitHub issues (server/diagIssues.ts); its failure must
    // never hold up notifications, so it runs after them and only logs.
    const result = await notifyRun(req);
    const diag = await fileNewDiagIssues().catch((e) => {
      console.warn(`[diag] filing issues failed: ${(e as Error).message}`);
      return { error: (e as Error).message };
    });
    return diag ? { ...result, diag } : result;
  }),
);

// Diagnostics reports (Settings > Diagnostics): read by the operator (scripts/fetch-diag.mjs). On Amplify the
// phone writes them to the database itself; the local server stores them for signed-in users.
api.get(
  '/diag',
  h(async (req) => {
    requireOperator(req);
    return listDiagReports(clamp(int(req.query.limit), 5, 1, 50), req.query.images !== '0', str(req.query.since));
  }),
);
api.post(
  '/diag',
  h(async (req) => {
    if (process.env.AMPLIFY_BACKEND_URL) throw new AuthError('Reports are stored in the database here', 400);
    const u = requireUser(req);
    return saveLocalDiagReport(req.body?.report, req.body?.images, u.username);
  }),
);

api.use((_req, res) => res.status(404).json({ error: 'Not found' }));
app.use('/api', api);

// --- static client
const dist = path.resolve('dist');
if (existsSync(dist)) {
  app.use(
    express.static(dist, {
      index: false,
      setHeaders: (res, file) => {
        if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }),
  );
  // Client routes get the app shell. A missing build file (an old /assets/*.js chunk after a rebuild) stays a 404,
  // so a browser or the service worker never caches HTML in place of a script. Symbols may contain dots (BRK.B).
  app.get(/^\/(?!api\/|ws(?:\/|$)|assets\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = err instanceof YahooError || err instanceof AuthError || err instanceof PushError ? err.status : 500;
  const message = err instanceof Error ? err.message : 'Server error';
  if (status >= 500) console.error('[api]', message);
  res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
});

const server = createServer(app);
const hub = new StreamHub();
hub.attach(server, (req) => hasSiteAccess(req.headers.authorization, new URL(req.url ?? '/', 'http://x').searchParams.get('token')));

const port = Number(process.env.PORT ?? 3001);
// HOST is set by hosts that need a specific interface (Amplify's Node.js adapter); unset listens on all.
server.listen(port, process.env.HOST || undefined, () => {
  console.log(`StonksView server listening on http://localhost:${port}`);
  yahoo.warmup();
  // A self-hosted server checks notifications itself, every minute (it does nothing until a device turns push on).
  if (!AMPLIFY && process.env.DISABLE_NOTIFY !== '1' && vapidPublicKey())
    setInterval(() => {
      notifyRun().then(
        (r) => 'errors' in r && r.errors.length && console.warn('[notify]', r.errors.slice(0, 3).join('; ')),
        (e) => console.warn('[notify]', (e as Error).message),
      );
    }, 60_000).unref();
});
