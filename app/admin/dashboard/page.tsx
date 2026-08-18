'use client';

import { useRouter } from 'next/navigation';
import { AdminPage } from '@/components/app/AdminPage';
import { AdminDashboardScreen } from '@/components/screens/admin/AdminDashboardScreen';

export default function Page() {
  const router = useRouter();
  return (
    <AdminPage title="Admin dashboard" subtitle="Platform overview">
      <AdminDashboardScreen onNavigate={(path) => router.push(path)} />
    </AdminPage>
  );
}
