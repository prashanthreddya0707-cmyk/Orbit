import type { NotificationsRow, ParentAlertsRow } from '@/lib/types/database';
import { db, notifyChanged } from './store';
import { resolveFixture } from './latency';

/**
 * Notifications and Parent Accountability escalation status.
 *
 * PHASE 3 MAP
 *   listNotifications  -> supabase.from('notifications').select('*').order('created_at', { ascending: false })
 *   markRead           -> supabase.from('notifications').update({ read: true }).eq('id', id)
 *   markAllRead        -> supabase.from('notifications').update({ read: true }).eq('read', false)
 *   listParentAlerts   -> supabase.from('parent_alerts').select('*')   [read-only for the student:
 *                         they may watch their own escalation status but cannot cancel it]
 */

export async function listNotifications(): Promise<NotificationsRow[]> {
  const rows = [...db().notifications].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return resolveFixture(rows, []);
}

export async function getUnreadCount(): Promise<number> {
  return resolveFixture(db().notifications.filter((n) => !n.read).length, 0);
}

export async function markRead(id: string): Promise<NotificationsRow> {
  const row = db().notifications.find((n) => n.id === id);
  if (!row) throw new Error('notification not found');
  row.read = true;
  notifyChanged();
  return resolveFixture(row);
}

export async function markAllRead(): Promise<number> {
  const unread = db().notifications.filter((n) => !n.read);
  unread.forEach((n) => { n.read = true; });
  notifyChanged();
  return resolveFixture(unread.length);
}

export async function listParentAlerts(): Promise<ParentAlertsRow[]> {
  return resolveFixture([...db().parent_alerts], []);
}
