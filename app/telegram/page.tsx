'use client';

import { useRouter } from 'next/navigation';
import { StudentPage } from '@/components/app/StudentPage';
import { TelegramScreen } from '@/components/screens/user/TelegramScreen';

export default function Page() {
  const router = useRouter();
  return (
    <StudentPage title="Connect to Telegram" subtitle="Optional companion">
      <TelegramScreen onNavigate={(path) => router.push(path)} />
    </StudentPage>
  );
}
