'use client';

import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Field } from '@/components/core/Field';
import { PasswordInput } from '@/components/core/PasswordInput';
import { ErrorState, LoadingState, SuccessState } from '@/components/states';
import { fieldErrors, loginSchema } from '@/lib/schemas';
import { useScreenState } from '@/lib/state/screen-state';
import { useSession } from '@/lib/state/session';
import { BLOCKED_COPY } from '@/lib/data/auth';
import * as profileApi from '@/lib/data/profile';

/**
 * Log in.
 *
 * Two details are load-bearing rather than cosmetic:
 *
 *  - the failure message never says which field was wrong, so the form cannot
 *    be used to discover whether an email is registered;
 *  - a blocked account gets its own state. In the real flow Supabase Auth
 *    authenticates successfully and the app then signs the session out, because
 *    Auth has no knowledge of profiles.is_blocked — so "blocked" is genuinely a
 *    different outcome from "wrong password", not a variant of it.
 */
export function LoginScreen({
  onSuccess, onSignUp,
}: {
  onSuccess: () => void;
  onSignUp: () => void;
}) {
  const { state } = useScreenState();
  const { signIn, blocked } = useSession();
  const [values, setValues] = React.useState({ email: '', password: '' });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const [welcomeName, setWelcomeName] = React.useState('');

  const set = (key: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setValues((v) => ({ ...v, [key]: e.target.value }));

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const parsed = loginSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await signIn(parsed.data.email, parsed.data.password);
      // Read the name back from the signed-in student's own profile row —
      // this is what makes the greeting theirs, not the design prototype's.
      const profile = await profileApi.getProfile();
      setWelcomeName(profile.full_name);
      setDone(true);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (state === 'loading') return <div className="authpage"><div className="authcard"><LoadingState label="Signing you in" /></div></div>;
  if (state === 'error') return <div className="authpage"><div className="authcard"><ErrorState screen="login" /></div></div>;
  if (state === 'success' || done) {
    // `?state=` forces this screen without a real sign-in, so there is no
    // profile to read a name from in that path — the static prototype title
    // still applies there.
    const title = done && welcomeName ? `Welcome back, ${welcomeName} 👋` : undefined;
    return (
      <div className="authpage">
        <div className="authcard">
          <SuccessState screen="login" onAction={onSuccess} title={title} />
        </div>
      </div>
    );
  }

  if (blocked) {
    return (
      <div className="authpage">
        <div className="authcard">
          <Card pad="lg">
            <div className="state" role="alert">
              <ShieldAlert size={48} color="var(--orbit-coral-500)" aria-hidden="true" />
              <h1 className="state__title">Your account is blocked</h1>
              <p className="state__body">{BLOCKED_COPY}</p>
              <Button variant="secondary" onClick={() => window.location.reload()}>
                Back to log in
              </Button>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="authpage">
      <div className="authcard">
        <img
          src="/assets/orbit-logo-mark.png"
          alt="Orbit"
          style={{ height: 40, objectFit: 'contain', marginBottom: 'var(--space-6)' }}
        />
        <Card pad="lg">
          <h1 style={{ fontSize: 'var(--text-h1)', lineHeight: 'var(--lh-h1)', marginBottom: 'var(--space-2)' }}>
            Welcome back
          </h1>
          <p className="caption" style={{ marginBottom: 'var(--space-6)' }}>
            Pick up where you left off.
          </p>

          <form onSubmit={onSubmit} noValidate className="stack" style={{ gap: 'var(--space-4)' }}>
            {formError && <div role="alert" className="field__error">{formError}</div>}

            <Field label="College email" error={errors.email} required>
              {(props) => (
                <input {...props} className="input" type="email" autoComplete="email"
                  value={values.email} onChange={set('email')} />
              )}
            </Field>

            <Field label="Password" error={errors.password} required>
              {(props) => (
                <PasswordInput {...props} autoComplete="current-password"
                  value={values.password} onChange={set('password')} />
              )}
            </Field>

            <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
              Log in
            </Button>
          </form>

          <p className="caption" style={{ marginTop: 'var(--space-5)', textAlign: 'center' }}>
            New to Orbit?{' '}
            <button
              type="button"
              onClick={onSignUp}
              style={{ background: 'none', border: 'none', color: 'var(--text-link)', cursor: 'pointer', font: 'inherit', fontWeight: 500 }}
            >
              Create an account
            </button>
          </p>
        </Card>
      </div>
    </div>
  );
}
