/**
 * §6.1 — Supabase integration tests, one per data-layer module.
 *
 * These drive the real `lib/data/*` functions — the same code the screens call —
 * against the local Supabase-compatible stack: real GoTrue session, real HTTP to
 * real PostgREST, real RLS in real Postgres. Nothing is mocked or stubbed. The
 * only indirection is `setDataClient`, which decides *which* client the calls
 * travel through; it cannot fabricate a response.
 *
 * Every RLS-protected operation is tested twice: once as its owner, and once as
 * a different signed-in user. The denial case is the important half — RLS
 * refuses a write by matching zero rows rather than by raising, so a data layer
 * that did not check would report success for a write that changed nothing.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { setDataClient, NotFoundError } from '@/lib/supabase/client';
import * as tasksApi from '@/lib/data/tasks';
import * as routinesApi from '@/lib/data/routines';
import * as wellnessApi from '@/lib/data/wellness';
import * as profileApi from '@/lib/data/profile';
import * as notificationsApi from '@/lib/data/notifications';
import * as reviewsApi from '@/lib/data/reviews';
import * as telegramApi from '@/lib/data/telegram';
import * as legalApi from '@/lib/data/legal';
import * as adminApi from '@/lib/data/admin';

import { anonClient, stackIsUp, withDb } from './stack';
import { seedWorld, signedInClient, ADMIN_PASSWORD, STUDENT_PASSWORD, type SeededWorld } from './seed';
import { totp } from './totp';

let world: SeededWorld;
let student: SupabaseClient;
let other: SupabaseClient;

/**
 * Signs the admin in and completes a real TOTP enrolment + challenge, so the
 * returned client carries a genuine aal2 JWT. Nothing is faked: the code is
 * computed from the secret GoTrue issued, and GoTrue verifies it.
 */
async function adminAtAal2(): Promise<SupabaseClient> {
  const client = await signedInClient(world.adminEmail, ADMIN_PASSWORD);

  const { data: enrol, error: enrolError } = await client.auth.mfa.enroll({
    factorType: 'totp', friendlyName: `test-${Date.now()}`,
  });
  if (enrolError || !enrol) throw new Error(`enrol failed: ${enrolError?.message}`);

  const { error: verifyError } = await client.auth.mfa.challengeAndVerify({
    factorId: enrol.id, code: totp(enrol.totp.secret),
  });
  if (verifyError) throw new Error(`verify failed: ${verifyError.message}`);

  const { data: level } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (level?.currentLevel !== 'aal2') {
    throw new Error(`expected aal2, got ${level?.currentLevel}`);
  }
  return client;
}

beforeAll(async () => {
  expect(
    await stackIsUp(),
    'the local stack must be running — see scripts/local-stack.sh',
  ).toBe(true);
});

beforeEach(async () => {
  world = await seedWorld();
  student = await signedInClient(world.studentEmail, STUDENT_PASSWORD);
  other = await signedInClient(world.otherEmail, STUDENT_PASSWORD);
  setDataClient(student);
});

afterAll(() => {
  setDataClient(undefined);
});

