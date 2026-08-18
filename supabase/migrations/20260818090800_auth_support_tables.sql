-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 0800  admin_login_attempts (§4), session_events (§3 note)
-- ---------------------------------------------------------------------------
-- Two tables that are NOT in the literal §3 list. Both are called out in the
-- Phase 1 handoff as deliberate additions:
--
--   * admin_login_attempts — §4 explicitly offers "a small admin_login_attempts
--     table or a rate-limited Edge Function" for the admin lockout. The table is
--     chosen because §7 forbids adding Edge Functions beyond the six listed, and
--     lockout state must survive across function instances anyway.
--
--   * session_events — the note at the end of §3 permits this one table, with
--     reasoning, so that "average session length" on the admin dashboard is a
--     measured figure rather than an approximation invented at read time.
-- ---------------------------------------------------------------------------

-- --- Admin login lockout ----------------------------------------------------
-- Keyed by email rather than user id: the attempt is recorded before we know
-- (or are willing to reveal) whether that email belongs to a real account.
create table if not exists public.admin_login_attempts (
  id            uuid primary key default gen_random_uuid(),
  email         text not null,
  succeeded     boolean not null default false,
  -- Which stage failed. Never stores the submitted password or code.
  failure_stage text check (failure_stage in ('password', 'mfa')),
  created_at    timestamptz not null default now()
);

comment on table public.admin_login_attempts is
  'Failed-admin-login ledger backing the 5-strike / 15-minute lockout. Never stores submitted secrets.';

create index if not exists admin_login_attempts_email_time_idx
  on public.admin_login_attempts (lower(email), created_at desc);


-- --- Session length measurement ---------------------------------------------
create table if not exists public.session_events (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at   timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint session_events_ends_after_start
    check (ended_at is null or ended_at >= started_at)
);

comment on table public.session_events is
  'Opened on app focus, closed on unload/idle. Makes admin "avg session length" a measurement rather than a guess.';

create index if not exists session_events_user_idx    on public.session_events (user_id, started_at desc);
create index if not exists session_events_started_idx on public.session_events (started_at desc);

drop trigger if exists session_events_set_updated_at on public.session_events;
create trigger session_events_set_updated_at
  before update on public.session_events
  for each row execute function public.set_updated_at();
