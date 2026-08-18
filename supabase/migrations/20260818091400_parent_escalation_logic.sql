-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 1400  Parent Accountability escalation (§6.4)
-- ---------------------------------------------------------------------------

-- --- Does this task's priority meet the user's configured threshold? --------
create or replace function public.priority_meets_threshold(
  p_priority  public.task_priority,
  p_threshold public.parent_priority_threshold
)
returns boolean
language sql
immutable
as $$
  select case p_threshold
    when 'high_only'       then p_priority = 'High'
    when 'high_and_normal' then p_priority in ('High', 'Normal')
    when 'any_task'        then true
    else false
  end;
$$;


-- --- When does the grace period run out? ------------------------------------
-- Measured from the task's scheduled time. A task with no time set is treated
-- as due at end of day, because there is no earlier moment that could fairly be
-- called "late".
create or replace function public.parent_grace_expires_at(
  p_task_date      date,
  p_scheduled_time time,
  p_grace          public.parent_grace_period
)
returns timestamptz
language sql
immutable
as $$
  select case
    when p_grace = 'end_of_day' or p_scheduled_time is null
      then (p_task_date + time '23:59:59')::timestamptz
    else (p_task_date + p_scheduled_time)::timestamptz
       + case p_grace
           when '30_min'  then interval '30 minutes'
           when '60_min'  then interval '60 minutes'
           when '2_hours' then interval '2 hours'
         end
  end;
$$;

grant execute on function public.priority_meets_threshold(public.task_priority, public.parent_priority_threshold)
  to authenticated, service_role;
grant execute on function public.parent_grace_expires_at(date, time, public.parent_grace_period)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- Task changes drive the alert lifecycle.
-- ---------------------------------------------------------------------------
-- Creating or editing a qualifying task arms an alert; completing,
-- rescheduling or dismissing it disarms one. Doing this in a trigger rather
-- than in client code means an alert cannot be avoided by a client that simply
-- never calls the "arm the alert" endpoint.
-- ---------------------------------------------------------------------------
create or replace function public.sync_parent_alert_for_task()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  s        public.parent_accountability_settings;
  v_expiry timestamptz;
begin
  -- Any resolution cancels a pending alert: "complete/reschedule/dismiss
  -- cancels it", per the handoff.
  if tg_op = 'UPDATE' and new.status in ('done', 'rescheduled') then
    update public.parent_alerts
      set status = 'resolved', resolved_at = now()
      where task_id = new.id and status = 'pending';

    update public.notifications
      set escalation_status = 'resolved'
      where type = 'parent_escalation'
        and related_entity_type = 'task'
        and related_entity_id = new.id
        and escalation_status = 'pending';

    return new;
  end if;

  select * into s
  from public.parent_accountability_settings
  where user_id = new.user_id;

  if not found or not s.enabled then
    return new;
  end if;

  if new.status <> 'todo'
     or not public.priority_meets_threshold(new.priority, s.priority_threshold) then
    -- The task no longer qualifies (priority was lowered, say) — retire any
    -- alert that was armed under the old settings.
    update public.parent_alerts
      set status = 'resolved', resolved_at = now()
      where task_id = new.id and status = 'pending';
    return new;
  end if;

  v_expiry := public.parent_grace_expires_at(new.task_date, new.scheduled_time, s.grace_period);

  insert into public.parent_alerts (user_id, task_id, status, grace_expires_at)
  values (new.user_id, new.id, 'pending', v_expiry)
  on conflict (task_id) where status = 'pending'
  do update set grace_expires_at = excluded.grace_expires_at;

  return new;
end;
$$;

drop trigger if exists tasks_sync_parent_alert on public.tasks;
create trigger tasks_sync_parent_alert
  after insert or update of status, priority, scheduled_time, task_date on public.tasks
  for each row execute function public.sync_parent_alert_for_task();


-- ---------------------------------------------------------------------------
-- process_parent_alerts() — the escalation sweep (§6.4)
-- ---------------------------------------------------------------------------
-- Scans alerts whose grace period has run out and decides, per alert:
--
--   task now done/rescheduled -> resolved, nothing sent
--   under the daily cap       -> returned to the caller for sending
--   at the daily cap          -> left pending, nothing sent today
--
-- It deliberately does NOT mark rows 'sent'. Sending happens in the
-- send-parent-alert Edge Function, which owns the provider call and calls
-- mark_parent_alert_sent()/failed() afterwards — so an alert can never be
-- recorded as delivered because a database sweep ran, only because a provider
-- actually accepted it.
-- ---------------------------------------------------------------------------
create or replace function public.process_parent_alerts(p_now timestamptz default now())
returns table (alert_id uuid, user_id uuid, task_id uuid)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
-- The OUT columns above share names with columns on the tables this function
-- reads. Without this pragma every bare `user_id` / `task_id` inside the body
-- is an ambiguity error at runtime; with it, a bare name means the column and
-- the OUT values are assigned explicitly by name before `return next`.
#variable_conflict use_column
declare
  a          record;
  s          public.parent_accountability_settings;
  v_task     public.tasks;
