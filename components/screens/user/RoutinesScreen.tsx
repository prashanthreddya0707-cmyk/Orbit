'use client';

import React from 'react';
import { Flame, Plus, Sparkles } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Chip } from '@/components/core/Chip';
import { Field } from '@/components/core/Field';
import { Modal } from '@/components/core/Modal';
import { SectionHeader } from '@/components/app/SectionHeader';
import { Heatmap, type HeatmapDay } from '@/components/data/Heatmap';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import { useInvalidate } from '@/lib/state/use-orbit-query';
import { useAction } from '@/lib/state/use-action';
import { useToast } from '@/lib/state/toast';
import * as routinesApi from '@/lib/data/routines';
import { fieldErrors, routineBuilderSchema, routineSchema } from '@/lib/schemas';
import {
  RoutineCadenceValues, WellnessMetricValues,
  type RoutineInstancesRow, type RoutinesRow,
} from '@/lib/types/database';
import { addDays, formatTime, today } from '@/lib/utils/date';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const CADENCE_LABEL: Record<string, string> = {
  daily: 'Daily', weekdays: 'Weekdays', weekly: 'Weekly',
};

/**
 * Routine Tracker.
 *
 * The three recovery actions all call one function with a different status,
 * because the backend exposes exactly one entry point
 * (`resolve_routine_instance`). "Skip Today" deliberately does not touch the
 * streak — the handoff's own copy promises "your streak history isn't broken".
 */
