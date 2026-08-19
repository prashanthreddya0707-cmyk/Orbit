import type { TelegramLinksRow } from '@/lib/types/database';
import { requireAffected, supabase, unwrap, unwrapMaybe } from '@/lib/supabase/client';

/**
 * Telegram companion.
 *
 * Pairing is not a client flow. The student messages @OrbitBuddyBot, the
 * `telegram-webhook` Edge Function decides whether to create the link, and the
 * client only polls `getTelegramLink()` until the row appears. Phase 2's
 * `verifyPairingCode` is gone: it wrote the link row from the browser, which
 * would let anyone claim any Telegram id.
 *
 * KNOWN GAP (see the Phase 3 handoff): Phase 1's `telegram-webhook` has no
 * pairing branch — an unrecognised Telegram account is told to "follow the
 * connect instructions" in the app, and there is no code-issuing table or RPC on
 * the backend for those instructions to point at. Adding one would be a second
 * backend change, and Phase 3 sanctions exactly one (the analytics RPC), so this
 * is flagged rather than built. The screen therefore shows the real instructions
 * and polls; it no longer pretends a code will work.
 */

export async function getTelegramLink(): Promise<TelegramLinksRow | null> {
  return unwrapMaybe<TelegramLinksRow>(
    await supabase().from('telegram_links').select('*').maybeSingle(),
    'Your Telegram link',
  );
}

export async function disconnectTelegram(): Promise<void> {
  const { data: auth } = await supabase().auth.getUser();
  if (!auth.user) return;

  const rows = unwrap<{ user_id: string }[]>(
    await supabase().from('telegram_links').delete().eq('user_id', auth.user.id).select('user_id'),
    'Your Telegram link',
  );
  requireAffected(rows, 'Your Telegram link');
}

/**
 * An illustration of what the bot replies to each command — kept, and labelled
 * in the UI as an example rather than a live transcript.
 *
 * The alternative was to delete it, but the Telegram screen's job before the
 * account is connected is to explain what connecting gets you, and a list of
 * command names does that far less well than showing the actual replies. The
 * text below is copied from the deployed webhook's own reply strings, so it is
 * accurate about the format even though it is not driven by it.
 */
export const TELEGRAM_TRANSCRIPT: { from: 'user' | 'bot'; text: string }[] = [
  { from: 'bot', text: 'Good morning ☀️\n\nYou have 4 tasks planned (roughly 2h).\n\n⬜ 11:00 DBMS assignment ❗\n⬜ 14:00 Study group — OS midterm prep\n⬜ 18:00 Gym\n⬜ 20:00 Read 20 pages\n\nSend /today any time for the live version.' },
  { from: 'user', text: '/today' },
  { from: 'bot', text: 'Today (2/6 done)\n\n✅ 07:00 Morning workout\n✅ 09:00 DSA lecture\n⬜ 11:00 DBMS assignment\n⬜ 14:00 Study group — OS midterm prep\n⬜ 18:00 Gym\n⬜ 20:00 Read 20 pages' },
  { from: 'user', text: '/wellness water 2' },
  { from: 'bot', text: 'Logged 2 water. Your wellness score today is 89/100.' },
  { from: 'user', text: '/done gym' },
  { from: 'bot', text: '✅ Marked Gym as done.' },
  { from: 'user', text: '/pending' },
  { from: 'bot', text: 'Open tasks\n\n⬜ DBMS assignment\n⬜ Study group — OS midterm prep\n⬜ Read 20 pages' },
];
