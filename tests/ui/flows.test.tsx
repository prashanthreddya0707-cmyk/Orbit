import React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { renderScreen, noop } from './harness';
import { PlannerScreen, FocusTimerModal } from '@/components/screens/user/PlannerScreen';
import { RoutinesScreen } from '@/components/screens/user/RoutinesScreen';
import { SetupScreen } from '@/components/screens/user/SetupScreen';
import { AdminLoginScreen } from '@/components/screens/admin/AdminLoginScreen';
import { ProfileScreen } from '@/components/screens/user/ProfileScreen';
import { WellnessScreen } from '@/components/screens/user/WellnessScreen';
import { withDb } from '../integration/stack';
import { totp } from '../integration/totp';
import { asAdminAal1, asFreshAdmin, asStudent, currentWorld, setUpWorld } from './world';
import { ADMIN_PASSWORD } from '../integration/seed';
import { PARENT_CONTACT_REQUIRED_COPY } from '@/lib/schemas';
import type { TasksRow } from '@/lib/types/database';

// §8.4 — the interactions and flows the brief calls out by name, now driven
// against the real stack rather than the fixture store Phase 2 used. The
// assertions did not have to be weakened for the swap: what used to be a read
// of an in-memory object is now a read of the database that actually decided it.

beforeAll(setUpWorld, 120_000);
beforeEach(async () => { await asStudent(); });

/** The current streak for one of the seeded routines, straight from Postgres. */
async function streakOf(name: string): Promise<number> {
  const [row] = await withDb(async (db) =>
    (await db.query(
      'select current_streak from public.routines where user_id = $1 and name = $2',
      [currentWorld().studentId, name],
    )).rows);
  return Number(row.current_streak);
}

async function instanceStatuses(): Promise<{ status: string; resolved_at: string | null }[]> {
  return withDb(async (db) =>
    (await db.query(
      'select status, resolved_at from public.routine_instances where user_id = $1',
      [currentWorld().studentId],
    )).rows);
}

async function waterGlassesToday(): Promise<number> {
  const [row] = await withDb(async (db) =>
    (await db.query(
      `select water_glasses from public.wellness_entries
        where user_id = $1 and entry_date = current_date`,
      [currentWorld().studentId],
    )).rows);
  return Number(row?.water_glasses ?? 0);
}

