#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# LOCAL TEST HARNESS ONLY — the environment the Playwright run needs.
# ---------------------------------------------------------------------------
# Mints the anon and service_role keys for the local stack. These are JWTs
# signed with the stack's own test secret and are worthless anywhere else; the
# hosted project's keys are never used here and never printed.
# ---------------------------------------------------------------------------
set -euo pipefail

JWT_SECRET="${JWT_SECRET:-orbit-local-stack-jwt-secret-value-32b}"

mint() {
  node -e "
    const { createHmac } = require('crypto');
    const b = (x) => Buffer.from(x).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const h = b(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const p = b(JSON.stringify({ role: '$1', iat: now, exp: now + 86400 }));
    const s = createHmac('sha256', '${JWT_SECRET}').update(h + '.' + p).digest('base64url');
    process.stdout.write(h + '.' + p + '.' + s);
  "
}

export ORBIT_STACK_URL="${ORBIT_STACK_URL:-http://127.0.0.1:54321}"
export ORBIT_STACK_ANON_KEY="$(mint anon)"
export ORBIT_STACK_SERVICE_KEY="$(mint service_role)"
export NEXT_PUBLIC_SUPABASE_URL="$ORBIT_STACK_URL"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="$ORBIT_STACK_ANON_KEY"
# A throwaway 32-byte base64 value so the API-key route handler can start. It
# encrypts nothing that outlives this test run.
export ORBIT_ENCRYPTION_KEY="${ORBIT_ENCRYPTION_KEY:-dGVzdC1lbmNyeXB0aW9uLWtleS0zMi1ieXRlcy0hIQ==}"
