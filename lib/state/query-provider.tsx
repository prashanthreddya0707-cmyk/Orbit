'use client';

import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The TanStack Query client.
 *
 * Created inside a `useState` initialiser rather than at module scope: a
 * module-scoped client is shared across every request on the server, which in a
 * multi-user app means one person's cached rows can be rendered into another
 * person's HTML. One client per browser session is the only safe shape here.
 *
 * Defaults, and why:
 *  - `staleTime: 30_000` — screens re-mount constantly as the user navigates,
 *    and refetching every list on every back-navigation is a lot of requests for
 *    data that has not changed. Anything a mutation touches is invalidated
 *    explicitly, so this delays only *unprompted* refetches.
 *  - `retry: 1` — one retry absorbs a dropped connection; more turns a genuine
 *    RLS denial or a 404 into four round trips before the user sees the error.
 *  - `refetchOnWindowFocus: false` — the app is used in long sessions with the
 *    tab left open, and a burst of refetches every time the user alt-tabs back
 *    is noise, not freshness. Session tracking already reacts to focus.
 *  - `networkMode: 'always'` — the default pauses a failed query rather than
 *    failing it when the browser looks offline, which leaves the screen on its
 *    skeleton with nothing to click. Failing is the useful answer.
 */
export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: 1,
        refetchOnWindowFocus: false,
        networkMode: 'always',
      },
      mutations: { retry: 0, networkMode: 'always' },
    },
  });
}

export function QueryProvider({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(makeQueryClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
