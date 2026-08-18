-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 1900  Scheduled jobs (§6.2–§6.4, §7.5, §7.6, §11)
-- ---------------------------------------------------------------------------
-- Scheduling mechanism: pg_cron, not Supabase Scheduled Edge Functions.
--
-- Reasoning (§11 asks for this choice to be stated rather than assumed): every
-- nightly job except two is pure data computation over tables in this database
-- — generation, the miss sweep, streak resets, notification fan-out. Running
-- those in Postgres keeps them transactional with the data they touch and
-- removes a network hop that can half-fail. The two that genuinely need to
-- leave the database (the Telegram brief and the account purge, which needs the
-- Auth admin API) are invoked over HTTP by pg_net from the same scheduler, so
-- there is still exactly one place to look at when asking "did last night run?".
--
-- Cadence:
--   00:01  generate today's routine instances and tasks
--   00:05  sweep yesterday's misses (streak resets + notifications)
--   02:00  goal deadline notifications
--   06:00  push the Telegram morning brief
--   13:00  midday wellness gap nudge
--   03:00  purge accounts 30 days past their deletion request
--   */15   parent accountability escalation scan
--
-- The escalation scan runs every 15 minutes rather than nightly because a grace
-- period can be as short as 30 minutes; a nightly scan would make "30 min"
-- meaningless.
--
-- The whole migration is guarded: pg_cron and pg_net exist on hosted Supabase
-- but not on a bare local Postgres, and the migration must stay replayable
-- against both.
-- ---------------------------------------------------------------------------

do $$
declare
  v_has_cron boolean;
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron unavailable (%), skipping schedule creation', sqlerrm;
  end;

  select exists (select 1 from pg_extension where extname = 'pg_cron') into v_has_cron;

  if not v_has_cron then
    raise notice 'pg_cron not installed — scheduled jobs were NOT created in this database';
    return;
  end if;

  -- Re-running the migration must not stack duplicate schedules.
  perform cron.unschedule(jobname)
  from cron.job
  where jobname in (
    'orbit_generate_routine_instances',
    'orbit_sweep_missed',
    'orbit_goal_deadlines',
    'orbit_wellness_gaps',
    'orbit_parent_alert_scan'
  );

  perform cron.schedule('orbit_generate_routine_instances', '1 0 * * *',
    $cron$ select public.generate_routine_instances(current_date); $cron$);

  perform cron.schedule('orbit_sweep_missed', '5 0 * * *',
    $cron$ select public.sweep_missed(current_date - 1); $cron$);

  perform cron.schedule('orbit_goal_deadlines', '0 2 * * *',
    $cron$ select public.check_goal_deadlines(2); $cron$);

  perform cron.schedule('orbit_wellness_gaps', '0 13 * * *',
    $cron$ select public.check_wellness_gaps(current_date); $cron$);

  perform cron.schedule('orbit_parent_alert_scan', '*/15 * * * *',
    $cron$ select public.process_parent_alerts(); $cron$);
end $$;


-- ---------------------------------------------------------------------------
-- HTTP-invoked scheduled Edge Functions.
-- ---------------------------------------------------------------------------
-- push-telegram-brief and purge-deleted-accounts cannot run inside Postgres:
-- one calls the Telegram API, the other needs the Auth admin API to remove
-- auth.users rows. pg_net posts to them on schedule.
--
-- The URL and the shared secret are read from database settings rather than
-- being written into this migration, so no credential is ever committed:
--
--   alter database postgres set app.settings.functions_url = 'https://<ref>.supabase.co/functions/v1';
--   alter database postgres set app.settings.cron_secret   = '<ORBIT_CRON_SECRET>';
--
-- If those settings are absent the jobs are simply not scheduled, and the
-- notice below says so, rather than scheduling a job that posts to a null URL
-- every night.
-- ---------------------------------------------------------------------------
do $$
declare
  v_url    text := current_setting('app.settings.functions_url', true);
  v_secret text := current_setting('app.settings.cron_secret',  true);
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;

  begin
    -- Installed into `extensions`, not public: pg_net is not relocatable
    -- afterwards, so getting the schema right at creation time is the only
    -- cheap moment. Its functions live in the `net` schema either way.
    create extension if not exists pg_net with schema extensions;
  exception when others then
    raise notice 'pg_net unavailable (%), HTTP-invoked jobs not scheduled', sqlerrm;
    return;
  end;

  if v_url is null or v_secret is null then
    raise notice 'app.settings.functions_url / app.settings.cron_secret not set — '
                 'push-telegram-brief and purge-deleted-accounts were NOT scheduled';
    return;
  end if;

  perform cron.unschedule(jobname)
  from cron.job
  where jobname in ('orbit_push_telegram_brief', 'orbit_purge_deleted_accounts');

  perform cron.schedule('orbit_push_telegram_brief', '0 6 * * *', format(
    $cron$ select net.http_post(
      url     := %L,
      headers := jsonb_build_object('Content-Type','application/json','x-orbit-cron-secret', %L),
      body    := '{}'::jsonb
    ); $cron$, v_url || '/push-telegram-brief', v_secret));

  perform cron.schedule('orbit_purge_deleted_accounts', '0 3 * * *', format(
    $cron$ select net.http_post(
      url     := %L,
      headers := jsonb_build_object('Content-Type','application/json','x-orbit-cron-secret', %L),
      body    := '{}'::jsonb
    ); $cron$, v_url || '/purge-deleted-accounts', v_secret));
end $$;
