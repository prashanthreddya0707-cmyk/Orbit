import type {
  RoutineCadence, RoutineInstanceStatus, RoutineInstancesRow, RoutinesRow, WellnessMetric,
} from '@/lib/types/database';
import { db, notifyChanged, nowISO } from './store';
import { fixtureId, FIXTURE_USER_ID } from './ids';
import { resolveFixture } from './latency';
import { addDays, today } from '@/lib/utils/date';

/**
 * Routines and their daily instances.
 *
 * PHASE 3 MAP
 *   listRoutines           -> supabase.from('routines').select('*').order('scheduled_time')
 *   createRoutine          -> supabase.from('routines').insert({...}).select().single()
 *   updateRoutine          -> supabase.from('routines').update(patch).eq('id', id)
 *   deleteRoutine          -> supabase.from('routines').delete().eq('id', id)
 *   listRoutineInstances   -> supabase.from('routine_instances').select('*').gte('occurrence_date', from).lte('occurrence_date', to)
 *   resolveRoutineInstance -> supabase.rpc('resolve_routine_instance', { p_instance_id, p_status })
 *
 * resolveRoutineInstance is deliberately ONE function taking a status, because
 * the backend exposes exactly one entry point for complete / Do Later /
 * Reschedule / Skip Today / missed. A UI built around four separate endpoints
 * would not map onto it.
 */

export interface CreateRoutineInput {
  name: string;
  cadence: RoutineCadence;
  weekly_day: number | null;
  scheduled_time: string;
  duration_minutes: number;
  wellness_metric: WellnessMetric | null;
  wellness_metric_amount: number | null;
}

export async function listRoutines(): Promise<RoutinesRow[]> {
  const rows = [...db().routines].sort((a, b) => a.scheduled_time.localeCompare(b.scheduled_time));
  return resolveFixture(rows, []);
}

export async function getRoutine(id: string): Promise<RoutinesRow | null> {
  return resolveFixture(db().routines.find((r) => r.id === id) ?? null, null);
}

export async function createRoutine(input: CreateRoutineInput): Promise<RoutinesRow> {
  const now = nowISO();
  const row: RoutinesRow = {
    id: fixtureId('rout'),
    user_id: FIXTURE_USER_ID,
    ...input,
    is_active: true,
    current_streak: 0,
    best_streak: 0,
    created_at: now,
    updated_at: now,
  };
  db().routines.push(row);

  // The backend generates today's instance from the nightly job; the fixture
  // creates it immediately so a newly created routine appears in the planner,
  // which is the behaviour the handoff describes.
  db().routine_instances.push({
    id: fixtureId('rins'),
    routine_id: row.id,
    user_id: FIXTURE_USER_ID,
    occurrence_date: today(),
    status: 'pending',
    task_id: null,
    resolved_at: null,
    created_at: now,
    updated_at: now,
  });

  notifyChanged();
  return resolveFixture(row);
}

export async function updateRoutine(
  id: string,
  patch: Partial<CreateRoutineInput> & { is_active?: boolean },
): Promise<RoutinesRow> {
  const row = db().routines.find((r) => r.id === id);
  if (!row) throw new Error('routine not found');
  // Editing a schedule must not rewrite already-generated instances — the
  // backend has no code path that does, and neither does this one.
  Object.assign(row, patch, { updated_at: nowISO() });
  notifyChanged();
  return resolveFixture(row);
}

export async function deleteRoutine(id: string): Promise<void> {
  const store = db();
  const i = store.routines.findIndex((r) => r.id === id);
  if (i >= 0) store.routines.splice(i, 1);
  store.routine_instances = store.routine_instances.filter((ri) => ri.routine_id !== id);
  notifyChanged();
  return resolveFixture(undefined);
}

export async function listRoutineInstances(
  from = addDays(today(), -29),
  to = today(),
): Promise<RoutineInstancesRow[]> {
  const rows = db().routine_instances.filter(
    (ri) => ri.occurrence_date >= from && ri.occurrence_date <= to,
  );
  return resolveFixture(rows, []);
}

/**
 * The single entry point for every instance transition, mirroring
 * `resolve_routine_instance(p_instance_id, p_status)`.
 *
 * Streak rules, copied from the backend so the UI shows what the database would
 * compute:
 *   done        -> streak + 1, best raised, linked wellness metric credited
 *   missed      -> streak reset to 0
 *   skipped     -> streak untouched ("your streak history isn't broken")
 *   do_later    -> streak untouched, instance stays unresolved
 *   rescheduled -> streak untouched
 */
export async function resolveRoutineInstance(
  instanceId: string,
  status: RoutineInstanceStatus,
): Promise<RoutineInstancesRow> {
  const store = db();
  const instance = store.routine_instances.find((ri) => ri.id === instanceId);
  if (!instance) throw new Error('routine instance not found');
  if (instance.status !== 'pending') return resolveFixture(instance);

  const routine = store.routines.find((r) => r.id === instance.routine_id);

  instance.status = status;
  instance.resolved_at = status === 'do_later' ? null : nowISO();
  instance.updated_at = nowISO();

  if (routine) {
    if (status === 'done') {
      routine.current_streak += 1;
      routine.best_streak = Math.max(routine.best_streak, routine.current_streak);

      if (routine.wellness_metric && routine.wellness_metric_amount) {
        const entry = store.wellness_entries.find(
          (w) => w.entry_date === instance.occurrence_date,
        );
        const amount = routine.wellness_metric_amount;
        if (entry) {
          if (routine.wellness_metric === 'sleep') entry.sleep_hours += amount;
          if (routine.wellness_metric === 'water') entry.water_glasses += amount;
          if (routine.wellness_metric === 'exercise') entry.exercise_minutes += amount;
          if (routine.wellness_metric === 'steps') entry.steps += amount;
          entry.updated_at = nowISO();
        }
      }
    } else if (status === 'missed') {
      routine.current_streak = 0;
    }
    routine.updated_at = nowISO();
  }

  notifyChanged();
  return resolveFixture(instance);
}

/** The 30-day consistency heatmap for one routine. */
export async function getRoutineHistory(routineId: string): Promise<RoutineInstancesRow[]> {
  const from = addDays(today(), -29);
  const rows = db()
    .routine_instances.filter((ri) => ri.routine_id === routineId && ri.occurrence_date >= from)
    .sort((a, b) => a.occurrence_date.localeCompare(b.occurrence_date));
  return resolveFixture(rows, []);
}
