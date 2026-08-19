'use client';

import { supabase } from '@/lib/supabase/client';

/**
 * Session measurement, the thing that makes the admin "avg session" KPI a
 * measurement rather than the placeholder Phase 2 showed.
 *
 * A row opens when the app becomes visible and closes on unload, on twenty
 * minutes of inactivity, or when the tab is hidden long enough to count as
 * gone. `admin_platform_kpis()` averages only rows with `ended_at` set, so a
 * session that never closes is excluded rather than counted as zero-length —
 * which is why closing it properly matters more than opening it does.
 *
 * The close path uses `sendBeacon` where it can. A `fetch` issued during
 * `pagehide` is routinely cancelled as the document tears down, and a cancelled
 * close is precisely the case that corrupts the average.
 */

const IDLE_MS = 20 * 60 * 1000;

let currentId: string | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let started = false;
// Captured when the row opens: `getSession()` is async and the unload path has
// no opportunity to await anything.
let cachedAccessToken: string | null = null;

async function openSession(): Promise<void> {
  if (currentId) return;

  const { data: auth } = await supabase().auth.getUser();
  if (!auth.user) return;

  const { data: sessionData } = await supabase().auth.getSession();
  cachedAccessToken = sessionData.session?.access_token ?? null;

  const { data, error } = await supabase()
    .from('session_events')
    .insert({ user_id: auth.user.id })
    .select('id')
    .single();

  // A failure here must never break the app — this is telemetry, not a feature.
  if (error || !data) return;
  currentId = data.id as string;
}

async function closeSession(): Promise<void> {
  const id = currentId;
  if (!id) return;
  currentId = null;
  await supabase()
    .from('session_events')
    .update({ ended_at: new Date().toISOString() })
    .eq('id', id);
}

/**
 * The unload path.
 *
 * `sendBeacon` is the usual answer here and is the wrong one: it cannot set an
 * Authorization header, so the request would reach PostgREST as anon, match zero
 * rows under RLS, and close nothing — while appearing to succeed. `fetch` with
 * `keepalive` can carry the header and is likewise allowed to outlive the
 * document, so it is what this uses.
 *
 * Fire-and-forget by necessity: there is no page left to handle a rejection.
 */
function closeSessionOnUnload(): void {
  const id = currentId;
  if (!id) return;
  currentId = null;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const token = cachedAccessToken;
  if (!url || !key || !token) return;

  try {
    void fetch(`${url}/rest/v1/session_events?id=eq.${id}`, {
      method: 'PATCH',
      keepalive: true,
      headers: {
        'content-type': 'application/json',
        apikey: key,
        authorization: `Bearer ${token}`,
        prefer: 'return=minimal',
      },
      body: JSON.stringify({ ended_at: new Date().toISOString() }),
    });
  } catch {
    // Nothing useful to do while the document is going away.
  }
}

function resetIdleTimer(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { void closeSession(); }, IDLE_MS);
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') {
    void openSession();
    resetIdleTimer();
  } else {
    void closeSession();
  }
}

function onActivity(): void {
  if (document.visibilityState !== 'visible') return;
  void openSession();
  resetIdleTimer();
}

/** Starts measuring. Returns a teardown that closes the open row. */
export function startSessionTracking(): () => void {
  if (typeof document === 'undefined' || started) return () => {};
  started = true;

  if (document.visibilityState === 'visible') {
    void openSession();
    resetIdleTimer();
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', closeSessionOnUnload);
  for (const event of ['pointerdown', 'keydown', 'scroll'] as const) {
    window.addEventListener(event, onActivity, { passive: true });
  }

  return () => {
    started = false;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', closeSessionOnUnload);
    for (const event of ['pointerdown', 'keydown', 'scroll'] as const) {
      window.removeEventListener(event, onActivity);
    }
    void closeSession();
  };
}

/** Test hooks — the suite drives the lifecycle directly rather than via events. */
export const __sessionEventsInternals = {
  openSession,
  closeSession,
  currentId: () => currentId,
  reset: () => {
    currentId = null;
    cachedAccessToken = null;
    started = false;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
  },
};
