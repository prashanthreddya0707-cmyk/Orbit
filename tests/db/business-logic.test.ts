import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, createUser, db, rebuildSchema, truncateAll, uuid } from '../helpers/db';

// §10.3 — the business rules from §6, exercised as real scenarios rather than
// read off the source.

const USER = uuid(1);

beforeAll(async () => {
  rebuildSchema();
  await truncateAll();
  await createUser({ id: USER, email: 'logic@orbit.dev', fullName: 'Logic Test' });
}, 120_000);

afterAll(closeDb);

beforeEach(async () => {
  // Clear everything the user owns between scenarios, leaving the account.
  for (const t of ['routine_instances', 'tasks', 'routines', 'wellness_entries',
                   'notifications', 'parent_alerts', 'parent_accountability_settings',
                   'wellness_goals', 'goals']) {
    await db().query(`delete from public.${t} where user_id = $1`, [USER]);
  }
});

const score = async (date = 'current_date') => {
  const { rows } = await db().query(`select public.wellness_score($1, ${date}) as s`, [USER]);
  return rows[0].s;
};

describe('§6.1 wellness score', () => {
  it('scores a perfect day at 100', async () => {
    await db().query(
      `insert into public.wellness_entries (user_id, entry_date, sleep_hours, water_glasses, exercise_minutes, steps)
       values ($1, current_date, 8, 8, 30, 8000)`, [USER]);
    expect(await score()).toBe(100);
  });

  it('scores an empty day at 0', async () => {
    await db().query(
      `insert into public.wellness_entries (user_id, entry_date) values ($1, current_date)`, [USER]);
    expect(await score()).toBe(0);
  });

  // The clamp §10.3 calls out explicitly.
  it('clamps over-achievement: 9 glasses against an 8-glass goal still scores 25', async () => {
    const { rows } = await db().query(`select public.wellness_metric_points(9, 8) as p`);
    expect(rows[0].p).toBe(25);
  });

  it('clamps every metric, so a wildly over-target day is still exactly 100', async () => {
    await db().query(
      `insert into public.wellness_entries (user_id, entry_date, sleep_hours, water_glasses, exercise_minutes, steps)
       values ($1, current_date, 12, 20, 300, 40000)`, [USER]);
    expect(await score()).toBe(100);
  });

  it('scores each quarter independently', async () => {
    // sleep 4/8 -> 13, water 8/8 -> 25, exercise 0 -> 0, steps 4000/8000 -> 13
    await db().query(
      `insert into public.wellness_entries (user_id, entry_date, sleep_hours, water_glasses, exercise_minutes, steps)
       values ($1, current_date, 4, 8, 0, 4000)`, [USER]);
    expect(await score()).toBe(51);
  });

  it('uses the user’s own goals once they override the defaults', async () => {
    await db().query(
      `insert into public.wellness_goals (user_id, sleep_goal_hours, water_goal_glasses, exercise_goal_minutes, steps_goal)
       values ($1, 6, 4, 15, 4000)`, [USER]);
    await db().query(
      `insert into public.wellness_entries (user_id, entry_date, sleep_hours, water_glasses, exercise_minutes, steps)
       values ($1, current_date, 6, 4, 15, 4000)`, [USER]);
    // Same figures that scored 51 against the defaults now score a full 100.
    expect(await score()).toBe(100);
  });

  it('reads the defaults from the schema, not from a hardcoded copy', async () => {
    const { rows } = await db().query(`select * from public.wellness_default_goals()`);
    expect(rows[0]).toMatchObject({
      water_goal_glasses: 8, exercise_goal_minutes: 30, steps_goal: 8000,
    });
    expect(Number(rows[0].sleep_goal_hours)).toBe(8);
  });
});

