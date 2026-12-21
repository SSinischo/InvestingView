// Resolve and cache company/crypto/flag logos from several free sources.
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cached } from './cache.ts';
import { getSummary } from './market.ts';
import { DATA_DIR } from './env.ts';

const DIR = path.join(DATA_DIR, 'logos');
const MISS = Buffer.from('miss');

const CURRENCY_FLAGS: Record<string, string> = {
  USD: 'us', EUR: 'eu', GBP: 'gb', JPY: 'jp', CHF: 'ch', CAD: 'ca', AUD: 'au', NZD: 'nz', CNY: 'cn', CNH: 'cn',
  HKD: 'hk', SGD: 'sg', SEK: 'se', NOK: 'no', DKK: 'dk', MXN: 'mx', BRL: 'br', INR: 'in', KRW: 'kr', ZAR: 'za',
  TRY: 'tr', PLN: 'pl', RUB: 'ru', TWD: 'tw', THB: 'th', ILS: 'il', CZK: 'cz', HUF: 'hu', IDR: 'id', PHP: 'ph',
};

const INDEX_FLAGS: Record<string, string> = {
  '^GSPC': 'us', '^DJI': 'us', '^IXIC': 'us', '^NDX': 'us', '^RUT': 'us', '^VIX': 'us', '^NYA': 'us', '^SOX': 'us',
  '^TNX': 'us', '^TYX': 'us', '^FVX': 'us', '^IRX': 'us', '^FTSE': 'gb', '^GDAXI': 'de', '^FCHI': 'fr',
  '^STOXX50E': 'eu', '^N225': 'jp', '^HSI': 'hk', '000001.SS': 'cn', '^BSESN': 'in', '^NSEI': 'in', '^GSPTSE': 'ca',
  '^AXJO': 'au', '^KS11': 'kr', '^TWII': 'tw', '^BVSP': 'br', '^MXX': 'mx', '^IBEX': 'es', '^AEX': 'nl', '^SSMI': 'ch',
};

async function tryFetch(url: string): Promise<{ data: Buffer; type: string } | null> {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return null;
    const type = (r.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!type.startsWith('image/') || type === 'image/svg+xml') return null;
    const data = Buffer.from(await r.arrayBuffer());
    if (data.length < 120) return null; // blank/placeholder images
    return { data, type };
  } catch {
    return null;
  }
}

function candidates(symbol: string): string[] {
  const s = symbol.toUpperCase();
  if (INDEX_FLAGS[s]) return [`https://flagcdn.com/w80/${INDEX_FLAGS[s]}.png`];
  if (s.endsWith('=X')) {
    const base = s.replace('=X', '').slice(0, 3);
    const cc = CURRENCY_FLAGS[base] ?? CURRENCY_FLAGS[s.replace('=X', '').slice(3, 6)];
    return cc ? [`https://flagcdn.com/w80/${cc}.png`] : [];
  }
  const crypto = s.match(/^([A-Z0-9]+)-(USD|USDT|EUR|GBP|BTC|ETH|CAD|JPY)$/);
  if (crypto) {
    const c = crypto[1].toLowerCase();
    return [
      `https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/128/color/${c}.png`,
      `https://assets.coincap.io/assets/icons/${c}@2x.png`,
    ];
  }
  if (s.endsWith('=F') || s.startsWith('^')) return [];
  const base = s.replace(/\.[A-Z]+$/, '').replace('-', '.');
  return [
    `https://raw.githubusercontent.com/nvstly/icons/main/ticker_icons/${encodeURIComponent(base)}.png`,
    `https://financialmodelingprep.com/image-stock/${encodeURIComponent(s)}.png`,
    `https://assets.parqet.com/logos/symbol/${encodeURIComponent(base)}?format=png`,
  ];
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9._=^-]/g, '_');

export async function getLogo(symbol: string): Promise<{ data: Buffer; type: string } | null> {
  const s = symbol.trim().toUpperCase();
  if (!/^[A-Z0-9._=^-]{1,24}$/.test(s) || s.endsWith('.TYPE')) return null;
  const baseName = safe(s);
  if (!baseName || baseName === '.' || baseName === '..' || baseName.includes('..')) return null;
  return cached(`logo:${s}`, 24 * 3600_000, async () => {
    await mkdir(DIR, { recursive: true });
    const dirResolved = path.resolve(DIR);
    const file = path.resolve(dirResolved, baseName);
    if (!file.startsWith(dirResolved + path.sep)) return null;
    try {
      const data = await readFile(file);
      if (data.equals(MISS)) {
        // Retry misses weekly in case a source adds the logo.
        if (Date.now() - (await stat(file)).mtimeMs < 7 * 86400_000) return null;
        throw new Error('stale miss');
      }
      const type = (await readFile(file + '.type', 'utf8').catch(() => 'image/png')) || 'image/png';
      return { data, type };
    } catch {
      /* not cached yet */
    }
    let found: { data: Buffer; type: string } | null = null;
    for (const url of candidates(s)) {
      found = await tryFetch(url);
      if (found) break;
    }
    if (!found && !s.startsWith('^') && !s.includes('=')) {
      // Fall back to the company's website favicon.
      try {
        const sum = await getSummary(s, ['assetProfile']);
        const site: string | undefined = sum?.assetProfile?.website;
        if (site) {
          const domain = new URL(site).hostname.replace(/^www\./, '');
          found = await tryFetch(`https://www.google.com/s2/favicons?domain=${domain}&sz=128`);
        }
      } catch {
        /* ignore */
      }
    }
    try {
      if (found) {
        await writeFile(file, found.data);
        await writeFile(file + '.type', found.type);
      } else {
        await writeFile(file, MISS);
      }
    } catch {
      /* disk cache unavailable; still serve the fetched logo */
    }
    return found;
  });
}
