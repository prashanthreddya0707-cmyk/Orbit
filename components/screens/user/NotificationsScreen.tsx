'use client';

import React from 'react';
import { Bell, CheckCheck, Clock, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Chip } from '@/components/core/Chip';
import { RescheduleModal } from '@/components/app/RescheduleModal';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import { useInvalidate } from '@/lib/state/use-orbit-query';
import { useAction } from '@/lib/state/use-action';
import { useToast } from '@/lib/state/toast';
import * as notificationsApi from '@/lib/data/notifications';
import * as profileApi from '@/lib/data/profile';
import * as tasksApi from '@/lib/data/tasks';
import { formatTime } from '@/lib/utils/date';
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
  const profile = useOrbitQuery(qk.profile(), () => profileApi.getProfile());
  const invalidate = useInvalidate();
  const act = useAction();

  const list = notifications.data ?? [];
  const unread = list.filter((n) => !n.read);
  const pendingAlert = (alerts.data ?? []).find((a) => a.status === 'pending');
  // Rows keep being written regardless — this only stops the inbox from
  // surfacing them, the same choice a student makes with `notifications_enabled`
  // on the Profile screen. Parent Accountability's own escalation card is a
  // separate, more urgent channel and is not gated by this switch.
  const notificationsOff = profile.data?.notifications_enabled === false;

  const [rescheduleNotification, setRescheduleNotification] = React.useState<NotificationsRow | null>(null);

  const markRead = (n: NotificationsRow) => act(async () => {
    await notificationsApi.markRead(n.id);
    await invalidate(qk.notifications());
  });

  /**
   * Mark Done / Reschedule act on `related_entity_id` — the task the
   * notification names — for `task_missed` notifications only.
   *
   * A `routine_missed` notification's `related_entity_id` points at the
   * routine_instances row the nightly sweep already resolved to `missed`.
   * `resolve_routine_instance()` treats any non-`pending` instance as already
   * resolved and returns it unchanged (see the migration's own comment: "missed
   * … only the nightly sweep sets this") — so a button that called it here would
   * appear to work while silently doing nothing, exactly the failure mode
   * `useAction` exists to prevent elsewhere in this app. The real recovery for a
   * missed routine is today's fresh occurrence, which is what the Routine
   * Tracker's own actions already operate on — so a missed-routine notification
   * is read-only here and points there instead.
   */
  const markDone = (n: NotificationsRow) => act(async () => {
    if (n.related_entity_type !== 'task' || !n.related_entity_id) return;
    await tasksApi.completeTask(n.related_entity_id);
    await notificationsApi.markRead(n.id);
    await invalidate(qk.tasks(), qk.wellness(), qk.notifications());
    showToast('Marked done.');
  });

  const reschedule = (n: NotificationsRow) => {
    if (n.related_entity_type !== 'task' || !n.related_entity_id) return;
    setRescheduleNotification(n);
  };

  const actionable = (n: NotificationsRow): boolean =>
    n.type === 'task_missed' && n.related_entity_type === 'task' && n.related_entity_id !== null;

  return (
    <ScreenStates
      screen="notifications"
      loading={notifications.loading || profile.loading}
      error={notifications.error}
      isEmpty={list.length === 0 && !notificationsOff}
      onRetry={notifications.reload}
      onEmptyAction={() => onNavigate('/dashboard')}
      onSuccessAction={() => onNavigate('/dashboard')}
      loadingLabel="Loading your notifications"
    >
      <div className="stack">
        {pendingAlert && <EscalationCard graceExpiresAt={pendingAlert.grace_expires_at} />}

        {notificationsOff ? (
          <Card>
            <SectionHeader title="Inbox" subtitle="Notifications are turned off." />
            <p className="body muted" style={{ margin: 0 }}>
              Orbit keeps tracking what's missed or due behind the scenes. Turn notifications back on
              from your{' '}
              <Button variant="link" onClick={() => onNavigate('/profile')} style={{ display: 'inline' }}>
                Profile
              </Button>{' '}
              to see them here again.
            </p>
          </Card>
        ) : (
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
                    {actionable(n) && (
                      <div className="row row--wrap" style={{ gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
                        <Button size="sm" variant="primary" onClick={() => markDone(n)}>
                          Mark Done
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => reschedule(n)}>
                          Reschedule
                        </Button>
                      </div>
                    )}
                    {n.type === 'routine_missed' && (
                      <div style={{ marginTop: 'var(--space-3)' }}>
                        <Button size="sm" variant="link" onClick={() => onNavigate('/routines')}>
                          Open the Routine Tracker
                        </Button>
                      </div>
                    )}
                  </div>
                  {!n.read && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => markRead(n)}
                    >
                      Mark read
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
        )}
      </div>

      <RescheduleModal
        target={rescheduleNotification ? { id: rescheduleNotification.id, label: rescheduleNotification.title } : null}
        onClose={() => setRescheduleNotification(null)}
        onRescheduled={(time) => act(async () => {
          const n = rescheduleNotification!;
          setRescheduleNotification(null);
          await tasksApi.rescheduleTask(n.related_entity_id!, `${time}:00`);
          await notificationsApi.markRead(n.id);
          await invalidate(qk.tasks(), qk.wellness(), qk.notifications());
          showToast(`Rescheduled to ${formatTime(`${time}:00`)}.`);
        })}
      />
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
