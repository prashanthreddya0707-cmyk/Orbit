/* eslint-disable */
// ---------------------------------------------------------------------------
// GENERATED FILE — do not edit by hand.
//
// Produced by `node scripts/generate-types.mjs` from supabase/migrations/*.sql,
// so these enums and row shapes are the ones the database actually has. When
// Phase 3 swaps the fixture data layer for real Supabase calls, the types on
// both sides already agree.
// ---------------------------------------------------------------------------

export type Json = string | number | boolean | null | { [k: string]: Json } | Json[];

export const AiReviewKindValues = ['daily', 'weekly'] as const;
export type AiReviewKind = (typeof AiReviewKindValues)[number];

export const ApiKeyStatusValues = ['connected', 'standby', 'revoked'] as const;
export type ApiKeyStatus = (typeof ApiKeyStatusValues)[number];

export const ChatRoleValues = ['user', 'assistant'] as const;
export type ChatRole = (typeof ChatRoleValues)[number];

export const EscalationStatusValues = ['pending', 'resolved'] as const;
export type EscalationStatus = (typeof EscalationStatusValues)[number];

export const GoalKindValues = ['short_term', 'long_term'] as const;
export type GoalKind = (typeof GoalKindValues)[number];

export const GoalStatusValues = ['active', 'completed'] as const;
export type GoalStatus = (typeof GoalStatusValues)[number];

export const LegalDocTypeValues = ['terms', 'privacy'] as const;
export type LegalDocType = (typeof LegalDocTypeValues)[number];

export const NotificationTypeValues = ['task_missed', 'routine_missed', 'wellness_gap', 'wellness_risk', 'goal_deadline', 'parent_escalation', 'system'] as const;
export type NotificationType = (typeof NotificationTypeValues)[number];

export const ParentAlertStatusValues = ['pending', 'sent', 'resolved', 'failed'] as const;
export type ParentAlertStatus = (typeof ParentAlertStatusValues)[number];

export const ParentGracePeriodValues = ['30_min', '60_min', '2_hours', 'end_of_day'] as const;
export type ParentGracePeriod = (typeof ParentGracePeriodValues)[number];

export const ParentPriorityThresholdValues = ['high_only', 'high_and_normal', 'any_task'] as const;
export type ParentPriorityThreshold = (typeof ParentPriorityThresholdValues)[number];

export const ReportStatusValues = ['pending', 'reviewed', 'dismissed'] as const;
export type ReportStatus = (typeof ReportStatusValues)[number];

export const RoutineCadenceValues = ['daily', 'weekdays', 'weekly'] as const;
export type RoutineCadence = (typeof RoutineCadenceValues)[number];

export const RoutineInstanceStatusValues = ['pending', 'done', 'missed', 'skipped', 'rescheduled', 'do_later'] as const;
export type RoutineInstanceStatus = (typeof RoutineInstanceStatusValues)[number];

export const TaskPriorityValues = ['Low', 'Normal', 'High'] as const;
export type TaskPriority = (typeof TaskPriorityValues)[number];

export const TaskSourceValues = ['manual', 'routine'] as const;
export type TaskSource = (typeof TaskSourceValues)[number];

export const TaskStatusValues = ['todo', 'done', 'missed', 'rescheduled'] as const;
export type TaskStatus = (typeof TaskStatusValues)[number];

export const TaskTagValues = ['Career', 'Health', 'Wellness'] as const;
export type TaskTag = (typeof TaskTagValues)[number];

export const TelegramLogStatusValues = ['ok', 'blocked', 'denied', 'no_match'] as const;
export type TelegramLogStatus = (typeof TelegramLogStatusValues)[number];

export const UserRoleValues = ['student', 'admin'] as const;
export type UserRole = (typeof UserRoleValues)[number];

export const WellnessMetricValues = ['sleep', 'water', 'exercise', 'steps'] as const;
export type WellnessMetric = (typeof WellnessMetricValues)[number];

export interface ActivityEventsRow {
  id: string;
  event_type: string;
  user_id: string | null;
  summary: string;
  detail: string | null;
  created_at: string;
}

