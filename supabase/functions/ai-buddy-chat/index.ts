// ---------------------------------------------------------------------------
// ai-buddy-chat (§7.2)
// ---------------------------------------------------------------------------
// The conversational Q&A thread hanging off a review. Appends the student's
// message, asks the provider for a reply in the context of that review, appends
// the reply, and returns it.
// ---------------------------------------------------------------------------
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { z } from '../_shared/deps.ts';
import { PublicError, errorResponse, jsonResponse, newRequestId, parseBody } from '../_shared/http.ts';
import { requireUser, serviceClient } from '../_shared/supabase.ts';
import { generateCompletion, type ChatMessage } from '../_shared/ai.ts';

const BodySchema = z.object({
  review_id: z.string().uuid(),
  // Bounded so a caller cannot push an unbounded prompt (and an unbounded bill)
  // through the provider.
  message: z.string().trim().min(1).max(2000),
});

/** How much of the thread is replayed to the provider. */
const HISTORY_LIMIT = 20;

Deno.serve(async (req: Request) => {
  const requestId = newRequestId();
  try {
    if (req.method !== 'POST') {
      throw new PublicError(405, 'method_not_allowed', 'Use POST.');
    }

    const admin = serviceClient();
    const body = await parseBody(req, BodySchema);
    const caller = await requireUser(req, admin);

    const { data: review } = await admin
      .from('ai_reviews')
      .select('id, user_id, kind, period_start, period_end, content')
      .eq('id', body.review_id)
      .maybeSingle();

    // Same response for "no such review" and "not yours": otherwise this
    // endpoint would confirm whether a given review id exists.
    if (!review || review.user_id !== caller.userId) {
      throw new PublicError(404, 'review_not_found', 'That review could not be found.');
    }

    const { data: history } = await admin
      .from('ai_chat_messages')
      .select('role, content')
      .eq('review_id', review.id)
      .eq('user_id', caller.userId)
      .order('created_at', { ascending: true })
      .limit(HISTORY_LIMIT);

    // The student's message is stored before the provider is called, so a
    // provider outage does not swallow what they typed.
    const { error: userInsertError } = await admin.from('ai_chat_messages').insert({
      user_id: caller.userId,
      review_id: review.id,
      role: 'user',
      content: body.message,
    });
    if (userInsertError) {
      console.error(`[${requestId}] chat insert failed: ${userInsertError.message}`);
      throw new PublicError(500, 'message_not_saved', 'Your message could not be saved.');
    }

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          'You are Buddy, the reflective companion inside Orbit. You are discussing a review you already wrote ' +
          'for this student, quoted below. Answer their questions about it directly and briefly. ' +
          'Stick to what the review and the conversation actually say — do not invent figures. ' +
          'Never build the student a plan; help them think about their own.\n\n' +
          `--- ${review.kind} review, ${review.period_start} to ${review.period_end} ---\n${review.content}`,
      },
      ...(history ?? []).map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
      { role: 'user', content: body.message },
    ];

    const { content } = await generateCompletion(admin, messages, { maxTokens: 500 });

    const { data: reply, error: replyError } = await admin
      .from('ai_chat_messages')
      .insert({ user_id: caller.userId, review_id: review.id, role: 'assistant', content })
      .select()
      .single();

    if (replyError) {
      console.error(`[${requestId}] reply insert failed: ${replyError.message}`);
      throw new PublicError(500, 'reply_not_saved', 'The reply could not be saved.');
    }

    return jsonResponse({ message: reply, request_id: requestId });
  } catch (err) {
    return errorResponse(err, requestId);
  }
});
