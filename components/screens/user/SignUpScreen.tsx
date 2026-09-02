'use client';

import React from 'react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Field } from '@/components/core/Field';
import { ErrorState, LoadingState, SuccessState } from '@/components/states';
import { fieldErrors, signUpSchema } from '@/lib/schemas';
import { useScreenState } from '@/lib/state/screen-state';
import { useSession } from '@/lib/state/session';
import * as profileApi from '@/lib/data/profile';

/**
 * Sign up.
 *
 * The form is shaped around the real call:
 *   supabase.auth.signUp({ email, password, options: { data: { full_name } } })
 * The profile row is created by a database trigger, so there is deliberately no
 * "create profile" step here for Phase 3 to remove.
 *
 * The success screen's "Welcome, {name}" reads the name back from that row
 * rather than echoing what was typed into the form — the point is to prove
 * handle_new_user() actually persisted it, not just to redisplay local state.
 */
export function SignUpScreen({
  onSuccess, onLogin,
}: {
  onSuccess: () => void;
  onLogin: () => void;
}) {
  const { state } = useScreenState();
  const { signUp } = useSession();
  const [values, setValues] = React.useState({ full_name: '', email: '', password: '' });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  const [welcomeName, setWelcomeName] = React.useState('');
  // True when signUp() created the account but issued no session — GoTrue's
  // behaviour whenever the project requires email confirmation. There is
  // nobody signed in yet in that case, so there is no profile to read a name
  // from and guided setup must not be offered.
  const [needsConfirmation, setNeedsConfirmation] = React.useState(false);

  const set = (key: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setValues((v) => ({ ...v, [key]: e.target.value }));

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const parsed = signUpSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      const signedIn = await signUp(parsed.data);
      if (signedIn) {
        // handle_new_user() has already run by the time signUp() resolves —
        // the profile row is created by the same trigger that creates the
        // session. Reading it back here, rather than reusing
        // `values.full_name`, is what actually proves the name was saved
        // rather than just typed. A failure here is a display hiccup, not a
        // failed sign-up — the account exists either way — so it falls back
        // to the generic title rather than reporting the sign-up itself failed.
        try {
          const profile = await profileApi.getProfile();
          setWelcomeName(profile.full_name);
        } catch {
          setWelcomeName('');
        }
      } else {
        setNeedsConfirmation(true);
      }
      setDone(true);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Sign-up failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (state === 'loading') return <div className="authpage"><div className="authcard"><LoadingState label="Creating your account" /></div></div>;
  if (state === 'error') return <div className="authpage"><div className="authcard"><ErrorState screen="signup" /></div></div>;
  if (state === 'success' || done) {
    // `done` means this is a real, just-created account. The `?state=`
    // switcher forces `success` without ever calling signUp(), so there is no
    // real outcome in that path and the static prototype copy still applies.
    if (done && needsConfirmation) {
      return (
        <div className="authpage">
          <div className="authcard">
            <SuccessState
              screen="signup"
              onAction={onLogin}
              title="Confirm your email"
              body={`We've sent a confirmation link to ${values.email}. Verify it, then log in to get started.`}
              ctaLabel="Go to login"
            />
          </div>
        </div>
      );
    }
    const title = done && welcomeName ? `Welcome, ${welcomeName} 👋` : undefined;
    return (
      <div className="authpage">
        <div className="authcard">
          <SuccessState screen="signup" onAction={onSuccess} title={title} />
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
            Create your account
          </h1>
          <p className="caption" style={{ marginBottom: 'var(--space-6)' }}>
            Use your college email. It takes about a minute.
          </p>

          <form onSubmit={onSubmit} noValidate className="stack" style={{ gap: 'var(--space-4)' }}>
            {formError && (
              <div role="alert" className="field__error">{formError}</div>
            )}

            <Field label="Full name" error={errors.full_name} required>
              {(props) => (
                <input
                  {...props}
                  className="input"
                  autoComplete="name"
                  value={values.full_name}
                  onChange={set('full_name')}
                />
              )}
            </Field>

            <Field label="College email" error={errors.email} required>
              {(props) => (
                <input
                  {...props}
                  className="input"
                  type="email"
                  autoComplete="email"
                  value={values.email}
                  onChange={set('email')}
                />
              )}
            </Field>

            <Field
              label="Password"
              hint="At least 8 characters."
              error={errors.password}
              required
            >
              {(props) => (
                <input
                  {...props}
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  value={values.password}
                  onChange={set('password')}
                />
              )}
            </Field>

            <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
              Create account
            </Button>
          </form>

          <p className="caption" style={{ marginTop: 'var(--space-5)', textAlign: 'center' }}>
            Already have an account?{' '}
            <button
              type="button"
              onClick={onLogin}
              style={{ background: 'none', border: 'none', color: 'var(--text-link)', cursor: 'pointer', font: 'inherit', fontWeight: 500 }}
            >
              Log in
            </button>
          </p>
        </Card>
      </div>
    </div>
  );
}
