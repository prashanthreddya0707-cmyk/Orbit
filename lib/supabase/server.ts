import { cookies } from 'next/headers';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAnonKey, supabaseUrl } from './env';

/**
 * The server client, for server components, route handlers and server actions.
 *
 * It reads the auth cookie the browser client wrote, so `getUser()` here returns
 * the same person the client-side screens see. It still uses the anon key: the
 * point of a server client is cookie access, not elevated privilege — RLS
 * applies exactly as it does in the browser, which is what makes it safe to use
 * for rendering a user's own data.
 *
 * `setAll` is wrapped in try/catch because Next.js forbids writing cookies from
 * a server *component* (only actions and route handlers may). When a token
 * refresh happens mid-render the write throws, and swallowing it is correct:
 * the refreshed token is still in memory for this render, and the browser client
 * will persist its own refresh on the next client-side call. Rethrowing would
 * turn a routine token rotation into a 500.
 */
export function getServerClient(): SupabaseClient {
  const cookieStore = cookies();

  return createServerClient(supabaseUrl(), supabaseAnonKey(), {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server component render — see the note above.
        }
      },
    },
  });
}
