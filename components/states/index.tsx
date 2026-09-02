'use client';

import React from 'react';
import { CheckCircle2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { SCREEN_COPY, screenCopy, type ScreenKey } from './copy';
import { useScreenState } from '@/lib/state/screen-state';

/**
 * The four non-default screen states.
 *
 * Every screen delegates loading / empty / error / success to these, which is
 * what keeps 22 screens × 5 states consistent with the handoff's copy instead
 * of 88 hand-written variations that drift.
 */

export function LoadingState({ label = 'Loading', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="stack">
      <span className="sr-only">{label}…</span>
      <div className="skeleton" style={{ height: 92 }} aria-hidden="true" />
      <div className="grid grid--3" aria-hidden="true">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="skeleton" style={{ height: 126 }} />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton" style={{ height: 56 }} aria-hidden="true" />
      ))}
    </div>
  );
}

export function EmptyState({
  screen, onAction, art = '/assets/illus-stat-bars.png',
}: {
  screen: ScreenKey;
  onAction?: () => void;
  art?: string;
}) {
  const copy = screenCopy(screen);
  return (
    <Card>
      <div className="state">
        <img src={art} alt="" className="state__art" />
        <h2 className="state__title">{copy.emptyTitle}</h2>
        <p className="state__body">{copy.emptyBody}</p>
        {copy.emptyCta && (
          <Button variant="primary" onClick={onAction}>{copy.emptyCta}</Button>
        )}
      </div>
    </Card>
  );
}

export function ErrorState({
  screen, onRetry, detail,
}: {
  screen: ScreenKey;
  onRetry?: () => void;
  detail?: string;
}) {
  const copy = screenCopy(screen);
  return (
    <Card>
      <div className="state" role="alert">
        <TriangleAlert size={48} color="var(--orbit-coral-500)" aria-hidden="true" />
        <h2 className="state__title">{copy.errorTitle}</h2>
        <p className="state__body">{detail ?? copy.errorBody}</p>
        {onRetry && <Button variant="secondary" onClick={onRetry}>Try again</Button>}
      </div>
    </Card>
  );
}

export function SuccessState({
  screen, onAction, title, body, ctaLabel,
}: {
  screen: ScreenKey;
  onAction?: () => void;
  /**
   * Overrides `copy.successTitle`/`successBody`/`successCta` for the real
   * cases these screens have user-specific data or a genuinely different
   * outcome to show — e.g. the signed-in student's own name, or "confirm your
   * email" instead of "you're in" when sign-up didn't establish a session.
   * Left undefined, this renders the static prototype copy exactly as
   * before, which is what the `?state=success` switcher still forces for
   * QA/testing with no real signed-in user behind it.
   */
  title?: string;
  body?: string;
  ctaLabel?: string;
}) {
  const copy = screenCopy(screen);
  const cta = ctaLabel ?? copy.successCta;
  return (
    <Card>
      <div className="state" role="status">
        <CheckCircle2 size={48} color="var(--data-exercise)" aria-hidden="true" />
        <h2 className="state__title">{title ?? copy.successTitle}</h2>
        <p className="state__body">{body ?? copy.successBody}</p>
        {cta && (
          <Button variant="primary" onClick={onAction}>{cta}</Button>
        )}
      </div>
    </Card>
  );
}

/**
 * Wraps a screen's default content and swaps in the forced state.
 *
 * `isEmpty` lets a screen declare its own emptiness (no tasks today, no search
 * results) so the empty state appears for real reasons as well as for the
 * switcher.
 */
export function ScreenStates({
  screen,
  loading,
  error,
  isEmpty = false,
  onRetry,
  onEmptyAction,
  onSuccessAction,
  loadingLabel,
  children,
}: {
  screen: ScreenKey;
  loading?: boolean;
  error?: Error | null;
  isEmpty?: boolean;
  onRetry?: () => void;
  onEmptyAction?: () => void;
  onSuccessAction?: () => void;
  loadingLabel?: string;
  children: React.ReactNode;
}) {
  const { state } = useScreenState();

  if (state === 'success') return <SuccessState screen={screen} onAction={onSuccessAction} />;
  if (state === 'loading' || loading) return <LoadingState label={loadingLabel} />;
  if (state === 'error' || error) return <ErrorState screen={screen} onRetry={onRetry} />;
  if (state === 'empty' || isEmpty) return <EmptyState screen={screen} onAction={onEmptyAction} />;

  return <>{children}</>;
}

export { SCREEN_COPY };
export type { ScreenKey };