begin
  for a in
    select pa.*
    from public.parent_alerts pa
    where pa.status = 'pending' and pa.grace_expires_at <= p_now
    order by pa.grace_expires_at
  loop
    select * into v_task from public.tasks where id = a.task_id;

    -- Action taken inside the grace period: resolve quietly, send nothing.
    if v_task.status in ('done', 'rescheduled') then
      update public.parent_alerts
        set status = 'resolved', resolved_at = now()
        where id = a.id;

      update public.notifications
        set escalation_status = 'resolved'
        where type = 'parent_escalation'
          and related_entity_type = 'task'
          and related_entity_id = a.task_id
          and escalation_status = 'pending';
      continue;
    end if;

    select pas.* into s
    from public.parent_accountability_settings pas
    where pas.user_id = a.user_id
    for update;

    if not found or not s.enabled then
      update public.parent_alerts
        set status = 'resolved', resolved_at = now()
        where id = a.id;
      continue;
    end if;

    -- Roll the daily counter over before testing it against the cap.
    if s.alerts_reset_date < current_date then
      update public.parent_accountability_settings
        set alerts_sent_today = 0, alerts_reset_date = current_date
        where parent_accountability_settings.user_id = a.user_id
        returning * into s;
    end if;

    -- At the cap: leave the alert pending and send nothing more today, exactly
    -- as the handoff specifies. It stays eligible tomorrow.
    if s.alerts_sent_today >= s.daily_alert_cap then
      continue;
    end if;

    -- Tell the student their parent is about to be contacted, with the
    -- escalation still in the "pending" state the UI counts down against.
    perform public.notify_once(
      a.user_id, 'parent_escalation',
      'Parent alert pending',
      format('"%s" passed its grace period without any action. %s will be notified unless you complete or reschedule it.',
             v_task.title, coalesce(s.parent_name, 'Your parent')),
      'task', a.task_id, 'pending'
    );

    alert_id := a.id;
    user_id  := a.user_id;
    task_id  := a.task_id;
    return next;
  end loop;
end;
$$;

comment on function public.process_parent_alerts(timestamptz) is
  'Escalation sweep: resolves alerts whose task was actioned, enforces the daily cap, and returns the alerts that should actually be sent.';


-- ---------------------------------------------------------------------------
-- Send outcome recording — called by the send-parent-alert Edge Function.
-- ---------------------------------------------------------------------------
-- The cap is re-checked here rather than trusted from the sweep, because the
-- sweep and the send are separate round trips and two concurrent invocations
-- could otherwise both pass a cap of 1.
-- ---------------------------------------------------------------------------
create or replace function public.mark_parent_alert_sent(p_alert_id uuid)
returns public.parent_alerts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.parent_alerts;
  s public.parent_accountability_settings;
begin
  select * into a from public.parent_alerts where id = p_alert_id for update;
  if not found then
    raise exception 'parent alert not found' using errcode = 'P0002';
  end if;
  if a.status <> 'pending' then
    return a;
  end if;

  select * into s
  from public.parent_accountability_settings
  where user_id = a.user_id
  for update;

  if s.alerts_reset_date < current_date then
    update public.parent_accountability_settings
      set alerts_sent_today = 0, alerts_reset_date = current_date
      where parent_accountability_settings.user_id = a.user_id
      returning * into s;
  end if;

  if s.alerts_sent_today >= s.daily_alert_cap then
    raise exception 'daily alert cap reached' using errcode = '23514';
  end if;

  update public.parent_accountability_settings
    set alerts_sent_today = alerts_sent_today + 1
    where parent_accountability_settings.user_id = a.user_id;

  update public.parent_alerts
    set status = 'sent', sent_at = now()
    where id = p_alert_id
    returning * into a;

  insert into public.activity_events (event_type, user_id, summary, detail)
  values ('parent_alert_sent', a.user_id, 'Parent accountability alert sent',
          'alert ' || a.id::text);

  return a;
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
  -- The reason is truncated and stored for operator diagnosis only; it is never
  -- surfaced to the student, whose parent_alerts SELECT policy does expose this
  -- row, so provider error text must not carry credentials or internals.
  update public.parent_alerts
    set status = 'failed',
        failure_reason = left(coalesce(p_reason, 'unknown'), 200)
    where id = p_alert_id and status = 'pending'
    returning * into a;

  if found then
    return a;
  end if;

  -- The alert exists but was no longer pending (already sent or resolved):
  -- return it as it stands rather than forcing it into 'failed'.
  select * into a from public.parent_alerts where id = p_alert_id;
  if found then
    return a;
  end if;

  -- No such alert. Returning NULL is the honest answer; a bare `return a` here
  -- would hand the caller a composite of all-NULL columns, which reads as a
  -- real row until every field is inspected.
  return null;
end;
$$;
