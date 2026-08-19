/**
 * The shared world for the jsdom screen suites.
 *
 * Phase 2's UI tests read from an in-memory fixture store. Phase 3 deleted it,
 * so they now render the same screens against the local Supabase-compatible
 * stack — real HTTP, real RLS, real Postgres — with the same seeded content the
 * fixture store held. That means the existing assertions did not have to be
 * weakened to survive the swap: the rows simply moved from a JavaScript object
 * into a database.
 *
 * Accounts are created once per file and only the data tables are refilled
 * between tests, because recreating auth users is by far the slowest part and
 * nothing on screen depends on the ids changing.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { setDataClient } from '@/lib/supabase/client';
import { stackIsUp } from '../integration/stack';
import {
  reseedData, seedWorld, signedInClient, ADMIN_PASSWORD, STUDENT_PASSWORD,
  type SeededWorld,
} from '../integration/seed';
import { totp } from '../integration/totp';

let world: SeededWorld | undefined;

/**
 * One client per role, reused for the whole file.
 *
 * Building a fresh client per test creates several GoTrue instances sharing one
 * storage key, which race on token refresh and make the suite intermittently
 * flaky — the screens are fine, the harness was not. Signing in once per role
 * also matches how a session behaves in the app.
 */
const clients = new Map<string, SupabaseClient>();

async function clientFor(email: string, password: string): Promise<SupabaseClient> {
  const existing = clients.get(email);
  if (existing) return existing;
  const created = await signedInClient(email, password);
  clients.set(email, created);
  return created;
}

export function currentWorld(): SeededWorld {
  if (!world) throw new Error('call setUpWorld() in beforeAll first');
  return world;
}

/** Creates the accounts and seeds the data once. Call from `beforeAll`. */
export async function setUpWorld(): Promise<SeededWorld> {
  adminTotpSecret = undefined;
  clients.clear();
  if (!(await stackIsUp())) {
    throw new Error(
      'The local Supabase-compatible stack is not running. Start it with:\n' +
        '  bash scripts/local-stack.sh up',
    );
  }
  world = await seedWorld();
  return world;
}

/** Refills the data tables and signs in as the student. Call from `beforeEach`. */
export async function asStudent(): Promise<SeededWorld> {
  world = await reseedData(currentWorld());
  setDataClient(await clientFor(world.studentEmail, STUDENT_PASSWORD));
  return world;
}

/** Same, signed in as the second student — used for cross-user denial tests. */
export async function asOtherStudent(): Promise<SeededWorld> {
  const w = currentWorld();
  setDataClient(await clientFor(w.otherEmail, STUDENT_PASSWORD));
  return w;
}

/**
 * The admin's TOTP secret, enrolled once per file.
 *
 * GoTrue refuses to enrol a *second* factor below aal2, so re-enrolling on every
 * test fails as soon as the first one has verified. Keeping the secret and
 * re-challenging with it is also closer to what actually happens: an admin
 * enrols once and then completes the challenge at each sign-in.
 */
let adminTotpSecret: string | undefined;

/** Refills the data tables and signs in as an admin with a genuine aal2 session. */
export async function asAdmin(): Promise<SeededWorld> {
  world = await reseedData(currentWorld());

  const client = await clientFor(world.adminEmail, ADMIN_PASSWORD);

  const { data: factors } = await client.auth.mfa.listFactors();
  const verified = factors?.totp?.find((f) => f.status === 'verified');

  if (verified && adminTotpSecret) {
    const { data: level } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
    if (level?.currentLevel !== 'aal2') {
      const { error } = await client.auth.mfa.challengeAndVerify({
        factorId: verified.id, code: totp(adminTotpSecret),
      });
      if (error) throw new Error(`challenge failed: ${error.message}`);
    }
  } else {
    const { data: enrol, error } = await client.auth.mfa.enroll({
      factorType: 'totp', friendlyName: `ui-${Date.now()}`,
    });
    if (error || !enrol) throw new Error(`enrol failed: ${error?.message}`);
    adminTotpSecret = enrol.totp.secret;

    const { error: verifyError } = await client.auth.mfa.challengeAndVerify({
      factorId: enrol.id, code: totp(adminTotpSecret),
    });
    if (verifyError) throw new Error(`verify failed: ${verifyError.message}`);
  }

  setDataClient(client);
  return world;
}

/** An admin who has only completed the password step. */
export async function asAdminAal1(): Promise<SeededWorld> {
  world = await reseedData(currentWorld());
  // A deliberately fresh sign-in: this session must be aal1, and reusing the
  // cached admin client would hand back one that has already reached aal2.
  setDataClient(await signedInClient(world.adminEmail, ADMIN_PASSWORD));
  return world;
}

/**
 * A brand-new admin account with no MFA factor, for tests about enrolment
 * itself.
 *
 * Needed because GoTrue refuses to enrol a *second* factor below aal2, so once
 * any test has verified one, the "set up two-factor" path is legitimately no
 * longer available on that account.
 */
export async function asFreshAdmin(): Promise<{ email: string; password: string }> {
  const { userClient, withDb } = await import('../integration/stack');
  const email = `fresh.admin.${Date.now()}@orbit.test`;

  const client = await userClient();
  const { data, error } = await client.auth.signUp({
    email, password: ADMIN_PASSWORD, options: { data: { full_name: 'Fresh Admin' } },
  });
  if (error || !data.user) throw new Error(`could not create ${email}: ${error?.message}`);

  await withDb((db) =>
    db.query(`update public.profiles set role = 'admin' where id = $1;`, [data.user!.id]));

  setDataClient(client);
  return { email, password: ADMIN_PASSWORD };
}

/** A signed-out visitor. */
export async function asVisitor(): Promise<void> {
  const { anonClient } = await import('../integration/stack');
  setDataClient(await anonClient());
}
