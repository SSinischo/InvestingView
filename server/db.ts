// User accounts + per-user state sync (watchlists, layouts, drawings, alerts...).
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import path from 'node:path';
import { DATA_DIR } from './env.ts';
import type { PushSubscriptionRecord } from '../shared/types.ts';
import type { NotifyEvent, NotifyLogEntry } from '../shared/notify.ts';
import { STATE_KEYS, type NotifyDb } from './notify/store.ts';

const db = new DatabaseSync(path.join(DATA_DIR, 'stockview.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL COLLATE NOCASE,
    pass_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS state (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated INTEGER NOT NULL,
    PRIMARY KEY (user_id, key)
  );
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT,
    created INTEGER NOT NULL,
    updated INTEGER NOT NULL,
    PRIMARY KEY (user_id, endpoint)
  );
  CREATE TABLE IF NOT EXISTS push_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    url TEXT NOT NULL,
    symbol TEXT,
    data TEXT,
    pushed INTEGER NOT NULL DEFAULT 0,
    created INTEGER NOT NULL,
    UNIQUE (user_id, key)
  );
  CREATE INDEX IF NOT EXISTS push_log_user_created ON push_log (user_id, created);
  CREATE TABLE IF NOT EXISTS push_runtime (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated INTEGER NOT NULL
  );
`);

const scryptAsync = promisify(scrypt) as (password: string, salt: string, keylen: number) => Promise<Buffer>;
// Hashing runs on the libuv threadpool so logins don't block live streaming.
const hash = async (password: string, salt: string) => (await scryptAsync(password, salt, 64)).toString('hex');

export class AuthError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

function newSession(userId: number) {
  const token = randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created) VALUES (?, ?, ?)').run(token, userId, Date.now());
  return token;
}

export function userCount(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
}

export async function register(username: unknown, password: unknown) {
  const u = typeof username === 'string' ? username.trim() : '';
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(u)) throw new AuthError('Username must be 3-32 letters, digits, _ . -');
  if (typeof password !== 'string' || password.length < 6) throw new AuthError('Password must be at least 6 characters');
  if (password.length > 1024) throw new AuthError('Password is too long');
  const allow = process.env.ALLOW_REGISTRATION ?? 'first';
  const open = allow === 'true' || (allow === 'first' && userCount() === 0);
  if (!open) throw new AuthError('Registration is disabled on this server', 403);
  if (db.prepare('SELECT id FROM users WHERE username = ?').get(u)) throw new AuthError('Username already taken');
  const salt = randomBytes(16).toString('hex');
  const passHash = await hash(password, salt);
  // Re-check after the async hash so two concurrent "first" registrations can't both succeed.
  if (allow === 'first' && userCount() > 0) throw new AuthError('Registration is disabled on this server', 403);
  try {
    const r = db
      .prepare('INSERT INTO users (username, pass_hash, salt, created) VALUES (?, ?, ?, ?)')
      .run(u, passHash, salt, Date.now());
    const id = Number(r.lastInsertRowid);
    return { token: newSession(id), user: { id, username: u } };
  } catch (e) {
    if (/UNIQUE/i.test(String((e as Error)?.message ?? e))) throw new AuthError('Username already taken');
    throw e;
  }
}

export async function login(username: unknown, password: unknown) {
  if (typeof username !== 'string' || typeof password !== 'string' || password.length > 1024)
    throw new AuthError('Invalid username or password', 401);
  const u = db.prepare('SELECT id, username, pass_hash, salt FROM users WHERE username = ?').get(username.trim()) as
    | { id: number; username: string; pass_hash: string; salt: string }
    | undefined;
  if (!u) throw new AuthError('Invalid username or password', 401);
  const a = Buffer.from(await hash(password, u.salt), 'hex');
  const b = Buffer.from(u.pass_hash, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new AuthError('Invalid username or password', 401);
  return { token: newSession(u.id), user: { id: u.id, username: u.username } };
}

export function logout(token: string) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export function userFromToken(token: string | undefined) {
  if (!token) return null;
  return (
    (db
      .prepare('SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?')
      .get(token) as { id: number; username: string } | undefined) ?? null
  );
}

export function getState(userId: number) {
  const rows = db.prepare('SELECT key, value, updated FROM state WHERE user_id = ?').all(userId) as {
    key: string;
    value: string;
    updated: number;
  }[];
  return Object.fromEntries(rows.map((r) => [r.key, { value: JSON.parse(r.value), updated: r.updated }]));
}

export function putState(userId: number, key: string, value: unknown) {
  if (!/^[a-z0-9_-]{1,64}$/i.test(key)) throw new AuthError('Invalid key');
  if (value === undefined) throw new AuthError('Missing state value', 400);
  const json = JSON.stringify(value);
  if (json.length > 20_000_000) throw new AuthError('State too large', 413);
  const updated = Date.now();
  db.prepare(
    'INSERT INTO state (user_id, key, value, updated) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated = excluded.updated',
  ).run(userId, key, json, updated);
  return updated;
}

// --- push subscriptions (devices that turned on notifications)
export function savePushSubscription(userId: number, sub: PushSubscriptionRecord, userAgent?: string) {
  const now = Date.now();
  db.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent, updated = excluded.updated`,
  ).run(userId, sub.endpoint, sub.p256dh, sub.auth, userAgent?.slice(0, 512) ?? null, now, now);
}

