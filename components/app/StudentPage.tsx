'use client';

import React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Bell } from 'lucide-react';
import { AppShell } from './AppShell';
import { RouteGuard } from './RouteGuard';
import { IconButton } from '@/components/core/IconButton';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import * as notificationsApi from '@/lib/data/notifications';

/** Wraps every signed-in student screen: guard, shell, unread badge. */
export function StudentPage({
  title, subtitle, children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const unread = useOrbitQuery(qk.unreadCount(), () => notificationsApi.getUnreadCount());

  return (
    <RouteGuard requires="onboarded-student" onRedirect={(path) => router.push(path)}>
      <AppShell
        title={title}
        subtitle={subtitle}
        currentPath={pathname}
        unreadCount={unread.data ?? 0}
        actions={
          <IconButton label="Notifications" onClick={() => router.push('/notifications')}>
            <Bell size={20} />
          </IconButton>
        }
      >
        {children}
      </AppShell>
    </RouteGuard>
  );
}
