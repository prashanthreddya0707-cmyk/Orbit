import type {
  ActivityEventsRow, AdminApiKeysRow, AdminSlashCommandsRow, AiChatMessagesRow, AiReviewsRow,
  GoalsRow, LegalDocumentsRow, NotificationsRow, ParentAccountabilitySettingsRow, ParentAlertsRow,
  ProfilesRow, RoutineInstancesRow, RoutinesRow, TasksRow, TelegramLinksRow, UserReportsRow,
  WellnessEntriesRow, WellnessGoalsRow,
} from '@/lib/types/database';
import { FIXTURE_ADMIN_ID, FIXTURE_USER_ID, fixtureId, resetIdCounter } from './ids';
import { addDays, parseTime, today } from '@/lib/utils/date';
import { DEFAULT_WELLNESS_GOALS, wellnessBreakdown } from './wellness-score';

/**
 * The in-memory fixture store.
 *
 * Phase 2 is deliberately disconnected from the network: every data-layer
 * function reads and writes this object instead of calling Supabase, so the
 * whole UI is genuinely interactive (completing a task really does move it and
 * update the progress bar) without a client ever touching the project. Phase 3
 * replaces the bodies of the functions in lib/data/*.ts; this file and the
 * fixture ids then go away.
 *
 * Row shapes are the generated ones from lib/types/database.ts, which are
 * derived from the migrations — so the fixtures are shaped exactly like the
 * rows Phase 3 will receive.
 */
export interface FixtureStore {
  profiles: ProfilesRow[];
  goals: GoalsRow[];
  wellness_goals: WellnessGoalsRow[];
  wellness_entries: WellnessEntriesRow[];
  routines: RoutinesRow[];
  routine_instances: RoutineInstancesRow[];
  tasks: TasksRow[];
  ai_reviews: AiReviewsRow[];
  ai_chat_messages: AiChatMessagesRow[];
  notifications: NotificationsRow[];
  parent_accountability_settings: ParentAccountabilitySettingsRow[];
  parent_alerts: ParentAlertsRow[];
  telegram_links: TelegramLinksRow[];
  admin_slash_commands: AdminSlashCommandsRow[];
  admin_api_keys: AdminApiKeysRow[];
  user_reports: UserReportsRow[];
  legal_documents: LegalDocumentsRow[];
  activity_events: ActivityEventsRow[];
}

const stamp = () => new Date().toISOString();

