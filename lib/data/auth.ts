import type { ProfilesRow } from '@/lib/types/database';
import { db, notifyChanged, nowISO } from './store';
import { FIXTURE_ADMIN_ID, FIXTURE_USER_ID } from './ids';
import { resolveFixture } from './latency';

/**
 * Authentication.
 *
 * PHASE 3 MAP
 *   signUp            -> supabase.auth.signUp({ email, password, options: { data: { full_name } } })
 *                        The profiles row is created by the handle_new_user() trigger — the client
 *                        never inserts one.
 *   signIn            -> supabase.auth.signInWithPassword({ email, password })
 *                        then read profiles.is_blocked and sign out if true.
 *   signOut           -> supabase.auth.signOut()
 *   getSession        -> supabase.auth.getSession()
 *   adminSignIn       -> supabase.auth.signInWithPassword(...)   [step 1, reaches aal1]
 *   adminVerifyTotp   -> supabase.auth.mfa.challengeAndVerify({ factorId, code })  [step 2, reaches aal2]
 *   adminEnrolTotp    -> supabase.auth.mfa.enroll({ factorType: 'totp' })  -> { qr_code, secret }
 *   getAdminLoginStatus     -> supabase.rpc('admin_login_status', { p_email })
 *   recordAdminLoginFailure -> supabase.rpc('record_admin_login_failure', { p_email, p_stage })
 *   clearAdminLoginFailures -> supabase.rpc('clear_admin_login_failures', { p_email })
 *
 * The assurance level matters and is not cosmetic: Phase 1's RLS requires the
 * JWT's `aal` claim to be 'aal2' for every admin-only row, so an admin who has
 * only completed the password step genuinely cannot read admin data. The UI
 * models the same two levels so it never implies access it cannot back up.
 */

export type AssuranceLevel = 'aal1' | 'aal2';

export interface Session {
  userId: string;
  email: string;
  role: 'student' | 'admin';
  aal: AssuranceLevel;
}

/** The credentials the fixture accepts. Phase 3 deletes these entirely. */
const FIXTURE_CREDENTIALS = {
  student: { email: 'ananya.rao@vitstudent.ac.in', password: 'orbit-demo-password' },
  admin: { email: 'admin.test@orbit.dev', password: 'orbit-admin-password' },
  blocked: { email: 'sana.q@vitstudent.ac.in', password: 'orbit-demo-password' },
};

export const DEMO_CREDENTIALS = FIXTURE_CREDENTIALS;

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

export async function signUp(input: {
  full_name: string; email: string; password: string;
}): Promise<Session> {
  const taken = db().profiles.some(
    (p) => p.college_email.toLowerCase() === input.email.toLowerCase(),
  );
  if (taken) {
    throw new Error('An account with that email already exists. Try logging in instead.');
  }
  // A new account is unonboarded, which is what routes it to guided setup.
  const profile = db().profiles.find((p) => p.id === FIXTURE_USER_ID)!;
  profile.full_name = input.full_name;
  profile.college_email = input.email;
  profile.onboarded_at = null;
  profile.updated_at = nowISO();
  notifyChanged();
  return resolveFixture<Session>({
    userId: FIXTURE_USER_ID, email: input.email, role: 'student', aal: 'aal1',
  });
}

export async function signIn(email: string, password: string): Promise<Session> {
  const normalised = email.trim().toLowerCase();

  if (normalised === FIXTURE_CREDENTIALS.blocked.email && password === FIXTURE_CREDENTIALS.blocked.password) {
    // Signed in successfully, then refused — which is exactly how the real flow
    // behaves, because Supabase Auth does not know about profiles.is_blocked.
    throw new BlockedAccountError();
  }
  if (normalised !== FIXTURE_CREDENTIALS.student.email || password !== FIXTURE_CREDENTIALS.student.password) {
    throw new Error(LOGIN_FAILURE_COPY);
  }
  return resolveFixture<Session>({
    userId: FIXTURE_USER_ID, email: normalised, role: 'student', aal: 'aal1',
  });
}