describe('§6.2 routine generation', () => {
  const makeRoutine = async (cadence: string, weeklyDay: number | null = null) => {
    const { rows } = await db().query(
      `insert into public.routines (user_id, name, cadence, weekly_day, scheduled_time, duration_minutes)
       values ($1, $2, $3, $4, '07:00', 30) returning id`,
      [USER, `${cadence} routine`, cadence, weeklyDay]);
    return rows[0].id;
  };

  it('generates a daily routine every day', async () => {
    await makeRoutine('daily');
    const { rows } = await db().query(`select public.generate_routine_instances('2026-01-05') as n`);
    expect(rows[0].n).toBe(1);
  });

  it('generates a weekdays routine Monday to Friday but not at the weekend', async () => {
    await makeRoutine('weekdays');
    // 2026-01-05 is a Monday, 2026-01-10 a Saturday, 2026-01-11 a Sunday.
    const mon = await db().query(`select public.generate_routine_instances('2026-01-05') as n`);
    expect(mon.rows[0].n).toBe(1);
    const sat = await db().query(`select public.generate_routine_instances('2026-01-10') as n`);
    expect(sat.rows[0].n).toBe(0);
    const sun = await db().query(`select public.generate_routine_instances('2026-01-11') as n`);
    expect(sun.rows[0].n).toBe(0);
  });

  it('generates a weekly routine only on its chosen day', async () => {
    await makeRoutine('weekly', 3); // 3 = Wednesday
    const wed = await db().query(`select public.generate_routine_instances('2026-01-07') as n`);
    expect(wed.rows[0].n).toBe(1);
    const thu = await db().query(`select public.generate_routine_instances('2026-01-08') as n`);
    expect(thu.rows[0].n).toBe(0);
  });

  it('is idempotent — running the job twice does not double-book the day', async () => {
    await makeRoutine('daily');
    await db().query(`select public.generate_routine_instances('2026-01-05')`);
    const second = await db().query(`select public.generate_routine_instances('2026-01-05') as n`);
    expect(second.rows[0].n).toBe(0);

    const { rows } = await db().query(
      `select count(*)::int as n from public.tasks where user_id = $1 and task_date = '2026-01-05'`, [USER]);
    expect(rows[0].n).toBe(1);
  });

  it('creates a matching task linked back to the routine', async () => {
    const id = await makeRoutine('daily');
    await db().query(`select public.generate_routine_instances('2026-01-05')`);
    const { rows } = await db().query(
      `select t.source, t.routine_id, t.scheduled_time, ri.status, ri.task_id
       from public.routine_instances ri join public.tasks t on t.id = ri.task_id
       where ri.routine_id = $1`, [id]);
    expect(rows[0].source).toBe('routine');
    expect(rows[0].routine_id).toBe(id);
    expect(rows[0].status).toBe('pending');
  });

  it('skips inactive routines', async () => {
    const id = await makeRoutine('daily');
    await db().query(`update public.routines set is_active = false where id = $1`, [id]);
    const { rows } = await db().query(`select public.generate_routine_instances('2026-01-05') as n`);
    expect(rows[0].n).toBe(0);
  });
});

