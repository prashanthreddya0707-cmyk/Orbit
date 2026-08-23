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

/** Refills the data tables and signs in as an admin — email and password only. */
export async function asAdmin(): Promise<SeededWorld> {
  world = await reseedData(currentWorld());
  setDataClient(await clientFor(world.adminEmail, ADMIN_PASSWORD));
  return world;
}

/** A signed-out visitor. */
export async function asVisitor(): Promise<void> {
  const { anonClient } = await import('../integration/stack');
  setDataClient(await anonClient());
}