export function deletePushSubscription(userId: number, endpoint: string) {
  db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(userId, endpoint);
}

export function listPushSubscriptions(userId: number): PushSubscriptionRecord[] {
  return db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?').all(userId) as unknown as PushSubscriptionRecord[];
}

// --- notification log (what the notification checker found and sent)
type LogRow = { id: number; key: string; kind: string; title: string; body: string; url: string; symbol: string | null; data: string | null; pushed: number; created: number };

export function listPushLog(userId: number, limit = 200): NotifyLogEntry[] {
  const rows = db.prepare('SELECT * FROM push_log WHERE user_id = ? ORDER BY created DESC, id DESC LIMIT ?').all(userId, limit) as unknown as LogRow[];
  return rows.map((r) => ({
    id: r.id,
    key: r.key,
    kind: r.kind as NotifyLogEntry['kind'],
    title: r.title,
    body: r.body,
    url: r.url,
    symbol: r.symbol ?? undefined,
    data: r.data ? JSON.parse(r.data) : undefined,
    pushed: !!r.pushed,
    createdAt: r.created,
  }));
}

export function clearPushLog(userId: number) {
  db.prepare('DELETE FROM push_log WHERE user_id = ?').run(userId);
}

/** The notification checker's storage on a self-hosted server. */
export const sqliteNotifyDb: NotifyDb = {
  async users() {
    const subs = db.prepare('SELECT user_id, endpoint, p256dh, auth FROM push_subscriptions').all() as unknown as (PushSubscriptionRecord & { user_id: number })[];
    const byUser = new Map<number, PushSubscriptionRecord[]>();
    for (const { user_id, ...sub } of subs) byUser.set(user_id, [...(byUser.get(user_id) ?? []), sub]);
    const getKeys = db.prepare(`SELECT key, value FROM state WHERE user_id = ? AND key IN (${STATE_KEYS.map(() => '?').join(',')})`);
    return [...byUser].map(([userId, list]) => ({
      owner: String(userId),
      subs: list,
      state: Object.fromEntries((getKeys.all(userId, ...STATE_KEYS) as { key: string; value: string }[]).map((r) => [r.key, JSON.parse(r.value)])),
    }));
  },
  async getRuntime(key) {
    const r = db.prepare('SELECT value FROM push_runtime WHERE key = ?').get(key) as { value: string } | undefined;
    return r ? JSON.parse(r.value) : undefined;
  },
  async setRuntime(key, value) {
    db.prepare('INSERT INTO push_runtime (key, value, updated) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated = excluded.updated').run(
      key,
      JSON.stringify(value),
      Date.now(),
    );
  },
  async insertEvents(owner, events: NotifyEvent[]) {
    const ins = db.prepare(
      'INSERT INTO push_log (user_id, key, kind, title, body, url, symbol, data, pushed, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?) ON CONFLICT(user_id, key) DO NOTHING',
    );
    const added = new Set<string>();
    const now = Date.now();
    for (const e of events) {
      const r = ins.run(Number(owner), e.key, e.kind, e.title, e.body, e.url, e.symbol ?? null, e.data ? JSON.stringify(e.data) : null, now);
      if (r.changes) added.add(e.key);
    }
    return added;
  },
  async markPushed(owner, keys) {
    const up = db.prepare('UPDATE push_log SET pushed = 1 WHERE user_id = ? AND key = ?');
    for (const k of keys) up.run(Number(owner), k);
  },
  async countSince(owner, since, opts = {}) {
    let sql = 'SELECT COUNT(*) AS n FROM push_log WHERE user_id = ? AND created >= ?';
    const args: (number | string)[] = [Number(owner), since];
    if (opts.kind) {
      sql += ' AND kind = ?';
      args.push(opts.kind);
    }
    if (opts.pushed) sql += ' AND pushed = 1';
    return (db.prepare(sql).get(...args) as { n: number }).n;
  },
  async removeSubscription(owner, endpoint) {
    deletePushSubscription(Number(owner), endpoint);
  },
};
