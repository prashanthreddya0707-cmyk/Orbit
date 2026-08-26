'use client';

import React, { createContext, useContext, useMemo, useState } from 'react';

/**
 * The "force a screen into a state" mechanism.
 *
 * Ambiguity §9 asks us to pick one and document it. This is a React context
 * seeded from a `?state=` URL parameter. Two reasons for that shape over the
 * alternatives:
 *
 *  - a URL parameter makes any state shareable and survives a refresh, which is
 *    what someone reviewing the build actually wants;
 *  - a context means tests drive it exactly as a human does — render the screen
 *    inside the provider with an initial state — rather than through a
 *    test-only backdoor that could drift from the real path;
 *
 * forcing is applied by `ScreenStates` itself rather than by the data layer, so
 * it works identically now that the data layer talks to a real Supabase
 * project.
 *
 * Phase 3 gated the `?state=` parameter to non-production (see
 * app/providers.tsx) so a shared `?state=error` link could not put a real
 * user's app into a fake failure. The on-screen switcher that wrote to this
 * context has since been removed outright — even dev-gated, it was rendering
 * in every environment testers actually used (`next dev`), so the only fix
 * that matched what was asked was to delete it rather than re-gate it. The
 * `?state=` parameter itself stays for tests and for anyone who explicitly
 * wants to drive a screen into a given state from a non-production URL.
 */
export const SCREEN_STATES = ['default', 'loading', 'empty', 'error', 'success'] as const;
export type ScreenState = (typeof SCREEN_STATES)[number];

interface ScreenStateContextValue {
  state: ScreenState;
  setState: (state: ScreenState) => void;
}

const ScreenStateContext = createContext<ScreenStateContextValue>({
  state: 'default',
  setState: () => {},
});

export function ScreenStateProvider({
  children,
  initialState = 'default',
}: {
  children: React.ReactNode;
  initialState?: ScreenState;
}) {
  const [state, setState] = useState<ScreenState>(initialState);

  const value = useMemo(() => ({ state, setState }), [state, setState]);

  return <ScreenStateContext.Provider value={value}>{children}</ScreenStateContext.Provider>;
}

export function useScreenState(): ScreenStateContextValue {
  return useContext(ScreenStateContext);
}
