'use client';

import { useRouter } from 'next/navigation';
import { StudentPage } from '@/components/app/StudentPage';
import { PlannerScreen } from '@/components/screens/user/PlannerScreen';

export default function Page() {
  const router = useRouter();
  return (
    <StudentPage title="Smart Daily Planner" subtitle="Day view · tag and prioritise">
      <PlannerScreen onNavigate={(path) => router.push(path)} />
    </StudentPage>
  );
}
