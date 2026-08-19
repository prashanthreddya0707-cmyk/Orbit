'use client';

import React from 'react';
import Link from 'next/link';
import {
  Bell, BookOpenCheck, CalendarCheck, FileText, HeartPulse, LayoutDashboard,
  LogOut, MessageCircle, Repeat, Send, Sparkles, User, Users,
} from 'lucide-react';
import { NavItem } from './NavItem';
import { Badge } from '@/components/core/Badge';
import { IconButton } from '@/components/core/IconButton';
import { Button } from '@/components/core/Button';
import { ConfirmDialog } from '@/components/core/Modal';
import { ScreenStateSwitcher } from '@/lib/state/screen-state';
import { useSession } from '@/lib/state/session';

/**
 * The signed-in shell: 264px fixed sidebar on desktop, bottom nav on mobile.
 *
 * These are two genuinely different layouts rather than one that squeezes — the
 * sidebar is not rendered at all below 900px, and the bottom nav carries a
 * five-item subset chosen for thumb reach, with the rest reachable from the
 * top bar.
 */
export interface NavEntry {
  href: string;
  label: string;
  icon: React.ReactNode;
  badge?: number;
}

export const STUDENT_NAV: NavEntry[] = [
  { href: '/dashboard', label: 'Dashboard', icon: <LayoutDashboard size={20} /> },
  { href: '/planner', label: 'Planner', icon: <CalendarCheck size={20} /> },
  { href: '/routines', label: 'Routines', icon: <Repeat size={20} /> },
  { href: '/wellness', label: 'Wellness', icon: <HeartPulse size={20} /> },
  { href: '/review', label: 'AI Review', icon: <Sparkles size={20} /> },
  { href: '/notifications', label: 'Notifications', icon: <Bell size={20} /> },
  { href: '/telegram', label: 'Telegram', icon: <Send size={20} /> },
  { href: '/profile', label: 'Profile', icon: <User size={20} /> },
  { href: '/legal', label: 'Terms & Privacy', icon: <FileText size={20} /> },
];

export const ADMIN_NAV: NavEntry[] = [
  { href: '/admin/dashboard', label: 'Dashboard', icon: <LayoutDashboard size={20} /> },
  { href: '/admin/analytics', label: 'Analytics', icon: <BookOpenCheck size={20} /> },
  { href: '/admin/realtime', label: 'Real-Time Data', icon: <Sparkles size={20} /> },
  { href: '/admin/insights', label: 'Active Users', icon: <Users size={20} /> },
  { href: '/admin/users', label: 'Manage Users', icon: <User size={20} /> },
  { href: '/admin/keys', label: 'API Keys', icon: <FileText size={20} /> },
  { href: '/admin/commands', label: 'Slash Commands', icon: <MessageCircle size={20} /> },
  { href: '/admin/legal', label: 'Terms & Privacy', icon: <FileText size={20} /> },
];

export interface AppShellProps {
  title: string;
  subtitle?: string;
  nav?: NavEntry[];
  currentPath: string;
  actions?: React.ReactNode;
  unreadCount?: number;
  children: React.ReactNode;
  showStateSwitcher?: boolean;
}

export function AppShell({
  title, subtitle, nav = STUDENT_NAV, currentPath, actions,
  unreadCount = 0, children, showStateSwitcher = true,
}: AppShellProps) {
  const { signOut } = useSession();
  const [confirmLogout, setConfirmLogout] = React.useState(false);

  const withBadges = nav.map((entry) =>
    entry.href === '/notifications' && unreadCount > 0 ? { ...entry, badge: unreadCount } : entry,
  );

  // The bottom nav shows the five most-used destinations; the rest stay
  // reachable from the top bar so nothing becomes unreachable on a phone.
  const mobileNav = withBadges.slice(0, 5);

  return (
    <div className="shell">
      <nav className="shell__sidebar" aria-label="Main navigation">
        <div style={{ padding: '6px 8px 18px' }}>
          <Link href={nav === ADMIN_NAV ? '/admin/dashboard' : '/dashboard'} aria-label="Orbit home">
            <img src="/assets/orbit-logo-full.png" alt="Orbit" style={{ height: 30, objectFit: 'contain' }} />
          </Link>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
          {withBadges.map((entry) => (
            <NavItem
              key={entry.href}
              href={entry.href}
              label={entry.label}
              icon={entry.icon}
              active={currentPath === entry.href}
              badge={entry.badge ? <Badge count={entry.badge} /> : undefined}
            />
          ))}
        </div>
        <div style={{ marginTop: 'auto', paddingTop: 'var(--space-6)' }}>
          <Button
            variant="ghost"
            fullWidth
            iconLeft={<LogOut size={18} />}
            onClick={() => setConfirmLogout(true)}
            style={{ color: 'var(--text-on-shell-muted)', justifyContent: 'flex-start' }}
          >
            Log out
          </Button>
        </div>
      </nav>

      <div className="shell__main">
        <header className="shell__topbar">
          <div>
            <h1 style={{ fontSize: 'var(--text-h2)', lineHeight: 'var(--lh-h2)' }}>{title}</h1>
            {subtitle && <p className="caption" style={{ margin: '2px 0 0' }}>{subtitle}</p>}
          </div>
          <div className="row">
            {actions}
            {/*
              * Log out lives in the sidebar, which is display:none below 900px —
              * so on a phone there was no way to sign out at all. Found by the
              * Playwright mobile journey; jsdom has no layout engine and could
              * not have seen it. Hidden on desktop, where the sidebar button is
              * the one that belongs.
              */}
            <IconButton
              label="Log out"
              className="shell__topbar-logout"
              onClick={() => setConfirmLogout(true)}
            >
              <LogOut size={20} />
            </IconButton>
          </div>
        </header>

        <main className="shell__content" id="main-content">{children}</main>
      </div>

      <nav className="shell__bottomnav" aria-label="Main navigation">
        {mobileNav.map((entry) => (
          <Link
            key={entry.href}
            href={entry.href}
            className="bottomnav__item"
            aria-current={currentPath === entry.href ? 'page' : undefined}
          >
            <span aria-hidden="true" style={{ position: 'relative', display: 'flex' }}>
              {entry.icon}
              {entry.badge ? (
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute', top: -4, right: -8,
                    background: 'var(--orbit-coral-500)', color: '#fff',
                    borderRadius: 'var(--radius-pill)', fontSize: 10,
                    minWidth: 16, height: 16, lineHeight: '16px', textAlign: 'center',
                  }}
                >
                  {entry.badge}
                </span>
              ) : null}
            </span>
            {entry.label}
          </Link>
        ))}
      </nav>

      <ConfirmDialog
        open={confirmLogout}
        onClose={() => setConfirmLogout(false)}
        onConfirm={() => { setConfirmLogout(false); signOut(); }}
        title="Log out of Orbit?"
        description="You'll need to sign in again to see your plan, routines and wellness history."
        confirmLabel="Log out"
      />

      {showStateSwitcher && <ScreenStateSwitcher />}
    </div>
  );
}
