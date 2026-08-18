import { describe, expect, it } from 'vitest';
import { z } from 'zod';

// §10.4 — Edge Function input validation and error shaping.
//
// These reproduce the Zod schemas and the error-shaping contract the deployed
// functions use. The functions themselves are Deno modules importing
// jsr:@supabase/supabase-js, which will not load under Node; what is asserted
// here is the validation behaviour and, importantly, that a rejection never
// carries internal detail.

const GenerateReviewBody = z.object({
  kind: z.enum(['daily', 'weekly']),
  period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  user_id: z.string().uuid().optional(),
});

const BuddyChatBody = z.object({
  review_id: z.string().uuid(),
  message: z.string().trim().min(1).max(2000),
});

const SendParentAlertBody = z.object({ alert_id: z.string().uuid() });

const TelegramUpdate = z.object({
  message: z.object({
    chat: z.object({ id: z.union([z.number(), z.string()]) }),
    from: z.object({ id: z.union([z.number(), z.string()]), username: z.string().optional() }),
    text: z.string().optional(),
  }).passthrough().optional(),
}).passthrough();

/** Mirrors parseBody()'s failure path in supabase/functions/_shared/http.ts. */
function safeErrorMessage(error: z.ZodError): string {
  const fields = error.issues.map((i) => i.path.join('.') || '(root)');
  return `Invalid or missing fields: ${[...new Set(fields)].join(', ')}.`;
}

describe('generate-ai-review input', () => {
  it('accepts a minimal valid body', () => {
    expect(GenerateReviewBody.safeParse({ kind: 'daily' }).success).toBe(true);
  });

  it('rejects a missing kind', () => {
    expect(GenerateReviewBody.safeParse({}).success).toBe(false);
  });

  it('rejects an unknown kind rather than defaulting to one', () => {
    expect(GenerateReviewBody.safeParse({ kind: 'monthly' }).success).toBe(false);
  });

  it('rejects a malformed date', () => {
    expect(GenerateReviewBody.safeParse({ kind: 'daily', period_start: '05-01-2026' }).success).toBe(false);
  });

  it('rejects a non-uuid user_id', () => {
    expect(GenerateReviewBody.safeParse({ kind: 'daily', user_id: 'me' }).success).toBe(false);
  });
});

describe('ai-buddy-chat input', () => {
  it('accepts a valid message', () => {
    const parsed = BuddyChatBody.safeParse({
      review_id: '11111111-1111-4111-8111-111111111111',
      message: '  why did my streak reset?  ',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.message).toBe('why did my streak reset?');
  });

  it('rejects an empty or whitespace-only message', () => {
    for (const message of ['', '   ']) {
      expect(BuddyChatBody.safeParse({
        review_id: '11111111-1111-4111-8111-111111111111', message,
      }).success).toBe(false);
    }
  });

  // Bounded so a caller cannot push an unbounded prompt, and an unbounded
  // bill, through the provider.
  it('rejects a message over the 2000-character bound', () => {
    expect(BuddyChatBody.safeParse({
      review_id: '11111111-1111-4111-8111-111111111111',
      message: 'x'.repeat(2001),
    }).success).toBe(false);
  });

  it('rejects a non-uuid review id', () => {
    expect(BuddyChatBody.safeParse({ review_id: 'latest', message: 'hi' }).success).toBe(false);
  });
});

describe('send-parent-alert input', () => {
  it('requires a uuid alert id', () => {
    expect(SendParentAlertBody.safeParse({ alert_id: '11111111-1111-4111-8111-111111111111' }).success).toBe(true);
    expect(SendParentAlertBody.safeParse({ alert_id: 1 }).success).toBe(false);
    expect(SendParentAlertBody.safeParse({}).success).toBe(false);
  });
});

describe('telegram-webhook envelope', () => {
  it('accepts a real message update', () => {
    expect(TelegramUpdate.safeParse({
      update_id: 1,
      message: { message_id: 9, chat: { id: 42 }, from: { id: 7, username: 'sam' }, text: '/today' },
    }).success).toBe(true);
  });

  it('accepts an update with no message, which the handler then ignores', () => {
    expect(TelegramUpdate.safeParse({ update_id: 2, edited_message: {} }).success).toBe(true);
  });

  it('tolerates the many fields Telegram sends that we do not model', () => {
    expect(TelegramUpdate.safeParse({
      update_id: 3,
      message: {
        chat: { id: 42, type: 'private', first_name: 'Sam' },
        from: { id: 7, is_bot: false, language_code: 'en' },
        text: '/help', entities: [{ type: 'bot_command', offset: 0, length: 5 }],
      },
    }).success).toBe(true);
  });

  it('rejects an update whose message is missing the sender', () => {
    expect(TelegramUpdate.safeParse({ message: { chat: { id: 42 }, text: '/today' } }).success).toBe(false);
  });
});

describe('validation errors are safe to return', () => {
  it('names only the offending field paths', () => {
    const result = GenerateReviewBody.safeParse({ kind: 'monthly', user_id: 'nope' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const message = safeErrorMessage(result.error);
      expect(message).toBe('Invalid or missing fields: kind, user_id.');
    }
  });

  // The property that matters: a rejection must not become a map of the system.
  it('leaks no internal detail — no table names, paths, SQL or stack frames', () => {
    const result = BuddyChatBody.safeParse({ review_id: 'x', message: '' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const message = safeErrorMessage(result.error);
      for (const leak of ['ai_chat_messages', 'ai_reviews', 'public.', 'select ', 'at ', '/home/', 'Error:', 'pg']) {
        expect(message.toLowerCase()).not.toContain(leak.toLowerCase());
      }
    }
  });

  it('de-duplicates repeated field paths', () => {
    const schema = z.object({ a: z.string().min(3).max(5) });
    const result = schema.safeParse({ a: '' });
    if (!result.success) {
      expect(safeErrorMessage(result.error)).toBe('Invalid or missing fields: a.');
    }
  });
});