export function RoutinesScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { showToast } = useToast();
  const routines = useOrbitQuery(qk.routineList(), () => routinesApi.listRoutines());
  const instances = useOrbitQuery(qk.routineInstances(), () => routinesApi.listRoutineInstances());
  const invalidate = useInvalidate();
  const act = useAction();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [builderOpen, setBuilderOpen] = React.useState(false);
  const [expanded, setExpanded] = React.useState<string | null>(null);

  const list = routines.data ?? [];
  const all = instances.data ?? [];

  const recover = (instanceId: string, status: 'do_later' | 'rescheduled' | 'skipped' | 'done') => act(async () => {
    await routinesApi.resolveRoutineInstance(instanceId, status);
    // Both the routine and its instances, per §5: the streak lives on the
    // routine row and the RPC just changed it, so refetching only the instance
    // list would leave a stale streak number beside a freshly-resolved
    // occurrence. Wellness too, because a completion credits any linked metric.
    await invalidate(qk.routines(), qk.wellness(), qk.tasks());
    const messages: Record<typeof status, string> = {
      do_later: 'Kept open for later today.',
      rescheduled: 'Rescheduled — your streak is untouched.',
      skipped: 'Skipped today. Your streak history isn’t broken.',
      done: 'Marked complete.',
    };
    showToast(messages[status]);
  });

  return (
    <>
    <ScreenStates
      screen="routines"
      loading={routines.loading || instances.loading}
      error={routines.error ?? instances.error}
      isEmpty={list.length === 0}
      onRetry={routines.reload}
      onEmptyAction={() => setCreateOpen(true)}
      onSuccessAction={() => onNavigate('/routines')}
      loadingLabel="Loading your routines"
    >
      <div className="stack">
        <Card>
          <SectionHeader
            title="Your routines"
            subtitle="Templates that generate a fresh instance each scheduled day."
            action={
              // row--wrap: both actions together overflow a 390px viewport.
              <div className="row row--wrap" style={{ gap: 'var(--space-2)' }}>
                <Button variant="secondary" iconLeft={<Sparkles size={16} />} onClick={() => setBuilderOpen(true)}>
                  Build my routine
                </Button>
                <Button variant="primary" iconLeft={<Plus size={16} />} onClick={() => setCreateOpen(true)}>
                  New routine
                </Button>
              </div>
            }
          />

          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {list.map((routine) => {
              const todaysInstance = all.find(
                (i) => i.routine_id === routine.id && i.occurrence_date === today(),
              );
              const isMissed = todaysInstance?.status === 'missed';
              const isPending = todaysInstance?.status === 'pending';

              return (
                <li
                  key={routine.id}
                  style={{ borderBottom: '1px solid var(--border-hairline)', padding: 'var(--space-4) 0' }}
                >
                  <div className="row row--wrap" style={{ gap: 'var(--space-3)' }}>
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <div className="row" style={{ gap: 'var(--space-2)' }}>
                        <span style={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-lg)', fontWeight: 600, color: 'var(--text-heading)' }}>
                          {routine.name}
                        </span>
                        {!routine.is_active && <Chip size="sm" status="planned" label="Off" />}
                        {isMissed && <Chip size="sm" status="live" label="Missed" />}
                      </div>
                      <p className="caption" style={{ margin: '2px 0 0' }}>
                        {CADENCE_LABEL[routine.cadence]}
                        {routine.cadence === 'weekly' && routine.weekly_day !== null ? ` · ${DAYS[routine.weekly_day]}` : ''}
                        {' · '}{formatTime(routine.scheduled_time)} · {routine.duration_minutes} min
                        {routine.wellness_metric ? ` · logs ${routine.wellness_metric_amount} ${routine.wellness_metric}` : ''}
                      </p>
                    </div>

                    <div className="row" style={{ gap: 'var(--space-4)' }}>
                      <span className="row" style={{ gap: 6 }}>
                        <Flame size={16} color="var(--orbit-coral-500)" aria-hidden="true" />
                        <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}>
                          {routine.current_streak}
                        </span>
                        <span className="caption">day streak (best {routine.best_streak})</span>
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setExpanded(expanded === routine.id ? null : routine.id)}
                        aria-expanded={expanded === routine.id}
                      >
                        {expanded === routine.id ? 'Hide history' : '30-day history'}
                      </Button>
                    </div>
                  </div>

                  {(isMissed || isPending) && todaysInstance && (
                    <div
                      className="row row--wrap"
                      style={{ gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}
                    >
                      <span className="caption" style={{ marginRight: 'var(--space-2)' }}>
                        {isMissed ? 'Missed today — recover it:' : 'Still open today:'}
                      </span>
                      <Button size="sm" variant="primary" onClick={() => recover(todaysInstance.id, 'done')}>
                        Complete
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => recover(todaysInstance.id, 'do_later')}>
                        Do later
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => recover(todaysInstance.id, 'rescheduled')}>
                        Reschedule
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => recover(todaysInstance.id, 'skipped')}>
                        Skip today
                      </Button>
                    </div>
                  )}

                  {expanded === routine.id && (
                    <div style={{ marginTop: 'var(--space-4)' }}>
                      <Heatmap
                        label={`30-day consistency for ${routine.name}`}
                        days={buildHeatmap(all.filter((i) => i.routine_id === routine.id))}
                      />
                      <p className="caption" style={{ marginTop: 'var(--space-3)' }}>
                        Green is completed, red missed, amber skipped or postponed. Blank days were not scheduled.
                      </p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

    </ScreenStates>

    {/*
      * Outside ScreenStates on purpose. ScreenStates renders the empty/error/
      * loading state *instead of* its children, so a modal placed inside it does
      * not exist in those states — and an empty state whose call to action opens
      * a modal would then do nothing at all when clicked.
      */}
    <RoutineModal
      open={createOpen}
      onClose={() => setCreateOpen(false)}
      onSaved={async (name) => {
        setCreateOpen(false);
        await invalidate(qk.routines());
        showToast(`${name} created.`);
      }}
    />
    <BuildMyRoutineModal
      open={builderOpen}
      onClose={() => setBuilderOpen(false)}
      onSaved={async (name) => {
        setBuilderOpen(false);
        await invalidate(qk.routines());
        showToast(`${name} created.`);
      }}
    />
    </>
  );
}

/** Maps the last 30 calendar days onto their instance status. */
export function buildHeatmap(instances: RoutineInstancesRow[]): HeatmapDay[] {
  const byDate = new Map(instances.map((i) => [i.occurrence_date, i.status]));
  return Array.from({ length: 30 }, (_, idx) => {
    const date = addDays(today(), idx - 29);
    return { date, status: byDate.get(date) ?? 'none' };
  });
}

function RoutineModal({
  open, onClose, onSaved, routine,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (name: string) => void | Promise<void>;
  routine?: RoutinesRow;
}) {
  const [values, setValues] = React.useState({
    name: '', cadence: 'daily', weekly_day: null as number | null,
    scheduled_time: '07:00', duration_minutes: 30,
    wellness_metric: '' as string, wellness_metric_amount: '' as string,
  });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setValues({
      name: routine?.name ?? '',
      cadence: routine?.cadence ?? 'daily',
      weekly_day: routine?.weekly_day ?? null,
      scheduled_time: routine?.scheduled_time?.slice(0, 5) ?? '07:00',
      duration_minutes: routine?.duration_minutes ?? 30,
      wellness_metric: routine?.wellness_metric ?? '',
      wellness_metric_amount: routine?.wellness_metric_amount != null ? String(routine.wellness_metric_amount) : '',
    });
    setErrors({});
  }, [open, routine]);

  const submit = async () => {
    const candidate = {
      name: values.name,
      cadence: values.cadence,
      weekly_day: values.cadence === 'weekly' ? values.weekly_day : null,
      scheduled_time: values.scheduled_time,
      duration_minutes: Number(values.duration_minutes),
      wellness_metric: values.wellness_metric === '' ? null : values.wellness_metric,
      wellness_metric_amount: values.wellness_metric === '' ? null : Number(values.wellness_metric_amount),
    };
    const parsed = routineSchema.safeParse(candidate);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await routinesApi.createRoutine({
        ...parsed.data,
        scheduled_time: `${parsed.data.scheduled_time}:00`,
      });
      await onSaved(parsed.data.name);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={routine ? 'Edit routine' : 'Create a routine'}
      description="Editing the schedule only affects instances generated from now on — days already recorded stay as they are."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={saving}>Save routine</Button>
        </>
      }
    >
      <div className="stack" style={{ gap: 'var(--space-4)' }}>
        <Field label="Routine name" error={errors.name} required>
          {(p) => <input {...p} className="input" value={values.name}
            onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))} />}
        </Field>
        <Field label="How often" error={errors.cadence} required>
          {(p) => (
            <select {...p} className="select" value={values.cadence}
              onChange={(e) => setValues((v) => ({ ...v, cadence: e.target.value }))}>
              {RoutineCadenceValues.map((c) => <option key={c} value={c}>{CADENCE_LABEL[c]}</option>)}
            </select>
          )}
        </Field>
        {values.cadence === 'weekly' && (
          <Field label="Which day" error={errors.weekly_day} required>
            {(p) => (
              <select {...p} className="select" value={values.weekly_day ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, weekly_day: e.target.value === '' ? null : Number(e.target.value) }))}>
                <option value="">Choose a day</option>
                {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            )}
          </Field>
        )}
        <Field label="Time" error={errors.scheduled_time} required>
          {(p) => <input {...p} className="input" type="time" value={values.scheduled_time}
            onChange={(e) => setValues((v) => ({ ...v, scheduled_time: e.target.value }))} />}
        </Field>
        <Field label="Duration (minutes)" error={errors.duration_minutes} required>
          {(p) => <input {...p} className="input" type="number" min={1} value={values.duration_minutes}
            onChange={(e) => setValues((v) => ({ ...v, duration_minutes: Number(e.target.value) }))} />}
        </Field>
        <Field
          label="Log a wellness metric on completion (optional)"
          hint="For example, a workout routine can add 30 minutes of exercise."
          error={errors.wellness_metric_amount}
        >
          {(p) => (
            <div className="row" style={{ gap: 'var(--space-2)' }}>
              <select {...p} className="select" style={{ flex: 1 }} value={values.wellness_metric}
                onChange={(e) => setValues((v) => ({ ...v, wellness_metric: e.target.value }))}>
                <option value="">No metric</option>
                {WellnessMetricValues.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <input
                className="input"
                style={{ flex: 1 }}
                type="number"
                min={0}
                placeholder="Amount"
                aria-label="Wellness metric amount"
                disabled={values.wellness_metric === ''}
                value={values.wellness_metric_amount}
                onChange={(e) => setValues((v) => ({ ...v, wellness_metric_amount: e.target.value }))}
              />
            </div>
          )}
        </Field>
      </div>
    </Modal>
  );
}

