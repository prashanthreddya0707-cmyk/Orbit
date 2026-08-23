/**
 * Phase 4 §3.2 — one red-then-green test per deferred Phase 3 defect.
 *
 * Each `describe` below states the defect, drives the real path that was
 * broken, and asserts the behaviour that should hold once it is fixed. Before
 * the fix these fail; after it they pass. The Phase 3 tests that asserted the
 * *broken* behaviour are updated in place rather than deleted, so the record of
 * what was wrong survives in the same file that now proves it is right.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { setDataClient } from '@/lib/supabase/client';
import * as adminApi from '@/lib/data/admin';

import { anonClient, serviceClient, stackIsUp, withDb } from './stack';
import { seedWorld, signedInClient, ADMIN_PASSWORD, STUDENT_PASSWORD, type SeededWorld } from './seed';

let world: SeededWorld;

/** A signed-in admin session — email and password only, no second factor. */
async function signedInAdmin(): Promise<SupabaseClient> {
  return signedInClient(world.adminEmail, ADMIN_PASSWORD);
}

beforeAll(async () => {
  expect(await stackIsUp(), 'the local stack must be running').toBe(true);
});

beforeEach(async () => {
  world = await seedWorld();
});

/* ------------------------------------------------------------------------ */

describe('defect 1 — log_wellness must work for a trusted service-role caller', () => {
  /**
   * The bug: `log_wellness` resolved the user from `auth.uid()` alone and raised
   * 42501 when it was null. `telegram-webhook` calls it through the service-role
   * client, where `auth.uid()` IS null, so `/wellness` from the bot could never
   * log anything.
   *
   * The fix must not simply trust a caller-supplied id: under a normal user JWT
   * an explicit `p_user_id` has to be refused, or any signed-in student could
   * write wellness rows into somebody else's account.
   */
  it('logs against the named user when the caller is genuinely service_role', async () => {
    const service = await serviceClient();

    const { data, error } = await service.rpc('log_wellness', {
      p_metric: 'water', p_amount: 2, p_user_id: world.studentId,
    });

    expect(error).toBeNull();
    expect(data).toBeTruthy();

    const [row] = await withDb(async (db) =>
      (await db.query(
        `select user_id, water_glasses from public.wellness_entries
          where user_id = $1 and entry_date = current_date;`,
        [world.studentId],
      )).rows);

    // The seed writes 6 glasses for today; the service-role call adds 2.
    expect(row.user_id).toBe(world.studentId);
    expect(Number(row.water_glasses)).toBe(8);
  });

  it('still resolves the caller from the JWT when no user id is supplied', async () => {
    const student = await signedInClient(world.studentEmail, STUDENT_PASSWORD);

    const { error } = await student.rpc('log_wellness', { p_metric: 'water', p_amount: 1 });
    expect(error).toBeNull();

    const [row] = await withDb(async (db) =>
      (await db.query(
        `select water_glasses from public.wellness_entries
          where user_id = $1 and entry_date = current_date;`,
        [world.studentId],
      )).rows);
    expect(Number(row.water_glasses)).toBe(7);
  });

  it('REFUSES an explicit user id from an ordinary signed-in caller', async () => {
    // The whole point of the fix. Without this check, the "convenience" of an
    // explicit id becomes a write primitive into any account.
    const student = await signedInClient(world.studentEmail, STUDENT_PASSWORD);

    const { error } = await student.rpc('log_wellness', {
      p_metric: 'water', p_amount: 99, p_user_id: world.otherId,
    });

    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');

    // And the victim's row is untouched — no entry was created for them at all.
    const rows = await withDb(async (db) =>
      (await db.query(
        `select 1 from public.wellness_entries where user_id = $1;`, [world.otherId],
      )).rows);
    expect(rows).toHaveLength(0);
  });

  it('REFUSES an explicit user id from an anonymous caller', async () => {
    const anon = await anonClient();
    const { error } = await anon.rpc('log_wellness', {
      p_metric: 'water', p_amount: 99, p_user_id: world.studentId,
    });
    expect(error).not.toBeNull();
  });

  it('still refuses a service-role call that names nobody', async () => {
    // No JWT user and no explicit id is genuinely unattributable and must fail
    // rather than write a row with a null owner.
    const service = await serviceClient();
    const { error } = await service.rpc('log_wellness', { p_metric: 'water', p_amount: 1 });
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
  });

  it('still refuses to log for a blocked account, even from service_role', async () => {
    await withDb((db) => db.query(
      'update public.profiles set is_blocked = true, blocked_at = now() where id = $1',
      [world.studentId]));

    const service = await serviceClient();
    const { error } = await service.rpc('log_wellness', {
      p_metric: 'water', p_amount: 1, p_user_id: world.studentId,
    });
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
  });

  it('still validates the amount', async () => {
    const service = await serviceClient();
    const { error } = await service.rpc('log_wellness', {
      p_metric: 'water', p_amount: 0, p_user_id: world.studentId,
    });
    expect(error?.code).toBe('22023');
  });
});

