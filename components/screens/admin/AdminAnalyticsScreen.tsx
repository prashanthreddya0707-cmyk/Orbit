'use client';

import React from 'react';
import { Card } from '@/components/core/Card';
import { SectionHeader } from '@/components/app/SectionHeader';
import { LineChart } from '@/components/data/LineChart';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import * as adminApi from '@/lib/data/admin';

/** Analytics — usage and engagement over the week. */
export function AdminAnalyticsScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const analytics = useOrbitQuery(qk.adminAnalytics(), () => adminApi.getAnalytics());
  const data = analytics.data;

  return (
    <ScreenStates
      screen="adminAnalytics"
      loading={analytics.loading}
      error={analytics.error}
      isEmpty={!data || data.labels.length === 0}
      onRetry={analytics.reload}
      onEmptyAction={analytics.reload}
      onSuccessAction={() => onNavigate('/admin/analytics')}
      loadingLabel="Loading analytics"
    >
      <div className="stack">
        <Card>
          <SectionHeader
            title="Usage and engagement"
            subtitle="Interactions and AI requests across the last seven days."
          />
          <LineChart
            labels={data?.labels ?? []}
            caption="Interactions and AI requests by day"
            series={[
              { name: 'Interactions', data: data?.interactions ?? [], color: 'var(--orbit-coral-500)', legend: 'line' },
              { name: 'AI requests', data: data?.aiRequests ?? [], color: 'var(--data-focus)', legend: 'line' },
            ]}
          />
        </Card>

        <Card>
          <SectionHeader title="Registered vs active" subtitle="Cumulative registrations against daily actives." />
          <LineChart
            labels={data?.labels ?? []}
            caption="Registered users and daily active users"
            series={[
              { name: 'Registered', data: data?.registered ?? [], color: 'var(--data-progress)', legend: 'line' },
              { name: 'Active daily', data: data?.activeDaily ?? [], color: 'var(--data-study)', legend: 'line' },
            ]}
          />
        </Card>
      </div>
    </ScreenStates>
  );
}
