'use client';

import { useRouter } from 'next/navigation';
import { AdminPage } from '@/components/app/AdminPage';
import { AdminAnalyticsScreen } from '@/components/screens/admin/AdminAnalyticsScreen';

export default function Page() {
  const router = useRouter();
  return (
    <AdminPage title="Analytics" subtitle="Users, interactions and flags">
      <AdminAnalyticsScreen onNavigate={(path) => router.push(path)} />
    </AdminPage>
  );
}
