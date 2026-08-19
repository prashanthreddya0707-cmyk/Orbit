import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { supabaseAnonKey, supabaseUrl } from '@/lib/supabase/env';

/**
 * POST /api/admin/api-keys — the one server-only route in the app.
 *
 * WHY IT EXISTS (Phase 3 §3 asks for exactly this justification):
 * `add_api_key(p_name, p_provider, p_plaintext_key, p_encryption_key, p_status)`
 * takes the symmetric encryption key as an argument, because Phase 1 chose to
 * encrypt provider keys at rest with a secret the database itself does not
 * store. Calling that RPC from the browser would require shipping
 * `ORBIT_ENCRYPTION_KEY` into the client bundle and putting it in the body of
 * an outbound request — which would defeat the encryption entirely, since the
 * ciphertext and its key would then travel the same wire.
 *
 * WHAT IT DOES NOT DO: it does not use `SUPABASE_SERVICE_ROLE_KEY` and does not
 * elevate anything. It builds an anon-key client carrying the *caller's own*
 * access token, so `is_admin_session()` inside the RPC evaluates that admin's
 * real session and its real `aal` claim. An admin who has only reached aal1, a
 * student, or an unauthenticated caller is refused by the database exactly as
 * they would be calling it directly. The route's only privilege is knowing a
 * secret the browser must not.
 *
 * `runtime = 'nodejs'` is explicit: the encryption key must be read from the
 * server process environment, and the edge runtime's env is a different surface.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Body {
  name?: unknown;
  provider?: unknown;
  plaintext_key?: unknown;
  status?: unknown;
}

const STATUSES = new Set(['active', 'standby', 'revoked']);

export async function POST(request: Request) {
  const encryptionKey = process.env.ORBIT_ENCRYPTION_KEY;
  if (!encryptionKey) {
    // Deliberately not "misconfigured server" with detail — the response goes to
    // a browser. The specifics belong in the server log.
    console.error('ORBIT_ENCRYPTION_KEY is not set; refusing to store an API key.');
    return NextResponse.json(
      { error: 'not_configured', message: 'Key storage is not configured on this server.' },
      { status: 503 },
    );
  }

  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'Invalid request body.' }, { status: 400 });
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const provider = typeof body.provider === 'string' && body.provider.trim() ? body.provider.trim() : null;
  const plaintextKey = typeof body.plaintext_key === 'string' ? body.plaintext_key.trim() : '';
  const status = typeof body.status === 'string' && STATUSES.has(body.status) ? body.status : 'standby';

  if (!name || plaintextKey.length < 8) {
    // The same rule `add_api_key` enforces with errcode 22023. Checking here too
    // means an obviously bad request never reaches the database carrying a
    // secret in its arguments.
    return NextResponse.json(
      { error: 'bad_request', message: 'A name and a key of at least 8 characters are required.' },
      { status: 400 },
    );
  }

  // Anon key + the caller's bearer token. No service role anywhere in this file.
  const supabase = createClient(supabaseUrl(), supabaseAnonKey(), {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase.rpc('add_api_key', {
    p_name: name,
    p_provider: provider,
    p_plaintext_key: plaintextKey,
    p_encryption_key: encryptionKey,
    p_status: status,
  });

  if (error) {
    if (error.code === '42501') {
      return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }
    if (error.code === '22023') {
      return NextResponse.json(
        { error: 'bad_request', message: 'That key looks invalid.' },
        { status: 400 },
      );
    }
    console.error('add_api_key failed:', error.code, error.message);
    return NextResponse.json(
      { error: 'server_error', message: 'That key could not be added.' },
      { status: 500 },
    );
  }

  // The RPC returns a table, so PostgREST hands back an array. It contains only
  // the redacted columns — id, name, provider, last_four, status, created_at —
  // and never `encrypted_key`. Nothing is added to it here.
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    return NextResponse.json(
      { error: 'server_error', message: 'That key could not be added.' },
      { status: 500 },
    );
  }

  return NextResponse.json({ key: row }, { status: 201 });
}
