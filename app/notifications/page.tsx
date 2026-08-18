'use client';

import { useRouter } from 'next/navigation';
import { StudentPage } from '@/components/app/StudentPage';
import { NotificationsScreen } from '@/components/screens/user/NotificationsScreen';

export default function Page() {
  const router = useRouter();
  return (
    <StudentPage title="Notifications" subtitle="Inbox and reminders">
      <NotificationsScreen onNavigate={(path) => router.push(path)} />
    </StudentPage>
  );
}
