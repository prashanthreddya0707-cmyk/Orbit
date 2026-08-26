/**
 * Seeds the local stack with the data Phase 2's fixture store held.
 *
 * The point is not the data itself — it is that every UI test now drives the
 * same screens against a real Postgres through real PostgREST with real RLS,
 * while still asserting on content the Phase 2 suites were written against. The
 * assertions did not have to be weakened to make the swap; the rows moved from
 * a JavaScript object into a database.
 *
 * Accounts are created through GoTrue (so `handle_new_user()` really fires) and
 * the rows are then written with the service client, because arranging fixtures
 * is not what any of these tests are checking.
 */
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { serviceClient, userClient, withDb } from './stack';

export const STUDENT_PASSWORD = 'orbit-test-student-password';
export const ADMIN_PASSWORD = 'orbit-test-admin-password';

export interface SeededWorld {
  studentId: string;
  studentEmail: string;
  adminId: string;
  adminEmail: string;
  /** A second student, used for every cross-user RLS denial test. */
  otherId: string;
  otherEmail: string;
  taskIds: string[];
  routineIds: string[];
  reviewIds: { daily: string; weekly: string };
  today: string;
}

const iso = (d: Date) => d.toISOString();
const day = (offset = 0) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

async function createAccount(
  email: string, password: string, fullName: string,
): Promise<string> {
  const client = await userClient();
  const { data, error } = await client.auth.signUp({
    email, password, options: { data: { full_name: fullName } },
  });
  if (error || !data.user) throw new Error(`could not create ${email}: ${error?.message}`);
  return data.user.id;
}

/** Wipes every project table. Auth users are left alone and reused by email. */
export async function resetWorldTables(): Promise<void> {
  await withDb(async (db) => {
    await db.query(`
      truncate table
        public.activity_events, public.ai_chat_messages, public.ai_reviews,
        public.admin_api_keys, public.admin_login_attempts, public.admin_slash_commands,
        public.goals, public.legal_documents, public.notifications,
        public.parent_accountability_settings, public.parent_alerts,
        public.routine_instances, public.routines, public.session_events,
        public.tasks, public.telegram_links, public.telegram_command_logs,
        public.user_reports, public.wellness_entries, public.wellness_goals
      restart identity cascade;
    `);
  });
}

/** Removes every auth user and the profiles that cascade from them. */
export async function resetAuthUsers(): Promise<void> {
  await withDb(async (db) => {
    await db.query('delete from auth.users;');
  });
}

/**
 * Creates the three accounts and fills every table.
 *
 * Used by suites that want a completely clean slate. Suites that re-seed between
 * many tests should call this once and then `reseedData` per test — recreating
 * the auth users each time is by far the slowest part, and nothing in the app
 * depends on their ids changing.
 */
export async function seedWorld(): Promise<SeededWorld> {
  await resetAuthUsers();
  await resetWorldTables();

  const stamp = Date.now();
  const studentEmail = `student.${stamp}@orbit.test`;
  const adminEmail = `admin.${stamp}@orbit.test`;
  const otherEmail = `other.${stamp}@orbit.test`;

  const studentId = await createAccount(studentEmail, STUDENT_PASSWORD, 'Ananya Rao');
  const adminId = await createAccount(adminEmail, ADMIN_PASSWORD, 'Orbit Admin');
  const otherId = await createAccount(otherEmail, STUDENT_PASSWORD, 'Rohit Menon');

  return seedDataFor({ studentId, studentEmail, adminId, adminEmail, otherId, otherEmail });
}

/** Wipes the data tables and refills them for accounts that already exist. */
export async function reseedData(world: SeededWorld): Promise<SeededWorld> {
  await resetWorldTables();
  return seedDataFor(world);
}

interface Accounts {
  studentId: string; studentEmail: string;
  adminId: string; adminEmail: string;
  otherId: string; otherEmail: string;
}

