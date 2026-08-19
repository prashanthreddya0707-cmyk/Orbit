import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, '.') },
  },
  test: {
    globals: true,
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    // The Phase 1 database suites talk to a real PostgreSQL cluster and must run
    // in Node; the Phase 2 UI suites need a DOM. One config, two environments,
    // so `npm test` still runs everything in one pass.
    environment: 'node',
    environmentMatchGlobs: [
      ['tests/ui/**', 'jsdom'],
      ['tests/a11y/**', 'jsdom'],
    ],
    setupFiles: ['tests/setup.ts'],
    // Points every client the suites build at the local Supabase-compatible
    // stack (scripts/local-stack.sh). The anon key is minted at run time by
    // tests/integration/stack.ts; this value only has to be present so that a
    // client constructed incidentally does not throw before the suite has had a
    // chance to install the real one.
    env: {
      NEXT_PUBLIC_SUPABASE_URL:
        process.env.ORBIT_STACK_URL ?? 'http://127.0.0.1:54321',
      NEXT_PUBLIC_SUPABASE_ANON_KEY:
        process.env.ORBIT_STACK_ANON_KEY ?? 'set-at-run-time-by-tests-integration-stack',
    },
    // The database suites share one cluster and manipulate role/JWT state, so
    // files must not run against each other concurrently.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
