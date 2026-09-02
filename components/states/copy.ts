/**
 * Per-screen state copy, taken from the design prototype's own COPY map.
 *
 * The handoff is explicit that this wording is final, so it lives in one table
 * rather than being paraphrased inside each screen. Fields follow the
 * prototype's naming: e* = empty, err* = error, s* = success.
 */
export interface ScreenCopy {
  emptyTitle?: string;
  emptyBody?: string;
  emptyCta?: string;
  errorTitle?: string;
  errorBody?: string;
  successTitle?: string;
  successBody?: string;
  successCta?: string;
}

export const SCREEN_COPY = {
  landing: {
    errorTitle: 'Something went wrong',
    errorBody: "The page didn't load. Refresh to try again.",
  },
  signup: {
    successTitle: 'Account created',
    successBody: 'Next: three quick questions so Orbit knows your semester.',
    successCta: 'Start guided setup',
    errorTitle: "We couldn't create your account",
    errorBody: 'The sign-up didn’t reach the server. Your details are still in the form — try again.',
  },
  login: {
    successTitle: 'Welcome back, Ananya',
    successBody: 'Your streak is intact — 12 days on the morning workout.',
    successCta: 'Go to dashboard',
    errorTitle: "We couldn't sign you in",
    errorBody: 'The connection dropped before we could check your details. Try again.',
  },
  setup: {
    errorTitle: "Setup couldn't be saved",
    errorBody: 'Your first routine didn’t save. Nothing else was lost — try again.',
    successTitle: "You're all set",
    successBody: 'Your first routine is live and today’s plan is ready.',
    successCta: 'Connect Telegram',
  },
  dashboard: {
    emptyTitle: 'Your dashboard fills in as you plan',
    emptyBody: 'Add a task or a routine and the Morning Brief, streaks and wellness score start showing up here.',
    emptyCta: 'Open the planner',
    errorTitle: "Couldn't load your dashboard",
    errorBody: 'The connection dropped while fetching today. Nothing you logged was lost.',
    successTitle: 'Morning Brief cleared',
    successBody: "You're set for the day. The next brief lands tomorrow at 7:00 AM.",
    successCta: 'Back to dashboard',
  },
  planner: {
    emptyTitle: 'Nothing planned for today',
    emptyBody: 'Add your first task, tag it Career, Health or Wellness, and set a priority.',
    emptyCta: 'Add a task',
    errorTitle: "Couldn't load today's plan",
    errorBody: "We couldn't reach the planner. Your saved tasks are safe.",
    successTitle: 'Task added',
    successBody: "DBMS revision is on today's plan at 4:00 PM.",
    successCta: 'Back to the plan',
  },
  routines: {
    emptyTitle: 'No routines yet',
    emptyBody: 'A routine is a template that repeats. Create one and Orbit generates a fresh instance each day it’s scheduled.',
    emptyCta: 'Create routine',
    errorTitle: "Couldn't load your routines",
    errorBody: 'Streaks and history are temporarily unavailable. Nothing has been reset.',
    successTitle: 'Routine created',
    successBody: 'Evening reading repeats every weekday at 9:00 PM.',
    successCta: 'Back to routines',
  },
  wellness: {
    emptyTitle: 'No wellness data yet',
    emptyBody: 'Log sleep, water, exercise or steps and your daily score appears. Goals default to 8 hrs, 8 cups, 30 min and 8,000 steps.',
    emptyCta: 'Log your first entry',
    errorTitle: "Couldn't load wellness data",
    errorBody: "Today's entries didn't sync. They'll upload when the connection is back.",
    successTitle: 'Water logged',
    successBody: '7 / 8 glasses today. One more and you hit the goal.',
    successCta: 'Back to wellness',
  },
  review: {
    emptyTitle: 'Your first review lands tonight',
    emptyBody: 'Orbit reviews the day at 10:00 PM once there’s a plan to compare against. Weekly reviews start on Sunday.',
    emptyCta: 'Open the planner',
    errorTitle: "Review couldn't be generated",
    errorBody: "The AI request timed out. Your day's data is intact and we'll retry automatically.",
    successTitle: 'Review ready',
    successBody: 'Your daily review has been generated.',
    successCta: 'Read the review',
  },
  notifications: {
    emptyTitle: "You're all caught up",
    emptyBody: 'Reminders about missed tasks, missed routines, wellness gaps and approaching deadlines land here.',
    emptyCta: 'Back to dashboard',
    errorTitle: "Couldn't load notifications",
    errorBody: "The inbox didn't respond. Reminders are still being delivered to Telegram.",
    successTitle: 'All caught up',
    successBody: '3 notifications marked as read.',
    successCta: 'Back to dashboard',
  },
  telegram: {
    emptyTitle: 'Not connected yet',
    emptyBody: 'Connect Telegram to get the Morning Brief and log with /done and /wellness.',
    emptyCta: 'Start connecting',
    errorTitle: 'Verification failed',
    errorBody: 'That code has expired or was already used. Generate a new one and send it to @OrbitBuddyBot.',
    successTitle: 'Telegram connected',
    successBody: "You'll get the Morning Brief at 7:00 AM and can log with /done and /wellness.",
    successCta: 'Continue to dashboard',
  },
  profile: {
    emptyTitle: 'Nothing here yet',
    emptyBody: 'Your goals and settings appear here once guided setup is complete.',
    emptyCta: 'Open guided setup',
    errorTitle: "Couldn't save your profile",
    errorBody: 'The change didn’t reach the server. Try again — your edits are still in the form.',
    successTitle: 'Profile saved',
    successBody: 'Your college details and goals are up to date.',
    successCta: 'Back to profile',
  },
  legal: {
    emptyTitle: 'Nothing published yet',
    emptyBody: 'The Terms and Privacy documents appear here once an administrator publishes them.',
    emptyCta: 'Back to dashboard',
    errorTitle: "Couldn't load this document",
    errorBody: "The published version didn't load. Try again in a moment.",
    successTitle: 'Document loaded',
    successBody: 'You are reading the current published version.',
    successCta: 'Back to profile',
  },

  // --- admin ---------------------------------------------------------------
  adminLogin: {
    errorTitle: "Couldn't sign in",
    errorBody: 'The console did not respond. Try again in a moment.',
    successTitle: 'Signed in to the console',
    // Deliberately carries no figures. This renders on every real admin login,
    // so a hardcoded count would state a number the platform has never checked
    // — on a fresh deployment the old copy claimed 1,248 users against an empty
    // database. Live totals belong on the dashboard, which actually queries them.
    successBody: 'You are signed in as a platform operator.',
    successCta: 'Open admin dashboard',
  },
  adminDashboard: {
    emptyTitle: 'Nothing to monitor yet',
    emptyBody: 'Once students start signing up, activity, flags and AI usage appear here.',
    emptyCta: 'Open analytics',
    errorTitle: "Couldn't load the overview",
    errorBody: "The metrics service didn't respond. Live data collection is unaffected.",
    successTitle: 'Overview refreshed',
    successBody: 'Platform metrics are up to date.',
    successCta: 'Back to dashboard',
  },
  adminAnalytics: {
    emptyTitle: 'No analytics for this period',
    emptyBody: 'There was no recorded activity in the selected range. Try a wider window.',
    emptyCta: 'Reset the range',
    errorTitle: 'Analytics failed to load',
    errorBody: 'The query timed out. Nothing has been lost — try again.',
    successTitle: 'Analytics updated',
    successBody: 'The selected range has been recalculated.',
    successCta: 'Back to analytics',
  },
  adminRealtime: {
    emptyTitle: 'Nobody is online right now',
    emptyBody: 'Live activity, task updates, Telegram messages and AI requests stream in here as they happen.',
    emptyCta: 'Back to dashboard',
    errorTitle: 'Live stream disconnected',
    errorBody: "The realtime socket dropped. Reconnecting doesn't affect stored data.",
    successTitle: 'Stream reconnected',
    successBody: 'Live activity is flowing again.',
    successCta: 'Back to the feed',
  },
  adminInsights: {
    emptyTitle: 'Not enough data for insights',
    emptyBody: 'Engagement comparisons need at least seven days of activity.',
    emptyCta: 'Back to dashboard',
    errorTitle: "Couldn't build insights",
    errorBody: 'The aggregation job failed. It will retry on the next cycle.',
    successTitle: 'Insights rebuilt',
    successBody: 'Engagement figures are up to date.',
    successCta: 'Back to insights',
  },
  adminUsers: {
    emptyTitle: 'No users match that search',
    emptyBody: 'Try a different name or email, or clear the search to see every account.',
    emptyCta: 'Clear search',
    errorTitle: "Couldn't load the user list",
    errorBody: 'The directory didn’t respond. No accounts were changed.',
    successTitle: 'User blocked',
    successBody: 'Rohit Menon can no longer sign in. Their data is retained for 30 days.',
    successCta: 'Back to user list',
  },
  adminKeys: {
    emptyTitle: 'No API key configured',
    emptyBody: 'Reviews and the Morning Brief stay paused until a key is added and tested.',
    emptyCta: 'Add a key',
    errorTitle: 'Connection test failed',
    errorBody: 'The provider rejected the key: 401 unauthorized. Check it was copied in full.',
    successTitle: 'Key saved and verified',
    successBody: 'Test call returned in 412 ms. Review generation is live.',
    successCta: 'Back to keys',
  },
  adminCommands: {
    emptyTitle: 'No commands yet',
    emptyBody: 'Create the first slash command students can use from the Telegram companion.',
    emptyCta: 'Create command',
    errorTitle: "Couldn't load commands",
    errorBody: 'The bot config service is unreachable. Existing commands keep working.',
    successTitle: 'Command saved',
    successBody: '/focus is live for all connected students.',
    successCta: 'Back to commands',
  },
  adminLegal: {
    emptyTitle: 'Nothing published yet',
    emptyBody: 'Write the first version of this document and publish it to make it live.',
    emptyCta: 'Start writing',
    errorTitle: 'Publish failed',
    errorBody: 'The document didn’t save. Your edits are still in the editor — try publishing again.',
    successTitle: 'Published',
    successBody: 'Version 5 is live for all users. Version 4 is archived.',
    successCta: 'Back to the editor',
  },
} satisfies Record<string, ScreenCopy>;

export type ScreenKey = keyof typeof SCREEN_COPY;

/**
 * Typed accessor. `satisfies` above preserves the exact key union for
 * `ScreenKey`, but narrows each entry to only the fields it actually declares;
 * this widens the result back to `ScreenCopy` so callers can read any field.
 */
export const screenCopy = (key: ScreenKey): ScreenCopy => SCREEN_COPY[key];
