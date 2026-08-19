import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

/**
 * §6.8 — real-browser end-to-end coverage.
 *
 * The app under test is a real `next build && next start` against the local
 * Supabase-compatible stack (scripts/local-stack.sh), so every journey below
 * travels real HTTP to real GoTrue and real PostgREST with real RLS.
 *
 * Chromium is the pre-installed browser in this environment; there is no WebKit
 * or Firefox binary available here, which the Phase 3 handoff states as a
 * limitation rather than leaving implied by the absence of projects.
 *
 * `executablePath` is pinned because the installed @playwright/test expects a
 * newer browser build than the image ships, and this environment forbids
 * downloading one. Falling back to Playwright's own resolution when the pinned
 * path is absent keeps the config working on a normal machine.
 *
 * Workers are pinned to 1. The journeys share one database and several of them
 * assert on counts, so running them concurrently would make the suite
 * intermittently wrong in a way that has nothing to do with the app.
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
const chromiumPath = existsSync(PREINSTALLED_CHROMIUM) ? PREINSTALLED_CHROMIUM : undefined;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 15_000 },

  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // The app talks to 127.0.0.1; the proxy this environment sets globally
    // would otherwise intercept those requests.
    ignoreHTTPSErrors: true,
  },

  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        launchOptions: { executablePath: chromiumPath },
      },
    },
    {
      // The mobile breakpoint the design system specifies.
      name: 'mobile',
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 390, height: 844 },
        launchOptions: { executablePath: chromiumPath },
      },
    },
  ],

  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: true,
    timeout: 180_000,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: process.env.ORBIT_STACK_URL ?? 'http://127.0.0.1:54321',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.ORBIT_STACK_ANON_KEY ?? '',
      ORBIT_ENCRYPTION_KEY: process.env.ORBIT_ENCRYPTION_KEY ?? 'dGVzdC1lbmNyeXB0aW9uLWtleS0zMi1ieXRlcy0h',
    },
  },
});
