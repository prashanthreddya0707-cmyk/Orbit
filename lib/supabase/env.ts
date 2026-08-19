/**
 * Environment resolution for the Supabase clients.
 *
 * Next.js inlines `process.env.NEXT_PUBLIC_*` at build time, so these have to be
 * referenced as full static property accesses — a computed lookup like
 * `process.env[name]` is not substituted and silently yields `undefined` in the
 * browser bundle. That is why this reads verbose rather than being a loop.
 *
 * These are functions rather than module-level constants so that a missing value
 * throws when a client is actually constructed, not when the module is first
 * imported. Importing is something a test file or a tree-shaken barrel does
 * incidentally; constructing a client is a deliberate act that genuinely needs
 * the configuration.
 */
function required(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(
      `${name} is not set. Copy .env.example to .env.local and fill in the ` +
        'project URL and anon key from the Supabase dashboard.',
    );
  }
  return value;
}

export function supabaseUrl(): string {
  return required(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL');
}

export function supabaseAnonKey(): string {
  return required(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, 'NEXT_PUBLIC_SUPABASE_ANON_KEY');
}
