import type { TasksRow, TaskPriority, TaskTag } from '@/lib/types/database';
import {
  NotFoundError, requireAffected, supabase, unwrap, unwrapMaybe,
} from '@/lib/supabase/client';
import { addDays, timeToMinutes, today } from '@/lib/utils/date';

/**
 * Tasks.
 *
 * RLS scopes every one of these to the signed-in user, so there is no explicit
 * `user_id` filter beyond what the insert supplies. That is also why the denial
 * path looks the way it does: touching another user's row is not an error, it
 * simply matches zero rows. Every mutation therefore selects its result back and
 * runs it through `requireAffected`, which turns "affected nothing" into a real
 * failure the UI can show instead of a silent success.
 */

export interface CreateTaskInput {
  title: string;
  task_date: string;
  scheduled_time: string | null;
  tag: TaskTag | null;
  priority: TaskPriority;
  duration_minutes: number | null;
}

export async function listTasks(date: string = today()): Promise<TasksRow[]> {
  // `nullsFirst: false` keeps untimed tasks at the bottom, matching Phase 2's
  // client-side sort where a null time ranked last rather than at midnight.
  return unwrap<TasksRow[]>(
    await supabase()
      .from('tasks')
      .select('*')
      .eq('task_date', date)
      .order('scheduled_time', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true }),
    'Those tasks',
  );
}

export async function getTask(id: string): Promise<TasksRow | null> {
  return unwrapMaybe<TasksRow>(
    await supabase().from('tasks').select('*').eq('id', id).maybeSingle(),
    'That task',
  );
}

export async function createTask(input: CreateTaskInput): Promise<TasksRow> {
  const { data: auth } = await supabase().auth.getUser();
  if (!auth.user) throw new NotFoundError('Your session');

  // user_id is sent explicitly because the WITH CHECK policy compares it to
  // auth.uid() — the column has no default, so omitting it fails the insert
  // rather than defaulting to the caller.
  return unwrap<TasksRow>(
    await supabase()
      .from('tasks')
      .insert({ ...input, user_id: auth.user.id, status: 'todo', source: 'manual' })
      .select('*')
      .single(),
    'That task',
  );
}

export async function updateTask(id: string, patch: Partial<CreateTaskInput>): Promise<TasksRow> {
  const rows = unwrap<TasksRow[]>(
    await supabase().from('tasks').update(patch).eq('id', id).select('*'),
    'That task',
  );
  return requireAffected(rows, 'That task');
}

export async function completeTask(id: string): Promise<TasksRow> {
  // The pending parent alert is resolved by a database trigger on this update,
  // not here — Phase 2's fixture mirrored that behaviour client-side and this is
  // the point where the mirror is handed back to the real thing.
  const rows = unwrap<TasksRow[]>(
    await supabase()
      .from('tasks')
      .update({ status: 'done', completed_at: new Date().toISOString() })
      .eq('id', id)
      .select('*'),
    'That task',
  );
  return requireAffected(rows, 'That task');
}

export async function uncompleteTask(id: string): Promise<TasksRow> {
  const rows = unwrap<TasksRow[]>(
    await supabase()
      .from('tasks')
      .update({ status: 'todo', completed_at: null })
      .eq('id', id)
      .select('*'),
    'That task',
  );
  return requireAffected(rows, 'That task');
}

export async function rescheduleTask(id: string, scheduled_time: string): Promise<TasksRow> {
  const rows = unwrap<TasksRow[]>(
    await supabase()
      .from('tasks')
      .update({ scheduled_time, status: 'todo' })
      .eq('id', id)
      .select('*'),
    'That task',
  );
  return requireAffected(rows, 'That task');
}

export async function moveTaskToTomorrow(id: string): Promise<TasksRow> {
  // The new date is derived from the task's own date, not from today, so moving
  // a task that is already in the future advances it by one day as the label
  // says rather than snapping it back to tomorrow.
  const current = await getTask(id);
  if (!current) throw new NotFoundError('That task');

  const rows = unwrap<TasksRow[]>(
    await supabase()
      .from('tasks')
      .update({ task_date: addDays(current.task_date, 1) })
      .eq('id', id)
      .select('*'),
    'That task',
  );
  return requireAffected(rows, 'That task');
}

export async function deleteTask(id: string): Promise<void> {
  const rows = unwrap<TasksRow[]>(
    await supabase().from('tasks').delete().eq('id', id).select('id'),
    'That task',
  );
  // A delete that matched nothing means the row is gone or was never ours.
  // Reporting success here would leave a deleted-looking row on screen that
  // reappears on the next refetch.
  requireAffected(rows, 'That task');
}

/**
 * "What Should I Do Now?" — the single best next action.
 *
 * Deliberately client-side: it ranks rows that are already fetched, so it costs
 * no round trip and stays consistent with the list the user is looking at.
 *
 * The handoff specifies "highest priority, then soonest deadline" and stops
 * there, so the remaining tie-breaks are ours (documented in the Phase 2
 * handoff):
 *   1. open tasks only (todo);
 *   2. highest priority (High > Normal > Low);
 *   3. earliest scheduled time — an overdue task still counts, because the
 *      point of the card is what to do *now*, and something already late is
 *      more urgent than something not yet due;
 *   4. tasks with no time set come last, since they can be done any time;
 *   5. finally, creation order, so the answer is stable rather than arbitrary.
 */
const PRIORITY_RANK: Record<TaskPriority, number> = { High: 0, Normal: 1, Low: 2 };

export function rankTasks(rows: TasksRow[]): TasksRow[] {
  return [...rows.filter((t) => t.status === 'todo')].sort((a, b) => {
    const p = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (p !== 0) return p;
    const t = timeToMinutes(a.scheduled_time) - timeToMinutes(b.scheduled_time);
    if (t !== 0) return t;
    return a.created_at.localeCompare(b.created_at);
  });
}

export async function getNextBestTask(date: string = today()): Promise<TasksRow | null> {
  return rankTasks(await listTasks(date))[0] ?? null;
}
