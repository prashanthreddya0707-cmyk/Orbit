-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 2000  Function privilege hardening
-- ---------------------------------------------------------------------------
-- PostgreSQL grants EXECUTE on every new function to PUBLIC by default. On a
-- PostgREST-backed project that means every function in this schema — including
-- the SECURITY DEFINER ones and the whole-platform sweep jobs — is callable by
-- an unauthenticated visitor over /rest/v1/rpc the moment it is created.
--
-- Each of those functions does check its own caller, so this was not an open
-- door; but "the function will refuse you" is one mistake away from "the
-- function forgot to refuse you", and a sweep that any logged-in student could
-- fire would let one account write notifications into every other account's
-- inbox. So the default grant is withdrawn wholesale and re-issued
-- deliberately, function by function.
--
-- Trigger functions are revoked too. PostgreSQL checks EXECUTE on a trigger
-- function when the trigger is created, not each time it fires, so removing the
-- grant does not stop triggers from running (verified against a live database
-- before this migration was written) — it only stops the function from being
-- reachable as an RPC endpoint in its own right.
--
-- Three tiers:
--   anon          — pre-authentication only (the admin lockout gate)
--   authenticated — things a signed-in student or admin legitimately invokes
--   service_role  — sweeps, generation jobs, secret handling: server only
-- ---------------------------------------------------------------------------

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;


-- --- Tier 1: callable before a session exists --------------------------------
-- The lockout gate has to answer an unauthenticated login screen. Both
-- functions answer only about the email passed in, and answer identically
-- whether or not that account exists, so neither is an enumeration oracle.
grant execute on function public.admin_login_status(text)               to anon, authenticated, service_role;
grant execute on function public.record_admin_login_failure(text, text) to anon, authenticated, service_role;


-- --- Tier 2: signed-in users -------------------------------------------------
-- RLS predicates. A policy expression is evaluated as the querying role, so
-- these must be executable by that role or every policy fails closed.
grant execute on function public.is_admin(uuid)       to authenticated, service_role;
grant execute on function public.is_blocked_uid(uuid) to authenticated, service_role;
grant execute on function public.is_admin_session()   to authenticated, service_role;
grant execute on function public.can_write_own(uuid)  to authenticated, service_role;

-- Pure computation, no privilege of its own. Needed by authenticated because
-- the wellness_scores view is security_invoker and calls them as the caller.
grant execute on function public.wellness_metric_points(numeric, numeric) to authenticated, service_role;
grant execute on function public.wellness_default_goals()                 to authenticated, service_role;
grant execute on function public.wellness_score(uuid, date)               to authenticated, service_role;
grant execute on function public.routine_due_on(public.routine_cadence, smallint, date) to authenticated, service_role;
grant execute on function public.priority_meets_threshold(public.task_priority, public.parent_priority_threshold) to authenticated, service_role;
grant execute on function public.parent_grace_expires_at(date, time, public.parent_grace_period) to authenticated, service_role;

-- Actions a student takes on their own data. Each re-checks ownership itself,
-- because SECURITY DEFINER means RLS is not doing it for them.
grant execute on function public.log_wellness(public.wellness_metric, numeric, date) to authenticated, service_role;
grant execute on function public.resolve_routine_instance(uuid, public.routine_instance_status) to authenticated, service_role;
grant execute on function public.request_account_deletion() to authenticated, service_role;
grant execute on function public.cancel_account_deletion()  to authenticated, service_role;

-- Admin surface. Every one of these begins with an is_admin_session() check,
-- so a student calling them gets 42501 rather than data.
grant execute on function public.admin_platform_kpis()                 to authenticated, service_role;
grant execute on function public.admin_slash_command_usage()           to authenticated, service_role;
grant execute on function public.admin_search_users(text, integer)     to authenticated, service_role;
grant execute on function public.admin_set_user_blocked(uuid, boolean) to authenticated, service_role;
grant execute on function public.publish_legal_document(public.legal_doc_type, text) to authenticated, service_role;
grant execute on function public.add_api_key(text, text, text, text, public.api_key_status) to authenticated, service_role;
grant execute on function public.clear_admin_login_failures(text)      to authenticated, service_role;


-- --- Tier 3: server only -----------------------------------------------------
-- These operate across every user in the platform. A student calling
-- sweep_missed() or check_wellness_gaps() would write notifications into other
-- people's inboxes and reset other people's streaks, so no client role gets
-- them at all — only the scheduled jobs and Edge Functions, which authenticate
-- as service_role.
grant execute on function public.notify_once(uuid, public.notification_type, text, text, text, uuid, public.escalation_status) to service_role;
grant execute on function public.generate_routine_instances(date)      to service_role;
grant execute on function public.sweep_missed(date)                    to service_role;
grant execute on function public.check_wellness_risk(uuid, date)       to service_role;
grant execute on function public.check_wellness_gaps(date)             to service_role;
grant execute on function public.check_goal_deadlines(integer)         to service_role;
grant execute on function public.consecutive_low_days(uuid, date, text, numeric) to service_role;
grant execute on function public.process_parent_alerts(timestamptz)    to service_role;
grant execute on function public.mark_parent_alert_sent(uuid)          to service_role;
grant execute on function public.mark_parent_alert_failed(uuid, text)  to service_role;
grant execute on function public.encrypt_api_key(text, text)           to service_role;
grant execute on function public.decrypt_api_key(text, text)           to service_role;


-- ---------------------------------------------------------------------------
-- Pin search_path on the remaining functions.
-- ---------------------------------------------------------------------------
-- The SECURITY DEFINER functions already pin it. These are plain functions, so
-- a mutable search_path cannot be used to escalate — but it can still be used
-- to make one of them resolve a different operator or table than intended, and
-- pinning it costs nothing.
-- ---------------------------------------------------------------------------
alter function public.set_updated_at()                    set search_path = public, pg_temp;
alter function public.wellness_metric_points(numeric, numeric) set search_path = public, pg_temp;
alter function public.wellness_default_goals()            set search_path = public, pg_temp;
alter function public.routine_due_on(public.routine_cadence, smallint, date) set search_path = public, pg_temp;
alter function public.priority_meets_threshold(public.task_priority, public.parent_priority_threshold) set search_path = public, pg_temp;
alter function public.parent_grace_expires_at(date, time, public.parent_grace_period) set search_path = public, pg_temp;
alter function public.encrypt_api_key(text, text)         set search_path = public, extensions, pg_temp;
alter function public.decrypt_api_key(text, text)         set search_path = public, extensions, pg_temp;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prorettype = 'trigger'::regtype
      and p.proconfig is null
  loop
    execute format('alter function %s set search_path = public, pg_temp', f.sig);
  end loop;
end $$;


-- ---------------------------------------------------------------------------
-- Reviewed exception: admin_api_keys_public is a SECURITY DEFINER view.
-- ---------------------------------------------------------------------------
-- Supabase's linter flags every definer view, and normally it is right: such a
-- view bypasses the caller's RLS. Here that is exactly the point, and it is
-- safe for two independent reasons:
--
--   1. encrypted_key is not in the projection. There is no column to leak.
--   2. The view body carries its own `where public.is_admin_session()` gate, so
--      a non-admin (or an admin who has not completed TOTP) selects zero rows.
--
-- A security_invoker view would return nothing to anyone, because no client
-- role holds any grant on the base table — which is the property that makes the
-- raw secret unreachable in the first place.
-- ---------------------------------------------------------------------------
comment on view public.admin_api_keys_public is
  'Redacted admin_api_keys projection. SECURITY DEFINER by design: the base table has no client grants, and this view gates on is_admin_session() while omitting encrypted_key entirely.';
