-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 1700  Activity feed triggers + Realtime (§3.20)
-- ---------------------------------------------------------------------------
-- The admin live feed is populated by database triggers and by explicit inserts
-- from the Edge Functions. The frontend never writes to activity_events — there
-- is no INSERT policy for any client role — so the feed reflects what actually
-- happened rather than what a client claimed happened.
-- ---------------------------------------------------------------------------

create or replace function public.log_activity_signup()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.activity_events (event_type, user_id, summary, detail)
  values ('signup', new.id, new.full_name || ' signed up', new.college_email);
  return new;
end;
$$;

drop trigger if exists profiles_log_signup on public.profiles;
create trigger profiles_log_signup
  after insert on public.profiles
  for each row execute function public.log_activity_signup();


create or replace function public.log_activity_task_completed()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'done' and old.status is distinct from 'done' then
    insert into public.activity_events (event_type, user_id, summary, detail)
    values ('task_completed', new.user_id, 'Task completed: ' || new.title,
            'priority ' || new.priority::text || ', source ' || new.source::text);
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_log_completed on public.tasks;
create trigger tasks_log_completed
  after update of status on public.tasks
  for each row execute function public.log_activity_task_completed();


create or replace function public.log_activity_routine_created()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.activity_events (event_type, user_id, summary, detail)
  values ('routine_created', new.user_id, 'Routine created: ' || new.name,
          new.cadence::text || ' at ' || new.scheduled_time::text);
  return new;
end;
$$;

drop trigger if exists routines_log_created on public.routines;
create trigger routines_log_created
  after insert on public.routines
  for each row execute function public.log_activity_routine_created();


create or replace function public.log_activity_routine_missed()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text;
begin
  if new.status = 'missed' and old.status is distinct from 'missed' then
    select name into v_name from public.routines where id = new.routine_id;
    insert into public.activity_events (event_type, user_id, summary, detail)
    values ('routine_missed', new.user_id,
            'Routine missed: ' || coalesce(v_name, 'unknown'),
            'on ' || new.occurrence_date::text);
  end if;
  return new;
end;
$$;

drop trigger if exists routine_instances_log_missed on public.routine_instances;
create trigger routine_instances_log_missed
  after update of status on public.routine_instances
  for each row execute function public.log_activity_routine_missed();


-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------
-- Adding the table to the supabase_realtime publication is what lets the admin
-- panel subscribe to inserts. Realtime still applies RLS to each subscriber, so
-- the admin-only SELECT policy is what actually restricts the stream — the
-- publication just makes the changes available to be filtered.
--
-- Guarded because the publication only exists on a real Supabase project.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public' and tablename = 'activity_events'
    ) then
      execute 'alter publication supabase_realtime add table public.activity_events';
    end if;
  end if;
end $$;

-- Realtime needs the full old row to evaluate RLS on updates/deletes.
alter table public.activity_events replica identity full;
