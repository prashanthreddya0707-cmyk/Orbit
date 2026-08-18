-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 1100  Wellness scoring (§6.1)
-- ---------------------------------------------------------------------------
-- Score = Σ over {sleep, water, exercise, steps} of round(least(actual/goal,1) * 25)
--
-- The clamp is the important part: exceeding a goal is capped at that metric's
-- 25 points, so 9 glasses against an 8-glass goal still scores 25, not 28.
-- Implemented once here and consumed everywhere else (the view, the risk rules,
-- the AI review aggregates) so the formula cannot drift between call sites.
-- ---------------------------------------------------------------------------

create or replace function public.wellness_metric_points(actual numeric, goal numeric)
returns integer
language sql
immutable
as $$
  select case
    when goal is null or goal <= 0 then 0
    when actual is null or actual <= 0 then 0
    else round(least(actual / goal, 1) * 25)::integer
  end;
$$;

comment on function public.wellness_metric_points(numeric, numeric) is
  'Points (0-25) for one wellness metric. Over-achievement is clamped at 25.';


-- ---------------------------------------------------------------------------
-- wellness_score(user, date) — the whole-day 0-100 figure.
-- ---------------------------------------------------------------------------
-- Falls back to the wellness_goals column defaults when the user has no goals
-- row yet, so a brand-new student still gets a meaningful score. The defaults
-- are read out of the catalog rather than retyped, keeping §3.3 the single
-- source of truth for 8h / 8 glasses / 30 min / 8,000 steps.
-- ---------------------------------------------------------------------------
create or replace function public.wellness_default_goals()
returns table (
  sleep_goal_hours      numeric,
  water_goal_glasses    integer,
  exercise_goal_minutes integer,
  steps_goal            integer
)
language sql
stable
as $$
  select
    (select column_default::numeric from information_schema.columns
      where table_schema = 'public' and table_name = 'wellness_goals'
        and column_name = 'sleep_goal_hours'),
    (select column_default::integer from information_schema.columns
      where table_schema = 'public' and table_name = 'wellness_goals'
        and column_name = 'water_goal_glasses'),
    (select column_default::integer from information_schema.columns
      where table_schema = 'public' and table_name = 'wellness_goals'
        and column_name = 'exercise_goal_minutes'),
    (select column_default::integer from information_schema.columns
      where table_schema = 'public' and table_name = 'wellness_goals'
        and column_name = 'steps_goal');
$$;

comment on function public.wellness_default_goals() is
  'Reads the wellness_goals column defaults out of the catalog so the 8/8/30/8000 figures are never retyped in code.';


create or replace function public.wellness_score(p_user_id uuid, p_date date)
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  e record;
  g record;
  d record;
begin
  select * into e
  from public.wellness_entries
  where user_id = p_user_id and entry_date = p_date;

  -- No log for that day is a zero, not a null: the dashboard ring has to show
  -- something and "nothing logged" genuinely is no progress toward any goal.
  if not found then
    return 0;
  end if;

  select * into g from public.wellness_goals where user_id = p_user_id;
  select * into d from public.wellness_default_goals();

  return
      public.wellness_metric_points(e.sleep_hours,      coalesce(g.sleep_goal_hours,      d.sleep_goal_hours))
    + public.wellness_metric_points(e.water_glasses,    coalesce(g.water_goal_glasses,    d.water_goal_glasses))
    + public.wellness_metric_points(e.exercise_minutes, coalesce(g.exercise_goal_minutes, d.exercise_goal_minutes))
    + public.wellness_metric_points(e.steps,            coalesce(g.steps_goal,            d.steps_goal));
end;
$$;

comment on function public.wellness_score(uuid, date) is
  'Wellness score 0-100 for one user-day, using that user''s goals (or the schema defaults).';

