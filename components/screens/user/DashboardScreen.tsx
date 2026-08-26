'use client';

import React from 'react';
import { ArrowRight, Clock, ListChecks, Target } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { BuddyPanel } from '@/components/app/BuddyPanel';
import { ScheduleRow } from '@/components/app/ScheduleRow';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ProgressBar } from '@/components/data/ProgressBar';
import { ProgressRing } from '@/components/data/ProgressRing';
import { StatCard } from '@/components/data/StatCard';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import * as tasksApi from '@/lib/data/tasks';
import * as wellnessApi from '@/lib/data/wellness';
import * as reviewsApi from '@/lib/data/reviews';
import { formatTime, timeToMinutes, today } from '@/lib/utils/date';
import type { TasksRow } from '@/lib/types/database';

/**
 * Progress Dashboard — the command centre.
 *
 * Three of these cards compute something rather than displaying a stored value,
 * and the rules are ours (documented in the Phase 2 handoff, §9):
 *
 *  - "What Should I Do Now?" ranks open tasks by priority, then earliest time,
 *    then creation order. Implemented in the data layer so the Planner and the
 *    Telegram brief would agree with it.
 *  - "Today's Outlook" estimates 30 minutes per untimed task and uses each
 *    task's own duration where one exists; the peak focus window is the
 *    two-hour band containing the most High/Normal work still open.
 *  - "Your One Thing Today" names the metric furthest below its goal.
 */
