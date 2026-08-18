'use client';

import { useRouter } from 'next/navigation';
import { LoginScreen } from '@/components/screens/user/LoginScreen';

export default function LoginPage() {
  const router = useRouter();
  return <LoginScreen onSuccess={() => router.push('/dashboard')} onSignUp={() => router.push('/signup')} />;
}
