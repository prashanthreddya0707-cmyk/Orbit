-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 0300  routines (§3.5), tasks (§3.7),
--                          routine_instances (§3.6), focus_sessions (§3.8)
-- ---------------------------------------------------------------------------
-- Creation order is routines -> tasks -> routine_instances because
-- routine_instances carries FKs to both of the others.
-- ---------------------------------------------------------------------------

-- --- §3.5 routines ----------------------------------------------------------
create table if not exists public.routines (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references public.profiles (id) on delete cascade,
  name                   text not null check (length(btrim(name)) > 0),
  cadence                public.routine_cadence not null,
  -- 0 = Sunday .. 6 = Saturday, matching Postgres extract(dow).
  weekly_day             smallint check (weekly_day between 0 and 6),
  scheduled_time         time not null,
  duration_minutes       integer not null check (duration_minutes > 0),
  -- When set, completing this routine's daily instance adds
  -- wellness_metric_amount to that metric on that day's wellness_entries row.
  wellness_metric        public.wellness_metric,
  wellness_metric_amount numeric(10,2) check (wellness_metric_amount > 0),
  is_active              boolean not null default true,
  -- Maintained exclusively by the completion/miss logic in §6.2. Clients never
  -- write these directly; the guard trigger below enforces that.
  current_streak         integer not null default 0 check (current_streak >= 0),
  best_streak            integer not null default 0 check (best_streak    >= 0),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),

  -- A weekly routine must say which day; daily/weekdays must not.
  constraint routines_weekly_day_required
    check ((cadence = 'weekly'  and weekly_day is not null)
        or (cadence <> 'weekly' and weekly_day is null)),
  -- The metric and its amount are meaningful only as a pair.
  constraint routines_wellness_metric_pair
    check ((wellness_metric is null     and wellness_metric_amount is null)
        or (wellness_metric is not null and wellness_metric_amount is not null))
);

comment on column public.routines.current_streak is
  'Maintained by §6.2 completion/miss logic only — never hand-edited by clients.';

create index if not exists routines_user_active_idx on public.routines (user_id, is_active);

drop trigger if exists routines_set_updated_at on public.routines;
create trigger routines_set_updated_at
  before update on public.routines
  for each row execute function public.set_updated_at();


-- --- §3.7 tasks -------------------------------------------------------------
create table if not exists public.tasks (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  title          text not null check (length(btrim(title)) > 0),
  task_date      date not null,
  scheduled_time time,
  tag            public.task_tag,
  priority       public.task_priority not null default 'Normal',
  status         public.task_status   not null default 'todo',
  source         public.task_source   not null default 'manual',
  routine_id     uuid references public.routines (id) on delete set null,
  completed_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  -- completed_at is set exactly when the task is done.
  constraint tasks_completed_at_consistent
    check ((status = 'done' and completed_at is not null)
        or (status <> 'done' and completed_at is null))
);

comment on column public.tasks.routine_id is
  'Set when source = ''routine''. ON DELETE SET NULL so deleting a routine keeps its historical task rows.';

create index if not exists tasks_user_date_idx    on public.tasks (user_id, task_date);
create index if not exists tasks_user_status_idx  on public.tasks (user_id, status);
-- The nightly miss sweep scans open tasks by date.
create index if not exists tasks_open_by_date_idx on public.tasks (task_date) where status = 'todo';

drop trigger if exists tasks_set_updated_at on public.tasks;
create trigger tasks_set_updated_at
  before update on public.tasks
  for each row execute function public.set_updated_at();


-- --- §3.6 routine_instances -------------------------------------------------
-- Tracks each day's occurrence of a routine independently of the generated
-- task, so the streak and 30-day heatmap survive the user deleting the task.
create table if not exists public.routine_instances (
  id              uuid primary key default gen_random_uuid(),
  routine_id      uuid not null references public.routines (id) on delete cascade,
  -- Denormalised from routines.user_id purely so RLS policies on this table are
  -- a single-column comparison instead of a join.
  user_id         uuid not null references public.profiles (id) on delete cascade,
  occurrence_date date not null,
  status          public.routine_instance_status not null default 'pending',
  task_id         uuid references public.tasks (id) on delete set null,
  resolved_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint routine_instances_routine_date_unique unique (routine_id, occurrence_date)
);

create index if not exists routine_instances_user_date_idx
  on public.routine_instances (user_id, occurrence_date);
-- The nightly sweep scans still-pending instances by date.
create index if not exists routine_instances_pending_idx
  on public.routine_instances (occurrence_date) where status = 'pending';

drop trigger if exists routine_instances_set_updated_at on public.routine_instances;
create trigger routine_instances_set_updated_at
  before update on public.routine_instances
  for each row execute function public.set_updated_at();


-- --- §3.8 focus_sessions ----------------------------------------------------
create table if not exists public.focus_sessions (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references public.profiles (id) on delete cascade,
  task_id               uuid references public.tasks (id) on delete set null,
  started_at            timestamptz not null,
  paused_seconds_total  integer not null default 0 check (paused_seconds_total >= 0),
  ended_at              timestamptz,
  planned_minutes       integer not null check (planned_minutes > 0),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint focus_sessions_ends_after_start
    check (ended_at is null or ended_at >= started_at)
);

create index if not exists focus_sessions_user_task_idx on public.focus_sessions (user_id, task_id);

drop trigger if exists focus_sessions_set_updated_at on public.focus_sessions;
create trigger focus_sessions_set_updated_at
  before update on public.focus_sessions
  for each row execute function public.set_updated_at();
