'use client';

import React from 'react';
import { KeyRound, Lock, ShieldCheck, Smartphone } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Field } from '@/components/core/Field';
import { ErrorState, LoadingState, SuccessState } from '@/components/states';
import { adminLoginSchema, fieldErrors, totpSchema } from '@/lib/schemas';
import { useScreenState } from '@/lib/state/screen-state';
import { useSession } from '@/lib/state/session';
import * as auth from '@/lib/data/auth';

/**
 * Admin login — three distinct states, because it is genuinely three steps.
 *
 *   1. password        -> reaches aal1
 *   2. TOTP challenge  -> reaches aal2
 *   3. only then is any admin data reachable
 *
 * That is not a UI convention: Phase 1's `is_admin_session()` requires the JWT's
 * `aal` claim to be 'aal2', so an admin stopped at step 2 would read zero rows
 * from every admin table. Showing them a dashboard would be a lie.
 *
 * The lockout is real too — five failures in fifteen minutes locks the email,
 * and at four the screen says so, matching the handoff's "one attempt left
 * before a 15-minute lockout".
 */
type Step = 'password' | 'totp' | 'enrol';

export function AdminLoginScreen({ onSuccess }: { onSuccess: () => void }) {
  const { state } = useScreenState();
  const { adminSignIn, verifyTotp, session } = useSession();

  const [step, setStep] = React.useState<Step>('password');
  const [values, setValues] = React.useState({ email: '', password: '' });
  const [code, setCode] = React.useState('');
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [status, setStatus] = React.useState<auth.AdminLoginStatus | null>(null);
  const [enrolment, setEnrolment] = React.useState<auth.TotpEnrolment | null>(null);
  const [done, setDone] = React.useState(false);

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
      setStep('totp');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Sign-in failed.');
      setStatus(await auth.getAdminLoginStatus(parsed.data.email));
    } finally {
      setSubmitting(false);
    }
  };

  const submitTotp = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const parsed = totpSchema.safeParse({ code });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await verifyTotp(parsed.data.code);
      setDone(true);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Verification failed.');
      setStatus(await auth.getAdminLoginStatus(values.email));
    } finally {
      setSubmitting(false);
    }
  };

  const startEnrolment = async () => {
    setEnrolment(await auth.adminEnrolTotp(values.email || 'admin.test@orbit.dev'));
    setStep('enrol');
  };

  if (state === 'loading') return <Wrapper><LoadingState label="Signing in to the console" /></Wrapper>;
  if (state === 'error') return <Wrapper><ErrorState screen="adminLogin" /></Wrapper>;
  if (state === 'success' || done) {
    return <Wrapper><SuccessState screen="adminLogin" onAction={onSuccess} /></Wrapper>;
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
        <ol
          className="row"
          style={{ gap: 'var(--space-3)', listStyle: 'none', padding: 0, marginBottom: 'var(--space-6)' }}
          aria-label="Sign-in progress"
        >
          <StepPill index={1} label="Password" active={step === 'password'} complete={step !== 'password'} />
          <StepPill index={2} label="Two-factor" active={step !== 'password'} complete={false} />
        </ol>

        {step === 'password' && (
          <>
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
                {(p) => <input {...p} className="input" type="password" autoComplete="current-password"
                  value={values.password} onChange={(e) => setValues((v) => ({ ...v, password: e.target.value }))} />}
              </Field>

              <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
                Continue
              </Button>
            </form>
          </>
        )}

        {step === 'totp' && (
          <>
            <div className="row" style={{ gap: 'var(--space-3)', marginBottom: 'var(--space-4)' }}>
              <Smartphone size={24} color="var(--orbit-coral-500)" aria-hidden="true" />
              <h1 style={{ fontSize: 'var(--text-h2)', lineHeight: 'var(--lh-h2)' }}>
                Enter your 6-digit code
              </h1>
            </div>
            <p className="caption" style={{ marginBottom: 'var(--space-6)' }}>
              Your password was accepted. Admin data stays locked until the second factor is verified —
              that is enforced by the database, not just this screen.
            </p>

            <form onSubmit={submitTotp} noValidate className="stack" style={{ gap: 'var(--space-4)' }}>
              {formError && <div role="alert" className="field__error">{formError}</div>}
              {status && !status.locked && status.attempts_remaining === 1 && (
                <div role="alert" className="field__error">
                  One attempt left before a 15-minute lockout.
                </div>
              )}

              <Field label="Authenticator code" hint="Six digits, refreshed every 30 seconds." error={errors.code} required>
                {(p) => (
                  <input
                    {...p}
                    className="input"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                )}
              </Field>

              <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
                Verify and continue
              </Button>
              <Button type="button" variant="link" onClick={startEnrolment}>
                I haven't set up an authenticator yet
              </Button>
            </form>
          </>
        )}

        {step === 'enrol' && enrolment && (
          <TotpEnrolmentPanel
            enrolment={enrolment}
            onDone={() => setStep('totp')}
          />
        )}
      </Card>
    </Wrapper>
  );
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

