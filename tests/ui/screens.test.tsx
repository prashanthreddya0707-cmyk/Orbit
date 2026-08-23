import React from 'react';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderScreen, ADMIN_SESSION, noop } from './harness';
import { asAdmin, asStudent, setUpWorld } from './world';
import { SCREEN_COPY, type ScreenKey } from '@/components/states/copy';
import type { ScreenState } from '@/lib/state/screen-state';
import type { Session } from '@/lib/data/auth';

import { LandingScreen } from '@/components/screens/user/LandingScreen';
import { SignUpScreen } from '@/components/screens/user/SignUpScreen';
import { LoginScreen } from '@/components/screens/user/LoginScreen';
import { SetupScreen } from '@/components/screens/user/SetupScreen';
import { DashboardScreen } from '@/components/screens/user/DashboardScreen';
import { PlannerScreen } from '@/components/screens/user/PlannerScreen';
import { RoutinesScreen } from '@/components/screens/user/RoutinesScreen';
import { WellnessScreen } from '@/components/screens/user/WellnessScreen';
import { ReviewScreen } from '@/components/screens/user/ReviewScreen';
import { NotificationsScreen } from '@/components/screens/user/NotificationsScreen';
import { TelegramScreen } from '@/components/screens/user/TelegramScreen';
import { ProfileScreen } from '@/components/screens/user/ProfileScreen';
import { LegalScreen } from '@/components/screens/user/LegalScreen';

import { AdminLoginScreen } from '@/components/screens/admin/AdminLoginScreen';
import { AdminDashboardScreen } from '@/components/screens/admin/AdminDashboardScreen';
import { AdminAnalyticsScreen } from '@/components/screens/admin/AdminAnalyticsScreen';
import { AdminRealtimeScreen } from '@/components/screens/admin/AdminRealtimeScreen';
import { AdminInsightsScreen } from '@/components/screens/admin/AdminInsightsScreen';
import { AdminUsersScreen } from '@/components/screens/admin/AdminUsersScreen';
import { AdminKeysScreen } from '@/components/screens/admin/AdminKeysScreen';
import { AdminCommandsScreen } from '@/components/screens/admin/AdminCommandsScreen';
import { AdminLegalScreen } from '@/components/screens/admin/AdminLegalScreen';

/**
 * §8.3 — all 22 screens in all five states.
 *
 * Each screen is rendered through the same ScreenStateProvider a human uses via
 * the dev switcher, and the assertion is on the state-appropriate content: the
 * handoff's own empty/error/success copy where the screen defines it, a busy
 * status for loading, and a distinctive default marker otherwise.
 */
type ScreenCase = {
  key: ScreenKey;
  name: string;
  element: React.ReactElement;
  /** Text that only appears in the default state. */
  defaultMarker: RegExp;
  session?: Session | null;
};

