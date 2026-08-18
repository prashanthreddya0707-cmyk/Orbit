import { describe, expect, it } from 'vitest';
import {
  adminLoginSchema, apiKeySchema, fieldErrors, goalSchema, legalDocumentSchema, loginSchema,
  parentAccountabilitySchema, PARENT_CONTACT_REQUIRED_COPY, profileSchema, routineBuilderSchema,
  routineSchema, setupCollegeSchema, setupGoalsSchema, setupRoutineSchema, signUpSchema,
  slashCommandSchema, taskSchema, totpSchema, wellnessGoalsSchema, wellnessLogSchema,
} from '@/lib/schemas';

// §8.2 — every Zod schema: a valid case passes, each required field failing
// produces the right message, and each enum/format constraint is enforced.

const errorFor = (result: { success: boolean; error?: any }, field: string) =>
  result.success ? undefined : fieldErrors(result.error)[field];

describe('signUpSchema', () => {
  const valid = { full_name: 'Ananya Rao', email: 'ananya@vitstudent.ac.in', password: 'longenough' };

  it('accepts a valid sign-up', () => {
    expect(signUpSchema.safeParse(valid).success).toBe(true);
  });

  it('requires a full name', () => {
    const r = signUpSchema.safeParse({ ...valid, full_name: '  ' });
    expect(errorFor(r, 'full_name')).toBe('Full name is required.');
  });

  it('requires a valid email', () => {
    expect(errorFor(signUpSchema.safeParse({ ...valid, email: 'nope' }), 'email'))
      .toBe('Enter a valid email address.');
  });

  it('enforces the 8-character minimum that Supabase Auth is configured with', () => {
    expect(errorFor(signUpSchema.safeParse({ ...valid, password: 'short' }), 'password'))
      .toBe('Use at least 8 characters.');
    expect(signUpSchema.safeParse({ ...valid, password: '12345678' }).success).toBe(true);
  });
});

describe('loginSchema and adminLoginSchema', () => {
  it('accepts valid credentials', () => {
    expect(loginSchema.safeParse({ email: 'a@b.dev', password: 'x' }).success).toBe(true);
    expect(adminLoginSchema.safeParse({ email: 'a@b.dev', password: 'x' }).success).toBe(true);
  });

  it('requires both fields', () => {
    expect(errorFor(loginSchema.safeParse({ email: '', password: '' }), 'email')).toBe('Email is required.');
    expect(errorFor(loginSchema.safeParse({ email: 'a@b.dev', password: '' }), 'password'))
      .toBe('Password is required.');
  });
});

describe('totpSchema', () => {
  it('accepts exactly six digits', () => {
    expect(totpSchema.safeParse({ code: '314159' }).success).toBe(true);
  });

  it.each(['12345', '1234567', 'abcdef', ''])('rejects %s', (code) => {
    expect(errorFor(totpSchema.safeParse({ code }), 'code'))
      .toBe('Enter the 6-digit code from your authenticator app.');
  });
});

describe('guided setup steps', () => {
  it('requires college and course', () => {
    expect(setupCollegeSchema.safeParse({ college: 'VIT', course_and_year: 'CS Y2' }).success).toBe(true);
    expect(errorFor(setupCollegeSchema.safeParse({ college: '', course_and_year: 'CS' }), 'college'))
      .toBe('College is required.');
    expect(errorFor(setupCollegeSchema.safeParse({ college: 'VIT', course_and_year: '' }), 'course_and_year'))
      .toBe('Course and year is required.');
  });

  const routine = {
    name: 'Morning workout', cadence: 'daily' as const, weekly_day: null,
    scheduled_time: '07:00', duration_minutes: 30,
  };

  it('accepts a valid first routine', () => {
    expect(setupRoutineSchema.safeParse(routine).success).toBe(true);
  });

  it('requires a weekly_day when the cadence is weekly', () => {
    const r = setupRoutineSchema.safeParse({ ...routine, cadence: 'weekly', weekly_day: null });
    expect(errorFor(r, 'weekly_day')).toBe('Choose which day this routine runs on.');
    expect(setupRoutineSchema.safeParse({ ...routine, cadence: 'weekly', weekly_day: 3 }).success).toBe(true);
  });

  it('rejects a cadence outside the database enum', () => {
    expect(setupRoutineSchema.safeParse({ ...routine, cadence: 'fortnightly' }).success).toBe(false);
  });

  it.each(['7:00', '25:00', '07:60', 'morning'])('rejects the malformed time %s', (scheduled_time) => {
    expect(setupRoutineSchema.safeParse({ ...routine, scheduled_time }).success).toBe(false);
  });

  it('rejects a non-positive duration', () => {
    expect(errorFor(setupRoutineSchema.safeParse({ ...routine, duration_minutes: 0 }), 'duration_minutes'))
      .toBe('Duration must be greater than zero.');
  });

  it('requires both goals but leaves the parent fields optional', () => {
    expect(setupGoalsSchema.safeParse({ short_term: 'a', long_term: 'b' }).success).toBe(true);
    expect(errorFor(setupGoalsSchema.safeParse({ short_term: '', long_term: 'b' }), 'short_term'))
      .toBe('Short-term goal is required.');
  });
});