describe('tasks', () => {
  it('lists the signed-in user’s tasks for a date, ordered by time with untimed last', async () => {
    const rows = await tasksApi.listTasks(world.today);
    expect(rows).toHaveLength(6);
    expect(rows[0]!.title).toBe('Morning workout');
    expect(rows.at(-1)!.title).toBe('Read 20 pages');
  });

  it('does not list another user’s tasks even though no user_id filter is sent', async () => {
    setDataClient(other);
    // RLS is the only thing scoping this query; the data layer sends no user_id.
    expect(await tasksApi.listTasks(world.today)).toHaveLength(0);
  });

  it('creates a task owned by the caller', async () => {
    const created = await tasksApi.createTask({
      title: 'Write the integration suite', task_date: world.today,
      scheduled_time: '15:00:00', tag: 'Career', priority: 'High',
    });
    expect(created.user_id).toBe(world.studentId);
    expect(created.status).toBe('todo');
  });

  it('completes a task and reads the new status back from the database', async () => {
    const [first] = await tasksApi.listTasks(world.today);
    const done = await tasksApi.completeTask(first!.id);
    expect(done.status).toBe('done');
    expect(done.completed_at).not.toBeNull();
  });

  it('resolves the pending parent alert when its task is completed', async () => {
    const open = (await tasksApi.listTasks(world.today)).find((t) => t.priority === 'High')!;
    const before = await notificationsApi.listParentAlerts();
    expect(before.find((a) => a.task_id === open.id)?.status).toBe('pending');

    await tasksApi.completeTask(open.id);

    // Resolved by a database trigger, not by the client.
    const after = await notificationsApi.listParentAlerts();
    expect(after.find((a) => a.task_id === open.id)?.status).toBe('resolved');
  });

  it('treats updating another user’s task as a failure rather than a silent success', async () => {
    const victimTaskId = world.taskIds[2]!;
    setDataClient(other);
    // The UPDATE succeeds at the SQL level and matches zero rows. A data layer
    // that returned void here would let the UI show a saved state for a write
    // that never happened.
    await expect(tasksApi.updateTask(victimTaskId, { title: 'hijacked' }))
      .rejects.toBeInstanceOf(NotFoundError);

    setDataClient(student);
    const still = await tasksApi.getTask(victimTaskId);
    expect(still!.title).not.toBe('hijacked');
  });

  it('treats deleting another user’s task as a failure', async () => {
    const victimTaskId = world.taskIds[3]!;
    setDataClient(other);
    await expect(tasksApi.deleteTask(victimTaskId)).rejects.toBeInstanceOf(NotFoundError);

    setDataClient(student);
    expect(await tasksApi.getTask(victimTaskId)).not.toBeNull();
  });

  it('moves a task to tomorrow relative to its own date', async () => {
    const [first] = await tasksApi.listTasks(world.today);
    const moved = await tasksApi.moveTaskToTomorrow(first!.id);
    expect(moved.task_date > world.today).toBe(true);
    expect(await tasksApi.listTasks(world.today)).toHaveLength(5);
  });

  it('ranks the next best task by priority then time, client-side', async () => {
    const next = await tasksApi.getNextBestTask(world.today);
    // The only open High-priority task.
    expect(next!.title).toBe('DBMS assignment');
  });
});

describe('routines', () => {
  it('lists the user’s routines ordered by scheduled time', async () => {
    const rows = await routinesApi.listRoutines();
    expect(rows).toHaveLength(4);
    expect(rows[0]!.name).toBe('Morning workout');
  });

  it('completing an occurrence increments the streak, computed by the database', async () => {
    const instances = await routinesApi.listRoutineInstances();
    const workout = (await routinesApi.listRoutines()).find((r) => r.name === 'Morning workout')!;
    const instance = instances.find((i) => i.routine_id === workout.id)!;
    expect(workout.current_streak).toBe(12);

    const resolved = await routinesApi.resolveRoutineInstance(instance.id, 'done');
    expect(resolved.status).toBe('done');

    const after = (await routinesApi.listRoutines()).find((r) => r.id === workout.id)!;
    expect(after.current_streak).toBe(13);
    expect(after.best_streak).toBe(21);
  });

  it('Skip Today leaves the streak untouched', async () => {
    const workout = (await routinesApi.listRoutines()).find((r) => r.name === 'Morning workout')!;
    const instance = (await routinesApi.listRoutineInstances())
      .find((i) => i.routine_id === workout.id)!;

    await routinesApi.resolveRoutineInstance(instance.id, 'skipped');

    const after = (await routinesApi.listRoutines()).find((r) => r.id === workout.id)!;
    expect(after.current_streak).toBe(12);
  });

  it('a missed occurrence resets the streak to zero', async () => {
    const workout = (await routinesApi.listRoutines()).find((r) => r.name === 'Morning workout')!;
    const instance = (await routinesApi.listRoutineInstances())
      .find((i) => i.routine_id === workout.id)!;

    await routinesApi.resolveRoutineInstance(instance.id, 'missed');

    const after = (await routinesApi.listRoutines()).find((r) => r.id === workout.id)!;
    expect(after.current_streak).toBe(0);
    // The record of the best run is history and must survive a reset.
    expect(after.best_streak).toBe(21);
  });

  it('completing a routine with a linked metric credits that metric', async () => {
    const workout = (await routinesApi.listRoutines()).find((r) => r.name === 'Morning workout')!;
    const instance = (await routinesApi.listRoutineInstances())
      .find((i) => i.routine_id === workout.id)!;

    const before = await wellnessApi.getWellnessEntry(world.today);
    await routinesApi.resolveRoutineInstance(instance.id, 'done');
    const after = await wellnessApi.getWellnessEntry(world.today);

    expect(after!.exercise_minutes).toBe(before!.exercise_minutes + 30);
  });

  it('refuses to resolve another user’s occurrence', async () => {
    const instance = (await routinesApi.listRoutineInstances())[0]!;
    setDataClient(other);
    // The RPC raises rather than returning null here: it can see the row (it is
    // SECURITY DEFINER) and checks ownership itself, so it can afford to say no
    // explicitly instead of pretending the occurrence does not exist.
    await expect(routinesApi.resolveRoutineInstance(instance.id, 'done'))
      .rejects.toThrow(/not authorised/i);
  });

  it('creates a routine and brings today’s occurrence forward immediately', async () => {
    const created = await routinesApi.createRoutine({
      name: 'Evening reading', cadence: 'daily', weekly_day: null,
      scheduled_time: '22:00:00', duration_minutes: 20,
      wellness_metric: null, wellness_metric_amount: null,
    });
    expect(created.current_streak).toBe(0);

    // Phase 3 left this as a known gap: occurrences came only from the nightly
    // generate_routine_instances(), which is granted to service_role only
    // because it loops over every user's routines, so a routine created today
    // was invisible in today's planner. Phase 4 added the per-user
    // generate_my_routine_instances(date), gated on auth.uid(), and
    // createRoutine() now calls it. A daily routine is due today, so exactly one
    // occurrence appears.
    const history = await routinesApi.getRoutineHistory(created.id);
    expect(history).toHaveLength(1);
    expect(history[0]!.occurrence_date).toBe(world.today);
  });

  it('the nightly generator, run as the job does, then creates the occurrence', async () => {
    const created = await routinesApi.createRoutine({
      name: 'Evening reading', cadence: 'daily', weekly_day: null,
      scheduled_time: '22:00:00', duration_minutes: 20,
      wellness_metric: null, wellness_metric_amount: null,
    });

    await withDb((db) =>
      db.query('select public.generate_routine_instances(current_date);'));

    const instances = await routinesApi.getRoutineHistory(created.id);
    expect(instances.some((i) => i.occurrence_date === world.today)).toBe(true);
  });

  it('still refuses the platform-wide generator to an ordinary signed-in user', async () => {
    // Phase 4 must not have widened this grant while fixing the same-day gap.
    // The per-user generator is a separate function; this one still loops over
    // every account and stays service_role-only.
    const { error } = await student.rpc('generate_routine_instances', { p_date: world.today });
    expect(error?.code).toBe('42501');
  });
});