/** Seeds the store with the design handoff's own example content. */
export function seedStore(): FixtureStore {
  resetIdCounter();
  const now = stamp();
  const d = today();

  const profiles: ProfilesRow[] = [
    {
      id: FIXTURE_USER_ID,
      full_name: 'Ananya Rao',
      college_email: 'ananya.rao@vitstudent.ac.in',
      college: 'VIT Vellore',
      course_and_year: 'B.Tech Computer Science, Year 2',
      avatar_url: null,
      role: 'student',
      is_blocked: false,
      blocked_at: null,
      blocked_by: null,
      onboarded_at: now,
      deletion_requested_at: null,
      created_at: now,
      updated_at: now,
    },
    {
      id: FIXTURE_ADMIN_ID,
      full_name: 'Ada Operator',
      college_email: 'admin.test@orbit.dev',
      college: null,
      course_and_year: null,
      avatar_url: null,
      role: 'admin',
      is_blocked: false,
      blocked_at: null,
      blocked_by: null,
      onboarded_at: now,
      deletion_requested_at: null,
      created_at: now,
      updated_at: now,
    },
  ];

  const goals: GoalsRow[] = [
    {
      id: fixtureId('goal'), user_id: FIXTURE_USER_ID, kind: 'short_term',
      description: 'Finish the DBMS project', target_date: addDays(d, 2),
      status: 'active', created_at: now, updated_at: now,
    },
    {
      id: fixtureId('goal'), user_id: FIXTURE_USER_ID, kind: 'long_term',
      description: 'Get a summer internship', target_date: addDays(d, 90),
      status: 'active', created_at: now, updated_at: now,
    },
  ];

  // The design's six sample tasks for today.
  const taskSeed: [string, string, TasksRow['tag'], TasksRow['priority'], boolean][] = [
    ['7:00 AM', 'Morning workout', 'Wellness', 'Normal', true],
    ['9:00 AM', 'DSA lecture', 'Career', 'Normal', true],
    ['11:00 AM', 'DBMS assignment', 'Career', 'High', false],
    ['2:00 PM', 'Study group — OS midterm prep', 'Career', 'Normal', false],
    ['6:00 PM', 'Gym', 'Wellness', 'Normal', false],
    ['8:00 PM', 'Read 20 pages', 'Health', 'Low', false],
  ];
  const tasks: TasksRow[] = taskSeed.map(([time, title, tag, priority, done]) => ({
    id: fixtureId('task'),
    user_id: FIXTURE_USER_ID,
    title,
    task_date: d,
    scheduled_time: parseTime(time),
    tag,
    priority,
    status: done ? 'done' : 'todo',
    source: 'manual',
    routine_id: null,
    completed_at: done ? now : null,
    created_at: now,
    updated_at: now,
  }));

  // The design's four routines, with their streak positions.
  const routineSeed: [string, RoutinesRow['cadence'], number | null, string, number, number, number, RoutinesRow['wellness_metric'], number | null, boolean][] = [
    ['Morning workout', 'daily', null, '7:00 AM', 30, 12, 21, 'exercise', 30, true],
    ['8 hrs sleep', 'daily', null, '11:15 PM', 480, 4, 11, 'sleep', 1.5, true],
    ['Sunday meal prep', 'weekly', 0, '5:00 PM', 60, 3, 6, null, null, false],
    ['Evening walk', 'weekdays', null, '9:00 PM', 25, 0, 14, 'steps', 2400, true],
  ];
  const routines: RoutinesRow[] = routineSeed.map(
    ([name, cadence, weekly_day, time, duration_minutes, current_streak, best_streak, metric, amount, is_active]) => ({
      id: fixtureId('rout'),
      user_id: FIXTURE_USER_ID,
      name,
      cadence,
      weekly_day,
      scheduled_time: parseTime(time),
      duration_minutes,
      wellness_metric: metric,
      wellness_metric_amount: amount,
      is_active,
      current_streak,
      best_streak,
      created_at: now,
      updated_at: now,
    }),
  );

  // 30 days of history per routine, so the heatmap and streaks have real data.
  // The pattern is derived from each routine's current streak: the most recent
  // `current_streak` days are done, the day before that is the break.
  const routine_instances: RoutineInstancesRow[] = [];
  for (const routine of routines) {
    for (let back = 29; back >= 0; back--) {
      const occurrence_date = addDays(d, -back);
      const dow = new Date(`${occurrence_date}T00:00:00Z`).getUTCDay();
      if (routine.cadence === 'weekdays' && (dow === 0 || dow === 6)) continue;
      if (routine.cadence === 'weekly' && dow !== routine.weekly_day) continue;

      let status: RoutineInstancesRow['status'];
      if (back === 0) {
        status = routine.name === 'Morning workout' ? 'done' : 'pending';
      } else if (back <= routine.current_streak) {
        status = 'done';
      } else if (back === routine.current_streak + 1) {
        status = routine.name === 'Sunday meal prep' ? 'skipped' : 'missed';
      } else {
        status = back % 7 === 3 ? 'missed' : 'done';
      }

      routine_instances.push({
        id: fixtureId('rins'),
        routine_id: routine.id,
        user_id: FIXTURE_USER_ID,
        occurrence_date,
        status,
        task_id: null,
        resolved_at: status === 'pending' ? null : now,
        created_at: now,
        updated_at: now,
      });
    }
  }

  // Seven days of wellness, ending on the design's "today" figures.
  const history: [number, number, number, number][] = [
    [7.1, 7, 40, 8600],
    [6.8, 8, 35, 8100],
    [6.4, 6, 30, 7800],
    [6.6, 7, 25, 7400],
    [6.2, 6, 30, 7900],
    [6.4, 7, 20, 6900],
    [6.5, 6, 25, 7200],
  ];
  const wellness_entries: WellnessEntriesRow[] = history.map(([sleep, water, exercise, steps], i) => ({
    id: fixtureId('well'),
    user_id: FIXTURE_USER_ID,
    entry_date: addDays(d, i - (history.length - 1)),
    sleep_hours: sleep,
    water_glasses: water,
    exercise_minutes: exercise,
    steps,
    created_at: now,
    updated_at: now,
  }));

  const wellness_goals: WellnessGoalsRow[] = [
    { user_id: FIXTURE_USER_ID, ...DEFAULT_WELLNESS_GOALS, created_at: now, updated_at: now },
  ];

  const todayScore = wellnessBreakdown(wellness_entries[wellness_entries.length - 1]!).score;

  const ai_reviews: AiReviewsRow[] = [
    {
      id: fixtureId('revw'), user_id: FIXTURE_USER_ID, kind: 'daily',
      period_start: d, period_end: d,
      content:
        `You finished 2 of 6 planned items so far today, and both of them landed before 10 AM — that is the pattern that keeps showing up in your good days.\n\n` +
        `The morning workout held again, taking your streak to 12 days. It is the most reliable habit you have and it is worth protecting rather than optimising.\n\n` +
        `Your wellness score is ${todayScore}. Sleep at 6.5 hrs against an 8 hr goal is the single biggest gap, and it is the same variable that predicts whether your evening tasks get done. The DBMS assignment is still open and has now slipped twice, both times in the evening.`,
      generated_at: now, created_at: now,
    },
    {
      id: fixtureId('revw'), user_id: FIXTURE_USER_ID, kind: 'weekly',
      period_start: addDays(d, -6), period_end: d,
      content:
        `Habit consistency is 78% this week, up 9 points on last week.\n\n` +
        `The morning workout is 7 for 7 — the standout. The evening walk is the one routine actively failing: missed four times, always on days with an evening study block.\n\n` +
        `Sleep averaged 6.8 hrs against an 8 hr goal, every day. Task completion at 31 of 42 is up, and the misses cluster on the same short-sleep days, so it is one root cause showing up twice.`,
      generated_at: now, created_at: now,
    },
  ];

  const ai_chat_messages: AiChatMessagesRow[] = [
    {
      id: fixtureId('chat'), user_id: FIXTURE_USER_ID, review_id: ai_reviews[0]!.id, role: 'assistant',
      content:
        "That's the review for today. Ask me why any part of it says what it says — I've got today's plan, your routines and your wellness entries in front of me.",
      created_at: now,
    },
    {
      id: fixtureId('chat'), user_id: FIXTURE_USER_ID, review_id: ai_reviews[1]!.id, role: 'assistant',
      content:
        "That's the week in summary. Ask me about any pattern in it — I can go back through all seven days.",
      created_at: now,
    },
  ];

  const notifSeed: [NotificationsRow['type'], string, string, boolean, NotificationsRow['escalation_status']][] = [
    ['task_missed', 'DBMS assignment is overdue', 'Scheduled 11:00 AM, high priority, still open.', false, null],
    ['routine_missed', "You missed yesterday's evening walk", 'Your streak reset to 0. Tonight starts a new one.', false, null],
    ['wellness_gap', 'Water intake is behind for today', '6 / 8 glasses with 4 hours left in the day.', false, null],
    ['parent_escalation', 'Study group — OS midterm prep was rescheduled', 'Moved to 4:00 PM before the grace period ran out.', true, 'resolved'],
    ['goal_deadline', 'DBMS project deadline is in 2 days', 'Short-term goal · due Friday. Two sessions are planned.', false, null],
    ['system', 'Weekly review is ready', 'Habit consistency is up 9% on last week.', true, null],
  ];
  const notifications: NotificationsRow[] = notifSeed.map(([type, title, body, read, esc], i) => ({
    id: fixtureId('notf'),
    user_id: FIXTURE_USER_ID,
    type,
    title,
    body,
    related_entity_type: null,
    related_entity_id: null,
    escalation_status: esc,
    read,
    created_at: new Date(Date.now() - i * 3_600_000).toISOString(),
  }));

  // A pending parent escalation, so the notifications screen has a live countdown.
  const highPriorityTask = tasks.find((t) => t.priority === 'High')!;
  const parent_alerts: ParentAlertsRow[] = [
    {
      id: fixtureId('palt'), user_id: FIXTURE_USER_ID, task_id: highPriorityTask.id,
      status: 'pending',
      grace_expires_at: new Date(Date.now() + 42 * 60_000).toISOString(),
      sent_at: null, resolved_at: null, failure_reason: null,
      created_at: now, updated_at: now,
    },
  ];

  const parent_accountability_settings: ParentAccountabilitySettingsRow[] = [
    {
      user_id: FIXTURE_USER_ID,
      enabled: true,
      parent_name: 'Sudha Rao',
      parent_phone: '+91 98450 21174',
      priority_threshold: 'high_only',
      grace_period: '60_min',
      daily_alert_cap: 1,
      alerts_sent_today: 0,
      alerts_reset_date: d,
      created_at: now,
      updated_at: now,
    },
  ];

  const telegram_links: TelegramLinksRow[] = [];

  const commandSeed: [string, string, boolean][] = [
    ['/today', "Sends today's plan as a message", true],
    ['/pending', "Lists what's still open today", true],
    ['/done', 'Marks a task or routine complete', true],
    ['/wellness', 'Logs water, steps or exercise', true],
    ['/help', 'Lists the commands the bot understands', true],
    ['/streak', 'Returns the current streak count', false],
  ];
  const admin_slash_commands: AdminSlashCommandsRow[] = commandSeed.map(([command, description, is_enabled]) => ({
    id: fixtureId('scmd'), command, description, is_enabled, created_at: now, updated_at: now,
  }));

  const admin_api_keys: AdminApiKeysRow[] = [
    {
      id: fixtureId('akey'), name: 'Primary review model', provider: 'openai-compatible',
      encrypted_key: '(never exposed to any client)', last_four: '4f2a', status: 'connected',
      last_called_at: now, last_call_ms: 412, failure_count: 0,
      created_by: FIXTURE_ADMIN_ID, created_at: now, updated_at: now,
    },
    {
      id: fixtureId('akey'), name: 'Fallback model', provider: 'openai-compatible',
      encrypted_key: '(never exposed to any client)', last_four: '9c71', status: 'standby',
      last_called_at: null, last_call_ms: null, failure_count: 0,
      created_by: FIXTURE_ADMIN_ID, created_at: now, updated_at: now,
    },
  ];

  const user_reports: UserReportsRow[] = [
    {
      id: fixtureId('rept'), reported_user_id: FIXTURE_USER_ID, reporter_id: null,
      reason: 'Reported for spam in a shared study group', status: 'pending',
      created_at: now, reviewed_at: null, reviewed_by: null,
    },
  ];

  const legal_documents: LegalDocumentsRow[] = [
    {
      id: fixtureId('legl'), doc_type: 'terms', version: 4,
      body:
        '1. Using Orbit\nOrbit is a planning and accountability tool for students. You keep ownership of everything you write into it — plans, routines, goals and wellness entries.\n\n' +
        "2. Your account\nOne account per person. You're responsible for keeping your login details private, and for the activity that happens under your account.\n\n" +
        '3. The Telegram companion\nConnecting Telegram is optional. When connected, Orbit sends reminders and accepts logging commands through the bot.\n\n' +
        '4. Ending your account\nYou can request deletion at any time from your profile. Your plans, routines and wellness history are removed within 30 days of the request.',
      is_published: true, published_at: now, published_by: FIXTURE_ADMIN_ID, created_at: now,
    },
    {
      id: fixtureId('legl'), doc_type: 'privacy', version: 3,
      body:
        '1. What we store\nYour name, college email, and the college and course details you enter during setup; the tasks, routines, goals and wellness figures you record; and, if you connect it, your Telegram account identifier.\n\n' +
        '2. What we do not do\nWe do not sell your data. Your plans, wellness history and AI conversations are not visible to other users, and platform administrators cannot read them either — those records are restricted at the database level, not merely hidden in the interface.\n\n' +
        '3. AI processing\nWhen a review is generated, only aggregated figures leave our systems: counts of tasks, streak lengths and wellness averages. Your name, email address and the text of your individual tasks are not sent to the AI provider.\n\n' +
        '4. Retention and deletion\nYou can request deletion from your profile. Plans, routines and wellness history are permanently removed within 30 days of that request.',
      is_published: true, published_at: now, published_by: FIXTURE_ADMIN_ID, created_at: now,
    },
  ];

  const activitySeed: [string, string, string | null][] = [
    ['signup', 'Priya Nair signed up', 'priya.nair@vitstudent.ac.in'],
    ['task_completed', 'Task completed: Morning workout', 'priority Normal, source routine'],
    ['telegram_command', 'Logged wellness via Telegram', '/wellness'],
    ['ai_review_generated', 'daily AI review generated', '412ms'],
    ['routine_missed', 'Routine missed: Evening walk', null],
  ];
  const activity_events: ActivityEventsRow[] = activitySeed.map(([event_type, summary, detail], i) => ({
    id: fixtureId('actv'),
    event_type,
    user_id: FIXTURE_USER_ID,
    summary,
    detail,
    created_at: new Date(Date.now() - i * 45_000).toISOString(),
  }));

  return {
    profiles, goals, wellness_goals, wellness_entries, routines, routine_instances, tasks,
    ai_reviews, ai_chat_messages, notifications, parent_accountability_settings, parent_alerts,
    telegram_links, admin_slash_commands, admin_api_keys, user_reports, legal_documents,
    activity_events,
  };
}

let store: FixtureStore = seedStore();

export const db = (): FixtureStore => store;

/** Restores the store to its seeded state. Called between tests. */
export function resetStore(): void {
  store = seedStore();
  listeners.forEach((l) => l());
}

// --- change notification ---------------------------------------------------
// React screens re-read the store after a mutation. In Phase 3 this role is
// played by TanStack Query's cache invalidation.
type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifyChanged(): void {
  listeners.forEach((l) => l());
}

export const nowISO = stamp;
