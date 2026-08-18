-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 0100  profiles (§3.1)
-- ---------------------------------------------------------------------------
-- auth.users is the single source of identity. profiles carries the product
-- attributes that hang off an identity. There is deliberately no parallel
-- password/credential table anywhere in this schema.
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id                    uuid primary key references auth.users (id) on delete cascade,
  full_name             text        not null check (length(btrim(full_name)) > 0),
  -- Mirror of the auth email. Kept here so RLS-restricted contexts and admin
  -- search can join/filter on it without reaching into the auth schema.
  college_email         text        not null unique check (position('@' in college_email) > 1),
  college               text,
  course_and_year       text,
  avatar_url            text,
  role                  public.user_role not null default 'student',
  is_blocked            boolean     not null default false,
  blocked_at            timestamptz,
  blocked_by            uuid references public.profiles (id) on delete set null,
  -- Set when the guided setup wizard completes; null means a returning student
  -- should be routed back into setup rather than the dashboard.
  onboarded_at          timestamptz,
  -- Set when the student requests account deletion; the purge job in §7.6
  -- hard-deletes 30 days after this timestamp.
  deletion_requested_at timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  -- blocked_at/blocked_by only make sense together with is_blocked.
  constraint profiles_block_fields_consistent
    check ((is_blocked = false and blocked_at is null)
        or (is_blocked = true  and blocked_at is not null))
);

comment on table public.profiles is
  'One row per auth.users row. Created automatically by handle_new_user().';
comment on column public.profiles.college_email is
  'Mirror of auth.users.email so admin search and RLS-restricted queries do not need auth schema access.';
comment on column public.profiles.deletion_requested_at is
  'Account deletion request timestamp; purge-deleted-accounts hard-deletes 30 days later.';

create index if not exists profiles_role_idx          on public.profiles (role);
create index if not exists profiles_is_blocked_idx    on public.profiles (is_blocked);
create index if not exists profiles_college_email_idx on public.profiles (college_email);
-- Supports the purge job's "who is due for deletion" scan.
create index if not exists profiles_deletion_requested_idx
  on public.profiles (deletion_requested_at) where deletion_requested_at is not null;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();


-- ---------------------------------------------------------------------------
-- handle_new_user() — profile creation on sign-up (§4)
-- ---------------------------------------------------------------------------
-- Runs as a trigger on auth.users so a profile always exists, even if the
-- client crashes, navigates away, or never calls back after sign-up. Client
-- code is never responsible for creating its own profile row.
--
-- full_name is taken from the sign-up metadata; if a caller omits it we fall
-- back to the local part of the email rather than failing the sign-up, because
-- a failed trigger here would surface as an opaque "Database error saving new
-- user" and block registration entirely.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_full_name text;
  v_role      public.user_role;
begin
  v_full_name := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), '');
  if v_full_name is null then
    v_full_name := split_part(new.email, '@', 1);
  end if;

  -- Admins are provisioned out-of-band, never by self-serve sign-up. A client
  -- can put anything it likes in raw_user_meta_data, so the requested role is
  -- honoured only when the sign-up was made with the service role key (which a
  -- browser never holds). Everything else becomes a student.
  v_role := 'student';
  if coalesce(new.raw_app_meta_data ->> 'orbit_role', '') = 'admin' then
    v_role := 'admin';
  end if;

  insert into public.profiles (id, full_name, college_email, role)
  values (new.id, v_full_name, new.email, v_role)
  on conflict (id) do nothing;

  return new;
end;
$$;

comment on function public.handle_new_user() is
  'AFTER INSERT trigger on auth.users: creates the matching public.profiles row.';

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();


-- ---------------------------------------------------------------------------
-- Privilege-escalation guard (§5)
-- ---------------------------------------------------------------------------
-- RLS decides *which rows* a student may update; it cannot express "you may
-- update this row but not these columns". Without this trigger a student could
-- run  update profiles set role = 'admin' where id = auth.uid()  and pass the
-- owner policy. The guard rejects any change to a privileged column unless the
-- actor is an admin or a trusted server context (service role / cron, where
-- auth.uid() is null).
-- ---------------------------------------------------------------------------
create or replace function public.guard_profile_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor      uuid := auth.uid();
  v_actor_role public.user_role;
begin
  if new.role is distinct from old.role
     or new.is_blocked is distinct from old.is_blocked
     or new.blocked_at is distinct from old.blocked_at
     or new.blocked_by is distinct from old.blocked_by
  then
    -- Trusted server context: no end-user JWT on the request.
    if v_actor is null then
      return new;
    end if;

    select p.role into v_actor_role from public.profiles p where p.id = v_actor;

    if v_actor_role is distinct from 'admin' then
      raise exception
        'permission denied: role, is_blocked, blocked_at and blocked_by may only be changed by an admin'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_guard_privileged_columns on public.profiles;
create trigger profiles_guard_privileged_columns
  before update on public.profiles
  for each row execute function public.guard_profile_privileged_columns();
