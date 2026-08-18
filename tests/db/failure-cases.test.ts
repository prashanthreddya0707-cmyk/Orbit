import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asAnon, asUser, closeDb, createUser, db, expectDenied,
  rebuildSchema, truncateAll, uuid,
} from '../helpers/db';

// §10.4 — failure cases: bad input, missing resources, the upsert path, and
// the constraints that stop invalid state reaching the database at all.

const USER = uuid(1);
const OTHER = uuid(2);

beforeAll(async () => {
  rebuildSchema();
  await truncateAll();
  await createUser({ id: USER, email: 'fail@orbit.dev', fullName: 'Failure Test' });
  await createUser({ id: OTHER, email: 'other@orbit.dev', fullName: 'Other' });
}, 120_000);

afterAll(closeDb);

describe('duplicate wellness entries upsert rather than erroring', () => {
  it('merges a second log for the same day instead of surfacing a duplicate-key error', async () => {
    await db().query(`delete from public.wellness_entries where user_id = $1`, [USER]);

    await asUser(USER, async (c) => {
      await c.query(`select public.log_wellness('water', 2)`);
      await c.query(`select public.log_wellness('water', 3)`);
      const { rows } = await c.query(
        `select water_glasses from public.wellness_entries where user_id = $1 and entry_date = current_date`, [USER]);
      // Cumulative, and exactly one row.
      expect(rows).toHaveLength(1);
      expect(rows[0].water_glasses).toBe(5);
    });
  });

  it('replaces rather than accumulates sleep, which measures one night', async () => {
    await asUser(USER, async (c) => {
      await c.query(`select public.log_wellness('sleep', 7)`);
      await c.query(`select public.log_wellness('sleep', 8)`);
      const { rows } = await c.query(
        `select sleep_hours from public.wellness_entries where user_id = $1 and entry_date = current_date`, [USER]);
      expect(Number(rows[0].sleep_hours)).toBe(8);
    });
  });

  it('rejects a non-positive amount with a clear message', async () => {
    const err = await expectDenied(asUser(USER, (c) => c.query(`select public.log_wellness('water', 0)`)));
    expect(err.message).toMatch(/greater than zero/);
  });

  it('rejects an unknown metric through the enum, not through string matching', async () => {
    const err = await expectDenied(asUser(USER, (c) => c.query(`select public.log_wellness('coffee', 1)`)));
    expect(err.code).toBe('22P02');
  });

  it('refuses to log for an unauthenticated caller', async () => {
    const err = await expectDenied(asAnon((c) => c.query(`select public.log_wellness('water', 1)`)));
    // anon holds no EXECUTE grant on this function at all.
    expect(err.code).toBe('42501');
  });
});

describe('non-existent resource ids are handled gracefully', () => {
  it('raises a clean not-found rather than a null-reference error', async () => {
    const err = await expectDenied(
      db().query(`select public.resolve_routine_instance($1, 'done')`, [uuid(999)]),
    );
    expect(err.code).toBe('P0002');
    expect(err.message).toMatch(/not found/);
  });

  it('reports a missing parent alert cleanly', async () => {
    const err = await expectDenied(
      db().query(`select public.mark_parent_alert_sent($1)`, [uuid(998)]),
    );
    expect(err.code).toBe('P0002');
  });

  it('returns the row unchanged when marking an unknown alert failed', async () => {
    const { rows } = await db().query(
      `select public.mark_parent_alert_failed($1, 'reason') as r`, [uuid(997)]);
    expect(rows[0].r).toBeNull();
  });

  it('scores an unlogged day as zero rather than erroring', async () => {
    const { rows } = await db().query(
      `select public.wellness_score($1, '1999-01-01') as s`, [USER]);
    expect(rows[0].s).toBe(0);
  });

  it('scores an unknown user as zero rather than erroring', async () => {
    const { rows } = await db().query(
      `select public.wellness_score($1, current_date) as s`, [uuid(996)]);
    expect(rows[0].s).toBe(0);
  });
});

describe('a student cannot resolve someone else’s routine instance', () => {
  it('refuses with a permission error, not a silent success', async () => {
    const { rows: routine } = await db().query(
      `insert into public.routines (user_id, name, cadence, scheduled_time, duration_minutes)
       values ($1, 'Theirs', 'daily', '07:00', 30) returning id`, [OTHER]);
    await db().query(`select public.generate_routine_instances(current_date)`);
    const { rows: inst } = await db().query(
      `select id from public.routine_instances where routine_id = $1`, [routine[0].id]);

    const err = await expectDenied(
      asUser(USER, (c) => c.query(`select public.resolve_routine_instance($1, 'done')`, [inst[0].id])),
    );
    expect(err.code).toBe('42501');
  });
});

