'use client';

import { useCallback } from 'react';
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';

/**
 * The one read hook, replacing Phase 2's `useFixtureData`.
 *
 * The returned shape is deliberately the same `{ data, loading, error, reload }`
 * Phase 2's screens already destructure, plus `isFetching`, so the swap did not
 * have to reach into 22 screens' render logic.
 *
 * `loading` is `isPending`, NOT `isFetching`. That distinction is the whole
 * point: `isPending` is true only while there is no data at all, so a refetch
 * after a mutation keeps the previous data on screen instead of unmounting the
 * screen and flashing a skeleton — which is exactly the bug Phase 2 found and
 * fixed by hand, now expressed in the library's own vocabulary. Screens that
 * genuinely want to show background activity read `isFetching`.
 */
export interface AsyncResult<T> {
  data: T | undefined;
  loading: boolean;
  isFetching: boolean;
  error: Error | null;
  reload: () => void;
}

export interface OrbitQueryOptions {
  /** Skip the request entirely — for queries that depend on an id not yet known. */
  enabled?: boolean;
  /** Milliseconds the result stays fresh. Defaults to the client-wide 30s. */
  staleTime?: number;
  /** Retries before the error surfaces. Defaults to 1. */
  retry?: number;
}

export function useOrbitQuery<T>(
  key: QueryKey,
  loader: () => Promise<T>,
  options: OrbitQueryOptions = {},
): AsyncResult<T> {
  const client = useQueryClient();

  const query = useQuery({
    queryKey: key,
    queryFn: loader,
    enabled: options.enabled ?? true,
    // Retry and network-mode defaults live on the QueryClient (see
    // lib/state/query-provider.tsx) rather than being forced here, so a test
    // harness can turn retries off without every screen waiting out a backoff.
    // `retry` is still accepted per call for the rare query that wants more.
    ...(options.retry === undefined ? {} : { retry: options.retry }),
    ...(options.staleTime === undefined ? {} : { staleTime: options.staleTime }),
  });

  const reload = useCallback(() => {
    void client.invalidateQueries({ queryKey: key });
  }, [client, key]);

  return {
    data: query.data,
    // A disabled query is pending forever by definition; reporting that as
    // "loading" would leave the screen in a skeleton it can never leave.
    loading: query.isPending && (options.enabled ?? true),
    isFetching: query.isFetching,
    error: (query.error as Error | null) ?? null,
    reload,
  };
}

/**
 * Targeted invalidation for mutation call sites.
 *
 * Every mutation says which keys it affects rather than refetching everything —
 * §5's requirement, and the reason `qk` mirrors the data-layer modules.
 */
export function useInvalidate(): (...keys: QueryKey[]) => Promise<void> {
  const client = useQueryClient();
  return useCallback(
    async (...keys: QueryKey[]) => {
      await Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
    },
    [client],
  );
}
