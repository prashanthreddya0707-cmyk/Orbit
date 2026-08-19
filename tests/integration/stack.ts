/**
 * The integration suite's connection to the local Supabase-compatible stack.
 *
 * See scripts/local-stack.sh for what the stack is and why it exists. The short
 * version: real GoTrue, real PostgREST, real Postgres with the project's own
 * migrations. Nothing in this file mocks, stubs or intercepts anything — it
 * builds an ordinary `@supabase/supabase-js` client pointed at a real URL, and
 * mints the two keys a hosted project would have issued.
 */
import { createHmac } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client as PgClient } from 'pg';

export const STACK_URL = process.env.ORBIT_STACK_URL ?? 'http://127.0.0.1:54321';
export const STACK_DB_URL =
  process.env.ORBIT_STACK_DB_URL ?? 'postgres://postgres@127.0.0.1:55432/orbit_stack';
const JWT_SECRET =
  process.env.ORBIT_STACK_JWT_SECRET ?? 'orbit-local-stack-jwt-secret-value-32b';

/**
 * A hosted project's anon and service_role "API keys" are just JWTs carrying a
 * `role` claim, signed with the project's JWT secret. These are the same thing
 * for the local stack — which is why PostgREST accepts them without any special
 * casing anywhere.
 *
 * Signed with node:crypto rather than a JWT library on purpose. These suites run
 * under both the node and jsdom environments, and a library that encodes its
 * payload with the ambient TextEncoder produces a jsdom-realm Uint8Array that
 * its own `instanceof` check then rejects. HS256 is an HMAC over two base64url
 * segments; doing it directly sidesteps the realm entirely.
 */
function b64url(input: string | Buffer): string {
  return Buffer.from(input as never).toString('base64url');
}

async function roleKey(role: 'anon' | 'service_role'): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ role, iat: now, exp: now + 7200 }));
  const signature = createHmac('sha256', JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

let anonKeyCache: string | undefined;
let serviceKeyCache: string | undefined;

export async function anonKey(): Promise<string> {
  anonKeyCache ??= await roleKey('anon');
  return anonKeyCache;
}

export async function serviceKey(): Promise<string> {
  serviceKeyCache ??= await roleKey('service_role');
  return serviceKeyCache;
}

/** A signed-out client. Every request goes out as `anon`. */
export async function anonClient(): Promise<SupabaseClient> {
  return createClient(STACK_URL, await anonKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/**
 * A client that bypasses RLS, used only to arrange fixtures and to assert on
 * rows a test is checking are *not* visible to somebody. Never used as the
 * subject of a test: the thing being tested is always what an ordinary user's
 * client can see.
 */
export async function serviceClient(): Promise<SupabaseClient> {
  const key = await serviceKey();
  return createClient(STACK_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${key}` } },
  });
}

/** A fresh signed-out client that a test can sign in, giving it a real session. */
export async function userClient(): Promise<SupabaseClient> {
  return createClient(STACK_URL, await anonKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** Direct SQL, for arranging state and for assertions RLS would otherwise hide. */
export async function withDb<T>(fn: (client: PgClient) => Promise<T>): Promise<T> {
  const client = new PgClient({ connectionString: STACK_DB_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** True when the stack is reachable, so suites can skip with a clear message. */
export async function stackIsUp(): Promise<boolean> {
  try {
    const response = await fetch(`${STACK_URL}/auth/v1/settings`, {
      signal: AbortSignal.timeout(2000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