describe('taskSchema', () => {
  const valid = {
    title: 'DBMS assignment', task_date: '2026-08-18', scheduled_time: '11:00',
    tag: 'Career' as const, priority: 'High' as const,
  };

  it('accepts a valid task', () => {
    expect(taskSchema.safeParse(valid).success).toBe(true);
  });

  it('requires a title', () => {
    expect(errorFor(taskSchema.safeParse({ ...valid, title: '' }), 'title')).toBe('Task title is required.');
  });

  it.each(['Career', 'Health', 'Wellness'])('accepts the %s tag from the database enum', (tag) => {
    expect(taskSchema.safeParse({ ...valid, tag }).success).toBe(true);
  });

  it('rejects a tag outside the enum', () => {
    expect(taskSchema.safeParse({ ...valid, tag: 'Personal' }).success).toBe(false);
  });

  it.each(['Low', 'Normal', 'High'])('accepts the %s priority', (priority) => {
    expect(taskSchema.safeParse({ ...valid, priority }).success).toBe(true);
  });

  it('rejects a priority outside the enum', () => {
    expect(taskSchema.safeParse({ ...valid, priority: 'Urgent' }).success).toBe(false);
  });

  it('allows a task with no time', () => {
    expect(taskSchema.safeParse({ ...valid, scheduled_time: '' }).success).toBe(true);
  });

  it('rejects a malformed date', () => {
    expect(taskSchema.safeParse({ ...valid, task_date: '18-08-2026' }).success).toBe(false);
  });
});

describe('routineSchema', () => {
  const valid = {
    name: 'Morning workout', cadence: 'daily' as const, weekly_day: null,
    scheduled_time: '07:00', duration_minutes: 30,
    wellness_metric: null, wellness_metric_amount: null,
  };

  it('accepts a valid routine', () => {
    expect(routineSchema.safeParse(valid).success).toBe(true);
  });

  it('accepts a metric and amount together', () => {
    expect(routineSchema.safeParse({
      ...valid, wellness_metric: 'exercise', wellness_metric_amount: 30,
    }).success).toBe(true);
  });

  // Mirrors the database CHECK: the pair is meaningful only together.
  it('rejects a metric with no amount', () => {
    const r = routineSchema.safeParse({ ...valid, wellness_metric: 'exercise', wellness_metric_amount: null });
    expect(errorFor(r, 'wellness_metric_amount'))
      .toBe('Set both a wellness metric and an amount, or neither.');
  });

  it('rejects an amount with no metric', () => {
    expect(routineSchema.safeParse({ ...valid, wellness_metric: null, wellness_metric_amount: 30 }).success)
      .toBe(false);
  });

  it('rejects a metric outside the enum', () => {
    expect(routineSchema.safeParse({
      ...valid, wellness_metric: 'meditation', wellness_metric_amount: 10,
    }).success).toBe(false);
  });
});

