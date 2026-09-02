import type { ProfilesRow } from '@/lib/types/database';
import { DataError, supabase, unwrapMaybe } from '@/lib/supabase/client';

/**
 * Authentication — real Supabase Auth (Phase 3).
 *
 * The superadmin flow is email + password only — no second factor. Every
 * admin-only row is gated by `is_admin_session()`, which now checks nothing
 * beyond `profiles.role = 'admin'`, so a signed-in admin reads admin data
 * immediately after `signInWithPassword` succeeds.
 *
 * Nothing here creates a profiles row. `handle_new_user()` does that on the
 * `auth.users` insert, inside the same transaction, which is why a client-side
 * insert would both race it and be rejected.
 */

export interface Session {
  userId: string;
  email: string;
  role: 'student' | 'admin';
}

/** The failure copy must not reveal which field was wrong. */
export const LOGIN_FAILURE_COPY = "That email and password don't match. Check both and try again.";
export const BLOCKED_COPY =
  'Your account has been blocked. Contact support if you think this is a mistake — your data is retained for 30 days.';

export class BlockedAccountError extends Error {
  constructor() {
    super(BLOCKED_COPY);
    this.name = 'BlockedAccountError';
  }
}

async function sessionFor(userId: string, email: string): Promise<Session> {
  const profile = await getProfileForSession(userId);
  return {
    userId,
    email,
    role: profile?.role === 'admin' ? 'admin' : 'student',
  };
}

/**
 * Null means the account was created but the caller is NOT signed in yet —
 * GoTrue answers `signUp` with a user and no session when email confirmation
 * is required. That case must never be treated as "signed in": the browser
 * may still be holding an entirely different, unrelated session (someone
 * tested the admin console earlier in the same tab, say), and building a
 * Session object here regardless would let every subsequent "current user"
 * read run against whoever that stale session actually belongs to — visibly,
 * as a wrong name on a welcome screen, or silently, as onboarding data written
 * under the wrong account. Explicitly signing out clears that stale session
 * rather than leaving it in place for the next screen to trip over.
 */
export async function signUp(input: {
  full_name: string; email: string; password: string;
}): Promise<Session | null> {
  const { data, error } = await supabase().auth.signUp({
    email: input.email.trim().toLowerCase(),
    password: input.password,
    // `handle_new_user()` reads full_name out of raw_user_meta_data to seed the
    // profile, so this is the only place the name is sent.
    options: { data: { full_name: input.full_name } },
  });

  if (error) {
    // GoTrue answers a duplicate signup with 422 user_already_exists when email
    // confirmation is off. With confirmation on it returns a *success* carrying
    // an obfuscated user and no identities, deliberately, so the endpoint can't
    // be used to enumerate accounts. Both are the same thing to the user.
    if (error.status === 422 || /already/i.test(error.message)) {
      throw new DataError('An account with that email already exists. Try logging in instead.');
    }
    throw new DataError(error.message);
  }
  if (!data.user) throw new DataError('Sign-up did not complete. Try again.');
  if (data.user.identities?.length === 0) {
    throw new DataError('An account with that email already exists. Try logging in instead.');
  }

  if (!data.session) {
    await supabase().auth.signOut();
    return null;
  }

  // A new account is unonboarded, which is what routes it to guided setup.
  return sessionFor(data.user.id, data.user.email ?? input.email);
}

export async function signIn(email: string, password: string): Promise<Session> {
  const normalised = email.trim().toLowerCase();
  const { data, error } = await supabase().auth.signInWithPassword({
    email: normalised, password,
  });
  if (error || !data.user) throw new DataError(LOGIN_FAILURE_COPY);

  // Supabase Auth does not know about profiles.is_blocked, so the block is
  // enforced here — after a genuinely successful authentication. The sign-out is
  // not cosmetic: without it the browser keeps a valid session and RLS would let
  // the blocked user read their own rows on the next request.
  const profile = await getProfileForSession(data.user.id);
  if (profile?.is_blocked) {
    await supabase().auth.signOut();
    throw new BlockedAccountError();
  }

  return sessionFor(data.user.id, data.user.email ?? normalised);
}

export async function signOut(): Promise<void> {
  const { error } = await supabase().auth.signOut();
  if (error) throw new DataError(error.message);
}

/**
 * The current session, or null. Used on boot to restore across a hard reload —
 * `@supabase/ssr` persists the tokens in cookies, so this survives a refresh for
 * real now rather than resetting to signed-out as Phase 2's in-memory placeholder did.
 */
export async function getSession(): Promise<Session | null> {
  const { data, error } = await supabase().auth.getUser();
  if (error || !data.user) return null;
  return sessionFor(data.user.id, data.user.email ?? '');
}

export async function getProfileForSession(userId: string): Promise<ProfilesRow | null> {
  return unwrapMaybe<ProfilesRow>(
    await supabase().from('profiles').select('*').eq('id', userId).maybeSingle(),
    'That profile',
  );
}

// --- admin -----------------------------------------------------------------
export interface AdminLoginStatus {
  locked: boolean;
  attempts_remaining: number;
  locked_until: string | null;
}

export async function getAdminLoginStatus(email: string): Promise<AdminLoginStatus> {
  const { data, error } = await supabase().rpc('admin_login_status', { p_email: email });
  if (error) throw new DataError(error.message, error.code ?? null);
  return data as AdminLoginStatus;
}

export async function recordAdminLoginFailure(
  email: string,
  stage: 'password',
): Promise<AdminLoginStatus> {
  const { data, error } = await supabase().rpc('record_admin_login_failure', {
    p_email: email, p_stage: stage,
  });
  if (error) throw new DataError(error.message, error.code ?? null);
  return data as AdminLoginStatus;
}

export async function clearAdminLoginFailures(email: string): Promise<void> {
  const { error } = await supabase().rpc('clear_admin_login_failures', { p_email: email });
  if (error) throw new DataError(error.message, error.code ?? null);
}

/** The admin flow: email + password. No second factor. */
export async function adminSignIn(email: string, password: string): Promise<Session> {
  const normalised = email.trim().toLowerCase();

  // Checked before the attempt, not after, so a locked-out account never reaches
  // the password comparison at all.
  const status = await getAdminLoginStatus(normalised);
  if (status.locked) {
    throw new DataError('Too many failed attempts. Try again after the lockout ends.');
  }

  const { data, error } = await supabase().auth.signInWithPassword({
    email: normalised, password,
  });
  if (error || !data.user) {
    await recordAdminLoginFailure(normalised, 'password');
    throw new DataError(LOGIN_FAILURE_COPY);
  }

  const profile = await getProfileForSession(data.user.id);
  if (profile?.is_blocked) {
    await supabase().auth.signOut();
    throw new BlockedAccountError();
  }
  if (profile?.role !== 'admin') {
    // A student who finds the admin login must not learn that the address is
    // wrong versus not privileged, so this reuses the generic copy.
    await supabase().auth.signOut();
    await recordAdminLoginFailure(normalised, 'password');
    throw new DataError(LOGIN_FAILURE_COPY);
  }

  await clearAdminLoginFailures(normalised);
  return { userId: data.user.id, email: normalised, role: 'admin' };
}
