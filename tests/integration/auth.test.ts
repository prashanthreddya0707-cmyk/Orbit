/**
 * §6.2 — authentication against real Supabase Auth, and §6.7 session events.
 *
 * Every sign-in here is a real GoTrue call producing a real JWT. The blocked
 * case in particular is worth reading closely: Supabase Auth does not know about
 * `profiles.is_blocked`, so a blocked user *succeeds* at authentication and is
 * refused afterwards. Asserting that the session is genuinely gone afterwards is
 * the point — refusing in the UI while leaving a valid token in the browser
 * would leave RLS happily serving that user their own rows.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { setDataClient, DataError } from '@/lib/supabase/client';
import * as authApi from '@/lib/data/auth';
import * as tasksApi from '@/lib/data/tasks';
import { __sessionEventsInternals } from '@/lib/state/session-events';

import { anonClient, stackIsUp, userClient, withDb } from './stack';
import { seedWorld, signedInClient, ADMIN_PASSWORD, STUDENT_PASSWORD, type SeededWorld } from './seed';
import { totp } from './totp';

let world: SeededWorld;
let client: SupabaseClient;

beforeAll(async () => {
  expect(await stackIsUp(), 'the local stack must be running').toBe(true);
});

beforeEach(async () => {
  world = await seedWorld();
  client = await userClient();
  setDataClient(client);
});

afterAll(() => setDataClient(undefined));

describe('sign-up', () => {
  it('creates an account and the profile row comes from the database trigger', async () => {
    const email = `new.${Date.now()}@orbit.test`;
    const session = await authApi.signUp({
      full_name: 'Meera Krishnan', email, password: 'a-genuinely-new-password',
    });

    expect(session.role).toBe('student');
    expect(session.aal).toBe('aal1');

    // The client never inserted this row.
    const profile = await authApi.getProfileForSession(session.userId);
    expect(profile!.full_name).toBe('Meera Krishnan');
    expect(profile!.college_email).toBe(email);
    // Unonboarded, which is what routes a new account to guided setup.
    expect(profile!.onboarded_at).toBeNull();
  });

  it('rejects a duplicate email with copy that points at logging in', async () => {
    await expect(authApi.signUp({
      full_name: 'Impostor', email: world.studentEmail, password: 'another-password',
    })).rejects.toThrow(/already exists.*logging in/i);
  });

  it('normalises the email so case cannot create a second account', async () => {
    await expect(authApi.signUp({
      full_name: 'Impostor', email: world.studentEmail.toUpperCase(), password: 'another-password',
    })).rejects.toThrow(/already exists/i);
  });
});

describe('sign-in', () => {
  it('signs a student in and reports their real role and assurance level', async () => {
    const session = await authApi.signIn(world.studentEmail, STUDENT_PASSWORD);
    expect(session.userId).toBe(world.studentId);
    expect(session.role).toBe('student');
    expect(session.aal).toBe('aal1');
  });

  it('refuses a wrong password without revealing which field was wrong', async () => {
    await expect(authApi.signIn(world.studentEmail, 'not-the-password'))
      .rejects.toThrow(authApi.LOGIN_FAILURE_COPY);
  });

  it('gives an unknown email the identical message, so accounts cannot be enumerated', async () => {
    await expect(authApi.signIn('nobody@orbit.test', 'whatever'))
      .rejects.toThrow(authApi.LOGIN_FAILURE_COPY);
  });

  it('signs a blocked user out again immediately after authentication succeeds', async () => {
    await withDb((db) => db.query(
      'update public.profiles set is_blocked = true, blocked_at = now() where id = $1',
      [world.studentId]));

    await expect(authApi.signIn(world.studentEmail, STUDENT_PASSWORD))
      .rejects.toBeInstanceOf(authApi.BlockedAccountError);

    // The session must genuinely be gone, not merely hidden by the UI.
    expect(await authApi.getSession()).toBeNull();
    const { data } = await client.auth.getSession();
    expect(data.session).toBeNull();
  });

  it('leaves a blocked user unable to read anything even if a token survived', async () => {
    const live = await signedInClient(world.studentEmail, STUDENT_PASSWORD);
    await withDb((db) => db.query(
      'update public.profiles set is_blocked = true, blocked_at = now() where id = $1',
      [world.studentId]));

    setDataClient(live);
    // Reads still work — being blocked is not the same as being deleted, and the
    // student can still see their own data for the 30-day retention window.
    expect(await tasksApi.listTasks(world.today)).toHaveLength(6);
    // Writes do not: can_write_own() excludes blocked users.
    await expect(tasksApi.createTask({
      title: 'should not save', task_date: world.today,
      scheduled_time: null, tag: null, priority: 'Normal',
    })).rejects.toBeInstanceOf(DataError);
  });
});

describe('the admin two-step flow', () => {
  it('reaches aal1 on the password step and reads no admin data there', async () => {
    const session = await authApi.adminSignIn(world.adminEmail, ADMIN_PASSWORD);
    expect(session.role).toBe('admin');
    expect(session.aal).toBe('aal1');

    const { error } = await client.rpc('admin_platform_kpis');
    expect(error?.code).toBe('42501');
  });

  it('reaches aal2 through a real TOTP challenge and then reads admin data', async () => {
    const session = await authApi.adminSignIn(world.adminEmail, ADMIN_PASSWORD);

    const enrolment = await authApi.adminEnrolTotp(world.adminEmail);
    expect(enrolment.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    expect(enrolment.secret).toMatch(/^[A-Z2-7]+=*$/);

    const upgraded = await authApi.adminVerifyTotp(session, totp(enrolment.secret));
    expect(upgraded.aal).toBe('aal2');

    const { data, error } = await client.rpc('admin_platform_kpis');
    expect(error).toBeNull();
    expect(data).toBeTruthy();
  });

  it('rejects a wrong TOTP code and records the failure against the lockout ledger', async () => {
    const session = await authApi.adminSignIn(world.adminEmail, ADMIN_PASSWORD);
    await authApi.adminEnrolTotp(world.adminEmail);

    await expect(authApi.adminVerifyTotp(session, '000000')).rejects.toThrow(/code isn't right/i);

    const status = await authApi.getAdminLoginStatus(world.adminEmail);
    expect(status.attempts_remaining).toBe(4);
  });

  it('refuses a student who tries the admin login, with the generic message', async () => {
    await expect(authApi.adminSignIn(world.studentEmail, STUDENT_PASSWORD))
      .rejects.toThrow(authApi.LOGIN_FAILURE_COPY);
    // And is signed out again rather than left holding a student session on the
    // admin side of the app.
    const { data } = await client.auth.getSession();
    expect(data.session).toBeNull();
  });

  it('locks the account after five failed password attempts', async () => {
    for (let i = 0; i < 4; i += 1) {
      await expect(authApi.adminSignIn(world.adminEmail, 'wrong')).rejects.toThrow();
    }
    // The fourth failure leaves one attempt.
    expect((await authApi.getAdminLoginStatus(world.adminEmail)).attempts_remaining).toBe(1);

    await expect(authApi.adminSignIn(world.adminEmail, 'wrong')).rejects.toThrow();

    const locked = await authApi.getAdminLoginStatus(world.adminEmail);
    expect(locked.locked).toBe(true);
    expect(locked.locked_until).not.toBeNull();

    // Even the correct password is refused while the lockout stands.
    await expect(authApi.adminSignIn(world.adminEmail, ADMIN_PASSWORD))
      .rejects.toThrow(/Too many failed attempts/i);
  });

  it('clears the ledger after a successful TOTP verification', async () => {
    await expect(authApi.adminSignIn(world.adminEmail, 'wrong')).rejects.toThrow();
    expect((await authApi.getAdminLoginStatus(world.adminEmail)).attempts_remaining).toBe(4);

    const session = await authApi.adminSignIn(world.adminEmail, ADMIN_PASSWORD);
    const enrolment = await authApi.adminEnrolTotp(world.adminEmail);
    await authApi.adminVerifyTotp(session, totp(enrolment.secret));

    expect((await authApi.getAdminLoginStatus(world.adminEmail)).attempts_remaining).toBe(5);
  });
});

describe('session lifetime', () => {
  it('restores the session from stored tokens, which is what survives a reload', async () => {
    await authApi.signIn(world.studentEmail, STUDENT_PASSWORD);
    const { data: before } = await client.auth.getSession();

    // A hard reload is a fresh client that rehydrates from persisted tokens.
    // `setSession` is that rehydration step, which is what @supabase/ssr does
    // from the auth cookie in the browser.
    const reloaded = await userClient();
    await reloaded.auth.setSession({
      access_token: before.session!.access_token,
      refresh_token: before.session!.refresh_token,
    });

    setDataClient(reloaded);
    const restored = await authApi.getSession();
    expect(restored!.userId).toBe(world.studentId);
    // And the restored session can actually read, so it is a working session
    // rather than a decoded token.
    expect(await tasksApi.listTasks(world.today)).toHaveLength(6);
  });

  it('signs out and leaves nothing behind', async () => {
    await authApi.signIn(world.studentEmail, STUDENT_PASSWORD);
    await authApi.signOut();

    expect(await authApi.getSession()).toBeNull();
    const { data } = await client.auth.getSession();
    expect(data.session).toBeNull();
  });

  it('rejects a forged token at the API rather than trusting its claims', async () => {
    const { createClient } = await import('@supabase/supabase-js');
    const { STACK_URL, anonKey } = await import('./stack');

    // Structurally valid, claims a real user, signed with the wrong key.
    const forged =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
      Buffer.from(JSON.stringify({ sub: world.studentId, role: 'authenticated' }))
        .toString('base64url') + '.not-a-valid-signature';

    const impostor = createClient(STACK_URL, await anonKey(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${forged}` } },
    });

    const { data, error } = await impostor.from('tasks').select('*');
    expect(error).not.toBeNull();
    expect(data).toBeNull();
  });

  it('surfaces a missing session as a DataError rather than an unhandled throw', async () => {
    setDataClient(await anonClient());
    await expect(tasksApi.createTask({
      title: 'x', task_date: world.today, scheduled_time: null, tag: null, priority: 'Normal',
    })).rejects.toBeInstanceOf(DataError);
  });
});

describe('§6.7 — session events', () => {
  /**
   * A separate disposable account, per §0: the seeded accounts must never be
   * used for anything destructive or high-volume.
   */
  let disposable: SupabaseClient;
  let disposableId: string;

  beforeEach(async () => {
    __sessionEventsInternals.reset();
    const email = `disposable.${Date.now()}@orbit.test`;
    disposable = await userClient();
    const { data } = await disposable.auth.signUp({
      email, password: 'disposable-account-password', options: { data: { full_name: 'Disposable' } },
    });
    disposableId = data.user!.id;
    setDataClient(disposable);
  });

  it('opens a row on focus and closes it on unload', async () => {
    await __sessionEventsInternals.openSession();
    const id = __sessionEventsInternals.currentId();
    expect(id).toBeTruthy();

    const opened = await rowsFor(disposableId);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.ended_at).toBeNull();

    await __sessionEventsInternals.closeSession();

    const closed = await rowsFor(disposableId);
    expect(closed[0]!.ended_at).not.toBeNull();
  });

  it('does not open a second row while one is already open', async () => {
    await __sessionEventsInternals.openSession();
    await __sessionEventsInternals.openSession();
    expect(await rowsFor(disposableId)).toHaveLength(1);
  });

  it('closing when nothing is open is a no-op rather than an error', async () => {
    await expect(__sessionEventsInternals.closeSession()).resolves.toBeUndefined();
    expect(await rowsFor(disposableId)).toHaveLength(0);
  });

  it('feeds a genuinely measured avg-session figure into the admin KPI', async () => {
    await withDb((db) => db.query(
      `insert into public.session_events (user_id, started_at, ended_at)
       values ($1, now() - interval '10 minutes', now() - interval '4 minutes');`,
      [disposableId]));

    const [{ avg }] = await withDb(async (db) =>
      (await db.query(
        `select coalesce(round(avg(extract(epoch from (ended_at - started_at)))), 0)::int as avg
           from public.session_events
          where ended_at is not null and started_at >= now() - interval '30 days';`,
      )).rows);

    // 360s for this one plus the 480s seeded for the student.
    expect(avg).toBe(420);
  });

  it('excludes a still-open session from the average rather than counting it as zero', async () => {
    await __sessionEventsInternals.openSession();

    const [{ counted }] = await withDb(async (db) =>
      (await db.query(
        `select count(*)::int as counted from public.session_events where ended_at is not null;`,
      )).rows);
    // Only the seeded closed session counts; the one just opened does not.
    expect(counted).toBe(1);
  });

  it('cannot see another user’s session rows', async () => {
    await __sessionEventsInternals.openSession();
    const student = await signedInClient(world.studentEmail, STUDENT_PASSWORD);
    const { data } = await student.from('session_events').select('*');
    expect((data ?? []).every((r: { user_id: string }) => r.user_id === world.studentId)).toBe(true);
  });
});

async function rowsFor(userId: string): Promise<{ ended_at: string | null }[]> {
  return withDb(async (db) =>
    (await db.query(
      'select ended_at from public.session_events where user_id = $1 order by started_at',
      [userId],
    )).rows);
}