/**
 * "Build My Routine".
 *
 * A prompt produces a suggested, fully editable step list. The suggestions come
 * from the design prototype's own plan set rather than an AI call — Phase 3 can
 * swap generatePlan() for a real request without touching this component.
 */
const BUILDER_PLANS = [
  {
    match: ['morning', 'wake', 'healthy morning'],
    name: 'Healthy Morning Routine',
    rationale:
      'Built around a 9:00 AM lecture, so everything lands before it. Water at 6:40 covers the hydration gap you have had four days running, and the 7:00 workout keeps your streak in its existing slot.',
    steps: [['06:30', 'Wake up'], ['06:40', 'Drink water'], ['07:00', 'Workout'], ['07:30', 'Shower'], ['07:50', 'Breakfast']],
  },
  {
    match: ['evening', 'wind down', 'night', 'bedtime', 'sleep'],
    name: 'Evening Wind-down Routine',
    rationale:
      'Your sleep has averaged 6.8 hrs this week. This ends the day at 11:15 PM, which closes most of the gap without moving your 8:00 PM reading block.',
    steps: [['21:00', 'Evening walk'], ['21:30', "Tidy the desk, set tomorrow's plan"], ['22:00', 'Read 20 pages'], ['22:45', 'Screens off'], ['23:15', 'Lights out']],
  },
  {
    match: ['study', 'focus', 'exam', 'revision', 'midterm'],
    name: 'Study Block Routine',
    rationale:
      'Placed in the 10:00–11:30 window because your completion rate before noon is 89% against 41% after 6 PM. It leaves your 2:00 PM study group untouched.',
    steps: [['10:00', 'Phone away, water on the desk'], ['10:05', 'Deep work block'], ['10:50', 'Ten-minute break, stand up'], ['11:00', 'Second block'], ['11:30', "Note what's left for tomorrow"]],
  },
  {
    match: ['hydrat', 'water', 'drink'],
    name: 'Hydration Routine',
    rationale:
      'Four spread reminders rather than one, since your shortfall is consistent across the day rather than at one point in it.',
    steps: [['07:00', 'One glass on waking'], ['10:30', 'Glass before the mid-morning block'], ['13:30', 'Glass with lunch'], ['16:30', 'Glass before the evening block'], ['20:30', 'Final glass']],
  },
] as const;

