'use client';

import { useCallback } from 'react';
import { DataError } from '@/lib/supabase/client';
import { useToast } from './toast';

/**
 * Wraps a mutation handler so a refused write is shown to the user.
 *
 * This exists because of a real failure the Phase 3 RLS suite caught: a screen
 * that awaited a data-layer call without catching produced an unhandled promise
 * rejection when RLS refused the write. The row correctly did not change, and
 * the user correctly saw no success message — but they also saw nothing at all,
 * and the only trace was a console error. "Silently does nothing" is the failure
 * mode RLS denials are most likely to produce, so it needs a deliberate answer
 * rather than an unhandled rejection.
 *
 * `DataError` and its subclasses already carry copy written for a person, so
 * those are shown as-is. Anything else gets a generic sentence, because an
 * unexpected error's message is not written for a user and may say more about
 * the system than it should.
 */
const FALLBACK = 'That did not go through. Check your connection and try again.';

export function useAction(): <T>(
  run: () => Promise<T>,
  options?: { onError?: (error: Error) => void },
) => Promise<T | undefined> {
  const { showToast } = useToast();

  return useCallback(
    async <T,>(run: () => Promise<T>, options?: { onError?: (error: Error) => void }) => {
      try {
        return await run();
      } catch (caught) {
        const error = caught instanceof Error ? caught : new Error(String(caught));
        if (options?.onError) {
          options.onError(error);
        } else {
          showToast(error instanceof DataError ? error.message : FALLBACK, 'error');
        }
        return undefined;
      }
    },
    [showToast],
  );
}
