'use client';

import React from 'react';
import { AlertTriangle, Radio } from 'lucide-react';
import { Card } from '@/components/core/Card';
import { Chip } from '@/components/core/Chip';
import { SectionHeader } from '@/components/app/SectionHeader';
import { StatCard } from '@/components/data/StatCard';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import * as adminApi from '@/lib/data/admin';

/**
 * Admin dashboard.
 *
 * Every figure comes from `admin_platform_kpis()` — an aggregate over the same
 * tables students write to. There is no admin metrics table, because a stored
 * counter is a number that can disagree with reality.
 */
export function AdminDashboardScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const kpis = useOrbitQuery(qk.adminKpis(), () => adminApi.getPlatformKpis());
  const activity = useOrbitQuery(qk.adminActivity(6), () => adminApi.listActivity(6));
  const users = useOrbitQuery(qk.adminUsers(''), () => adminApi.searchUsers(''));

  const flagged = (users.data ?? []).filter((u) => u.open_reports > 0);

  return (
    <ScreenStates
      screen="adminDashboard"
      loading={kpis.loading}
      error={kpis.error}
      isEmpty={(kpis.data?.registered_users ?? 0) === 0}
      onRetry={kpis.reload}
      onEmptyAction={() => onNavigate('/admin/analytics')}
      onSuccessAction={() => onNavigate('/admin/dashboard')}
      loadingLabel="Loading platform overview"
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

        <div className="grid grid--2">
          <Card>
            <SectionHeader title="Needs attention" subtitle="Accounts with open abuse reports." />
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

          <Card>
            <SectionHeader title="Live now" subtitle={`${kpis.data?.active_today ?? 0} active today`} />
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {(activity.data ?? []).map((event) => (
                <li
                  key={event.id}
                  className="row"
                  style={{ gap: 'var(--space-3)', padding: 'var(--space-2) 0', borderBottom: '1px solid var(--border-hairline)' }}
                >
                  <Radio size={14} color="var(--data-exercise)" aria-hidden="true" style={{ flexShrink: 0 }} />
                  <span style={{ flex: 1, fontSize: 'var(--text-sm)' }}>{event.summary}</span>
                  <span className="caption">{new Date(event.created_at).toLocaleTimeString()}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </ScreenStates>
  );
}
