import type {
  RoutineCadence, RoutineInstanceStatus, RoutineInstancesRow, RoutinesRow, WellnessMetric,
} from '@/lib/types/database';
import {
  DataError, NotFoundError, requireAffected, supabase, unwrap, unwrapMaybe,
} from '@/lib/supabase/client';
import { addDays, today } from '@/lib/utils/date';

/**
 * Routines and their daily instances.
 *
 * `resolveRoutineInstance` is deliberately ONE function taking a status, because
 * the backend exposes exactly one entry point for complete / Do Later /
 * Reschedule / Skip Today / missed. Splitting it back into client-side branches
 * would move the streak arithmetic out of the database, where it is transactional
 * and re-entrancy-safe, into the browser, where it is neither.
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
  return unwrap<RoutinesRow[]>(
    await supabase().from('routines').select('*').order('scheduled_time', { ascending: true }),
    'Those routines',
  );
}

export async function getRoutine(id: string): Promise<RoutinesRow | null> {
  return unwrapMaybe<RoutinesRow>(
    await supabase().from('routines').select('*').eq('id', id).maybeSingle(),
    'That routine',
  );
}

export async function createRoutine(input: CreateRoutineInput): Promise<RoutinesRow> {
  const { data: auth } = await supabase().auth.getUser();
  if (!auth.user) throw new NotFoundError('Your session');

  // KNOWN GAP, documented in the Phase 3 handoff rather than worked around:
  // routine_instances are created by the nightly `generate_routine_instances()`
  // job, so a routine created today does not appear in today's planner until
  // tomorrow. Phase 2's fixture created the first instance immediately and hid
  // this.
  //
  // The obvious fix — calling that generator from here — does not work and must
  // not be made to. It is granted to service_role only, deliberately: it is
  // SECURITY DEFINER and loops over *every* user's routines, so letting a
  // student invoke it would let one account trigger work across all of them.
  // Widening that grant would be a security regression, and Phase 3 sanctions
  // exactly one backend change. So this returns the routine and the planner
  // catches up overnight, which is the backend's real behaviour.
  return unwrap<RoutinesRow>(
    await supabase()
      .from('routines')
      .insert({ ...input, user_id: auth.user.id, is_active: true })
      .select('*')
      .single(),
    'That routine',
  );
}

export async function updateRoutine(
  id: string,
  patch: Partial<CreateRoutineInput> & { is_active?: boolean },
): Promise<RoutinesRow> {
  // Editing a schedule must not rewrite already-generated instances — the
  // backend has no code path that does, and neither does this one.
  const rows = unwrap<RoutinesRow[]>(
    await supabase().from('routines').update(patch).eq('id', id).select('*'),
    'That routine',
  );
  return requireAffected(rows, 'That routine');
}

export async function deleteRoutine(id: string): Promise<void> {
  // routine_instances cascades on the FK, so the instances go with it.
  const rows = unwrap<{ id: string }[]>(
    await supabase().from('routines').delete().eq('id', id).select('id'),
    'That routine',
  );
  requireAffected(rows, 'That routine');
}

export async function listRoutineInstances(
  from = addDays(today(), -29),
  to = today(),
): Promise<RoutineInstancesRow[]> {
  return unwrap<RoutineInstancesRow[]>(
    await supabase()
      .from('routine_instances')
      .select('*')
      .gte('occurrence_date', from)
      .lte('occurrence_date', to)
      .order('occurrence_date', { ascending: true }),
    'Those routine instances',
  );
}

/**
 * The single entry point for every instance transition.
 *
 * Streak rules live in `resolve_routine_instance()` and are *not* duplicated
 * here — the returned row is whatever the database decided:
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
  const { data, error } = await supabase().rpc('resolve_routine_instance', {
    p_instance_id: instanceId,
    p_status: status,
  });
  if (error) throw new DataError(error.message, error.code ?? null);
  // The function returns NULL for an id the caller cannot see — an instance that
  // does not exist or belongs to somebody else. Phase 1 changed it to do exactly
  // that rather than return a composite of NULLs, so this is a real signal.
  if (!data) throw new NotFoundError('That routine occurrence');
  return data as RoutineInstancesRow;
}

/** The 30-day consistency heatmap for one routine. */
export async function getRoutineHistory(routineId: string): Promise<RoutineInstancesRow[]> {
  return unwrap<RoutineInstancesRow[]>(
    await supabase()
      .from('routine_instances')
      .select('*')
      .eq('routine_id', routineId)
      .gte('occurrence_date', addDays(today(), -29))
      .order('occurrence_date', { ascending: true }),
    'That routine history',
  );
}
