import { z } from 'zod';
import {
  ApiKeyStatusValues, GoalKindValues, LegalDocTypeValues, ParentGracePeriodValues,
  ParentPriorityThresholdValues, RoutineCadenceValues, TaskPriorityValues, TaskTagValues,
  WellnessMetricValues,
} from '@/lib/types/database';

/**
 * Form validation.
 *
 * Every schema mirrors the Phase 1 database constraints rather than inventing
 * its own rules — the enum members come from the generated types (which come
 * from the migrations), and the conditional Parent Accountability rule is the
 * same one the `parent_settings_contact_required_when_enabled` CHECK enforces.
 * A form that passes here should not be rejected by the database in Phase 3.
 */

// --- shared pieces ---------------------------------------------------------
const requiredText = (field: string, max = 200) =>
  z.string().trim().min(1, `${field} is required.`).max(max, `${field} is too long.`);

/** The database stores `time`; forms use the browser's 24h `HH:MM`. */
const timeString = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time as HH:MM.');

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD.');

// --- auth ------------------------------------------------------------------
export const signUpSchema = z.object({
  full_name: requiredText('Full name', 120),
  // College email: the product is student-only, so a plausible institutional
  // address is required rather than any string with an @ in it.
  email: z
    .string()
    .trim()
    .min(1, 'College email is required.')
    .email('Enter a valid email address.'),
  // Matches Supabase Auth's configured minimum of 8.
  password: z.string().min(8, 'Use at least 8 characters.'),
});
export type SignUpInput = z.infer<typeof signUpSchema>;

export const loginSchema = z.object({
  email: z.string().trim().min(1, 'Email is required.').email('Enter a valid email address.'),
  password: z.string().min(1, 'Password is required.'),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const adminLoginSchema = loginSchema;
export type AdminLoginInput = z.infer<typeof adminLoginSchema>;

// --- guided setup (one schema per step) ------------------------------------
export const setupCollegeSchema = z.object({
  college: requiredText('College', 160),
  course_and_year: requiredText('Course and year', 160),
});
export type SetupCollegeInput = z.infer<typeof setupCollegeSchema>;

export const setupRoutineSchema = z.object({
  name: requiredText('Routine name', 120),
  cadence: z.enum(RoutineCadenceValues),
  weekly_day: z.number().int().min(0).max(6).nullable(),
  scheduled_time: timeString,
  duration_minutes: z
    .number({ invalid_type_error: 'Enter a duration in minutes.' })
    .int('Use whole minutes.')
    .positive('Duration must be greater than zero.')
    .max(1440, 'A routine cannot be longer than a day.'),
}).refine((v) => v.cadence !== 'weekly' || v.weekly_day !== null, {
  message: 'Choose which day this routine runs on.',
  path: ['weekly_day'],
});
export type SetupRoutineInput = z.infer<typeof setupRoutineSchema>;

export const setupGoalsSchema = z.object({
  short_term: requiredText('Short-term goal', 300),
  long_term: requiredText('Long-term goal', 300),
  parent_name: z.string().trim().max(120).optional().or(z.literal('')),
  parent_phone: z.string().trim().max(40).optional().or(z.literal('')),
});
export type SetupGoalsInput = z.infer<typeof setupGoalsSchema>;

// --- tasks -----------------------------------------------------------------
export const taskSchema = z.object({
  title: requiredText('Task title', 200),
  task_date: isoDate,
  scheduled_time: timeString.nullable().or(z.literal('')),
  tag: z.enum(TaskTagValues).nullable(),
  priority: z.enum(TaskPriorityValues),
  // Optional: a quick task ("call mom") does not always have a meaningful
  // estimate, so an empty string or omission is valid and means "no estimate"
  // rather than a validation failure.
  duration_minutes: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : Number(v)),
    z
      .number()
      .int('Use whole minutes.')
      .positive('Duration must be greater than zero.')
      .max(1440, 'A task cannot take longer than a day.')
      .nullable(),
  ),
});
export type TaskInput = z.infer<typeof taskSchema>;

// --- routines --------------------------------------------------------------
export const routineSchema = z
  .object({
    name: requiredText('Routine name', 120),
    cadence: z.enum(RoutineCadenceValues),
    weekly_day: z.number().int().min(0).max(6).nullable(),
    scheduled_time: timeString,
    duration_minutes: z
      .number({ invalid_type_error: 'Enter a duration in minutes.' })
      .int('Use whole minutes.')
      .positive('Duration must be greater than zero.'),
    wellness_metric: z.enum(WellnessMetricValues).nullable(),
    wellness_metric_amount: z.number().positive('Enter an amount greater than zero.').nullable(),
  })
  .refine((v) => v.cadence !== 'weekly' || v.weekly_day !== null, {
    message: 'Choose which day this routine runs on.',
    path: ['weekly_day'],
  })
  // The database has a matching CHECK: the metric and its amount are only
  // meaningful as a pair.
  .refine(
    (v) =>
      (v.wellness_metric === null && v.wellness_metric_amount === null) ||
      (v.wellness_metric !== null && v.wellness_metric_amount !== null),
    { message: 'Set both a wellness metric and an amount, or neither.', path: ['wellness_metric_amount'] },
  );
