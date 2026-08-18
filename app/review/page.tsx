'use client';

import { useRouter } from 'next/navigation';
import { StudentPage } from '@/components/app/StudentPage';
import { ReviewScreen } from '@/components/screens/user/ReviewScreen';

export default function Page() {
  const router = useRouter();
  return (
    <StudentPage title="AI Review" subtitle="Daily and weekly feedback">
      <ReviewScreen onNavigate={(path) => router.push(path)} />
    </StudentPage>
  );
}
