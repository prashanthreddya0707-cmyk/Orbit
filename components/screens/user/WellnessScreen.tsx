'use client';

import React from 'react';
import { AlertTriangle, Plus, Settings2, Sparkles } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Field } from '@/components/core/Field';
import { Modal } from '@/components/core/Modal';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ProgressBar } from '@/components/data/ProgressBar';
import { ProgressRing } from '@/components/data/ProgressRing';
import { Sparkline } from '@/components/data/Sparkline';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import { useInvalidate } from '@/lib/state/use-orbit-query';
import { useAction } from '@/lib/state/use-action';
import { useToast } from '@/lib/state/toast';
import * as wellnessApi from '@/lib/data/wellness';
import { fieldErrors, wellnessGoalsSchema, wellnessLogSchema } from '@/lib/schemas';
import type { WellnessGoalsRow, WellnessMetric } from '@/lib/types/database';
import { today } from '@/lib/utils/date';

/**
 * Wellness Center.
 *
 * The four metric cards use the shipped 3D-render PNGs at 48px — never redrawn
 * as SVG, never recoloured, never below the 40px floor.
 *
 * The Wellness Risk card uses the same precedence the backend does: sleep,
 * then water, then the general score, one at a time. Implementing it in the
 * data layer rather than here means the dashboard and the Telegram brief would
 * agree with this screen.
 */
const METRICS: {
  key: WellnessMetric;
  label: string;
  icon: string;
  unit: string;
  color: string;
  quickAdd: number;
  quickLabel: string;
}[] = [
  { key: 'sleep', label: 'Sleep', icon: '/assets/wellness-sleep.png', unit: 'hrs', color: 'var(--data-sleep)', quickAdd: 0.5, quickLabel: '+30 min' },
  { key: 'water', label: 'Water', icon: '/assets/wellness-water.png', unit: 'glasses', color: 'var(--data-water)', quickAdd: 1, quickLabel: '+1 glass' },
  { key: 'exercise', label: 'Exercise', icon: '/assets/wellness-exercise.png', unit: 'min', color: 'var(--data-exercise)', quickAdd: 10, quickLabel: '+10 min' },
  { key: 'steps', label: 'Steps', icon: '/assets/wellness-steps.png', unit: 'steps', color: 'var(--data-study)', quickAdd: 500, quickLabel: '+500' },
];