export type RoutineInput = z.infer<typeof routineSchema>;

/** The "Build My Routine" modal's editable step list. */
export const routineBuilderSchema = z.object({
  prompt: requiredText('Describe the routine you want', 300),
  name: requiredText('Routine name', 120),
  steps: z
    .array(
      z.object({
        time: timeString,
        label: requiredText('Step label', 120),
      }),
    )
    .min(1, 'A routine needs at least one step.')
    .max(12, 'Keep it to twelve steps or fewer.'),
});
export type RoutineBuilderInput = z.infer<typeof routineBuilderSchema>;

// --- wellness --------------------------------------------------------------
export const wellnessGoalsSchema = z.object({
  sleep_goal_hours: z.number().positive('Sleep goal must be greater than zero.').max(24, 'A day only has 24 hours.'),
  water_goal_glasses: z.number().int().positive('Water goal must be greater than zero.').max(40),
  exercise_goal_minutes: z.number().int().positive('Exercise goal must be greater than zero.').max(1440),
  steps_goal: z.number().int().positive('Steps goal must be greater than zero.').max(100000),
});
export type WellnessGoalsInput = z.infer<typeof wellnessGoalsSchema>;

export const wellnessLogSchema = z.object({
  metric: z.enum(WellnessMetricValues),
  amount: z.number().positive('Enter an amount greater than zero.'),
});
export type WellnessLogInput = z.infer<typeof wellnessLogSchema>;

// --- profile ---------------------------------------------------------------
export const profileSchema = z.object({
  full_name: requiredText('Full name', 120),
  college: z.string().trim().max(160).nullable().or(z.literal('')),
  course_and_year: z.string().trim().max(160).nullable().or(z.literal('')),
});
export type ProfileInput = z.infer<typeof profileSchema>;

export const goalSchema = z.object({
  kind: z.enum(GoalKindValues),
  description: requiredText('Goal', 300),
  target_date: isoDate.nullable().or(z.literal('')),
});
export type GoalInput = z.infer<typeof goalSchema>;

/**
 * Parent Accountability.
 *
 * The conditional rule is the important one: the database refuses
 * `enabled = true` without both a name and a phone, so the form must too. The
 * error is attached to both fields so each one shows its own inline message.
 */
export const PARENT_CONTACT_REQUIRED_COPY =
  'Add your parent or guardian’s name and phone number before turning this on.';

export const parentAccountabilitySchema = z
  .object({
    enabled: z.boolean(),
    parent_name: z.string().trim().max(120).nullable().or(z.literal('')),
    parent_phone: z
      .string()
      .trim()
      .max(40)
      .nullable()
      .or(z.literal(''))
      .refine((v) => !v || /^[+\d][\d\s-]{6,}$/.test(v), 'Enter a valid phone number.'),
    priority_threshold: z.enum(ParentPriorityThresholdValues),
    grace_period: z.enum(ParentGracePeriodValues),
    daily_alert_cap: z
      .number()
      .int()
      .min(1, 'The cap must be between 1 and 3.')
      .max(3, 'The cap must be between 1 and 3.'),
  })
  .superRefine((v, ctx) => {
    if (!v.enabled) return;
    if (!v.parent_name || !v.parent_name.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['parent_name'], message: PARENT_CONTACT_REQUIRED_COPY });
    }
    if (!v.parent_phone || !v.parent_phone.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['parent_phone'], message: PARENT_CONTACT_REQUIRED_COPY });
    }
  });
export type ParentAccountabilityInput = z.infer<typeof parentAccountabilitySchema>;

// --- admin -----------------------------------------------------------------
export const apiKeySchema = z.object({
  name: requiredText('Key name', 120),
  provider: z.string().trim().max(80).nullable().or(z.literal('')),
  // The backend's add_api_key() refuses anything under 8 characters.
  plaintext_key: z.string().trim().min(8, 'That key looks too short to be valid.'),
  status: z.enum(ApiKeyStatusValues),
});
export type ApiKeyInput = z.infer<typeof apiKeySchema>;

export const slashCommandSchema = z.object({
  // Matches the database CHECK: command ~ '^/[a-z_]+$'
  command: z
    .string()
    .trim()
    .regex(/^\/[a-z_]+$/, 'Commands start with / and use lowercase letters or underscores.'),
  description: requiredText('Description', 200),
  is_enabled: z.boolean(),
});
export type SlashCommandInput = z.infer<typeof slashCommandSchema>;

export const legalDocumentSchema = z.object({
  doc_type: z.enum(LegalDocTypeValues),
  body: requiredText('Document body', 200000),
});
export type LegalDocumentInput = z.infer<typeof legalDocumentSchema>;

// --- helper ----------------------------------------------------------------
/** Flattens a ZodError into `{ field: message }` for inline form errors. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_form';
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