export function DashboardScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const tasks = useOrbitQuery(qk.tasksOn(today()), () => tasksApi.listTasks(today()));
  const next = useOrbitQuery(qk.nextTask(today()), () => tasksApi.getNextBestTask(today()));
  const score = useOrbitQuery(qk.wellnessScore(today()), () => wellnessApi.getWellnessScore(today()));
  const oneThing = useOrbitQuery(qk.wellnessOneThing(today()), () => wellnessApi.getOneThingToday(today()));
  const review = useOrbitQuery(qk.review('daily'), () => reviewsApi.getReview('daily'));

  const loading = tasks.loading || score.loading || review.loading;
  const error = tasks.error ?? score.error ?? review.error;
  const list = tasks.data ?? [];
  const open = list.filter((t) => t.status === 'todo');
  const outlook = computeOutlook(open);

  return (
    <ScreenStates
      screen="dashboard"
      loading={loading}
      error={error}
      isEmpty={list.length === 0}
      onRetry={tasks.reload}
      onEmptyAction={() => onNavigate('/planner')}
      onSuccessAction={() => onNavigate('/dashboard')}
      loadingLabel="Loading your dashboard"
    >
      <div className="stack">
        <BuddyPanel
          title="Morning Brief"
          action={
            <Button variant="link" onClick={() => onNavigate('/review')} iconRight={<ArrowRight size={16} />}>
              Read the full review
            </Button>
          }
        >
          <p style={{ margin: 0, whiteSpace: 'pre-line' }}>
            {review.data?.content.split('\n\n')[0] ??
              'Your brief lands each morning once there is a plan to compare against.'}
          </p>
        </BuddyPanel>

        <div className="grid grid--sidebar-right">
          <Card>
            <SectionHeader
              title="What should I do now?"
              subtitle="Highest priority first, then whatever is due soonest."
            />
            {next.data ? (
              <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
                <img src="/assets/icon-tasks-due.png" alt="" width={56} height={56} style={{ flexShrink: 0 }} />
                <div style={{ flex: 1 }}>
                  <p style={{ fontSize: 'var(--text-h3)', fontFamily: 'var(--font-display)', color: 'var(--text-heading)', margin: 0 }}>
                    {next.data.title}
                  </p>
                  <p className="caption" style={{ marginTop: 4 }}>
                    {next.data.priority} priority
                    {next.data.scheduled_time ? ` · scheduled ${formatTime(next.data.scheduled_time)}` : ''}
                    {next.data.tag ? ` · ${next.data.tag}` : ''}
                  </p>
                  <Button
                    variant="primary"
                    style={{ marginTop: 'var(--space-4)' }}
                    onClick={() => onNavigate('/planner')}
                  >
                    Start this now
                  </Button>
                </div>
              </div>
            ) : (
              <p className="body muted" style={{ margin: 0 }}>
                Nothing is open right now. That is a finished day, not an empty one.
              </p>
            )}
          </Card>

          <Card>
            <SectionHeader title="Wellness score" subtitle="Sleep, water, exercise and steps." />
            <div className="row" style={{ gap: 'var(--space-5)' }}>
              <ProgressRing
                value={score.data ?? 0}
                size={104}
                stroke={10}
                label={`Wellness score ${score.data ?? 0} out of 100`}
              />
              <div style={{ flex: 1 }}>
                <p className="body" style={{ margin: 0 }}>
                  {(score.data ?? 0) >= 80
                    ? 'A good day. Keep whatever you changed.'
                    : 'There is room in one metric more than the others.'}
                </p>
                <Button
                  variant="link"
                  onClick={() => onNavigate('/wellness')}
                  iconRight={<ArrowRight size={16} />}
                  style={{ marginTop: 'var(--space-3)' }}
                >
                  Open the Wellness Center
                </Button>
              </div>
            </div>
          </Card>
        </div>

        <Card>
          <SectionHeader
            title="Schedule"
            subtitle="Today's tasks, in the order they'll happen."
            action={
              <Button variant="link" onClick={() => onNavigate('/planner')} iconRight={<ArrowRight size={16} />}>
                Open the Planner
              </Button>
            }
          />
          {list.length === 0 ? (
            <p className="body muted" style={{ margin: 0 }}>Nothing on the plan for today yet.</p>
          ) : (
            <div>
              {list.map((task) => (
                <ScheduleRow
                  key={task.id}
                  time={task.scheduled_time ? formatTime(task.scheduled_time) : 'Any time'}
                  title={task.title}
                  meta={[task.tag, `${task.priority} priority`].filter(Boolean).join(' · ')}
                  status={task.status === 'done' ? 'done' : 'todo'}
                />
              ))}
            </div>
          )}
        </Card>

        <SectionHeader title="Daily Stats" subtitle="How today is going, at a glance." />
        <div className="grid grid--3">
          <StatCard
            label="Today's outlook"
            value={`${open.length} open`}
            caption={`${outlook.estimatedLabel} of work left`}
            visual={<img src="/assets/icon-progress-ring.png" alt="" width={52} height={52} />}
          />
          <StatCard
            label="Peak focus window"
            value={outlook.peakWindow}
            caption={outlook.advice}
            visual={<img src="/assets/icon-trend-chart.png" alt="" width={52} height={52} />}
          />
          <StatCard
            label="Completed today"
            value={`${list.length - open.length}/${list.length}`}
            caption={list.length ? `${Math.round(((list.length - open.length) / list.length) * 100)}% of today's plan` : 'Nothing planned yet'}
            visual={<img src="/assets/icon-streak-flame.png" alt="" width={52} height={52} />}
          />
        </div>

        <Card>
          <SectionHeader title="Progress" subtitle="Today's completion, task by task and metric by metric." />
          <div className="stack" style={{ gap: 'var(--space-4)' }}>
            <div>
              <div className="row row--between" style={{ marginBottom: 'var(--space-2)' }}>
                <span className="body">Tasks completed</span>
                <span className="caption">{list.length - open.length} of {list.length}</span>
              </div>
              <ProgressBar
                value={list.length ? ((list.length - open.length) / list.length) * 100 : 0}
                label="Tasks completed today"
              />
            </div>
            <div>
              <div className="row row--between" style={{ marginBottom: 'var(--space-2)' }}>
                <span className="body">Wellness score</span>
                <span className="caption">{score.data ?? 0} of 100</span>
              </div>
              <ProgressBar
                value={score.data ?? 0}
                color="var(--data-exercise)"
                label="Wellness score today"
              />
            </div>
          </div>
        </Card>

        <Card>
          <SectionHeader title="Your one thing today" subtitle="The single change worth making." />
          <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
            <Target size={28} color="var(--orbit-coral-500)" aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <p className="body" style={{ margin: 0 }}>
              {oneThing.data ?? 'Log a wellness entry and Orbit will pick the one worth fixing.'}
            </p>
          </div>
        </Card>

        <OrbitVisual onNavigate={onNavigate} />
      </div>
    </ScreenStates>
  );
}

/**
 * PLAN -> FOCUS -> GROW, with hover hints and the product tagline.
 * Static by default; the hint appears on hover and on keyboard focus, so it is
 * not mouse-only.
 */
