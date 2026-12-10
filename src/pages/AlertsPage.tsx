import { AlertsPanel } from '../components/ChartSidebar';
import { Toggle } from '../components/ui';
import { useSettings } from '../store/settings';
import { beep } from '../components/AlertDialog';

export default function AlertsPage() {
  const s = useSettings();
  const perm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  return (
    <div className="flex h-full flex-col">
      <div className="pt-safe mx-auto flex h-full w-full max-w-3xl flex-col">
        <div className="border-b border-line px-3 py-2">
          <div className="grid gap-x-6 sm:grid-cols-2">
            <Toggle
              label="Browser notifications"
              checked={s.notifications}
              onChange={(v) => {
                s.set({ notifications: v });
                if (v && perm === 'default') Notification.requestPermission();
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
          <p className="mt-1 text-xs text-muted">Alerts are evaluated against live prices while StockView is open in any tab (including the installed mobile app). There is no cap on the number of alerts.</p>
        </div>
        <div className="min-h-0 flex-1">
          <AlertsPanel />
        </div>
      </div>
    </div>
  );
}
