'use client';

import { useRouter } from 'next/navigation';
import { AdminPage } from '@/components/app/AdminPage';
import { AdminKeysScreen } from '@/components/screens/admin/AdminKeysScreen';

export default function Page() {
  const router = useRouter();
  return (
    <AdminPage title="AI API Keys" subtitle="Add, rotate, remove">
      <AdminKeysScreen onNavigate={(path) => router.push(path)} />
    </AdminPage>
  );
}
