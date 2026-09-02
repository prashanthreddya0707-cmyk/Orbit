'use client';

import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Session } from '@/lib/data/auth';
import * as auth from '@/lib/data/auth';
import { supabase } from '@/lib/supabase/client';

/**
 * The signed-in session.
 *
 * `onboarded` reflects `profiles.onboarded_at`. A null value routes a
 * logged-in student to guided setup, which is a real rule and not a cosmetic
 * step order.
 *
 * The admin flow is email + password only — no second factor — so a signed-in
 * admin session is simply that: signed in. `is_admin_session()` on the
 * database side no longer checks anything beyond the account's role.
 *
 * Phase 3 replaces the in-memory placeholder with the real Supabase session.
 * `@supabase/ssr` keeps the tokens in cookies, so `restoring` covers the moment
 * on boot before that cookie has been read — without it every hard reload would
 * flash the login screen before landing back where the user was.
 */
export interface SessionState {
  session: Session | null;
  onboarded: boolean;
  blocked: boolean;
  /** True until the persisted session has been read on boot. */
  restoring: boolean;
}

interface SessionContextValue extends SessionState {
  signIn: (email: string, password: string) => Promise<void>;
  /** Resolves true when the account is signed in immediately, false when email confirmation is required first. */
  signUp: (input: { full_name: string; email: string; password: string }) => Promise<boolean>;
  adminSignIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  markOnboarded: () => void;
  setSession: (session: Session | null) => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({
  children,
  initialSession = null,
  initialOnboarded,
}: {
  children: React.ReactNode;
  initialSession?: Session | null;
  initialOnboarded?: boolean;
}) {
  const [session, setSessionRaw] = useState<Session | null>(initialSession);
  const [onboarded, setOnboarded] = useState<boolean>(initialOnboarded ?? false);
  const [blocked, setBlocked] = useState(false);
  // Tests and stories can hand in a session directly; only a real boot restores.
  const [restoring, setRestoring] = useState(initialSession === null);
  const queryClient = useQueryClient();

  // Restore on boot, then follow Supabase's own auth events. TOKEN_REFRESHED
  // fires on a rotation and must NOT be treated as a new sign-in — re-reading
  // the profile on every refresh would put a request on a 55-minute timer for
  // no reason. SIGNED_OUT can arrive from another tab, which is exactly why
  // this listens rather than only setting state at the call sites.
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const restored = await auth.getSession();
        if (cancelled) return;
        if (restored) {
          const profile = await auth.getProfileForSession(restored.userId);
          if (cancelled) return;
          if (profile?.is_blocked) {
            await auth.signOut();
            setBlocked(true);
          } else {
            setSessionRaw(restored);
            setOnboarded(Boolean(profile?.onboarded_at));
          }
        }
      } finally {
        if (!cancelled) setRestoring(false);
      }
    })();

    const { data: sub } = supabase().auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setSessionRaw(null);
        // Another user must never inherit the previous one's cached rows.
        queryClient.clear();
      }
    });

    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, [queryClient]);

  const signIn = useCallback(async (email: string, password: string) => {
    setBlocked(false);
    try {
      const next = await auth.signIn(email, password);
      const profile = await auth.getProfileForSession(next.userId);
      setSessionRaw(next);
      setOnboarded(Boolean(profile?.onboarded_at));
    } catch (err) {
      if (err instanceof auth.BlockedAccountError) {
        // The real flow authenticates and is then refused, so the UI shows a
        // dedicated blocked state rather than a generic credential error.
        setBlocked(true);
        setSessionRaw(null);
      }
      throw err;
    }
  }, []);

  const signUp = useCallback(
    async (input: { full_name: string; email: string; password: string }) => {
      const next = await auth.signUp(input);
      setSessionRaw(next);
      if (next) setOnboarded(false);
      return next !== null;
    },
    [],
  );

  const adminSignIn = useCallback(async (email: string, password: string) => {
    const next = await auth.adminSignIn(email, password);
    setSessionRaw(next);
    setOnboarded(true);
  }, []);

  const signOut = useCallback(async () => {
    await auth.signOut();
    setSessionRaw(null);
    setBlocked(false);
    queryClient.clear();
  }, [queryClient]);

  const markOnboarded = useCallback(() => setOnboarded(true), []);

  const value = useMemo<SessionContextValue>(
    () => ({
      session, onboarded, blocked, restoring,
      signIn, signUp, adminSignIn, signOut, markOnboarded,
      setSession: setSessionRaw,
    }),
    [session, onboarded, blocked, restoring,
     signIn, signUp, adminSignIn, signOut, markOnboarded],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside a SessionProvider');
  return ctx;
}

/**
 * Ready-made session *shapes* for tests and route-guard checks. These are not
 * credentials and grant nothing: a real screen only ever sees a session minted
 * by Supabase Auth, and RLS answers to that JWT rather than to this object.
 */
export const STUDENT_SESSION: Session = {
  userId: '00000000-0000-4000-8000-000000000001',
  email: 'ananya.rao@vitstudent.ac.in',
  role: 'student',
};

export const ADMIN_SESSION: Session = {
  userId: '00000000-0000-4000-8000-000000000002',
  email: 'admin.test@orbit.dev',
  role: 'admin',
};
