import type { ProfilesRow } from '@/lib/types/database';
import { DataError, supabase, unwrapMaybe } from '@/lib/supabase/client';

/**
 * Authentication — real Supabase Auth (Phase 3).
 *
 * The assurance level matters and is not cosmetic: Phase 1's RLS requires the
 * JWT's `aal` claim to be 'aal2' for every admin-only row, so an admin who has
 * only completed the password step genuinely cannot read admin data. The UI
 * models the same two levels so it never implies access it cannot back up.
 *
 * Nothing here creates a profiles row. `handle_new_user()` does that on the
 * `auth.users` insert, inside the same transaction, which is why a client-side
 * insert would both race it and be rejected.
 */

export type AssuranceLevel = 'aal1' | 'aal2';

export interface Session {
  userId: string;
  email: string;
  role: 'student' | 'admin';
  aal: AssuranceLevel;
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

/**
 * Reads the assurance level off the *live* session rather than inferring it from
 * how far the user got in the UI. `getAuthenticatorAssuranceLevel()` reports
 * what the current JWT actually claims, which is the same thing RLS will read —
 * so the screen and the database can never disagree about it.
 */
async function currentAal(): Promise<AssuranceLevel> {
  const { data } = await supabase().auth.mfa.getAuthenticatorAssuranceLevel();
  return data?.currentLevel === 'aal2' ? 'aal2' : 'aal1';
}

async function sessionFor(userId: string, email: string): Promise<Session> {
  const profile = await getProfileForSession(userId);
  return {
    userId,
    email,
    role: profile?.role === 'admin' ? 'admin' : 'student',
    aal: await currentAal(),
  };
}

export async function signUp(input: {
  full_name: string; email: string; password: string;
}): Promise<Session> {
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
  stage: 'password' | 'mfa',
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

/** Step 1 of the admin flow: password only, reaching aal1. */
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

  return { userId: data.user.id, email: normalised, role: 'admin', aal: await currentAal() };
}

/**
 * The enrolment payload. `mfa.enroll()` returns an SVG QR plus the base32 secret
 * and the `otpauth://` URI; the screen renders the QR it is given rather than
 * drawing its own, which is what replaces Phase 2's placeholder.
 */
export interface TotpEnrolment {
  factorId: string;
  secret: string;
  otpauthUri: string;
  qrCodeSvg: string;
}

export async function adminEnrolTotp(email: string): Promise<TotpEnrolment> {
  // A previous half-finished enrolment leaves an unverified factor behind, and
  // GoTrue refuses a second enrolment under the same friendly name. Clearing
  // unverified factors first makes "start over" work instead of dead-ending.
  const { data: existing } = await supabase().auth.mfa.listFactors();
  for (const factor of existing?.all ?? []) {
    if (factor.status === 'unverified') {
      await supabase().auth.mfa.unenroll({ factorId: factor.id });
    }
  }

  const { data, error } = await supabase().auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: `Orbit admin (${email})`,
  });
  if (error || !data) throw new DataError(error?.message ?? 'Could not start TOTP enrolment.');

  return {
    factorId: data.id,
    secret: data.totp.secret,
    otpauthUri: data.totp.uri,
    qrCodeSvg: data.totp.qr_code,
  };
}

/** The verified TOTP factor for this admin, if enrolment already happened. */
export async function getTotpFactorId(): Promise<string | null> {
  const { data, error } = await supabase().auth.mfa.listFactors();
  if (error) throw new DataError(error.message);
  return data?.totp?.find((f) => f.status === 'verified')?.id ?? null;
}

/** Step 2: the TOTP challenge, which is what upgrades the session to aal2. */
export async function adminVerifyTotp(session: Session, code: string): Promise<Session> {
  const factorId = await getTotpFactorId()
    // During first-time enrolment the factor is still unverified — verifying it
    // is what promotes it, so fall back to whichever factor exists.
    ?? (await supabase().auth.mfa.listFactors()).data?.all?.[0]?.id;

  if (!factorId) {
    throw new DataError('No authenticator is set up for this account yet.');
  }

  const { error } = await supabase().auth.mfa.challengeAndVerify({
    factorId, code: code.trim(),
  });
  if (error) {
    await recordAdminLoginFailure(session.email, 'mfa');
    throw new DataError("That code isn't right. Codes refresh every 30 seconds — try the current one.");
  }

  await clearAdminLoginFailures(session.email);
  // Read the level back rather than asserting it: if the token did not actually
  // reach aal2 the admin screens must stay locked, not merely look unlocked.
  return { ...session, aal: await currentAal() };
}
