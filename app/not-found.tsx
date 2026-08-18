'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { NotFoundState } from '@/components/app/RouteGuard';

export default function NotFound() {
  const router = useRouter();
  return (
    <div className="authpage">
      <div className="authcard" style={{ maxWidth: 520 }}>
        <NotFoundState onBack={() => router.push('/dashboard')} />
      </div>
    </div>
  );
}
