// The notification checker's storage on Amplify: Postgres read and written as service_role (server code only).
// Deployed code signs requests with the environment's role, which the default scoped mode allows to connect.
import type { NotifyEvent } from '../../shared/notify.ts';
import type { PushSubscriptionRecord } from '../../shared/types.ts';
import { STATE_KEYS, type NotifyDb, type NotifyUserRow } from './store.ts';

let client: Promise<any> | null = null;

/** A service_role client: it bypasses row level security, so it never serves a user's own request. */
export function admin(): Promise<any> {
  client ??= (async () => {
    const url = process.env.AMPLIFY_BACKEND_URL;
    if (!url) throw new Error('AMPLIFY_BACKEND_URL is not set');
    const [{ createClient }, { defaultChainCredentialsProvider }] = await Promise.all([
      import('@aws-amplifygen3/backend-client-js'),
      import('@aws-amplifygen3/auth-js/server'),
    ]);
    return createClient(url, { awsCredentialsProvider: defaultChainCredentialsProvider('notifications') } as any);
  })().catch((e) => {
    client = null;
    throw e;
  });
  return client;
}

const fail = (what: string, error: { message?: string } | null) => {
  if (error) throw new Error(`${what}: ${error.message ?? 'failed'}`);
};

export const amplifyNotifyDb: NotifyDb = {
  async users() {
    const b = await admin();
    const subs = await b.from('push_subscriptions').select('owner_id, endpoint, p256dh, auth');
    fail('push_subscriptions', subs.error);
    const byOwner = new Map<string, PushSubscriptionRecord[]>();
    for (const { owner_id, ...sub } of (subs.data ?? []) as (PushSubscriptionRecord & { owner_id: string })[])
      byOwner.set(owner_id, [...(byOwner.get(owner_id) ?? []), sub]);
    if (!byOwner.size) return [];
    const st = await b.from('user_state').select('owner_id, key, value').in('owner_id', [...byOwner.keys()]).in('key', STATE_KEYS);
    fail('user_state', st.error);
    const state = new Map<string, Record<string, unknown>>();
    for (const r of (st.data ?? []) as { owner_id: string; key: string; value: unknown }[])
      state.set(r.owner_id, { ...(state.get(r.owner_id) ?? {}), [r.key]: r.value });
    return [...byOwner].map(([owner, list]): NotifyUserRow => ({ owner, subs: list, state: state.get(owner) ?? {} }));
  },
  async getRuntime(key) {
    const b = await admin();
    const { data, error } = await b.from('push_runtime').select('value').eq('key', key).maybeSingle();
    fail('push_runtime', error);
    return data?.value;
  },
  async setRuntime(key, value) {
    const b = await admin();
    const { error } = await b.from('push_runtime').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    fail('push_runtime', error);
  },
  async insertEvents(owner, events: NotifyEvent[]) {
    if (!events.length) return new Set();
    const b = await admin();
    const rows = events.map((e) => ({
      owner_id: owner,
      key: e.key,
      kind: e.kind,
      title: e.title,
      body: e.body,
      url: e.url,
      symbol: e.symbol ?? null,
      data: e.data ?? null,
    }));
    // ignoreDuplicates: rows whose key was logged before are skipped, and only the new ones come back.
    const { data, error } = await b.from('push_log').upsert(rows, { onConflict: 'owner_id,key', ignoreDuplicates: true }).select('key');
    fail('push_log', error);
    return new Set(((data ?? []) as { key: string }[]).map((r) => r.key));
  },
  async markPushed(owner, keys) {
    if (!keys.length) return;
    const b = await admin();
    const { error } = await b.from('push_log').update({ pushed: true }).eq('owner_id', owner).in('key', keys);
    fail('push_log', error);
  },
  async countSince(owner, since, opts = {}) {
    const b = await admin();
    let q = b.from('push_log').select('id', { count: 'exact', head: true }).eq('owner_id', owner).gte('created_at', new Date(since).toISOString());
    if (opts.kind) q = q.eq('kind', opts.kind);
    if (opts.pushed) q = q.eq('pushed', true);
    const { count, error } = await q;
    fail('push_log', error);
    return count ?? 0;
  },
  async removeSubscription(owner, endpoint) {
    const b = await admin();
    await b.from('push_subscriptions').delete().eq('owner_id', owner).eq('endpoint', endpoint);
  },
};
