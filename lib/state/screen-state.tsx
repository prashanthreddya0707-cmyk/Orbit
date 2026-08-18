'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { setForcedState, type ForcedState } from '@/lib/data/latency';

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
 *  - the provider also pushes the value into the fixture data layer, so a
 *    forced `loading` really does leave promises unsettled and a forced `error`
 *    really does reject, instead of screens faking a spinner.
 */
export const SCREEN_STATES = ['default', 'loading', 'empty', 'error', 'success'] as const;
export type ScreenState = ForcedState;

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
  const [state, setStateRaw] = useState<ScreenState>(initialState);

  // Keep the data layer in step on the first render as well as on change, so a
  // screen rendered directly at `state="error"` sees rejecting fixtures.
  if (typeof window !== 'undefined' || true) setForcedState(state);

  const setState = useCallback((next: ScreenState) => {
    setForcedState(next);
    setStateRaw(next);
  }, []);

  const value = useMemo(() => ({ state, setState }), [state, setState]);

  return <ScreenStateContext.Provider value={value}>{children}</ScreenStateContext.Provider>;
}

export function useScreenState(): ScreenStateContextValue {
  return useContext(ScreenStateContext);
}

/** The dev-only switcher. Rendered by the app shell, never in production builds. */
export function ScreenStateSwitcher() {
  const { state, setState } = useScreenState();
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
