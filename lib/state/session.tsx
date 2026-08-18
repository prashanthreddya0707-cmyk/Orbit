'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { Session } from '@/lib/data/auth';
import * as auth from '@/lib/data/auth';
import { db } from '@/lib/data/store';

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
 */
export interface SessionState {
  session: Session | null;
  onboarded: boolean;
  blocked: boolean;
}

interface SessionContextValue extends SessionState {
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (input: { full_name: string; email: string; password: string }) => Promise<void>;
  adminSignIn: (email: string, password: string) => Promise<void>;
  verifyTotp: (code: string) => Promise<void>;
  signOut: () => void;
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
  const [onboarded, setOnboarded] = useState<boolean>(
    initialOnboarded ??
      Boolean(db().profiles.find((p) => p.id === initialSession?.userId)?.onboarded_at),
  );
  const [blocked, setBlocked] = useState(false);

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

  const signOut = useCallback(() => {
    setSessionRaw(null);
    setBlocked(false);
  }, []);

  const markOnboarded = useCallback(() => setOnboarded(true), []);

  const value = useMemo<SessionContextValue>(
    () => ({
      session, onboarded, blocked,
      signIn, signUp, adminSignIn, verifyTotp, signOut, markOnboarded,
      setSession: setSessionRaw,
    }),
    [session, onboarded, blocked, signIn, signUp, adminSignIn, verifyTotp, signOut, markOnboarded],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside a SessionProvider');
  return ctx;
}

/** A ready-made student session, used by the app shell and by tests. */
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
