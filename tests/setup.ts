/**
 * Vitest global setup.
 *
 * The DOM matchers and cleanup only apply to the jsdom suites; importing them
 * unconditionally would fail in the Node-environment database suites, so the
 * setup detects the environment first.
 *
 * Phase 3 note: the fixture store is gone, so the jsdom suites now drive the
 * real data layer against the local Supabase-compatible stack. Each UI test file
 * arranges its own world through `tests/ui/world.ts`; this file only installs
 * the matchers and the per-test cleanup.
 */
const isDom = typeof window !== 'undefined' && typeof document !== 'undefined';

if (isDom) {
  // jsdom ships its own TextEncoder/TextDecoder, and the Uint8Array they
  // produce belongs to the jsdom realm. Libraries that check `instanceof
  // Uint8Array` — jose, when signing the test JWTs — reject it. Restoring
  // Node's implementations makes the realms agree.
  const { TextEncoder, TextDecoder } = await import('node:util');
  Object.assign(globalThis, { TextEncoder, TextDecoder });

  await import('@testing-library/jest-dom/vitest');
  const { cleanup } = await import('@testing-library/react');
  const { afterEach } = await import('vitest');

  afterEach(() => {
    cleanup();
  });
}

export {};
