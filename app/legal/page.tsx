'use client';

import { useRouter } from 'next/navigation';
import { StudentPage } from '@/components/app/StudentPage';
import { LegalScreen } from '@/components/screens/user/LegalScreen';

export default function Page() {
  const router = useRouter();
  return (
    <StudentPage title="Terms & Privacy" subtitle="View only">
      <LegalScreen onNavigate={(path) => router.push(path)} />
    </StudentPage>
  );
}
