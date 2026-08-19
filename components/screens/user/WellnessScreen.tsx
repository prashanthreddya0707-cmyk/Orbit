'use client';

import React from 'react';
import { AlertTriangle, Plus } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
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
import type { WellnessMetric } from '@/lib/types/database';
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
  const invalidate = useInvalidate();
  const act = useAction();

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
                    </div>
                  </div>
                </Card>
              );
            })}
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
      </div>
    </ScreenStates>
  );
}
