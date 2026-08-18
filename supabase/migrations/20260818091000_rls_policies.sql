-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 1000  Row Level Security policies (§5)
-- ---------------------------------------------------------------------------
-- RLS is enabled on EVERY table in the schema. Any table added later without a
-- policy is therefore closed by default rather than open by default.
--
-- Baseline grants first: on Supabase the request roles reach tables through
-- PostgREST, so a table with RLS but no GRANT is invisible, and a table with a
-- GRANT but no policy is empty. Both layers are set explicitly here rather than
-- inherited from default privileges, so the intent is readable in one place.
-- ---------------------------------------------------------------------------

-- Nothing in this schema is readable by an anonymous visitor except the
-- published legal documents, which are granted back explicitly further down.
revoke all on all tables in schema public from anon;

grant select, insert, update, delete on
  public.goals,
  public.wellness_goals,
  public.wellness_entries,
  public.routines,
  public.routine_instances,
  public.tasks,
  public.focus_sessions,
  public.ai_reviews,
  public.ai_chat_messages,
  public.notifications,
  public.parent_accountability_settings,
  public.telegram_links,
  public.session_events,
  public.profiles,
  public.user_reports,
  public.admin_slash_commands,
  public.legal_documents
to authenticated;

-- Read-only surfaces for the client roles; all writes here happen through
-- triggers, Edge Functions or the service role.
grant select on public.parent_alerts, public.telegram_command_logs, public.activity_events
  to authenticated;

-- admin_api_keys is the one table no client role may touch at all, at any
-- privilege level. Admins read the redacted view created in migration 1300;
-- only the service role inside an Edge Function reads the real column.
revoke all on public.admin_api_keys from anon, authenticated;

-- The lockout ledger is written through SECURITY DEFINER RPCs, never directly.
revoke all on public.admin_login_attempts from anon, authenticated;

grant all on all tables in schema public to service_role;


-- ---------------------------------------------------------------------------
-- Enable RLS everywhere.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles','goals','wellness_goals','wellness_entries','routines',
    'routine_instances','tasks','focus_sessions','ai_reviews','ai_chat_messages',
    'notifications','parent_accountability_settings','parent_alerts',
    'telegram_links','telegram_command_logs','admin_slash_commands',
    'admin_api_keys','user_reports','legal_documents','activity_events',
    'admin_login_attempts','session_events'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;


-- ---------------------------------------------------------------------------
-- Owner-scoped tables (§5, row 2 of the matrix).
-- ---------------------------------------------------------------------------
-- These thirteen tables share one policy shape: the owner sees and writes their
-- own rows, nobody else sees anything, and a blocked user cannot write. They are
-- generated in a loop deliberately — hand-copying the same four policies
-- thirteen times is how one table quietly ends up with a subtly different
-- predicate. The generated SQL is identical for every table apart from the name.
--
-- Read for these tables is intentionally NOT admin-visible: an operator has no
-- business reading a student's tasks, wellness log or AI chat history. Admin
-- dashboards use the aggregate views in migration 1300 instead.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'goals','wellness_goals','wellness_entries','routines','routine_instances',
    'tasks','focus_sessions','ai_reviews','ai_chat_messages','notifications',
    'parent_accountability_settings','telegram_links','session_events'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_select_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_update_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete_own', t);

    execute format($f$
      create policy %I on public.%I
        for select to authenticated
        using (user_id = auth.uid())
    $f$, t || '_select_own', t);

    execute format($f$
      create policy %I on public.%I
        for insert to authenticated
        with check (public.can_write_own(user_id))
    $f$, t || '_insert_own', t);

    execute format($f$
      create policy %I on public.%I
        for update to authenticated
        using (public.can_write_own(user_id))
        with check (public.can_write_own(user_id))
    $f$, t || '_update_own', t);

    execute format($f$
      create policy %I on public.%I
        for delete to authenticated
        using (public.can_write_own(user_id))
    $f$, t || '_delete_own', t);
  end loop;
end $$;


-- ---------------------------------------------------------------------------
-- profiles (§5, row 1)
-- ---------------------------------------------------------------------------
-- SELECT: owner or admin. INSERT: none — the row is created by
-- handle_new_user(), so there is deliberately no client insert path at all.
-- UPDATE: owner or admin, with the privileged-column guard trigger from
-- migration 0100 stopping a student from granting themselves role = 'admin'.
-- DELETE: admin only; a student's own "delete my account" sets
-- deletion_requested_at and the purge job removes the row 30 days later.
-- ---------------------------------------------------------------------------
drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy profiles_select_own_or_admin on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin_session());

drop policy if exists profiles_update_own_or_admin on public.profiles;
create policy profiles_update_own_or_admin on public.profiles
  for update to authenticated
  using (
    (id = auth.uid() and not public.is_blocked_uid(auth.uid()))
    or public.is_admin_session()
  )
  with check (
    (id = auth.uid() and not public.is_blocked_uid(auth.uid()))
    or public.is_admin_session()
  );

