'use client';

import React, { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { ErrorBoundary } from '@/components/app/ErrorBoundary';
import { ScreenStateProvider, SCREEN_STATES, type ScreenState } from '@/lib/state/screen-state';
import { SessionProvider, STUDENT_SESSION } from '@/lib/state/session';
import { ToastProvider } from '@/lib/state/toast';

/**
 * Application providers.
 *
 * The screen state is seeded from `?state=` so any state is shareable and
 * survives a refresh — see the note in lib/state/screen-state.tsx for why that
 * mechanism was chosen over a dev-only toggle.
 *
 * The session starts populated because Phase 2 has no real auth to sit behind;
 * the login and admin screens still drive the real session transitions, and the
 * route guards read the same state they will in Phase 3.
 */
function ProvidersInner({ children }: { children: React.ReactNode }) {
  const params = useSearchParams();
  const requested = params.get('state');
  const initialState: ScreenState =
    requested && (SCREEN_STATES as readonly string[]).includes(requested)
      ? (requested as ScreenState)
      : 'default';

  return (
    <ScreenStateProvider initialState={initialState}>
      <SessionProvider initialSession={STUDENT_SESSION} initialOnboarded>
        <ToastProvider>
          <ErrorBoundary>{children}</ErrorBoundary>
        </ToastProvider>
      </SessionProvider>
    </ScreenStateProvider>
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  // useSearchParams needs a Suspense boundary in the App Router.
  return (
    <Suspense fallback={null}>
      <ProvidersInner>{children}</ProvidersInner>
    </Suspense>
  );
}
