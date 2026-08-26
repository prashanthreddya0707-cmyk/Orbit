-- ---------------------------------------------------------------------------
-- Orbit — a notification settings toggle on the student's own profile
-- ---------------------------------------------------------------------------
-- The Profile screen had no notification settings card at all, even though
-- every notification-producing path (missed tasks, missed routines, wellness
-- gaps, goal deadlines, Parent Accountability, system messages) always fires.
-- This adds the one control that is real without touching every one of those
-- call sites: a single on/off switch for whether the Notifications screen
-- shows the inbox at all. It does not stop rows from being written — the
-- database keeps producing them regardless, the same way email keeps
-- arriving whether or not the inbox app is open — it only stops the app from
-- surfacing them to a student who has turned this off. That is enough to
-- make the toggle genuinely do something rather than sit there decoratively.
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column notifications_enabled boolean not null default true;

comment on column public.profiles.notifications_enabled is
  'Whether the Notifications screen surfaces the inbox to this student. Notification rows are still written regardless — this only gates display.';
