'use client';

import React from 'react';
import { Bot, CheckSquare, Cpu, Users } from 'lucide-react';
import { Card } from '@/components/core/Card';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import * as adminApi from '@/lib/data/admin';
import type { ActivityEventsRow } from '@/lib/types/database';

/**
 * Real-Time Data.
 *
 * Built as a subscription, not a poll: `subscribeActivity` has the same shape
 * as `supabase.channel(...).on('postgres_changes', ...)` and returns an
 * unsubscribe function, so Phase 3 replaces its body and this component is
 * untouched. The feed is a live region so new events are announced rather than
 * silently appearing.
 */
const GROUPS: { id: string; title: string; icon: React.ReactNode; types: string[] }[] = [
  { id: 'online', title: 'Online now', icon: <Users size={18} />, types: ['signup', 'session_started'] },
  { id: 'tasks', title: 'Live task updates', icon: <CheckSquare size={18} />, types: ['task_completed', 'routine_created', 'routine_missed'] },
  { id: 'telegram', title: 'Telegram activity', icon: <Bot size={18} />, types: ['telegram_command', 'telegram_brief_pushed'] },
  { id: 'ai', title: 'AI request monitoring', icon: <Cpu size={18} />, types: ['ai_review_generated'] },
];

export function AdminRealtimeScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const initial = useOrbitQuery(qk.adminActivity(24), () => adminApi.listActivity(24));
  const [live, setLive] = React.useState<ActivityEventsRow[]>([]);

  React.useEffect(() => {
    const unsubscribe = adminApi.subscribeActivity((event) => {
      setLive((current) => [event, ...current].slice(0, 40));
    });
    return unsubscribe;
  }, []);

  const events = React.useMemo(() => [...live, ...(initial.data ?? [])], [live, initial.data]);

  return (
    <ScreenStates
      screen="adminRealtime"
      loading={initial.loading}
      error={initial.error}
      isEmpty={events.length === 0}
      onRetry={initial.reload}
      onEmptyAction={() => onNavigate('/admin/dashboard')}
      onSuccessAction={() => onNavigate('/admin/realtime')}
      loadingLabel="Connecting to the live stream"
    >
      <div className="grid grid--2">
        {GROUPS.map((group) => {
          const groupEvents = events.filter((e) => group.types.includes(e.event_type));
          return (
            <Card key={group.id}>
              <SectionHeader
                title={group.title}
                subtitle={`${groupEvents.length} event${groupEvents.length === 1 ? '' : 's'}`}
                as="h3"
              />
              <ul
                style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 380, overflowY: 'auto' }}
                aria-live="polite"
                aria-label={`${group.title} feed`}
              >
                {groupEvents.length === 0 ? (
                  <li className="caption">Nothing yet.</li>
                ) : (
                  groupEvents.map((event) => (
                    <li
                      key={event.id}
                      style={{ padding: 'var(--space-2) 0', borderBottom: '1px solid var(--border-hairline)' }}
                    >
                      <div className="row" style={{ gap: 'var(--space-2)' }}>
                        <span aria-hidden="true" style={{ color: 'var(--text-muted)', display: 'flex', flexShrink: 0 }}>
                          {group.icon}
                        </span>
                        <span style={{ flex: 1, fontSize: 'var(--text-sm)' }}>{event.summary}</span>
                      </div>
                      <span className="caption">{new Date(event.created_at).toLocaleTimeString()}</span>
                    </li>
                  ))
                )}
              </ul>
            </Card>
          );
        })}
      </div>
    </ScreenStates>
  );
}
