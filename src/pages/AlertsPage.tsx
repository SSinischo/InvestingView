import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BellOff, Plus } from 'lucide-react';
import { useAuth, clearNotifications, loadNotifications } from '../store/sync';
import { useInbox } from '../store/notify';
import { confirmDialog } from '../components/ui';
import { timeAgo } from '../lib/format';
import { AlertsPanel } from '../components/ChartSidebar';
import { PageHeader } from '../components/PageHeader';
import { Toggle } from '../components/ui';
import { useSettings } from '../store/settings';
import { beep, openAlertDialog } from '../components/AlertDialog';
import { useActiveList, isSection } from '../store/watchlists';

export default function AlertsPage() {
  const s = useSettings();
  const list = useActiveList();
  const [perm, setPerm] = useState<string>(() => (typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'));
  const firstSymbol = list.items.find((i) => !isSection(i)) ?? 'AAPL';
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'notifications' ? 'notifications' : 'alerts';
  const unseen = useInbox((st) => st.items.filter((i) => i.createdAt > st.seenAt).length);
  const tabClass = (on: boolean) => `relative flex-1 py-2 text-sm font-medium ${on ? 'border-b-2 border-accent text-fg' : 'text-muted'}`;
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Alerts"
        back
        right={
          <button className="btn-primary h-8 px-2.5" onClick={() => openAlertDialog({ symbol: firstSymbol })}>
            <Plus size={16} /> Create
          </button>
        }
      />
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        <div className="flex shrink-0 border-b border-line">
          <button className={tabClass(tab === 'alerts')} onClick={() => setParams({}, { replace: true })}>
            Alerts
          </button>
          <button className={tabClass(tab === 'notifications')} onClick={() => setParams({ tab: 'notifications' }, { replace: true })}>
            Notifications
            {unseen > 0 && tab !== 'notifications' && <span className="ml-1.5 rounded-full bg-accent px-1.5 text-[10px] text-white">{unseen}</span>}
          </button>
        </div>
        {tab === 'notifications' ? (
          <NotificationList />
        ) : (
        <>
        <div className="min-h-0 flex-1">
          <AlertsPanel hideHeader />
        </div>
        <div className="shrink-0 border-t border-line bg-panel2/40 px-3 py-1.5">
          <div className="grid grid-cols-2 gap-x-6">
            <Toggle
              label="Notifications"
              checked={s.notifications}
              onChange={(v) => {
                s.set({ notifications: v });
                if (v && perm === 'default' && typeof Notification !== 'undefined') {
                  Notification.requestPermission()
                    .then((r) => setPerm(r))
                    .catch(() => {});
                }
              }}
            />
            <Toggle
              label="Sound"
              checked={s.sound}
              onChange={(v) => {
                s.set({ sound: v });
                if (v) beep();
              }}
            />
          </div>
          {perm === 'denied' && <div className="text-xs text-down">Notifications are blocked in your browser settings.</div>}
          <p className="text-[11px] leading-snug text-muted">
            Alerts are checked against live prices while StonksView is open. With push notifications on (Settings, Notifications), the server also checks them while it’s closed.
          </p>
        </div>
        </>
        )}
      </div>
    </div>
  );
}

/** Everything the server's notification checker found for this account, newest first. */
function NotificationList() {
  const user = useAuth((st) => st.user);
  const { items, loaded, markSeen } = useInbox();
  const nav = useNavigate();
  useEffect(() => {
    loadNotifications().then(() => useInbox.getState().markSeen());
  }, []);
  useEffect(() => markSeen(), [items.length, markSeen]);
  if (!user) return <p className="p-6 text-center text-sm text-muted">Sign in and turn on push notifications in Settings to see notifications here.</p>;
  if (!items.length)
    return (
      <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted">
        <BellOff size={22} />
        {loaded ? 'No notifications yet. Choose what you’re told about in Settings, Notifications.' : 'Loading…'}
      </div>
    );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="flex justify-end px-3 py-1.5">
        <button
          className="text-xs text-muted hover:text-fg"
          onClick={async () => {
            if (await confirmDialog('Clear all notifications from this list?')) clearNotifications().catch(() => {});
          }}
        >
          Clear all
        </button>
      </div>
      {items.map((n) => (
        <button key={n.id} className="flex w-full items-start gap-3 border-b border-line px-3 py-2.5 text-left hover:bg-hover" onClick={() => nav(n.url)}>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate font-medium">{n.title}</span>
              <span className="shrink-0 text-[11px] text-muted">{timeAgo(n.createdAt)}</span>
            </div>
            <div className="text-sm text-muted">{n.body}</div>
            {!n.pushed && <div className="mt-0.5 text-[11px] text-muted">Not pushed (quiet hours, daily limit or no device)</div>}
          </div>
        </button>
      ))}
    </div>
  );
}