async function seedDataFor(accounts: Accounts): Promise<SeededWorld> {
  const { studentId, studentEmail, adminId, adminEmail, otherId, otherEmail } = accounts;

  // profiles.role is protected by a trigger that refuses client updates, which
  // is exactly the behaviour a test asserts elsewhere. Promoting the admin is
  // therefore done in SQL, the same way a real operator would.
  await withDb(async (db) => {
    await db.query(`update public.profiles set role = 'admin' where id = $1;`, [adminId]);
    await db.query(
      `update public.profiles set college = 'VIT Vellore', course_and_year = 'B.Tech CSE, 3rd year',
              onboarded_at = now() where id = $1;`,
      [studentId],
    );
    await db.query(
      `update public.profiles set college = 'VIT Vellore', onboarded_at = now() where id = $1;`,
      [otherId],
    );
  });

  const svc = await serviceClient();
  const today = day();
  const now = iso(new Date());

  // --- goals ---------------------------------------------------------------
  await insert(svc, 'goals', [
    { user_id: studentId, kind: 'short_term', description: 'Finish the DBMS project', target_date: day(4), status: 'active' },
    { user_id: studentId, kind: 'long_term', description: 'Get a summer internship', target_date: day(90), status: 'active' },
  ]);

  // --- tasks: the design's six for today -----------------------------------
  const taskSeed: [string, string, string, string, boolean][] = [
    ['07:00:00', 'Morning workout', 'Wellness', 'Normal', true],
    ['09:00:00', 'DSA lecture', 'Career', 'Normal', true],
    ['11:00:00', 'DBMS assignment', 'Career', 'High', false],
    ['14:00:00', 'Study group — OS midterm prep', 'Career', 'Normal', false],
    ['18:00:00', 'Gym', 'Wellness', 'Normal', false],
    ['20:00:00', 'Read 20 pages', 'Health', 'Low', false],
  ];
  const tasks = await insert(svc, 'tasks', taskSeed.map(([time, title, tag, priority, done]) => ({
    user_id: studentId, title, task_date: today, scheduled_time: time, tag, priority,
    status: done ? 'done' : 'todo', source: 'manual',
    completed_at: done ? now : null,
  })));

  // --- routines and their instances ----------------------------------------
  const routineSeed: [string, string, number | null, string, number, number, number, string | null, number | null, boolean][] = [
    ['Morning workout', 'daily', null, '07:00:00', 30, 12, 21, 'exercise', 30, true],
    ['8 hrs sleep', 'daily', null, '23:15:00', 480, 4, 11, 'sleep', 1.5, true],
    ['Sunday meal prep', 'weekly', 0, '17:00:00', 60, 3, 6, null, null, false],
    ['Evening walk', 'weekdays', null, '21:00:00', 25, 0, 14, 'steps', 2400, true],
  ];
  const routines = await insert(svc, 'routines', routineSeed.map(
    ([name, cadence, weekly_day, scheduled_time, duration_minutes, current_streak, best_streak, metric, amount, is_active]) => ({
      user_id: studentId, name, cadence, weekly_day, scheduled_time, duration_minutes,
      current_streak, best_streak, wellness_metric: metric, wellness_metric_amount: amount,
      is_active,
    }),
  ));

  // A pending instance for today on each active routine, so the recovery
  // actions (Do Later / Reschedule / Skip Today) have something to act on.
  await insert(svc, 'routine_instances', routines
    .filter((_, i) => routineSeed[i]![9])
    .map((r) => ({
      routine_id: r.id, user_id: studentId, occurrence_date: today, status: 'pending',
    })));

  // --- wellness: 14 days of history ----------------------------------------
  const history: [number, number, number, number][] = [
    [7.5, 8, 40, 9100], [7.0, 7, 35, 8600], [6.8, 6, 30, 8200], [7.2, 8, 45, 9400],
    [6.0, 5, 15, 6100], [6.5, 6, 20, 6800], [7.8, 8, 50, 9800], [7.1, 7, 30, 8300],
    [6.9, 6, 25, 7600], [6.3, 5, 20, 7000], [7.4, 8, 40, 9000], [6.2, 6, 30, 7900],
    [6.4, 7, 20, 6900], [6.5, 6, 25, 7200],
  ];
  await insert(svc, 'wellness_entries', history.map(([sleep, water, exercise, steps], i) => ({
    user_id: studentId, entry_date: day(i - (history.length - 1)),
    sleep_hours: sleep, water_glasses: water, exercise_minutes: exercise, steps,
  })));
  // Upsert, not insert. `getWellnessGoals()` writes this row on first read if it
  // is missing, so a request still in flight from a previous test can land after
  // the truncate and before this line — which is a real thing the app does, not
  // a test artefact.
  await insert(svc, 'wellness_goals', [{
    user_id: studentId, sleep_goal_hours: 8, water_goal_glasses: 8,
    exercise_goal_minutes: 30, steps_goal: 8000,
  }], 'user_id');

  // --- AI reviews and one chat exchange ------------------------------------
  const reviews = await insert(svc, 'ai_reviews', [
    {
      user_id: studentId, kind: 'daily', period_start: today, period_end: today,
      content:
        'You finished 2 of 6 planned items so far today, and both of them landed before 10 AM — that is the pattern that keeps showing up in your good days.\n\n' +
        'The morning workout held again, taking your streak to 12 days. It is the most reliable habit you have and it is worth protecting rather than optimising.\n\n' +
        'Sleep at 6.5 hrs against an 8 hr goal is the single biggest gap, and it is the same variable that predicts whether your evening tasks get done.',
    },
    {
      user_id: studentId, kind: 'weekly', period_start: day(-6), period_end: today,
      content:
        'Habit consistency is up 9% on last week, carried almost entirely by the morning block.\n\n' +
        'Evening tasks remain the weak point: 41% completion after 6 PM against 89% before noon.',
    },
  ]);

  await insert(svc, 'ai_chat_messages', [
    { user_id: studentId, review_id: reviews[0]!.id, role: 'user', content: 'Why is my score low?' },
    { user_id: studentId, review_id: reviews[0]!.id, role: 'assistant',
      content: 'Sleep is the single biggest gap: 6.5 hrs against an 8 hr goal costs you 5 of a possible 25 points.' },
  ]);

  // A missed occurrence for yesterday's Evening walk, so the routine_missed
  // notification below can point at something the "Mark Done" / "Reschedule"
  // actions on the Notifications screen can actually act on — the same
  // related_entity_type/id pair notify_once() itself writes in production.
  const [missedWalkInstance] = await insert(svc, 'routine_instances', [{
    routine_id: routines[3]!.id, user_id: studentId, occurrence_date: day(-1), status: 'missed',
  }]);

  // --- notifications and a live parent escalation --------------------------
  const notifSeed: [string, string, string, boolean, string | null, string | null, string | null][] = [
    ['task_missed', 'DBMS assignment is overdue', 'Scheduled 11:00 AM, high priority, still open.', false, null, 'task', tasks[2]!.id],
    ['routine_missed', "You missed yesterday's evening walk", 'Your streak reset to 0. Tonight starts a new one.', false, null, 'routine_instance', missedWalkInstance!.id],
    ['wellness_gap', 'Water intake is behind for today', '6 / 8 glasses with 4 hours left in the day.', false, null, null, null],
    ['parent_escalation', 'Study group — OS midterm prep was rescheduled', 'Moved to 4:00 PM before the grace period ran out.', true, 'resolved', null, null],
    ['goal_deadline', 'DBMS project deadline is in 2 days', 'Short-term goal · due Friday. Two sessions are planned.', false, null, null, null],
    ['system', 'Weekly review is ready', 'Habit consistency is up 9% on last week.', true, null, null, null],
  ];
  await insert(svc, 'notifications', notifSeed.map(([type, title, body, read, esc, relType, relId], i) => ({
    user_id: studentId, type, title, body, escalation_status: esc, read,
    related_entity_type: relType, related_entity_id: relId,
    created_at: iso(new Date(Date.now() - i * 3_600_000)),
  })));

  const highPriority = tasks.find((_, i) => taskSeed[i]![3] === 'High')!;
  await insert(svc, 'parent_accountability_settings', [{
    user_id: studentId, enabled: true, parent_name: 'Meera Rao', parent_phone: '+919876543210',
    priority_threshold: 'high_only', grace_period: '30_min', daily_alert_cap: 3,
  }], 'user_id');
  await insert(svc, 'parent_alerts', [{
    user_id: studentId, task_id: highPriority.id, status: 'pending',
    grace_expires_at: iso(new Date(Date.now() + 20 * 60_000)),
  }]);

  // --- admin surface -------------------------------------------------------
  const commandSeed: [string, string, boolean][] = [
    ['/today', "Sends today's plan as a message", true],
    ['/pending', "Lists what's still open today", true],
    ['/done', 'Marks a task or routine complete', true],
    ['/wellness', 'Logs water, steps or exercise', true],
    ['/help', 'Lists the commands the bot understands', true],
    ['/streak', 'Returns the current streak count', false],
  ];
  await insert(svc, 'admin_slash_commands', commandSeed.map(
    ([command, description, is_enabled]) => ({ command, description, is_enabled }),
  ));

  // Written in SQL because encrypted_key has no client grant at all — which is
  // the property `listApiKeys` is tested against.
  await withDb(async (db) => {
    await db.query(
      `insert into public.admin_api_keys (id, name, provider, encrypted_key, last_four, status, last_called_at, last_call_ms, failure_count, created_by)
       values ($1,'Primary review model','openai-compatible','ciphertext-not-a-real-key','4f2a','connected', now(), 412, 0, $3),
              ($2,'Fallback model','openai-compatible','ciphertext-not-a-real-key','9c71','standby', null, null, 0, $3);`,
      [randomUUID(), randomUUID(), adminId],
    );
  });

  await insert(svc, 'user_reports', [{
    reported_user_id: otherId, reporter_id: null,
    reason: 'Reported for spam in a shared study group', status: 'pending',
  }]);

  // Real Markdown, matching what an admin actually types through the Terms &
  // Privacy editor's plain textarea — headings and emphasis, nothing fancier.
  // This is what caught the reader once rendering it as literal text: an admin
  // writing "## 1. Using Orbit" saw exactly that printed, hashes included.
  await insert(svc, 'legal_documents', [
    {
      doc_type: 'terms', version: 4, is_published: true, published_at: now, published_by: adminId,
      body:
        '# Terms of Service\n\n_Version 4._\n\n' +
        '## 1. Using Orbit\nOrbit is a planning and accountability tool for students. You keep ownership of everything you write into it — plans, routines, goals and wellness entries.\n\n' +
        "## 2. Your account\nOne account per person. You're responsible for keeping your login details private, and for the activity that happens under your account.\n\n" +
        '## 3. The Telegram companion\nConnecting Telegram is optional. When connected, Orbit sends reminders and accepts logging commands through the bot.\n\n' +
        '## 4. Ending your account\nYou can request deletion at any time from your profile. Your plans, routines and wellness history are removed within 30 days of the request.',
    },
    {
      doc_type: 'privacy', version: 3, is_published: true, published_at: now, published_by: adminId,
      body:
        '# Privacy Policy\n\n_Version 3._\n\n' +
        '## 1. What we store\nYour name, college email, and the college and course details you enter during setup; the tasks, routines, goals and wellness figures you record; and, if you connect it, your Telegram account identifier.\n\n' +
        '## 2. What we do not do\nWe do not sell your data. Your plans, wellness history and AI conversations are not visible to other users, and platform administrators cannot read them either — those records are restricted at the database level, not merely hidden in the interface.\n\n' +
        '## 3. AI processing\nWhen a review is generated, only aggregated figures leave our systems: counts of tasks, streak lengths and wellness averages.\n\n' +
        '## 4. Retention and deletion\nYou can request deletion from your profile. Plans, routines and wellness history are permanently removed within 30 days of that request.',
    },
  ]);

  const activitySeed: [string, string, string | null][] = [
    ['signup', 'Priya Nair signed up', 'priya.nair@vitstudent.ac.in'],
    ['task_completed', 'Task completed: Morning workout', 'priority Normal, source routine'],
    ['telegram_command', 'Logged wellness via Telegram', '/wellness'],
    ['ai_review_generated', 'daily AI review generated', '412ms'],
    ['routine_missed', 'Routine missed: Evening walk', null],
  ];
  await insert(svc, 'activity_events', activitySeed.map(([event_type, summary, detail], i) => ({
    event_type, user_id: studentId, summary, detail,
    created_at: iso(new Date(Date.now() - i * 45_000)),
  })));

  // A closed session so the admin "avg session" KPI has a real measurement.
  await insert(svc, 'session_events', [{
    user_id: studentId,
    started_at: iso(new Date(Date.now() - 20 * 60_000)),
    ended_at: iso(new Date(Date.now() - 12 * 60_000)),
  }]);

  return {
    studentId, studentEmail, adminId, adminEmail, otherId, otherEmail,
    taskIds: tasks.map((t) => t.id),
    routineIds: routines.map((r) => r.id),
    reviewIds: { daily: reviews[0]!.id, weekly: reviews[1]!.id },
    today,
  };
}

async function insert(
  client: SupabaseClient, table: string, rows: Record<string, unknown>[],
  onConflict?: string,
): Promise<{ id: string }[]> {
  if (rows.length === 0) return [];
  // `select()` rather than `select('id')`: several of these tables are keyed by
  // user_id and have no id column at all.
  const query = onConflict
    ? client.from(table).upsert(rows, { onConflict }).select()
    : client.from(table).insert(rows).select();
  const { data, error } = await query;
  if (error) throw new Error(`seed ${table}: ${error.message}`);
  return (data ?? []) as { id: string }[];
}

/**
 * Signs in and returns a client carrying that person's real session — the same
 * thing the browser would hold. Every RLS assertion in the suite runs through
 * one of these, never through the service client.
 */
export async function signedInClient(
  email: string, password: string,
): Promise<SupabaseClient> {
  const client = await userClient();
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`sign-in failed for ${email}: ${error.message}`);
  return client;
}