export function generatePlan(prompt: string) {
  const lower = prompt.toLowerCase();
  return (
    BUILDER_PLANS.find((p) => p.match.some((m) => lower.includes(m))) ?? BUILDER_PLANS[0]
  );
}

function BuildMyRoutineModal({
  open, onClose, onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (name: string) => void | Promise<void>;
}) {
  const [prompt, setPrompt] = React.useState('');
  const [plan, setPlan] = React.useState<{ name: string; rationale: string; steps: [string, string][] } | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (open) { setPrompt(''); setPlan(null); setErrors({}); }
  }, [open]);

  const generate = () => {
    if (!prompt.trim()) {
      setErrors({ prompt: 'Describe the routine you want.' });
      return;
    }
    const found = generatePlan(prompt);
    setPlan({ name: found.name, rationale: found.rationale, steps: found.steps.map((s) => [s[0], s[1]]) });
    setErrors({});
  };

  const save = async () => {
    if (!plan) return;
    const parsed = routineBuilderSchema.safeParse({
      prompt,
      name: plan.name,
      steps: plan.steps.map(([time, label]) => ({ time, label })),
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setSaving(true);
    try {
      // The first step's time anchors the generated routine.
      await routinesApi.createRoutine({
        name: plan.name,
        cadence: 'daily',
        weekly_day: null,
        scheduled_time: `${plan.steps[0]![0]}:00`,
        duration_minutes: 30,
        wellness_metric: null,
        wellness_metric_amount: null,
      });
      await onSaved(plan.name);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Build my routine"
      description="Say what you are trying to fix and Orbit suggests a starting shape. Every step stays editable — you own the plan."
      footer={
        plan ? (
          <>
            <Button variant="secondary" onClick={() => setPlan(null)}>Start over</Button>
            <Button variant="primary" onClick={save} loading={saving}>Save routine</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button variant="primary" onClick={generate}>Generate steps</Button>
          </>
        )
      }
    >
      {!plan ? (
        <Field
          label="What do you want this routine to do?"
          hint="For example: a calmer evening so I sleep more."
          error={errors.prompt}
          required
        >
          {(p) => (
            <textarea {...p} className="textarea" style={{ minHeight: 96 }} value={prompt}
              onChange={(e) => setPrompt(e.target.value)} />
          )}
        </Field>
      ) : (
        <div className="stack" style={{ gap: 'var(--space-4)' }}>
          <Field label="Routine name" error={errors.name} required>
            {(p) => (
              <input {...p} className="input" value={plan.name}
                onChange={(e) => setPlan({ ...plan, name: e.target.value })} />
            )}
          </Field>

          <Card tone="sunken" pad="tight">
            <p className="caption" style={{ margin: 0 }}>{plan.rationale}</p>
          </Card>

          <div>
            <p className="field__label" style={{ marginBottom: 'var(--space-2)' }}>Steps</p>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} className="stack" data-testid="builder-steps">
              {plan.steps.map((step, i) => (
                <li key={i} className="row" style={{ gap: 'var(--space-2)' }}>
                  <input
                    className="input"
                    type="time"
                    style={{ width: 132 }}
                    aria-label={`Step ${i + 1} time`}
                    value={step[0]}
                    onChange={(e) => {
                      const steps = [...plan.steps];
                      steps[i] = [e.target.value, step[1]];
                      setPlan({ ...plan, steps });
                    }}
                  />
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    aria-label={`Step ${i + 1} label`}
                    value={step[1]}
                    onChange={(e) => {
                      const steps = [...plan.steps];
                      steps[i] = [step[0], e.target.value];
                      setPlan({ ...plan, steps });
                    }}
                  />
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Modal>
  );
}
