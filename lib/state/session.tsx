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
 * Two fields drive every routing decision, and both mirror something real:
 *
 *  - `aal` is the assurance level Supabase stamps into the JWT. Phase 1's RLS
 *    demands 'aal2' for admin rows, so an admin at 'aal1' is routed to the TOTP
 *    challenge rather than to data the database would refuse them anyway.
 *  - `onboarded` reflects `profiles.onboarded_at`. A null value routes a
 *    logged-in student to guided setup, which is a real rule and not a
 *    cosmetic step order.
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
  signUp: (input: { full_name: string; email: string; password: string }) => Promise<void>;
  adminSignIn: (email: string, password: string) => Promise<void>;
  verifyTotp: (code: string) => Promise<void>;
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
      setOnboarded(false);
    },
    [],
  );

  const adminSignIn = useCallback(async (email: string, password: string) => {
    const next = await auth.adminSignIn(email, password);
    setSessionRaw(next);
    setOnboarded(true);
  }, []);

  const verifyTotp = useCallback(
    async (code: string) => {
      if (!session) throw new Error('Sign in first.');
      const upgraded = await auth.adminVerifyTotp(session, code);
      setSessionRaw(upgraded);
    },
    [session],
  );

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
      signIn, signUp, adminSignIn, verifyTotp, signOut, markOnboarded,
      setSession: setSessionRaw,
    }),
    [session, onboarded, blocked, restoring,
     signIn, signUp, adminSignIn, verifyTotp, signOut, markOnboarded],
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
  aal: 'aal1',
};

/** An admin session that has completed TOTP. */
export const ADMIN_SESSION: Session = {
  userId: '00000000-0000-4000-8000-000000000002',
  email: 'admin.test@orbit.dev',
  role: 'admin',
  aal: 'aal2',
};

/** An admin session that has only completed the password step. */
export const ADMIN_SESSION_AAL1: Session = { ...ADMIN_SESSION, aal: 'aal1' };
