'use client';

import { useRouter } from 'next/navigation';
import { AdminLoginScreen } from '@/components/screens/admin/AdminLoginScreen';

export default function AdminLoginPage() {
  const router = useRouter();
  return <AdminLoginScreen onSuccess={() => router.push('/admin/dashboard')} />;
}
