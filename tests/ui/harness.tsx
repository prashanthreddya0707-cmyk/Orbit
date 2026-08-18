import React from 'react';
import { render, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

  const result = render(
    <ScreenStateProvider initialState={state}>
      <SessionProvider initialSession={session} initialOnboarded={onboarded}>
        <ToastProvider>{ui}</ToastProvider>
      </SessionProvider>
    </ScreenStateProvider>,
  );

  return { ...result, user: userEvent.setup() };
}

export const noop = () => {};

export { ADMIN_SESSION, ADMIN_SESSION_AAL1, STUDENT_SESSION };
