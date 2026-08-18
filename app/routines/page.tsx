'use client';

import { useRouter } from 'next/navigation';
import { StudentPage } from '@/components/app/StudentPage';
import { RoutinesScreen } from '@/components/screens/user/RoutinesScreen';

export default function Page() {
  const router = useRouter();
  return (
    <StudentPage title="Routine Tracker" subtitle="Templates, streaks and history">
      <RoutinesScreen onNavigate={(path) => router.push(path)} />
    </StudentPage>
  );
}
