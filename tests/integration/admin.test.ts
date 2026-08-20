/**
 * §6.1 (admin half) and §6.6 — the admin surface at a genuine aal2 session.
 *
 * The admin tests are split out because reaching aal2 means completing a real
 * TOTP enrolment and challenge against GoTrue for each run. Nothing is faked:
 * the code is computed from the secret GoTrue issued, and GoTrue verifies it.
 * That is what makes "aal1 sees nothing, aal2 sees everything" a real result
 * rather than an assertion about a flag the test set itself.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { setDataClient } from '@/lib/supabase/client';
import * as adminApi from '@/lib/data/admin';
import * as legalApi from '@/lib/data/legal';

import { anonClient, stackIsUp, withDb } from './stack';
import { seedWorld, signedInClient, ADMIN_PASSWORD, STUDENT_PASSWORD, type SeededWorld } from './seed';
import { totp } from './totp';

let world: SeededWorld;
let admin: SupabaseClient;

async function adminAtAal2(): Promise<SupabaseClient> {
  const client = await signedInClient(world.adminEmail, ADMIN_PASSWORD);

  const { data: enrol, error: enrolError } = await client.auth.mfa.enroll({
    factorType: 'totp', friendlyName: `test-${Date.now()}`,
  });
  if (enrolError || !enrol) throw new Error(`enrol failed: ${enrolError?.message}`);

  const { error: verifyError } = await client.auth.mfa.challengeAndVerify({
    factorId: enrol.id, code: totp(enrol.totp.secret),
  });
  if (verifyError) throw new Error(`verify failed: ${verifyError.message}`);

  return client;
}

beforeAll(async () => {
  expect(await stackIsUp(), 'the local stack must be running').toBe(true);
});

beforeEach(async () => {
  world = await seedWorld();
  admin = await adminAtAal2();
  setDataClient(admin);
});

afterAll(() => setDataClient(undefined));

describe('the assurance level is real, not a UI flag', () => {
  it('reports aal2 after the TOTP challenge', async () => {
    const { data } = await admin.auth.mfa.getAuthenticatorAssuranceLevel();
    expect(data?.currentLevel).toBe('aal2');
  });

  it('the JWT itself carries the aal2 claim RLS reads', async () => {
    const { data } = await admin.auth.getSession();
    const payload = JSON.parse(
      Buffer.from(data.session!.access_token.split('.')[1]!, 'base64url').toString(),
    );
    expect(payload.aal).toBe('aal2');
  });

  it('enrolment returns a well-formed otpauth:// URI and a QR to render', async () => {
    const { data, error } = await admin.auth.mfa.enroll({
      factorType: 'totp', friendlyName: `uri-check-${Date.now()}`,
    });
    expect(error).toBeNull();

    const uri = new URL(data!.totp.uri);
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.host).toBe('totp');
    expect(uri.searchParams.get('secret')).toBe(data!.totp.secret);
    expect(uri.searchParams.get('issuer')).toBeTruthy();
    // Base32, so an authenticator app can actually consume it.
    expect(data!.totp.secret).toMatch(/^[A-Z2-7]+=*$/);
    // Phase 2 drew a placeholder; this is a real image from the server.
    expect(data!.totp.qr_code).toMatch(/^data:image\/svg\+xml|^<svg/);
  });
});

describe('platform KPIs', () => {
  it('returns real counts drawn from the seeded data', async () => {
    const kpis = await adminApi.getPlatformKpis();
    expect(kpis.registered_users).toBe(2);        // two students; the admin is not one
    expect(kpis.onboarded_users).toBe(2);
    expect(kpis.blocked_users).toBe(0);
    expect(kpis.flagged_users).toBe(1);           // one pending user report
    // Asserted against the table rather than a literal: signup and admin
    // actions write their own activity events, so the total is not just the
    // rows the seed inserts.
    const [{ count }] = await withDb(async (db) =>
      (await db.query(
        `select count(*)::int from public.activity_events
          where created_at >= date_trunc('day', now());`,
      )).rows);
    expect(kpis.interactions_today).toBe(count);
    expect(kpis.ai_requests_today).toBe(1);
  });

  it('reports a measured average session length rather than a placeholder', async () => {
    // One closed 8-minute session was seeded.
    expect((await adminApi.getPlatformKpis()).avg_session_seconds).toBe(480);
  });
});

describe('user management', () => {
  it('searches users by name and by email', async () => {
    expect(await adminApi.searchUsers('Ananya')).toHaveLength(1);
    expect(await adminApi.searchUsers(world.otherEmail)).toHaveLength(1);
    expect(await adminApi.searchUsers('')).toHaveLength(3);
  });

  it('derives the status chip from the real row', async () => {
    const [flagged] = await adminApi.searchUsers('Rohit');
    expect(adminApi.userStatus(flagged!)).toBe('Flagged');
    expect(flagged!.open_reports).toBe(1);
  });

  it('blocks and unblocks a user, and the blocked user can no longer read their own rows', async () => {
    const blocked = await adminApi.setUserBlocked(world.otherId, true);
    expect(blocked.is_blocked).toBe(true);
    expect(adminApi.userStatus(blocked)).toBe('Blocked');

    // The block is enforced by RLS, not only by the login screen: a session that
    // was already open loses write access immediately.
    const victim = await signedInClient(world.otherEmail, STUDENT_PASSWORD);
    const { data } = await victim.from('goals')
      .insert({ user_id: world.otherId, kind: 'short_term', description: 'x', status: 'active' })
      .select();
    expect(data ?? []).toHaveLength(0);

    const unblocked = await adminApi.setUserBlocked(world.otherId, false);
    expect(unblocked.is_blocked).toBe(false);
  });

  it('records the block in the activity feed', async () => {
    await adminApi.setUserBlocked(world.otherId, true);
    const feed = await adminApi.listActivity(10);
    expect(feed.some((e) => e.event_type === 'user_blocked')).toBe(true);
  });
});

describe('API keys', () => {
  it('lists keys through the redacted view, with no ciphertext column present', async () => {
    const keys = await adminApi.listApiKeys();
    expect(keys).toHaveLength(2);
    expect(keys.map((k) => k.last_four).sort()).toEqual(['4f2a', '9c71']);
    for (const key of keys) {
      expect(Object.keys(key)).not.toContain('encrypted_key');
    }
  });

  it('cannot reach the raw table even at aal2', async () => {
    const { data, error } = await admin.from('admin_api_keys').select('encrypted_key');
    expect(error ?? (data ?? []).length === 0).toBeTruthy();
    expect(data ?? []).toHaveLength(0);
  });

  it('revokes a key through the RPC, leaving the row as an audit trail', async () => {
    // Phase 1 revoked every client grant on admin_api_keys and shipped no
    // revoke function, so the §2 map's UPDATE path did not exist and the UI's
    // Remove action had nothing behind it. Phase 4 added revoke_api_key(uuid),
    // gated on is_admin_session(). The table grant is still revoked — the test
    // below this one proves it.
    const [key] = await adminApi.listApiKeys();
    await adminApi.removeApiKey(key!.id);

    const after = await adminApi.listApiKeys();
    expect(after).toHaveLength(2);
    expect(after.find((k) => k.id === key!.id)!.status).toBe('revoked');
  });

  it('confirms the table genuinely has no client write path, at any assurance level', async () => {
    const [key] = await adminApi.listApiKeys();
    const { data, error } = await admin.from('admin_api_keys')
      .update({ status: 'revoked' }).eq('id', key!.id).select();
    expect(error ?? (data ?? []).length === 0).toBeTruthy();
    expect(data ?? []).toHaveLength(0);
  });
});

describe('slash commands', () => {
  it('lists commands with derived usage counts', async () => {
    const commands = await adminApi.listSlashCommands();
    expect(commands).toHaveLength(6);
    expect(commands[0]!.command).toBe('/done');
    // Usage is derived from telegram_command_logs, which is empty here.
    expect(commands.every((c) => c.usage_count === 0)).toBe(true);
    // Every row carries the table id the edit and delete actions need.
    expect(commands.every((c) => /^[0-9a-f-]{36}$/.test(c.id))).toBe(true);
  });

  it('reflects real usage once commands have been logged', async () => {
    await withDb((db) => db.query(
      `insert into public.telegram_command_logs (telegram_user_id, command, status)
       values ('58120931', '/today', 'ok'), ('58120931', '/today', 'ok');`));

    const today = (await adminApi.listSlashCommands()).find((c) => c.command === '/today')!;
    expect(today.usage_count).toBe(2);
  });

  it('toggles, creates and deletes a command', async () => {
    const streak = (await adminApi.listSlashCommands()).find((c) => c.command === '/streak')!;
    expect(streak.is_enabled).toBe(false);

    const toggled = await adminApi.upsertSlashCommand({
      id: streak.id, command: streak.command, description: streak.description, is_enabled: true,
    });
    expect(toggled.is_enabled).toBe(true);

    const created = await adminApi.upsertSlashCommand({
      command: '/focus', description: 'Starts a focus timer', is_enabled: true,
    });
    expect(await adminApi.listSlashCommands()).toHaveLength(7);

    await adminApi.deleteSlashCommand(created.id);
    expect(await adminApi.listSlashCommands()).toHaveLength(6);
  });
});

describe('legal documents', () => {
  it('sees the full version history, unlike a student', async () => {
    await withDb((db) => db.query(
      `insert into public.legal_documents (doc_type, version, body, is_published)
       values ('terms', 3, 'the previous terms', false);`));

    const versions = await legalApi.listVersions('terms');
    expect(versions.map((v) => v.version)).toEqual([4, 3]);
  });

  it('publishes a new version and archives the previous one in one transaction', async () => {
    const published = await legalApi.publishDocument('terms', 'The rewritten terms of service.');
    expect(published.version).toBe(5);
    expect(published.is_published).toBe(true);

    const versions = await legalApi.listVersions('terms');
    expect(versions.filter((v) => v.is_published)).toHaveLength(1);
    expect(versions.find((v) => v.version === 4)!.is_published).toBe(false);
  });

  it('the newly published version is what a signed-out visitor sees', async () => {
    await legalApi.publishDocument('terms', 'The rewritten terms of service.');

    setDataClient(await anonClient());
    const visible = await legalApi.getPublishedDocument('terms');
    expect(visible!.version).toBe(5);
    expect(visible!.body).toBe('The rewritten terms of service.');
  });
});

describe('§6.6 — the analytics RPC', () => {
  it('returns one row per day across the requested window, gaps included', async () => {
    const series = await adminApi.getAnalytics();
    expect(series.labels).toHaveLength(7);
    expect(series.interactions).toHaveLength(7);
    expect(series.aiRequests).toHaveLength(7);
    expect(series.registered).toHaveLength(7);
    expect(series.activeDaily).toHaveLength(7);
  });

  it('counts today’s seeded activity, and agrees with the KPI card beside it', async () => {
    const series = await adminApi.getAnalytics();
    const kpis = await adminApi.getPlatformKpis();

    expect(series.interactions.at(-1)).toBe(kpis.interactions_today);
    expect(series.aiRequests.at(-1)).toBe(kpis.ai_requests_today);
    expect(series.activeDaily.at(-1)).toBe(kpis.active_today);
    expect(series.registered.at(-1)).toBe(kpis.registered_users);
  });

  it('plots a day with no activity as a real zero rather than omitting it', async () => {
    const series = await adminApi.getAnalytics();
    // Only today has seeded events, so every earlier day is a genuine zero.
    expect(series.interactions.slice(0, -1).every((n) => n === 0)).toBe(true);
  });

  it('reports registered users as a cumulative, non-decreasing total', async () => {
    const { registered } = await adminApi.getAnalytics();
    for (let i = 1; i < registered.length; i += 1) {
      expect(registered[i]!).toBeGreaterThanOrEqual(registered[i - 1]!);
    }
  });

  it('is refused to an unauthenticated caller by the grant', async () => {
    const { error } = await (await anonClient())
      .rpc('admin_engagement_timeseries', { p_start_date: world.today, p_end_date: world.today });
    expect(error?.code).toBe('42501');
  });

  it('is refused to a student', async () => {
    const student = await signedInClient(world.studentEmail, STUDENT_PASSWORD);
    const { error } = await student
      .rpc('admin_engagement_timeseries', { p_start_date: world.today, p_end_date: world.today });
    expect(error?.code).toBe('42501');
    expect(error?.message).toMatch(/admin privileges required/);
  });

  it('is refused to an admin who has only completed the password step', async () => {
    const aal1 = await signedInClient(world.adminEmail, ADMIN_PASSWORD);
    const { error } = await aal1
      .rpc('admin_engagement_timeseries', { p_start_date: world.today, p_end_date: world.today });
    expect(error?.code).toBe('42501');
  });

  it('rejects a reversed range, an oversized range and a null bound', async () => {
    const cases = [
      { p_start_date: world.today, p_end_date: '2020-01-01' },
      { p_start_date: '2020-01-01', p_end_date: world.today },
      { p_start_date: null, p_end_date: world.today },
    ];
    for (const args of cases) {
      const { error } = await admin.rpc('admin_engagement_timeseries', args);
      expect(error?.code).toBe('22023');
    }
  });
});
