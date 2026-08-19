'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

/**
 * The "force a screen into a state" mechanism.
 *
 * Ambiguity §9 asks us to pick one and document it. This is a React context
 * seeded from a `?state=` URL parameter, with a dev-only floating switcher that
 * writes to it. Three reasons for that shape over the alternatives:
 *
 *  - a URL parameter makes any state shareable and survives a refresh, which is
 *    what someone reviewing the build actually wants;
 *  - a context means tests drive it exactly as a human does — render the screen
 *    inside the provider with an initial state — rather than through a
 *    test-only backdoor that could drift from the real path;
 *  - forcing is applied by `ScreenStates` itself rather than by the data layer,
 *    so it works identically now that the data layer talks to a real Supabase
 *    project. Phase 2's version also pushed the value into the fixture layer to
 *    make promises genuinely hang or reject; there is nothing to push into any
 *    more, and nothing was lost, because `ScreenStates` was always the component
 *    that decided what to render.
 *
 * Phase 3 gates this to non-production (see app/providers.tsx): it is a
 * development tool, and a shared `?state=error` link must not be able to put a
 * real user's app into a fake failure.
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

/** The dev-only switcher. Renders nothing in a production build. */
export function ScreenStateSwitcher() {
  const { state, setState } = useScreenState();
  if (process.env.NODE_ENV === 'production') return null;
  return (
    <div className="statebar" role="group" aria-label="Force screen state">
      {SCREEN_STATES.map((s) => (
        <button
          key={s}
          type="button"
          className="statebar__btn"
          aria-pressed={state === s}
          onClick={() => setState(s)}
        >
          {s}
        </button>
      ))}
    </div>
  );
}
