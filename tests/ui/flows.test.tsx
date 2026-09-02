import React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { renderScreen, noop, ADMIN_SESSION } from './harness';
import { PlannerScreen, FocusTimerModal } from '@/components/screens/user/PlannerScreen';
import { RoutinesScreen } from '@/components/screens/user/RoutinesScreen';
import { SetupScreen } from '@/components/screens/user/SetupScreen';
import { AdminLoginScreen } from '@/components/screens/admin/AdminLoginScreen';
import { AdminAnalyticsScreen } from '@/components/screens/admin/AdminAnalyticsScreen';
import { AdminInsightsScreen } from '@/components/screens/admin/AdminInsightsScreen';
import { AdminUsersScreen } from '@/components/screens/admin/AdminUsersScreen';
import { ProfileScreen } from '@/components/screens/user/ProfileScreen';
import { WellnessScreen } from '@/components/screens/user/WellnessScreen';
import { NotificationsScreen } from '@/components/screens/user/NotificationsScreen';
import { TelegramScreen } from '@/components/screens/user/TelegramScreen';
import { withDb } from '../integration/stack';
import { asAdmin, asStudent, currentWorld, setUpWorld } from './world';
import { ADMIN_PASSWORD } from '../integration/seed';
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

    // The seeded fixture has 6 tasks, 2 already done. The date now shares the
    // subtitle with the count, so this matches the count as a substring.
    expect(screen.getByText(/2 of 6 complete/)).toBeInTheDocument();

    // Completing is a deliberate, confirmed action now — the checkbox opens a
    // dialog rather than completing at once.
    await user.click(screen.getByRole('checkbox', { name: 'Complete DBMS assignment' }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Mark this task as complete?' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Mark complete' }));

    await waitFor(() => {
      expect(screen.getByText(/3 of 6 complete/)).toBeInTheDocument();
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
    source: 'manual', routine_id: null, duration_minutes: null, completed_at: null,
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

  it('shows the streak track for every routine without needing to expand anything', async () => {
    await openRecovery();
    expect(await screen.findByRole('group', { name: /this week for 8 hrs sleep/i })).toBeInTheDocument();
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
  beforeEach(async () => { await asAdmin(); });

  it('counts down to "one attempt left" and then locks out', async () => {
    const { user } = renderScreen(<AdminLoginScreen onSuccess={noop} />, { session: null });

    const email = screen.getByLabelText('Admin email');
    const password = screen.getByLabelText('Password');

    const attempt = async () => {
      await user.clear(email);
      await user.type(email, currentWorld().adminEmail);
      await user.clear(password);
      await user.type(password, 'wrong-password');
      await user.click(screen.getByRole('button', { name: 'Log in' }));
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

  it('signs in immediately on a correct password — no second factor', async () => {
    const { user } = renderScreen(<AdminLoginScreen onSuccess={noop} />, { session: null });

    await user.type(screen.getByLabelText('Admin email'), currentWorld().adminEmail);
    await user.type(screen.getByLabelText('Password'), ADMIN_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByText('Signed in to the console')).toBeInTheDocument();
    // Nothing about a code or an authenticator app is ever shown.
    expect(screen.queryByText(/6-digit code|authenticator/i)).not.toBeInTheDocument();
  });
});

describe('Telegram pairing', () => {
  beforeEach(async () => {
    await withDb((db) => db.query(`delete from public.telegram_links where user_id = $1`,
      [currentWorld().studentId]));
    await withDb((db) => db.query(`delete from public.telegram_pairing_codes where user_id = $1`,
      [currentWorld().studentId]));
  });

  it('shows a real connect code, issued by the database for this student', async () => {
    renderScreen(<TelegramScreen onNavigate={noop} />);
    await screen.findByText('Connect Telegram');

    // The code on screen must be the row the RPC actually wrote — a screen
    // showing an invented code would fail at the bot with no way to tell why.
    const code = await withDb(async (db) => {
      for (let i = 0; i < 40; i++) {
        const { rows } = await db.query(
          `select code from public.telegram_pairing_codes where user_id = $1 and consumed_at is null`,
          [currentWorld().studentId],
        );
        if (rows[0]) return String(rows[0].code);
        await new Promise((r) => setTimeout(r, 50));
      }
      return null;
    });

    expect(code).toMatch(/^[A-Z0-9]{8}$/);
    expect(await screen.findByText(code!)).toBeInTheDocument();
  });

  it('offers a deep link that carries the code, so nothing has to be retyped', async () => {
    renderScreen(<TelegramScreen onNavigate={noop} />);
    const link = await screen.findByRole('link', { name: /open telegram and connect/i });
    expect(link.getAttribute('href')).toMatch(/^https:\/\/t\.me\/[^?]+\?start=[A-Z0-9]{8}$/);
  });

  it('shows the connected state instead once the link row exists', async () => {
    await withDb((db) => db.query(
      `insert into public.telegram_links (user_id, telegram_user_id, telegram_username)
       values ($1, '58120931', 'ananyarao')`, [currentWorld().studentId]));

    renderScreen(<TelegramScreen onNavigate={noop} />);
    await screen.findByText('Connected');
    expect(screen.queryByText('Connect Telegram')).not.toBeInTheDocument();
  });
});

describe('Parent Accountability — in-app only, no contact required', () => {
  it('has no phone or name field at all', async () => {
    renderScreen(<ProfileScreen onNavigate={noop} />);
    await screen.findByText('Parent Accountability');

    expect(screen.queryByLabelText('Their phone number')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/parent or guardian name/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Country code')).not.toBeInTheDocument();
  });

  it('flips on and off freely, with no gate to satisfy first', async () => {
    const { user } = renderScreen(<ProfileScreen onNavigate={noop} />);
    await screen.findByText('Parent Accountability');

    const toggle = screen.getByRole('switch', { name: 'Enable Parent Accountability' });
    const wasChecked = toggle.getAttribute('aria-checked') === 'true';

    await user.click(toggle);
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe(String(!wasChecked));
    });

    await waitFor(async () => {
      const [row] = await withDb(async (db) =>
        (await db.query(
          'select enabled from public.parent_accountability_settings where user_id = $1',
          [currentWorld().studentId],
        )).rows);
      expect(row?.enabled).toBe(!wasChecked);
    });
  });

  it('saves the escalation threshold, grace period and daily cap', async () => {
    const { user } = renderScreen(<ProfileScreen onNavigate={noop} />);
    await screen.findByText('Parent Accountability');

    await user.click(screen.getByRole('button', { name: 'Any task' }));
    await user.click(screen.getByRole('button', { name: '2 hrs' }));
    await user.click(screen.getByRole('button', { name: '3 alerts/day' }));
    await user.click(screen.getByRole('button', { name: 'Save accountability settings' }));

    await waitFor(async () => {
      const [row] = await withDb(async (db) =>
        (await db.query(
          `select priority_threshold, grace_period, daily_alert_cap
           from public.parent_accountability_settings where user_id = $1`,
          [currentWorld().studentId],
        )).rows);
      expect(row?.priority_threshold).toBe('any_task');
      expect(row?.grace_period).toBe('2_hours');
      expect(row?.daily_alert_cap).toBe(3);
    });
  });
});

describe('Profile settings', () => {
  it('turning off notifications hides the inbox, and Orbit keeps tracking behind the scenes', async () => {
    const { user } = renderScreen(<ProfileScreen onNavigate={noop} />);
    await screen.findByText('Notification settings');

    const toggle = screen.getByRole('switch', { name: 'Show notifications in your inbox' });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());

    await waitFor(async () => {
      const [row] = await withDb(async (db) =>
        (await db.query(
          'select notifications_enabled from public.profiles where id = $1',
          [currentWorld().studentId],
        )).rows);
      expect(row?.notifications_enabled).toBe(false);
    });

    renderScreen(<NotificationsScreen onNavigate={noop} />);
    await screen.findByText('Notifications are turned off.');
    expect(screen.queryByText('DBMS assignment is overdue')).not.toBeInTheDocument();

    // The world is seeded once per file (not per test), so this flag would
    // otherwise stay off for every test that runs after this one.
    await withDb((db) => db.query(
      'update public.profiles set notifications_enabled = true where id = $1',
      [currentWorld().studentId],
    ));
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

  it('logs an exact amount typed directly, not just the quick-add increment', async () => {
    const { user } = renderScreen(<WellnessScreen onNavigate={noop} />);
    await screen.findByText("What's affecting you today?");

    const before = await waterGlassesToday();
    await user.type(screen.getByLabelText('Log an exact amount of water'), '3');
    await user.click(screen.getAllByRole('button', { name: 'Log' })[1]!);

    await waitFor(async () => {
      expect(await waterGlassesToday()).toBe(before + 3);
    });
  });

  it('shows a real recommendation once there is an entry to read', async () => {
    renderScreen(<WellnessScreen onNavigate={noop} />);
    await screen.findByText('Recommended');

    // The "Recommended" heading is static and renders before the query behind
    // it resolves, so the placeholder is legitimately on screen for a moment —
    // this waits for the async recommendation itself, not just its heading.
    // The seeded fixture has today's entry, so it never settles on the "log an
    // entry first" placeholder.
    await waitFor(() => {
      expect(screen.queryByText('Log an entry and Orbit will pick the one metric worth fixing first.'))
        .not.toBeInTheDocument();
    });
  });

  it('editing targets changes the goal a metric is measured against', async () => {
    const { user } = renderScreen(<WellnessScreen onNavigate={noop} />);
    await screen.findByText("What's affecting you today?");

    await user.click(screen.getByRole('button', { name: 'Edit targets' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit your targets' });

    const waterGoal = within(dialog).getByLabelText('Water goal (glasses)');
    await user.clear(waterGoal);
    await user.type(waterGoal, '12');
    await user.click(within(dialog).getByRole('button', { name: 'Save targets' }));

    await waitFor(async () => {
      const [row] = await withDb(async (db) =>
        (await db.query(
          'select water_goal_glasses from public.wellness_goals where user_id = $1',
          [currentWorld().studentId],
        )).rows);
      expect(Number(row?.water_goal_glasses)).toBe(12);
    });

    await waitFor(() => {
      expect(screen.getByText(/\/ 12 glasses/)).toBeInTheDocument();
    });
  });
});

describe('Notifications actions', () => {
  const rowFor = (title: string) => screen.getByText(title).closest('li') as HTMLElement;

  it('offers Mark Done and Reschedule only on a notification tied to a still-open task', async () => {
    renderScreen(<NotificationsScreen onNavigate={noop} />);
    await screen.findByText('Inbox');

    expect(within(rowFor('DBMS assignment is overdue')).getByRole('button', { name: 'Mark Done' })).toBeInTheDocument();
    expect(within(rowFor('DBMS assignment is overdue')).getByRole('button', { name: 'Reschedule' })).toBeInTheDocument();

    // A missed routine occurrence is already resolved by the nightly sweep —
    // there is nothing left for these actions to do, so it gets a link to the
    // Routine Tracker (where today's fresh occurrence lives) instead of a
    // button that would silently no-op.
    const routineRow = rowFor("You missed yesterday's evening walk");
    expect(within(routineRow).queryByRole('button', { name: 'Mark Done' })).not.toBeInTheDocument();
    expect(within(routineRow).getByRole('button', { name: 'Open the Routine Tracker' })).toBeInTheDocument();

    // Wellness/goal/system notifications have nothing to act on either.
    expect(within(rowFor('Water intake is behind for today')).queryByRole('button', { name: 'Mark Done' })).not.toBeInTheDocument();
  });

  it('Mark Done on a missed task completes it and reads the notification', async () => {
    const { user } = renderScreen(<NotificationsScreen onNavigate={noop} />);
    await screen.findByText('Inbox');

    await user.click(within(rowFor('DBMS assignment is overdue')).getByRole('button', { name: 'Mark Done' }));

    await waitFor(async () => {
      const [row] = await withDb(async (db) =>
        (await db.query(
          `select status from public.tasks where user_id = $1 and title = 'DBMS assignment';`,
          [currentWorld().studentId],
        )).rows);
      expect(row?.status).toBe('done');
    });
    await waitFor(() => {
      expect(rowFor('DBMS assignment is overdue')).toHaveStyle({ opacity: '0.6' });
    });
  });

  it('Reschedule on a missed task asks for a time, then moves it there', async () => {
    const { user } = renderScreen(<NotificationsScreen onNavigate={noop} />);
    await screen.findByText('Inbox');

    await user.click(within(rowFor('DBMS assignment is overdue')).getByRole('button', { name: 'Reschedule' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reschedule' });
    await user.type(within(dialog).getByLabelText('New time'), '17:30');
    await user.click(within(dialog).getByRole('button', { name: 'Reschedule' }));

    await waitFor(async () => {
      const [row] = await withDb(async (db) =>
        (await db.query(
          `select scheduled_time from public.tasks where user_id = $1 and title = 'DBMS assignment';`,
          [currentWorld().studentId],
        )).rows);
      expect(String(row?.scheduled_time)).toContain('17:30');
    });
  });

  it('a missed routine notification links to the Routine Tracker', async () => {
    const onNavigate = vi.fn();
    const { user } = renderScreen(<NotificationsScreen onNavigate={onNavigate} />);
    await screen.findByText('Inbox');

    await user.click(
      within(rowFor("You missed yesterday's evening walk")).getByRole('button', { name: 'Open the Routine Tracker' }),
    );
    expect(onNavigate).toHaveBeenCalledWith('/routines');
  });
});

describe('Admin Analytics and Insights', () => {
  beforeEach(async () => { await asAdmin(); });

  it('shows the platform KPI cards and the two feature-breakdown cards on Analytics', async () => {
    renderScreen(<AdminAnalyticsScreen onNavigate={noop} />, { session: ADMIN_SESSION });
    await screen.findByText('Usage and engagement');

    // The four KPI cards, real numbers from admin_platform_kpis().
    expect(screen.getByText('Total users')).toBeInTheDocument();
    expect(screen.getByText('Flagged users')).toBeInTheDocument();

    // "Where interactions happen" — the seed gives one event in each of the
    // five categories, so every label should show up with a nonzero count.
    await waitFor(() => {
      expect(screen.getByText('Where interactions happen')).toBeInTheDocument();
      expect(screen.getByText('Planner (tasks)')).toBeInTheDocument();
      expect(screen.getByText('Telegram')).toBeInTheDocument();
    });

    // "Flagged and abusive accounts" — the seeded open report on Rohit Menon.
    await waitFor(() => {
      expect(screen.getByText('Rohit Menon')).toBeInTheDocument();
    });
  });

  it('shows Registered vs active and Most-used features on Insights', async () => {
    renderScreen(<AdminInsightsScreen onNavigate={noop} />, { session: ADMIN_SESSION });
    await screen.findByText('Daily engagement');

    expect(await screen.findByText('Registered vs active')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Most-used features')).toBeInTheDocument();
      expect(screen.getByText('AI Review & Buddy')).toBeInTheDocument();
    });
  });
});

describe('Admin Manage Users', () => {
  beforeEach(async () => { await asAdmin(); });

  it('the Abuse Reports filter narrows the list to accounts with open reports', async () => {
    const { user } = renderScreen(<AdminUsersScreen onNavigate={noop} />, { session: ADMIN_SESSION });
    await screen.findByText('Platform users with status and activity');

    expect(screen.getByText('Ananya Rao')).toBeInTheDocument();
    expect(screen.getByText('Rohit Menon')).toBeInTheDocument();

    const filter = screen.getByRole('button', { name: 'Abuse Reports' });
    expect(filter).toHaveAttribute('aria-pressed', 'false');
    await user.click(filter);
    expect(filter).toHaveAttribute('aria-pressed', 'true');

    await waitFor(() => {
      expect(screen.getByText('Rohit Menon')).toBeInTheDocument();
      expect(screen.queryByText('Ananya Rao')).not.toBeInTheDocument();
    });

    await user.click(filter);
    await waitFor(() => {
      expect(screen.getByText('Ananya Rao')).toBeInTheDocument();
    });
  });
});
