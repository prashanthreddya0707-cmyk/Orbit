'use client';

import { useRouter } from 'next/navigation';
import { StudentPage } from '@/components/app/StudentPage';
import { WellnessScreen } from '@/components/screens/user/WellnessScreen';

export default function Page() {
  const router = useRouter();
  return (
    <StudentPage title="Wellness Center" subtitle="Sleep · water · exercise · steps">
      <WellnessScreen onNavigate={(path) => router.push(path)} />
    </StudentPage>
  );
}