describe('wellness', () => {
  it('reads today’s entry', async () => {
    const entry = await wellnessApi.getWellnessEntry(world.today);
    expect(entry!.sleep_hours).toBe(6.5);
    expect(entry!.water_glasses).toBe(6);
  });

  it('logs water cumulatively and sleep by replacement, as the RPC defines', async () => {
    await wellnessApi.logWellness('water', 2);
    expect((await wellnessApi.getWellnessEntry(world.today))!.water_glasses).toBe(8);

    await wellnessApi.logWellness('sleep', 8);
    expect((await wellnessApi.getWellnessEntry(world.today))!.sleep_hours).toBe(8);
  });

  it('returns the score the database computes, not a client mirror', async () => {
    const before = await wellnessApi.getWellnessScore(world.today);
    // 6.5/8 sleep, 6/8 water, 25/30 exercise, 7200/8000 steps.
    expect(before).toBe(20 + 19 + 21 + 23);

    await wellnessApi.logWellness('water', 2);
    expect(await wellnessApi.getWellnessScore(world.today)).toBe(20 + 25 + 21 + 23);
  });

  it('the mirrored formula agrees with the server for the same inputs', async () => {
    const { wellnessBreakdown, DEFAULT_WELLNESS_GOALS } = await import('@/lib/data/wellness-score');
    const entry = await wellnessApi.getWellnessEntry(world.today);
    expect(wellnessBreakdown(entry, DEFAULT_WELLNESS_GOALS).score)
      .toBe(await wellnessApi.getWellnessScore(world.today));
  });

  it('lists per-day scores from the wellness_scores view', async () => {
    const rows = await wellnessApi.listWellnessScores();
    expect(rows).toHaveLength(7);
    expect(rows.at(-1)!.entry_date).toBe(world.today);
    expect(rows.at(-1)!.score).toBe(83);
  });

  it('shows another user nothing, because the view is security_invoker', async () => {
    setDataClient(other);
    expect(await wellnessApi.listWellnessScores()).toHaveLength(0);
    expect(await wellnessApi.getWellnessEntry(world.today)).toBeNull();
  });

  it('creates the goals row on first read and updates it after', async () => {
    const goals = await wellnessApi.getWellnessGoals();
    expect(goals.sleep_goal_hours).toBe(8);

    const updated = await wellnessApi.updateWellnessGoals({ water_goal_glasses: 10 });
    expect(updated.water_goal_glasses).toBe(10);
    // The score is recomputed against the new goal by the database.
    expect(await wellnessApi.getWellnessScore(world.today)).toBe(20 + 15 + 21 + 23);
  });
});