describe('§6.2 streaks', () => {
  let routineId: string;

  const setup = async (opts: { metric?: string; amount?: number } = {}) => {
    const { rows } = await db().query(
      `insert into public.routines
         (user_id, name, cadence, scheduled_time, duration_minutes, wellness_metric, wellness_metric_amount)
       values ($1, 'Morning Workout', 'daily', '07:00', 30, $2, $3) returning id`,
      [USER, opts.metric ?? null, opts.amount ?? null]);
    routineId = rows[0].id;
    await db().query(`select public.generate_routine_instances(current_date)`);
    const { rows: inst } = await db().query(
      `select id from public.routine_instances where routine_id = $1`, [routineId]);
    return inst[0].id;
  };

  const streaks = async () => {
    const { rows } = await db().query(
      `select current_streak, best_streak from public.routines where id = $1`, [routineId]);
    return rows[0];
  };

  it('increments the streak on completion and raises the best', async () => {
    const instance = await setup();
    await db().query(`select public.resolve_routine_instance($1, 'done')`, [instance]);
    expect(await streaks()).toEqual({ current_streak: 1, best_streak: 1 });
  });

  it('resets the streak on a miss but keeps the best on record', async () => {
    const instance = await setup();
    await db().query(`update public.routines set current_streak = 5, best_streak = 5 where id = $1`, [routineId]);
    await db().query(`select public.resolve_routine_instance($1, 'missed')`, [instance]);
    expect(await streaks()).toEqual({ current_streak: 0, best_streak: 5 });
  });

  // The handoff is explicit: "your streak history isn't broken" on Skip Today.
  it('preserves the streak on Skip Today', async () => {
    const instance = await setup();
    await db().query(`update public.routines set current_streak = 4, best_streak = 9 where id = $1`, [routineId]);
    await db().query(`select public.resolve_routine_instance($1, 'skipped')`, [instance]);
    expect(await streaks()).toEqual({ current_streak: 4, best_streak: 9 });

    const { rows } = await db().query(
      `select status from public.routine_instances where id = $1`, [instance]);
    expect(rows[0].status).toBe('skipped');
  });

  it('preserves the streak on Do Later and leaves the instance unresolved', async () => {
    const instance = await setup();
    await db().query(`update public.routines set current_streak = 3 where id = $1`, [routineId]);
    await db().query(`select public.resolve_routine_instance($1, 'do_later')`, [instance]);
    expect((await streaks()).current_streak).toBe(3);

    const { rows } = await db().query(
      `select status, resolved_at from public.routine_instances where id = $1`, [instance]);
    expect(rows[0].status).toBe('do_later');
    expect(rows[0].resolved_at).toBeNull();
  });

  it('preserves the streak on Reschedule', async () => {
    const instance = await setup();
    await db().query(`update public.routines set current_streak = 2 where id = $1`, [routineId]);
    await db().query(`select public.resolve_routine_instance($1, 'rescheduled')`, [instance]);
    expect((await streaks()).current_streak).toBe(2);
  });

  it('completing the generated task drives the streak, without touching the instance directly', async () => {
    await setup();
    await db().query(
      `update public.tasks set status = 'done', completed_at = now()
       where routine_id = $1 and task_date = current_date`, [routineId]);

    expect((await streaks()).current_streak).toBe(1);
    const { rows } = await db().query(
      `select status from public.routine_instances where routine_id = $1`, [routineId]);
    expect(rows[0].status).toBe('done');
  });

  it('credits the linked wellness metric on completion', async () => {
    const instance = await setup({ metric: 'exercise', amount: 30 });
    await db().query(`select public.resolve_routine_instance($1, 'done')`, [instance]);
    const { rows } = await db().query(
      `select exercise_minutes from public.wellness_entries where user_id = $1 and entry_date = current_date`, [USER]);
    expect(rows[0].exercise_minutes).toBe(30);
  });

  it('does not credit the metric twice if completion is replayed', async () => {
    const instance = await setup({ metric: 'exercise', amount: 30 });
    await db().query(`select public.resolve_routine_instance($1, 'done')`, [instance]);
    await db().query(`select public.resolve_routine_instance($1, 'done')`, [instance]);
    const { rows } = await db().query(
      `select exercise_minutes from public.wellness_entries where user_id = $1 and entry_date = current_date`, [USER]);
    expect(rows[0].exercise_minutes).toBe(30);
  });
});

