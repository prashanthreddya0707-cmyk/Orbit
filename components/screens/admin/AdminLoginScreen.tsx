'use client';

import React from 'react';
import { Lock } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Field } from '@/components/core/Field';
import { PasswordInput } from '@/components/core/PasswordInput';
import { ErrorState, LoadingState, SuccessState } from '@/components/states';
import { adminLoginSchema, fieldErrors } from '@/lib/schemas';
import { useScreenState } from '@/lib/state/screen-state';
import { useSession } from '@/lib/state/session';
import { useOrbitQuery, type AsyncResult } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import * as auth from '@/lib/data/auth';
import * as adminApi from '@/lib/data/admin';

/**
 * Admin login — email and password, no second factor.
 *
 * The lockout is real: five failures in fifteen minutes locks the email, and
 * at four the screen says so, matching the "one attempt left before a
 * 15-minute lockout" copy. That defense is against password guessing and is
 * unrelated to two-factor authentication, so it stays.
 */
export function AdminLoginScreen({ onSuccess }: { onSuccess: () => void }) {
  const { state } = useScreenState();
  const { adminSignIn } = useSession();

  const [values, setValues] = React.useState({ email: '', password: '' });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [status, setStatus] = React.useState<auth.AdminLoginStatus | null>(null);
  const [done, setDone] = React.useState(false);

  // `admin_platform_kpis()` refuses a caller that is not an admin session, so
  // this cannot run before the sign-in resolves — hence `enabled: done`. It
  // shares `qk.adminKpis()` with the dashboard, so clicking through to the
  // console renders its tiles from this same cached read rather than
  // re-querying.
  const kpis = useOrbitQuery(qk.adminKpis(), () => adminApi.getPlatformKpis(), { enabled: done });

  const locked = status?.locked ?? false;

  const submitPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const parsed = adminLoginSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await adminSignIn(parsed.data.email, parsed.data.password);
      setStatus(null);
      setDone(true);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Sign-in failed.');
      setStatus(await auth.getAdminLoginStatus(parsed.data.email));
    } finally {
      setSubmitting(false);
    }
  };

  if (state === 'loading') return <Wrapper><LoadingState label="Signing in to the console" /></Wrapper>;
  if (state === 'error') return <Wrapper><ErrorState screen="adminLogin" /></Wrapper>;
  if (state === 'success' || done) {
    // `body` is left undefined for the `?state=success` switcher, which has no
    // real session behind it and so must keep rendering the static prototype
    // copy rather than firing a query that would be refused.
    return (
      <Wrapper>
        <SuccessState
          screen="adminLogin"
          onAction={onSuccess}
          body={done ? signedInBody(kpis) : undefined}
        />
      </Wrapper>
    );
  }

  if (locked) {
    return (
      <Wrapper>
        <Card pad="lg">
          <div className="state" role="alert">
            <Lock size={48} color="var(--orbit-coral-500)" aria-hidden="true" />
            <h1 className="state__title">Locked for 15 minutes</h1>
            <p className="state__body">
              Five failed attempts in a row. For safety this email is locked until{' '}
              {status?.locked_until ? new Date(status.locked_until).toLocaleTimeString() : 'shortly'}.
              Nothing about the account has changed.
            </p>
            <LockoutCountdown until={status?.locked_until ?? null} />
          </div>
        </Card>
      </Wrapper>
    );
  }

  return (
    <Wrapper>
      <Card pad="lg">
        <h1 style={{ fontSize: 'var(--text-h1)', lineHeight: 'var(--lh-h1)', marginBottom: 'var(--space-2)' }}>
          Super Admin console
        </h1>
        <p className="caption" style={{ marginBottom: 'var(--space-6)' }}>
          Restricted to platform operators.
        </p>

        <form onSubmit={submitPassword} noValidate className="stack" style={{ gap: 'var(--space-4)' }}>
          {formError && <div role="alert" className="field__error">{formError}</div>}
          {status && !status.locked && status.attempts_remaining === 1 && (
            <div role="alert" className="field__error">
              One attempt left before a 15-minute lockout.
            </div>
          )}
          {status && !status.locked && status.attempts_remaining > 1 && (
            <p className="caption">{status.attempts_remaining} attempts remaining.</p>
          )}

          <Field label="Admin email" error={errors.email} required>
            {(p) => <input {...p} className="input" type="email" autoComplete="email"
              value={values.email} onChange={(e) => setValues((v) => ({ ...v, email: e.target.value }))} />}
          </Field>
          <Field label="Password" error={errors.password} required>
            {(p) => <PasswordInput {...p} autoComplete="current-password"
              value={values.password} onChange={(e) => setValues((v) => ({ ...v, password: e.target.value }))} />}
          </Field>

          <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
            Log in
          </Button>
        </form>
      </Card>
    </Wrapper>
  );
}

/**
 * The signed-in line, from `admin_platform_kpis()` rather than the prototype's
 * fixed "1,248 users, 187 active right now".
 *
 * Sign-in has already succeeded by the time this renders, so a slow or failed
 * KPI read must not read as a failed login: both degrade to a sentence without
 * figures and leave the "Open admin dashboard" button in place. Showing a
 * stale or invented number here would be worse than showing none — this is the
 * first figure an operator sees, and they have no way to tell a placeholder
 * from a real count.
 *
 * "active today" rather than the prototype's "active right now" because
 * `active_today` counts distinct users with an activity event since midnight,
 * which is what the dashboard and insights screens already call it. There is
 * no live-presence figure in the KPI set to label "right now".
 */
function signedInBody(kpis: AsyncResult<adminApi.PlatformKpis>): string {
  if (kpis.loading) return 'Loading platform figures…';
  if (kpis.error || !kpis.data) return 'Platform figures are unavailable right now.';

  const { registered_users: users, active_today: active } = kpis.data;
  return `${users.toLocaleString()} ${users === 1 ? 'user' : 'users'}, ${active.toLocaleString()} active today.`;
}

function Wrapper({ children }: { children: React.ReactNode }) {
  return (
    <div className="authpage">
      <div className="authcard" style={{ maxWidth: 520 }}>
        <img
          src="/assets/orbit-logo-mark.png"
          alt="Orbit"
          style={{ height: 40, objectFit: 'contain', marginBottom: 'var(--space-6)' }}
        />
        {children}
      </div>
    </div>
  );
}

function LockoutCountdown({ until }: { until: string | null }) {
  const [remaining, setRemaining] = React.useState(() => (until ? Date.parse(until) - Date.now() : 0));

  React.useEffect(() => {
    if (!until) return;
    const id = setInterval(() => setRemaining(Date.parse(until) - Date.now()), 1000);
    return () => clearInterval(id);
  }, [until]);

  if (!until) return null;
  const minutes = Math.max(0, Math.floor(remaining / 60000));
  const seconds = Math.max(0, Math.floor((remaining % 60000) / 1000));

  return (
    <p className="metric" role="timer" aria-live="off">
      {minutes}:{String(seconds).padStart(2, '0')}
    </p>
  );
}
