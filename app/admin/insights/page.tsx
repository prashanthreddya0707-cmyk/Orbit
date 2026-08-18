'use client';

import { useRouter } from 'next/navigation';
import { AdminPage } from '@/components/app/AdminPage';
import { AdminInsightsScreen } from '@/components/screens/admin/AdminInsightsScreen';

export default function Page() {
  const router = useRouter();
  return (
    <AdminPage title="Active Users & Insights" subtitle="Registered vs active">
      <AdminInsightsScreen onNavigate={(path) => router.push(path)} />
    </AdminPage>
  );
}