describe('§6.2 editing a routine does not rewrite history', () => {
  it('leaves already-generated instances and tasks untouched', async () => {
    const { rows } = await db().query(
      `insert into public.routines (user_id, name, cadence, scheduled_time, duration_minutes)
       values ($1, 'Evening review', 'daily', '18:00', 20) returning id`, [USER]);
    const routineId = rows[0].id;

    await db().query(`select public.generate_routine_instances('2026-01-05')`);
    await db().query(`select public.generate_routine_instances('2026-01-06')`);

    // The student moves the routine an hour later.
    await db().query(`update public.routines set scheduled_time = '19:00' where id = $1`, [routineId]);

    const { rows: existing } = await db().query(
      `select task_date, scheduled_time from public.tasks
       where routine_id = $1 order by task_date`, [routineId]);
    expect(existing).toHaveLength(2);
    for (const row of existing) {
      expect(String(row.scheduled_time)).toBe('18:00:00');
    }

    // Only instances generated after the edit pick up the new time.
    await db().query(`select public.generate_routine_instances('2026-01-07')`);
    const { rows: fresh } = await db().query(
      `select scheduled_time from public.tasks where routine_id = $1 and task_date = '2026-01-07'`, [routineId]);
    expect(String(fresh[0].scheduled_time)).toBe('19:00:00');
  });
});

describe('§6.2 / §6.3 the nightly miss sweep', () => {
  it('marks pending instances missed, resets the streak, and notifies', async () => {
    const { rows } = await db().query(
      `insert into public.routines (user_id, name, cadence, scheduled_time, duration_minutes, current_streak, best_streak)
       values ($1, 'Read', 'daily', '20:00', 30, 7, 7) returning id`, [USER]);
    await db().query(`select public.generate_routine_instances(current_date - 1)`);

    const swept = await db().query(`select * from public.sweep_missed(current_date - 1)`);
    expect(swept.rows[0].routines_missed).toBe(1);

    const { rows: r } = await db().query(
      `select current_streak, best_streak from public.routines where id = $1`, [rows[0].id]);
    expect(r[0].current_streak).toBe(0);
    expect(r[0].best_streak).toBe(7);

    const { rows: n } = await db().query(
      `select count(*)::int as c from public.notifications where user_id = $1 and type = 'routine_missed'`, [USER]);
    expect(n[0].c).toBe(1);
  });

  it('marks plain open tasks missed and notifies once', async () => {
    await db().query(
      `insert into public.tasks (user_id, title, task_date) values ($1, 'Yesterday task', current_date - 1)`, [USER]);

    await db().query(`select * from public.sweep_missed(current_date - 1)`);
    const { rows } = await db().query(
      `select status from public.tasks where user_id = $1 and task_date = current_date - 1`, [USER]);
    expect(rows[0].status).toBe('missed');

    // Running the sweep again must not stack duplicate notifications.
    await db().query(`select * from public.sweep_missed(current_date - 1)`);
    const { rows: n } = await db().query(
      `select count(*)::int as c from public.notifications where user_id = $1 and type = 'task_missed'`, [USER]);
    expect(n[0].c).toBe(1);
  });
});

