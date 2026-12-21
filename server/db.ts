// User accounts + per-user state sync (watchlists, layouts, drawings, alerts...).
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import path from 'node:path';
import { DATA_DIR } from './env.ts';
import type { PushSubscriptionRecord } from '../shared/types.ts';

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

export async function register(username: string, password: string) {
  username = username?.trim();
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username ?? '')) throw new AuthError('Username must be 3-32 letters, digits, _ . -');
  if (!password || password.length < 6) throw new AuthError('Password must be at least 6 characters');
  const allow = process.env.ALLOW_REGISTRATION ?? 'first';
  if (allow === 'false' || (allow === 'first' && userCount() > 0))
    throw new AuthError('Registration is disabled on this server', 403);
  if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) throw new AuthError('Username already taken');
  const salt = randomBytes(16).toString('hex');
  const passHash = await hash(password, salt);
  // Re-check after the async hash so two concurrent "first" registrations can't both succeed.
  if (allow === 'first' && userCount() > 0) throw new AuthError('Registration is disabled on this server', 403);
  const r = db
    .prepare('INSERT INTO users (username, pass_hash, salt, created) VALUES (?, ?, ?, ?)')
    .run(username, passHash, salt, Date.now());
  const id = Number(r.lastInsertRowid);
  return { token: newSession(id), user: { id, username } };
}

export async function login(username: string, password: string) {
  const u = db.prepare('SELECT id, username, pass_hash, salt FROM users WHERE username = ?').get(username ?? '') as
    | { id: number; username: string; pass_hash: string; salt: string }
    | undefined;
  if (!u) throw new AuthError('Invalid username or password', 401);
  const a = Buffer.from(await hash(password ?? '', u.salt), 'hex');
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
