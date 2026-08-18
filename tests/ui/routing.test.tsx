import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderScreen, ADMIN_SESSION, ADMIN_SESSION_AAL1, STUDENT_SESSION } from './harness';
import { NotFoundResource, NotFoundState, RouteGuard } from '@/components/app/RouteGuard';

/**
 * §8.5 — protected routes.
 *
 * Each rule mirrors what Phase 1's RLS will actually enforce, so the tests are
 * checking that the UI never implies access the database would refuse.
 */
const Protected = () => <div>Protected content</div>;

describe('RouteGuard', () => {
  it('sends an unauthenticated visitor to login', async () => {
    const onRedirect = vi.fn();
    renderScreen(
      <RouteGuard requires="student" onRedirect={onRedirect}><Protected /></RouteGuard>,
      { session: null },
    );
    await waitFor(() => expect(onRedirect).toHaveBeenCalledWith('/login'));
    expect(screen.queryByText('Protected content')).not.toBeInTheDocument();
  });

  it('sends an authenticated but unonboarded student to guided setup', async () => {
    const onRedirect = vi.fn();
    renderScreen(
      <RouteGuard requires="onboarded-student" onRedirect={onRedirect}><Protected /></RouteGuard>,
      { session: STUDENT_SESSION, onboarded: false },
    );
    await waitFor(() => expect(onRedirect).toHaveBeenCalledWith('/setup'));
    expect(screen.queryByText('Protected content')).not.toBeInTheDocument();
  });

  it('lets an onboarded student through', async () => {
    const onRedirect = vi.fn();
    renderScreen(
      <RouteGuard requires="onboarded-student" onRedirect={onRedirect}><Protected /></RouteGuard>,
      { session: STUDENT_SESSION, onboarded: true },
    );
    expect(screen.getByText('Protected content')).toBeInTheDocument();
    expect(onRedirect).not.toHaveBeenCalled();
  });

  it('does not send an unonboarded student to setup from the setup route itself', async () => {
    const onRedirect = vi.fn();
    renderScreen(
      <RouteGuard requires="student" onRedirect={onRedirect}><Protected /></RouteGuard>,
      { session: STUDENT_SESSION, onboarded: false },
    );
    expect(screen.getByText('Protected content')).toBeInTheDocument();
    expect(onRedirect).not.toHaveBeenCalled();
  });

  // The database gives a student nothing from the admin tables, so the UI says
  // so plainly rather than pretending the area exists for them.
  it('denies a student on an admin route', async () => {
    const onRedirect = vi.fn();
    renderScreen(
      <RouteGuard requires="admin" onRedirect={onRedirect}><Protected /></RouteGuard>,
      { session: STUDENT_SESSION },
    );
    expect(await screen.findByText("You don't have access to this area")).toBeInTheDocument();
    expect(screen.queryByText('Protected content')).not.toBeInTheDocument();
  });

  // is_admin_session() requires aal2; an aal1 admin would read zero rows.
  it('routes an aal1 admin to the two-factor challenge, not the data', async () => {
    const onRedirect = vi.fn();
    renderScreen(
      <RouteGuard requires="admin" onRedirect={onRedirect}><Protected /></RouteGuard>,
      { session: ADMIN_SESSION_AAL1 },
    );
    expect(await screen.findByText('Two-factor verification required')).toBeInTheDocument();
    expect(screen.queryByText('Protected content')).not.toBeInTheDocument();
  });

  it('lets an aal2 admin through', () => {
    const onRedirect = vi.fn();
    renderScreen(
      <RouteGuard requires="admin" onRedirect={onRedirect}><Protected /></RouteGuard>,
      { session: ADMIN_SESSION },
    );
    expect(screen.getByText('Protected content')).toBeInTheDocument();
  });

  it('lets anyone through a public route', () => {
    const onRedirect = vi.fn();
    renderScreen(
      <RouteGuard requires="public" onRedirect={onRedirect}><Protected /></RouteGuard>,
      { session: null },
    );
    expect(screen.getByText('Protected content')).toBeInTheDocument();
    expect(onRedirect).not.toHaveBeenCalled();
  });

  it('offers a way back from the permission-denied state', async () => {
    const onRedirect = vi.fn();
    const { user } = renderScreen(
      <RouteGuard requires="admin" onRedirect={onRedirect}><Protected /></RouteGuard>,
      { session: STUDENT_SESSION },
    );
    await user.click(await screen.findByRole('button', { name: 'Back to your dashboard' }));
    expect(onRedirect).toHaveBeenCalledWith('/dashboard');
  });
});

describe('Not found', () => {
  it('renders the 404 state with a way back', async () => {
    const onBack = vi.fn();
    const { user } = renderScreen(<NotFoundState onBack={onBack} />);
    expect(screen.getByText("That page doesn't exist")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to your dashboard' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('renders a not-found state for a deleted resource deep-link', () => {
    renderScreen(<NotFoundResource label="Task" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Task not found');
  });
});