describe('§6.3 wellness risk thresholds', () => {
  // Every day is written in full. The three rules all read the same log, so a
  // day left at the column defaults is not neutral — 0 glasses is itself
  // "under 8", and a day with no exercise or steps scores under 80. Writing a
  // complete, healthy day and varying only the metric under test is what makes
  // each boundary assertion actually about that boundary.
  const HEALTHY = { sleep: 8, water: 8, exercise: 30, steps: 8000 };

  const logDay = async (
    offset: number,
    overrides: Partial<typeof HEALTHY> = {},
  ) => {
    const d = { ...HEALTHY, ...overrides };
    await db().query(
      `insert into public.wellness_entries
         (user_id, entry_date, sleep_hours, water_glasses, exercise_minutes, steps)
       values ($1, current_date - $2::int, $3, $4, $5, $6)
       on conflict (user_id, entry_date) do update set
         sleep_hours = excluded.sleep_hours,
         water_glasses = excluded.water_glasses,
         exercise_minutes = excluded.exercise_minutes,
         steps = excluded.steps`,
      [USER, offset, d.sleep, d.water, d.exercise, d.steps],
    );
  };

  /** Writes `days` consecutive days ending today, with the given overrides. */
  const logRun = async (days: number, overrides: Partial<typeof HEALTHY>, padTo = days + 2) => {
    // Pad older days with healthy ones so the run cannot extend past the
    // window under test.
    for (let i = padTo - 1; i >= days; i--) await logDay(i);
    for (let i = days - 1; i >= 0; i--) await logDay(i, overrides);
  };

  const risks = async () => {
    const { rows } = await db().query(
      `select title from public.notifications where user_id = $1 and type = 'wellness_risk'`, [USER]);
    return rows.map((r) => r.title);
  };

  // "fire exactly at the boundary and not one day early"
  it('does not fire a sleep alert at three consecutive short nights', async () => {
    await logRun(3, { sleep: 5 });
    expect(await risks()).toHaveLength(0);
  });

  it('fires a sleep alert at exactly four consecutive short nights', async () => {
    await logRun(4, { sleep: 5 });
    expect(await risks()).toContain('Sleep is slipping');
  });

  it('does not fire on sleep at exactly 7h — the rule is "under 7"', async () => {
    await logRun(6, { sleep: 7 });
    expect(await risks()).toHaveLength(0);
  });

  it('does not fire a water alert at three low days', async () => {
    await logRun(3, { water: 3 });
    expect(await risks()).toHaveLength(0);
  });

  it('fires a water alert at exactly four low days', async () => {
    await logRun(4, { water: 3 });
    expect(await risks()).toContain('Hydration is low');
  });

  it('does not fire on water at exactly 8 glasses — the rule is "under 8"', async () => {
    await logRun(6, { water: 8 });
    expect(await risks()).toHaveLength(0);
  });

  it('does not fire the score alert at four days under 80', async () => {
    // sleep 8 (25) + water 8 (25) + no exercise (0) + no steps (0) = 50.
    await logRun(4, { exercise: 0, steps: 0 });
    expect(await risks()).toHaveLength(0);
  });

  it('fires the score alert at exactly five days under 80', async () => {
    await logRun(5, { exercise: 0, steps: 0 });
    expect(await risks()).toContain('Your wellness score is trending down');
  });

  // Documented decision: precedence is resolved server-side, most specific
  // first, and only one risk is stored per day.
  it('surfaces only the most specific risk when several qualify', async () => {
    await logRun(6, { sleep: 4, water: 2, exercise: 0, steps: 0 });
    expect(await risks()).toEqual(['Sleep is slipping']);
  });

  it('treats a gap in the log as breaking the run', async () => {
    // Five short nights but with yesterday missing entirely, written in one
    // statement so the rule is evaluated against the final state rather than
    // against each intermediate one. (Evaluated day by day, days 2-5 really
    // would be a contiguous four-night run at the moment day 2 was written,
    // and raising the alert then is correct.)
    await db().query(
      `insert into public.wellness_entries
         (user_id, entry_date, sleep_hours, water_glasses, exercise_minutes, steps)
       select $1, current_date - g, 5, 8, 30, 8000
       from unnest(array[0, 2, 3, 4, 5]) g`,
      [USER],
    );

    const { rows } = await db().query(
      `select public.consecutive_low_days($1, current_date, 'sleep', 7) as run`, [USER]);
    expect(rows[0].run).toBe(1);
    expect(await risks()).toHaveLength(0);
  });

  it('records at most one risk notification per day', async () => {
    await logRun(4, { sleep: 5 });
    await logRun(4, { sleep: 5 });
    expect(await risks()).toHaveLength(1);
  });
});

describe('§6.3 goal deadline notifications', () => {
  it('notifies for a goal due inside the horizon and not one outside it', async () => {
    await db().query(
      `insert into public.goals (user_id, kind, description, target_date) values
        ($1, 'short_term', 'Due tomorrow', current_date + 1),
        ($1, 'short_term', 'Due next month', current_date + 30)`, [USER]);

    const { rows } = await db().query(`select public.check_goal_deadlines(2) as n`);
    expect(rows[0].n).toBe(1);

    const { rows: notes } = await db().query(
      `select body from public.notifications where user_id = $1 and type = 'goal_deadline'`, [USER]);
    expect(notes).toHaveLength(1);
    expect(notes[0].body).toMatch(/Due tomorrow/);
  });

  it('ignores goals that are already completed', async () => {
    await db().query(
      `insert into public.goals (user_id, kind, description, target_date, status)
       values ($1, 'short_term', 'Already done', current_date + 1, 'completed')`, [USER]);
    const { rows } = await db().query(`select public.check_goal_deadlines(2) as n`);
    expect(rows[0].n).toBe(0);
  });
});

