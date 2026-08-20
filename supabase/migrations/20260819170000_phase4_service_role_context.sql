-- ---------------------------------------------------------------------------
-- Orbit — Phase 4 :: defect 1
-- log_wellness() could not be called by the Telegram webhook.
-- ---------------------------------------------------------------------------
-- THE BUG. `log_wellness(p_metric, p_amount, p_date)` resolved the user with
-- `auth.uid()` and raised 42501 when it was null. `telegram-webhook` calls it
-- through the service-role client, where `auth.uid()` IS null — so `/wellness`
-- from the bot has never been able to log anything. It took the error branch
-- every time and replied "I could not log that just now."
--
-- Every other bot command works because each filters by an explicit `user_id`;
-- only this one delegated identity to the database.
--
-- THE FIX, and the shape of it. Adding `p_user_id` is the obvious move and is
-- dangerous done naively: an explicit user id that any caller may supply turns
-- this function into a write primitive into any account, since it is SECURITY
-- DEFINER and bypasses RLS by construction. So the id is honoured *only* when
-- the caller is genuinely the service role, and a normal JWT that supplies one
-- is refused loudly rather than having it silently ignored — a caller that
-- believes it wrote to another account should be told it did not.
--
-- WHAT "GENUINELY SERVICE ROLE" MEANS HERE. Two independent signals must agree:
--
--   * `current_setting('role')` — the Postgres role PostgREST switched to. Both
--     survive into a SECURITY DEFINER body; `current_user` does not, it becomes
--     the function owner, which is why the obvious check does not work.
--   * `auth.jwt() ->> 'role'` — the claim in the signed token.
--
-- Requiring both means the check fails closed if either is absent or if they
-- disagree. Neither can be produced without the service-role key, which is the
-- same trust boundary the Edge Functions already sit behind.
-- ---------------------------------------------------------------------------

create or replace function public.is_service_role()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(current_setting('role', true), '') = 'service_role'
     and coalesce(auth.jwt() ->> 'role', '')          = 'service_role';
$$;

comment on function public.is_service_role() is
  'True only for a caller PostgREST switched to service_role AND whose signed JWT claims that role. Both signals are required so the check fails closed.';

revoke all on function public.is_service_role() from public;
revoke all on function public.is_service_role() from anon;
grant execute on function public.is_service_role() to authenticated, service_role;


-- The 3-argument version is dropped rather than left alongside the new one:
-- with a defaulted fourth parameter the two overloads are ambiguous and
-- Postgres refuses the call with "function is not unique". Existing callers
-- pass named arguments and resolve to the new signature unchanged.
drop function if exists public.log_wellness(public.wellness_metric, numeric, date);

create or replace function public.log_wellness(
  p_metric  public.wellness_metric,
  p_amount  numeric,
  p_date    date default current_date,
  p_user_id uuid default null
)
returns public.wellness_entries
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid;
  v_row  public.wellness_entries;
begin
  if p_user_id is not null and not public.is_service_role() then
    -- Refused, not ignored. A caller that thinks it wrote somewhere else must
    -- find out here rather than from a support ticket.
    raise exception 'p_user_id may only be supplied by a service-role caller'
      using errcode = '42501';
  end if;

  v_user := coalesce(p_user_id, auth.uid());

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

comment on function public.log_wellness(public.wellness_metric, numeric, date, uuid) is
  'Upserts one wellness metric for a user-day. p_user_id is honoured only for a genuine service-role caller (the Telegram webhook); any other caller supplying it is refused with 42501.';

revoke all on function public.log_wellness(public.wellness_metric, numeric, date, uuid) from public;
revoke all on function public.log_wellness(public.wellness_metric, numeric, date, uuid) from anon;
grant execute on function public.log_wellness(public.wellness_metric, numeric, date, uuid)
  to authenticated, service_role;
