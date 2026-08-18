-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 0900  Authorization helper functions (§5)
-- ---------------------------------------------------------------------------
-- These are the only place a policy is allowed to ask "who is this?". Policies
-- call them instead of repeating subqueries, so the definition of "admin" or
-- "blocked" exists once.
--
-- All three are SECURITY DEFINER. That is required, not stylistic: a policy on
-- public.profiles that selected from public.profiles would recurse forever
-- under RLS. Running as the owner reads the table without re-entering policy
-- evaluation. search_path is pinned so a caller cannot shadow public with a
-- temp schema and feed the function a fake profiles table.
-- ---------------------------------------------------------------------------

create or replace function public.is_admin(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = uid and p.role = 'admin'
  );
$$;

comment on function public.is_admin(uuid) is
  'True when the given user has role = admin. SECURITY DEFINER to avoid RLS recursion on profiles.';


create or replace function public.is_blocked_uid(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select p.is_blocked from public.profiles p where p.id = uid),
    false
  );
$$;

comment on function public.is_blocked_uid(uuid) is
  'True when the given user is blocked. Folded into every owner-scoped write policy so a blocked session cannot write even if its JWT is still valid.';


-- ---------------------------------------------------------------------------
-- is_admin_session() — admin privilege requires a two-factor session.
-- ---------------------------------------------------------------------------
-- §4 requires admins to authenticate with a second factor. Enforcing that only
-- in the login screen would make it a UI convention: anyone holding an admin
-- password could still call PostgREST directly with a password-only (aal1)
-- token and read every user's data.
--
-- Supabase stamps the achieved assurance level into the JWT as "aal". This
-- helper demands aal2, so admin-only rows are unreadable until the TOTP
-- challenge has actually been completed. Every admin-scoped policy below uses
-- this function; is_admin() alone is used only where the check is about the
-- account, not about privileged access.
--
-- Consequence for Phase 2: after signInWithPassword the client MUST complete
-- supabase.auth.mfa.challengeAndVerify() before any admin screen will return
-- data. See docs/PHASE1_HANDOFF.md.
-- ---------------------------------------------------------------------------
create or replace function public.is_admin_session()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.is_admin(auth.uid())
     and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;

comment on function public.is_admin_session() is
  'True when the caller is an admin AND their session reached aal2 (TOTP verified). Used by every admin-only policy.';


-- ---------------------------------------------------------------------------
-- can_write_own() — the standard owner-write predicate.
-- ---------------------------------------------------------------------------
-- "This row is mine AND I am not blocked." Used as the USING/WITH CHECK
-- expression for owner-scoped INSERT/UPDATE/DELETE across the schema.
-- ---------------------------------------------------------------------------
create or replace function public.can_write_own(row_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select row_user_id is not null
     and row_user_id = auth.uid()
     and not public.is_blocked_uid(auth.uid());
$$;

comment on function public.can_write_own(uuid) is
  'Owner-write predicate: the row belongs to the caller and the caller is not blocked.';


-- The helpers must be callable by the request roles that policies run as.
grant execute on function public.is_admin(uuid)        to anon, authenticated, service_role;
grant execute on function public.is_blocked_uid(uuid)  to anon, authenticated, service_role;
grant execute on function public.is_admin_session()    to anon, authenticated, service_role;
grant execute on function public.can_write_own(uuid)   to anon, authenticated, service_role;
