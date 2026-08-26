'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Card } from '@/components/core/Card';
import { Chip } from '@/components/core/Chip';
import { SectionHeader } from '@/components/app/SectionHeader';
import { StatRow } from '@/components/app/StatRow';
import { LineChart } from '@/components/data/LineChart';
import { ProgressBar } from '@/components/data/ProgressBar';
import { StatCard } from '@/components/data/StatCard';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import * as adminApi from '@/lib/data/admin';

/** Analytics — usage and engagement over the week. */
export function AdminAnalyticsScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const analytics = useOrbitQuery(qk.adminAnalytics(), () => adminApi.getAnalytics());
  const kpis = useOrbitQuery(qk.adminKpis(), () => adminApi.getPlatformKpis());
  const activity = useOrbitQuery(qk.adminActivity(200), () => adminApi.listActivity(200));
  const users = useOrbitQuery(qk.adminUsers(''), () => adminApi.searchUsers(''));
  const data = analytics.data;

  const categories = adminApi.categorizeActivity(activity.data ?? []);
  const totalCategorised = categories.reduce((sum, c) => sum + c.count, 0);
  const flagged = (users.data ?? []).filter((u) => u.open_reports > 0);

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
        <div className="grid grid--4">
          <StatCard
            label="New users (24h)"
            value={kpis.data?.new_users_24h ?? 0}
            caption="Signed up since yesterday"
            visual={<img src="/assets/icon-streak-flame.png" alt="" width={48} height={48} />}
          />
          <StatCard
            label="Total users"
            value={(kpis.data?.registered_users ?? 0).toLocaleString()}
            caption={`${kpis.data?.onboarded_users ?? 0} completed setup`}
            visual={<img src="/assets/icon-progress-ring.png" alt="" width={48} height={48} />}
          />
          <StatCard
            label="Total interactions"
            value={(kpis.data?.interactions_today ?? 0).toLocaleString()}
            caption="Recorded today"
            visual={<img src="/assets/icon-trend-chart.png" alt="" width={48} height={48} />}
          />
          <StatCard
            label="Flagged users"
            value={kpis.data?.flagged_users ?? 0}
            caption="With at least one open report"
            visual={<img src="/assets/icon-tasks-due.png" alt="" width={48} height={48} />}
          />
        </div>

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

        <div className="grid grid--2">
          <Card>
            <SectionHeader title="Where interactions happen" subtitle={`Last ${activity.data?.length ?? 0} recorded events, by feature.`} />
            {totalCategorised === 0 ? (
              <p className="body muted" style={{ margin: 0 }}>No activity recorded yet.</p>
            ) : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {categories.map((c) => (
                  <li key={c.id} style={{ padding: 'var(--space-2) 0' }}>
                    <StatRow label={c.label} value={c.count} />
                    <ProgressBar value={totalCategorised ? (c.count / totalCategorised) * 100 : 0} height={6} label={`${c.label}: ${c.count} of ${totalCategorised} events`} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <SectionHeader title="Flagged and abusive accounts" subtitle="Accounts with at least one open report." />
            {flagged.length === 0 ? (
              <p className="body muted" style={{ margin: 0 }}>Nothing needs attention right now.</p>
            ) : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {flagged.map((user) => (
                  <li
                    key={user.id}
                    className="row row--between"
                    style={{ padding: 'var(--space-3) 0', borderBottom: '1px solid var(--border-hairline)' }}
                  >
                    <div className="row" style={{ gap: 'var(--space-3)' }}>
                      <AlertTriangle size={18} color="var(--orbit-coral-600)" aria-hidden="true" />
                      <div>
                        <p style={{ margin: 0, fontFamily: 'var(--font-display)', fontWeight: 600 }}>{user.full_name}</p>
                        <p className="caption" style={{ margin: 0 }}>{user.college_email}</p>
                      </div>
                    </div>
                    <Chip size="sm" status="live" label={`${user.open_reports} report${user.open_reports === 1 ? '' : 's'}`} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </ScreenStates>
  );
}
