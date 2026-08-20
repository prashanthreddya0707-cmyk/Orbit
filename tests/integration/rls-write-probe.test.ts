/**
 * Phase 4 — the RLS write boundary, measured in rows rather than exceptions.
 *
 * Why this file exists, and why it is not redundant with the RLS matrix:
 *
 * Every table in `public` grants INSERT/UPDATE/DELETE to `authenticated`. That
 * is Supabase's default and it is not a mistake, but it means RLS is the *only*
 * thing between a signed-in student and a write. A missing policy is therefore
 * not a missing convenience — it is the whole boundary.
 *
 * The subtlety this file exists to catch: an UPDATE or DELETE that RLS filters
 * to zero rows raises **no error**. It succeeds, quietly, having changed
 * nothing. So a test that only asserts "an error was thrown" reports a table as
 * protected when it is, and *also* when it is not — the two cases are
 * indistinguishable from the error alone. (This was found the direct way during
 * the Phase 4 audit: a probe written that way reported a false hole in
 * legal_documents.)
 *
 * Asserting on the affected row count instead makes the distinction real:
 * zero rows means RLS filtered them, and any other number is a hole.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { stackIsUp, withDb } from './stack';
import { seedWorld, type SeededWorld } from './seed';

let world: SeededWorld;

/**
 * Runs one statement as a signed-in student and reports how many rows it
 * actually touched. Executed in-database with the same `request.jwt.claims`
 * PostgREST sets, then rolled back — so a genuine hole cannot damage the
 * fixture on its way to failing the test.
 */
async function rowsTouchedAsStudent(sql: string): Promise<number | 'refused'> {
  return withDb(async (db) => {
    await db.query('begin');
    try {
      await db.query(
        `select set_config('request.jwt.claims',
           json_build_object('role','authenticated','sub',$1::uuid,'aal','aal1')::text, true)`,
        [world.studentId],
      );
      await db.query('set local role authenticated');
      const res = await db.query(sql);
      return res.rowCount ?? 0;
    } catch {
      return 'refused' as const;
    } finally {
      await db.query('rollback');
    }
  });
}

beforeAll(async () => {
  expect(await stackIsUp(), 'the local stack must be running').toBe(true);
});

beforeEach(async () => {
  world = await seedWorld();
});

describe('a signed-in student cannot write to admin-owned tables', () => {
  /**
   * Each of these tables is readable by `authenticated` (or admin-only) but must
   * never be writable by an ordinary user. They carry a single SELECT policy, so
   * writes are denied by RLS's default-deny rather than by an explicit rule —
   * which is exactly the arrangement that would break silently if someone later
   * added a permissive policy for convenience.
   */
  const FORBIDDEN: Array<[string, string]> = [
    ['rewrite the Terms of Service',      `update public.legal_documents set body = 'tampered'`],
    ['delete the legal documents',        `delete from public.legal_documents`],
    ['switch off a slash command',        `update public.admin_slash_commands set is_enabled = false`],
    ['forge an activity event',           `insert into public.activity_events (event_type, summary) values ('forged','forged')`],
    ['rewrite the activity feed',         `update public.activity_events set summary = 'tampered'`],
    ['erase the Telegram command log',    `delete from public.telegram_command_logs`],
    ['forge a Telegram command log',      `insert into public.telegram_command_logs (telegram_user_id, command, raw_text, status)
                                             values ('1','/forged','forged','ok')`],
    ['read or alter another API key',     `update public.admin_api_keys set status = 'connected'`],
    ['clear the admin lockout record',    `delete from public.admin_login_attempts`],
  ];

  it.each(FORBIDDEN)('cannot %s', async (_label, sql) => {
    const touched = await rowsTouchedAsStudent(sql);
    // 'refused' (a hard permission error) and 0 (RLS filtered every row) are
    // both correct. Anything else is a write that should not have happened.
    if (touched !== 'refused') {
      expect(touched, `statement touched ${touched} row(s): ${sql}`).toBe(0);
    }
  });

  it('cannot escalate their own role, and is refused loudly rather than silently', async () => {
    // The privileged-column guard raises, so this one must be an error — a
    // silent zero would mean the guard had stopped firing.
    const touched = await rowsTouchedAsStudent(
      `update public.profiles set role = 'admin' where id = '${world.studentId}'`,
    );
    expect(touched).toBe('refused');
  });

  it('cannot block another user', async () => {
    const touched = await rowsTouchedAsStudent(
      `update public.profiles set is_blocked = true, blocked_at = now()
        where id = '${world.otherId}'`,
    );
    if (touched !== 'refused') expect(touched).toBe(0);
  });
});

describe('the same student can still write their own rows', () => {
  /**
   * The counterpart, and the reason the tests above are meaningful: if RLS were
   * simply denying everything, every assertion above would pass while the app
   * was entirely broken. These prove the boundary discriminates.
   */
  it('updates their own wellness entries, and exactly those', async () => {
    const [{ count }] = await withDb(async (db) => (await db.query(
      'select count(*)::int as count from public.wellness_entries where user_id = $1',
      [world.studentId])).rows);
    expect(count).toBeGreaterThan(0);

    // Unqualified, so RLS alone decides the scope. It must land on exactly the
    // student's own rows — not fewer (the app would be broken) and not more.
    const touched = await rowsTouchedAsStudent(
      `update public.wellness_entries set water_glasses = 7`,
    );
    expect(touched).toBe(count);
  });

  it('updates their own tasks, and only their own', async () => {
    const mine = await rowsTouchedAsStudent(
      `update public.tasks set title = title where user_id = '${world.studentId}'`,
    );
    expect(typeof mine === 'number' && mine > 0).toBe(true);

    // Unqualified: RLS must narrow it to exactly the same set, never more.
    const all = await rowsTouchedAsStudent(`update public.tasks set title = title`);
    expect(all).toBe(mine);
  });

  it('cannot touch another user’s tasks even by naming them directly', async () => {
    const touched = await rowsTouchedAsStudent(
      `update public.tasks set title = 'hijacked' where user_id = '${world.otherId}'`,
    );
    if (touched !== 'refused') expect(touched).toBe(0);
  });
});
