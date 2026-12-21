import { createECDH, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { generateVAPIDKeys } from 'web-push';
import type { PushSubscriptionRecord } from '../shared/types.ts';

// http_ece is web-push's own encryption library; here it decrypts what a device would receive.
const ece = createRequire(import.meta.url)('http_ece') as {
  decrypt(buf: Buffer, opts: { version: string; privateKey: ReturnType<typeof createECDH>; authSecret: Buffer }): Buffer;
};

const vapid = generateVAPIDKeys();
let push: typeof import('./push.ts');

beforeAll(async () => {
  process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
  process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
  push = await import('./push.ts');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A device's subscription keys, as a browser would create them. */
function device(endpoint = 'https://web.push.apple.com/QAbc123') {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const authSecret = randomBytes(16);
  const sub: PushSubscriptionRecord = {
    endpoint,
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: authSecret.toString('base64url'),
  };
  return { sub, ecdh, authSecret };
}

const jwtClaims = (authorization: string) => {
  const token = /t=([^,\s]+)/.exec(authorization)![1];
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
};

describe('isPushEndpoint', () => {
  it('accepts the browsers’ push services', () => {
    for (const url of [
      'https://web.push.apple.com/QAbc',
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ])
      expect(push.isPushEndpoint(url), url).toBe(true);
  });

  it('refuses anything else, so a stored row can’t point the server at another site', () => {
    for (const url of [
      'http://web.push.apple.com/QAbc',
      'https://web.push.apple.com:8443/QAbc',
      'https://push.apple.com.evil.example/x',
      'https://evilpush.apple.com.example/x',
      'https://localhost/x',
      'https://169.254.169.254/latest',
      'not a url',
      42,
      `https://web.push.apple.com/${'a'.repeat(1100)}`,
    ])
      expect(push.isPushEndpoint(url), String(url).slice(0, 60)).toBe(false);
  });
});

describe('parseSubscription', () => {
  it('reads PushSubscription.toJSON() and the flattened record', () => {
    const { sub } = device();
    expect(push.parseSubscription({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } })).toEqual(sub);
    expect(push.parseSubscription(sub)).toEqual(sub);
  });

  it('rejects bad input', () => {
    const { sub } = device();
    expect(() => push.parseSubscription(null)).toThrow();
    expect(() => push.parseSubscription({ ...sub, endpoint: 'https://example.com/x' })).toThrow(/push service/);
    expect(() => push.parseSubscription({ ...sub, p256dh: 'not base64!' })).toThrow(/key/);
    expect(() => push.parseSubscription({ ...sub, auth: 'x'.repeat(65) })).toThrow(/secret/);
  });
});

describe('buildPushRequest', () => {
  it('encrypts the payload for the device and signs it with the server’s VAPID key', () => {
    const { sub, ecdh, authSecret } = device();
    const payload = { title: 'StonksView', body: 'Test', url: '/settings', tag: 'test' };
    const req = push.buildPushRequest(sub, payload, 'https://stocks.example.com');

    expect(req.endpoint).toBe(sub.endpoint);
    expect(req.method).toBe('POST');
    expect(req.headers['Content-Encoding']).toBe('aes128gcm');
    expect(req.headers.Urgency).toBe('high');
    expect(Number(req.headers.TTL)).toBeGreaterThan(0);

    const plain = ece.decrypt(Buffer.from(req.body!), { version: 'aes128gcm', privateKey: ecdh, authSecret });
    expect(JSON.parse(plain.toString())).toEqual(payload);

    const auth = String(req.headers.Authorization);
    expect(auth).toContain(`k=${vapid.publicKey}`);
    const claims = jwtClaims(auth);
    expect(claims.aud).toBe('https://web.push.apple.com');
    expect(claims.sub).toBe('https://stocks.example.com');
    expect(claims.exp * 1000).toBeGreaterThan(Date.now());
  });
});

describe('sendToAll', () => {
  it('counts deliveries, deletes subscriptions the push service no longer knows, and reports other failures', async () => {
    const ok = device('https://web.push.apple.com/ok');
    const gone = device('https://fcm.googleapis.com/fcm/send/gone');
    const broken = device('https://updates.push.services.mozilla.com/wpush/v2/broken');
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/ok')) return new Response(null, { status: 201 });
      if (url.endsWith('/gone')) return new Response(null, { status: 410 });
      return new Response('BadJwtToken', { status: 403 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const removed: string[] = [];
    const store = {
      list: async () => [ok.sub, gone.sub, broken.sub],
      remove: async (endpoint: string) => void removed.push(endpoint),
    };

    const r = await push.sendToAll(store, { title: 'x' }, 'https://stocks.example.com');

    expect(r.sent).toBe(1);
    expect(r.removed).toBe(1);
    expect(removed).toEqual([gone.sub.endpoint]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/403.*BadJwtToken/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('never posts to an endpoint that isn’t a push service', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const bad = { ...device().sub, endpoint: 'https://169.254.169.254/latest/meta-data' };
    const removed: string[] = [];
    const r = await push.sendToAll({ list: async () => [bad], remove: async (e) => void removed.push(e) }, { title: 'x' }, 'https://s.example');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(r).toEqual({ sent: 0, removed: 1, errors: [] });
  });
});
