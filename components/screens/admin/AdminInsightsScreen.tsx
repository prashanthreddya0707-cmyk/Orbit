'use client';

import React from 'react';
import { Card } from '@/components/core/Card';
import { SectionHeader } from '@/components/app/SectionHeader';
import { StatRow } from '@/components/app/StatRow';
import { LineChart } from '@/components/data/LineChart';
import { ProgressBar } from '@/components/data/ProgressBar';
import { StatCard } from '@/components/data/StatCard';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import * as adminApi from '@/lib/data/admin';

/**
 * Active Users & Insights.
 *
 * "Avg session" is a measured figure from the session_events table added in
 * Phase 1 for exactly this purpose, not an approximation invented at read time.
 */
export function AdminInsightsScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const kpis = useOrbitQuery(qk.adminKpis(), () => adminApi.getPlatformKpis());
  const analytics = useOrbitQuery(qk.adminAnalytics(), () => adminApi.getAnalytics());
  const activity = useOrbitQuery(qk.adminActivity(200), () => adminApi.listActivity(200));

  const avgSeconds = kpis.data?.avg_session_seconds ?? 0;
  const avgLabel = `${Math.floor(avgSeconds / 60)}m ${String(avgSeconds % 60).padStart(2, '0')}s`;

  const features = adminApi.categorizeActivity(activity.data ?? []);
  const totalFeatureEvents = features.reduce((sum, f) => sum + f.count, 0);

  return (
    <ScreenStates
      screen="adminInsights"
      loading={kpis.loading || analytics.loading}
      error={kpis.error ?? analytics.error}
      isEmpty={(analytics.data?.labels.length ?? 0) < 7}
      onRetry={kpis.reload}
      onEmptyAction={() => onNavigate('/admin/dashboard')}
      onSuccessAction={() => onNavigate('/admin/insights')}
      loadingLabel="Building insights"
    >
      <div className="stack">
        <div className="grid grid--4">
          <StatCard label="Registered" value={(kpis.data?.registered_users ?? 0).toLocaleString()} caption="All-time accounts" />
          <StatCard label="Active today" value={kpis.data?.active_today ?? 0} caption="Recorded an interaction today" />
          <StatCard label="Active this week" value={kpis.data?.active_this_week ?? 0} caption="Over the last seven days" />
          <StatCard label="Avg session" value={avgLabel} caption="Measured, not estimated" />
        </div>

        <Card>
          <SectionHeader title="Daily engagement" subtitle="Active users against total interactions." />
          <LineChart
            labels={analytics.data?.labels ?? []}
            caption="Daily active users and interactions"
            series={[
              { name: 'Active daily', data: analytics.data?.activeDaily ?? [], color: 'var(--data-progress)', legend: 'line' },
              { name: 'Interactions', data: analytics.data?.interactions ?? [], color: 'var(--orbit-coral-500)', legend: 'line' },
            ]}
          />
        </Card>

        <Card>
          <SectionHeader title="Registered vs active" subtitle="Cumulative registrations against daily actives." />
          <LineChart
            labels={analytics.data?.labels ?? []}
            caption="Registered users and daily active users"
            series={[
              { name: 'Registered', data: analytics.data?.registered ?? [], color: 'var(--data-progress)', legend: 'line' },
              { name: 'Active daily', data: analytics.data?.activeDaily ?? [], color: 'var(--data-study)', legend: 'line' },
            ]}
          />
        </Card>

        <div className="grid grid--3">
          <StatCard label="Telegram connected" value={kpis.data?.telegram_connected ?? 0} caption="Active companion links" />
          <StatCard label="AI requests today" value={kpis.data?.ai_requests_today ?? 0} caption="Reviews and Buddy replies" />
          <StatCard label="Deletion pending" value={kpis.data?.deletion_pending ?? 0} caption="Inside the 30-day window" />
        </div>

        <Card>
          <SectionHeader title="Most-used features" subtitle={`Ranked by the last ${activity.data?.length ?? 0} recorded events.`} />
          {totalFeatureEvents === 0 ? (
            <p className="body muted" style={{ margin: 0 }}>No activity recorded yet.</p>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {features.map((f) => (
                <li key={f.id} style={{ padding: 'var(--space-2) 0' }}>
                  <StatRow label={f.label} value={f.count} />
                  <ProgressBar value={totalFeatureEvents ? (f.count / totalFeatureEvents) * 100 : 0} height={6} label={`${f.label}: ${f.count} of ${totalFeatureEvents} events`} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </ScreenStates>
  );
}
