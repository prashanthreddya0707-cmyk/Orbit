-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 1300  Wellness gap / risk / goal-deadline notifications
--                          (§6.3)
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- consecutive_low_days() — run length of a "bad" streak ending on p_date.
-- ---------------------------------------------------------------------------
-- Walks backwards day by day and stops at the first day that either has no log
-- at all or is not below the threshold. A gap in the log therefore breaks the
-- run rather than being silently treated as a bad day, which is what makes the
-- alerts fire on genuinely consecutive behaviour.
-- ---------------------------------------------------------------------------
create or replace function public.consecutive_low_days(
  p_user_id   uuid,
  p_date      date,
  p_metric    text,      -- 'sleep' | 'water' | 'score'
  p_threshold numeric
)
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_day   date := p_date;
  v_run   integer := 0;
  v_value numeric;
  v_found boolean;
begin
  loop
    if p_metric = 'score' then
      -- A day with no entry scores 0, but only counts if the row exists;
      -- otherwise an untouched account would look like an infinite bad run.
      select true, public.wellness_score(p_user_id, v_day)
        into v_found, v_value
      from public.wellness_entries
      where user_id = p_user_id and entry_date = v_day;
    else
      select true,
             case p_metric
               when 'sleep' then sleep_hours
               when 'water' then water_glasses::numeric
             end
        into v_found, v_value
      from public.wellness_entries
      where user_id = p_user_id and entry_date = v_day;
    end if;

    exit when not coalesce(v_found, false);
    exit when v_value is null or v_value >= p_threshold;

    v_run   := v_run + 1;
    v_day   := v_day - 1;
    v_found := false;

    -- Hard stop: the product only ever reasons about recent behaviour, and an
    -- unbounded walk over years of history would be a pointless scan.
    exit when v_run >= 60;
  end loop;

  return v_run;
end;
$$;

comment on function public.consecutive_low_days(uuid, date, text, numeric) is
  'Length of the run of consecutive logged days ending at p_date where the metric is below p_threshold.';


