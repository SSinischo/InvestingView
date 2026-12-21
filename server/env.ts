// Loaded first so every module sees variables from an optional .env file.
import { accessSync, constants, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

if (existsSync('.env')) process.loadEnvFile('.env');

/**
 * Writable folder for the SQLite database and logo cache: DATA_DIR (default ./data). Serverless hosts such as
 * Amplify run the code from a read-only directory, so fall back to the OS temp folder there; it is per instance
 * and not persistent, so accounts and synced state only last as long as that instance.
 */
export const DATA_DIR = (() => {
  const wanted = path.resolve(process.env.DATA_DIR ?? 'data');
  try {
    mkdirSync(wanted, { recursive: true });
    accessSync(wanted, constants.W_OK);
    return wanted;
  } catch (e) {
    const fallback = path.join(tmpdir(), 'stockview');
    mkdirSync(fallback, { recursive: true });
    console.warn(`[data] ${wanted} is not writable (${(e as NodeJS.ErrnoException).code}); using ${fallback}, which is not persistent`);
    return fallback;
  }
})();