describe('§6.4 Parent Accountability escalation', () => {
  const enable = async (opts: { threshold?: string; grace?: string; cap?: number } = {}) => {
    await db().query(
      `insert into public.parent_accountability_settings
         (user_id, enabled, priority_threshold, grace_period, daily_alert_cap)
       values ($1, true, $2, $3, $4)
       on conflict (user_id) do update set
         enabled = true,
         priority_threshold = excluded.priority_threshold,
         grace_period = excluded.grace_period,
         daily_alert_cap = excluded.daily_alert_cap,
         alerts_sent_today = 0, alerts_reset_date = current_date`,
      [USER, opts.threshold ?? 'high_only', opts.grace ?? '30_min', opts.cap ?? 1]);
  };

  const addTask = async (priority: string, time = '09:00') => {
    const { rows } = await db().query(
      `insert into public.tasks (user_id, title, task_date, scheduled_time, priority)
       values ($1, 'Escalating task', current_date, $2, $3) returning id`, [USER, time, priority]);
    return rows[0].id;
  };

  const alerts = async () => (await db().query(
    `select id, status from public.parent_alerts where user_id = $1`, [USER])).rows;

  it('arms an alert for a High task when the threshold is high_only', async () => {
    await enable({ threshold: 'high_only' });
    await addTask('High');
    const rows = await alerts();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('pending');
  });

  it('does not arm one for a Normal task under high_only', async () => {
    await enable({ threshold: 'high_only' });
    await addTask('Normal');
    expect(await alerts()).toHaveLength(0);
  });

  it('arms one for a Normal task under high_and_normal', async () => {
    await enable({ threshold: 'high_and_normal' });
    await addTask('Normal');
    expect(await alerts()).toHaveLength(1);
  });

  it('arms one for a Low task only under any_task', async () => {
    await enable({ threshold: 'high_and_normal' });
    await addTask('Low');
    expect(await alerts()).toHaveLength(0);

    await enable({ threshold: 'any_task' });
    await addTask('Low');
    expect(await alerts()).toHaveLength(1);
  });

  it('arms nothing at all while the feature is switched off', async () => {
    await db().query(
      `insert into public.parent_accountability_settings (user_id, enabled) values ($1, false)
       on conflict (user_id) do update set enabled = false`, [USER]);
    await addTask('High');
    expect(await alerts()).toHaveLength(0);
  });

  it('computes the grace deadline from the scheduled time', async () => {
    await enable({ grace: '2_hours' });
    await addTask('High', '09:00');
    const { rows } = await db().query(
      `select grace_expires_at from public.parent_alerts where user_id = $1`, [USER]);
    const expected = new Date(`${new Date().toISOString().slice(0, 10)}T11:00:00`);
    expect(new Date(rows[0].grace_expires_at).getHours()).toBe(expected.getHours());
  });

  // "complete/reschedule/dismiss cancels it"
  it('resolves with nothing sent when the task is completed inside the grace period', async () => {
    await enable();
    const taskId = await addTask('High');
    await db().query(
      `update public.tasks set status = 'done', completed_at = now() where id = $1`, [taskId]);

    const rows = await alerts();
    expect(rows[0].status).toBe('resolved');

    const due = await db().query(`select * from public.process_parent_alerts(now() + interval '1 day')`);
    expect(due.rows).toHaveLength(0);
  });

  it('resolves when the task is rescheduled instead', async () => {
    await enable();
    const taskId = await addTask('High');
    await db().query(`update public.tasks set status = 'rescheduled' where id = $1`, [taskId]);
    expect((await alerts())[0].status).toBe('resolved');
  });

  it('delivers the escalation in-app and finalizes the alert once the grace period lapses with no action', async () => {
    await enable();
    await addTask('High');
    const due = await db().query(`select * from public.process_parent_alerts(now() + interval '1 day')`);
    expect(due.rows).toHaveLength(1);

    // In-app delivery cannot fail the way an outbound provider call could, so
    // the sweep finalizes the alert itself, in the same pass.
    expect((await alerts())[0].status).toBe('sent');

    // The notification's escalation_status tracks the *task*, not delivery —
    // it stays 'pending' until the task is actually completed or rescheduled.
    const { rows } = await db().query(
      `select title, body, escalation_status from public.notifications
       where user_id = $1 and type = 'parent_escalation'`, [USER]);
    expect(rows[0].escalation_status).toBe('pending');
    expect(rows[0].title).toBe('Accountability escalation');
    expect(rows[0].body).toMatch(/flagged as a parent accountability escalation/);
  });

  it('stops at the daily cap and delivers nothing further that day', async () => {
    await enable({ cap: 1, threshold: 'any_task' });
    await addTask('High', '09:00');
    await addTask('High', '10:00');

    const first = await db().query(`select * from public.process_parent_alerts(now() + interval '1 day')`);
    expect(first.rows).toHaveLength(1);

    const { rows: settings } = await db().query(
      `select alerts_sent_today from public.parent_accountability_settings where user_id = $1`, [USER]);
    expect(settings[0].alerts_sent_today).toBe(1);

    // At the cap: the second alert stays pending and is not offered again.
    const second = await db().query(`select * from public.process_parent_alerts(now() + interval '1 day')`);
    expect(second.rows).toHaveLength(0);

    const stillPending = (await alerts()).filter((a) => a.status === 'pending');
    expect(stillPending).toHaveLength(1);
  });

  it('mark_parent_alert_sent still refuses a send that would breach the cap, independent of the sweep', async () => {
    await enable({ cap: 1, threshold: 'any_task' });
    await addTask('High', '09:00');
    await addTask('High', '10:00');
    // One sweep pass fills the cap and finalizes the first alert itself.
    await db().query(`select * from public.process_parent_alerts(now() + interval '1 day')`);

    const remaining = (await alerts()).find((a) => a.status === 'pending')!;
    await expect(
      db().query(`select public.mark_parent_alert_sent($1)`, [remaining.id]),
    ).rejects.toThrow(/daily alert cap/);
  });

  it('rolls the counter over on a new day', async () => {
    await enable({ cap: 1 });
    await db().query(
      `update public.parent_accountability_settings
       set alerts_sent_today = 1, alerts_reset_date = current_date - 1 where user_id = $1`, [USER]);
    await addTask('High');

    const due = await db().query(`select * from public.process_parent_alerts(now() + interval '1 day')`);
    expect(due.rows).toHaveLength(1);

    // Reset to 0 for the new day, then incremented by the one alert this pass
    // just delivered and finalized.
    const { rows } = await db().query(
      `select alerts_sent_today, alerts_reset_date from public.parent_accountability_settings where user_id = $1`, [USER]);
    expect(rows[0].alerts_sent_today).toBe(1);
  });

  it('mark_parent_alert_failed remains available as a manual override, independent of the sweep', async () => {
    // The sweep itself has no failure path now that delivery is in-app — this
    // proves the RPC still works correctly if ever invoked directly, e.g. by
    // an operator resolving a data inconsistency by hand.
    await enable();
    await addTask('High');
    // The tasks_sync_parent_alert trigger already armed one pending alert.
    const alertId = (await alerts())[0].id;

    await db().query(`select public.mark_parent_alert_failed($1, $2)`,
      [alertId, 'manual override for testing']);

    const { rows } = await db().query(
      `select status, sent_at, failure_reason from public.parent_alerts where id = $1`, [alertId]);
    expect(rows[0].status).toBe('failed');
    expect(rows[0].sent_at).toBeNull();
  });
});
