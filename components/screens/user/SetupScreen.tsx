'use client';

import React from 'react';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Field } from '@/components/core/Field';
import { ErrorState, LoadingState, SuccessState } from '@/components/states';
import { fieldErrors, setupCollegeSchema, setupGoalsSchema, setupRoutineSchema } from '@/lib/schemas';
import { useScreenState } from '@/lib/state/screen-state';
import { useSession } from '@/lib/state/session';
import { qk } from '@/lib/state/queries';
import { useInvalidate } from '@/lib/state/use-orbit-query';
import { RoutineCadenceValues } from '@/lib/types/database';
import * as profileApi from '@/lib/data/profile';
import * as routinesApi from '@/lib/data/routines';

/**
 * Guided setup — a three-step wizard.
 *
 * Step state lives in one object above the steps rather than inside each one,
 * so moving back and forward keeps everything the student has typed. That is a
 * requirement rather than a nicety: losing a half-filled form on "Back" is the
 * single most common way a wizard goes wrong.
 *
 * Finishing sets profiles.onboarded_at, which is what stops the router sending
 * them back here.
 */
const STEPS = ['Your college', 'Your first routine', 'Goals'] as const;

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function SetupScreen({ onFinish }: { onFinish: () => void }) {
  const { state } = useScreenState();
  const { markOnboarded } = useSession();
  const invalidate = useInvalidate();
  const [step, setStep] = React.useState(0);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);

  const [values, setValues] = React.useState({
    college: '',
    course_and_year: '',
    name: '',
    cadence: 'daily' as (typeof RoutineCadenceValues)[number],
    weekly_day: null as number | null,
    scheduled_time: '07:00',
    duration_minutes: 30,
    short_term: '',
    long_term: '',
    parent_name: '',
    parent_phone: '',
  });

  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) =>
    setValues((v) => ({ ...v, [key]: value }));

  const validateStep = (index: number) => {
    if (index === 0) return setupCollegeSchema.safeParse(values);
    if (index === 1) {
      return setupRoutineSchema.safeParse({
        name: values.name,
        cadence: values.cadence,
        weekly_day: values.cadence === 'weekly' ? values.weekly_day : null,
        scheduled_time: values.scheduled_time,
        duration_minutes: values.duration_minutes,
      });
    }
    return setupGoalsSchema.safeParse(values);
  };

  const next = async () => {
    const parsed = validateStep(step);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});

    if (step < STEPS.length - 1) {
      setStep((s) => s + 1);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      await profileApi.updateProfile({
        college: values.college,
        course_and_year: values.course_and_year,
      });
      await routinesApi.createRoutine({
        name: values.name,
        cadence: values.cadence,
        weekly_day: values.cadence === 'weekly' ? values.weekly_day : null,
        scheduled_time: `${values.scheduled_time}:00`,
        duration_minutes: values.duration_minutes,
        wellness_metric: null,
        wellness_metric_amount: null,
      });
      await profileApi.createGoal({ kind: 'short_term', description: values.short_term, target_date: null });
      await profileApi.createGoal({ kind: 'long_term', description: values.long_term, target_date: null });

      if (values.parent_name.trim() && values.parent_phone.trim()) {
        await profileApi.updateParentSettings({
          enabled: false,
          parent_name: values.parent_name,
          parent_phone: values.parent_phone,
          priority_threshold: 'high_only',
          grace_period: '60_min',
          daily_alert_cap: 1,
        });
      }

      await profileApi.completeOnboarding();
      // Guided setup writes across four modules at once, so this is the one
      // place a broad invalidation is the honest description of what changed.
      await invalidate(
        qk.profile(), qk.goals(), qk.parentSettings(), qk.routines(), qk.tasks(),
      );
      // Guided setup writes across four modules at once, so this is the one
      // place a broad invalidation is the honest description of what changed.
      await invalidate(
        qk.profile(), qk.goals(), qk.parentSettings(), qk.routines(), qk.tasks(),
      );
      markOnboarded();
      setDone(true);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Setup could not be saved.');
    } finally {
      setSubmitting(false);
    }
  };

  if (state === 'loading') return <div className="authpage"><div className="authcard" style={{ maxWidth: 620 }}><LoadingState label="Saving your setup" /></div></div>;
  if (state === 'error') return <div className="authpage"><div className="authcard" style={{ maxWidth: 620 }}><ErrorState screen="setup" /></div></div>;
  if (state === 'success' || done) {
    return <div className="authpage"><div className="authcard" style={{ maxWidth: 620 }}><SuccessState screen="setup" onAction={onFinish} /></div></div>;
  }

  return (
    <div className="authpage">
      <div className="authcard" style={{ maxWidth: 620 }}>
        <Card pad="lg">
          <p className="eyebrow">Step {step + 1} of {STEPS.length}</p>
          <h1 style={{ fontSize: 'var(--text-h1)', lineHeight: 'var(--lh-h1)', margin: 'var(--space-2) 0 var(--space-6)' }}>
            {STEPS[step]}
          </h1>

          <ol
            className="row"
            style={{ gap: 'var(--space-2)', listStyle: 'none', padding: 0, marginBottom: 'var(--space-6)' }}
            aria-label="Setup progress"
          >
            {STEPS.map((label, i) => (
              <li key={label} className="row" style={{ gap: 'var(--space-2)', flex: 1 }}>
                <span
                  aria-current={i === step ? 'step' : undefined}
                  style={{
                    width: 26, height: 26, borderRadius: 99, flexShrink: 0,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontFamily: 'var(--font-display)', fontSize: 13, fontWeight: 600,
                    background: i < step ? 'var(--data-exercise)' : i === step ? 'var(--orbit-coral-500)' : 'var(--surface-sunken)',
                    color: i <= step ? '#fff' : 'var(--text-muted)',
                  }}
                >
                  {i < step ? <Check size={14} aria-hidden="true" /> : i + 1}
                </span>
                <span className="sr-only">{label}{i < step ? ' (completed)' : ''}</span>
                <span style={{ flex: 1, height: 2, background: i < step ? 'var(--data-exercise)' : 'var(--border-hairline)' }} aria-hidden="true" />
              </li>
            ))}
          </ol>

          {formError && <div role="alert" className="field__error" style={{ marginBottom: 'var(--space-4)' }}>{formError}</div>}

          <div className="stack" style={{ gap: 'var(--space-4)' }}>
            {step === 0 && (
              <>
                <Field label="College" error={errors.college} required>
                  {(p) => <input {...p} className="input" value={values.college} onChange={(e) => set('college', e.target.value)} />}
                </Field>
                <Field label="Course and year" hint="For example: B.Tech Computer Science, Year 2" error={errors.course_and_year} required>
                  {(p) => <input {...p} className="input" value={values.course_and_year} onChange={(e) => set('course_and_year', e.target.value)} />}
                </Field>
              </>
            )}

            {step === 1 && (
              <>
                <Field label="Routine name" hint="Something you want to repeat, like Morning workout." error={errors.name} required>
                  {(p) => <input {...p} className="input" value={values.name} onChange={(e) => set('name', e.target.value)} />}
                </Field>
                <Field label="How often" error={errors.cadence} required>
                  {(p) => (
                    <select
                      {...p}
                      className="select"
                      value={values.cadence}
                      onChange={(e) => set('cadence', e.target.value as (typeof RoutineCadenceValues)[number])}
                    >
                      {RoutineCadenceValues.map((c) => (
                        <option key={c} value={c}>
                          {c === 'daily' ? 'Every day' : c === 'weekdays' ? 'Weekdays' : 'Once a week'}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                {values.cadence === 'weekly' && (
                  <Field label="Which day" error={errors.weekly_day} required>
                    {(p) => (
                      <select
                        {...p}
                        className="select"
                        value={values.weekly_day ?? ''}
                        onChange={(e) => set('weekly_day', e.target.value === '' ? null : Number(e.target.value))}
                      >
                        <option value="">Choose a day</option>
                        {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                      </select>
                    )}
                  </Field>
                )}
                <Field label="Time" error={errors.scheduled_time} required>
                  {(p) => <input {...p} className="input" type="time" value={values.scheduled_time} onChange={(e) => set('scheduled_time', e.target.value)} />}
                </Field>
                <Field label="Duration (minutes)" error={errors.duration_minutes} required>
                  {(p) => (
                    <input
                      {...p}
                      className="input"
                      type="number"
                      min={1}
                      value={values.duration_minutes}
                      onChange={(e) => set('duration_minutes', Number(e.target.value))}
                    />
                  )}
                </Field>
              </>
            )}

            {step === 2 && (
              <>
                <Field label="Short-term goal" hint="Something for this semester." error={errors.short_term} required>
                  {(p) => <input {...p} className="input" value={values.short_term} onChange={(e) => set('short_term', e.target.value)} />}
                </Field>
                <Field label="Long-term goal" hint="Where this is all heading." error={errors.long_term} required>
                  {(p) => <input {...p} className="input" value={values.long_term} onChange={(e) => set('long_term', e.target.value)} />}
                </Field>

                <div style={{ borderTop: '1px solid var(--border-hairline)', paddingTop: 'var(--space-4)' }}>
                  <p className="caption" style={{ marginBottom: 'var(--space-3)' }}>
                    Optional: add a parent or guardian now if you might want Parent Accountability later.
                    You can turn it on from your profile — adding them here does not enable anything.
                  </p>
                  <Field label="Parent or guardian name (optional)" error={errors.parent_name}>
                    {(p) => <input {...p} className="input" value={values.parent_name} onChange={(e) => set('parent_name', e.target.value)} />}
                  </Field>
                  <div style={{ height: 'var(--space-4)' }} />
                  <Field label="Their phone number (optional)" error={errors.parent_phone}>
                    {(p) => <input {...p} className="input" type="tel" value={values.parent_phone} onChange={(e) => set('parent_phone', e.target.value)} />}
                  </Field>
                </div>
              </>
            )}
          </div>

          <div className="row row--between" style={{ marginTop: 'var(--space-8)' }}>
            <Button
              variant="secondary"
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              disabled={step === 0}
              iconLeft={<ArrowLeft size={16} />}
            >
              Back
            </Button>
            <Button
              variant="primary"
              onClick={next}
              loading={submitting}
              iconRight={step === STEPS.length - 1 ? undefined : <ArrowRight size={16} />}
            >
              {step === STEPS.length - 1 ? 'Finish setup' : 'Continue'}
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
