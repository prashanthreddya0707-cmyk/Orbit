import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asAdmin, asAnon, asUser, closeDb, createUser, db,
  expectDenied, expectNoRowsAffected, rebuildSchema, truncateAll, uuid,
} from '../helpers/db';

// §10.1 — Auth. These exercise the database side of authentication: the
// profile-creation trigger, the blocked-account boundary, the privilege-
// escalation guard, and the admin lockout ledger.

const STUDENT = uuid(1);
const OTHER = uuid(2);
const ADMIN = uuid(3);
const BLOCKED = uuid(4);

beforeAll(async () => {
  rebuildSchema();
  await truncateAll();
  await createUser({ id: STUDENT, email: 'student@orbit.dev', fullName: 'Sam Test' });
  await createUser({ id: OTHER, email: 'other@orbit.dev', fullName: 'Other Student' });
  await createUser({ id: ADMIN, email: 'admin@orbit.dev', fullName: 'Ada Operator', admin: true });
  await createUser({ id: BLOCKED, email: 'blocked@orbit.dev', fullName: 'Blocked User', blocked: true });
}, 120_000);

afterAll(closeDb);

describe('sign-up creates a profile via trigger', () => {
  it('creates exactly one profile per auth user, with the metadata name', async () => {
    const { rows } = await db().query(
      `select full_name, college_email, role, is_blocked from public.profiles where id = $1`,
      [STUDENT],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].full_name).toBe('Sam Test');
    expect(rows[0].college_email).toBe('student@orbit.dev');
    expect(rows[0].role).toBe('student');
    expect(rows[0].is_blocked).toBe(false);
  });

  it('falls back to the email local part rather than failing the sign-up', async () => {
    await db().query(
      `insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, '{}'::jsonb)`,
      [uuid(90), 'no.name@orbit.dev'],
    );
    const { rows } = await db().query(`select full_name from public.profiles where id = $1`, [uuid(90)]);
    expect(rows[0].full_name).toBe('no.name');
  });

  it('rejects a duplicate email at the database level', async () => {
    const err = await expectDenied(
      db().query(`insert into auth.users (id, email) values ($1, $2)`, [uuid(91), 'student@orbit.dev']),
    );
    expect(err.code).toBe('23505');
  });

  it('only grants admin through app metadata, which a browser cannot set', async () => {
    const { rows } = await db().query(`select role from public.profiles where id = $1`, [ADMIN]);
    expect(rows[0].role).toBe('admin');

    // The same field in *user* metadata (which a sign-up call fully controls)
    // must not work.
    await db().query(
      `insert into auth.users (id, email, raw_user_meta_data)
       values ($1, $2, '{"full_name":"Sneaky","orbit_role":"admin"}'::jsonb)`,
      [uuid(92), 'sneaky@orbit.dev'],
    );
    const { rows: sneaky } = await db().query(`select role from public.profiles where id = $1`, [uuid(92)]);
    expect(sneaky[0].role).toBe('student');
  });
});

describe('privilege escalation is blocked at the database', () => {
  it('refuses a student promoting themselves to admin', async () => {
    const err = await expectDenied(
      asUser(STUDENT, (c) => c.query(`update public.profiles set role = 'admin' where id = $1`, [STUDENT])),
    );
    expect(err.code).toBe('42501');

    const { rows } = await db().query(`select role from public.profiles where id = $1`, [STUDENT]);
    expect(rows[0].role).toBe('student');
  });

  // A blocked user is filtered out by the policy's USING clause, so the update
  // matches nothing and raises nothing. The security property is that the row
  // does not change, which is what is asserted.
  it('refuses a student unblocking themselves', async () => {
    await asUser(BLOCKED, async (c) => {
      await expectNoRowsAffected(
        c.query(`update public.profiles set is_blocked = false, blocked_at = null where id = $1`, [BLOCKED]),
      );
    });

    const { rows } = await db().query(`select is_blocked from public.profiles where id = $1`, [BLOCKED]);
    expect(rows[0].is_blocked).toBe(true);
  });

  it('lets a student edit their own ordinary fields', async () => {
    await asUser(STUDENT, (c) =>
      c.query(`update public.profiles set college = 'Test College' where id = $1`, [STUDENT]));
    // Rolled back by the helper, so the change is asserted inside the same session.
    const value = await asUser(STUDENT, async (c) => {
      await c.query(`update public.profiles set college = 'Test College' where id = $1`, [STUDENT]);
      const { rows } = await c.query(`select college from public.profiles where id = $1`, [STUDENT]);
      return rows[0].college;
    });
    expect(value).toBe('Test College');
  });

  it('allows an admin to block a user through the audited function', async () => {
    const result = await asAdmin(ADMIN, async (c) => {
      const { rows } = await c.query(`select * from public.admin_set_user_blocked($1, true)`, [OTHER]);
      return rows[0];
    });
    expect(result.is_blocked).toBe(true);
    expect(result.blocked_by).toBe(ADMIN);
  });

  it('refuses to let an admin block their own account', async () => {
    const err = await expectDenied(
      asAdmin(ADMIN, (c) => c.query(`select public.admin_set_user_blocked($1, true)`, [ADMIN])),
    );
    expect(err.message).toMatch(/cannot block their own account/);
  });
});

