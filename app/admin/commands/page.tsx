'use client';

import { useRouter } from 'next/navigation';
import { AdminPage } from '@/components/app/AdminPage';
import { AdminCommandsScreen } from '@/components/screens/admin/AdminCommandsScreen';

export default function Page() {
  const router = useRouter();
  return (
    <AdminPage title="Slash Commands" subtitle="Enable, edit, delete">
      <AdminCommandsScreen onNavigate={(path) => router.push(path)} />
    </AdminPage>
  );
}
