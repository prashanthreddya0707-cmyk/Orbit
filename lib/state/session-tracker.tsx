'use client';

import { useEffect } from 'react';
import { useSession } from './session';
import { startSessionTracking } from './session-events';

/**
 * Runs session measurement for as long as somebody is signed in.
 *
 * Mounted inside SessionProvider rather than started from it, so the effect's
 * teardown closes the open `session_events` row on sign-out as well as on
 * unmount — a signed-out session that stayed open would be excluded from the
 * average entirely and quietly shrink the sample.
 */
export function SessionTracker() {
  const { session } = useSession();

  useEffect(() => {
    if (!session) return undefined;
    return startSessionTracking();
  }, [session]);

  return null;
}
