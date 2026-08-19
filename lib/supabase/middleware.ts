import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { supabaseAnonKey, supabaseUrl } from './env';

/**
 * Refreshes the auth session on every request and mirrors any rotated cookies
 * onto both the outgoing response and the request the app is about to render
 * against. Without the request-side write, a refresh performed here would not
 * be visible to the server components rendering in the same pass, and the first
 * render after a token rotation would see a signed-out user.
 *
 * `getUser()` — not `getSession()` — is deliberate. `getSession()` reads the
 * cookie and trusts it; `getUser()` revalidates against the Auth server, which
 * is the check that actually matters on the server side, where a cookie could
 * have been forged.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl(), supabaseAnonKey(), {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  await supabase.auth.getUser();

  return response;
}
