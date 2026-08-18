-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 0600  telegram_links (§3.14), telegram_command_logs (§3.15)
-- ---------------------------------------------------------------------------

-- --- §3.14 telegram_links ---------------------------------------------------
create table if not exists public.telegram_links (
  user_id           uuid primary key references public.profiles (id) on delete cascade,
  -- Telegram ids exceed int4 and are treated as opaque identifiers, so text.
  telegram_user_id  text not null unique,
  telegram_username text,
  connected_at      timestamptz not null default now(),
  is_active         boolean not null default true,
  updated_at        timestamptz not null default now()
);

comment on table public.telegram_links is
  'One Telegram account per Orbit user and vice versa (PK + unique telegram_user_id).';

drop trigger if exists telegram_links_set_updated_at on public.telegram_links;
create trigger telegram_links_set_updated_at
  before update on public.telegram_links
  for each row execute function public.set_updated_at();


-- --- §3.15 telegram_command_logs --------------------------------------------
-- user_id is nullable on purpose: a message from an unlinked or unknown
-- Telegram account is still logged, which is what makes the "no_match" status
-- meaningful in the admin panel.
create table if not exists public.telegram_command_logs (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid references public.profiles (id) on delete set null,
  telegram_user_id text not null,
  command          text not null,
  raw_text         text,
  status           public.telegram_log_status not null,
  created_at       timestamptz not null default now()
);

create index if not exists telegram_command_logs_created_idx
  on public.telegram_command_logs (created_at desc);
-- Backs the admin "usage count per command" figure, which is derived from this
-- table rather than stored on admin_slash_commands where it could drift.
create index if not exists telegram_command_logs_command_idx
  on public.telegram_command_logs (command, created_at desc);
