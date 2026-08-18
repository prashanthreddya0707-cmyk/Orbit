-- ---------------------------------------------------------------------------
-- LOCAL TEST HARNESS ONLY — not a migration, never applied to a real project.
-- ---------------------------------------------------------------------------
-- Recreates the parts of a hosted Supabase database that the Orbit migrations
-- depend on (the auth and storage schemas, the anon/authenticated/service_role
-- roles, auth.uid()/auth.jwt(), and the supabase_realtime publication) so the
-- exact same migration files can be applied to a throwaway local Postgres and
-- have their RLS policies exercised by the test suite.
--
-- The definitions below mirror the shapes Supabase actually uses; they are
-- intentionally minimal (no GoTrue internals) because the tests only need
-- identity + JWT claim plumbing.
-- ---------------------------------------------------------------------------

create schema if not exists extensions;
create schema if not exists auth;
create schema if not exists storage;

create extension if not exists "pgcrypto" with schema extensions;
grant usage on schema extensions to public;

-- --- Supabase's three request roles -----------------------------------------
do $$ begin create role anon         nologin noinherit; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin noinherit; exception when duplicate_object then null; end $$;
do $$ begin create role service_role  nologin noinherit bypassrls; exception when duplicate_object then null; end $$;

grant usage on schema public  to anon, authenticated, service_role;
grant usage on schema auth    to anon, authenticated, service_role;
grant usage on schema storage to anon, authenticated, service_role;

-- --- auth.users -------------------------------------------------------------
create table if not exists auth.users (
  id                 uuid primary key default gen_random_uuid(),
  email              text unique,
  encrypted_password text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  raw_app_meta_data  jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- --- Request-context accessors ----------------------------------------------
-- On hosted Supabase these read the verified JWT that PostgREST placed into the
-- request.jwt.claims GUC. Locally the test harness sets the same GUC directly,
-- so policy code behaves identically.
create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb,
    '{}'::jsonb
  );
$$;

create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid;
$$;

create or replace function auth.role() returns text
language sql stable as $$
  select coalesce(auth.jwt() ->> 'role', current_setting('role', true));
$$;

create or replace function auth.email() returns text
language sql stable as $$
  select auth.jwt() ->> 'email';
$$;

-- --- storage ----------------------------------------------------------------
create table if not exists storage.buckets (
  id                 text primary key,
  name               text not null,
  owner              uuid,
  public             boolean not null default false,
  file_size_limit    bigint,
  allowed_mime_types text[],
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table if not exists storage.objects (
  id         uuid primary key default gen_random_uuid(),
  bucket_id  text references storage.buckets (id),
  name       text not null,
  owner      uuid,
  metadata   jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table storage.objects enable row level security;

-- Supabase's helper: splits an object path into its folder segments.
create or replace function storage.foldername(name text) returns text[]
language plpgsql immutable as $$
declare parts text[];
begin
  parts := string_to_array(name, '/');
  return parts[1 : array_length(parts, 1) - 1];
end;
$$;

create or replace function storage.filename(name text) returns text
language plpgsql immutable as $$
declare parts text[];
begin
  parts := string_to_array(name, '/');
  return parts[array_length(parts, 1)];
end;
$$;

grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
grant select on storage.buckets to anon, authenticated, service_role;

-- --- Realtime publication ---------------------------------------------------
do $$ begin
  create publication supabase_realtime;
exception when duplicate_object then null; end $$;