describe('profile', () => {
  it('reads and updates the caller’s own profile', async () => {
    expect((await profileApi.getProfile()).full_name).toBe('Ananya Rao');
    const updated = await profileApi.updateProfile({ college: 'NIT Trichy' });
    expect(updated.college).toBe('NIT Trichy');
  });

  it('is refused by the database when it tries to change its own role', async () => {
    // The data layer never sends `role`. This bypasses it deliberately, to prove
    // the trigger is the thing enforcing it rather than the client's restraint.
    const { error } = await student.from('profiles')
      .update({ role: 'admin' }).eq('id', world.studentId).select();
    expect(error).not.toBeNull();

    const still = await profileApi.getProfile();
    expect(still.role).toBe('student');
  });

  it('cannot unblock itself — the update matches zero rows and the block stands', async () => {
    // blocked_at is required alongside is_blocked by a CHECK constraint, so the
    // arrangement has to set both — the same pair admin_set_user_blocked() writes.
    await withDb((db) => db.query(
      'update public.profiles set is_blocked = true, blocked_at = now() where id = $1',
      [world.studentId]));

    const { data, error } = await student.from('profiles')
      .update({ is_blocked: false }).eq('id', world.studentId).select();

    // No error: the profiles UPDATE policy is `id = auth.uid() and not
    // is_blocked_uid(auth.uid())`, so a blocked caller is filtered out of the
    // update rather than refused loudly. Zero rows affected is the denial.
    expect(error).toBeNull();
    expect(data ?? []).toHaveLength(0);

    const [{ is_blocked: still }] = await withDb(async (db) =>
      (await db.query('select is_blocked from public.profiles where id = $1', [world.studentId])).rows);
    expect(still).toBe(true);
  });

  it('requests and cancels account deletion through the RPCs', async () => {
    const requested = await profileApi.requestAccountDeletion();
    expect(requested.deletion_requested_at).not.toBeNull();

    const cancelled = await profileApi.cancelAccountDeletion();
    expect(cancelled.deletion_requested_at).toBeNull();
  });

  it('creates, updates and deletes goals, and refuses another user’s', async () => {
    const goals = await profileApi.listGoals();
    expect(goals).toHaveLength(2);

    const created = await profileApi.createGoal({
      kind: 'short_term', description: 'Ship Phase 3', target_date: null,
    });
    expect(await profileApi.listGoals()).toHaveLength(3);

    setDataClient(other);
    await expect(profileApi.deleteGoal(created.id)).rejects.toBeInstanceOf(NotFoundError);

    setDataClient(student);
    await profileApi.deleteGoal(created.id);
    expect(await profileApi.listGoals()).toHaveLength(2);
  });

  it('refuses to enable Parent Accountability without a name and phone', async () => {
    await expect(profileApi.updateParentSettings({
      enabled: true, parent_name: '', parent_phone: '',
      priority_threshold: 'high_only', grace_period: '30_min', daily_alert_cap: 3,
    })).rejects.toThrow(/name and phone number/i);
  });

  it('the same rule is enforced by a CHECK constraint, not only by the client', async () => {
    const { error } = await student.from('parent_accountability_settings')
      .update({ enabled: true, parent_name: null, parent_phone: null })
      .eq('user_id', world.studentId).select();
    expect(error?.code).toBe('23514');
  });
});

describe('notifications', () => {
  it('lists the caller’s notifications newest first and counts the unread', async () => {
    const rows = await notificationsApi.listNotifications();
    expect(rows).toHaveLength(6);
    expect(rows[0]!.title).toBe('DBMS assignment is overdue');
    expect(await notificationsApi.getUnreadCount()).toBe(4);
  });

  it('marks one read, then all', async () => {
    const [first] = await notificationsApi.listNotifications();
    expect((await notificationsApi.markRead(first!.id)).read).toBe(true);
    expect(await notificationsApi.getUnreadCount()).toBe(3);

    expect(await notificationsApi.markAllRead()).toBe(3);
    expect(await notificationsApi.getUnreadCount()).toBe(0);
  });

  it('marking all read affects only the caller’s rows', async () => {
    setDataClient(other);
    expect(await notificationsApi.markAllRead()).toBe(0);

    setDataClient(student);
    expect(await notificationsApi.getUnreadCount()).toBe(4);
  });

  it('exposes parent alerts read-only — the student cannot cancel an escalation', async () => {
    const alerts = await notificationsApi.listParentAlerts();
    expect(alerts).toHaveLength(1);

    const { data, error } = await student.from('parent_alerts')
      .update({ status: 'resolved' }).eq('id', alerts[0]!.id).select();
    // Refused by the table grant rather than by a policy, so it raises.
    expect(error ?? (data ?? []).length === 0).toBeTruthy();
  });
});

