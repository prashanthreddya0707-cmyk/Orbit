import { Client, Pool } from 'pg';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const CONNECTION =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:55432/orbit_test';

let pool: Pool | null = null;

export function db(): Pool {
  if (!pool) pool = new Pool({ connectionString: CONNECTION, max: 8 });
  return pool;
}

export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

/**
 * Rebuilds the test database from scratch: the Supabase compatibility shim,
 * then every file in supabase/migrations in filename order.
 *
 * This is the point of the whole harness — the suite runs against the actual
 * migration files that ship to the hosted project, so a policy or trigger that
 * only exists in someone's head fails the tests.
 */
export function rebuildSchema(): void {
  execFileSync('bash', [path.join(ROOT, 'scripts/local-db.sh'), 'reset'], {
    stdio: 'pipe',
    env: { ...process.env },
  });
}

/**
 * Runs `fn` inside a transaction impersonating a Supabase request role, with
 * the JWT claims PostgREST would have set.
 *
 * This is how a policy gets exercised for real: auth.uid() and auth.jwt() read
 * the same request.jwt.claims GUC here as they do in production, so
 * `set local role authenticated` genuinely subjects the statement to RLS.
 * Everything is rolled back afterwards, so tests do not leak into each other.
 */
export async function asRole<T>(
  role: 'anon' | 'authenticated' | 'service_role',
  claims: Record<string, unknown> | null,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({ connectionString: CONNECTION });
  await client.connect();
  try {
    await client.query('begin');
    await client.query(`set local role ${role}`);
    await client.query('select set_config($1, $2, true)', [
      'request.jwt.claims',
      claims ? JSON.stringify({ role, ...claims }) : '',
    ]);
    return await fn(client);
  } finally {
    await client.query('rollback').catch(() => {});
    await client.end().catch(() => {});
  }
}

/** A signed-in student session. */
export const asUser = <T>(userId: string, fn: (c: Client) => Promise<T>) =>
  asRole('authenticated', { sub: userId, aal: 'aal1' }, fn);

/**
 * An admin session that has completed TOTP. is_admin_session() requires aal2,
 * so this is what an admin screen looks like after challengeAndVerify().
 */
export const asAdmin = <T>(userId: string, fn: (c: Client) => Promise<T>) =>
  asRole('authenticated', { sub: userId, aal: 'aal2' }, fn);

/** An admin who has signed in with a password but not yet passed the second factor. */
export const asAdminAal1 = <T>(userId: string, fn: (c: Client) => Promise<T>) =>
  asRole('authenticated', { sub: userId, aal: 'aal1' }, fn);

/** A logged-out visitor. */
export const asAnon = <T>(fn: (c: Client) => Promise<T>) => asRole('anon', null, fn);

/**
 * Asserts a write was silently filtered out by RLS.
 *
 * Row Level Security denies in two different ways, and the difference matters
 * when reading these tests. A USING clause that excludes the row makes the
 * statement affect zero rows and raise nothing; a WITH CHECK violation, or a
 * guard trigger, raises 42501. Both are refusals, so the suite asserts whichever
 * one the mechanism under test actually produces rather than assuming an error.
 */
export async function expectNoRowsAffected(p: Promise<{ rowCount: number | null }>): Promise<void> {
  const result = await p;
  if ((result.rowCount ?? 0) !== 0) {
    throw new Error(`expected the statement to affect no rows, but it changed ${result.rowCount}`);
  }
}

/** Asserts a query is refused, and returns the Postgres error for inspection. */
export async function expectDenied(p: Promise<unknown>): Promise<Error & { code?: string }> {
  try {
    await p;
  } catch (err) {
    return err as Error & { code?: string };
  }
  throw new Error('expected the statement to be denied, but it succeeded');
}

/**
 * Creates a user the way production does: insert into auth.users and let the
 * handle_new_user() trigger build the profile. Tests never insert a profile
 * row directly, because that would skip the code path being relied on.
 */
export async function createUser(opts: {
  id: string;
  email: string;
  fullName?: string;
  admin?: boolean;
  blocked?: boolean;
  onboarded?: boolean;
}): Promise<string> {
  const client = db();
  await client.query(
    `insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
     values ($1, $2, $3::jsonb, $4::jsonb)
     on conflict (id) do nothing`,
    [
      opts.id,
      opts.email,
      JSON.stringify({ full_name: opts.fullName ?? 'Test User' }),
      JSON.stringify(opts.admin ? { orbit_role: 'admin' } : {}),
    ],
  );
  if (opts.blocked) {
    await client.query(
      `update public.profiles set is_blocked = true, blocked_at = now() where id = $1`,
      [opts.id],
    );
  }
  if (opts.onboarded !== false) {
    await client.query(`update public.profiles set onboarded_at = now() where id = $1`, [opts.id]);
  }
  return opts.id;
}

/** Removes every user and, by cascade, everything they own. */
export async function truncateAll(): Promise<void> {
  await db().query('delete from auth.users');
  await db().query('delete from public.activity_events');
  await db().query('delete from public.admin_login_attempts');
}

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
