// ---------------------------------------------------------------------------
// generate-ai-review (§7.1)
// ---------------------------------------------------------------------------
// Builds a Daily or Weekly review from the student's own data and stores it.
//
// Privacy: the prompt is assembled from aggregate counts only — how many tasks,
// how many completed, streaks, wellness figures. The student's email, name,
// college, parent's details and task titles are never sent to the provider,
// which is what the handoff's privacy copy promises.
// ---------------------------------------------------------------------------
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { z } from '../_shared/deps.ts';
import { PublicError, errorResponse, jsonResponse, newRequestId, parseBody } from '../_shared/http.ts';
import { logActivity, requireUser, serviceClient } from '../_shared/supabase.ts';
import { generateCompletion } from '../_shared/ai.ts';

const BodySchema = z.object({
  kind: z.enum(['daily', 'weekly']),
  // Optional: defaults to the current period. Present so the nightly job can
  // generate yesterday's review after midnight.
  period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  // Admin/cron only — a student may only ever generate their own review.
  user_id: z.string().uuid().optional(),
});

Deno.serve(async (req: Request) => {
  const requestId = newRequestId();
  try {
    if (req.method !== 'POST') {
      throw new PublicError(405, 'method_not_allowed', 'Use POST.');
    }

    const admin = serviceClient();
    const body = await parseBody(req, BodySchema);
    const caller = await requireUser(req, admin);

    // A student asking for someone else's review is refused outright rather
    // than silently redirected to their own.
    if (body.user_id && body.user_id !== caller.userId && !caller.isAdmin) {
      throw new PublicError(403, 'forbidden', 'You can only generate your own review.');
    }
    const userId = body.user_id ?? caller.userId;

    const { periodStart, periodEnd } = resolvePeriod(body.kind, body.period_start);
    const stats = await collectStats(admin, userId, periodStart, periodEnd);

    const { content, keyId, elapsedMs } = await generateCompletion(admin, [
      {
        role: 'system',
        content:
          'You are Buddy, the reflective companion inside Orbit, a planning and wellness app for college students. ' +
          'Write a short, warm, concrete review of the period from the figures given. ' +
          'Name one thing that went well and one thing worth adjusting. ' +
          'Never invent numbers you were not given. Never suggest the student hand their planning over to you — ' +
          'they build their own plan. Two or three short paragraphs, no headings, no bullet lists.',
      },
      { role: 'user', content: renderPrompt(body.kind, periodStart, periodEnd, stats) },
    ]);

    // Upsert: the unique (user_id, kind, period_start) constraint means asking
    // twice for the same period refreshes the review rather than erroring.
    const { data: review, error } = await admin
      .from('ai_reviews')
      .upsert(
        {
          user_id: userId,
          kind: body.kind,
          period_start: periodStart,
          period_end: periodEnd,
          content,
          generated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,kind,period_start' },
      )
      .select()
      .single();

    if (error) {
      console.error(`[${requestId}] review upsert failed: ${error.message}`);
      throw new PublicError(500, 'review_not_saved', 'The review could not be saved.');
    }

    await logActivity(admin, {
      event_type: 'ai_review_generated',
      user_id: userId,
      summary: `${body.kind} AI review generated`,
      detail: `period ${periodStart}..${periodEnd}, ${elapsedMs}ms, key ${keyId || 'env'}`,
    });

    return jsonResponse({ review, request_id: requestId });
  } catch (err) {
    return errorResponse(err, requestId);
  }
});

function resolvePeriod(kind: 'daily' | 'weekly', explicitStart?: string) {
  const today = new Date();
  if (explicitStart) {
    const start = new Date(`${explicitStart}T00:00:00Z`);
    const end = kind === 'daily' ? start : addDays(start, 6);
    return { periodStart: iso(start), periodEnd: iso(end) };
  }
  if (kind === 'daily') {
    return { periodStart: iso(today), periodEnd: iso(today) };
  }
  // Weekly reviews cover the trailing seven days ending today.
  return { periodStart: iso(addDays(today, -6)), periodEnd: iso(today) };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

type Stats = {
  tasksTotal: number;
  tasksDone: number;
  tasksMissed: number;
  routinesDone: number;
  routinesMissed: number;
  bestStreak: number;
  avgScore: number;
  avgSleep: number;
  avgWater: number;
  avgExercise: number;
  avgSteps: number;
};

/** Aggregates only. Nothing here identifies the student to the provider. */
async function collectStats(
  admin: ReturnType<typeof serviceClient>,
  userId: string,
  from: string,
  to: string,
): Promise<Stats> {
  const [{ data: tasks }, { data: instances }, { data: routines }, { data: scores }] = await Promise.all([
    admin.from('tasks').select('status').eq('user_id', userId).gte('task_date', from).lte('task_date', to),
    admin.from('routine_instances').select('status').eq('user_id', userId).gte('occurrence_date', from).lte('occurrence_date', to),
    admin.from('routines').select('best_streak').eq('user_id', userId),
    admin.from('wellness_scores').select('score, sleep_hours, water_glasses, exercise_minutes, steps')
      .eq('user_id', userId).gte('entry_date', from).lte('entry_date', to),
  ]);

  const avg = (rows: Array<Record<string, unknown>> | null, field: string) =>
    !rows || rows.length === 0
      ? 0
      : Math.round((rows.reduce((sum, r) => sum + Number(r[field] ?? 0), 0) / rows.length) * 10) / 10;

  return {
    tasksTotal: tasks?.length ?? 0,
    tasksDone: tasks?.filter((t) => t.status === 'done').length ?? 0,
    tasksMissed: tasks?.filter((t) => t.status === 'missed').length ?? 0,
    routinesDone: instances?.filter((i) => i.status === 'done').length ?? 0,
    routinesMissed: instances?.filter((i) => i.status === 'missed').length ?? 0,
    bestStreak: routines?.reduce((max, r) => Math.max(max, r.best_streak ?? 0), 0) ?? 0,
    avgScore: avg(scores, 'score'),
    avgSleep: avg(scores, 'sleep_hours'),
    avgWater: avg(scores, 'water_glasses'),
    avgExercise: avg(scores, 'exercise_minutes'),
    avgSteps: avg(scores, 'steps'),
  };
}

function renderPrompt(kind: string, from: string, to: string, s: Stats): string {
  return [
    `Period: ${kind} review covering ${from} to ${to}.`,
    `Tasks planned: ${s.tasksTotal}. Completed: ${s.tasksDone}. Missed: ${s.tasksMissed}.`,
    `Routine occurrences completed: ${s.routinesDone}. Missed: ${s.routinesMissed}.`,
    `Best routine streak on record: ${s.bestStreak} days.`,
    `Average wellness score: ${s.avgScore} out of 100.`,
    `Averages — sleep ${s.avgSleep}h, water ${s.avgWater} glasses, exercise ${s.avgExercise} min, steps ${s.avgSteps}.`,
  ].join('\n');
}
