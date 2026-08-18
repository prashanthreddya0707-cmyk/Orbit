-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 1200  Routine generation, completion, streaks, recovery
--                          (§6.2)
-- ---------------------------------------------------------------------------

-- --- Is this routine due on this date? --------------------------------------
-- extract(dow) is 0 = Sunday .. 6 = Saturday, matching routines.weekly_day.
-- extract(isodow) is 1 = Monday .. 7 = Sunday, which is what makes the
-- "weekdays" test a simple 1..5 range.
create or replace function public.routine_due_on(
  p_cadence    public.routine_cadence,
  p_weekly_day smallint,
  p_date       date
)
returns boolean
language sql
immutable
as $$
  select case p_cadence
    when 'daily'    then true
    when 'weekdays' then extract(isodow from p_date) between 1 and 5
    when 'weekly'   then extract(dow    from p_date) = p_weekly_day
    else false
  end;
$$;

grant execute on function public.routine_due_on(public.routine_cadence, smallint, date)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- notify_once() — notification insert with same-day de-duplication (§6.3)
-- ---------------------------------------------------------------------------
-- Every notification producer goes through this. Without it, a job that runs
-- more than once a day (the parent-alert sweep runs every 15 minutes) would
-- stack identical rows in the student's inbox each pass.
-- ---------------------------------------------------------------------------
create or replace function public.notify_once(
  p_user_id     uuid,
  p_type        public.notification_type,
  p_title       text,
  p_body        text,
  p_entity_type text default null,
  p_entity_id   uuid default null,
  p_escalation  public.escalation_status default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  select id into v_id
  from public.notifications
  where user_id = p_user_id
    and type = p_type
    and related_entity_id is not distinct from p_entity_id
    and created_at >= date_trunc('day', now())
  limit 1;

  if v_id is not null then
    return v_id;
  end if;

  insert into public.notifications
    (user_id, type, title, body, related_entity_type, related_entity_id, escalation_status)
  values
    (p_user_id, p_type, p_title, p_body, p_entity_type, p_entity_id, p_escalation)
  returning id into v_id;

  return v_id;
end;
$$;

comment on function public.notify_once is
  'Inserts a notification unless an identical (user, type, entity) one already exists today.';


-- ---------------------------------------------------------------------------
-- generate_routine_instances() — the daily generation pass (§6.2)
-- ---------------------------------------------------------------------------
-- For every active routine due on p_date, create the routine_instances row and
-- its matching task. Both inserts are idempotent, so running the job twice (or
-- re-running it manually after a failure) cannot double-book a student's day.
--
-- The routine's schedule is read at generation time and never written back into
-- rows that already exist. That is the whole mechanism behind "editing a
-- routine only affects future instances" — there is simply no code path that
-- rewrites an already-generated instance or task.
-- ---------------------------------------------------------------------------
create or replace function public.generate_routine_instances(p_date date default current_date)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r         record;
  v_task_id uuid;
  v_created integer := 0;
begin
  for r in
    select ro.*
    from public.routines ro
    join public.profiles p on p.id = ro.user_id
    where ro.is_active
      -- A blocked or deletion-pending account stops accruing new work.
      and not p.is_blocked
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

comment on function public.generate_routine_instances(date) is
  'Creates the routine_instances + tasks rows for every active routine due on the given date. Idempotent.';


-- ---------------------------------------------------------------------------
-- resolve_routine_instance() — completion and the three recovery actions (§6.2)
-- ---------------------------------------------------------------------------
-- One function handles every terminal transition so the streak rules live in a
-- single place:
--
--   done      -> streak + 1, best streak raised, wellness metric credited
--   skipped   -> streak untouched  ("Skip Today" must not break the streak)
--   do_later  -> streak untouched, still open for the rest of the day
--   rescheduled -> streak untouched
--   missed    -> streak reset to 0  (only the nightly sweep sets this)
-- ---------------------------------------------------------------------------
create or replace function public.resolve_routine_instance(
  p_instance_id uuid,
  p_status      public.routine_instance_status
)
returns public.routine_instances
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_inst    public.routine_instances;
  v_routine public.routines;
  v_new_streak integer;
begin
  select * into v_inst from public.routine_instances where id = p_instance_id;
  if not found then
    raise exception 'routine instance not found' using errcode = 'P0002';
  end if;

  -- SECURITY DEFINER bypasses RLS, so ownership is checked explicitly. A null
  -- auth.uid() is a trusted server context (the nightly job, an Edge Function).
  if auth.uid() is not null then
    if v_inst.user_id <> auth.uid() then
      raise exception 'not authorised for this routine instance' using errcode = '42501';
    end if;
    if public.is_blocked_uid(auth.uid()) then
      raise exception 'account is blocked' using errcode = '42501';
    end if;
  end if;

  -- Already resolved: return as-is.
  if v_inst.status <> 'pending' then
    return v_inst;
  end if;

  select * into v_routine from public.routines where id = v_inst.routine_id;

  -- Claim the instance BEFORE doing any of the work below.
  --
  -- Marking the task done further down fires sync_routine_instance_from_task(),
  -- which looks for a still-pending instance and calls back into this function.
  -- If the status were written at the end, that re-entry would find the row
  -- still 'pending', pass the guard above, and increment the streak a second
  -- time. Writing it first makes the guard actually guard: the trigger finds
  -- nothing pending and stops.
  update public.routine_instances
    set status = p_status,
        resolved_at = case when p_status = 'do_later' then null else now() end
    where id = p_instance_id
    returning * into v_inst;

  if p_status = 'done' then
    v_new_streak := v_routine.current_streak + 1;
    update public.routines
      set current_streak = v_new_streak,
          best_streak    = greatest(best_streak, v_new_streak)
      where id = v_routine.id;

    if v_inst.task_id is not null then
      update public.tasks
        set status = 'done', completed_at = now()
        where id = v_inst.task_id and status <> 'done';
    end if;

    -- Completing a metric-linked routine credits that metric for the day, e.g.
    -- "Morning Workout" -> +30 min Exercise.
    if v_routine.wellness_metric is not null then
      insert into public.wellness_entries as w (user_id, entry_date,
          sleep_hours, water_glasses, exercise_minutes, steps)
      values (
        v_routine.user_id, v_inst.occurrence_date,
        case when v_routine.wellness_metric = 'sleep'    then v_routine.wellness_metric_amount else 0 end,
        case when v_routine.wellness_metric = 'water'    then v_routine.wellness_metric_amount else 0 end,
        case when v_routine.wellness_metric = 'exercise' then v_routine.wellness_metric_amount else 0 end,
        case when v_routine.wellness_metric = 'steps'    then v_routine.wellness_metric_amount else 0 end
      )
      on conflict (user_id, entry_date) do update set
        sleep_hours      = w.sleep_hours      + case when v_routine.wellness_metric = 'sleep'    then v_routine.wellness_metric_amount else 0 end,
        water_glasses    = w.water_glasses    + case when v_routine.wellness_metric = 'water'    then v_routine.wellness_metric_amount::integer else 0 end,
        exercise_minutes = w.exercise_minutes + case when v_routine.wellness_metric = 'exercise' then v_routine.wellness_metric_amount::integer else 0 end,
        steps            = w.steps            + case when v_routine.wellness_metric = 'steps'    then v_routine.wellness_metric_amount::integer else 0 end,
        updated_at       = now();
    end if;

  elsif p_status = 'missed' then
    update public.routines set current_streak = 0 where id = v_routine.id;

  elsif p_status = 'rescheduled' then
    if v_inst.task_id is not null then
      update public.tasks set status = 'rescheduled' where id = v_inst.task_id;
    end if;

  -- 'skipped' and 'do_later' deliberately leave both streak columns alone.
  end if;

  return v_inst;
end;
$$;

comment on function public.resolve_routine_instance(uuid, public.routine_instance_status) is
  'Single entry point for done / skipped / do_later / rescheduled / missed. Owns all streak arithmetic.';

grant execute on function public.resolve_routine_instance(uuid, public.routine_instance_status)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- Completing the generated task must resolve its routine instance.
-- ---------------------------------------------------------------------------
-- The student ticks the task off in the planner; they never see the
-- routine_instances row. This trigger keeps the streak in step with what the
-- user actually did, in the same transaction as the task update.
-- ---------------------------------------------------------------------------
create or replace function public.sync_routine_instance_from_task()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_instance_id uuid;
  v_status      public.routine_instance_status;
begin
  if new.routine_id is null then
    return new;
  end if;
  if new.status is not distinct from old.status then
    return new;
  end if;

  v_status := case new.status
                when 'done'        then 'done'
                when 'rescheduled' then 'rescheduled'
                when 'missed'      then 'missed'
                else null
              end;
  if v_status is null then
    return new;
  end if;

  select id into v_instance_id
  from public.routine_instances
  where routine_id = new.routine_id
    and occurrence_date = new.task_date
    and status = 'pending';

  if v_instance_id is not null then
    perform public.resolve_routine_instance(v_instance_id, v_status);
  end if;

  return new;
end;
$$;

drop trigger if exists tasks_sync_routine_instance on public.tasks;
create trigger tasks_sync_routine_instance
  after update of status on public.tasks
  for each row execute function public.sync_routine_instance_from_task();


-- ---------------------------------------------------------------------------
-- sweep_missed() — the end-of-day cutoff pass (§6.2, §6.3)
-- ---------------------------------------------------------------------------
-- Anything still open when the day closes becomes "missed", which resets the
-- routine streak and puts a notification in the student's inbox. Defaults to
-- yesterday because the job runs just after midnight.
-- ---------------------------------------------------------------------------
create or replace function public.sweep_missed(p_date date default (current_date - 1))
returns table (routines_missed integer, tasks_missed integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  ri        record;
  t         record;
  v_routines integer := 0;
  v_tasks    integer := 0;
begin
  -- Routine instances first: resolve_routine_instance() also resets the streak.
  for ri in
    select r.id, r.user_id, r.routine_id, ro.name
    from public.routine_instances r
    join public.routines ro on ro.id = r.routine_id
    where r.status = 'pending' and r.occurrence_date = p_date
  loop
    perform public.resolve_routine_instance(ri.id, 'missed');
    perform public.notify_once(
      ri.user_id, 'routine_missed',
      'Missed routine: ' || ri.name,
      format('You did not complete "%s" on %s. Your streak has reset — start a new one today.', ri.name, p_date),
      'routine_instance', ri.id
    );
    v_routines := v_routines + 1;
  end loop;

  -- Then plain tasks. Routine-sourced tasks were already flipped by the
  -- trigger above, so the filter excludes anything already resolved.
  for t in
    select id, user_id, title
    from public.tasks
    where status = 'todo' and task_date = p_date
  loop
    update public.tasks set status = 'missed' where id = t.id;
    perform public.notify_once(
      t.user_id, 'task_missed',
      'Missed task: ' || t.title,
      format('"%s" was scheduled for %s and is still open. Move it to today or reschedule it.', t.title, p_date),
      'task', t.id
    );
    v_tasks := v_tasks + 1;
  end loop;

  return query select v_routines, v_tasks;
end;
$$;

comment on function public.sweep_missed(date) is
  'End-of-day pass: pending routine instances and open tasks become missed, streaks reset, notifications raised.';
