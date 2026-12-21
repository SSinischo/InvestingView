// Low-level Yahoo Finance client: manages cookie + crumb, concurrency and retries.
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];

class Semaphore {
  private queue: (() => void)[] = [];
  private active = 0;
  constructor(private max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    while (this.active >= this.max) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

export class YahooError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

class YahooClient {
  private cookie = '';
  private crumb = '';
  private sessionPromise: Promise<void> | null = null;
  private sessionTime = 0;
  private sem = new Semaphore(Number(process.env.YAHOO_CONCURRENCY ?? 10));
  private hostIdx = 0;

  private async refreshSession() {
    let cookie = '';
    try {
      const r = await fetch('https://fc.yahoo.com', {
        headers: { 'User-Agent': UA },
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      cookie = r.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
    } catch {
      /* fc.yahoo.com sometimes fails DNS; fall back to the consent-free finance page */
    }
    if (!cookie) {
      const r = await fetch('https://finance.yahoo.com/', {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(10_000),
      });
      cookie = r.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
    }
    let lastStatus = 502;
    for (const host of HOSTS) {
      try {
        const r = await fetch(`${host}/v1/test/getcrumb`, {
          headers: { 'User-Agent': UA, cookie },
          signal: AbortSignal.timeout(10_000),
        });
        lastStatus = r.status;
        const crumb = (await r.text()).trim();
        if (r.ok && crumb && !crumb.includes('<') && !crumb.includes(' ')) {
          this.cookie = cookie;
          this.crumb = crumb;
          this.sessionTime = Date.now();
          return;
        }
      } catch {
        /* try next host */
      }
    }
    throw new YahooError(`Unable to obtain Yahoo crumb (status ${lastStatus})`);
  }

  private async ensureSession(force = false, failedCrumb?: string) {
    // If another concurrent request already refreshed the crumb since our failed attempt, reuse it.
    if (force && failedCrumb && this.crumb && this.crumb !== failedCrumb) return;
    if (!force && this.crumb && Date.now() - this.sessionTime < 6 * 3600_000) return;
    if (!this.sessionPromise) {
      this.sessionPromise = this.refreshSession().finally(() => {
        this.sessionPromise = null;
      });
    }
    await this.sessionPromise;
  }

  /** Pre-warm cookie + crumb in the background so the first API call has no cold-start delay. */
  warmup() {
    this.ensureSession().catch(() => {});
  }

  /** Perform a request against query1/query2. `path` begins with "/". */
  async request<T = any>(
    path: string,
    opts: { params?: Record<string, string | number | boolean | undefined>; body?: unknown; crumb?: boolean } = {},
  ): Promise<T> {
    const useCrumb = opts.crumb !== false;
    return this.sem.run(async () => {
      let lastErr: unknown;
      let usedCrumb = '';
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          if (useCrumb) await this.ensureSession(attempt > 0 && lastErr instanceof YahooError && lastErr.status === 401, usedCrumb);
          usedCrumb = this.crumb;
          const host = HOSTS[this.hostIdx++ % HOSTS.length];
          const url = new URL(host + path);
          for (const [k, v] of Object.entries(opts.params ?? {})) {
            if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
          }
          if (useCrumb && this.crumb) url.searchParams.set('crumb', this.crumb);
          const res = await fetch(url, {
            method: opts.body ? 'POST' : 'GET',
            headers: {
              'User-Agent': UA,
              Accept: 'application/json',
              ...(useCrumb ? { cookie: this.cookie } : {}),
              ...(opts.body ? { 'content-type': 'application/json' } : {}),
            },
            body: opts.body ? JSON.stringify(opts.body) : undefined,
            signal: AbortSignal.timeout(15_000),
          });
          if (res.status === 401 || res.status === 403) {
            lastErr = new YahooError(`Yahoo auth failed (${res.status})`, 401);
            continue;
          }
          if (res.status === 429) {
            lastErr = new YahooError('Yahoo rate limit hit', 429);
            await new Promise((r) => setTimeout(r, 750 * (attempt + 1)));
            continue;
          }
          const text = await res.text();
          let json: any;
          try {
            json = JSON.parse(text);
          } catch {
            throw new YahooError(`Invalid JSON from Yahoo (${res.status})`, res.status >= 400 ? res.status : 502);
          }
          if (!res.ok) {
            const msg =
              json?.chart?.error?.description ??
              json?.finance?.error?.description ??
              json?.quoteSummary?.error?.description ??
              `Yahoo request failed (${res.status})`;
            throw new YahooError(msg, res.status === 404 ? 404 : res.status === 400 ? 400 : 502);
          }
          return json as T;
        } catch (e) {
          lastErr = e;
          if (e instanceof YahooError && (e.status === 404 || e.status === 400)) throw e;
          if (attempt < 2) await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        }
      }
      // Never leak upstream 401/403 as HTTP 401 to the browser (client treats 401 as signed-out).
      if (lastErr instanceof YahooError && (lastErr.status === 401 || lastErr.status === 403)) {
        throw new YahooError(lastErr.message, 502);
      }
      throw lastErr instanceof Error ? lastErr : new YahooError(String(lastErr));
    });
  }
}

export const yahoo = new YahooClient();
export const USER_AGENT = UA;
