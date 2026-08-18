-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 2300  Three corrections found by the test suite.
-- ---------------------------------------------------------------------------
-- The definitive versions of these three functions now live in migrations 1200,
-- 1300 and 1400, so a database built from scratch is already correct and this
-- migration is a no-op replay. It exists so that a database provisioned from
-- the earlier revisions converges on the same state.
--
-- 1. resolve_routine_instance() double-counted the streak. Marking the task
--    done fires sync_routine_instance_from_task(), which called back into this
--    function; because the instance status was written last, the re-entry found
--    the row still 'pending', passed the guard, and incremented a second time.
--    Caught by "increments the streak on completion and raises the best".
--
-- 2. wellness_entry_risk_check() anchored the pattern rules to the row being
--    written, so the outcome depended on the order rows arrived in — a backfill
--    written oldest-last missed a genuine four-night run entirely.
--
-- 3. mark_parent_alert_failed() returned a composite of all-NULL columns for an
--    unknown alert, which reads as a real row until every field is inspected.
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

  if auth.uid() is not null then
    if v_inst.user_id <> auth.uid() then
      raise exception 'not authorised for this routine instance' using errcode = '42501';
    end if;
    if public.is_blocked_uid(auth.uid()) then
      raise exception 'account is blocked' using errcode = '42501';
    end if;
  end if;

  if v_inst.status <> 'pending' then
    return v_inst;
  end if;

  select * into v_routine from public.routines where id = v_inst.routine_id;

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
  end if;

  return v_inst;
end;
$$;

create or replace function public.wellness_entry_risk_check()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_latest date;
begin
  select max(entry_date) into v_latest
  from public.wellness_entries
  where user_id = new.user_id;

  perform public.check_wellness_risk(new.user_id, coalesce(v_latest, new.entry_date));
  return new;
end;
$$;

create or replace function public.mark_parent_alert_failed(p_alert_id uuid, p_reason text)
returns public.parent_alerts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.parent_alerts;
begin
  update public.parent_alerts
    set status = 'failed',
        failure_reason = left(coalesce(p_reason, 'unknown'), 200)
    where id = p_alert_id and status = 'pending'
    returning * into a;

  if found then
    return a;
  end if;

  select * into a from public.parent_alerts where id = p_alert_id;
  if found then
    return a;
  end if;

  return null;
end;
$$;

revoke all on function public.resolve_routine_instance(uuid, public.routine_instance_status)
  from public, anon;
grant execute on function public.resolve_routine_instance(uuid, public.routine_instance_status)
  to authenticated, service_role;
revoke all on function public.mark_parent_alert_failed(uuid, text) from public, anon, authenticated;
grant execute on function public.mark_parent_alert_failed(uuid, text) to service_role;
revoke all on function public.wellness_entry_risk_check() from public, anon, authenticated;
