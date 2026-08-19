import type { WellnessEntriesRow, WellnessGoalsRow, WellnessMetric } from '@/lib/types/database';
import {
  DataError, NotFoundError, requireAffected, supabase, unwrap, unwrapMaybe,
} from '@/lib/supabase/client';
import { addDays, today } from '@/lib/utils/date';
import {
  DEFAULT_WELLNESS_GOALS, evaluateWellnessRisk,
  type WellnessBreakdown, type WellnessGoals, type WellnessRisk,
} from './wellness-score';

/**
 * Wellness.
 *
 * The scoring formula lives in the database (`wellness_metric_points`, the
 * `wellness_scores` view, `wellness_score()`), and every number this module
 * returns comes from there. `wellness-score.ts` still exists, but only for the
 * optimistic display path described in the Phase 3 handoff — it is not consulted
 * here, so the two cannot silently disagree about what a real score is.
 *
 * `getWellnessRisk`, `getWellnessInsight` and `getOneThingToday` stay
 * client-side: they interpret rows already fetched rather than asking the server
 * a second question.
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
  const { data: auth } = await supabase().auth.getUser();
  if (!auth.user) throw new NotFoundError('Your session');

  const existing = await unwrapMaybe<WellnessGoalsRow>(
    await supabase().from('wellness_goals').select('*').maybeSingle(),
    'Your wellness goals',
  );
  if (existing) return existing;

  // No row yet means the user has never edited their goals, and the schema
  // defaults are what every score has been computed against all along. Writing
  // the row now makes the Goals screen editable without changing any number.
  return unwrap<WellnessGoalsRow>(
    await supabase()
      .from('wellness_goals')
      .insert({ user_id: auth.user.id, ...DEFAULT_WELLNESS_GOALS })
      .select('*')
      .single(),
    'Your wellness goals',
  );
}

export async function updateWellnessGoals(patch: Partial<WellnessGoals>): Promise<WellnessGoalsRow> {
  // Ensures the row exists first, so editing goals on a fresh account updates
  // rather than silently matching nothing.
  const current = await getWellnessGoals();
  const rows = unwrap<WellnessGoalsRow[]>(
    await supabase().from('wellness_goals').update(patch).eq('user_id', current.user_id).select('*'),
    'Your wellness goals',
  );
  return requireAffected(rows, 'Your wellness goals');
}

export async function getWellnessEntry(date: string = today()): Promise<WellnessEntriesRow | null> {
  return unwrapMaybe<WellnessEntriesRow>(
    await supabase().from('wellness_entries').select('*').eq('entry_date', date).maybeSingle(),
    "That day's wellness entry",
  );
}

/**
 * Logging is an upsert against the given day's row, and the upsert semantics are
 * the database's: sleep replaces (it measures one night), the other three
 * accumulate. Doing this as an RPC rather than a client-side read-modify-write
 * is what makes two quick taps on "+1 glass" add two glasses instead of racing.
 */
export async function logWellness(
  metric: WellnessMetric,
  amount: number,
  date: string = today(),
): Promise<WellnessEntriesRow> {
  const { data, error } = await supabase().rpc('log_wellness', {
    p_metric: metric, p_amount: amount, p_date: date,
  });
  if (error) throw new DataError(error.message, error.code ?? null);
  if (!data) throw new NotFoundError("That day's wellness entry");
  return data as WellnessEntriesRow;
}

export async function getWellnessScore(date: string = today()): Promise<number> {
  const { data: auth } = await supabase().auth.getUser();
  if (!auth.user) throw new NotFoundError('Your session');

  const { data, error } = await supabase().rpc('wellness_score', {
    p_user_id: auth.user.id, p_date: date,
  });
  if (error) throw new DataError(error.message, error.code ?? null);
  // A day with no entry scores 0 by design, so a null here would be a bug
  // rather than "no data" — but coercing keeps the ring rendering either way.
  return typeof data === 'number' ? data : 0;
}

export async function listWellnessScores(
  from = addDays(today(), -6),
  to = today(),
): Promise<WellnessScoreRow[]> {
  return unwrap<WellnessScoreRow[]>(
    await supabase()
      .from('wellness_scores')
      // One literal rather than a concatenation: supabase-js parses this string
      // as a type to infer the row shape, and a runtime concat defeats that.
      .select('entry_date, sleep_hours, water_glasses, exercise_minutes, steps, sleep_goal_hours, water_goal_glasses, exercise_goal_minutes, steps_goal, sleep_points, water_points, exercise_points, steps_points, score')
      .gte('entry_date', from)
      .lte('entry_date', to)
      .order('entry_date', { ascending: true }),
    'Your wellness history',
  );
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
  const goals = await getWellnessGoals();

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
  const goals = await getWellnessGoals();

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