describe('constraints reject invalid state at the database', () => {
  it('requires a weekly_day for a weekly routine', async () => {
    const err = await expectDenied(db().query(
      `insert into public.routines (user_id, name, cadence, scheduled_time, duration_minutes)
       values ($1, 'Weekly', 'weekly', '07:00', 30)`, [USER]));
    expect(err.code).toBe('23514');
  });

  it('rejects a weekly_day on a daily routine', async () => {
    const err = await expectDenied(db().query(
      `insert into public.routines (user_id, name, cadence, weekly_day, scheduled_time, duration_minutes)
       values ($1, 'Daily', 'daily', 3, '07:00', 30)`, [USER]));
    expect(err.code).toBe('23514');
  });

  it('rejects a wellness metric without its amount', async () => {
    const err = await expectDenied(db().query(
      `insert into public.routines (user_id, name, cadence, scheduled_time, duration_minutes, wellness_metric)
       values ($1, 'Half', 'daily', '07:00', 30, 'exercise')`, [USER]));
    expect(err.code).toBe('23514');
  });

  // The database-level gate §3.12 requires, so the feature cannot be enabled
  // without somebody to actually notify.
  it('refuses to enable parent accountability without a contact', async () => {
    const err = await expectDenied(db().query(
      `insert into public.parent_accountability_settings (user_id, enabled) values ($1, true)`, [USER]));
    expect(err.code).toBe('23514');
  });

  it('refuses a daily alert cap outside 1..3', async () => {
    const err = await expectDenied(db().query(
      `insert into public.parent_accountability_settings
         (user_id, enabled, parent_name, parent_phone, daily_alert_cap)
       values ($1, true, 'P', '+1', 4)`, [USER]));
    expect(err.code).toBe('23514');
  });

  it('refuses a task marked done without a completion timestamp', async () => {
    const err = await expectDenied(db().query(
      `insert into public.tasks (user_id, title, task_date, status)
       values ($1, 'Bad', current_date, 'done')`, [USER]));
    expect(err.code).toBe('23514');
  });

  it('refuses a second routine instance for the same day', async () => {
    const { rows } = await db().query(
      `insert into public.routines (user_id, name, cadence, scheduled_time, duration_minutes)
       values ($1, 'Dup', 'daily', '07:00', 30) returning id`, [USER]);
    await db().query(
      `insert into public.routine_instances (routine_id, user_id, occurrence_date)
       values ($1, $2, '2026-02-01')`, [rows[0].id, USER]);
    const err = await expectDenied(db().query(
      `insert into public.routine_instances (routine_id, user_id, occurrence_date)
       values ($1, $2, '2026-02-01')`, [rows[0].id, USER]));
    expect(err.code).toBe('23505');
  });

  it('refuses a second AI review for the same user, kind and period', async () => {
    await db().query(
      `insert into public.ai_reviews (user_id, kind, period_start, period_end, content)
       values ($1, 'daily', '2026-02-01', '2026-02-01', 'first')`, [USER]);
    const err = await expectDenied(db().query(
      `insert into public.ai_reviews (user_id, kind, period_start, period_end, content)
       values ($1, 'daily', '2026-02-01', '2026-02-01', 'second')`, [USER]));
    expect(err.code).toBe('23505');
  });

  it('refuses a daily review spanning more than one day', async () => {
    const err = await expectDenied(db().query(
      `insert into public.ai_reviews (user_id, kind, period_start, period_end, content)
       values ($1, 'daily', '2026-03-01', '2026-03-07', 'wrong')`, [USER]));
    expect(err.code).toBe('23514');
  });

  it('refuses a notification pointing at an entity without saying which kind', async () => {
    const err = await expectDenied(db().query(
      `insert into public.notifications (user_id, type, title, body, related_entity_id)
       values ($1, 'system', 't', 'b', $2)`, [USER, uuid(5)]));
    expect(err.code).toBe('23514');
  });

  it('refuses an escalation status on a non-escalation notification', async () => {
    const err = await expectDenied(db().query(
      `insert into public.notifications (user_id, type, title, body, escalation_status)
       values ($1, 'system', 't', 'b', 'pending')`, [USER]));
    expect(err.code).toBe('23514');
  });

  it('allows only one published document per type', async () => {
    await db().query(
      `insert into public.legal_documents (doc_type, version, body, is_published, published_at)
       values ('terms', 1, 'v1', true, now())`);
    const err = await expectDenied(db().query(
      `insert into public.legal_documents (doc_type, version, body, is_published, published_at)
       values ('terms', 2, 'v2', true, now())`));
    expect(err.code).toBe('23505');
  });

  it('rejects a malformed slash command name', async () => {
    const err = await expectDenied(db().query(
      `insert into public.admin_slash_commands (command, description) values ('today', 'no slash')`));
    expect(err.code).toBe('23514');
  });

  it('rejects a second Telegram account linked to the same user', async () => {
    await db().query(
      `insert into public.telegram_links (user_id, telegram_user_id) values ($1, 'tg-100')`, [USER]);
    const err = await expectDenied(db().query(
      `insert into public.telegram_links (user_id, telegram_user_id) values ($1, 'tg-101')`, [USER]));
    expect(err.code).toBe('23505');
  });

  it('rejects one Telegram account linked to two users', async () => {
    const err = await expectDenied(db().query(
      `insert into public.telegram_links (user_id, telegram_user_id) values ($1, 'tg-100')`, [OTHER]));
    expect(err.code).toBe('23505');
  });
});

