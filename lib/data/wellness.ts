import type { WellnessEntriesRow, WellnessGoalsRow, WellnessMetric } from '@/lib/types/database';
import { db, notifyChanged, nowISO } from './store';
import { fixtureId, FIXTURE_USER_ID } from './ids';
import { resolveFixture } from './latency';
import { addDays, today } from '@/lib/utils/date';
import {
  DEFAULT_WELLNESS_GOALS, evaluateWellnessRisk, wellnessBreakdown,
  type WellnessBreakdown, type WellnessGoals, type WellnessRisk,
} from './wellness-score';

/**
 * Wellness.
 *
 * PHASE 3 MAP
 *   getWellnessEntry   -> supabase.from('wellness_entries').select('*').eq('entry_date', date).maybeSingle()
 *   logWellness        -> supabase.rpc('log_wellness', { p_metric, p_amount, p_date })
 *   getWellnessScore   -> supabase.rpc('wellness_score', { p_user_id, p_date })
 *   listWellnessScores -> supabase.from('wellness_scores').select('*').gte('entry_date', from)
 *   getWellnessGoals   -> supabase.from('wellness_goals').select('*').maybeSingle()
 *   updateWellnessGoals-> supabase.from('wellness_goals').upsert({...})
 *   getWellnessRisk    -> derived client-side from wellness_scores; the backend also
 *                         writes a `wellness_risk` notification, so Phase 3 may read
 *                         notifications instead. Both use the same precedence.
 */

/** Mirrors a row of the `wellness_scores` view. */
export type WellnessScoreRow = WellnessBreakdown &
  WellnessGoals & {
    entry_date: string;
    sleep_hours: number;
    water_glasses: number;
    exercise_minutes: number;
    steps: number;
  };

export async function getWellnessGoals(): Promise<WellnessGoalsRow> {
  const row = db().wellness_goals.find((g) => g.user_id === FIXTURE_USER_ID);
  if (row) return resolveFixture(row);
  const now = nowISO();
  const created: WellnessGoalsRow = {
    user_id: FIXTURE_USER_ID, ...DEFAULT_WELLNESS_GOALS, created_at: now, updated_at: now,
  };
  db().wellness_goals.push(created);
  return resolveFixture(created);
}

export async function updateWellnessGoals(patch: Partial<WellnessGoals>): Promise<WellnessGoalsRow> {
  const row = db().wellness_goals.find((g) => g.user_id === FIXTURE_USER_ID);
  if (!row) throw new Error('wellness goals not found');
  Object.assign(row, patch, { updated_at: nowISO() });
  notifyChanged();
  return resolveFixture(row);
}

export async function getWellnessEntry(date: string = today()): Promise<WellnessEntriesRow | null> {
  return resolveFixture(db().wellness_entries.find((w) => w.entry_date === date) ?? null, null);
}

/**
 * Logging is an upsert against today's row, exactly as `log_wellness` is:
 * sleep replaces (it measures one night), the other three accumulate.
 */
export async function logWellness(
  metric: WellnessMetric,
  amount: number,
  date: string = today(),
): Promise<WellnessEntriesRow> {
  const store = db();
  let entry = store.wellness_entries.find((w) => w.entry_date === date);
  if (!entry) {
    const now = nowISO();
    entry = {
      id: fixtureId('well'),
      user_id: FIXTURE_USER_ID,
      entry_date: date,
      sleep_hours: 0, water_glasses: 0, exercise_minutes: 0, steps: 0,
      created_at: now, updated_at: now,
    };
    store.wellness_entries.push(entry);
  }
  if (metric === 'sleep') entry.sleep_hours = amount;
  if (metric === 'water') entry.water_glasses += amount;
  if (metric === 'exercise') entry.exercise_minutes += amount;
  if (metric === 'steps') entry.steps += amount;
  entry.updated_at = nowISO();
  notifyChanged();
  return resolveFixture(entry);
}

export async function getWellnessScore(date: string = today()): Promise<number> {
  const entry = db().wellness_entries.find((w) => w.entry_date === date) ?? null;
  const goals = db().wellness_goals.find((g) => g.user_id === FIXTURE_USER_ID);
  return resolveFixture(wellnessBreakdown(entry, goals ?? DEFAULT_WELLNESS_GOALS).score, 0);
}

