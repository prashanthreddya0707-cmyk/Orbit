'use client';

import { useRouter } from 'next/navigation';
import { AdminPage } from '@/components/app/AdminPage';
import { AdminRealtimeScreen } from '@/components/screens/admin/AdminRealtimeScreen';

export default function Page() {
  const router = useRouter();
  return (
    <AdminPage title="Real-Time Data" subtitle="Live activity across the platform">
      <AdminRealtimeScreen onNavigate={(path) => router.push(path)} />
    </AdminPage>
  );
}
