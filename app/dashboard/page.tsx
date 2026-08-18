'use client';

import { useRouter } from 'next/navigation';
import { StudentPage } from '@/components/app/StudentPage';
import { DashboardScreen } from '@/components/screens/user/DashboardScreen';

export default function Page() {
  const router = useRouter();
  return (
    <StudentPage title="Progress Dashboard" subtitle="Your Morning Brief and what to do next">
      <DashboardScreen onNavigate={(path) => router.push(path)} />
    </StudentPage>
  );
}
