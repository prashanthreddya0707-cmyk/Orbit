'use client';

import { useRouter } from 'next/navigation';
import { AdminPage } from '@/components/app/AdminPage';
import { AdminUsersScreen } from '@/components/screens/admin/AdminUsersScreen';

export default function Page() {
  const router = useRouter();
  return (
    <AdminPage title="Manage Users" subtitle="Search, block, abuse reports">
      <AdminUsersScreen onNavigate={(path) => router.push(path)} />
    </AdminPage>
  );
}
