import { useState } from 'react';
import { Plus } from 'lucide-react';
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
          <p className="text-[11px] leading-snug text-muted">Alerts are checked against live prices while StonksView is open in any tab or the installed app.</p>
        </div>
      </div>
    </div>
  );
}