-- ---------------------------------------------------------------------------
-- check_wellness_risk() — the three pattern rules from the handoff (§6.3)
-- ---------------------------------------------------------------------------
--   sleep : 4+ consecutive logged days under 7 hours
--   water : 4+ consecutive days under 8 glasses
--   score : 5+ consecutive days with a score under 80
--
-- Precedence is resolved server-side, most specific first, and only the single
-- highest-precedence qualifying risk is stored for a given day. The handoff's
-- UI shows one alert at a time; deciding that here rather than in the client
-- means the Telegram bot, the dashboard and any future surface all agree on
-- which risk is "the" risk without re-implementing the ordering.
-- ---------------------------------------------------------------------------
create or replace function public.check_wellness_risk(
  p_user_id uuid,
  p_date    date default current_date
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sleep_run integer;
  v_water_run integer;
  v_score_run integer;
begin
  v_sleep_run := public.consecutive_low_days(p_user_id, p_date, 'sleep', 7);
  if v_sleep_run >= 4 then
    return public.notify_once(
      p_user_id, 'wellness_risk',
      'Sleep is slipping',
      format('You have logged under 7 hours of sleep %s nights running. Short sleep is usually the first thing that drags the rest of your day down.', v_sleep_run),
      null, null
    );
  end if;

  v_water_run := public.consecutive_low_days(p_user_id, p_date, 'water', 8);
  if v_water_run >= 4 then
    return public.notify_once(
      p_user_id, 'wellness_risk',
      'Hydration is low',
      format('You have been under 8 glasses of water for %s days in a row. Try front-loading a couple of glasses before midday.', v_water_run),
      null, null
    );
  end if;

  v_score_run := public.consecutive_low_days(p_user_id, p_date, 'score', 80);
  if v_score_run >= 5 then
    return public.notify_once(
      p_user_id, 'wellness_risk',
      'Your wellness score is trending down',
      format('Your wellness score has been under 80 for %s days straight. Pick one metric to fix rather than all four.', v_score_run),
      null, null
    );
  end if;

  return null;
end;
$$;

comment on function public.check_wellness_risk(uuid, date) is
  'Evaluates the sleep(4d) / water(4d) / score(5d) risk rules, most specific first, and stores at most one risk per day.';


-- ---------------------------------------------------------------------------
-- check_wellness_gaps() — the partway-through-the-day nudge (§6.3)
-- ---------------------------------------------------------------------------
-- Distinct from the risk rules: this is about today, not a pattern. It looks at
-- whichever metric is furthest from its goal and says so.
-- ---------------------------------------------------------------------------
create or replace function public.check_wellness_gaps(p_date date default current_date)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r       record;
  v_count integer := 0;
begin
  for r in
    select p.id as user_id,
           coalesce(ws.score, 0)                as score,
           coalesce(ws.water_points, 0)         as water_points,
           coalesce(ws.exercise_points, 0)      as exercise_points,
           coalesce(ws.steps_points, 0)         as steps_points
    from public.profiles p
    left join public.wellness_scores ws
      on ws.user_id = p.id and ws.entry_date = p_date
    where not p.is_blocked
      and p.deletion_requested_at is null
      and p.onboarded_at is not null
  loop
    if r.score >= 75 then
      continue;
    end if;

    perform public.notify_once(
      r.user_id, 'wellness_gap',
      'Still time to close the gap',
      case
        when r.water_points    < 13 then 'Your water intake is well behind today. A couple of glasses now would move your score meaningfully.'
        when r.exercise_points < 13 then 'No real movement logged yet today. Even a short walk counts toward your exercise goal.'
        when r.steps_points    < 13 then 'Your step count is low for this time of day. A walk between classes would help.'
        else 'Your wellness score is behind where it usually is by now. Pick the metric that is furthest off and fix just that one.'
      end,
      null, null
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;


-- ---------------------------------------------------------------------------
-- check_goal_deadlines() — goals coming due (§6.3)
-- ---------------------------------------------------------------------------
create or replace function public.check_goal_deadlines(p_horizon_days integer default 2)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  g       record;
  v_count integer := 0;
begin
  for g in
    select gl.id, gl.user_id, gl.description, gl.target_date, gl.kind
    from public.goals gl
    join public.profiles p on p.id = gl.user_id
    where gl.status = 'active'
      and gl.target_date is not null
      and gl.target_date between current_date and current_date + p_horizon_days
      and not p.is_blocked
      and p.deletion_requested_at is null
  loop
    perform public.notify_once(
      g.user_id, 'goal_deadline',
      case when g.target_date = current_date
           then 'A goal is due today'
           else format('A goal is due in %s days', g.target_date - current_date) end,
      format('"%s" is set for %s. Worth a look at whether today''s plan actually moves it.', g.description, g.target_date),
      'goal', g.id
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;


-- ---------------------------------------------------------------------------
-- Logging wellness re-evaluates that user's risk immediately.
-- ---------------------------------------------------------------------------
-- Without this the risk alerts would only appear after the nightly job, so a
-- student who logs a fourth bad night at 11pm would not see it until the next
-- day. The check is cheap (it walks at most a handful of rows).
-- ---------------------------------------------------------------------------
create or replace function public.wellness_entry_risk_check()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_latest date;
begin
  -- Evaluate the run ending at the user's most recent logged day, not at the
  -- row that happened to be written.
  --
  -- The risk rules are about "the last N days", which is a property of the
  -- whole log rather than of one row. Anchoring to new.entry_date makes the
  -- result depend on the order rows arrive in: backfilling four short nights
  -- oldest-last would evaluate a one-day run and miss the pattern entirely,
  -- and the app and the Telegram bot writing concurrently could each see a
  -- different answer. Anchoring to the latest logged day makes the check
  -- order-independent.
  select max(entry_date) into v_latest
  from public.wellness_entries
  where user_id = new.user_id;

  perform public.check_wellness_risk(new.user_id, coalesce(v_latest, new.entry_date));
  return new;
end;
$$;

drop trigger if exists wellness_entries_risk_check on public.wellness_entries;
create trigger wellness_entries_risk_check
  after insert or update on public.wellness_entries
  for each row execute function public.wellness_entry_risk_check();
