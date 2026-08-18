'use client';

import { useRouter } from 'next/navigation';
import { LandingScreen } from '@/components/screens/user/LandingScreen';

export default function LandingPage() {
  const router = useRouter();
  return <LandingScreen onSignUp={() => router.push('/signup')} onLogin={() => router.push('/login')} />;
}