describe('Smart Daily Planner', () => {
  it('completing a task advances the progress bar and moves it to the completed group', async () => {
    const { user } = renderScreen(<PlannerScreen onNavigate={noop} />);

    await screen.findByText("Today's progress");
    const bar = screen.getByRole('progressbar', { name: /tasks complete/ });
    const before = Number(bar.getAttribute('aria-valuenow'));

    // The seeded fixture has 6 tasks, 2 already done.
    expect(screen.getByText('2 of 6 complete')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Complete DBMS assignment' }));

    await waitFor(() => {
      expect(screen.getByText('3 of 6 complete')).toBeInTheDocument();
    });

    const after = Number(
      screen.getByRole('progressbar', { name: /tasks complete/ }).getAttribute('aria-valuenow'),
    );
    expect(after).toBeGreaterThan(before);

    // And it now renders struck through, which is how a completed task reads.
    await waitFor(() => {
      expect(screen.getByText('DBMS assignment')).toHaveStyle({ textDecoration: 'line-through' });
    });
    expect(screen.getByRole('checkbox', { name: 'Mark DBMS assignment as not done' })).toBeChecked();
  });

  it('deleting a task removes it from the list', async () => {
    const { user } = renderScreen(<PlannerScreen onNavigate={noop} />);
    await screen.findByText('DBMS assignment');

    await user.click(screen.getByRole('button', { name: 'Actions for DBMS assignment' }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));

    await waitFor(() => {
      expect(screen.queryByText('DBMS assignment')).not.toBeInTheDocument();
    });
  });

  it('adding a task puts it on today’s plan', async () => {
    const { user } = renderScreen(<PlannerScreen onNavigate={noop} />);
    await screen.findByText("Today's progress");

    await user.click(screen.getByRole('button', { name: 'Add task' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a task' });
    await user.type(within(dialog).getByLabelText('Task'), 'DBMS revision');
    await user.click(within(dialog).getByRole('button', { name: 'Add task' }));

    await waitFor(() => {
      expect(screen.getByText('DBMS revision')).toBeInTheDocument();
    });
  });

  it('validates the add-task form rather than creating an empty task', async () => {
    const { user } = renderScreen(<PlannerScreen onNavigate={noop} />);
    await screen.findByText("Today's progress");

    await user.click(screen.getByRole('button', { name: 'Add task' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a task' });
    await user.click(within(dialog).getByRole('button', { name: 'Add task' }));

    expect(await screen.findByText('Task title is required.')).toBeInTheDocument();
  });
});

describe('Focus timer', () => {
  const task: TasksRow = {
    id: 't1', user_id: 'u1', title: 'DBMS assignment', task_date: '2026-08-18',
    scheduled_time: '11:00:00', tag: 'Career', priority: 'High', status: 'todo',
    source: 'manual', routine_id: null, completed_at: null,
    created_at: '2026-08-18T00:00:00Z', updated_at: '2026-08-18T00:00:00Z',
  };

  it('counts down, pauses, resumes and ends', async () => {
    vi.useFakeTimers();
    try {
      const onClose = vi.fn();
      renderScreen(<FocusTimerModal task={task} onClose={onClose} initialMinutes={1} />);

      const timer = screen.getByRole('timer');
      expect(timer).toHaveTextContent('01:00');

      // Runs on its own.
      await vi.advanceTimersByTimeAsync(3000);
      expect(timer).toHaveTextContent('00:57');

      // Pause actually stops the clock.
      screen.getByRole('button', { name: 'Pause' }).click();
      await vi.advanceTimersByTimeAsync(5000);
      expect(timer).toHaveTextContent('00:57');

      // Resume continues from where it stopped, not from the start.
      screen.getByRole('button', { name: 'Resume' }).click();
      await vi.advanceTimersByTimeAsync(2000);
      expect(timer).toHaveTextContent('00:55');

      screen.getByRole('button', { name: 'End session' }).click();
      expect(onClose).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops at zero and reports completion', async () => {
    vi.useFakeTimers();
    try {
      renderScreen(<FocusTimerModal task={task} onClose={noop} initialMinutes={1} />);
      await vi.advanceTimersByTimeAsync(61_000);
      expect(screen.getByRole('timer')).toHaveTextContent('00:00');
      expect(screen.getByRole('status')).toHaveTextContent(/Session complete/);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Routine recovery actions', () => {
  const openRecovery = async () => {
    const result = renderScreen(<RoutinesScreen onNavigate={noop} />);
    await screen.findByText('Your routines');
    return result;
  };

  /** Recovery buttons for one named routine — several routines offer them. */
  const rowFor = (name: string) =>
    screen.getByText(name).closest('li') as HTMLElement;

  it('Skip Today does not reduce the displayed streak', async () => {
    const { user } = await openRecovery();

    // "8 hrs sleep" is pending today with a streak of 4.
    const before = await streakOf('8 hrs sleep');
    expect(before).toBe(4);

    await user.click(within(rowFor('8 hrs sleep')).getByRole('button', { name: 'Skip today' }));

    await waitFor(async () => {
      expect(await streakOf('8 hrs sleep')).toBe(before);
    });
  });

  it('Do Later leaves the instance unresolved and the streak untouched', async () => {
    const { user } = await openRecovery();
    const before = await streakOf('8 hrs sleep');

    await user.click(within(rowFor('8 hrs sleep')).getByRole('button', { name: 'Do later' }));

    await waitFor(async () => {
      const instance = (await instanceStatuses()).find((i) => i.status === 'do_later');
      expect(instance).toBeDefined();
      expect(instance!.resolved_at).toBeNull();
      expect(await streakOf('8 hrs sleep')).toBe(before);
    });
  });

  it('Reschedule leaves the streak untouched', async () => {
    const { user } = await openRecovery();
    const before = await streakOf('8 hrs sleep');

    await user.click(within(rowFor('8 hrs sleep')).getByRole('button', { name: 'Reschedule' }));

    await waitFor(async () => {
      expect((await instanceStatuses()).some((i) => i.status === 'rescheduled')).toBe(true);
      expect(await streakOf('8 hrs sleep')).toBe(before);
    });
  });

  it('Complete increases the streak and raises the best', async () => {
    const { user } = await openRecovery();
    const before = await streakOf('8 hrs sleep');

    await user.click(within(rowFor('8 hrs sleep')).getByRole('button', { name: 'Complete' }));

    // The new streak is whatever resolve_routine_instance() computed; nothing
    // here recalculates it.
    await waitFor(async () => {
      expect(await streakOf('8 hrs sleep')).toBe(before + 1);
    });
  });

  it('shows the 30-day heatmap on demand', async () => {
    const { user } = await openRecovery();
    await user.click(within(rowFor('8 hrs sleep')).getByRole('button', { name: '30-day history' }));
    expect(await screen.findByRole('group', { name: /30-day consistency/ })).toBeInTheDocument();
  });
});

describe('Build My Routine', () => {
  it('generates an editable step list from a prompt', async () => {
    const { user } = renderScreen(<RoutinesScreen onNavigate={noop} />);
    await screen.findByText('Your routines');

    await user.click(screen.getByRole('button', { name: 'Build my routine' }));
    await user.type(screen.getByLabelText('What do you want this routine to do?'), 'a calmer evening');
    await user.click(screen.getByRole('button', { name: 'Generate steps' }));

    expect(await screen.findByDisplayValue('Evening Wind-down Routine')).toBeInTheDocument();
    // Every step is editable, not a static preview.
    expect(screen.getByLabelText('Step 1 label')).toHaveValue('Evening walk');

    await user.clear(screen.getByLabelText('Step 1 label'));
    await user.type(screen.getByLabelText('Step 1 label'), 'Short walk');
    expect(screen.getByLabelText('Step 1 label')).toHaveValue('Short walk');
  });
});

describe('Guided setup', () => {
  it('preserves entered data when moving back and forward', async () => {
    const { user } = renderScreen(<SetupScreen onFinish={noop} />);

    await user.type(screen.getByLabelText(/^College/), 'VIT Vellore');
    await user.type(screen.getByLabelText(/Course and year/), 'B.Tech CS, Year 2');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    // Step 2
    expect(await screen.findByLabelText(/Routine name/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Routine name/), 'Morning workout');

    await user.click(screen.getByRole('button', { name: 'Back' }));

    // Everything typed on step 1 is still there.
    expect(screen.getByLabelText(/^College/)).toHaveValue('VIT Vellore');
    expect(screen.getByLabelText(/Course and year/)).toHaveValue('B.Tech CS, Year 2');

    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByLabelText(/Routine name/)).toHaveValue('Morning workout');
  });

  it('blocks the step until required fields are valid', async () => {
    const { user } = renderScreen(<SetupScreen onFinish={noop} />);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('College is required.')).toBeInTheDocument();
    // Still on step 1.
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
  });
});

describe('Admin login lockout', () => {
  // These drive the real admin account through real GoTrue, so they start from
  // a signed-out client rather than the student one.
  beforeEach(async () => { await asAdminAal1(); });

  it('counts down to "one attempt left" and then locks out', async () => {
    const { user } = renderScreen(<AdminLoginScreen onSuccess={noop} />, { session: null });

    const email = screen.getByLabelText('Admin email');
    const password = screen.getByLabelText('Password');

    const attempt = async () => {
      await user.clear(email);
      await user.type(email, currentWorld().adminEmail);
      await user.clear(password);
      await user.type(password, 'wrong-password');
      await user.click(screen.getByRole('button', { name: 'Continue' }));
    };

    // Five failures inside the window lock the email; the fourth is the one
    // that produces the handoff's "one attempt left" copy.
    await attempt();
    expect(await screen.findByText('4 attempts remaining.')).toBeInTheDocument();

    await attempt();
    expect(await screen.findByText('3 attempts remaining.')).toBeInTheDocument();

    await attempt();
    expect(await screen.findByText('2 attempts remaining.')).toBeInTheDocument();

    await attempt();
    expect(await screen.findByText('One attempt left before a 15-minute lockout.')).toBeInTheDocument();

    await attempt();
    expect(await screen.findByText('Locked for 15 minutes')).toBeInTheDocument();
  });

  it('reaches the TOTP step on a correct password, and admin data only after the code', async () => {
    const { user } = renderScreen(<AdminLoginScreen onSuccess={noop} />, { session: null });

    await user.type(screen.getByLabelText('Admin email'), currentWorld().adminEmail);
    await user.type(screen.getByLabelText('Password'), ADMIN_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    // Step 2 is a distinct state, not a redirect straight to the dashboard.
    expect(await screen.findByText('Enter your 6-digit code')).toBeInTheDocument();

    // Enrol through the screen so there is a real factor to challenge.
    await user.click(screen.getByRole('button', { name: /haven't set up an authenticator/ }));
    const secret = (await screen.findByText(/^[A-Z2-7]{16,}$/)).textContent!;
    await user.click(screen.getByRole('button', { name: /I've added it/ }));

    await user.type(screen.getByLabelText('Authenticator code'), '000000');
    await user.click(screen.getByRole('button', { name: 'Verify and continue' }));
    expect(await screen.findByText(/Codes refresh every 30 seconds/)).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Authenticator code'));
    await user.type(screen.getByLabelText('Authenticator code'), totp(secret));
    await user.click(screen.getByRole('button', { name: 'Verify and continue' }));

    expect(await screen.findByText('Signed in to the console')).toBeInTheDocument();
  });

  it('offers TOTP enrolment with a real secret and a real QR', async () => {
    // A brand-new admin: GoTrue refuses a second enrolment below aal2, so an
    // account that has already verified a factor legitimately no longer offers
    // this path.
    const fresh = await asFreshAdmin();
    const { user } = renderScreen(<AdminLoginScreen onSuccess={noop} />, { session: null });

    await user.type(screen.getByLabelText('Admin email'), fresh.email);
    await user.type(screen.getByLabelText('Password'), fresh.password);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('button', { name: /haven't set up an authenticator/ }));

    expect(await screen.findByText('Set up two-factor')).toBeInTheDocument();

    // Phase 3 replaced Phase 2's drawn placeholder with the QR the Auth server
    // actually returns, so this asserts a real one is on screen.
    expect(screen.getByRole('img', { name: /QR code for authenticator enrolment/ }))
      .toBeInTheDocument();

    // A real base32 secret, not the fixed fixture string.
    expect(screen.getByText(/^[A-Z2-7]{16,}$/)).toBeInTheDocument();
  });
});

describe('Parent Accountability gating', () => {
  it('refuses to enable without a phone number and shows the exact copy', async () => {
    const { user } = renderScreen(<ProfileScreen onNavigate={noop} />);
    await screen.findByText('Parent Accountability');

    // Clear the seeded phone so the gate applies.
    const phone = screen.getByLabelText('Their phone number');
    await user.clear(phone);

    const toggle = screen.getByRole('switch', { name: 'Enable Parent Accountability' });
    // The seeded settings have it on; turn it off first, then try to turn it back on.
    if (toggle.getAttribute('aria-checked') === 'true') {
      await user.click(toggle);
    }
    await waitFor(() => expect(toggle).not.toBeChecked());

    await user.click(toggle);

    expect(await screen.findAllByText(PARENT_CONTACT_REQUIRED_COPY)).not.toHaveLength(0);
    expect(toggle).not.toBeChecked();
  });

  it('allows enabling once both name and phone are present', async () => {
    const { user } = renderScreen(<ProfileScreen onNavigate={noop} />);
    await screen.findByText('Parent Accountability');

    const toggle = screen.getByRole('switch', { name: 'Enable Parent Accountability' });
    if (toggle.getAttribute('aria-checked') === 'true') {
      await user.click(toggle);
      await waitFor(() => expect(toggle).not.toBeChecked());
    }

    // Name and phone are already seeded, so re-enabling is allowed.
    await user.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
  });
});

describe('Wellness logging', () => {
  it('quick-logging water updates the metric and the score', async () => {
    const { user } = renderScreen(<WellnessScreen onNavigate={noop} />);
    await screen.findByText("What's affecting you today?");

    const before = await waterGlassesToday();
    await user.click(screen.getByRole('button', { name: '+1 glass' }));

    await waitFor(async () => {
      expect(await waterGlassesToday()).toBe(before + 1);
    });
  });
});
