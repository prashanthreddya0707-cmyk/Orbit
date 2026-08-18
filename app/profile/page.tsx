'use client';

import { useRouter } from 'next/navigation';
import { StudentPage } from '@/components/app/StudentPage';
import { ProfileScreen } from '@/components/screens/user/ProfileScreen';

export default function Page() {
  const router = useRouter();
  return (
    <StudentPage title="Profile" subtitle="Details, goals and settings">
      <ProfileScreen onNavigate={(path) => router.push(path)} />
    </StudentPage>
  );
}
