import { createClient, type SupabaseClient } from './deps.ts';
import { PublicError, requireEnv } from './http.ts';

/**
 * Service-role client. Bypasses RLS entirely, so every function that uses it
 * is responsible for its own authorisation checks — that is the trade being
 * made each time this is called.
 */
export function serviceClient(): SupabaseClient {
  return createClient(requireEnv('SUPABASE_URL'), requireEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export type Caller = { userId: string; isAdmin: boolean; isBlocked: boolean };

/**
 * Resolves the end user behind an Authorization: Bearer <access token> header.
 *
 * A blocked account is rejected here as well as by RLS. RLS already stops the
 * writes, but these functions run as the service role, so without this check
 * the database's protection would not apply to them at all.
 */
export async function requireUser(req: Request, admin: SupabaseClient): Promise<Caller> {
  const header = req.headers.get('Authorization') ?? '';
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    throw new PublicError(401, 'unauthenticated', 'A valid session is required.');
  }

  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) {
    throw new PublicError(401, 'unauthenticated', 'A valid session is required.');
  }

  const { data: profile } = await admin
    .from('profiles')
    .select('role, is_blocked')
    .eq('id', data.user.id)
    .maybeSingle();

  if (profile?.is_blocked) {
    throw new PublicError(403, 'account_blocked', 'This account has been blocked.');
  }

  return {
    userId: data.user.id,
    isAdmin: profile?.role === 'admin',
    isBlocked: Boolean(profile?.is_blocked),
  };
}

/**
 * Authenticates a scheduled invocation. pg_cron presents a shared secret rather
 * than a user JWT, because there is no user behind a nightly job.
 */
export function requireCronSecret(req: Request): void {
  const presented = req.headers.get('x-orbit-cron-secret') ?? '';
  const expected = requireEnv('ORBIT_CRON_SECRET');
  if (!presented || !timingSafeEqualLocal(presented, expected)) {
    throw new PublicError(401, 'unauthenticated', 'This endpoint is not publicly callable.');
  }
}

function timingSafeEqualLocal(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}

/** Appends a row to the admin live feed. Never allowed to fail the caller. */
export async function logActivity(
  admin: SupabaseClient,
  event: { event_type: string; user_id?: string | null; summary: string; detail?: string | null },
): Promise<void> {
  const { error } = await admin.from('activity_events').insert(event);
  if (error) console.error('activity_events insert failed:', error.message);
}
