/**
 * The data layer.
 *
 * Every screen reads and writes through these modules and never through an
 * inline query of its own. Phase 3 replaced each fixture body with the real
 * Supabase call while every signature, return shape and caller stayed as it was
 * — which is what made the swap mechanical rather than a rewrite.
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

export {
  DataError, NotFoundError, PermissionDeniedError, setDataClient, supabase,
} from '@/lib/supabase/client';

export {
  DEFAULT_WELLNESS_GOALS, metricPoints, wellnessBreakdown, evaluateWellnessRisk,
  type WellnessRisk,
} from './wellness-score';
