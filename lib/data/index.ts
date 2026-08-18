/**
 * The data layer.
 *
 * Every screen reads and writes through these modules and never through an
 * inline array of its own, which is what makes the Phase 3 swap mechanical:
 * each function's body is replaced with a Supabase call while its signature,
 * its return shape and every caller stay exactly as they are. The `PHASE 3 MAP`
 * comment at the top of each module names the precise RPC, table or view.
 */
export * as auth from './auth';
export * as tasks from './tasks';
export * as routines from './routines';
export * as wellness from './wellness';
export * as profile from './profile';
export * as notifications from './notifications';
export * as reviews from './reviews';
export * as telegram from './telegram';
export * as legal from './legal';
export * as admin from './admin';

export { setForcedState, getForcedState, FixtureError, type ForcedState } from './latency';
export { resetStore, subscribe, db } from './store';
export { FIXTURE_USER_ID, FIXTURE_ADMIN_ID } from './ids';
export {
  DEFAULT_WELLNESS_GOALS, metricPoints, wellnessBreakdown, evaluateWellnessRisk,
  type WellnessRisk,
} from './wellness-score';
