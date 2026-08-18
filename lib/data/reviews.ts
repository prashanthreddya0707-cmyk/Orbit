import type { AiChatMessagesRow, AiReviewKind, AiReviewsRow } from '@/lib/types/database';
import { db, notifyChanged, nowISO } from './store';
import { fixtureId, FIXTURE_USER_ID } from './ids';
import { resolveFixture } from './latency';

/**
 * AI Review and the Buddy Q&A thread.
 *
 * PHASE 3 MAP
 *   getReview       -> supabase.from('ai_reviews').select('*').eq('kind', kind).order('period_start', {ascending:false}).limit(1)
 *   generateReview  -> supabase.functions.invoke('generate-ai-review', { body: { kind } })
 *   listChat        -> supabase.from('ai_chat_messages').select('*').eq('review_id', id).order('created_at')
 *   sendChatMessage -> supabase.functions.invoke('ai-buddy-chat', { body: { review_id, message } })
 *
 * The scripted replies below stand in for the Edge Function. Phase 3 deletes
 * BUDDY_REPLIES entirely; nothing else about the surface changes.
 */

export async function getReview(kind: AiReviewKind): Promise<AiReviewsRow | null> {
  const row = db().ai_reviews.find((r) => r.kind === kind) ?? null;
  return resolveFixture(row, null);
}

export async function listChat(reviewId: string): Promise<AiChatMessagesRow[]> {
  const rows = db()
    .ai_chat_messages.filter((m) => m.review_id === reviewId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  return resolveFixture(rows, []);
}

/**
 * Scripted Buddy answers, keyed by intent. Taken from the design prototype so
 * the surface reads the way the handoff intends rather than with placeholder text.
 */
const BUDDY_REPLIES: { match: string[]; reply: string }[] = [
  {
    match: ['why', 'low', 'score', 'reason'],
    reply:
      'Your score is 83, and the points you are missing come almost entirely from one place.\n\n' +
      'Sleep: 6.5 hrs against an 8 hr goal, so 20 of a possible 25 points.\n' +
      'Water: 6 glasses of 8, so 19 of 25.\n' +
      'Exercise: 25 min against 30, so 21 of 25.\n' +
      'Steps: 7,200 of 8,000, so 23 of 25.\n\n' +
      'Nothing is badly off. Sleep is the single biggest gap, and it is the one that also shows up in your task pattern — both times the DBMS assignment slipped, it was after 6 PM on a short-sleep day.',
  },
  {
    match: ['improve', 'better', 'fix', 'raise', 'how can i'],
    reply:
      'Three changes, smallest effort first.\n\n' +
      '1. Move the DBMS assignment to 10:00 AM. Your completion rate before noon this week is 89%; after 6 PM it is 41%.\n' +
      '2. Set an 11:15 PM wind-down reminder. Closing 1.5 hrs of the sleep gap is worth about 4 points a day on its own.\n' +
      '3. Log the evening walk right after dinner rather than at the end of the night — the misses all happened when it drifted past 9 PM.\n\n' +
      'Do the first one tomorrow and leave the rest for next week if that is easier.',
  },
  {
    match: ['first', 'priorit', 'most important', 'one thing', 'start with'],
    reply:
      'One thing: move the DBMS assignment to 10:00 AM tomorrow.\n\n' +
      'It is your highest-priority open task, it is due today and it has now slipped twice — both times in the evening. Rescheduling it costs you nothing and it is the change most likely to actually happen.\n\n' +
      'Sleep is the bigger long-run problem, but it is a habit change and it will not happen tonight with an open assignment. Fix the assignment first, then the bedtime.',
  },
  {
    match: ['sleep', 'tired', 'bed', 'rest'],
    reply:
      'It is the metric costing you the most, yes — but it is not alarming.\n\n' +
      '6.5 hrs is 1.5 short of your goal. What makes it worth attention is the correlation: on your three shortest-sleep nights this week you completed 41% of afternoon and evening tasks. On the longer nights, 89%.\n\n' +
      'So it is less a wellness number and more the input to everything else on this page.',
  },
  {
    match: ['well', 'good', 'right', 'positive', 'working'],
    reply:
      'The morning workout held, which takes your streak to 12 days — that is your most reliable habit by a wide margin.\n\n' +
      'Everything you scheduled in the morning got done. Your morning block is working exactly as designed.\n\n' +
      'A wellness score of 83 is a good day, not a perfect one, and that is a more sustainable place to be.',
  },
  {
    match: ['simple', 'simpler', 'plain', 'understand', 'confus'],
    reply:
      'Short version: you did well today.\n\n' +
      'You finished 2 of 6 things so far. The workout happened, the lecture happened. The DBMS assignment has not.\n\n' +
      'You slept 6.5 hours instead of 8. That is the main reason your score is not higher, and probably the reason the evening stuff slips.\n\n' +
      'So: sleep earlier, and put hard work in the morning.',
  },
];

const FALLBACK =
  'I can only answer from your own data — your plan, your routines, and your sleep, water, exercise and steps entries. Ask me why a number looks the way it does, what to change, or what to do first, and I will work from that.';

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
  const store = db();
  const userRow: AiChatMessagesRow = {
    id: fixtureId('chat'), user_id: FIXTURE_USER_ID, review_id: reviewId,
    role: 'user', content: message, created_at: nowISO(),
  };
  store.ai_chat_messages.push(userRow);

  const lower = message.toLowerCase();
  const hit = BUDDY_REPLIES.find((r) => r.match.some((m) => lower.includes(m)));
  const assistantRow: AiChatMessagesRow = {
    id: fixtureId('chat'), user_id: FIXTURE_USER_ID, review_id: reviewId,
    role: 'assistant', content: hit ? hit.reply : FALLBACK, created_at: nowISO(),
  };
  store.ai_chat_messages.push(assistantRow);

  notifyChanged();
  return resolveFixture({ user: userRow, assistant: assistantRow });
}
