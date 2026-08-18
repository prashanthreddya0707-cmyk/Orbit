-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 0000  Extensions, enum types, shared helper functions
-- ---------------------------------------------------------------------------
-- Every fixed-choice column in the Orbit schema is backed by a real Postgres
-- enum rather than free text, so an invalid value is rejected by the database
-- itself and not merely by whatever client happened to write the row.
-- ---------------------------------------------------------------------------

create extension if not exists "pgcrypto" with schema extensions;

-- --- Identity / roles -------------------------------------------------------
do $$ begin
  create type public.user_role as enum ('student', 'admin');
exception when duplicate_object then null; end $$;

-- --- Goals ------------------------------------------------------------------
do $$ begin
  create type public.goal_kind as enum ('short_term', 'long_term');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.goal_status as enum ('active', 'completed');
exception when duplicate_object then null; end $$;

-- --- Wellness ---------------------------------------------------------------
do $$ begin
  create type public.wellness_metric as enum ('sleep', 'water', 'exercise', 'steps');
exception when duplicate_object then null; end $$;

-- --- Routines ---------------------------------------------------------------
do $$ begin
  create type public.routine_cadence as enum ('daily', 'weekdays', 'weekly');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.routine_instance_status as enum
    ('pending', 'done', 'missed', 'skipped', 'rescheduled', 'do_later');
exception when duplicate_object then null; end $$;

-- --- Tasks ------------------------------------------------------------------
-- Tag values are capitalised because they are user-facing labels defined that
-- way in the design handoff (Career / Health / Wellness).
do $$ begin
  create type public.task_tag as enum ('Career', 'Health', 'Wellness');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.task_priority as enum ('Low', 'Normal', 'High');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.task_status as enum ('todo', 'done', 'missed', 'rescheduled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.task_source as enum ('manual', 'routine');
exception when duplicate_object then null; end $$;

-- --- AI ---------------------------------------------------------------------
do $$ begin
  create type public.ai_review_kind as enum ('daily', 'weekly');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.chat_role as enum ('user', 'assistant');
exception when duplicate_object then null; end $$;

-- --- Notifications ----------------------------------------------------------
do $$ begin
  create type public.notification_type as enum
    ('task_missed', 'routine_missed', 'wellness_gap', 'wellness_risk',
     'goal_deadline', 'parent_escalation', 'system');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.escalation_status as enum ('pending', 'resolved');
exception when duplicate_object then null; end $$;

-- --- Parent accountability --------------------------------------------------
do $$ begin
  create type public.parent_priority_threshold as enum
    ('high_only', 'high_and_normal', 'any_task');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.parent_grace_period as enum
    ('30_min', '60_min', '2_hours', 'end_of_day');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.parent_alert_status as enum ('pending', 'sent', 'resolved', 'failed');
exception when duplicate_object then null; end $$;

-- --- Telegram ---------------------------------------------------------------
do $$ begin
  create type public.telegram_log_status as enum ('ok', 'blocked', 'denied', 'no_match');
exception when duplicate_object then null; end $$;

-- --- Admin ------------------------------------------------------------------
do $$ begin
  create type public.api_key_status as enum ('connected', 'standby', 'revoked');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.report_status as enum ('pending', 'reviewed', 'dismissed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.legal_doc_type as enum ('terms', 'privacy');
exception when duplicate_object then null; end $$;


-- ---------------------------------------------------------------------------
-- Shared trigger function: keep updated_at honest.
-- Attached to every table in this schema that carries an updated_at column, so
-- the value can never be back-dated or skipped by a client that forgot to set
-- it.
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

comment on function public.set_updated_at() is
  'BEFORE UPDATE trigger: stamps updated_at = now() on every row update.';
