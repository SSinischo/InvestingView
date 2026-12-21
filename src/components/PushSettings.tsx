import { useEffect, useState } from 'react';
import { BellRing, Send } from 'lucide-react';
import { ApiError } from '../lib/api';
import { currentPushSubscription, fetchPushKey, pushSupport, subscribePush, unsubscribePush } from '../lib/push';
import { disablePush, savePushSubscription, sendTestPush, useAuth } from '../store/sync';
import { toast } from './ui';
import { setPushOnHere } from '../store/notify';

type State = 'loading' | 'off' | 'on' | 'denied';

/** Settings > Notifications: push notifications for this device, which arrive even while the app is closed. */
export function PushSettings() {
  const user = useAuth((s) => s.user);
  const support = pushSupport();
  const [state, setState] = useState<State>('loading');
  const [key, setKey] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (support !== 'ok') return;
    let live = true;
    setKeyError(null);
    currentPushSubscription()
      .then((sub) => {
        const on = !!sub && !!user && Notification.permission === 'granted';
        setPushOnHere(on);
        if (live) setState(Notification.permission === 'denied' ? 'denied' : on ? 'on' : 'off');
      })
      .catch(() => live && setState('off'));
    // Fetched ahead of the tap: iOS shows the permission prompt only if nothing slow runs before it.
    fetchPushKey()
      .then((k) => live && setKey(k))
      .catch((e) => live && setKeyError(e instanceof ApiError && e.status === 503 ? 'not-configured' : (e as Error).message));
    return () => {
      live = false;
    };
  }, [support, user?.id, retryNonce]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast('Push notifications', (e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const turnOn = () =>
    run(async () => {
      if (!key) throw new Error('Still connecting to the server. Try again in a moment.');
      let sub;
      try {
        sub = await subscribePush(key);
      } catch (e) {
        if (Notification.permission === 'denied') setState('denied');
        throw e;
      }
      try {
        await savePushSubscription(sub);
      } catch (e) {
        // Don't leave an unsaved browser subscription behind, which would silence local alerts without server push.
        await unsubscribePush().catch(() => {});
        setPushOnHere(false);
        setState('off');
        throw e;
      }
      setState('on');
      setPushOnHere(true);
      toast('Push notifications on', 'Send a test to check that they arrive.', 'success');
    });

  const turnOff = () =>
    run(async () => {
      await disablePush();
      setState('off');
    });

  const test = () =>
    run(async () => {
      const r = await sendTestPush();
      if (!r.sent) throw new Error(r.removed ? 'This device’s subscription had expired. Turn push off and on again.' : 'No devices have push turned on.');
      toast('Test sent', `Sent to ${r.sent} device${r.sent === 1 ? '' : 's'}. It should arrive within a few seconds.`, 'success');
    });

  let body: React.ReactNode;
  if (support === 'needs-install')
    body = 'On iPhone and iPad, notifications work only in the app opened from the Home Screen. In Safari, tap Share, then Add to Home Screen, open StonksView from there and come back here.';
  else if (support === 'unsupported') body = 'This browser can’t receive push notifications.';
  else if (!user) body = 'Sign in (see Account & sync above) to turn on push notifications for this device.';
  else if (keyError === 'not-configured') body = 'Push notifications aren’t set up on this server yet (it has no VAPID keys).';
  else if (keyError)
    body = (
      <span className="flex flex-wrap items-center gap-2">
        <span>Couldn’t reach the server: {keyError}</span>
        <button className="btn-outline h-7 text-xs" onClick={() => setRetryNonce((n) => n + 1)}>
          Retry
        </button>
      </span>
    );
  else if (state === 'denied')
    body = 'Notifications are blocked for StonksView. Allow them in this device’s settings (iPhone: Settings, Notifications, StonksView), then come back here.';
  else if (state === 'loading') body = 'Checking…';

  return (
    <div className="mt-3 border-t border-line pt-3">
      <div className="flex items-center gap-2 font-medium">
        <BellRing size={16} className="text-accent" /> Push notifications
        {state === 'on' && user && support === 'ok' && <span className="rounded bg-up/15 px-1.5 py-0.5 text-xs text-up">On for this device</span>}
      </div>
      <p className="mt-1 text-sm text-muted">
        Reach this device even when StonksView is closed. Choose what you’re told about below; it applies to every device where push is on.
      </p>
      {body ? (
        <p className="mt-2 text-sm">{body}</p>
      ) : state === 'on' ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <button className="btn-primary" onClick={test} disabled={busy}>
            <Send size={14} /> Send test notification
          </button>
          <button className="btn-ghost" onClick={turnOff} disabled={busy}>
            Turn off
          </button>
        </div>
      ) : (
        <button className="btn-primary mt-2" onClick={turnOn} disabled={busy || !key}>
          Turn on for this device
        </button>
      )}
    </div>
  );
}
