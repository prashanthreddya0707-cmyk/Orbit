'use client';

import { useRouter } from 'next/navigation';
import { SignUpScreen } from '@/components/screens/user/SignUpScreen';

export default function SignUpPage() {
  const router = useRouter();
  return <SignUpScreen onSuccess={() => router.push('/setup')} onLogin={() => router.push('/login')} />;
}
