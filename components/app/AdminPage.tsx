'use client';

import React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AppShell, ADMIN_NAV } from './AppShell';
import { RouteGuard } from './RouteGuard';

/** Wraps every admin screen: the admin-role guard plus the admin shell. */
export function AdminPage({
  title, subtitle, children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();

  return (
    <RouteGuard requires="admin" onRedirect={(path) => router.push(path)}>
      <AppShell title={title} subtitle={subtitle} nav={ADMIN_NAV} currentPath={pathname}>
        {children}
      </AppShell>
    </RouteGuard>
  );
}
