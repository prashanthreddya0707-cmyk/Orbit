'use client';

import { useRouter } from 'next/navigation';
import { AdminPage } from '@/components/app/AdminPage';
import { AdminLegalScreen } from '@/components/screens/admin/AdminLegalScreen';

export default function Page() {
  const router = useRouter();
  return (
    <AdminPage title="Terms &amp; Privacy" subtitle="Edit and publish">
      <AdminLegalScreen onNavigate={(path) => router.push(path)} />
    </AdminPage>
  );
}
