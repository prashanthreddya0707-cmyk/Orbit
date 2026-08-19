import React from 'react';
import { render, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScreenStateProvider, type ScreenState } from '@/lib/state/screen-state';
import { SessionProvider, ADMIN_SESSION, ADMIN_SESSION_AAL1, STUDENT_SESSION } from '@/lib/state/session';
import { ToastProvider } from '@/lib/state/toast';
import type { Session } from '@/lib/data/auth';

/**
 * Renders a screen inside the same providers the app uses.
 *
 * Tests drive the state switcher exactly as a person does — by mounting inside
 * ScreenStateProvider with an initial state — rather than through a test-only
 * backdoor that could drift from the real path.
 *
 * The QueryClient is built per render with retries off and no caching between
 * tests. Retries would turn an asserted failure into a three-second wait, and a
 * shared cache would let one test's rows appear in the next one's screen.
 */
export function renderScreen(
  ui: React.ReactElement,
  options: {
    state?: ScreenState;
    session?: Session | null;
    onboarded?: boolean;
  } = {},
): RenderResult & { user: ReturnType<typeof userEvent.setup> } {
  const { state = 'default', session = STUDENT_SESSION, onboarded = true } = options;

  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });

  const result = render(
    <QueryClientProvider client={client}>
      <ScreenStateProvider initialState={state}>
        <SessionProvider initialSession={session} initialOnboarded={onboarded}>
          <ToastProvider>{ui}</ToastProvider>
        </SessionProvider>
      </ScreenStateProvider>
    </QueryClientProvider>,
  );

  return { ...result, user: userEvent.setup() };
}

export const noop = () => {};

export { ADMIN_SESSION, ADMIN_SESSION_AAL1, STUDENT_SESSION };