export async function listWellnessScores(
  from = addDays(today(), -6),
  to = today(),
): Promise<WellnessScoreRow[]> {
  const goals = db().wellness_goals.find((g) => g.user_id === FIXTURE_USER_ID) ?? DEFAULT_WELLNESS_GOALS;
  const rows = db()
    .wellness_entries.filter((w) => w.entry_date >= from && w.entry_date <= to)
    .sort((a, b) => a.entry_date.localeCompare(b.entry_date))
    .map((w) => ({
      entry_date: w.entry_date,
      sleep_hours: w.sleep_hours,
      water_glasses: w.water_glasses,
      exercise_minutes: w.exercise_minutes,
      steps: w.steps,
      sleep_goal_hours: goals.sleep_goal_hours,
      water_goal_glasses: goals.water_goal_glasses,
      exercise_goal_minutes: goals.exercise_goal_minutes,
      steps_goal: goals.steps_goal,
      ...wellnessBreakdown(w, goals),
    }));
  return resolveFixture(rows, []);
}

export async function getWellnessRisk(): Promise<WellnessRisk | null> {
  const scores = await listWellnessScores(addDays(today(), -13));
  return evaluateWellnessRisk(
    scores.map((s) => ({
      entry_date: s.entry_date,
      sleep_hours: s.sleep_hours,
      water_glasses: s.water_glasses,
      score: s.score,
    })),
  );
}

/**
 * "What's Affecting You Today?" — the cross-metric insight.
 *
 * Rule (ours; the handoff shows example output rather than a formula): name the
 * metric furthest below its goal by proportion, and connect it to the second
 * furthest, because the card's job is to explain one thing rather than list four.
 */
export async function getWellnessInsight(date: string = today()): Promise<string | null> {
  const entry = await getWellnessEntry(date);
  if (!entry) return null;
  const goals = db().wellness_goals.find((g) => g.user_id === FIXTURE_USER_ID) ?? DEFAULT_WELLNESS_GOALS;

  const ratios = (
    [
      { metric: 'sleep', label: 'sleep', ratio: entry.sleep_hours / goals.sleep_goal_hours },
      { metric: 'water', label: 'water intake', ratio: entry.water_glasses / goals.water_goal_glasses },
      { metric: 'exercise', label: 'exercise', ratio: entry.exercise_minutes / goals.exercise_goal_minutes },
      { metric: 'steps', label: 'step count', ratio: entry.steps / goals.steps_goal },
    ] satisfies { metric: WellnessMetric; label: string; ratio: number }[]
  ).sort((a, b) => a.ratio - b.ratio);

  const worst = ratios[0]!;
  const second = ratios[1]!;
  if (worst.ratio >= 1) {
    return 'Every metric is at or above its goal today. Whatever you changed, keep it.';
  }
  return `Your ${worst.label} is the furthest from its goal today, and your ${second.label} is the next one down. Fixing ${worst.label} first tends to pull the rest up with it — they move together on your best days.`;
}

/**
 * "Your One Thing Today" — the single most impactful wellness recommendation.
 * Same ranking as the insight, expressed as one concrete action.
 */
export async function getOneThingToday(date: string = today()): Promise<string | null> {
  const entry = await getWellnessEntry(date);
  if (!entry) return null;
  const goals = db().wellness_goals.find((g) => g.user_id === FIXTURE_USER_ID) ?? DEFAULT_WELLNESS_GOALS;

  const gaps = [
    { metric: 'sleep' as const, ratio: entry.sleep_hours / goals.sleep_goal_hours,
      action: `Get to bed early enough for ${goals.sleep_goal_hours} hours. It is the metric everything else on this page follows.` },
    { metric: 'water' as const, ratio: entry.water_glasses / goals.water_goal_glasses,
      action: `Drink ${Math.max(1, goals.water_goal_glasses - entry.water_glasses)} more glasses of water before the evening.` },
    { metric: 'exercise' as const, ratio: entry.exercise_minutes / goals.exercise_goal_minutes,
      action: `Add ${Math.max(1, goals.exercise_goal_minutes - entry.exercise_minutes)} minutes of movement — a short walk counts.` },
    { metric: 'steps' as const, ratio: entry.steps / goals.steps_goal,
      action: `You are ${Math.max(0, goals.steps_goal - entry.steps).toLocaleString()} steps short. One walk between classes closes it.` },
  ].sort((a, b) => a.ratio - b.ratio);

  const worst = gaps[0]!;
  if (worst.ratio >= 1) return 'You are on top of all four metrics today. Rest is the recommendation.';
  return worst.action;
}
