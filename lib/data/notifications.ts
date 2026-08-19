import type { NotificationsRow, ParentAlertsRow } from '@/lib/types/database';
import { requireAffected, supabase, unwrap } from '@/lib/supabase/client';

/**
 * Notifications and Parent Accountability escalation status.
 *
 * `parent_alerts` is read-only for the student by grant, not by convention: they
 * may watch their own escalation status but cannot cancel it, which is the whole
 * point of the feature. There is deliberately no client update path here.
 */

export async function listNotifications(): Promise<NotificationsRow[]> {
  return unwrap<NotificationsRow[]>(
    await supabase().from('notifications').select('*').order('created_at', { ascending: false }),
    'Your notifications',
  );
}

export async function getUnreadCount(): Promise<number> {
  // head + exact count asks Postgres for the number without transferring any
  // rows — this runs on every screen via the bell badge.
  const { count, error } = await supabase()
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('read', false);
  if (error) throw error;
  return count ?? 0;
}

export async function markRead(id: string): Promise<NotificationsRow> {
  const rows = unwrap<NotificationsRow[]>(
    await supabase().from('notifications').update({ read: true }).eq('id', id).select('*'),
    'That notification',
  );
  return requireAffected(rows, 'That notification');
}

export async function markAllRead(): Promise<number> {
  // RLS scopes this to the caller's own rows, so no user_id filter is needed —
  // and adding one would not make it safer, only slower.
  const rows = unwrap<{ id: string }[]>(
    await supabase().from('notifications').update({ read: true }).eq('read', false).select('id'),
    'Your notifications',
  );
  return rows.length;
}

export async function listParentAlerts(): Promise<ParentAlertsRow[]> {
  return unwrap<ParentAlertsRow[]>(
    await supabase().from('parent_alerts').select('*').order('created_at', { ascending: false }),
    'Your parent alerts',
  );
}