drop policy if exists profiles_delete_admin on public.profiles;
create policy profiles_delete_admin on public.profiles
  for delete to authenticated
  using (public.is_admin_session());


-- ---------------------------------------------------------------------------
-- parent_alerts (§5, row 3)
-- ---------------------------------------------------------------------------
-- The student may watch their own escalation status (the "pending countdown /
-- resolved" state the notifications surface) but may not create, edit or
-- delete alerts — otherwise the accountability feature would be trivially
-- defeated by deleting the row before it fires. All writes come from the
-- escalation trigger and the send-parent-alert Edge Function.
-- ---------------------------------------------------------------------------
drop policy if exists parent_alerts_select_own_or_admin on public.parent_alerts;
create policy parent_alerts_select_own_or_admin on public.parent_alerts
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin_session());

drop policy if exists parent_alerts_update_admin on public.parent_alerts;
create policy parent_alerts_update_admin on public.parent_alerts
  for update to authenticated
  using (public.is_admin_session())
  with check (public.is_admin_session());

drop policy if exists parent_alerts_delete_admin on public.parent_alerts;
create policy parent_alerts_delete_admin on public.parent_alerts
  for delete to authenticated
  using (public.is_admin_session());


-- ---------------------------------------------------------------------------
-- Admin-read, server-write log tables (§5, row 4)
-- ---------------------------------------------------------------------------
-- No INSERT/UPDATE/DELETE policy exists for either table, so no client session
-- can write to them regardless of grants. Rows arrive from triggers and Edge
-- Functions running as the service role.
-- ---------------------------------------------------------------------------
drop policy if exists telegram_command_logs_select_admin on public.telegram_command_logs;
create policy telegram_command_logs_select_admin on public.telegram_command_logs
  for select to authenticated
  using (public.is_admin_session());

drop policy if exists activity_events_select_admin on public.activity_events;
create policy activity_events_select_admin on public.activity_events
  for select to authenticated
  using (public.is_admin_session());


-- ---------------------------------------------------------------------------
-- Admin-managed tables (§5, row 5)
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['admin_slash_commands','user_reports'] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format($f$
      create policy %I on public.%I
        for all to authenticated
        using (public.is_admin_session())
        with check (public.is_admin_session())
    $f$, t || '_admin_all', t);
  end loop;
end $$;

-- user_reports rows are history: §5 asks us to keep them rather than delete.
-- The FOR ALL policy above would permit DELETE, so it is revoked at the grant
-- layer instead, which no policy can re-open.
revoke delete on public.user_reports from authenticated;

-- admin_api_keys has no policy for the client roles at all. Every grant was
-- revoked above; this policy exists only so the table is not silently
-- policy-less if a future migration re-grants it by accident.
drop policy if exists admin_api_keys_admin_all on public.admin_api_keys;
create policy admin_api_keys_admin_all on public.admin_api_keys
  for all to authenticated
  using (public.is_admin_session())
  with check (public.is_admin_session());

-- The lockout ledger is never client-readable: knowing how many attempts remain
-- for an arbitrary email is itself an account-enumeration oracle. Reads happen
-- through the SECURITY DEFINER RPC, which answers only for the email asked
-- about and never says whether that account exists.
drop policy if exists admin_login_attempts_no_client_access on public.admin_login_attempts;
create policy admin_login_attempts_no_client_access on public.admin_login_attempts
  for select to authenticated
  using (false);


-- ---------------------------------------------------------------------------
-- legal_documents (§5, row 6)
-- ---------------------------------------------------------------------------
-- Split SELECT, exactly as §5 requires: the published row of each doc_type is
-- world-readable including logged-out visitors, because the Terms and Privacy
-- pages must render before anyone signs in. Drafts are admin-only.
-- ---------------------------------------------------------------------------
grant select on public.legal_documents to anon;

drop policy if exists legal_documents_select_published_public on public.legal_documents;
create policy legal_documents_select_published_public on public.legal_documents
  for select to anon, authenticated
  using (is_published = true);

drop policy if exists legal_documents_select_all_admin on public.legal_documents;
create policy legal_documents_select_all_admin on public.legal_documents
  for select to authenticated
  using (public.is_admin_session());

drop policy if exists legal_documents_insert_admin on public.legal_documents;
create policy legal_documents_insert_admin on public.legal_documents
  for insert to authenticated
  with check (public.is_admin_session());

drop policy if exists legal_documents_update_admin on public.legal_documents;
create policy legal_documents_update_admin on public.legal_documents
  for update to authenticated
  using (public.is_admin_session())
  with check (public.is_admin_session());

drop policy if exists legal_documents_delete_admin on public.legal_documents;
create policy legal_documents_delete_admin on public.legal_documents
  for delete to authenticated
  using (public.is_admin_session());