export interface AdminApiKeysRow {
  id: string;
  name: string;
  provider: string | null;
  encrypted_key: string;
  last_four: string;
  status: ApiKeyStatus;
  last_called_at: string | null;
  last_call_ms: number | null;
  failure_count: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminLoginAttemptsRow {
  id: string;
  email: string;
  succeeded: boolean;
  failure_stage: string | null;
  created_at: string;
}

export interface AdminSlashCommandsRow {
  id: string;
  command: string;
  description: string;
  is_enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface AiChatMessagesRow {
  id: string;
  user_id: string;
  review_id: string | null;
  role: ChatRole;
  content: string;
  created_at: string;
}

export interface AiReviewsRow {
  id: string;
  user_id: string;
  kind: AiReviewKind;
  period_start: string;
  period_end: string;
  content: string;
  generated_at: string;
  created_at: string;
}

export interface FocusSessionsRow {
  id: string;
  user_id: string;
  task_id: string | null;
  started_at: string;
  paused_seconds_total: number;
  ended_at: string | null;
  planned_minutes: number;
  created_at: string;
  updated_at: string;
}

export interface GoalsRow {
  id: string;
  user_id: string;
  kind: GoalKind;
  description: string;
  target_date: string | null;
  status: GoalStatus;
  created_at: string;
  updated_at: string;
}

export interface LegalDocumentsRow {
  id: string;
  doc_type: LegalDocType;
  version: number;
  body: string;
  is_published: boolean;
  published_at: string | null;
  published_by: string | null;
  created_at: string;
}

export interface NotificationsRow {
  id: string;
  user_id: string;
  type: NotificationType;
  title: string;
  body: string;
  related_entity_type: string | null;
  related_entity_id: string | null;
  escalation_status: EscalationStatus | null;
  read: boolean;
  created_at: string;
}

export interface ParentAccountabilitySettingsRow {
  user_id: string;
  enabled: boolean;
  priority_threshold: ParentPriorityThreshold;
  grace_period: ParentGracePeriod;
  daily_alert_cap: number;
  alerts_sent_today: number;
  alerts_reset_date: string;
  created_at: string;
  updated_at: string;
}

export interface ParentAlertsRow {
  id: string;
  user_id: string;
  task_id: string;
  status: ParentAlertStatus;
  grace_expires_at: string;
  sent_at: string | null;
  resolved_at: string | null;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProfilesRow {
  id: string;
  full_name: string;
  college_email: string;
  college: string | null;
  course_and_year: string | null;
  avatar_url: string | null;
  role: UserRole;
  is_blocked: boolean;
  blocked_at: string | null;
  blocked_by: string | null;
  onboarded_at: string | null;
  deletion_requested_at: string | null;
  notifications_enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface RoutineInstancesRow {
  id: string;
  routine_id: string;
  user_id: string;
  occurrence_date: string;
  status: RoutineInstanceStatus;
  task_id: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface RoutinesRow {
  id: string;
  user_id: string;
  name: string;
  cadence: RoutineCadence;
  weekly_day: number | null;
  scheduled_time: string;
  duration_minutes: number;
  wellness_metric: WellnessMetric | null;
  wellness_metric_amount: number | null;
  is_active: boolean;
  current_streak: number;
  best_streak: number;
  created_at: string;
  updated_at: string;
}

export interface SessionEventsRow {
  id: string;
  user_id: string;
  started_at: string;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TasksRow {
  id: string;
  user_id: string;
  title: string;
  task_date: string;
  scheduled_time: string | null;
  tag: TaskTag | null;
  priority: TaskPriority;
  status: TaskStatus;
  source: TaskSource;
  routine_id: string | null;
  duration_minutes: number | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TelegramCommandLogsRow {
  id: string;
  user_id: string | null;
  telegram_user_id: string;
  command: string;
  raw_text: string | null;
  status: TelegramLogStatus;
  created_at: string;
}

export interface TelegramLinksRow {
  user_id: string;
  telegram_user_id: string;
  telegram_username: string | null;
  connected_at: string;
  is_active: boolean;
  updated_at: string;
}

/**
 * Rows are never read by the client — the issuing RPC returns the code, and
 * the webhook redeems it service-side. The type exists for the DB suites.
 */
export interface TelegramPairingCodesRow {
  code: string;
  user_id: string;
  created_at: string;
  expires_at: string;
  consumed_at: string | null;
  consumed_by_telegram_user_id: string | null;
}

/** What `issue_telegram_pairing_code()` hands back to the Telegram screen. */
export interface TelegramPairingCode {
  code: string;
  expires_at: string;
}

export interface UserReportsRow {
  id: string;
  reported_user_id: string;
  reporter_id: string | null;
  reason: string;
  status: ReportStatus;
  created_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
}

export interface WellnessEntriesRow {
  id: string;
  user_id: string;
  entry_date: string;
  sleep_hours: number;
  water_glasses: number;
  exercise_minutes: number;
  steps: number;
  created_at: string;
  updated_at: string;
}

export interface WellnessGoalsRow {
  user_id: string;
  sleep_goal_hours: number;
  water_goal_glasses: number;
  exercise_goal_minutes: number;
  steps_goal: number;
  created_at: string;
  updated_at: string;
}

export const TABLE_NAMES = ['activity_events', 'admin_api_keys', 'admin_login_attempts', 'admin_slash_commands', 'ai_chat_messages', 'ai_reviews', 'focus_sessions', 'goals', 'legal_documents', 'notifications', 'parent_accountability_settings', 'parent_alerts', 'profiles', 'routine_instances', 'routines', 'session_events', 'tasks', 'telegram_command_logs', 'telegram_links', 'telegram_pairing_codes', 'user_reports', 'wellness_entries', 'wellness_goals'] as const;
export type TableName = (typeof TABLE_NAMES)[number];
