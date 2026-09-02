-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 seed data (§9)
-- ---------------------------------------------------------------------------
-- Two kinds of rows live here:
--
--   1. Reference data the product genuinely needs in every environment —
--      the Telegram slash command catalogue and the initial published Terms
--      and Privacy documents. These are safe and expected in production.
--
--   2. Development-only accounts and sample rows, so Phase 2 has something to
--      build screens against. These are guarded by :seed_dev and are NOT
--      created unless explicitly asked for.
--
-- Passwords are never written into this file. They are supplied at run time:
--
--   psql -v seed_dev=1 -v dev_password="'<password>'" -f supabase/seed.sql
--
-- or, more simply, via the harness:  ./scripts/local-db.sh seed
--
-- Run against a hosted project only for a development or staging environment.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
-- Defaults so the file can be run without any -v flags: reference data only.
\if :{?seed_dev} \else \set seed_dev 0 \endif
\if :{?dev_password} \else \set dev_password '' \endif


-- ===========================================================================
-- 1. Reference data — every environment
-- ===========================================================================

-- --- §3.16 Telegram slash commands -----------------------------------------
-- /streak ships present but disabled, matching the handoff: it is the command
-- an admin can toggle on. Usage counts are never stored here; they are derived
-- from telegram_command_logs.
insert into public.admin_slash_commands (command, description, is_enabled) values
  ('/today',    'Show everything on your plan for today.',              true),
  ('/pending',  'List the tasks you still have open.',                  true),
  ('/done',     'Mark a task complete, e.g. /done submit essay.',       true),
  ('/wellness', 'Log a wellness metric, e.g. /wellness water 2.',       true),
  ('/help',     'List the commands the bot currently understands.',     true),
  ('/streak',   'Show your current and best routine streaks.',          false)
on conflict (command) do update set
  description = excluded.description,
  is_enabled  = excluded.is_enabled;


-- --- §3.19 Initial published legal documents --------------------------------
-- Version 1 of each, published, so the Terms and Privacy pages render for
-- logged-out visitors from the first deploy. Publishing a replacement through
-- the admin CMS archives these rather than overwriting them.
insert into public.legal_documents (doc_type, version, body, is_published, published_at)
select 'terms', 1, $terms$# Terms of Service

_Version 1 — placeholder copy pending legal review._

## 1. Using Orbit
Orbit is a planning, routine and wellness tool for students. You are responsible
for the accuracy of what you record and for the decisions you make from it.
Orbit does not provide medical advice, and its wellness features are not a
substitute for professional care.

## 2. Your account
You need a valid college email address to register. Keep your password to
yourself; you are responsible for activity under your account. We may suspend
an account that is used abusively.

## 3. Your content
Your plans, routines, goals and wellness logs remain yours. You grant us only
the permission needed to store and display them back to you and to operate the
features you switch on.

## 4. AI features
Reviews and Buddy replies are generated from aggregated figures drawn from your
own data. They are suggestions for reflection, not instructions, and Orbit never
builds your plan for you.

## 5. Parent Accountability
This feature is off unless you turn it on, and it sends a one-way message to a
contact you nominate. That contact never gains access to your account or your
data. You can switch it off at any time.

## 6. Ending your account
You can request deletion from your profile at any time. Your plans, routines and
wellness history are removed within 30 days of the request.
$terms$, true, now()
where not exists (select 1 from public.legal_documents where doc_type = 'terms');

insert into public.legal_documents (doc_type, version, body, is_published, published_at)
select 'privacy', 1, $privacy$# Privacy Policy

_Version 1 — placeholder copy pending legal review._

## What we store
Your name, college email, and the college and course details you enter during
setup; the tasks, routines, goals and wellness figures you record; and, if you
connect it, your Telegram account identifier.

## What we do not do
We do not sell your data. We do not show your plans, wellness history or AI
conversations to other users, and platform administrators cannot read them
either — those records are restricted at the database level, not merely hidden
in the interface.

