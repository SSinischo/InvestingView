// Web Push: notifications to devices that turned them on in Settings, delivered even while the app is closed.
// Works in desktop browsers and, on iPhone and iPad (iOS 16.4+), in the app opened from the Home Screen.
// The server signs each message with its VAPID key pair; the browser's push service (Apple, Google, Mozilla,
// Microsoft) delivers it to the device, where public/sw.js shows it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';
import type { PushSubscriptionRecord } from '../shared/types.ts';
import { DATA_DIR } from './env.ts';

export class PushError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export interface PushPayload {
  title: string;
  body?: string;
  /** App path the notification opens, e.g. /symbol/AAPL. */
  url?: string;
  /** A newer notification with the same tag replaces the older one on the device. */
  tag?: string;
}

/**
 * Hosts of the browsers' push services. Endpoints are written by users (their subscription rows), so the server
 * only ever posts to these, never to an arbitrary URL.
 */
const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

export function isPushEndpoint(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 1024) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.test(u.hostname);
  } catch {
    return false;
  }
}

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

/** Validates a subscription sent by a browser (PushSubscription.toJSON() or the flattened record). */
export function parseSubscription(v: unknown): PushSubscriptionRecord {
  const o = (v ?? {}) as { endpoint?: unknown; p256dh?: unknown; auth?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const p256dh = o.p256dh ?? o.keys?.p256dh;
  const auth = o.auth ?? o.keys?.auth;
  if (!isPushEndpoint(o.endpoint)) throw new PushError('Not a supported push service');
  if (typeof p256dh !== 'string' || p256dh.length > 256 || !B64URL.test(p256dh)) throw new PushError('Invalid subscription key');
  if (typeof auth !== 'string' || auth.length > 64 || !B64URL.test(auth)) throw new PushError('Invalid subscription secret');
  return { endpoint: o.endpoint, p256dh, auth };
}

// ------------------------------------------------------------------ VAPID keys

type Keys = { publicKey: string; privateKey: string };
let keys: Keys | null | undefined;

/**
 * VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY, or on a self-hosted server a pair generated once and kept in DATA_DIR.
 * Serverless hosts (Amplify) must set both: their instances share no disk, so each would generate its own pair
 * and devices subscribed under one would be refused by the others.
 */
function vapidKeys(): Keys | null {
  if (keys !== undefined) return keys;
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (publicKey && privateKey) return (keys = { publicKey, privateKey });
  if (process.env.AMPLIFY_APP_NAME || process.env.AMPLIFY_BACKEND_URL) return (keys = null);
  const file = path.join(DATA_DIR, 'vapid.json');
  try {
    if (existsSync(file)) {
      const k = JSON.parse(readFileSync(file, 'utf8')) as Partial<Keys>;
      if (k.publicKey && k.privateKey) return (keys = { publicKey: k.publicKey, privateKey: k.privateKey });
    }
  } catch {
    /* unreadable: make a new pair */
  }
  const k = generateVAPIDKeys();
  writeFileSync(file, JSON.stringify(k), { mode: 0o600 });
  console.log(`[push] generated VAPID keys in ${file}`);
  return (keys = k);
}

/** The key browsers subscribe with, or null when push isn't set up on this server. */
export const vapidPublicKey = () => vapidKeys()?.publicKey ?? null;

// ------------------------------------------------------------------ sending

/** Seconds the push service keeps trying an undelivered message (a phone that's off or has no signal). */
const DEFAULT_TTL = 10 * 60;

/**
 * The HTTP request that delivers `payload` to one subscription: encrypted for that device and signed with the
 * server's VAPID key. `subject` is the contact push services may use about this sender (mailto: or https: URL).
 */
export function buildPushRequest(sub: PushSubscriptionRecord, payload: PushPayload, subject: string, ttl = DEFAULT_TTL) {
  const k = vapidKeys();
  if (!k) throw new PushError('Push notifications are not set up on this server (VAPID keys are missing)', 503);
  return generateRequestDetails(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    JSON.stringify(payload),
    { vapidDetails: { subject, publicKey: k.publicKey, privateKey: k.privateKey }, TTL: ttl, urgency: 'high' },
  );
}

/**
 * Sends one notification. 'gone' means the device unsubscribed or the subscription expired (or it isn't a push
 * service URL at all): delete it. Other refusals throw a PushError with the push service's status.
 */
export async function sendPush(sub: PushSubscriptionRecord, payload: PushPayload, subject: string): Promise<'sent' | 'gone'> {
  if (!isPushEndpoint(sub.endpoint)) return 'gone';
  let req: ReturnType<typeof buildPushRequest>;
  try {
    req = buildPushRequest(sub, payload, subject);
  } catch (e) {
    // Missing VAPID config is a server error; invalid subscription key/EC point means the stored row is corrupt.
    if (e instanceof PushError) throw e;
    return 'gone';
  }
  const res = await fetch(req.endpoint, {
    method: req.method,
    headers: req.headers as Record<string, string>,
    body: req.body ? new Uint8Array(req.body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  if (res.ok) return 'sent';
  if (res.status === 404 || res.status === 410) return 'gone';
  const detail = (await res.text().catch(() => '')).slice(0, 200);
  throw new PushError(`Push service refused the message (${res.status})${detail ? `: ${detail}` : ''}`, 502);
}

/** Where a user's subscriptions are kept: this server's SQLite, or Amplify's Postgres read as that user. */
export interface PushStore {
  list(): Promise<PushSubscriptionRecord[]>;
  remove(endpoint: string): Promise<void>;
}

export interface PushResult {
  sent: number;
  removed: number;
  errors: string[];
}

/** Sends `payload` to every device in `store`, deleting subscriptions that no longer exist. */
export async function sendToAll(store: PushStore, payload: PushPayload, subject: string): Promise<PushResult> {
  const subs = await store.list();
  const result: PushResult = { sent: 0, removed: 0, errors: [] };
  await Promise.all(
    subs.map(async (s) => {
      try {
        if ((await sendPush(s, payload, subject)) === 'sent') result.sent++;
        else {
          await store.remove(s.endpoint);
          result.removed++;
        }
      } catch (e) {
        result.errors.push((e as Error).message);
      }
    }),
  );
  return result;
}

/** A user's subscriptions in Amplify's Postgres, read with the user's own JWT so row level security applies. */
export async function amplifyPushStore(jwt: string): Promise<PushStore> {
  const url = process.env.AMPLIFY_BACKEND_URL;
  const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  if (!url || !key) throw new PushError('Accounts are not set up on this server', 503);
  const { createClient } = await import('@aws-amplifygen3/backend-client-js');
  const b = createClient(url, key, { webTokenProvider: async () => jwt });
  return {
    async list() {
      const { data, error, status } = await b.from('push_subscriptions').select('endpoint, p256dh, auth');
      if (error) throw new PushError(status === 401 ? 'Not signed in' : error.message, status === 401 ? 401 : 502);
      return (data ?? []) as PushSubscriptionRecord[];
    },
    async remove(endpoint) {
      await b.from('push_subscriptions').delete().eq('endpoint', endpoint);
    },
  };
}
