'use client';

import { useRouter } from 'next/navigation';
import { RouteGuard } from '@/components/app/RouteGuard';
import { SetupScreen } from '@/components/screens/user/SetupScreen';

export default function SetupPage() {
  const router = useRouter();
  return (
    <RouteGuard requires="student" onRedirect={(path) => router.push(path)}>
      <SetupScreen onFinish={() => router.push('/telegram')} />
    </RouteGuard>
  );
}
