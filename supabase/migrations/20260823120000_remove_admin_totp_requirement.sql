-- ---------------------------------------------------------------------------
-- Orbit — remove the TOTP (two-factor) requirement from the admin console
-- ---------------------------------------------------------------------------
-- THE CHANGE. `is_admin_session()` demanded the JWT's `aal` claim be 'aal2',
-- so admin-only rows stayed unreadable until a TOTP challenge had been
-- completed on top of the password. Product decision: the superadmin flow is
-- email + password only, full stop. This drops the aal2 clause, so the
-- function is now exactly `is_admin(auth.uid())`.
--
-- WHY THIS ONE FUNCTION IS THE WHOLE CHANGE. Every admin-only RLS policy and
-- every admin-only RPC (`admin_platform_kpis`, `admin_search_users`,
-- `revoke_api_key`, `admin_engagement_timeseries`, `publish_legal_document`,
-- the `profiles_select_own_or_admin` / `profiles_update_own_or_admin`
-- policies, and every other one) calls `is_admin_session()` by name rather
-- than re-checking `aal` itself. That indirection is what makes a one-function
-- change sufficient here instead of a sweep across ~15 call sites.
--
-- WHAT DOES NOT CHANGE. `is_admin(uid)` — an admin *account* still means
-- `profiles.role = 'admin'`, checked the same way it always was. The login
-- lockout (`admin_login_attempts`, `record_admin_login_failure`,
-- `admin_login_status`) is a separate defense against password guessing and
-- stays exactly as it was — this migration touches authentication factors,
-- not brute-force protection. GoTrue's MFA enrolment/challenge endpoints are
-- untouched at the platform level; Orbit's application code simply stops
-- calling them.
--
-- A SECOND, UNRELATED TIGHTENING FOUND WHILE VERIFYING THIS ONE. Every
-- `create or replace function public.is_admin_session()` re-applies the
-- CREATE-time grants named at the bottom of its own migration, including one
-- that has been wrong since Phase 1: `anon` does not need EXECUTE on this
-- function. Every policy that calls it is declared `to authenticated`, and
-- Postgres never attempts to evaluate a `to authenticated` policy's USING
-- clause for an `anon` session in the first place — confirmed empirically
-- here, not assumed: revoking `anon` and then reading the published legal
-- documents as `anon` still succeeds. So the grant was never load-bearing,
-- only over-broad. This migration closes it. It is a strict narrowing next to
-- an already-`security definer` function that itself denies a non-admin, so
-- there is no behaviour this removes for a legitimate caller.
-- ---------------------------------------------------------------------------

create or replace function public.is_admin_session()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.is_admin(auth.uid());
$$;

comment on function public.is_admin_session() is
  'True when the caller is an admin. Historically also required aal2 (TOTP); that requirement was removed — the superadmin flow is email + password only. Kept as a named function, not inlined, because every admin-only policy and RPC calls it and a future authorization change should again be a one-function edit.';

revoke all on function public.is_admin_session() from public;
revoke all on function public.is_admin_session() from anon;
grant execute on function public.is_admin_session() to authenticated, service_role;