function StepPill({ index, label, active, complete }: { index: number; label: string; active: boolean; complete: boolean }) {
  return (
    <li className="row" style={{ gap: 'var(--space-2)', flex: 1 }}>
      <span
        aria-current={active ? 'step' : undefined}
        style={{
          width: 26, height: 26, borderRadius: 99, flexShrink: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontFamily: 'var(--font-display)', fontSize: 13, fontWeight: 600,
          background: complete ? 'var(--data-exercise)' : active ? 'var(--orbit-coral-500)' : 'var(--surface-sunken)',
          color: complete || active ? '#fff' : 'var(--text-muted)',
        }}
      >
        {index}
      </span>
      <span className="caption">{label}</span>
    </li>
  );
}

/**
 * TOTP enrolment.
 *
 * Phase 3 replaced Phase 2's drawn placeholder with the real SVG
 * `supabase.auth.mfa.enroll()` returns, which is genuinely scannable. The layout
 * did not have to change, which is what the placeholder was shaped for.
 *
 * The secret is still shown as text, because not every authenticator scans, and
 * the `otpauth://` URI is offered as a link so a phone browser can hand it
 * straight to the app.
 */
export function TotpEnrolmentPanel({
  enrolment, onDone,
}: {
  enrolment: auth.TotpEnrolment;
  onDone: () => void;
}) {
  return (
    <>
      <div className="row" style={{ gap: 'var(--space-3)', marginBottom: 'var(--space-4)' }}>
        <ShieldCheck size={24} color="var(--orbit-coral-500)" aria-hidden="true" />
        <h1 style={{ fontSize: 'var(--text-h2)', lineHeight: 'var(--lh-h2)' }}>Set up two-factor</h1>
      </div>
      <p className="caption" style={{ marginBottom: 'var(--space-5)' }}>
        Scan this with an authenticator app, or type the key in by hand. Admin access is unavailable
        until this is done.
      </p>

      <div className="row" style={{ gap: 'var(--space-5)', alignItems: 'flex-start' }}>
        <EnrolmentQr svg={enrolment.qrCodeSvg} uri={enrolment.otpauthUri} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <p className="field__label">Setup key</p>
          <code
            style={{
              display: 'block', wordBreak: 'break-all', fontSize: 'var(--text-sm)',
              background: 'var(--surface-sunken)', padding: 'var(--space-3)',
              borderRadius: 'var(--radius-sm)', marginTop: 'var(--space-2)',
            }}
          >
            {enrolment.secret}
          </code>
          <p className="caption" style={{ marginTop: 'var(--space-3)' }}>
            <KeyRound size={12} aria-hidden="true" /> Never share this key or store it in the repository.
          </p>
        </div>
      </div>

      <Button variant="primary" fullWidth style={{ marginTop: 'var(--space-6)' }} onClick={onDone}>
        I've added it — enter a code
      </Button>
    </>
  );
}

/**
 * The QR the Auth server generated, rendered as-is.
 *
 * `dangerouslySetInnerHTML` is warranted here and only here: the value comes
 * from Supabase Auth's own enrolment response over TLS, not from user input, and
 * an SVG cannot be inlined any other way. If the server ever returns nothing,
 * the setup key beside it is still a complete path through enrolment, so the
 * fallback is a labelled gap rather than a broken flow.
 */
function EnrolmentQr({ svg, uri }: { svg: string; uri: string }) {
  const box: React.CSSProperties = {
    width: 132, height: 132, flexShrink: 0,
    border: '1px solid var(--border-hairline)', borderRadius: 'var(--radius-sm)',
    padding: 6,
    // A QR needs a light quiet zone to scan; --surface-card is the token that
    // stays light in both themes here.
    background: 'var(--surface-card)',
  };

  if (!svg) {
    return (
      <div
        role="img"
        aria-label="No QR code was returned. Use the setup key below instead."
        style={{ ...box, display: 'grid', placeItems: 'center' }}
      >
        <span className="caption">Use the setup key</span>
      </div>
    );
  }

  // GoTrue returns either raw SVG markup or a data: URI, depending on version.
  const markup = svg.trimStart().startsWith('<')
    ? svg
    : `<img src="${svg}" alt="" width="118" height="118" />`;
  void uri;

  return (
    <div
      role="img"
      aria-label="QR code for authenticator enrolment. Scan it, or use the setup key beside it."
      style={box}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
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
