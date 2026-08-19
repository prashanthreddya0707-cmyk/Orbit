'use client';

import { useRouter } from 'next/navigation';
import { StudentPage } from '@/components/app/StudentPage';
import { LegalScreen } from '@/components/screens/user/LegalScreen';
import { useSession } from '@/lib/state/session';

/**
 * Terms & Privacy — the one screen that must work signed out.
 *
 * Phase 1's RLS splits `legal_documents` deliberately so `anon` can read the
 * published row: a visitor has to be able to read the Terms *before* they agree
 * to them by signing up. Phase 2 nonetheless wrapped this route in the student
 * guard, which redirected every signed-out visitor to the login screen and made
 * that policy unreachable. Phase 3's E2E run found it.
 *
 * Signed in, it renders inside the app shell like any other screen. Signed out,
 * it renders on its own — same content, no navigation the visitor cannot use.
 */
export default function Page() {
  const router = useRouter();
  const { session, restoring } = useSession();
  const navigate = (path: string) => router.push(path);

  if (restoring) {
    return (
      <div className="state" role="status" aria-busy="true">
        <span className="sr-only">Loading Terms &amp; Privacy…</span>
      </div>
    );
  }

  if (!session) {
    return (
      <main id="main-content" className="authpage">
        <div className="authcard" style={{ maxWidth: 760 }}>
          <LegalScreen onNavigate={navigate} />
        </div>
      </main>
    );
  }

  return (
    <StudentPage title="Terms & Privacy" subtitle="View only">
      <LegalScreen onNavigate={navigate} />
    </StudentPage>
  );
}
