/**
 * Fixture calls are async and can be told to fail.
 *
 * Every data-layer function returns a Promise even though the fixture store is
 * synchronous, because Phase 3's versions will be genuinely async. Screens that
 * assume synchronous data would all need rewriting at swap time.
 *
 * Latency is zero by default so tests do not have to wait; a screen forced into
 * its loading state never resolves, and one forced into error rejects.
 */
export type ForcedState = 'default' | 'loading' | 'empty' | 'error' | 'success';

let forced: ForcedState = 'default';

export function setForcedState(state: ForcedState): void {
  forced = state;
}

export function getForcedState(): ForcedState {
  return forced;
}

/** Thrown by the data layer when a screen is forced into its error state. */
export class FixtureError extends Error {
  constructor(message = 'fixture: forced error state') {
    super(message);
    this.name = 'FixtureError';
  }
}

export async function resolveFixture<T>(value: T, emptyValue?: T): Promise<T> {
  if (forced === 'error') throw new FixtureError();
  if (forced === 'loading') return new Promise<T>(() => { /* never settles */ });
  if (forced === 'empty' && emptyValue !== undefined) return emptyValue;
  return value;
}
