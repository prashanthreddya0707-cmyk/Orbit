'use client';

import React from 'react';
import { ShieldAlert, Search, ShieldOff } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Chip } from '@/components/core/Chip';
import { ConfirmDialog, Modal } from '@/components/core/Modal';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import { useAction } from '@/lib/state/use-action';
import { useInvalidate } from '@/lib/state/use-orbit-query';
import { useToast } from '@/lib/state/toast';
import * as adminApi from '@/lib/data/admin';
import type { AdminUserRow, AdminUserStatus } from '@/lib/data/admin';

const STATUS_CHIP: Record<AdminUserStatus, 'done' | 'live' | 'planned' | 'break'> = {
  Active: 'done',
  Flagged: 'live',
  Dormant: 'planned',
  Blocked: 'break',
};

/**
 * Manage Users.
 *
 * The detail modal shows join date, interaction count, Telegram connection and
 * open reports — and stops there. It cannot show the student's tasks, routines
 * or wellness history because Phase 1's RLS gives admins no access to them, and
 * a screen implying otherwise would be unbuildable in Phase 3.
 */
export function AdminUsersScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { showToast } = useToast();
  const [query, setQuery] = React.useState('');
  const [abuseOnly, setAbuseOnly] = React.useState(false);
  const users = useOrbitQuery(qk.adminUsers(query), () => adminApi.searchUsers(query));
  const act = useAction();
  const invalidate = useInvalidate();
  const [selected, setSelected] = React.useState<AdminUserRow | null>(null);
  const [confirmBlock, setConfirmBlock] = React.useState<AdminUserRow | null>(null);

  const all = users.data ?? [];
  const list = abuseOnly ? all.filter((u) => u.open_reports > 0) : all;

  return (
    <>
    <ScreenStates
      screen="adminUsers"
      loading={users.loading}
      error={users.error}
      isEmpty={list.length === 0}
      onRetry={users.reload}
      onEmptyAction={() => { setQuery(''); setAbuseOnly(false); }}
      onSuccessAction={() => onNavigate('/admin/users')}
      loadingLabel="Loading the user directory"
    >
      <Card>
        <SectionHeader
          title="Users"
          subtitle={abuseOnly ? `${list.length} with open reports` : `${list.length} shown`}
        />

        <div className="row row--wrap" style={{ gap: 'var(--space-2)', marginBottom: 'var(--space-4)' }}>
          <label htmlFor="user-search" className="sr-only">Search users by name or email</label>
          <div className="row" style={{ flex: 1, minWidth: 200, position: 'relative' }}>
            <Search
              size={16}
              aria-hidden="true"
              style={{ position: 'absolute', left: 12, color: 'var(--text-muted)' }}
            />
            <input
              id="user-search"
              className="input"
              style={{ paddingLeft: 36 }}
              placeholder="Search by name or email"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {query && <Button variant="secondary" onClick={() => setQuery('')}>Clear</Button>}
          <Button
            variant={abuseOnly ? 'primary' : 'secondary'}
            iconLeft={<ShieldAlert size={16} />}
            aria-pressed={abuseOnly}
            onClick={() => setAbuseOnly((v) => !v)}
          >
            Abuse Reports
          </Button>
        </div>

        <div className="table__wrap">
          <table className="table">
            <caption className="sr-only">Platform users with status and activity</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Email</th>
                <th scope="col">Status</th>
                <th scope="col">Interactions</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {list.map((user) => {
                const status = adminApi.userStatus(user);
                return (
                  <tr key={user.id}>
                    <td>{user.full_name}</td>
                    <td>{user.college_email}</td>
                    <td><Chip size="sm" status={STATUS_CHIP[status]} label={status} /></td>
                    <td>{user.interaction_count.toLocaleString()}</td>
                    <td>
                      <div className="row" style={{ gap: 'var(--space-2)', justifyContent: 'flex-end' }}>
                        <Button size="sm" variant="secondary" onClick={() => setSelected(user)}>
                          View
                        </Button>
                        <Button
                          size="sm"
                          variant={user.is_blocked ? 'secondary' : 'danger'}
                          onClick={() => setConfirmBlock(user)}
                        >
                          {user.is_blocked ? 'Unblock' : 'Block'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

    </ScreenStates>

    {/*
      * Outside ScreenStates on purpose. ScreenStates renders the empty/error/
      * loading state *instead of* its children, so a modal placed inside it does
      * not exist in those states — and an empty state whose call to action opens
      * a modal would then do nothing at all when clicked.
      */}
    <Modal
      open={selected !== null}
      onClose={() => setSelected(null)}
      title={selected?.full_name ?? 'User'}
      description={selected?.college_email}
    >
      {selected && (
        <div className="stack" style={{ gap: 'var(--space-3)' }}>
          <DetailRow label="Joined" value={selected.created_at.slice(0, 10)} />
          <DetailRow label="College" value={selected.college ?? 'Not set'} />
          <DetailRow label="Completed setup" value={selected.onboarded_at ? 'Yes' : 'No'} />
          <DetailRow label="Interactions" value={selected.interaction_count.toLocaleString()} />
          <DetailRow label="Telegram" value={selected.telegram_connected ? 'Connected' : 'Not connected'} />
          <DetailRow label="Open reports" value={String(selected.open_reports)} />
          <p className="caption" style={{ marginTop: 'var(--space-3)' }}>
            <ShieldOff size={12} aria-hidden="true" /> Their plans, routines and wellness history are
            not visible here — those records are owner-only at the database level.
          </p>
        </div>
      )}
    </Modal>

    <ConfirmDialog
      open={confirmBlock !== null}
      onClose={() => setConfirmBlock(null)}
      onConfirm={() => act(async () => {
        const user = confirmBlock!;
        setConfirmBlock(null);
        await adminApi.setUserBlocked(user.id, !user.is_blocked);
        showToast(
          user.is_blocked
            ? `${user.full_name} can sign in again.`
            : `${user.full_name} can no longer sign in. Their data is retained for 30 days.`,
        );
        // The KPI card counts blocked users, so it is stale now too.
        await invalidate(qk.adminUsers(query), qk.adminKpis());
      })}
      title={confirmBlock?.is_blocked ? 'Unblock this user?' : 'Block this user?'}
      description={
        confirmBlock?.is_blocked
          ? `${confirmBlock?.full_name} will be able to sign in and use the Telegram companion again.`
          : `${confirmBlock?.full_name} will no longer be able to sign in or use the Telegram bot. Their data is retained for 30 days.`
      }
      confirmLabel={confirmBlock?.is_blocked ? 'Unblock' : 'Block user'}
      tone={confirmBlock?.is_blocked ? 'primary' : 'danger'}
    />
    </>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="row row--between" style={{ borderBottom: '1px solid var(--border-hairline)', paddingBottom: 'var(--space-2)' }}>
      <span className="caption">{label}</span>
      <span style={{ fontFamily: 'var(--font-display)', fontWeight: 500, color: 'var(--text-heading)' }}>{value}</span>
    </div>
  );
}
