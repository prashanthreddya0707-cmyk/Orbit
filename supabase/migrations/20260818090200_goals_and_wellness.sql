-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 0200  goals (§3.2), wellness_goals (§3.3),
--                          wellness_entries (§3.4)
-- ---------------------------------------------------------------------------

-- --- §3.2 goals -------------------------------------------------------------
create table if not exists public.goals (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  kind        public.goal_kind   not null,
  description text not null check (length(btrim(description)) > 0),
  target_date date,
  status      public.goal_status not null default 'active',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists goals_user_status_idx on public.goals (user_id, status);
-- Supports the "goal deadline approaching" sweep.
create index if not exists goals_target_date_idx
  on public.goals (target_date) where status = 'active' and target_date is not null;

drop trigger if exists goals_set_updated_at on public.goals;
create trigger goals_set_updated_at
  before update on public.goals
  for each row execute function public.set_updated_at();


-- --- §3.3 wellness_goals ----------------------------------------------------
-- One row per user. The column defaults are the ONLY place the 8h / 8 glasses /
-- 30 min / 8,000 steps figures are written down — the scoring function reads
-- this row (falling back to these defaults) rather than hardcoding them.
create table if not exists public.wellness_goals (
  user_id               uuid primary key references public.profiles (id) on delete cascade,
  sleep_goal_hours      numeric(4,2) not null default 8    check (sleep_goal_hours    > 0),
  water_goal_glasses    integer      not null default 8    check (water_goal_glasses  > 0),
  exercise_goal_minutes integer      not null default 30   check (exercise_goal_minutes > 0),
  steps_goal            integer      not null default 8000 check (steps_goal          > 0),
  created_at            timestamptz  not null default now(),
  updated_at            timestamptz  not null default now()
);

comment on table public.wellness_goals is
  'Per-user overridable wellness targets. Defaults here are the single source of truth for 8h/8/30/8000.';

drop trigger if exists wellness_goals_set_updated_at on public.wellness_goals;
create trigger wellness_goals_set_updated_at
  before update on public.wellness_goals
  for each row execute function public.set_updated_at();


-- --- §3.4 wellness_entries --------------------------------------------------
-- One row per user per calendar day. Logging is an upsert against today's row,
-- which the unique constraint below makes safe under concurrency.
create table if not exists public.wellness_entries (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  entry_date       date not null,
  sleep_hours      numeric(4,2) not null default 0 check (sleep_hours      >= 0 and sleep_hours <= 24),
  water_glasses    integer      not null default 0 check (water_glasses    >= 0),
  exercise_minutes integer      not null default 0 check (exercise_minutes >= 0),
  steps            integer      not null default 0 check (steps            >= 0),
  created_at       timestamptz  not null default now(),
  updated_at       timestamptz  not null default now(),

  constraint wellness_entries_user_date_unique unique (user_id, entry_date)
);

-- Streak / trend queries always read most-recent-first for one user.
create index if not exists wellness_entries_user_date_idx
  on public.wellness_entries (user_id, entry_date desc);

drop trigger if exists wellness_entries_set_updated_at on public.wellness_entries;
create trigger wellness_entries_set_updated_at
  before update on public.wellness_entries
  for each row execute function public.set_updated_at();
