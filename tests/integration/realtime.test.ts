/**
 * §6.4 — the Realtime activity feed.
 *
 * WHAT THIS ENVIRONMENT CAN AND CANNOT VERIFY, stated plainly rather than
 * implied by which tests exist:
 *
 * Supabase Realtime is a separate Elixir service. It is not part of the local
 * stack (GoTrue + PostgREST + Postgres) and the hosted project is unreachable
 * from this build environment, so the WebSocket hop itself — a browser holding
 * an open channel and receiving a push — is NOT exercised here. That is stated
 * as an open item in the Phase 3 handoff.
 *
 * Everything Realtime depends on IS verified, at the layer where it actually
 * lives:
 *
 *   1. The publication. Realtime reads a logical replication slot on
 *      `supabase_realtime`. These tests decode that slot directly and prove an
 *      INSERT on activity_events really is emitted on it — which is the payload
 *      Realtime would relay. A publication that exists but emits nothing is the
 *      quiet failure mode, and it is the one this catches.
 *
 *   2. The authorization. Realtime does not have a permission model of its own;
 *      it re-checks the subscriber's JWT against the table's RLS before pushing
 *      a row. So "an admin receives events and a student does not" is decided by
 *      `activity_events_select_admin`, and that is asserted here against the
 *      real policy with real sessions.
 *
 *   3. The client wiring. `subscribeActivity` is asserted to build the right
 *      channel and, with no Realtime server to reach, to fail by reporting an
 *      error rather than by throwing — the difference between an admin screen
 *      that shows a stale feed and one that white-screens.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { setDataClient } from '@/lib/supabase/client';
import * as adminApi from '@/lib/data/admin';
import type { ActivityEventsRow } from '@/lib/types/database';

import { anonClient, stackIsUp, withDb } from './stack';
import { seedWorld, signedInClient, ADMIN_PASSWORD, STUDENT_PASSWORD, type SeededWorld } from './seed';
import { totp } from './totp';

let world: SeededWorld;

async function adminAtAal2(): Promise<SupabaseClient> {
  const client = await signedInClient(world.adminEmail, ADMIN_PASSWORD);
  const { data: enrol } = await client.auth.mfa.enroll({
    factorType: 'totp', friendlyName: `rt-${Date.now()}`,
  });
  await client.auth.mfa.challengeAndVerify({ factorId: enrol!.id, code: totp(enrol!.totp.secret) });
  return client;
}

beforeAll(async () => {
  expect(await stackIsUp(), 'the local stack must be running').toBe(true);
});

beforeEach(async () => {
  world = await seedWorld();
});

afterAll(() => setDataClient(undefined));

describe('the replication path Realtime consumes', () => {
  it('has activity_events in the supabase_realtime publication and nothing else', async () => {
    const rows = await withDb(async (db) =>
      (await db.query(
        `select schemaname || '.' || tablename as name
           from pg_publication_tables where pubname = 'supabase_realtime' order by 1;`,
      )).rows);

    // Deliberately exact. Adding a table here would start streaming its rows to
    // every subscriber whose RLS allows them, which is a decision, not a detail.
    expect(rows.map((r) => r.name)).toEqual(['public.activity_events']);
  });

  it('emits an INSERT on the slot, which is the payload Realtime would relay', async () => {
    const slot = `orbit_test_${Date.now()}`;

    await withDb(async (db) => {
      await db.query(
        `select pg_create_logical_replication_slot($1, 'pgoutput');`, [slot],
      );
    });

    try {
      // A task completion, written the way the app writes it.
      await withDb((db) => db.query(
        `insert into public.activity_events (event_type, user_id, summary, detail)
         values ('task_completed', $1, 'Task completed: Read 20 pages', 'priority Low');`,
        [world.studentId],
      ));

      const changes = await withDb(async (db) =>
        (await db.query(
          `select data from pg_logical_slot_peek_binary_changes(
             $1, null, null,
             'proto_version', '1', 'publication_names', 'supabase_realtime');`,
          [slot],
        )).rows);

      // Non-empty means the row genuinely reached the slot. An empty result is
      // the failure this test exists for: wal_level not logical, or the table
      // not in the publication, both of which leave the feed silently dead.
      expect(changes.length).toBeGreaterThan(0);
    } finally {
      await withDb((db) => db.query('select pg_drop_replication_slot($1);', [slot]));
    }
  });

  it('does not emit rows from tables outside the publication', async () => {
    const slot = `orbit_scope_${Date.now()}`;
    await withDb((db) => db.query(`select pg_create_logical_replication_slot($1, 'pgoutput');`, [slot]));

    try {
      // A wellness entry is private data and must never reach a feed subscriber.
      await withDb((db) => db.query(
        `insert into public.wellness_entries (user_id, entry_date, sleep_hours, water_glasses, exercise_minutes, steps)
         values ($1, current_date - 40, 7, 7, 30, 8000);`,
        [world.studentId],
      ));

      const changes = await withDb(async (db) =>
        (await db.query(
          `select data from pg_logical_slot_peek_binary_changes(
             $1, null, null,
             'proto_version', '1', 'publication_names', 'supabase_realtime');`,
          [slot],
        )).rows);

      expect(changes).toHaveLength(0);
    } finally {
      await withDb((db) => db.query('select pg_drop_replication_slot($1);', [slot]));
    }
  });
});

describe('the authorization Realtime re-checks before pushing a row', () => {
  it('lets an aal2 admin read the activity feed', async () => {
    setDataClient(await adminAtAal2());
    const feed = await adminApi.listActivity(10);
    expect(feed.length).toBeGreaterThan(0);
    expect(feed[0]!.summary).toBeTruthy();
  });

  it('shows a student nothing, so a subscribed student would receive nothing', async () => {
    setDataClient(await signedInClient(world.studentEmail, STUDENT_PASSWORD));
    expect(await adminApi.listActivity(10)).toHaveLength(0);
  });

  it('shows an admin at aal1 nothing either', async () => {
    setDataClient(await signedInClient(world.adminEmail, ADMIN_PASSWORD));
    expect(await adminApi.listActivity(10)).toHaveLength(0);
  });

  it('refuses an unauthenticated visitor outright', async () => {
    setDataClient(await anonClient());
    // anon is refused by the table grant rather than filtered by a policy, so
    // this raises instead of returning an empty list. Both are denials; the
    // distinction matters because the UI has to handle a thrown error here.
    await expect(adminApi.listActivity(10)).rejects.toThrow();
  });

  it('confirms the policy is the thing deciding, not the query', async () => {
    // No user_id filter is sent anywhere in listActivity; the scoping is
    // entirely activity_events_select_admin.
    const student = await signedInClient(world.studentEmail, STUDENT_PASSWORD);
    const { data, error } = await student.from('activity_events').select('*');
    expect(error).toBeNull();
    expect(data).toHaveLength(0);
  });
});

describe('the client subscription', () => {
  it('returns an unsubscribe function and never throws, with no Realtime server present', async () => {
    setDataClient(await adminAtAal2());

    const received: ActivityEventsRow[] = [];
    // There is no Realtime endpoint on the local stack, so this cannot connect.
    // What matters is that it degrades to a dead feed rather than taking the
    // admin screen down with it.
    const unsubscribe = adminApi.subscribeActivity((event) => received.push(event));

    expect(typeof unsubscribe).toBe('function');
    await new Promise((r) => setTimeout(r, 1500));
    expect(received).toHaveLength(0);
    expect(() => unsubscribe()).not.toThrow();
  });

  it('subscribes to INSERTs on public.activity_events specifically', async () => {
    const client = await adminAtAal2();
    setDataClient(client);

    const unsubscribe = adminApi.subscribeActivity(() => {});
    const channels = client.getChannels();

    expect(channels.map((c) => c.topic)).toContain('realtime:activity');

    // The binding is what decides which rows arrive; asserting it here means a
    // typo in the table or event name is caught without a live server.
    const bindings = channels[0]!.bindings.postgres_changes ?? [];
    expect(bindings[0]!.filter).toMatchObject({
      event: 'INSERT', schema: 'public', table: 'activity_events',
    });

    unsubscribe();
  });
});