function OrbitVisual({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [active, setActive] = React.useState<string | null>(null);

  const stages = [
    { id: 'PLAN', hint: 'Build the day yourself in the Smart Daily Planner. Orbit never writes it for you.', href: '/planner' },
    { id: 'FOCUS', hint: 'Hold your routines and run a focus session on the task that matters.', href: '/routines' },
    { id: 'GROW', hint: 'Read what your own week actually says, then change one thing.', href: '/review' },
  ];

  return (
    <Card tone="shell">
      <div className="row row--wrap" style={{ justifyContent: 'center', gap: 'var(--space-6)' }}>
        {stages.map((stage, i) => (
          <React.Fragment key={stage.id}>
            <button
              type="button"
              onMouseEnter={() => setActive(stage.id)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(stage.id)}
              onBlur={() => setActive(null)}
              onClick={() => onNavigate(stage.href)}
              aria-describedby={`orbit-hint-${stage.id}`}
              style={{
                background: active === stage.id ? 'rgba(255,255,255,.08)' : 'transparent',
                border: '1px solid var(--border-on-shell)',
                borderRadius: 'var(--radius-pill)',
                color: 'var(--text-on-shell)',
                fontFamily: 'var(--font-display)',
                fontSize: 'var(--text-lg)', fontWeight: 600, letterSpacing: 'var(--tracking-caps)',
                padding: 'var(--space-3) var(--space-6)', minHeight: 48, cursor: 'pointer',
                transition: 'background var(--dur-fast) var(--ease-standard)',
              }}
            >
              {stage.id}
            </button>
            {i < stages.length - 1 && (
              <ArrowRight size={20} color="var(--text-on-shell-muted)" aria-hidden="true" style={{ alignSelf: 'center' }} />
            )}
          </React.Fragment>
        ))}
      </div>

      <p
        style={{
          textAlign: 'center', color: 'var(--text-on-shell-muted)',
          marginTop: 'var(--space-5)', minHeight: 44, fontSize: 'var(--text-sm)',
        }}
      >
        {stages.map((s) => (
          <span key={s.id} id={`orbit-hint-${s.id}`} hidden={active !== s.id}>
            {s.hint}
          </span>
        ))}
        {active === null && 'Plan. Focus. Grow. — the whole product in three moves.'}
      </p>
    </Card>
  );
}

/** Estimated time, peak window and the one-line schedule advice. */
export function computeOutlook(open: TasksRow[]): {
  estimatedMinutes: number;
  estimatedLabel: string;
  peakWindow: string;
  advice: string;
} {
  const estimatedMinutes = open.reduce((sum, t) => sum + (t.duration_minutes ?? 30), 0);
  const hours = Math.floor(estimatedMinutes / 60);
  const minutes = estimatedMinutes % 60;
  const estimatedLabel =
    estimatedMinutes === 0 ? 'No time' : hours === 0 ? `${minutes} min` : minutes === 0 ? `${hours} hr` : `${hours} hr ${minutes} min`;

  // The peak window is the two-hour band holding the most still-open
  // High/Normal work — the band worth protecting rather than filling.
  const weighted = open.filter((t) => t.priority !== 'Low' && t.scheduled_time);
  const bands = new Map<number, number>();
  for (const task of weighted) {
    const band = Math.floor(timeToMinutes(task.scheduled_time) / 120);
    bands.set(band, (bands.get(band) ?? 0) + (task.priority === 'High' ? 2 : 1));
  }

  let bestBand = -1;
  let bestWeight = 0;
  for (const [band, weight] of bands) {
    if (weight > bestWeight) { bestWeight = weight; bestBand = band; }
  }

  if (bestBand < 0) {
    return { estimatedMinutes, estimatedLabel, peakWindow: 'Open', advice: 'Nothing time-critical is scheduled — pick your own window.' };
  }

  const startHour = bestBand * 2;
  const fmt = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h >= 12 ? 'PM' : 'AM'}`;
  return {
    estimatedMinutes,
    estimatedLabel,
    peakWindow: `${fmt(startHour)}–${fmt(startHour + 2)}`,
    advice:
      bestWeight >= 3
        ? 'Your heaviest block. Protect it and move anything optional out.'
        : 'Your busiest stretch today. Keep it clear of new commitments.',
  };
}