const SCREENS: ScreenCase[] = [
  { key: 'landing', name: 'Landing', element: <LandingScreen onSignUp={noop} onLogin={noop} />, defaultMarker: /Plan\. Focus\. Grow\./ },
  { key: 'signup', name: 'Sign up', element: <SignUpScreen onSuccess={noop} onLogin={noop} />, defaultMarker: /Create your account/ },
  { key: 'login', name: 'Login', element: <LoginScreen onSuccess={noop} onSignUp={noop} />, defaultMarker: /Welcome back/ },
  { key: 'setup', name: 'Guided setup', element: <SetupScreen onFinish={noop} />, defaultMarker: /Your college/ },
  { key: 'dashboard', name: 'Dashboard', element: <DashboardScreen onNavigate={noop} />, defaultMarker: /Morning Brief/ },
  { key: 'planner', name: 'Planner', element: <PlannerScreen onNavigate={noop} />, defaultMarker: /Today's progress/ },
  { key: 'routines', name: 'Routines', element: <RoutinesScreen onNavigate={noop} />, defaultMarker: /Your routines/ },
  { key: 'wellness', name: 'Wellness', element: <WellnessScreen onNavigate={noop} />, defaultMarker: /What's affecting you today\?/ },
  { key: 'review', name: 'AI Review', element: <ReviewScreen onNavigate={noop} />, defaultMarker: /Ask Buddy/ },
  { key: 'notifications', name: 'Notifications', element: <NotificationsScreen onNavigate={noop} />, defaultMarker: /Inbox/ },
  { key: 'telegram', name: 'Telegram', element: <TelegramScreen onNavigate={noop} />, defaultMarker: /Connect Telegram/ },
  { key: 'profile', name: 'Profile', element: <ProfileScreen onNavigate={noop} />, defaultMarker: /Parent Accountability/ },
  { key: 'legal', name: 'Terms & Privacy', element: <LegalScreen onNavigate={noop} />, defaultMarker: /Terms of Service/ },

  { key: 'adminLogin', name: 'Admin login', element: <AdminLoginScreen onSuccess={noop} />, defaultMarker: /Super Admin console/, session: null },
  { key: 'adminDashboard', name: 'Admin dashboard', element: <AdminDashboardScreen onNavigate={noop} />, defaultMarker: /Needs attention/, session: ADMIN_SESSION },
  { key: 'adminAnalytics', name: 'Admin analytics', element: <AdminAnalyticsScreen onNavigate={noop} />, defaultMarker: /Usage and engagement/, session: ADMIN_SESSION },
  { key: 'adminRealtime', name: 'Admin real-time', element: <AdminRealtimeScreen onNavigate={noop} />, defaultMarker: /Live task updates/, session: ADMIN_SESSION },
  { key: 'adminInsights', name: 'Admin insights', element: <AdminInsightsScreen onNavigate={noop} />, defaultMarker: /Daily engagement/, session: ADMIN_SESSION },
  { key: 'adminUsers', name: 'Admin users', element: <AdminUsersScreen onNavigate={noop} />, defaultMarker: /Platform users with status and activity/, session: ADMIN_SESSION },
  { key: 'adminKeys', name: 'Admin API keys', element: <AdminKeysScreen onNavigate={noop} />, defaultMarker: /AI provider keys/, session: ADMIN_SESSION },
  { key: 'adminCommands', name: 'Admin slash commands', element: <AdminCommandsScreen onNavigate={noop} />, defaultMarker: /Telegram commands/, session: ADMIN_SESSION },
  { key: 'adminLegal', name: 'Admin legal editor', element: <AdminLegalScreen onNavigate={noop} />, defaultMarker: /Version history/, session: ADMIN_SESSION },
];

beforeAll(setUpWorld, 120_000);

/**
 * Each screen renders against the real stack. Admin screens need a signed-in
 * admin session or their queries are refused, which is the behaviour rather
 * than a test convenience — see the RLS suites.
 */
beforeEach(async () => {
  await asStudent();
});

it('covers every one of the 22 screens', () => {
  expect(SCREENS).toHaveLength(22);
});

describe.each(SCREENS)('$name', ({ key, element, defaultMarker, session }) => {
  const options = (state: ScreenState) =>
    session === undefined ? { state } : { state, session };

  beforeEach(async () => {
    if (session === ADMIN_SESSION) await asAdmin();
  });

  it('renders its default state', async () => {
    renderScreen(element, options('default'));
    await waitFor(() => {
      expect(screen.getAllByText(defaultMarker).length).toBeGreaterThan(0);
    });
  });

  it('renders a busy loading state', async () => {
    renderScreen(element, options('loading'));
    await waitFor(() => {
      const busy = screen.getAllByRole('status', { busy: true });
      expect(busy.length).toBeGreaterThan(0);
    });
  });

  it('renders its empty state with the handoff copy', async () => {
    renderScreen(element, options('empty'));
    const copy = SCREEN_COPY[key] as { emptyTitle?: string };
    await waitFor(() => {
      if (copy.emptyTitle) {
        expect(screen.getByText(copy.emptyTitle)).toBeInTheDocument();
      } else {
        // Screens with no empty state defined (auth and marketing surfaces)
        // must still render rather than blanking.
        expect(document.body.textContent?.length ?? 0).toBeGreaterThan(0);
      }
    });
  });

  it('renders its error state with the handoff copy', async () => {
    renderScreen(element, options('error'));
    const copy = SCREEN_COPY[key] as { errorTitle?: string };
    await waitFor(() => {
      if (copy.errorTitle) {
        expect(screen.getByText(copy.errorTitle)).toBeInTheDocument();
      }
      expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    });
  });

  it('renders its success state with the handoff copy', async () => {
    renderScreen(element, options('success'));
    const copy = SCREEN_COPY[key] as { successTitle?: string };
    await waitFor(() => {
      if (copy.successTitle) {
        expect(screen.getByText(copy.successTitle)).toBeInTheDocument();
      } else {
        expect(document.body.textContent?.length ?? 0).toBeGreaterThan(0);
      }
    });
  });
});
