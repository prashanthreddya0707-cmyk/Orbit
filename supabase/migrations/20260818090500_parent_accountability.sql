-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 0500  parent_accountability_settings (§3.12),
--                          parent_alerts (§3.13)
-- ---------------------------------------------------------------------------

-- --- §3.12 parent_accountability_settings -----------------------------------
create table if not exists public.parent_accountability_settings (
  user_id            uuid primary key references public.profiles (id) on delete cascade,
  enabled            boolean not null default false,
  parent_name        text,
  parent_phone       text,
  priority_threshold public.parent_priority_threshold not null default 'high_only',
  grace_period       public.parent_grace_period       not null default '60_min',
  daily_alert_cap    integer not null default 1 check (daily_alert_cap between 1 and 3),
  -- Counter + the day it belongs to. Reset to 0 whenever alerts_reset_date has
  -- fallen behind current_date (done inside the send path, §6.4).
  alerts_sent_today  integer not null default 0 check (alerts_sent_today >= 0),
  alerts_reset_date  date    not null default current_date,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  -- The feature cannot be switched on without somebody to actually notify.
  constraint parent_settings_contact_required_when_enabled
    check (enabled = false
           or (parent_name is not null and length(btrim(parent_name)) > 0
               and parent_phone is not null and length(btrim(parent_phone)) > 0))
);

comment on constraint parent_settings_contact_required_when_enabled
  on public.parent_accountability_settings is
  'Parent Accountability is gated behind a parent name + phone at the database level, not only in the UI.';

drop trigger if exists parent_settings_set_updated_at on public.parent_accountability_settings;
create trigger parent_settings_set_updated_at
  before update on public.parent_accountability_settings
  for each row execute function public.set_updated_at();


-- --- §3.13 parent_alerts ----------------------------------------------------
create table if not exists public.parent_alerts (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  task_id          uuid not null references public.tasks (id) on delete cascade,
  status           public.parent_alert_status not null default 'pending',
  grace_expires_at timestamptz not null,
  sent_at          timestamptz,
  resolved_at      timestamptz,
  failure_reason   text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- At most one live alert per task: re-saving a task must not stack alerts.
create unique index if not exists parent_alerts_one_open_per_task
  on public.parent_alerts (task_id) where status = 'pending';

-- This is precisely the query the escalation sweep runs.
create index if not exists parent_alerts_due_idx
  on public.parent_alerts (status, grace_expires_at);
create index if not exists parent_alerts_user_idx
  on public.parent_alerts (user_id, created_at desc);

drop trigger if exists parent_alerts_set_updated_at on public.parent_alerts;
create trigger parent_alerts_set_updated_at
  before update on public.parent_alerts
  for each row execute function public.set_updated_at();
