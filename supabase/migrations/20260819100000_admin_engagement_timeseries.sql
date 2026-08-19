-- ---------------------------------------------------------------------------
-- Orbit — Phase 3 :: the ONE sanctioned backend addition
-- ---------------------------------------------------------------------------
-- Everything else under supabase/ is Phase 1's and is unchanged.
--
-- Why this exists: the Analytics and Active-Users-&-Insights screens plot a
-- per-day series, and `admin_platform_kpis()` only returns point-in-time
-- figures. There was no way to draw those charts from real data without it.
--
-- What each series counts, precisely, because the chart labels alone are
-- ambiguous and a reader six months from now should not have to guess:
--
--   interactions  count(*) of activity_events on that day. Every logged user
--                 action — task completion, routine creation, signup, Telegram
--                 command, AI generation. Matches the KPI `interactions_today`
--                 when the range ends today, deliberately: the chart's last
--                 point and the KPI card must agree or one of them is lying.
--
--   ai_requests   count(*) of activity_events with event_type
--                 'ai_review_generated'. Same definition the KPI
--                 `ai_requests_today` uses. Buddy chat messages are NOT counted:
--                 Phase 1 does not write an activity event for them, and
--                 inventing a different denominator here would make this series
--                 silently disagree with the KPI card beside it.
--
--   active_users  count(distinct user_id) of activity_events on that day —
--                 daily active users. NULL user_id (system events such as the
--                 parent-escalation sweep) is excluded by count(distinct), which
--                 is what we want: a cron job is not an active user.
--
--   registered    cumulative count of STUDENT profiles created on or before that
--                 day. Students only, because that is what the KPI
--                 `registered_users` counts, and the chart sits directly beside
--                 that card — counting admins here would have made the two
--                 disagree by the number of staff accounts. Cumulative rather
--                 than per-day because the screen plots total platform growth;
--                 the per-day figure is recoverable as the first difference,
--                 the cumulative one is not recoverable from a per-day series
--                 that starts mid-history.
--
-- The date spine is generated rather than derived from the data, so a day with
-- no activity plots as a real zero instead of vanishing and making the line
-- appear to skip. This is why the chart cannot be built from a plain group-by.
--
-- Authorization: is_admin_session() — the identical helper Phase 1 uses for
-- every other admin RPC, which requires the JWT's `aal` claim to be 'aal2'.
-- No parallel check, no new privilege tier, no RLS relaxed anywhere.
-- ---------------------------------------------------------------------------

create or replace function public.admin_engagement_timeseries(
  p_start_date date default (current_date - 29),
  p_end_date   date default current_date
)
returns table (
  day           date,
  interactions  bigint,
  ai_requests   bigint,
  active_users  bigint,
  registered    bigint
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

  if p_start_date is null or p_end_date is null then
    raise exception 'start and end dates are required' using errcode = '22023';
  end if;
  if p_end_date < p_start_date then
    raise exception 'end date must not precede start date' using errcode = '22023';
  end if;
  -- A guard rather than a silent clamp: an accidental five-year range would
  -- generate a spine of ~1,800 rows and four correlated subqueries against
  -- activity_events for each, which is a slow query nobody asked for.
  if p_end_date - p_start_date > 366 then
    raise exception 'range must not exceed 366 days' using errcode = '22023';
  end if;

  return query
  with spine as (
    select generate_series(p_start_date, p_end_date, interval '1 day')::date as day
  ),
  events as (
    select
      (a.created_at at time zone 'UTC')::date as day,
      count(*)                                as interactions,
      count(*) filter (where a.event_type = 'ai_review_generated') as ai_requests,
      count(distinct a.user_id)               as active_users
    from public.activity_events a
    where (a.created_at at time zone 'UTC')::date between p_start_date and p_end_date
    group by 1
  )
  select
    s.day,
    coalesce(e.interactions, 0)::bigint,
    coalesce(e.ai_requests,  0)::bigint,
    coalesce(e.active_users, 0)::bigint,
    -- Correlated on purpose: the cumulative total at each day is a running
    -- count over all history, not just over the requested window.
    (select count(*) from public.profiles p
      where p.role = 'student'
        and (p.created_at at time zone 'UTC')::date <= s.day)::bigint
  from spine s
  left join events e on e.day = s.day
  order by s.day;
end;
$$;

comment on function public.admin_engagement_timeseries(date, date) is
  'Admin-only per-day engagement series for the Analytics and Insights screens. '
  'interactions = all activity_events; ai_requests = ai_review_generated only; '
  'active_users = distinct non-null user_id; registered = cumulative student profiles. '
  'Requires an aal2 admin session via is_admin_session().';

-- Grant discipline identical to Phase 1's migration 2000. Two revokes are
-- needed, not one: `revoke ... from public` clears the PUBLIC default, but the
-- hosted project also carries a pg_default_acl that grants EXECUTE on every new
-- function in `public` to anon, authenticated and service_role explicitly. That
-- explicit grant survives a PUBLIC revoke, so anon has to be named. Phase 1 hit
-- the same thing and this migration follows the same remedy.
--
-- `authenticated` is kept and is not a weakening — the function's own
-- is_admin_session() check is the authorization boundary, exactly as it is for
-- admin_platform_kpis() and admin_search_users(). A non-admin authenticated
-- caller reaches the function and is refused with 42501. anon is removed
-- because an unauthenticated caller has no business reaching it at all.
revoke all on function public.admin_engagement_timeseries(date, date) from public;
revoke all on function public.admin_engagement_timeseries(date, date) from anon;
grant execute on function public.admin_engagement_timeseries(date, date)
  to authenticated, service_role;
