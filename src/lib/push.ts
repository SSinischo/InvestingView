// Browser side of push notifications (server/push.ts sends them, public/sw.js shows them).
import type { PushSubscriptionRecord } from '../../shared/types';
import { isStandalone } from '../hooks/common';
import { api } from './api';

const isIOS = () =>
  typeof navigator !== 'undefined' &&
  (/iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

/**
 * 'ok' where push works. 'needs-install' on iPhone and iPad in a Safari tab: iOS offers push only to the app
 * opened from the Home Screen. 'unsupported' elsewhere (old browsers, some in-app browsers).
 */
export function pushSupport(): 'ok' | 'needs-install' | 'unsupported' {
  if (typeof window === 'undefined') return 'unsupported';
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ok';
  return isIOS() && !isStandalone() ? 'needs-install' : 'unsupported';
}

let keyPromise: Promise<string> | null = null;
/** The server's VAPID public key (503 when push isn't set up there). Cached; a failure is retried next call. */
export function fetchPushKey(): Promise<string> {
  keyPromise ??= api<{ key: string }>('/push/key')
    .then((r) => r.key)
    .catch((e) => {
      keyPromise = null;
      throw e;
    });
  return keyPromise;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  // Production registers /sw.js at startup (main.tsx); register it here too so push also works in development.
  if (!(await navigator.serviceWorker.getRegistration())) await navigator.serviceWorker.register('/sw.js');
  return navigator.serviceWorker.ready;
}

/** This browser's current subscription, without registering anything. */
export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ok') return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export function toRecord(sub: PushSubscription): PushSubscriptionRecord {
  const j = sub.toJSON();
  return { endpoint: sub.endpoint, p256dh: j.keys?.p256dh ?? '', auth: j.keys?.auth ?? '' };
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const sameKey = (sub: PushSubscription, key: string) => {
  const k = sub.options.applicationServerKey;
  if (!k) return false;
  const a = new Uint8Array(k);
  const b = keyBytes(key);
  return a.length === b.length && a.every((v, i) => v === b[i]);
};

/**
 * Asks for permission and subscribes this browser. Call it straight from a tap with the key already fetched:
 * iOS shows the permission prompt only in direct response to a user action.
 */
export async function subscribePush(key: string): Promise<PushSubscriptionRecord> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted')
    throw new Error(permission === 'denied' ? 'Notifications are blocked for StonksView in this device’s settings.' : 'Notifications were not allowed.');
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  // Subscribed under another server key (keys were replaced): start over, or the server's pushes are refused.
  if (sub && !sameKey(sub, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  return toRecord(sub);
}

/** Unsubscribes this browser; returns the endpoint it had, so its stored row can be deleted too. */
export async function unsubscribePush(): Promise<string | null> {
  const sub = await currentPushSubscription();
  if (!sub) return null;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => {});
  return endpoint;
}
