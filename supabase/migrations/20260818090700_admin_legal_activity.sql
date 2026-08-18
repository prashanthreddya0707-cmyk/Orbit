-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 0700  admin_slash_commands (§3.16), admin_api_keys (§3.17),
--                          user_reports (§3.18), legal_documents (§3.19),
--                          activity_events (§3.20)
-- ---------------------------------------------------------------------------

-- --- §3.16 admin_slash_commands ---------------------------------------------
create table if not exists public.admin_slash_commands (
  id          uuid primary key default gen_random_uuid(),
  command     text not null unique check (command ~ '^/[a-z_]+$'),
  description text not null check (length(btrim(description)) > 0),
  is_enabled  boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.admin_slash_commands is
  'Deliberately has no usage counter: counts are select count(*) from telegram_command_logs where command = ... so they cannot drift.';

drop trigger if exists admin_slash_commands_set_updated_at on public.admin_slash_commands;
create trigger admin_slash_commands_set_updated_at
  before update on public.admin_slash_commands
  for each row execute function public.set_updated_at();


-- --- §3.17 admin_api_keys ---------------------------------------------------
-- encrypted_key holds the AI provider secret encrypted at rest. It is never
-- exposed to any client: the table's SELECT grant is revoked from anon and
-- authenticated in the RLS migration, and admins read the redacted view
-- admin_api_keys_public instead. Only the Edge Functions, using the service
-- role, ever decrypt it.
create table if not exists public.admin_api_keys (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(btrim(name)) > 0),
  provider       text,
  encrypted_key  text not null,
  -- The only fragment of the original secret that is ever redisplayed.
  last_four      text not null check (length(last_four) = 4),
  status         public.api_key_status not null default 'standby',
  last_called_at timestamptz,
  last_call_ms   integer check (last_call_ms >= 0),
  -- Consecutive failures; the review function demotes a key that keeps failing.
  failure_count  integer not null default 0 check (failure_count >= 0),
  created_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

comment on column public.admin_api_keys.encrypted_key is
  'AES-encrypted provider secret. Never selectable by any client role; decrypted only inside Edge Functions.';

-- The AI functions look up "the key I should use right now" by status.
create index if not exists admin_api_keys_status_idx on public.admin_api_keys (status);

drop trigger if exists admin_api_keys_set_updated_at on public.admin_api_keys;
create trigger admin_api_keys_set_updated_at
  before update on public.admin_api_keys
  for each row execute function public.set_updated_at();


-- --- §3.18 user_reports -----------------------------------------------------
create table if not exists public.user_reports (
  id               uuid primary key default gen_random_uuid(),
  reported_user_id uuid not null references public.profiles (id) on delete cascade,
  reporter_id      uuid references public.profiles (id) on delete set null,
  reason           text not null check (length(btrim(reason)) > 0),
  status           public.report_status not null default 'pending',
  created_at       timestamptz not null default now(),
  reviewed_at      timestamptz,
  reviewed_by      uuid references public.profiles (id) on delete set null,

  constraint user_reports_review_fields_consistent
    check ((status = 'pending' and reviewed_at is null)
        or (status <> 'pending' and reviewed_at is not null))
);

create index if not exists user_reports_reported_status_idx
  on public.user_reports (reported_user_id, status);


-- --- §3.19 legal_documents --------------------------------------------------
-- Versioned CMS for Terms and Privacy. Publishing inserts a new row and demotes
-- every prior row of that doc_type in the same transaction; rows are never
-- overwritten in place, so the archive is the table itself.
create table if not exists public.legal_documents (
  id           uuid primary key default gen_random_uuid(),
  doc_type     public.legal_doc_type not null,
  version      integer not null check (version > 0),
  body         text not null check (length(btrim(body)) > 0),
  is_published boolean not null default false,
  published_at timestamptz,
  published_by uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),

  constraint legal_documents_type_version_unique unique (doc_type, version),
  constraint legal_documents_published_fields_consistent
    check ((is_published = false) or (published_at is not null))
);

-- Enforces "at most one live document per doc_type" in the database rather than
-- trusting the publish function to be the only writer.
create unique index if not exists legal_documents_one_published_per_type
  on public.legal_documents (doc_type) where is_published;


-- --- §3.20 activity_events --------------------------------------------------
-- Backs the admin real-time feed. Written by triggers and Edge Functions only —
-- there is no client INSERT policy, so the frontend can never forge an event.
create table if not exists public.activity_events (
  id         uuid primary key default gen_random_uuid(),
  event_type text not null check (length(btrim(event_type)) > 0),
  user_id    uuid references public.profiles (id) on delete set null,
  summary    text not null check (length(btrim(summary)) > 0),
  detail     text,
  created_at timestamptz not null default now()
);

comment on table public.activity_events is
  'Admin live feed. Realtime-enabled; admin-only SELECT; no client write path.';

create index if not exists activity_events_created_idx on public.activity_events (created_at desc);
create index if not exists activity_events_type_idx    on public.activity_events (event_type, created_at desc);
create index if not exists activity_events_user_idx    on public.activity_events (user_id, created_at desc);
