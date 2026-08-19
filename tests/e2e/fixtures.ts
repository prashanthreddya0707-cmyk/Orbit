/**
 * Shared setup for the Playwright journeys.
 *
 * Everything here talks to the same local Supabase-compatible stack the app
 * under test talks to. Accounts are created through real GoTrue and rows through
 * real PostgREST, so a journey that signs in is signing in for real.
 */
import { test as base, expect, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { Client as PgClient } from 'pg';

export const STACK_URL = process.env.ORBIT_STACK_URL ?? 'http://127.0.0.1:54321';
export const DB_URL =
  process.env.ORBIT_STACK_DB_URL ?? 'postgres://postgres@127.0.0.1:55432/orbit_stack';
const JWT_SECRET = process.env.JWT_SECRET ?? 'orbit-local-stack-jwt-secret-value-32b';

export const STUDENT_PASSWORD = 'orbit-e2e-student-password';
export const ADMIN_PASSWORD = 'orbit-e2e-admin-password';

function mint(role: 'anon' | 'service_role'): string {
  const b = (x: string) => Buffer.from(x).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const header = b(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b(JSON.stringify({ role, iat: now, exp: now + 86400 }));
  const signature = createHmac('sha256', JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

export const ANON_KEY = mint('anon');
export const SERVICE_KEY = mint('service_role');

export async function withDb<T>(fn: (db: PgClient) => Promise<T>): Promise<T> {
  const client = new PgClient({ connectionString: DB_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Creates an account through real GoTrue and returns its id. */
export async function createAccount(
  email: string, password: string, fullName: string,
): Promise<string> {
  const response = await fetch(`${STACK_URL}/auth/v1/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: ANON_KEY },
    body: JSON.stringify({ email, password, data: { full_name: fullName } }),
  });
  const body = (await response.json()) as { id?: string; user?: { id: string }; msg?: string };
  const id = body.id ?? body.user?.id;
  if (!id) throw new Error(`signup failed for ${email}: ${JSON.stringify(body)}`);
  return id;
}

export interface E2EWorld {
  studentEmail: string;
  studentId: string;
  adminEmail: string;
  adminId: string;
  disposableEmail: string;
  disposableId: string;
}

/**
 * A fresh world per test file: three accounts and an empty data set.
 *
 * The disposable account exists because §0 forbids using the seeded accounts for
 * anything destructive, and two journeys below block an account and purge one.
 */
export async function makeWorld(): Promise<E2EWorld> {
  // A clean database per journey. Without this, accounts and rows accumulate
  // across runs and Playwright's strict mode starts matching six copies of
  // "Disposable Student" — a test failure caused entirely by leftovers.
  await withDb(async (db) => {
    await db.query(`
      truncate table
        public.activity_events, public.ai_chat_messages, public.ai_reviews,
        public.admin_api_keys, public.admin_login_attempts, public.admin_slash_commands,
        public.goals, public.legal_documents, public.notifications,
        public.parent_accountability_settings, public.parent_alerts,
        public.routine_instances, public.routines, public.session_events,
        public.tasks, public.telegram_links, public.telegram_command_logs,
        public.user_reports, public.wellness_entries, public.wellness_goals
      restart identity cascade;
    `);
    await db.query('delete from auth.users;');
  });

  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const studentEmail = `e2e.student.${stamp}@orbit.test`;
  const adminEmail = `e2e.admin.${stamp}@orbit.test`;
  const disposableEmail = `e2e.disposable.${stamp}@orbit.test`;

  const studentId = await createAccount(studentEmail, STUDENT_PASSWORD, 'Ananya Rao');
  const adminId = await createAccount(adminEmail, ADMIN_PASSWORD, 'Orbit Admin');
  const disposableId = await createAccount(disposableEmail, STUDENT_PASSWORD, 'Disposable Student');

  await withDb(async (db) => {
    await db.query(`update public.profiles set role = 'admin' where id = $1;`, [adminId]);
    await db.query(
      `insert into public.legal_documents (doc_type, version, body, is_published, published_at, published_by)
       values ('terms', 1, 'The current terms of service.', true, now(), $1),
              ('privacy', 1, 'The current privacy policy.', true, now(), $1)
       on conflict do nothing;`,
      [adminId],
    );
    await db.query(
      `insert into public.admin_slash_commands (command, description, is_enabled)
       values ('/today', 'Sends today''s plan', true),
              ('/streak', 'Returns the current streak', false)
       on conflict (command) do nothing;`,
    );
  });

  return { studentEmail, studentId, adminEmail, adminId, disposableEmail, disposableId };
}

/** Marks the student onboarded, skipping guided setup for journeys that are not about it. */
export async function markOnboarded(userId: string): Promise<void> {
  await withDb((db) =>
    db.query('update public.profiles set onboarded_at = now() where id = $1', [userId]));
}

/**
 * Signs in through the real login screen.
 *
 * The screen shows a confirmation step rather than redirecting straight through,
 * so this clicks it — the same two actions a person performs.
 */
export async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('College email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: /go to dashboard/i }).click();
  await page.waitForURL(/\/dashboard/);
}

export const test = base;
export { expect };