/* ------------------------------------------------------------------------ */

describe('defect 2 — an admin must be able to revoke an API key', () => {
  /**
   * The bug: Phase 1 revoked every client grant on `admin_api_keys` so the
   * ciphertext is unreachable, and shipped `add_api_key()` with no matching
   * revoke. The UI offered a Remove action with nothing behind it.
   */
  it('revokes a key and returns only the redacted row', async () => {
    setDataClient(await signedInAdmin());

    const before = await adminApi.listApiKeys();
    const target = before.find((k) => k.status === 'connected')!;

    await adminApi.removeApiKey(target.id);

    const after = await adminApi.listApiKeys();
    // Revoked, not deleted: the call history is the audit trail.
    expect(after).toHaveLength(before.length);
    expect(after.find((k) => k.id === target.id)!.status).toBe('revoked');
  });

  it('never returns the ciphertext from the revoke path', async () => {
    const admin = await signedInAdmin();
    const [key] = await withDb(async (db) =>
      (await db.query('select id from public.admin_api_keys limit 1')).rows);

    const { data, error } = await admin.rpc('revoke_api_key', { p_id: key.id });
    expect(error).toBeNull();

    const returned = (data ?? []) as Record<string, unknown>[];
    expect(returned).toHaveLength(1);
    expect(Object.keys(returned[0]!)).not.toContain('encrypted_key');
  });

  it('refuses a student and an anonymous caller', async () => {
    const [key] = await withDb(async (db) =>
      (await db.query('select id from public.admin_api_keys limit 1')).rows);

    for (const client of [
      await signedInClient(world.studentEmail, STUDENT_PASSWORD),
      await anonClient(),
    ]) {
      const { error } = await client.rpc('revoke_api_key', { p_id: key.id });
      expect(error).not.toBeNull();
      expect(error!.code).toBe('42501');
    }

    // Nothing was revoked by any of them.
    const [row] = await withDb(async (db) =>
      (await db.query('select status from public.admin_api_keys where id = $1', [key.id])).rows);
    expect(row.status).not.toBe('revoked');
  });

  it('is a no-op for an id that does not exist, rather than an error', async () => {
    const admin = await signedInAdmin();
    const { data, error } = await admin.rpc('revoke_api_key', {
      p_id: '00000000-0000-4000-8000-000000000000',
    });
    expect(error).toBeNull();
    expect((data ?? []) as unknown[]).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------------ */

describe('defect 3 — a routine created today appears in today’s planner', () => {
  /**
   * The bug: instances come from the nightly `generate_routine_instances()`
   * job, which is service_role-only because it loops over every user. So a
   * routine created at 9am produced nothing until the next night, and the
   * screen gave no hint that was expected.
   *
   * The fix is a per-user generator gated on `auth.uid()` that touches only the
   * caller's own routines — the same shape of fix as defect 1, and explicitly
   * not a widening of the platform-wide job's grant.
   */
  it('generates the caller’s own occurrence for today, and only theirs', async () => {
    const student = await signedInClient(world.studentEmail, STUDENT_PASSWORD);

    // Another user also has active routines with no instance today; the seed
    // gives the student instances already, so add a fresh routine to each.
    const [mine] = await withDb(async (db) =>
      (await db.query(
        `insert into public.routines
           (user_id, name, cadence, scheduled_time, duration_minutes, is_active)
         values ($1, 'Fresh routine', 'daily', '09:00', 20, true) returning id;`,
        [world.studentId],
      )).rows);
    const [theirs] = await withDb(async (db) =>
      (await db.query(
        `insert into public.routines
           (user_id, name, cadence, scheduled_time, duration_minutes, is_active)
         values ($1, 'Their routine', 'daily', '09:00', 20, true) returning id;`,
        [world.otherId],
      )).rows);

    const { error } = await student.rpc('generate_my_routine_instances');
    expect(error).toBeNull();

    const mineRows = await withDb(async (db) =>
      (await db.query(
        `select 1 from public.routine_instances
          where routine_id = $1 and occurrence_date = current_date;`, [mine.id],
      )).rows);
    expect(mineRows).toHaveLength(1);

    // The other user's routine was not touched.
    const theirRows = await withDb(async (db) =>
      (await db.query(
        `select 1 from public.routine_instances
          where routine_id = $1 and occurrence_date = current_date;`, [theirs.id],
      )).rows);
    expect(theirRows).toHaveLength(0);
  });

  it('is idempotent — calling it twice does not double-create', async () => {
    // Compared against a snapshot taken after the first call, not an
    // independently recomputed "expected" count. The earlier version of this
    // test recomputed active-and-due routines and compared that to the
    // instance count — which silently diverges from what the seed actually
    // creates: seedWorld() gives every *active* routine a pending instance for
    // today regardless of cadence (§ "so recovery actions have something to
    // act on"), so on a day `routine_due_on` excludes one of them (Evening
    // walk is 'weekdays' and does not fire on a Saturday or Sunday) the two
    // formulas disagree even though nothing was actually duplicated. What
    // idempotency actually means — the second call changes nothing — is
    // exactly what comparing the same query before and after asserts, and it
    // holds on every day of the week.
    const student = await signedInClient(world.studentEmail, STUDENT_PASSWORD);

    const countToday = async () => {
      const [{ n }] = await withDb(async (db) =>
        (await db.query(
          `select count(*)::int as n from public.routine_instances
            where user_id = $1 and occurrence_date = current_date;`, [world.studentId],
        )).rows);
      return Number(n);
    };

    await student.rpc('generate_my_routine_instances');
    const afterFirstCall = await countToday();
    expect(afterFirstCall).toBeGreaterThan(0);

    await student.rpc('generate_my_routine_instances');
    expect(await countToday()).toBe(afterFirstCall);
  });

  it('refuses an anonymous caller', async () => {
    const anon = await anonClient();
    const { error } = await anon.rpc('generate_my_routine_instances');
    expect(error).not.toBeNull();
  });

  it('does nothing for a blocked account', async () => {
    await withDb((db) => db.query(
      'update public.profiles set is_blocked = true, blocked_at = now() where id = $1',
      [world.studentId]));

    const student = await signedInClient(world.studentEmail, STUDENT_PASSWORD);
    const { error } = await student.rpc('generate_my_routine_instances');
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
  });

  it('creating a routine through the data layer makes it visible the same day', async () => {
    const routinesApi = await import('@/lib/data/routines');
    setDataClient(await signedInClient(world.studentEmail, STUDENT_PASSWORD));

    const created = await routinesApi.createRoutine({
      name: 'Evening reading', cadence: 'daily', weekly_day: null,
      scheduled_time: '22:00:00', duration_minutes: 20,
      wellness_metric: null, wellness_metric_amount: null,
    });

    const history = await routinesApi.getRoutineHistory(created.id);
    expect(history.some((i) => i.occurrence_date === world.today)).toBe(true);
  });
});
