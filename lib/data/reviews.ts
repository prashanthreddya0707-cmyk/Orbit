import type { AiChatMessagesRow, AiReviewKind, AiReviewsRow } from '@/lib/types/database';
import { DataError, supabase, unwrap, unwrapMaybe } from '@/lib/supabase/client';

/**
 * AI Review and the Buddy Q&A thread.
 *
 * Both writes go through Edge Functions rather than the table, because the
 * provider key must never reach the browser and the row has to be written by the
 * same code that called the provider. `ai_chat_messages` and `ai_reviews` are
 * read directly — RLS scopes both to their owner.
 *
 * There is no scripted-reply fallback. If the provider is unconfigured the
 * function answers 503 `ai_unavailable`, and the screen says so; inventing a
 * reply locally would make an outage look like a working feature.
 */

export async function getReview(kind: AiReviewKind): Promise<AiReviewsRow | null> {
  return unwrapMaybe<AiReviewsRow>(
    await supabase()
      .from('ai_reviews')
      .select('*')
      .eq('kind', kind)
      .order('period_start', { ascending: false })
      .limit(1)
      .maybeSingle(),
    'That review',
  );
}

export async function listChat(reviewId: string): Promise<AiChatMessagesRow[]> {
  return unwrap<AiChatMessagesRow[]>(
    await supabase()
      .from('ai_chat_messages')
      .select('*')
      .eq('review_id', reviewId)
      .order('created_at', { ascending: true }),
    'That conversation',
  );
}

/** Copy for the one failure the user is most likely to meet. */
export const AI_UNAVAILABLE_COPY =
  'The AI service is not available right now. Your data is safe — try again in a few minutes.';

/**
 * `functions.invoke` rejects with a FunctionsHttpError whose body has to be read
 * off the attached response; the message alone is just "Edge Function returned a
 * non-2xx status code". Pulling the real code out is what lets the screen tell
 * "not configured" apart from "something broke".
 */
async function invokeError(error: unknown): Promise<DataError> {
  const context = (error as { context?: Response }).context;
  if (context && typeof context.json === 'function') {
    try {
      // The shape the functions actually return, from _shared/http.ts:
      //   { error: { code, message }, request_id }
      const body = (await context.json()) as {
        error?: { code?: string; message?: string };
      };
      const code = body?.error?.code ?? null;

      if (code === 'ai_unavailable') {
        return new DataError(AI_UNAVAILABLE_COPY, 'ai_unavailable');
      }
      if (body?.error?.message) return new DataError(body.error.message, code);
    } catch {
      // Non-JSON body — fall through to the generic message below.
    }
  }
  return new DataError((error as Error).message ?? 'That request could not be completed.');
}

export async function generateReview(kind: AiReviewKind): Promise<AiReviewsRow> {
  const { data, error } = await supabase().functions.invoke('generate-ai-review', {
    body: { kind },
  });
  if (error) throw await invokeError(error);
  if (!data?.review) throw new DataError('The review could not be generated.');
  return data.review as AiReviewsRow;
}

export const BUDDY_SUGGESTIONS = [
  'Why is my score low?',
  'How can I improve this?',
  'What should I change first?',
  'What went well?',
];

export async function sendChatMessage(
  reviewId: string,
  message: string,
): Promise<{ user: AiChatMessagesRow; assistant: AiChatMessagesRow }> {
  const { data, error } = await supabase().functions.invoke('ai-buddy-chat', {
    body: { review_id: reviewId, message },
  });
  if (error) throw await invokeError(error);
  if (!data?.message) throw new DataError('That message could not be sent.');

  const assistant = data.message as AiChatMessagesRow;

  // The function stores the student's message before it calls the provider —
  // deliberately, so an outage does not lose what they typed — but returns only
  // the reply. Reading the stored row back keeps this function's return shape
  // unchanged from Phase 2 while still making both halves the real database
  // rows rather than one real row and one reconstructed from the input.
  const user = await unwrapMaybe<AiChatMessagesRow>(
    await supabase()
      .from('ai_chat_messages')
      .select('*')
      .eq('review_id', reviewId)
      .eq('role', 'user')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    'That message',
  );

  return {
    user: user ?? {
      // Only reachable if RLS hid the row we just wrote, which would itself be a
      // bug; rendering the message the student typed beats rendering nothing.
      id: `pending-${assistant.id}`,
      user_id: assistant.user_id,
      review_id: reviewId,
      role: 'user',
      content: message,
      created_at: assistant.created_at,
    },
    assistant,
  };
}