describe('legal document publishing archives rather than overwrites', () => {
  it('demotes the previous version and increments the version number', async () => {
    await db().query(`delete from public.legal_documents`);
    const admin = uuid(10);
    await createUser({ id: admin, email: 'pub@orbit.dev', fullName: 'Publisher', admin: true });

    const publish = (body: string) =>
      db().query(
        `select set_config('request.jwt.claims', $1, false)`,
        [JSON.stringify({ sub: admin, role: 'authenticated', aal: 'aal2' })],
      ).then(() => db().query(`select * from public.publish_legal_document('privacy', $1)`, [body]));

    await publish('First version');
    await publish('Second version');

    const { rows } = await db().query(
      `select version, body, is_published from public.legal_documents
       where doc_type = 'privacy' order by version`);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ version: 1, body: 'First version', is_published: false });
    expect(rows[1]).toMatchObject({ version: 2, body: 'Second version', is_published: true });

    await db().query(`select set_config('request.jwt.claims', '', false)`);
  });

  it('refuses a non-admin publishing', async () => {
    await db().query(
      `select set_config('request.jwt.claims', $1, false)`,
      [JSON.stringify({ sub: USER, role: 'authenticated', aal: 'aal1' })]);
    const err = await expectDenied(
      db().query(`select public.publish_legal_document('terms', 'sneaky')`));
    expect(err.code).toBe('42501');
    await db().query(`select set_config('request.jwt.claims', '', false)`);
  });
});

describe('account deletion is a request, not an immediate wipe', () => {
  it('flags the profile and leaves the data in place for the retention window', async () => {
    await db().query(
      `insert into public.tasks (user_id, title, task_date) values ($1, 'Still here', current_date)`, [USER]);

    await asUser(USER, async (c) => {
      const { rows } = await c.query(`select * from public.request_account_deletion()`);
      expect(rows[0].deletion_requested_at).not.toBeNull();
    });

    const { rows } = await db().query(
      `select count(*)::int as n from public.tasks where user_id = $1`, [USER]);
    expect(rows[0].n).toBeGreaterThan(0);
  });

  it('can be cancelled', async () => {
    await asUser(USER, async (c) => {
      await c.query(`select public.request_account_deletion()`);
      const { rows } = await c.query(`select * from public.cancel_account_deletion()`);
      expect(rows[0].deletion_requested_at).toBeNull();
    });
  });

  it('stops generating new work for an account pending deletion', async () => {
    const { rows: r } = await db().query(
      `insert into public.routines (user_id, name, cadence, scheduled_time, duration_minutes)
       values ($1, 'Pending deletion routine', 'daily', '07:00', 30) returning id`, [OTHER]);
    await db().query(
      `update public.profiles set deletion_requested_at = now() where id = $1`, [OTHER]);

    await db().query(`select public.generate_routine_instances('2026-05-05')`);

    // Asserted against this routine specifically: the generator runs platform
    // wide, and other users in this suite legitimately produce instances.
    const { rows } = await db().query(
      `select count(*)::int as n from public.routine_instances
       where routine_id = $1 and occurrence_date = '2026-05-05'`, [r[0].id]);
    expect(rows[0].n).toBe(0);

    await db().query(`update public.profiles set deletion_requested_at = null where id = $1`, [OTHER]);
    await db().query(`delete from public.routines where id = $1`, [r[0].id]);
  });

  it('cascades everything when the auth user is finally removed', async () => {
    const doomed = uuid(20);
    await createUser({ id: doomed, email: 'doomed@orbit.dev', fullName: 'Doomed' });
    await db().query(
      `insert into public.tasks (user_id, title, task_date) values ($1, 'Gone soon', current_date)`, [doomed]);
    await db().query(
      `insert into public.goals (user_id, kind, description) values ($1, 'short_term', 'Gone soon')`, [doomed]);

    await db().query(`delete from auth.users where id = $1`, [doomed]);

    for (const table of ['profiles', 'tasks', 'goals']) {
      const { rows } = await db().query(
        `select count(*)::int as n from public.${table} where ${table === 'profiles' ? 'id' : 'user_id'} = $1`,
        [doomed]);
      expect(rows[0].n, `${table} still had rows`).toBe(0);
    }
  });
});
