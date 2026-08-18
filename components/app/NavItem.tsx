'use client';

import React from 'react';
import Link from 'next/link';

/**
 * A sidebar nav row. The active pill is the one place coral appears in the
 * shell — the accent is used once or twice per screen, never as chrome.
 */
export interface NavItemProps {
  icon: React.ReactNode;
  label: string;
  href: string;
  active?: boolean;
  badge?: React.ReactNode;
}

export function NavItem({ icon, label, href, active = false, badge }: NavItemProps) {
  const [hover, setHover] = React.useState(false);
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'flex', alignItems: 'center', gap: 14, width: '100%',
        height: 'var(--row-height)', padding: '0 18px',
        borderRadius: 'var(--radius-lg)', textDecoration: 'none',
        background: active ? 'var(--orbit-coral-500)' : hover ? 'rgba(255,255,255,.06)' : 'transparent',
        color: active ? '#fff' : 'var(--text-on-shell-muted)',
        fontFamily: 'var(--font-display)', fontSize: 15,
        fontWeight: active ? 600 : 500,
        transition: 'background var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard)',
      }}
    >
      <span aria-hidden="true" style={{ display: 'flex', width: 20, height: 20, flexShrink: 0 }}>{icon}</span>
      <span style={{ flex: 1 }}>{label}</span>
      {badge}
    </Link>
  );
}
