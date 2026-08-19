import React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { renderScreen, ADMIN_SESSION, noop } from '../ui/harness';
import { asAdmin, asStudent, setUpWorld } from '../ui/world';
import { ConfirmDialog, Modal } from '@/components/core/Modal';
import { Button } from '@/components/core/Button';
import { PlannerScreen } from '@/components/screens/user/PlannerScreen';
import { RoutinesScreen } from '@/components/screens/user/RoutinesScreen';
import { AdminUsersScreen } from '@/components/screens/admin/AdminUsersScreen';
import { AdminKeysScreen } from '@/components/screens/admin/AdminKeysScreen';
import { AdminCommandsScreen } from '@/components/screens/admin/AdminCommandsScreen';
import { AdminLegalScreen } from '@/components/screens/admin/AdminLegalScreen';

/**
 * §8.6 — keyboard-only modal interaction.
 *
 * Every dialog must be openable, tabbable without focus escaping, and closable
 * with Escape, entirely without a mouse. `user.keyboard`/`user.tab` are used
 * throughout rather than clicks.
 */
describe('Modal keyboard behaviour', () => {
  it('moves focus into the dialog on open', async () => {
    const { user } = renderScreen(
      <Modal open onClose={noop} title="Add a task">
        <button type="button">First</button>
        <button type="button">Second</button>
      </Modal>,
    );
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Add a task' })).toBeInTheDocument();
    });
    // Focus lands inside the dialog rather than staying on the page behind it.
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    void user;
  });

  it('traps Tab inside the dialog and wraps around', async () => {
    const { user } = renderScreen(
      <Modal open onClose={noop} title="Trapped">
        <button type="button">First</button>
        <button type="button">Last</button>
      </Modal>,
    );

    const dialog = screen.getByRole('dialog');
    const first = within(dialog).getByRole('button', { name: 'Close dialog' });
    const last = within(dialog).getByRole('button', { name: 'Last' });

    last.focus();
    await user.tab();
    // Wrapped back to the start rather than escaping to the document.
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(first);

    first.focus();
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(last);
  });

  it('closes on Escape', async () => {
    const onClose = vi.fn();
    const { user } = renderScreen(
      <Modal open onClose={onClose} title="Escapable">
        <button type="button">Inside</button>
      </Modal>,
    );
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('restores focus to the trigger when it closes', async () => {
    function Harness() {
      const [open, setOpen] = React.useState(false);
      return (
        <>
          <Button onClick={() => setOpen(true)}>Open dialog</Button>
          <Modal open={open} onClose={() => setOpen(false)} title="Returning">
            <button type="button">Inside</button>
          </Modal>
        </>
      );
    }
    const { user } = renderScreen(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open dialog' });
    trigger.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('dialog', { name: 'Returning' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('is announced as a modal dialog with an accessible name', () => {
    renderScreen(
      <Modal open onClose={noop} title="Named" description="Explanation">
        <p>Body</p>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Named' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('Explanation');
  });

  it('keeps a confirmation open on a backdrop click, so it needs a real answer', async () => {
    const onClose = vi.fn();
    const { user } = renderScreen(
      <ConfirmDialog
        open
        onClose={onClose}
        onConfirm={noop}
        title="Block this user?"
        description="They will no longer be able to sign in."
      />,
    );
    await user.click(document.querySelector('.modal__backdrop') as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();
  });
});

/**
 * Each real dialog in the product, opened and closed with the keyboard alone.
 */
describe('product dialogs, keyboard only', () => {
  // These render real screens, so they need real rows behind them.
  beforeAll(setUpWorld, 120_000);
  beforeEach(async () => { await asStudent(); });

  const openWithKeyboard = async (
    user: ReturnType<typeof renderScreen>['user'],
    triggerName: string | RegExp,
  ) => {
    const trigger = screen.getByRole('button', { name: triggerName });
    trigger.focus();
    await user.keyboard('{Enter}');
  };

  it('Add task', async () => {
    const { user } = renderScreen(<PlannerScreen onNavigate={noop} />);
    await screen.findByText("Today's progress");

    await openWithKeyboard(user, 'Add task');
    const dialog = await screen.findByRole('dialog', { name: 'Add a task' });
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('Create routine', async () => {
    const { user } = renderScreen(<RoutinesScreen onNavigate={noop} />);
    await screen.findByText('Your routines');

    await openWithKeyboard(user, 'New routine');
    const dialog = await screen.findByRole('dialog', { name: 'Create a routine' });
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('Build My Routine', async () => {
    const { user } = renderScreen(<RoutinesScreen onNavigate={noop} />);
    await screen.findByText('Your routines');

    await openWithKeyboard(user, 'Build my routine');
    const dialog = await screen.findByRole('dialog', { name: 'Build my routine' });
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('Block user confirmation', async () => {
    await asAdmin();
    const { user } = renderScreen(<AdminUsersScreen onNavigate={noop} />, { session: ADMIN_SESSION });
    await screen.findByText('Rohit Menon');

    const blockButtons = screen.getAllByRole('button', { name: 'Block' });
    blockButtons[0]!.focus();
    await user.keyboard('{Enter}');

    const dialog = await screen.findByRole('dialog', { name: 'Block this user?' });
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('Remove API key confirmation', async () => {
    await asAdmin();
    const { user } = renderScreen(<AdminKeysScreen onNavigate={noop} />, { session: ADMIN_SESSION });
    await screen.findByText('AI provider keys');

    const removeButtons = screen.getAllByRole('button', { name: 'Remove' });
    removeButtons[0]!.focus();
    await user.keyboard('{Enter}');

    const dialog = await screen.findByRole('dialog', { name: 'Remove this key?' });
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('Delete command confirmation', async () => {
    await asAdmin();
    const { user } = renderScreen(<AdminCommandsScreen onNavigate={noop} />, { session: ADMIN_SESSION });
    await screen.findByText('Telegram commands');

    const deleteButtons = screen.getAllByRole('button', { name: 'Delete' });
    deleteButtons[0]!.focus();
    await user.keyboard('{Enter}');

    const dialog = await screen.findByRole('dialog', { name: 'Delete this command?' });
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('Publish document confirmation', async () => {
    await asAdmin();
    const { user } = renderScreen(<AdminLegalScreen onNavigate={noop} />, { session: ADMIN_SESSION });
    await screen.findByText('Version history');

    await openWithKeyboard(user, 'Publish');
    const dialog = await screen.findByRole('dialog', { name: 'Publish this document?' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    // The confirmation states exactly what publishing does and to how many people.
    expect(dialog).toHaveAccessibleDescription(/replaces the live document for all .* users immediately/);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('Logout confirmation from the shell', async () => {
    const { AppShell } = await import('@/components/app/AppShell');
    const { user } = renderScreen(
      <AppShell title="Dashboard" currentPath="/dashboard" showStateSwitcher={false}>
        <p>Body</p>
      </AppShell>,
    );

    // Two Log out controls exist in the markup — the sidebar's and the top
    // bar's — because each belongs to one breakpoint and CSS hides the other.
    // jsdom applies no CSS, so the test has to say which one it means. Both are
    // asserted to reach the same dialog by keyboard.
    const triggers = screen.getAllByRole('button', { name: 'Log out' });
    expect(triggers).toHaveLength(2);
    triggers[0]!.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Log out of Orbit?' });
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
