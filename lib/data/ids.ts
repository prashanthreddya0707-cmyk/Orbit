/**
 * Deterministic id generation for the fixture layer.
 *
 * Real rows get `gen_random_uuid()` from Postgres. Fixtures need ids that are
 * stable across a test run (so assertions can name a row) but still unique per
 * created row, hence a counter rather than randomness.
 */
let counter = 0;

export function fixtureId(prefix: string): string {
  counter += 1;
  const n = String(counter).padStart(12, '0');
  return `${prefix.padEnd(8, '0').slice(0, 8)}-0000-4000-8000-${n}`;
}

export function resetIdCounter(): void {
  counter = 0;
}

/** The signed-in student in every fixture. */
export const FIXTURE_USER_ID = '00000000-0000-4000-8000-000000000001';
/** The Super Admin in every fixture. */
export const FIXTURE_ADMIN_ID = '00000000-0000-4000-8000-000000000002';
