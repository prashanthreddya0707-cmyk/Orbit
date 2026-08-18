'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribe } from '@/lib/data/store';
import { useScreenState } from './screen-state';

/**
 * Reads from the fixture data layer with loading and error handling.
 *
 * In Phase 3 this hook is replaced by TanStack Query's `useQuery`; the call
 * sites keep the same three-field result, so the swap does not reach into the
 * screens. It deliberately re-runs when the fixture store changes, which is the
 * role cache invalidation will play later.
 */
export interface AsyncResult<T> {
  data: T | undefined;
  loading: boolean;
  error: Error | null;
  reload: () => void;
}

export function useFixtureData<T>(loader: () => Promise<T>, deps: unknown[] = []): AsyncResult<T> {
  const { state } = useScreenState();
  const [data, setData] = useState<T | undefined>(undefined);
  // Tracked in a ref as well as state so the effect can tell a first load from
  // a refetch without adding `data` to its dependencies.
  const dataRef = useRef<T | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [nonce, setNonce] = useState(0);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    // Switching forced state changes what the fixtures return, so previously
    // loaded data is no longer meaningful and the loading state should show.
    dataRef.current = undefined;
    setData(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  useEffect(() => {
    let cancelled = false;
    // Only the first load shows a loading state. A refetch after a mutation
    // keeps the previous data on screen, because flipping `loading` would
    // unmount the whole screen and flash a skeleton every time the user saved
    // anything — and would silently drop any local form state with it.
    // This is the isPending/isFetching split TanStack Query makes in Phase 3.
    setLoading((current) => (dataRef.current === undefined ? true : current));
    setError(null);

    loader()
      .then((value) => {
        if (cancelled) return;
        dataRef.current = value;
        setData(value);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err : new Error(String(err)));
        setLoading(false);
      });

    return () => { cancelled = true; };
    // `state` is a dependency because forcing a screen state changes what the
    // fixture layer returns, so the data must be re-read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce, state, ...deps]);

  // Re-read after any mutation elsewhere in the app.
  useEffect(() => subscribe(reload), [reload]);

  return { data, loading, error, reload };
}