export async function getProfileForSession(userId: string): Promise<ProfilesRow | null> {
  return db().profiles.find((p) => p.id === userId) ?? null;
}

// --- admin -----------------------------------------------------------------
export interface AdminLoginStatus {
  locked: boolean;
  attempts_remaining: number;
  locked_until: string | null;
}

const MAX_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const failures = new Map<string, string[]>();

export function resetAdminLockout(): void {
  failures.clear();
}

function recentFailures(email: string): string[] {
  const cutoff = Date.now() - LOCKOUT_MINUTES * 60_000;
  const list = (failures.get(email.toLowerCase()) ?? []).filter((t) => Date.parse(t) > cutoff);
  failures.set(email.toLowerCase(), list);
  return list;
}

export async function getAdminLoginStatus(email: string): Promise<AdminLoginStatus> {
  const list = recentFailures(email);
  const locked = list.length >= MAX_ATTEMPTS;
  return {
    locked,
    attempts_remaining: Math.max(MAX_ATTEMPTS - list.length, 0),
    locked_until: locked
      ? new Date(Date.parse(list[list.length - 1]!) + LOCKOUT_MINUTES * 60_000).toISOString()
      : null,
  };
}

export async function recordAdminLoginFailure(
  email: string,
  stage: 'password' | 'mfa',
): Promise<AdminLoginStatus> {
  void stage;
  const list = recentFailures(email);
  list.push(nowISO());
  failures.set(email.toLowerCase(), list);
  return getAdminLoginStatus(email);
}

export async function clearAdminLoginFailures(email: string): Promise<void> {
  failures.delete(email.toLowerCase());
}

/** Step 1 of the admin flow: password only, reaching aal1. */
export async function adminSignIn(email: string, password: string): Promise<Session> {
  const status = await getAdminLoginStatus(email);
  if (status.locked) {
    throw new Error('Too many failed attempts. Try again after the lockout ends.');
  }
  if (
    email.trim().toLowerCase() !== FIXTURE_CREDENTIALS.admin.email ||
    password !== FIXTURE_CREDENTIALS.admin.password
  ) {
    await recordAdminLoginFailure(email, 'password');
    throw new Error(LOGIN_FAILURE_COPY);
  }
  return resolveFixture<Session>({
    userId: FIXTURE_ADMIN_ID, email: email.trim().toLowerCase(), role: 'admin', aal: 'aal1',
  });
}

/** The 6-digit code the fixture accepts; Phase 3 verifies a real TOTP factor. */
export const FIXTURE_TOTP_CODE = '314159';

/**
 * The enrolment payload. `supabase.auth.mfa.enroll()` returns an SVG QR plus the
 * base32 secret; the fixture generates the same shape so the screen is built
 * against the real contract. The QR here is drawn from the secret rather than
 * being a static image, so it is obviously a placeholder in dev.
 */
export interface TotpEnrolment {
  factorId: string;
  secret: string;
  otpauthUri: string;
}

export async function adminEnrolTotp(email: string): Promise<TotpEnrolment> {
  const secret = 'MQANMSZPWKP455YK4ALBQIBXFIJHMAQT';
  return resolveFixture<TotpEnrolment>({
    factorId: 'fixture-totp-factor',
    secret,
    otpauthUri: `otpauth://totp/Orbit:${encodeURIComponent(email)}?secret=${secret}&issuer=Orbit`,
  });
}

/** Step 2: the TOTP challenge, which is what upgrades the session to aal2. */
export async function adminVerifyTotp(session: Session, code: string): Promise<Session> {
  if (code.trim() !== FIXTURE_TOTP_CODE) {
    await recordAdminLoginFailure(session.email, 'mfa');
    throw new Error("That code isn't right. Codes refresh every 30 seconds — try the current one.");
  }
  await clearAdminLoginFailures(session.email);
  return resolveFixture<Session>({ ...session, aal: 'aal2' });
}