describe('routineBuilderSchema', () => {
  const valid = {
    prompt: 'a calmer evening',
    name: 'Evening Wind-down',
    steps: [{ time: '21:00', label: 'Evening walk' }],
  };

  it('accepts a builder plan', () => {
    expect(routineBuilderSchema.safeParse(valid).success).toBe(true);
  });

  it('requires at least one step', () => {
    expect(errorFor(routineBuilderSchema.safeParse({ ...valid, steps: [] }), 'steps'))
      .toBe('A routine needs at least one step.');
  });

  it('requires a label on every step', () => {
    expect(routineBuilderSchema.safeParse({
      ...valid, steps: [{ time: '21:00', label: '' }],
    }).success).toBe(false);
  });

  it('caps the list at twelve steps', () => {
    const steps = Array.from({ length: 13 }, () => ({ time: '21:00', label: 'Step' }));
    expect(errorFor(routineBuilderSchema.safeParse({ ...valid, steps }), 'steps'))
      .toBe('Keep it to twelve steps or fewer.');
  });
});

describe('wellness schemas', () => {
  it('accepts sensible goal overrides', () => {
    expect(wellnessGoalsSchema.safeParse({
      sleep_goal_hours: 8, water_goal_glasses: 8, exercise_goal_minutes: 30, steps_goal: 8000,
    }).success).toBe(true);
  });

  it('rejects a non-positive goal', () => {
    expect(errorFor(wellnessGoalsSchema.safeParse({
      sleep_goal_hours: 0, water_goal_glasses: 8, exercise_goal_minutes: 30, steps_goal: 8000,
    }), 'sleep_goal_hours')).toBe('Sleep goal must be greater than zero.');
  });

  it('rejects a sleep goal longer than a day', () => {
    expect(wellnessGoalsSchema.safeParse({
      sleep_goal_hours: 30, water_goal_glasses: 8, exercise_goal_minutes: 30, steps_goal: 8000,
    }).success).toBe(false);
  });

  it('accepts each metric from the database enum', () => {
    for (const metric of ['sleep', 'water', 'exercise', 'steps']) {
      expect(wellnessLogSchema.safeParse({ metric, amount: 1 }).success).toBe(true);
    }
  });

  it('rejects a non-positive amount', () => {
    expect(errorFor(wellnessLogSchema.safeParse({ metric: 'water', amount: 0 }), 'amount'))
      .toBe('Enter an amount greater than zero.');
  });
});

describe('profileSchema and goalSchema', () => {
  it('requires a full name but allows blank college fields', () => {
    expect(profileSchema.safeParse({ full_name: 'Ananya', college: '', course_and_year: '' }).success).toBe(true);
    expect(errorFor(profileSchema.safeParse({ full_name: '', college: '', course_and_year: '' }), 'full_name'))
      .toBe('Full name is required.');
  });

  it('accepts both goal kinds and rejects anything else', () => {
    expect(goalSchema.safeParse({ kind: 'short_term', description: 'x', target_date: '' }).success).toBe(true);
    expect(goalSchema.safeParse({ kind: 'long_term', description: 'x', target_date: '2026-09-01' }).success).toBe(true);
    expect(goalSchema.safeParse({ kind: 'someday', description: 'x', target_date: '' }).success).toBe(false);
  });
});