export function WellnessScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { showToast } = useToast();
  const entry = useOrbitQuery(qk.wellnessEntry(today()), () => wellnessApi.getWellnessEntry(today()));
  const goals = useOrbitQuery(qk.wellnessGoals(), () => wellnessApi.getWellnessGoals());
  const score = useOrbitQuery(qk.wellnessScore(today()), () => wellnessApi.getWellnessScore(today()));
  const history = useOrbitQuery(qk.wellnessScores(), () => wellnessApi.listWellnessScores());
  const insight = useOrbitQuery(qk.wellnessInsight(today()), () => wellnessApi.getWellnessInsight(today()));
  const risk = useOrbitQuery(qk.wellnessRisk(), () => wellnessApi.getWellnessRisk());
  const oneThing = useOrbitQuery(qk.wellnessOneThing(today()), () => wellnessApi.getOneThingToday(today()));
  const invalidate = useInvalidate();
  const act = useAction();
  const [editGoalsOpen, setEditGoalsOpen] = React.useState(false);
  const [logInputs, setLogInputs] = React.useState<Record<WellnessMetric, string>>({
    sleep: '', water: '', exercise: '', steps: '',
  });
  const [logErrors, setLogErrors] = React.useState<Partial<Record<WellnessMetric, string>>>({});

  const loading = entry.loading || goals.loading || score.loading;
  const error = entry.error ?? goals.error ?? score.error;
  const g = goals.data;
  const e = entry.data;

  const current = (key: WellnessMetric): number => {
    if (!e) return 0;
    return key === 'sleep' ? e.sleep_hours
      : key === 'water' ? e.water_glasses
      : key === 'exercise' ? e.exercise_minutes
      : e.steps;
  };

  const goalFor = (key: WellnessMetric): number => {
    if (!g) return 1;
    return key === 'sleep' ? g.sleep_goal_hours
      : key === 'water' ? g.water_goal_glasses
      : key === 'exercise' ? g.exercise_goal_minutes
      : g.steps_goal;
  };

  const log = (metric: WellnessMetric, amount: number, label: string) => act(async () => {
    await wellnessApi.logWellness(metric, amount);
    // The score is computed by wellness_score() in the database, so it is
    // refetched rather than recalculated here. `wellness-score.ts` mirrors the
    // formula for immediate feedback, but a mirrored guess must never be left
    // sitting as if it were the final number — that is what this invalidation
    // prevents.
    await invalidate(qk.wellness());
    showToast(`Logged ${label}.`);
  });

  // The quick-add buttons cover the common case; this is for whatever amount
  // actually happened — a run that was 42 minutes, not a round "+10" away.
  const logDirect = (metric: WellnessMetric) => {
    const parsed = wellnessLogSchema.safeParse({ metric, amount: Number(logInputs[metric]) });
    if (!parsed.success) {
      setLogErrors((prev) => ({ ...prev, [metric]: fieldErrors(parsed.error).amount ?? 'Enter a valid amount.' }));
      return;
    }
    setLogErrors((prev) => ({ ...prev, [metric]: undefined }));
    setLogInputs((prev) => ({ ...prev, [metric]: '' }));
    log(metric, parsed.data.amount, `${parsed.data.amount} ${metric}`);
  };

  return (
    <ScreenStates
      screen="wellness"
      loading={loading}
      error={error}
      isEmpty={!e}
      onRetry={entry.reload}
      onEmptyAction={() => log('water', 1, '1 glass of water')}
      onSuccessAction={() => onNavigate('/wellness')}
      loadingLabel="Loading your wellness data"
    >
      <div className="stack">
        {risk.data && (
          <Card
            style={{
              borderColor: 'var(--orbit-coral-500)',
              background: 'var(--surface-accent-soft)',
            }}
          >
            <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
              <AlertTriangle size={24} color="var(--orbit-coral-600)" aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <h2 style={{ fontSize: 'var(--text-h3)', marginBottom: 4 }}>{risk.data.title}</h2>
                <p className="body" style={{ margin: 0 }}>{risk.data.body}</p>
              </div>
            </div>
          </Card>
        )}

        <div className="grid grid--sidebar-right">
          <div className="stack" style={{ gap: 'var(--space-4)' }}>
            <SectionHeader
              title="Your metrics"
              subtitle="Log an entry directly, or set your own targets."
              as="h3"
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  iconLeft={<Settings2 size={14} />}
                  onClick={() => setEditGoalsOpen(true)}
                >
                  Edit targets
                </Button>
              }
            />

            <div className="grid grid--2">
              {METRICS.map((metric) => {
                const value = current(metric.key);
                const goal = goalFor(metric.key);
                const pct = Math.min(100, (value / goal) * 100);
                return (
                  <Card key={metric.key}>
                    <div className="row" style={{ gap: 'var(--space-3)', alignItems: 'flex-start' }}>
                      <img src={metric.icon} alt="" width={48} height={48} style={{ flexShrink: 0 }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <p style={{ fontFamily: 'var(--font-display)', fontWeight: 600, color: 'var(--text-heading)', margin: 0 }}>
                          {metric.label}
                        </p>
                        <p className="metric" style={{ margin: '4px 0' }}>
                          {value.toLocaleString()}
                          <span className="caption" style={{ marginLeft: 6 }}>/ {goal.toLocaleString()} {metric.unit}</span>
                        </p>
                        <ProgressBar
                          value={pct}
                          color={metric.color}
                          label={`${metric.label}: ${value} of ${goal} ${metric.unit}`}
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          iconLeft={<Plus size={14} />}
                          style={{ marginTop: 'var(--space-3)' }}
                          onClick={() => log(metric.key, metric.quickAdd, `${metric.quickLabel} ${metric.label.toLowerCase()}`)}
                        >
                          {metric.quickLabel}
                        </Button>

                        <div className="row" style={{ gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
                          <label className="sr-only" htmlFor={`log-${metric.key}`}>
                            Log an exact amount of {metric.label.toLowerCase()}
                          </label>
                          <input
                            id={`log-${metric.key}`}
                            className="input"
                            style={{ height: 32, flex: 1 }}
                            type="number"
                            min={0}
                            step={metric.key === 'sleep' ? 0.5 : 1}
                            placeholder={`Log ${metric.unit}`}
                            value={logInputs[metric.key]}
                            onChange={(e) => setLogInputs((prev) => ({ ...prev, [metric.key]: e.target.value }))}
                          />
                          <Button size="sm" variant="ghost" onClick={() => logDirect(metric.key)}>
                            Log
                          </Button>
                        </div>
                        {logErrors[metric.key] && (
                          <p className="field__error" role="alert" style={{ marginTop: 4 }}>
                            {logErrors[metric.key]}
                          </p>
                        )}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          </div>

          <div className="stack">
            <Card>
              <SectionHeader title="Today's score" as="h3" />
              <div className="row" style={{ justifyContent: 'center' }}>
                <ProgressRing
                  value={score.data ?? 0}
                  size={140}
                  stroke={12}
                  label={`Wellness score ${score.data ?? 0} out of 100`}
                />
              </div>
              <p className="caption" style={{ textAlign: 'center', marginTop: 'var(--space-4)' }}>
                Each metric is worth 25 points, capped at its goal.
              </p>
            </Card>

            <Card>
              <SectionHeader title="Last 7 days" as="h3" />
              <Sparkline
                points={(history.data ?? []).map((h) => h.score)}
                width={240}
                height={64}
                label="Wellness score over the last seven days"
              />
            </Card>
          </div>
        </div>

        <Card>
          <SectionHeader
            title="What's affecting you today?"
            subtitle="Reading all four metrics together, not one at a time."
          />
          <p className="body" style={{ margin: 0 }}>
            {insight.data ?? 'Log an entry and Orbit will read the four metrics against each other.'}
          </p>
        </Card>

        <Card style={{ borderColor: 'var(--data-exercise)' }}>
          <SectionHeader title="Recommended" subtitle="The one change worth making today." />
          <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
            <Sparkles size={24} color="var(--data-exercise)" aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <p className="body" style={{ margin: 0 }}>
              {oneThing.data ?? 'Log an entry and Orbit will pick the one metric worth fixing first.'}
            </p>
          </div>
        </Card>
      </div>

      <EditGoalsModal
        open={editGoalsOpen}
        goals={g ?? null}
        onClose={() => setEditGoalsOpen(false)}
        onSaved={() => act(async () => {
          setEditGoalsOpen(false);
          await invalidate(qk.wellness());
          showToast('Targets updated.');
        })}
      />
    </ScreenStates>
  );
}

function EditGoalsModal({
  open, goals, onClose, onSaved,
}: {
  open: boolean;
  goals: WellnessGoalsRow | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [values, setValues] = React.useState({
    sleep_goal_hours: '8', water_goal_glasses: '8', exercise_goal_minutes: '30', steps_goal: '8000',
  });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setValues({
        sleep_goal_hours: String(goals?.sleep_goal_hours ?? 8),
        water_goal_glasses: String(goals?.water_goal_glasses ?? 8),
        exercise_goal_minutes: String(goals?.exercise_goal_minutes ?? 30),
        steps_goal: String(goals?.steps_goal ?? 8000),
      });
      setErrors({});
    }
  }, [open, goals]);

  const submit = async () => {
    const parsed = wellnessGoalsSchema.safeParse({
      sleep_goal_hours: Number(values.sleep_goal_hours),
      water_goal_glasses: Number(values.water_goal_glasses),
      exercise_goal_minutes: Number(values.exercise_goal_minutes),
      steps_goal: Number(values.steps_goal),
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await wellnessApi.updateWellnessGoals(parsed.data);
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Edit your targets"
      description="These are the goals every score on this page is measured against."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={saving}>Save targets</Button>
        </>
      }
    >
      <div className="stack" style={{ gap: 'var(--space-4)' }}>
        <Field label="Sleep goal (hours)" error={errors.sleep_goal_hours} required>
          {(p) => (
            <input {...p} className="input" type="number" min={1} max={24} step={0.5} value={values.sleep_goal_hours}
              onChange={(e) => setValues((v) => ({ ...v, sleep_goal_hours: e.target.value }))} />
          )}
        </Field>
        <Field label="Water goal (glasses)" error={errors.water_goal_glasses} required>
          {(p) => (
            <input {...p} className="input" type="number" min={1} max={40} value={values.water_goal_glasses}
              onChange={(e) => setValues((v) => ({ ...v, water_goal_glasses: e.target.value }))} />
          )}
        </Field>
        <Field label="Exercise goal (minutes)" error={errors.exercise_goal_minutes} required>
          {(p) => (
            <input {...p} className="input" type="number" min={1} max={1440} value={values.exercise_goal_minutes}
              onChange={(e) => setValues((v) => ({ ...v, exercise_goal_minutes: e.target.value }))} />
          )}
        </Field>
        <Field label="Steps goal" error={errors.steps_goal} required>
          {(p) => (
            <input {...p} className="input" type="number" min={1} max={100000} value={values.steps_goal}
              onChange={(e) => setValues((v) => ({ ...v, steps_goal: e.target.value }))} />
          )}
        </Field>
      </div>
    </Modal>
  );
}
