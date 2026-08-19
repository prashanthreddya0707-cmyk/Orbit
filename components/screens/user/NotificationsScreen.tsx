'use client';

import React from 'react';
import { Bell, CheckCheck, Clock, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Chip } from '@/components/core/Chip';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import { useInvalidate } from '@/lib/state/use-orbit-query';
import { useAction } from '@/lib/state/use-action';
import { useToast } from '@/lib/state/toast';
import * as notificationsApi from '@/lib/data/notifications';
import type { NotificationsRow } from '@/lib/types/database';

const TYPE_LABEL: Record<NotificationsRow['type'], string> = {
  task_missed: 'Missed task',
  routine_missed: 'Missed routine',
  wellness_gap: 'Wellness gap',
  wellness_risk: 'Wellness risk',
  goal_deadline: 'Goal deadline',
  parent_escalation: 'Parent accountability',
  system: 'Orbit',
};

/**
 * Notifications, including Parent Accountability escalation status.
 *
 * A pending escalation shows a live countdown to its grace deadline; a resolved
 * one says so plainly. The student can watch this but cannot cancel it — the
 * backend gives them read-only access to parent_alerts by design, and the UI
 * matches that rather than offering a button that would fail.
 */
export function NotificationsScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { showToast } = useToast();
  const notifications = useOrbitQuery(qk.notifications(), () => notificationsApi.listNotifications());
  const alerts = useOrbitQuery(qk.parentAlerts(), () => notificationsApi.listParentAlerts());
  const invalidate = useInvalidate();
  const act = useAction();

  const list = notifications.data ?? [];
  const unread = list.filter((n) => !n.read);
  const pendingAlert = (alerts.data ?? []).find((a) => a.status === 'pending');

  return (
    <ScreenStates
      screen="notifications"
      loading={notifications.loading}
      error={notifications.error}
      isEmpty={list.length === 0}
      onRetry={notifications.reload}
      onEmptyAction={() => onNavigate('/dashboard')}
      onSuccessAction={() => onNavigate('/dashboard')}
      loadingLabel="Loading your notifications"
    >
      <div className="stack">
        {pendingAlert && <EscalationCard graceExpiresAt={pendingAlert.grace_expires_at} />}

        <Card>
          <SectionHeader
            title="Inbox"
            subtitle={unread.length ? `${unread.length} unread` : 'All caught up'}
            action={
              <Button
                variant="secondary"
                iconLeft={<CheckCheck size={16} />}
                disabled={unread.length === 0}
                onClick={() => act(async () => {
                  const n = await notificationsApi.markAllRead();
                  await invalidate(qk.notifications());
                  showToast(`${n} notification${n === 1 ? '' : 's'} marked as read.`);
                })}
              >
                Mark all as read
              </Button>
            }
          />

          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {list.map((n) => (
              <li
                key={n.id}
                style={{
                  padding: 'var(--space-4) 0',
                  borderBottom: '1px solid var(--border-hairline)',
                  opacity: n.read ? 0.6 : 1,
                }}
              >
                <div className="row" style={{ gap: 'var(--space-3)', alignItems: 'flex-start' }}>
                  <Bell size={18} color="var(--text-muted)" aria-hidden="true" style={{ flexShrink: 0, marginTop: 3 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="row row--wrap" style={{ gap: 'var(--space-2)' }}>
                      <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, color: 'var(--text-heading)' }}>
                        {n.title}
                      </span>
                      <Chip size="sm" status={n.read ? 'planned' : 'todo'} label={TYPE_LABEL[n.type]} />
                      {n.escalation_status === 'resolved' && <Chip size="sm" status="done" label="Resolved" />}
                      {n.escalation_status === 'pending' && <Chip size="sm" status="live" label="Pending" />}
                    </div>
                    <p className="body" style={{ margin: '4px 0 0' }}>{n.body}</p>
                  </div>
                  {!n.read && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => notificationsApi.markRead(n.id)}
                    >
                      Mark read
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </ScreenStates>
  );
}

/** A live countdown to the grace deadline. */
export function EscalationCard({ graceExpiresAt }: { graceExpiresAt: string }) {
  const [remaining, setRemaining] = React.useState(() => Date.parse(graceExpiresAt) - Date.now());

  React.useEffect(() => {
    const id = setInterval(() => setRemaining(Date.parse(graceExpiresAt) - Date.now()), 1000);
    return () => clearInterval(id);
  }, [graceExpiresAt]);

  const expired = remaining <= 0;
  const minutes = Math.max(0, Math.floor(remaining / 60000));
  const seconds = Math.max(0, Math.floor((remaining % 60000) / 1000));

  return (
    <Card style={{ borderColor: 'var(--orbit-coral-500)', background: 'var(--surface-accent-soft)' }}>
      <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
        <ShieldAlert size={24} color="var(--orbit-coral-600)" aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
        <div style={{ flex: 1 }}>
          <h2 style={{ fontSize: 'var(--text-h3)', marginBottom: 4 }}>Parent alert pending</h2>
          <p className="body" style={{ margin: 0 }}>
            A high-priority task has passed its scheduled time. Completing or rescheduling it cancels
            the alert — nothing is sent until the grace period ends.
          </p>
          <p className="row" style={{ gap: 6, marginTop: 'var(--space-3)' }}>
            <Clock size={16} color="var(--orbit-coral-600)" aria-hidden="true" />
            <span
              style={{ fontFamily: 'var(--font-display)', fontWeight: 600, color: 'var(--orbit-coral-600)' }}
              role="timer"
              aria-live="off"
            >
              {expired ? 'Grace period ended' : `${minutes}m ${String(seconds).padStart(2, '0')}s remaining`}
            </span>
          </p>
        </div>
      </div>
    </Card>
  );
}
