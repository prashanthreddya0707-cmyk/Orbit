/**
 * Vitest global setup.
 *
 * The DOM matchers and cleanup only apply to the jsdom suites; importing them
 * unconditionally would fail in the Node-environment database suites, so the
 * setup detects the environment first.
 */
const isDom = typeof window !== 'undefined' && typeof document !== 'undefined';

if (isDom) {
  await import('@testing-library/jest-dom/vitest');
  const { cleanup } = await import('@testing-library/react');
  const { afterEach, beforeEach } = await import('vitest');
  const { resetStore } = await import('@/lib/data/store');
  const { resetAdminFixtures } = await import('@/lib/data/admin');
  const { resetAdminLockout } = await import('@/lib/data/auth');
  const { setForcedState } = await import('@/lib/data/latency');

  beforeEach(() => {
    // Every UI test starts from the seeded fixture store with no forced state,
    // so one test's mutations cannot leak into the next.
    resetStore();
    resetAdminFixtures();
    resetAdminLockout();
    setForcedState('default');
  });

  afterEach(() => {
    cleanup();
  });
}

export {};
