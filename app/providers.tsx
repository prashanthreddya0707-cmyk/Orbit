'use client';

import React, { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { ErrorBoundary } from '@/components/app/ErrorBoundary';
import { ScreenStateProvider, SCREEN_STATES, type ScreenState } from '@/lib/state/screen-state';
import { SessionProvider } from '@/lib/state/session';
import { QueryProvider } from '@/lib/state/query-provider';
import { SessionTracker } from '@/lib/state/session-tracker';
import { ToastProvider } from '@/lib/state/toast';

/**
 * Application providers.
 *
 * QueryProvider is outermost of the stateful ones because SessionProvider now
 * clears the query cache on sign-out — it needs a client above it.
 *
 * The session no longer starts populated. Phase 3 restores it from the real
 * Supabase auth cookie, so a hard reload lands the user back where they were and
 * a signed-out visitor sees the login screen, both for real.
 */
function ProvidersInner({ children }: { children: React.ReactNode }) {
  const params = useSearchParams();

  // The `?state=` switcher is a development tool for exercising the five screen
  // states, not a feature. In production the parameter is ignored entirely, so a
  // shared link cannot put somebody else's app into a fake error state.
  const requested = process.env.NODE_ENV === 'production' ? null : params.get('state');
  const initialState: ScreenState =
    requested && (SCREEN_STATES as readonly string[]).includes(requested)
      ? (requested as ScreenState)
      : 'default';

  return (
    <QueryProvider>
      <ScreenStateProvider initialState={initialState}>
        <SessionProvider>
          <ToastProvider>
            <SessionTracker />
            <ErrorBoundary>{children}</ErrorBoundary>
          </ToastProvider>
        </SessionProvider>
      </ScreenStateProvider>
    </QueryProvider>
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
