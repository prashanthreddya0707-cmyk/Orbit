'use client';

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAnonKey, supabaseUrl } from './env';

/**
 * The browser client.
 *
 * `createBrowserClient` writes the auth session to cookies rather than
 * localStorage, which is the whole point of using `@supabase/ssr`: the server
 * client reads those same cookies, so a server component and a client component
 * agree about who is signed in without the page having to hand a token across
 * the boundary itself.
 *
 * Only the URL and the anon key are used here. `SUPABASE_SERVICE_ROLE_KEY` is
 * never read in this file, in anything this file imports, or in anything that
 * imports it — it bypasses RLS entirely, and a browser bundle is the one place
 * it must never appear. `tests/security/no-service-role-in-client.test.ts`
 * enforces that mechanically rather than by convention.
 */
let cached: SupabaseClient | undefined;

export function getBrowserClient(): SupabaseClient {
  // One instance per tab. A second client would keep its own copy of the
  // session and the two would drift apart after a token refresh, which shows up
  // as a screen that intermittently 401s while its neighbour is fine.
  if (!cached) {
    cached = createBrowserClient(supabaseUrl(), supabaseAnonKey());
  }
  return cached;
}

/** Test-only: drops the memoised client so a suite can swap the env under it. */
export function resetBrowserClient(): void {
  cached = undefined;
}
