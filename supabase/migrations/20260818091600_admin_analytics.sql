-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 1600  Super Admin analytics and user management
-- ---------------------------------------------------------------------------
-- Every KPI on the admin dashboard is an aggregation over the same tables the
-- students write to. There is deliberately no admin-owned metrics table: a
-- stored counter is a number that can disagree with reality, and §3 explicitly
-- rules one out.
--
-- All of these are exposed as SECURITY DEFINER functions guarded by
-- is_admin_session() rather than as plain views, because the underlying tables
-- are owner-scoped by RLS — an admin querying them directly correctly sees
-- nothing. The guard is inside the function, so a non-admin calling it gets an
-- error rather than a silently empty result they might mistake for real data.
-- ---------------------------------------------------------------------------

create or replace function public.admin_platform_kpis()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb;
begin
  if not public.is_admin_session() then
    raise exception 'admin privileges required' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'registered_users',   (select count(*) from public.profiles where role = 'student'),
    'blocked_users',      (select count(*) from public.profiles where is_blocked),
    'onboarded_users',    (select count(*) from public.profiles where onboarded_at is not null),
    'active_today',       (select count(distinct user_id) from public.activity_events
                             where created_at >= date_trunc('day', now())),
    'active_this_week',   (select count(distinct user_id) from public.activity_events
                             where created_at >= date_trunc('day', now()) - interval '6 days'),
    'interactions_today', (select count(*) from public.activity_events
                             where created_at >= date_trunc('day', now())),
    'ai_requests_today',  (select count(*) from public.activity_events
                             where event_type = 'ai_review_generated'
                               and created_at >= date_trunc('day', now())),
    'telegram_connected', (select count(*) from public.telegram_links where is_active),
    'flagged_users',      (select count(distinct reported_user_id) from public.user_reports
                             where status = 'pending'),
    -- Sessions still open are excluded rather than counted as zero-length.
    'avg_session_seconds',(select coalesce(round(avg(extract(epoch from (ended_at - started_at)))), 0)
                             from public.session_events
                             where ended_at is not null
                               and started_at >= now() - interval '30 days'),
    'deletion_pending',   (select count(*) from public.profiles where deletion_requested_at is not null)
  ) into v;

  return v;
end;
$$;

comment on function public.admin_platform_kpis() is
  'All Super Admin dashboard KPIs, aggregated live from the product tables. No stored counters.';


-- --- Slash command usage counts, derived not stored (§3.16) -----------------
create or replace function public.admin_slash_command_usage()
returns table (command text, description text, is_enabled boolean, usage_count bigint)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin_session() then
    raise exception 'admin privileges required' using errcode = '42501';
  end if;

  return query
    select c.command, c.description, c.is_enabled,
           (select count(*) from public.telegram_command_logs l where l.command = c.command)
    from public.admin_slash_commands c
    order by c.command;
end;
$$;


-- --- Manage Users: search + detail ------------------------------------------
create or replace function public.admin_search_users(p_query text default '', p_limit integer default 50)
returns table (
  id uuid, full_name text, college_email text, college text,
  role public.user_role, is_blocked boolean,
  onboarded_at timestamptz, created_at timestamptz,
  telegram_connected boolean, interaction_count bigint, open_reports bigint
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin_session() then
    raise exception 'admin privileges required' using errcode = '42501';
  end if;

  return query
    select p.id, p.full_name, p.college_email, p.college, p.role, p.is_blocked,
           p.onboarded_at, p.created_at,
           exists (select 1 from public.telegram_links t
                    where t.user_id = p.id and t.is_active),
           (select count(*) from public.activity_events a where a.user_id = p.id),
           (select count(*) from public.user_reports r
             where r.reported_user_id = p.id and r.status = 'pending')
    from public.profiles p
    where p_query = ''
       or p.full_name     ilike '%' || p_query || '%'
       or p.college_email ilike '%' || p_query || '%'
    order by p.created_at desc
    limit greatest(1, least(p_limit, 200));
end;
$$;


-- --- Block / unblock --------------------------------------------------------
-- Routed through a function rather than a direct UPDATE so the audit columns
-- and the activity feed entry cannot be forgotten, and so an admin cannot
-- block themselves out of the platform by accident.
create or replace function public.admin_set_user_blocked(p_user_id uuid, p_blocked boolean)
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.profiles;
begin
  if not public.is_admin_session() then
    raise exception 'admin privileges required' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'an admin cannot block their own account' using errcode = '22023';
  end if;

  update public.profiles
    set is_blocked = p_blocked,
        blocked_at = case when p_blocked then now() else null end,
        blocked_by = case when p_blocked then auth.uid() else null end
    where id = p_user_id
    returning * into v_row;

  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;

  -- Blocking must also cut off the Telegram companion, not just the web app.
  if p_blocked then
    update public.telegram_links set is_active = false where user_id = p_user_id;
  end if;

  insert into public.activity_events (event_type, user_id, summary, detail)
  values (case when p_blocked then 'user_blocked' else 'user_unblocked' end,
          p_user_id,
          case when p_blocked then 'User blocked by admin' else 'User unblocked by admin' end,
          'by admin ' || coalesce(auth.uid()::text, 'system'));

  return v_row;
end;
$$;


-- --- Account deletion request (§3.1, §7.6) ----------------------------------
-- The student asks; the purge job acts 30 days later. Setting the flag rather
-- than deleting immediately is what makes the "within 30 days" promise
-- auditable, and gives a mistaken request a window to be undone.
create or replace function public.request_account_deletion()
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.profiles;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  update public.profiles
    set deletion_requested_at = coalesce(deletion_requested_at, now())
    where id = auth.uid()
    returning * into v_row;

  insert into public.activity_events (event_type, user_id, summary)
  values ('account_deletion_requested', auth.uid(), 'Account deletion requested');

  return v_row;
end;
$$;

create or replace function public.cancel_account_deletion()
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.profiles;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  update public.profiles
    set deletion_requested_at = null
    where id = auth.uid()
    returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.admin_platform_kpis()                        to authenticated, service_role;
grant execute on function public.admin_slash_command_usage()                  to authenticated, service_role;
grant execute on function public.admin_search_users(text, integer)            to authenticated, service_role;
grant execute on function public.admin_set_user_blocked(uuid, boolean)        to authenticated, service_role;
grant execute on function public.request_account_deletion()                   to authenticated, service_role;
grant execute on function public.cancel_account_deletion()                    to authenticated, service_role;
