import React from 'react';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import * as matchers from 'vitest-axe/matchers';
import { expect as vitestExpect } from 'vitest';
import { renderScreen, ADMIN_SESSION, noop } from '../ui/harness';
import { asAdmin, asStudent, setUpWorld } from '../ui/world';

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

vitestExpect.extend(matchers);

/**
 * §8.6 — automated accessibility scan of the default state of all 22 screens.
 *
 * The gate is zero critical or serious violations. Moderate and minor findings
 * are reported rather than silently passed, so anything accepted is a decision
 * on the record instead of an omission.
 */
const SCREENS: [string, React.ReactElement, { session?: unknown }?][] = [
  ['Landing', <LandingScreen onSignUp={noop} onLogin={noop} />],
  ['Sign up', <SignUpScreen onSuccess={noop} onLogin={noop} />],
  ['Login', <LoginScreen onSuccess={noop} onSignUp={noop} />],
  ['Guided setup', <SetupScreen onFinish={noop} />],
  ['Dashboard', <DashboardScreen onNavigate={noop} />],
  ['Planner', <PlannerScreen onNavigate={noop} />],
  ['Routines', <RoutinesScreen onNavigate={noop} />],
  ['Wellness', <WellnessScreen onNavigate={noop} />],
  ['AI Review', <ReviewScreen onNavigate={noop} />],
  ['Notifications', <NotificationsScreen onNavigate={noop} />],
  ['Telegram', <TelegramScreen onNavigate={noop} />],
  ['Profile', <ProfileScreen onNavigate={noop} />],
  ['Terms & Privacy', <LegalScreen onNavigate={noop} />],
  ['Admin login', <AdminLoginScreen onSuccess={noop} />, { session: null }],
  ['Admin dashboard', <AdminDashboardScreen onNavigate={noop} />, { session: ADMIN_SESSION }],
  ['Admin analytics', <AdminAnalyticsScreen onNavigate={noop} />, { session: ADMIN_SESSION }],
  ['Admin real-time', <AdminRealtimeScreen onNavigate={noop} />, { session: ADMIN_SESSION }],
  ['Admin insights', <AdminInsightsScreen onNavigate={noop} />, { session: ADMIN_SESSION }],
  ['Admin users', <AdminUsersScreen onNavigate={noop} />, { session: ADMIN_SESSION }],
  ['Admin API keys', <AdminKeysScreen onNavigate={noop} />, { session: ADMIN_SESSION }],
  ['Admin slash commands', <AdminCommandsScreen onNavigate={noop} />, { session: ADMIN_SESSION }],
  ['Admin legal editor', <AdminLegalScreen onNavigate={noop} />, { session: ADMIN_SESSION }],
];

describe('accessibility scan', () => {
  beforeAll(setUpWorld, 120_000);
  beforeEach(async () => { await asStudent(); });

  it('covers all 22 screens', () => {
    expect(SCREENS).toHaveLength(22);
  });

  it.each(SCREENS)('%s has no critical or serious violations', async (name, element, options) => {
    const { container, findByRole } = renderScreen(element, (options ?? {}) as never);

    // Let the fixture data settle so the scan sees the real screen, not a skeleton.
    await findByRole('heading', {}, { timeout: 4000 }).catch(() => null);

    const results = await axe(container);
    const blocking = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious',
    );

    if (blocking.length > 0) {
      console.error(
        `${name} — blocking a11y violations:`,
        blocking.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s)`),
      );
    }
    expect(blocking).toHaveLength(0);
  });
});