describe('parentAccountabilitySchema — the conditional gate', () => {
  const base = {
    enabled: false, parent_name: '', parent_phone: '',
    priority_threshold: 'high_only' as const, grace_period: '60_min' as const, daily_alert_cap: 1,
  };

  it('allows the feature to stay off with no contact at all', () => {
    expect(parentAccountabilitySchema.safeParse(base).success).toBe(true);
  });

  // Both directions of the rule, as §8.4 requires.
  it('allows enabling when both name and phone are present', () => {
    expect(parentAccountabilitySchema.safeParse({
      ...base, enabled: true, parent_name: 'Sudha Rao', parent_phone: '+91 98450 21174',
    }).success).toBe(true);
  });

  it('blocks enabling with a missing name, using the exact handoff copy', () => {
    const r = parentAccountabilitySchema.safeParse({
      ...base, enabled: true, parent_name: '', parent_phone: '+91 98450 21174',
    });
    expect(errorFor(r, 'parent_name')).toBe(PARENT_CONTACT_REQUIRED_COPY);
  });

  it('blocks enabling with a missing phone, using the exact handoff copy', () => {
    const r = parentAccountabilitySchema.safeParse({
      ...base, enabled: true, parent_name: 'Sudha Rao', parent_phone: '',
    });
    expect(errorFor(r, 'parent_phone')).toBe(PARENT_CONTACT_REQUIRED_COPY);
  });

  it('blocks enabling when both are missing and flags both fields', () => {
    const r = parentAccountabilitySchema.safeParse({ ...base, enabled: true });
    expect(errorFor(r, 'parent_name')).toBe(PARENT_CONTACT_REQUIRED_COPY);
    expect(r.success).toBe(false);
  });

  it('rejects an implausible phone number', () => {
    expect(parentAccountabilitySchema.safeParse({ ...base, parent_phone: 'call me' }).success).toBe(false);
  });

  it.each(['high_only', 'high_and_normal', 'any_task'])('accepts the %s threshold', (priority_threshold) => {
    expect(parentAccountabilitySchema.safeParse({ ...base, priority_threshold }).success).toBe(true);
  });

  it.each(['30_min', '60_min', '2_hours', 'end_of_day'])('accepts the %s grace period', (grace_period) => {
    expect(parentAccountabilitySchema.safeParse({ ...base, grace_period }).success).toBe(true);
  });

  it.each([0, 4])('rejects a daily cap of %i, matching the database CHECK', (daily_alert_cap) => {
    expect(errorFor(parentAccountabilitySchema.safeParse({ ...base, daily_alert_cap }), 'daily_alert_cap'))
      .toBe('The cap must be between 1 and 3.');
  });

  it.each([1, 2, 3])('accepts a daily cap of %i', (daily_alert_cap) => {
    expect(parentAccountabilitySchema.safeParse({ ...base, daily_alert_cap }).success).toBe(true);
  });
});

describe('admin schemas', () => {
  const key = { name: 'Primary', provider: 'openai-compatible', plaintext_key: 'sk-abcdefgh', status: 'connected' as const };

  it('accepts a valid API key', () => {
    expect(apiKeySchema.safeParse(key).success).toBe(true);
  });

  it('rejects a key shorter than the backend accepts', () => {
    expect(errorFor(apiKeySchema.safeParse({ ...key, plaintext_key: 'sk-abc' }), 'plaintext_key'))
      .toBe('That key looks too short to be valid.');
  });

  it('rejects a status outside the enum', () => {
    expect(apiKeySchema.safeParse({ ...key, status: 'active' }).success).toBe(false);
  });

  // Mirrors the database CHECK: command ~ '^/[a-z_]+$'
  it.each(['/today', '/do_later'])('accepts the command %s', (command) => {
    expect(slashCommandSchema.safeParse({ command, description: 'x', is_enabled: true }).success).toBe(true);
  });

  it.each(['today', '/Today', '/to-day', '/today1', '/'])('rejects the command %s', (command) => {
    expect(errorFor(slashCommandSchema.safeParse({ command, description: 'x', is_enabled: true }), 'command'))
      .toBe('Commands start with / and use lowercase letters or underscores.');
  });

  it('requires a description', () => {
    expect(errorFor(slashCommandSchema.safeParse({ command: '/today', description: '', is_enabled: true }), 'description'))
      .toBe('Description is required.');
  });

  it('accepts both legal document types and requires a body', () => {
    expect(legalDocumentSchema.safeParse({ doc_type: 'terms', body: 'x' }).success).toBe(true);
    expect(legalDocumentSchema.safeParse({ doc_type: 'privacy', body: 'x' }).success).toBe(true);
    expect(errorFor(legalDocumentSchema.safeParse({ doc_type: 'terms', body: '  ' }), 'body'))
      .toBe('Document body is required.');
    expect(legalDocumentSchema.safeParse({ doc_type: 'cookies', body: 'x' }).success).toBe(false);
  });
});

describe('fieldErrors', () => {
  it('keeps the first message per field', () => {
    const r = signUpSchema.safeParse({ full_name: '', email: 'bad', password: 'x' });
    if (r.success) throw new Error('expected failure');
    const errors = fieldErrors(r.error);
    expect(Object.keys(errors).sort()).toEqual(['email', 'full_name', 'password']);
  });
});
