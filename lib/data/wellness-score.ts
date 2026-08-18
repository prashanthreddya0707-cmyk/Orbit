import type { WellnessEntriesRow, WellnessGoalsRow } from '@/lib/types/database';

/**
 * The wellness score, mirroring the Phase 1 database function exactly.
 *
 *   score = Σ over {sleep, water, exercise, steps} of round(least(actual/goal, 1) × 25)
 *
 * Two details matter for parity with the backend:
 *
 *  - Over-achievement is clamped per metric, so 9 glasses against an 8-glass
 *    goal still scores 25, not 28.
 *  - Postgres `round()` rounds halves away from zero, which JavaScript's
 *    Math.round also does for positive numbers — so the two agree, including on
 *    the exact .5 case (7,200 of 8,000 steps scores 23, not 22).
 *
 * The default goals are the Phase 1 column defaults: 8h / 8 glasses / 30 min /
 * 8,000 steps. The design handoff README quotes 60 min and 10,000 steps in one
 * place, but its own on-screen copy and the shipped database both say 30 and
 * 8,000; the database wins, since Phase 3 will read these values from it.
 */
export const DEFAULT_WELLNESS_GOALS = {
  sleep_goal_hours: 8,
  water_goal_glasses: 8,
  exercise_goal_minutes: 30,
  steps_goal: 8000,
} as const;

export function metricPoints(actual: number, goal: number): number {
  if (!goal || goal <= 0) return 0;
  if (!actual || actual <= 0) return 0;
  return Math.round(Math.min(actual / goal, 1) * 25);
}

export type WellnessGoals = Pick<
  WellnessGoalsRow,
  'sleep_goal_hours' | 'water_goal_glasses' | 'exercise_goal_minutes' | 'steps_goal'
>;

export type WellnessBreakdown = {
  sleep_points: number;
  water_points: number;
  exercise_points: number;
  steps_points: number;
  score: number;
};

export function wellnessBreakdown(
  entry: Pick<WellnessEntriesRow, 'sleep_hours' | 'water_glasses' | 'exercise_minutes' | 'steps'> | null,
  goals: WellnessGoals = DEFAULT_WELLNESS_GOALS,
): WellnessBreakdown {
  if (!entry) {
    return { sleep_points: 0, water_points: 0, exercise_points: 0, steps_points: 0, score: 0 };
  }
  const sleep_points = metricPoints(entry.sleep_hours, goals.sleep_goal_hours);
  const water_points = metricPoints(entry.water_glasses, goals.water_goal_glasses);
  const exercise_points = metricPoints(entry.exercise_minutes, goals.exercise_goal_minutes);
  const steps_points = metricPoints(entry.steps, goals.steps_goal);
  return {
    sleep_points,
    water_points,
    exercise_points,
    steps_points,
    score: sleep_points + water_points + exercise_points + steps_points,
  };
}

/**
 * The Wellness Risk rules, in the same precedence the backend uses: sleep
 * first, then water, then the general score. Only the most specific qualifying
 * risk is surfaced, which is what keeps the dashboard, the bot and any future
 * surface agreeing on which risk is "the" risk.
 */
export type WellnessRisk = { kind: 'sleep' | 'water' | 'score'; days: number; title: string; body: string };

export function evaluateWellnessRisk(
  history: { entry_date: string; sleep_hours: number; water_glasses: number; score: number }[],
): WellnessRisk | null {
  // Most recent first; a gap in the log breaks a run, so days must be contiguous.
  const sorted = [...history].sort((a, b) => (a.entry_date < b.entry_date ? 1 : -1));

  const run = (predicate: (d: (typeof sorted)[number]) => boolean): number => {
    let n = 0;
    for (const day of sorted) {
      if (!predicate(day)) break;
      n += 1;
    }
    return n;
  };

  const sleepRun = run((d) => d.sleep_hours < 7);
  if (sleepRun >= 4) {
    return {
      kind: 'sleep',
      days: sleepRun,
      title: 'Sleep is slipping',
      body: `You have logged under 7 hours of sleep ${sleepRun} nights running. Short sleep is usually the first thing that drags the rest of your day down.`,
    };
  }

  const waterRun = run((d) => d.water_glasses < 8);
  if (waterRun >= 4) {
    return {
      kind: 'water',
      days: waterRun,
      title: 'Hydration is low',
      body: `You have been under 8 glasses of water for ${waterRun} days in a row. Try front-loading a couple of glasses before midday.`,
    };
  }

  const scoreRun = run((d) => d.score < 80);
  if (scoreRun >= 5) {
    return {
      kind: 'score',
      days: scoreRun,
      title: 'Your wellness score is trending down',
      body: `Your wellness score has been under 80 for ${scoreRun} days straight. Pick one metric to fix rather than all four.`,
    };
  }

  return null;
}