grant execute on function public.wellness_metric_points(numeric, numeric) to authenticated, service_role;
grant execute on function public.wellness_default_goals()                 to authenticated, service_role;
grant execute on function public.wellness_score(uuid, date)               to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- wellness_scores view — the read path for dashboards, trends and heatmaps.
-- ---------------------------------------------------------------------------
-- security_invoker = true is essential here. Without it the view would run as
-- its owner and happily hand any authenticated user every other student's
-- wellness history; with it, the underlying wellness_entries policies apply to
-- whoever is querying.
-- ---------------------------------------------------------------------------
create or replace view public.wellness_scores
with (security_invoker = true)
as
select
  e.user_id,
  e.entry_date,
  e.sleep_hours,
  e.water_glasses,
  e.exercise_minutes,
  e.steps,
  coalesce(g.sleep_goal_hours,      d.sleep_goal_hours)      as sleep_goal_hours,
  coalesce(g.water_goal_glasses,    d.water_goal_glasses)    as water_goal_glasses,
  coalesce(g.exercise_goal_minutes, d.exercise_goal_minutes) as exercise_goal_minutes,
  coalesce(g.steps_goal,            d.steps_goal)            as steps_goal,
  public.wellness_metric_points(e.sleep_hours,      coalesce(g.sleep_goal_hours,      d.sleep_goal_hours))      as sleep_points,
  public.wellness_metric_points(e.water_glasses,    coalesce(g.water_goal_glasses,    d.water_goal_glasses))    as water_points,
  public.wellness_metric_points(e.exercise_minutes, coalesce(g.exercise_goal_minutes, d.exercise_goal_minutes)) as exercise_points,
  public.wellness_metric_points(e.steps,            coalesce(g.steps_goal,            d.steps_goal))            as steps_points,
    public.wellness_metric_points(e.sleep_hours,      coalesce(g.sleep_goal_hours,      d.sleep_goal_hours))
  + public.wellness_metric_points(e.water_glasses,    coalesce(g.water_goal_glasses,    d.water_goal_glasses))
  + public.wellness_metric_points(e.exercise_minutes, coalesce(g.exercise_goal_minutes, d.exercise_goal_minutes))
  + public.wellness_metric_points(e.steps,            coalesce(g.steps_goal,            d.steps_goal))          as score
from public.wellness_entries e
left join public.wellness_goals g on g.user_id = e.user_id
cross join lateral public.wellness_default_goals() d;

comment on view public.wellness_scores is
  'Per-day wellness score and per-metric points. security_invoker so the caller''s RLS on wellness_entries applies.';

grant select on public.wellness_scores to authenticated;


-- ---------------------------------------------------------------------------
-- log_wellness() — the upsert the app and the Telegram bot both call (§10.4).
-- ---------------------------------------------------------------------------
-- Logging is an increment against today's row. Doing it as a real upsert on the
-- (user_id, entry_date) unique constraint means two concurrent logs (say the
-- app and a /wellness command arriving together) merge instead of one of them
-- surfacing a duplicate-key error to the user.
-- ---------------------------------------------------------------------------
create or replace function public.log_wellness(
  p_metric public.wellness_metric,
  p_amount numeric,
  p_date   date default current_date
)
returns public.wellness_entries
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_row  public.wellness_entries;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if public.is_blocked_uid(v_user) then
    raise exception 'account is blocked' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'amount must be greater than zero' using errcode = '22023';
  end if;

  insert into public.wellness_entries as w (user_id, entry_date,
      sleep_hours, water_glasses, exercise_minutes, steps)
  values (
    v_user, p_date,
    case when p_metric = 'sleep'    then p_amount else 0 end,
    case when p_metric = 'water'    then p_amount else 0 end,
    case when p_metric = 'exercise' then p_amount else 0 end,
    case when p_metric = 'steps'    then p_amount else 0 end
  )
  on conflict (user_id, entry_date) do update set
    -- Sleep is a measurement of one night, so it is replaced rather than summed;
    -- the other three are cumulative counters over the day.
    sleep_hours      = case when p_metric = 'sleep'    then p_amount            else w.sleep_hours end,
    water_glasses    = case when p_metric = 'water'    then w.water_glasses    + p_amount::integer else w.water_glasses end,
    exercise_minutes = case when p_metric = 'exercise' then w.exercise_minutes + p_amount::integer else w.exercise_minutes end,
    steps            = case when p_metric = 'steps'    then w.steps            + p_amount::integer else w.steps end,
    updated_at       = now()
  returning * into v_row;

  return v_row;
end;
$$;

comment on function public.log_wellness(public.wellness_metric, numeric, date) is
  'Upserts today''s wellness row. Sleep replaces; water/exercise/steps accumulate.';

grant execute on function public.log_wellness(public.wellness_metric, numeric, date)
  to authenticated, service_role;
