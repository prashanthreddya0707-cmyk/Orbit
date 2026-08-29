-- ---------------------------------------------------------------------------
-- Orbit — Parent Accountability becomes in-app only
-- ---------------------------------------------------------------------------
-- THE CHANGE. Parent Accountability no longer sends an outbound SMS to a
-- parent's phone. The escalation itself — a flagged task that passed its
-- grace period without being completed or rescheduled — is now delivered the
-- same way every other notification is: as a row in the student's own
-- Notifications inbox, with the existing pending/resolved chip the screen
-- already renders from `notifications.escalation_status`.
--
-- WHY. There is no parent-facing surface in this product — no parent login,
-- no parent view — so "notify a parent" always meant "text a phone number we
-- hold for them", which requires an SMS vendor, a per-message cost, and a
-- phone number the database has to protect as sensitive contact data. None of
-- that is needed to keep the actual feature — a harder-to-ignore nudge when a
-- flagged task lapses — working.
--
-- WHAT STAYS. `parent_accountability_settings` (enabled, priority_threshold,
-- grace_period, daily_alert_cap, alerts_sent_today/alerts_reset_date),
-- `parent_alerts` as the record of every escalation, the `tasks_sync_parent_alert`
-- trigger that arms/resolves alerts, and `process_parent_alerts()` as the
-- 15-minute sweep. The pending/resolved lifecycle a student sees in
-- Notifications is unchanged.
--
-- WHAT GOES. `parent_name` and `parent_phone` — there is no longer anyone to
-- address a message to. `send-parent-alert`, the Edge Function that placed the
-- Twilio call, is removed in this same change (see the deploy step in the
-- handoff); this migration removes what made it callable in a useful way.
--
-- THE ALERT LIFECYCLE CHANGES SHAPE, NOT JUST ITS DELIVERY. Previously
-- `process_parent_alerts()` posted a "pending" notification and left the
-- `parent_alerts` row 'pending' for `send-parent-alert` to finalize after a
-- provider call succeeded or failed. In-app delivery cannot fail the way an
-- HTTP call to Twilio can, so there is no longer a reason to split "notified"
-- from "delivered" across two round trips: `process_parent_alerts()` now
-- calls `mark_parent_alert_sent()` itself, in the same transaction, right
-- after posting the notification. `mark_parent_alert_sent()` keeps every bit
-- of its existing cap-enforcement and row-locking logic — only its caller
-- changes. This also closes a real latent bug: because nothing was ever wired
-- to invoke `send-parent-alert` automatically (§7 confirms it was reachable
-- only via a manual admin call), every alert that reached this point stayed
-- 'pending' indefinitely, re-entering the sweep's candidate set on every run
-- until the underlying task was resolved.
-- ---------------------------------------------------------------------------

-- --- Drop the contact columns and the constraint that required them --------
alter table public.parent_accountability_settings
  drop constraint if exists parent_settings_contact_required_when_enabled;

alter table public.parent_accountability_settings
  drop column if exists parent_name,
  drop column if exists parent_phone;

comment on table public.parent_accountability_settings is
  'Per-student Parent Accountability configuration. Delivery is in-app only — see 20260829090000.';


-- --- process_parent_alerts(): finalize in-app delivery inline --------------
create or replace function public.process_parent_alerts(p_now timestamptz default now())
returns table (alert_id uuid, user_id uuid, task_id uuid)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  a          record;
  s          public.parent_accountability_settings;
  v_task     public.tasks;
  v_notif_id uuid;
begin
  for a in
    select pa.*
    from public.parent_alerts pa
    where pa.status = 'pending' and pa.grace_expires_at <= p_now
    order by pa.grace_expires_at
  loop
    select * into v_task from public.tasks where id = a.task_id;

    -- Action taken inside the grace period: resolve quietly, notify nothing.
    if v_task.status in ('done', 'rescheduled') then
      update public.parent_alerts
        set status = 'resolved', resolved_at = now()
        where id = a.id;

      update public.notifications
        set escalation_status = 'resolved'
        where type = 'parent_escalation'
          and related_entity_type = 'task'
          and related_entity_id = a.task_id
          and escalation_status = 'pending';
      continue;
    end if;

    select pas.* into s
    from public.parent_accountability_settings pas
    where pas.user_id = a.user_id
    for update;

    if not found or not s.enabled then
      update public.parent_alerts
        set status = 'resolved', resolved_at = now()
        where id = a.id;
      continue;
    end if;

    -- Roll the daily counter over before testing it against the cap.
    if s.alerts_reset_date < current_date then
      update public.parent_accountability_settings
        set alerts_sent_today = 0, alerts_reset_date = current_date
        where parent_accountability_settings.user_id = a.user_id
        returning * into s;
    end if;

    -- At the cap: leave the alert pending and notify nothing more today,
    -- exactly as before. It stays eligible tomorrow.
    if s.alerts_sent_today >= s.daily_alert_cap then
      continue;
    end if;

    -- The escalation itself, delivered where the student will actually see
    -- it: their own Notifications inbox. `escalation_status` starts 'pending'
    -- and the sync trigger above flips it to 'resolved' once the task is
    -- actually completed or rescheduled — that half of the lifecycle is
    -- unchanged by this migration.
    v_notif_id := public.notify_once(
      a.user_id, 'parent_escalation',
      'Accountability escalation',
      format('"%s" passed its grace period without being completed or rescheduled. This has been flagged as a parent accountability escalation.',
             v_task.title),
      'task', a.task_id, 'pending'
    );

    -- In-app delivery cannot fail the way an outbound provider call could, so
    -- the alert is finalized in the same transaction rather than left
    -- 'pending' for a second step. mark_parent_alert_sent() still owns the cap
    -- re-check and increment under its own row lock.
    perform public.mark_parent_alert_sent(a.id);

    alert_id := a.id;
    user_id  := a.user_id;
    task_id  := a.task_id;
    return next;
  end loop;
end;
$$;

comment on function public.process_parent_alerts(timestamptz) is
  'Escalation sweep: resolves alerts whose task was actioned, enforces the daily cap, and delivers the escalation as an in-app notification, finalizing the alert in the same pass.';
