-- ---------------------------------------------------------------------------
-- Orbit — estimated duration on tasks
-- ---------------------------------------------------------------------------
-- The Planner's "Today's outlook" card has always claimed to use "each task's
-- own duration where one exists" (see the Dashboard screen's doc comment),
-- but `tasks` never had a duration column to read — the estimate has always
-- fallen back to a flat 30 minutes per open task. This closes that gap for
-- real: a task can now carry an estimated duration, asked for at creation
-- time, editable afterward, and the outlook estimate reads it when present.
--
-- Nullable and optional, not required: a quick one-line task ("call mom")
-- does not always have a meaningful duration, and forcing one would make the
-- field noise rather than signal. `> 0` is the only constraint, mirroring the
-- identical check already used for `routines.duration_minutes`.
-- ---------------------------------------------------------------------------

alter table public.tasks
  add column duration_minutes integer null
    constraint tasks_duration_minutes_positive check (duration_minutes is null or duration_minutes > 0);

comment on column public.tasks.duration_minutes is
  'Estimated minutes to complete the task, as entered at creation or edit time. Null means no estimate was given.';
