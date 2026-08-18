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
    // The database suites share one cluster and manipulate role/JWT state, so
    // files must not run against each other concurrently.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