describe('a blocked account cannot use the product', () => {
  it('refuses every owner-scoped write', async () => {
    const insert = await expectDenied(
      asUser(BLOCKED, (c) =>
        c.query(`insert into public.tasks (user_id, title, task_date) values ($1, 'x', current_date)`, [BLOCKED])),
    );
    expect(insert.code).toBe('42501');

    const goal = await expectDenied(
      asUser(BLOCKED, (c) =>
        c.query(`insert into public.goals (user_id, kind, description) values ($1, 'short_term', 'x')`, [BLOCKED])),
    );
    expect(goal.code).toBe('42501');
  });

  it('refuses the wellness logging RPC', async () => {
    const err = await expectDenied(
      asUser(BLOCKED, (c) => c.query(`select public.log_wellness('water', 1)`)),
    );
    expect(err.message).toMatch(/blocked/);
  });

  it('still lets them read their own profile, so the client can sign them out', async () => {
    const rows = await asUser(BLOCKED, async (c) => {
      const r = await c.query(`select is_blocked from public.profiles where id = $1`, [BLOCKED]);
      return r.rows;
    });
    expect(rows[0].is_blocked).toBe(true);
  });
});

describe('protected data is unreachable without a session', () => {
  it('returns nothing to an anonymous reader', async () => {
    for (const table of ['tasks', 'goals', 'routines', 'wellness_entries', 'notifications']) {
      const count = await asAnon(async (c) => {
        try {
          const { rows } = await c.query(`select count(*)::int as n from public.${table}`);
          return rows[0].n;
        } catch {
          // A permission error is an equally correct outcome.
          return 0;
        }
      });
      expect(count, `anon could read ${table}`).toBe(0);
    }
  });
});

describe('admin login lockout (§4)', () => {
  const EMAIL = 'admin@orbit.dev';

  it('starts with five attempts and is not locked', async () => {
    const status = await asAnon(async (c) => {
      const { rows } = await c.query(`select public.admin_login_status($1) as s`, [EMAIL]);
      return rows[0].s;
    });
    expect(status.locked).toBe(false);
    expect(status.attempts_remaining).toBe(5);
  });

  it('counts down and produces the handoff’s "one attempt left" state at four failures', async () => {
    for (let i = 0; i < 4; i++) {
      await db().query(`select public.record_admin_login_failure($1, 'password')`, [EMAIL]);
    }
    const { rows } = await db().query(`select public.admin_login_status($1) as s`, [EMAIL]);
    expect(rows[0].s.attempts_remaining).toBe(1);
    expect(rows[0].s.locked).toBe(false);
  });

  it('locks on the fifth failure and reports when the lock lifts', async () => {
    await db().query(`select public.record_admin_login_failure($1, 'mfa')`, [EMAIL]);
    const { rows } = await db().query(`select public.admin_login_status($1) as s`, [EMAIL]);
    expect(rows[0].s.locked).toBe(true);
    expect(rows[0].s.attempts_remaining).toBe(0);
    expect(rows[0].s.locked_until).not.toBeNull();
  });

  it('clears the ledger on a successful sign-in', async () => {
    await db().query(`select public.clear_admin_login_failures($1)`, [EMAIL]);
    const { rows } = await db().query(`select public.admin_login_status($1) as s`, [EMAIL]);
    expect(rows[0].s.locked).toBe(false);
    expect(rows[0].s.attempts_remaining).toBe(5);
  });

  it('does not reveal whether the email belongs to a real account', async () => {
    const real = await db().query(`select public.admin_login_status($1) as s`, ['admin@orbit.dev']);
    const fake = await db().query(`select public.admin_login_status($1) as s`, ['nobody@nowhere.dev']);
    expect(fake.rows[0].s).toEqual(real.rows[0].s);
  });

  it('never lets a client read the raw attempt ledger', async () => {
    const visible = await asAdmin(ADMIN, async (c) => {
      try {
        const { rows } = await c.query(`select count(*)::int as n from public.admin_login_attempts`);
        return rows[0].n;
      } catch {
        return 0;
      }
    });
    expect(visible).toBe(0);
  });
});

describe('admin privilege requires only the admin role — no second factor', () => {
  it('grants admin-only data on a plain signed-in session', async () => {
    const kpis = await asAdmin(ADMIN, async (c) => {
      const { rows } = await c.query(`select public.admin_platform_kpis() as k`);
      return rows[0].k;
    });
    expect(kpis).toHaveProperty('registered_users');
    expect(typeof kpis.registered_users).toBe('number');
  });

  it('shows other users’ profiles to a signed-in admin', async () => {
    const rows = await asAdmin(ADMIN, async (c) => {
      const r = await c.query(`select id from public.profiles`);
      return r.rows;
    });
    // profiles_select_own_or_admin uses is_admin_session() too, so an admin
    // sees every row, not only their own.
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.map((r) => r.id)).toContain(ADMIN);
  });

  it('still refuses admin-only data to a non-admin, signed in or not', async () => {
    const asStudent = await expectDenied(
      asUser(STUDENT, (c) => c.query(`select public.admin_platform_kpis()`)),
    );
    expect(asStudent.code).toBe('42501');

    const asVisitor = await expectDenied(
      asAnon((c) => c.query(`select public.admin_platform_kpis()`)),
    );
    expect(asVisitor.code).toBe('42501');
  });
});
