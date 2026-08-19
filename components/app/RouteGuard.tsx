'use client';

import React from 'react';
import { Lock, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { useSession } from '@/lib/state/session';

/**
 * Route protection.
 *
 * The rules mirror what Phase 1's RLS will actually enforce, so the UI never
 * implies access it cannot back up:
 *
 *   still restoring             -> hold, do not redirect
 *   unauthenticated             -> login
 *   authenticated, unonboarded  -> guided setup (profiles.onboarded_at is null)
 *   student on an admin route   -> permission denied (RLS gives them nothing)
 *   admin at aal1 on admin data -> TOTP challenge, because is_admin_session()
 *                                  requires aal2 and would return no rows
 *
 * The restoring case is not cosmetic. Phase 3 moved the session into a real
 * Supabase auth cookie, and reading it back is asynchronous — so for one render
 * after any hard navigation there is genuinely no session yet. Treating that
 * moment as "signed out" bounced every reload to the login screen and lost the
 * page the user was on, which is exactly what §6.2's persistence requirement is
 * about. The guard holds instead.
 *
 * Redirects are performed by the caller via `onRedirect` rather than by
 * importing next/navigation, which keeps this component testable without a
 * router and lets the route pages own navigation.
 */
export type GuardRequirement = 'public' | 'student' | 'onboarded-student' | 'admin';

export interface RouteGuardProps {
  requires: GuardRequirement;
  onRedirect: (path: string) => void;
  children: React.ReactNode;
}

export function RouteGuard({ requires, onRedirect, children }: RouteGuardProps) {
  const { session, onboarded, restoring } = useSession();

  const redirectTo = React.useMemo(() => {
    if (requires === 'public') return null;
    if (restoring) return null;
    if (!session) return '/login';
    if (requires === 'onboarded-student' && session.role === 'student' && !onboarded) return '/setup';
    return null;
  }, [requires, session, onboarded, restoring]);

  React.useEffect(() => {
    if (redirectTo) onRedirect(redirectTo);
  }, [redirectTo, onRedirect]);

  if (restoring && requires !== 'public') {
    return (
      <div className="state" role="status" aria-busy="true">
        <span className="sr-only">Restoring your session…</span>
      </div>
    );
  }

  if (redirectTo) {
    return (
      <div className="state" role="status">
        <span className="sr-only">Redirecting…</span>
      </div>
    );
  }

  if (requires === 'admin' && session) {
    // A student reaching an admin URL is told plainly, not bounced silently:
    // the database would refuse them, and pretending otherwise would be worse.
    if (session.role !== 'admin') {
      return <PermissionDenied onBack={() => onRedirect('/dashboard')} />;
    }
    // Password-only admin session. The rows behind this screen require aal2.
    if (session.aal !== 'aal2') {
      return <TotpRequired onContinue={() => onRedirect('/admin/login')} />;
    }
  }

  return <>{children}</>;
}

export function PermissionDenied({ onBack }: { onBack?: () => void }) {
  return (
    <Card>
      <div className="state" role="alert">
        <Lock size={48} color="var(--orbit-coral-500)" aria-hidden="true" />
        <h2 className="state__title">You don't have access to this area</h2>
        <p className="state__body">
          The Super Admin console is restricted to platform operators. Your own plans, routines and
          wellness history are unaffected.
        </p>
        {onBack && <Button variant="secondary" onClick={onBack}>Back to your dashboard</Button>}
      </div>
    </Card>
  );
}

export function TotpRequired({ onContinue }: { onContinue?: () => void }) {
  return (
    <Card>
      <div className="state" role="alert">
        <TriangleAlert size={48} color="var(--orbit-coral-500)" aria-hidden="true" />
        <h2 className="state__title">Two-factor verification required</h2>
        <p className="state__body">
          Your password has been accepted, but admin data stays locked until you enter the 6-digit
          code from your authenticator app.
        </p>
        {onContinue && <Button variant="primary" onClick={onContinue}>Enter the code</Button>}
      </div>
    </Card>
  );
}

/** The 404 body, shared by the Next.js not-found route and by tests. */
export function NotFoundState({ onBack }: { onBack?: () => void }) {
  return (
    <Card>
      <div className="state">
        <img src="/assets/mascot-buddy.png" alt="" className="state__art" />
        <h2 className="state__title">That page doesn't exist</h2>
        <p className="state__body">
          The link may be out of date, or the item may have been deleted. Nothing you saved has been lost.
        </p>
        {onBack && <Button variant="primary" onClick={onBack}>Back to your dashboard</Button>}
      </div>
    </Card>
  );
}

/** Shown when a deep link points at something that has since been deleted. */
export function NotFoundResource({ label, onBack }: { label: string; onBack?: () => void }) {
  return (
    <Card>
      <div className="state" role="alert">
        <TriangleAlert size={40} color="var(--text-muted)" aria-hidden="true" />
        <h2 className="state__title">{label} not found</h2>
        <p className="state__body">
          It may have been deleted or moved. Everything else on your plan is unchanged.
        </p>
        {onBack && <Button variant="secondary" onClick={onBack}>Go back</Button>}
      </div>
    </Card>
  );
}
