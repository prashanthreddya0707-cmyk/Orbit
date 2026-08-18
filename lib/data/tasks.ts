import type { TasksRow, TaskPriority, TaskTag } from '@/lib/types/database';
import { db, notifyChanged, nowISO } from './store';
import { fixtureId, FIXTURE_USER_ID } from './ids';
import { resolveFixture } from './latency';
import { addDays, timeToMinutes, today } from '@/lib/utils/date';

/**
 * Tasks.
 *
 * PHASE 3 MAP
 *   listTasks          -> supabase.from('tasks').select('*').eq('task_date', date).order('scheduled_time')
 *   createTask         -> supabase.from('tasks').insert({...}).select().single()
 *   updateTask         -> supabase.from('tasks').update(patch).eq('id', id).select().single()
 *   completeTask       -> supabase.from('tasks').update({ status:'done', completed_at }).eq('id', id)
 *   uncompleteTask     -> supabase.from('tasks').update({ status:'todo', completed_at: null }).eq('id', id)
 *   rescheduleTask     -> supabase.from('tasks').update({ scheduled_time }).eq('id', id)
 *   moveTaskToTomorrow -> supabase.from('tasks').update({ task_date }).eq('id', id)
 *   deleteTask         -> supabase.from('tasks').delete().eq('id', id)
 *
 * RLS scopes every one of these to the signed-in user, so no explicit user_id
 * filter is needed in Phase 3 beyond what the insert supplies.
 */

export interface CreateTaskInput {
  title: string;
  task_date: string;
  scheduled_time: string | null;
  tag: TaskTag | null;
  priority: TaskPriority;
}

const byTime = (a: TasksRow, b: TasksRow) =>
  timeToMinutes(a.scheduled_time) - timeToMinutes(b.scheduled_time);

export async function listTasks(date: string = today()): Promise<TasksRow[]> {
  const rows = db().tasks.filter((t) => t.task_date === date).sort(byTime);
  return resolveFixture(rows, []);
}

export async function getTask(id: string): Promise<TasksRow | null> {
  return resolveFixture(db().tasks.find((t) => t.id === id) ?? null, null);
}

export async function createTask(input: CreateTaskInput): Promise<TasksRow> {
  const now = nowISO();
  const row: TasksRow = {
    id: fixtureId('task'),
    user_id: FIXTURE_USER_ID,
    title: input.title,
    task_date: input.task_date,
    scheduled_time: input.scheduled_time,
    tag: input.tag,
    priority: input.priority,
    status: 'todo',
    source: 'manual',
    routine_id: null,
    completed_at: null,
    created_at: now,
    updated_at: now,
  };
  db().tasks.push(row);
  notifyChanged();
  return resolveFixture(row);
}

export async function updateTask(id: string, patch: Partial<CreateTaskInput>): Promise<TasksRow> {
  const row = db().tasks.find((t) => t.id === id);
  if (!row) throw new Error('task not found');
  Object.assign(row, patch, { updated_at: nowISO() });
  notifyChanged();
  return resolveFixture(row);
}

export async function completeTask(id: string): Promise<TasksRow> {
  const row = db().tasks.find((t) => t.id === id);
  if (!row) throw new Error('task not found');
  row.status = 'done';
  row.completed_at = nowISO();
  row.updated_at = nowISO();

  // Mirrors the backend trigger: completing a task inside the grace period
  // resolves its parent alert with nothing sent.
  for (const alert of db().parent_alerts) {
    if (alert.task_id === id && alert.status === 'pending') {
      alert.status = 'resolved';
      alert.resolved_at = nowISO();
    }
  }

  notifyChanged();
  return resolveFixture(row);
}

export async function uncompleteTask(id: string): Promise<TasksRow> {
  const row = db().tasks.find((t) => t.id === id);
  if (!row) throw new Error('task not found');
  row.status = 'todo';
  row.completed_at = null;
  row.updated_at = nowISO();
  notifyChanged();
  return resolveFixture(row);
}

export async function rescheduleTask(id: string, scheduled_time: string): Promise<TasksRow> {
  const row = db().tasks.find((t) => t.id === id);
  if (!row) throw new Error('task not found');
  row.scheduled_time = scheduled_time;
  row.status = 'todo';
  row.updated_at = nowISO();
  notifyChanged();
  return resolveFixture(row);
}

export async function moveTaskToTomorrow(id: string): Promise<TasksRow> {
  const row = db().tasks.find((t) => t.id === id);
  if (!row) throw new Error('task not found');
  row.task_date = addDays(row.task_date, 1);
  row.updated_at = nowISO();
  notifyChanged();
  return resolveFixture(row);
}

export async function deleteTask(id: string): Promise<void> {
  const store = db();
  const i = store.tasks.findIndex((t) => t.id === id);
  if (i >= 0) store.tasks.splice(i, 1);
  notifyChanged();
  return resolveFixture(undefined);
}

/**
 * "What Should I Do Now?" — the single best next action.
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

export async function getNextBestTask(date: string = today()): Promise<TasksRow | null> {
  const open = db().tasks.filter((t) => t.task_date === date && t.status === 'todo');
  const sorted = [...open].sort((a, b) => {
    const p = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (p !== 0) return p;
    const t = timeToMinutes(a.scheduled_time) - timeToMinutes(b.scheduled_time);
    if (t !== 0) return t;
    return a.created_at.localeCompare(b.created_at);
  });
  return resolveFixture(sorted[0] ?? null, null);
}
