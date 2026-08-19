import React from 'react';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderScreen, ADMIN_SESSION, ADMIN_SESSION_AAL1, noop } from './harness';
import { asAdmin, asAdminAal1, asOtherStudent, asStudent, asVisitor, currentWorld, setUpWorld } from './world';
import { withDb } from '../integration/stack';

import { PlannerScreen } from '@/components/screens/user/PlannerScreen';
import { WellnessScreen } from '@/components/screens/user/WellnessScreen';
import { ReviewScreen } from '@/components/screens/user/ReviewScreen';
import { NotificationsScreen } from '@/components/screens/user/NotificationsScreen';
import { AdminKeysScreen } from '@/components/screens/admin/AdminKeysScreen';
import { AdminUsersScreen } from '@/components/screens/admin/AdminUsersScreen';
import { AdminDashboardScreen } from '@/components/screens/admin/AdminDashboardScreen';
import { LegalScreen } from '@/components/screens/user/LegalScreen';

/**
 * §6.3 — RLS at the UI boundary.
 *
 * Phase 1's database suites proved the policies refuse the right things. These
 * prove the *frontend* handles being refused: a cross-user attempt has to
 * surface as "not found" or "permission denied", and never as a blank screen, a
 * crash, or — worst of all — a success message for something that did not
 * happen.
 */
beforeAll(setUpWorld, 120_000);

describe('a second student sees their own empty app, not the first student’s data', () => {
  beforeEach(async () => {
    await asStudent();       // seeds the first student's rows
    await asOtherStudent();  // then looks at them as somebody else
  });

  it('shows the planner empty rather than another user’s tasks', async () => {
    renderScreen(<PlannerScreen onNavigate={noop} />);
    await waitFor(() => {
      expect(screen.getByText('Nothing planned for today')).toBeInTheDocument();
    });
    expect(screen.queryByText('DBMS assignment')).not.toBeInTheDocument();
  });

  it('shows no wellness history rather than another user’s figures', async () => {
    renderScreen(<WellnessScreen onNavigate={noop} />);
    await waitFor(() => {
      expect(screen.getByText('No wellness data yet')).toBeInTheDocument();
    });
  });

  it('shows no review rather than another user’s review', async () => {
    renderScreen(<ReviewScreen onNavigate={noop} />);
    await waitFor(() => {
      expect(screen.getByText('Your first review lands tonight')).toBeInTheDocument();
    });
    expect(screen.queryByText(/morning workout held again/i)).not.toBeInTheDocument();
  });

  it('shows an empty inbox rather than another user’s notifications', async () => {
    renderScreen(<NotificationsScreen onNavigate={noop} />);
    await waitFor(() => {
      expect(screen.getByText("You're all caught up")).toBeInTheDocument();
    });
    expect(screen.queryByText('DBMS assignment is overdue')).not.toBeInTheDocument();
  });
});

describe('a denied write is surfaced, never reported as a success', () => {
  it('shows an error and leaves the row unchanged when the task is not the caller’s', async () => {
    await asStudent();
    const { taskIds, studentId } = currentWorld();

    // Render as the owner so the row is on screen, then swap the session
    // underneath — the shape of a session that expired and was replaced, and
    // the case where a UI that trusted its own optimistic update would lie.
    const { user } = renderScreen(<PlannerScreen onNavigate={noop} />);
    await screen.findByText('DBMS assignment');

    await asOtherStudent();

    await user.click(screen.getByRole('checkbox', { name: 'Complete DBMS assignment' }));

    // The database changed nothing.
    const [row] = await withDb(async (db) =>
      (await db.query('select status from public.tasks where id = $1', [taskIds[2]])).rows);
    expect(row.status).toBe('todo');

    // And the user is told. A refusal that only shows up in the console is the
    // failure this test was written for: the row correctly does not change, the
    // success toast correctly does not appear, and without this the user sees
    // nothing at all and assumes the click missed.
    // Error toasts are role="alert" — assertive, because the user is about to
    // act on the assumption the click worked.
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/could not be found|permission/i);
    });

    // The completed count did not move either.
    expect(screen.getByText('2 of 6 complete')).toBeInTheDocument();
    void studentId;
  });
});

describe('the raw admin_api_keys table is never reachable, and the UI never expects it', () => {
  beforeEach(async () => { await asAdmin(); });

  it('shows only the last four digits, at aal2, from the redacted view', async () => {
    renderScreen(<AdminKeysScreen onNavigate={noop} />, { session: ADMIN_SESSION });

    await waitFor(() => {
      expect(screen.getByText('Primary review model')).toBeInTheDocument();
    });

    expect(screen.getAllByText(/••••\s?4f2a|4f2a/).length).toBeGreaterThan(0);
    // Nothing resembling a stored key is anywhere in the document.
    expect(document.body.textContent).not.toMatch(/ciphertext-not-a-real-key/);
    expect(document.body.textContent).not.toMatch(/encrypted_key/);
  });
});

describe('an admin below aal2 is told to finish signing in, not shown a blank page', () => {
  beforeEach(async () => { await asAdminAal1(); });

  it('surfaces the refusal on the users screen', async () => {
    renderScreen(<AdminUsersScreen onNavigate={noop} />, { session: ADMIN_SESSION_AAL1 });
    await waitFor(() => {
      expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    });
    expect(document.body.textContent?.length ?? 0).toBeGreaterThan(0);
  });

  it('surfaces the refusal on the dashboard', async () => {
    renderScreen(<AdminDashboardScreen onNavigate={noop} />, { session: ADMIN_SESSION_AAL1 });
    await waitFor(() => {
      expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    });
  });
});

describe('a signed-out visitor', () => {
  beforeEach(async () => {
    await asStudent();
    await asVisitor();
  });

  it('can still read the published Terms, which is the one thing anon may read', async () => {
    renderScreen(<LegalScreen onNavigate={noop} />, { session: null });
    await waitFor(() => {
      expect(screen.getByText(/Using Orbit/)).toBeInTheDocument();
    });
  });

  it('sees a handled error rather than a crash on a screen they cannot read', async () => {
    renderScreen(<PlannerScreen onNavigate={noop} />, { session: null });
    await waitFor(() => {
      const handled =
        screen.queryAllByRole('alert').length > 0 ||
        screen.queryByText('Nothing planned for today') !== null;
      expect(handled).toBe(true);
    });
  });
});

/**
 * A regression guard for a bug the Playwright journeys found: the modals were
 * children of `ScreenStates`, which renders the empty state *instead of* its
 * children — so a brand-new user could click "Add a task" on the empty planner
 * and nothing would happen. The primary call to action on the one screen every
 * new account starts on did nothing at all.
 */
describe('an empty screen’s call to action opens its dialog', () => {
  beforeEach(async () => { await asOtherStudent(); });

  it('the empty planner can still add the first task', async () => {
    const { user } = renderScreen(<PlannerScreen onNavigate={noop} />);

    await waitFor(() => {
      expect(screen.getByText('Nothing planned for today')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Add a task' }));
    expect(await screen.findByRole('dialog', { name: 'Add a task' })).toBeInTheDocument();
  });
});