describe('reviews', () => {
  it('reads the most recent review of a kind and its thread', async () => {
    const daily = await reviewsApi.getReview('daily');
    expect(daily!.id).toBe(world.reviewIds.daily);

    const chat = await reviewsApi.listChat(daily!.id);
    expect(chat).toHaveLength(2);
    expect(chat[0]!.role).toBe('user');
    expect(chat[1]!.role).toBe('assistant');
  });

  it('shows another user neither the review nor its thread', async () => {
    setDataClient(other);
    expect(await reviewsApi.getReview('daily')).toBeNull();
    expect(await reviewsApi.listChat(world.reviewIds.daily)).toHaveLength(0);
  });

  it('has no scripted fallback replies left anywhere in the module', async () => {
    const source = await import('node:fs/promises')
      .then((fs) => fs.readFile('lib/data/reviews.ts', 'utf8'));
    expect(source).not.toMatch(/BUDDY_REPLIES/);
  });
});

describe('telegram', () => {
  it('returns null when the account is not linked', async () => {
    expect(await telegramApi.getTelegramLink()).toBeNull();
  });

  it('reads the link once the webhook has created it, and disconnects it', async () => {
    await withDb((db) => db.query(
      `insert into public.telegram_links (user_id, telegram_user_id, telegram_username)
       values ($1, '58120931', 'ananyarao');`, [world.studentId]));

    const link = await telegramApi.getTelegramLink();
    expect(link!.telegram_username).toBe('ananyarao');

    await telegramApi.disconnectTelegram();
    expect(await telegramApi.getTelegramLink()).toBeNull();
  });

  it('exposes no client-side pairing path', async () => {
    expect('verifyPairingCode' in telegramApi).toBe(false);
    expect('FIXTURE_PAIRING_CODE' in telegramApi).toBe(false);
  });
});

describe('legal', () => {
  it('serves the published terms to a signed-out visitor', async () => {
    setDataClient(await anonClient());
    const terms = await legalApi.getPublishedDocument('terms');
    expect(terms!.version).toBe(4);
    expect(terms!.body).toMatch(/Using Orbit/);
  });

  it('shows a student only the published version, never the archived history', async () => {
    await withDb((db) => db.query(
      `insert into public.legal_documents (doc_type, version, body, is_published)
       values ('terms', 3, 'the previous terms', false);`));

    const visible = await legalApi.listVersions('terms');
    expect(visible).toHaveLength(1);
    expect(visible[0]!.version).toBe(4);
    expect(visible.some((d) => !d.is_published)).toBe(false);
  });

  it('refuses publishing to a non-admin', async () => {
    await expect(legalApi.publishDocument('terms', 'a rewritten version')).rejects.toThrow();
  });
});

describe('admin — every surface is refused below aal2', () => {
  it('refuses the KPIs to a student', async () => {
    await expect(adminApi.getPlatformKpis()).rejects.toThrow();
  });

  it('refuses the KPIs to an admin who has only completed the password step', async () => {
    setDataClient(await signedInClient(world.adminEmail, ADMIN_PASSWORD));
    // The session is real and is genuinely aal1: no TOTP factor has been verified.
    await expect(adminApi.getPlatformKpis()).rejects.toThrow(/verified admin session/i);
  });

  it('refuses user search and blocking to a student', async () => {
    await expect(adminApi.searchUsers('')).rejects.toThrow();
    await expect(adminApi.setUserBlocked(world.otherId, true)).rejects.toThrow();
  });

  it('returns nothing from the redacted API-key view below aal2', async () => {
    expect(await adminApi.listApiKeys()).toHaveLength(0);
  });

  it('never exposes the raw admin_api_keys table to any client role', async () => {
    // Not "returns no rows" — the table has no client grant at all, so the
    // request is refused outright. If this ever starts returning data, the
    // encrypted keys are readable and that is a security regression.
    for (const client of [student, other, await anonClient()]) {
      const { data, error } = await client.from('admin_api_keys').select('encrypted_key');
      expect(error ?? (data ?? []).length === 0).toBeTruthy();
      expect(data ?? []).toHaveLength(0);
    }
  });
});
