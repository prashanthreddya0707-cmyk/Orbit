-- ---------------------------------------------------------------------------
-- Orbit — Phase 4 :: defect 3
-- A routine created today did not appear in today's planner.
-- ---------------------------------------------------------------------------
-- THE BUG. `routine_instances` rows come from the nightly
-- `generate_routine_instances()` job. That function is granted to service_role
-- only, and correctly so: it loops over *every* user's routines, so letting a
-- student invoke it would let one account trigger work across all of them.
--
-- The consequence was that a routine created at 09:00 produced nothing until
-- the next night's job, with no indication on screen that this was expected.
-- Phase 2's fixture created the first instance immediately and hid it; Phase 3
-- removed a client call to the platform-wide job that could never have
-- succeeded, which surfaced the gap.
--
-- SCOPE OF THIS FIX, and what it deliberately does not decide. This adds a
-- per-user generator that does for the caller exactly what the nightly job does
-- for everyone, and nothing more. It does not change the schedule, the
-- generation rules, the cadence logic, or what a routine is. Whether Orbit
-- *should* show a routine on its creation day is a product question; this makes
-- the answer the screen has always implied achievable, and the Phase 4 report
-- names the alternative (say "starts tomorrow" in the UI instead) so it stays
-- an open choice rather than one made silently in a migration.
--
-- The authorization is `auth.uid()`, not a role check: it acts only on rows the
-- caller owns, so no elevated context is needed or wanted. The same blocked /
-- deletion-pending guards the nightly job applies are applied here, so a
-- blocked account cannot use this to keep accruing work.
-- ---------------------------------------------------------------------------

create or replace function public.generate_my_routine_instances(
  p_date date default current_date
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user    uuid := auth.uid();
  r         record;
  v_task_id uuid;
  v_created integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if public.is_blocked_uid(v_user) then
    raise exception 'account is blocked' using errcode = '42501';
  end if;

  -- Generating far ahead would let one call create unbounded rows; a routine's
  -- own day and the next are all any screen needs.
  if p_date < current_date - 1 or p_date > current_date + 1 then
    raise exception 'date must be within a day of today' using errcode = '22023';
  end if;

  for r in
    select ro.*
    from public.routines ro
    join public.profiles p on p.id = ro.user_id
    where ro.user_id = v_user
      and ro.is_active
      and p.deletion_requested_at is null
      and public.routine_due_on(ro.cadence, ro.weekly_day, p_date)
      and not exists (
        select 1 from public.routine_instances ri
        where ri.routine_id = ro.id and ri.occurrence_date = p_date
      )
  loop
    insert into public.tasks
      (user_id, title, task_date, scheduled_time, tag, priority, status, source, routine_id)
    values
      (r.user_id, r.name, p_date, r.scheduled_time,
       case when r.wellness_metric is not null then 'Wellness'::public.task_tag else null end,
       'Normal', 'todo', 'routine', r.id)
    returning id into v_task_id;

    insert into public.routine_instances
      (routine_id, user_id, occurrence_date, status, task_id)
    values
      (r.id, r.user_id, p_date, 'pending', v_task_id)
    on conflict (routine_id, occurrence_date) do nothing;

    v_created := v_created + 1;
  end loop;

  return v_created;
end;
$$;

comment on function public.generate_my_routine_instances(date) is
  'Creates the caller''s own routine_instances + tasks for the given day, the same way the nightly job does for everyone. Scoped to auth.uid(); idempotent; refuses blocked accounts.';

revoke all on function public.generate_my_routine_instances(date) from public;
revoke all on function public.generate_my_routine_instances(date) from anon;
grant execute on function public.generate_my_routine_instances(date) to authenticated, service_role;