## AI processing
When a review or a Buddy reply is generated, only aggregated figures leave our
systems: counts of tasks, streak lengths and wellness averages. Your name, email
address, credentials and the text of your individual tasks are not sent to the
AI provider.

## Parent Accountability
If you enable it, we store the name and phone number you provide for your
contact and use them solely to send the alerts you configured. The contact
cannot sign in and receives no other information.

## Retention and deletion
You can request deletion from your profile. Plans, routines and wellness history
are permanently removed within 30 days of that request.

## Contact
Questions about this policy can be sent to the address published on our site.
$privacy$, true, now()
where not exists (select 1 from public.legal_documents where doc_type = 'privacy');


-- ===========================================================================
-- 2. Development-only accounts and sample data
-- ===========================================================================
\if :seed_dev

\echo 'Seeding DEVELOPMENT accounts and sample data...'

-- Hand the password to the DO block below through a session setting; psql
-- variables are not visible inside a plpgsql body.
set orbit.dev_password = :'dev_password';

do $dev$
declare
  v_student uuid := '00000000-0000-4000-8000-000000000001';
  v_admin   uuid := '00000000-0000-4000-8000-000000000002';
  v_pw      text := current_setting('orbit.dev_password', true);
  v_routine uuid;
  v_hash    text;
begin
  if v_pw is null or length(v_pw) < 8 then
    raise exception 'a dev_password of at least 8 characters must be supplied to seed dev accounts';
  end if;

  -- bcrypt, the same scheme GoTrue writes, so these accounts can sign in
  -- through the normal password flow.
  v_hash := extensions.crypt(v_pw, extensions.gen_salt('bf'));

  -- Student test account. The handle_new_user() trigger creates the profile.
  insert into auth.users (id, email, encrypted_password, raw_user_meta_data, raw_app_meta_data)
  values (v_student, 'student.test@orbit.dev', v_hash,
          '{"full_name":"Sam Test"}'::jsonb, '{}'::jsonb)
  on conflict (id) do nothing;

  -- Admin test account. orbit_role in raw_app_meta_data is the only path to
  -- role = 'admin'; a browser can never set app metadata, so self-serve sign-up
  -- cannot mint an admin.
  insert into auth.users (id, email, encrypted_password, raw_user_meta_data, raw_app_meta_data)
  values (v_admin, 'admin.test@orbit.dev', v_hash,
          '{"full_name":"Ada Operator"}'::jsonb, '{"orbit_role":"admin"}'::jsonb)
  on conflict (id) do nothing;

  -- The two inserts above only set the columns the local shim's stand-in
  -- auth.users has. A real GoTrue schema (the hosted project, and the local
  -- stack that runs GoTrue for real) carries more, and three of those columns
  -- decide whether these accounts can sign in at all:
  --
  --   aud/role            GoTrue looks a user up by email AND audience. Left
  --                       null, `FindUserByEmailAndAudience` matches nothing
  --                       and the password flow answers "Invalid login
  --                       credentials" for an account that plainly exists.
  --   email_confirmed_at  enable_confirmations is on (supabase/config.toml),
  --                       so an unconfirmed account is refused with
  --                       "Email not confirmed" and there is no inbox behind
  --                       @orbit.dev to confirm it from.
  --   the token columns   GoTrue scans confirmation_token and friends into Go
  --                       strings; a NULL there fails the scan and surfaces as
  --                       a 500 rather than as anything diagnosable.
  --
  -- Guarded on the column actually existing so the same file still seeds the
  -- shim, where none of this applies.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'auth' and table_name = 'users'
       and column_name = 'email_confirmed_at'
  ) then
    execute $sql$
      update auth.users
         set aud = 'authenticated',
             role = 'authenticated',
             instance_id = coalesce(instance_id, '00000000-0000-0000-0000-000000000000'::uuid),
             email_confirmed_at = coalesce(email_confirmed_at, now()),
             raw_app_meta_data = raw_app_meta_data
                                 || jsonb_build_object('provider', 'email',
                                                       'providers', jsonb_build_array('email')),
             confirmation_token = coalesce(confirmation_token, ''),
             recovery_token = coalesce(recovery_token, ''),
             email_change_token_new = coalesce(email_change_token_new, ''),
             email_change = coalesce(email_change, '')
       where id = any($1)
    $sql$ using array[v_student, v_admin];
  end if;

  -- GoTrue also expects an identity per sign-in method. Without the email
  -- identity the account signs in but reads back as having no providers, which
  -- is what `signUp`'s duplicate-account check keys off (lib/data/auth.ts).
  if to_regclass('auth.identities') is not null then
    execute $sql$
      insert into auth.identities
        (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      select u.id::text, u.id,
             jsonb_build_object('sub', u.id::text, 'email', u.email,
                                'email_verified', true, 'phone_verified', false),
             'email', now(), now(), now()
        from auth.users u
       where u.id = any($1)
         and not exists (
           select 1 from auth.identities i
            where i.user_id = u.id and i.provider = 'email'
         )
    $sql$ using array[v_student, v_admin];
  end if;

  update public.profiles
     set college = 'Test College', course_and_year = 'BSc Computer Science, Year 2',
         onboarded_at = now()
   where id = v_student;

  update public.profiles set onboarded_at = now() where id = v_admin;

  -- Wellness goals at the schema defaults (§9).
  insert into public.wellness_goals (user_id) values (v_student) on conflict do nothing;

  -- Parent accountability present but switched off (§9).
  insert into public.parent_accountability_settings (user_id, enabled)
  values (v_student, false) on conflict do nothing;

  -- Goals, one of each kind.
  insert into public.goals (user_id, kind, description, target_date) values
    (v_student, 'short_term', 'Finish the databases coursework', current_date + 5),
    (v_student, 'long_term',  'Get a summer internship',          current_date + 90)
  on conflict do nothing;

  -- A routine with wellness crediting, plus 30 days of history so the streak
  -- and heatmap have something real to render.
  insert into public.routines
    (user_id, name, cadence, scheduled_time, duration_minutes, wellness_metric, wellness_metric_amount)
  values (v_student, 'Morning Workout', 'daily', '07:00', 30, 'exercise', 30)
  returning id into v_routine;

  if v_routine is not null then
    -- Days 30..1 back: mostly done, a couple missed, one skipped, so every
    -- status the UI must render appears at least once.
    insert into public.routine_instances (routine_id, user_id, occurrence_date, status, resolved_at)
    select v_routine, v_student, current_date - g,
           case
             when g in (7, 18)  then 'missed'::public.routine_instance_status
             when g = 12        then 'skipped'::public.routine_instance_status
             else 'done'::public.routine_instance_status
           end,
           now() - (g || ' days')::interval
    from generate_series(1, 30) g
    on conflict do nothing;

    -- Streak counters are normally maintained by the completion logic; the
    -- history above was inserted directly, so they are set to match it here.
    update public.routines
       set current_streak = 6,   -- days 1..6 are done; day 7 was missed
           best_streak    = 11   -- days 8..18 excluding the day-12 skip
     where id = v_routine;
  end if;

  -- A couple of one-off tasks for today.
  insert into public.tasks (user_id, title, task_date, scheduled_time, tag, priority) values
    (v_student, 'Read chapter 4 of the databases notes', current_date, '14:00', 'Career', 'High'),
    (v_student, 'Call home',                             current_date, '19:30', 'Wellness', 'Normal')
  on conflict do nothing;

  -- Today's wellness entry, deliberately short of a perfect score so the ring
  -- and the "what's affecting you" copy have something to say.
  insert into public.wellness_entries
    (user_id, entry_date, sleep_hours, water_glasses, exercise_minutes, steps)
  values (v_student, current_date, 6.5, 4, 30, 5200)
  on conflict (user_id, entry_date) do update set
    sleep_hours = excluded.sleep_hours,
    water_glasses = excluded.water_glasses,
    exercise_minutes = excluded.exercise_minutes,
    steps = excluded.steps;

  raise notice 'dev accounts seeded: student.test@orbit.dev / admin.test@orbit.dev';
end
$dev$;

\endif
