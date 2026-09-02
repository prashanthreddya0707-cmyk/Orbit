import type { TelegramLinksRow, TelegramPairingCode } from '@/lib/types/database';
import { DataError, requireAffected, supabase, unwrap, unwrapMaybe } from '@/lib/supabase/client';

/**
 * Telegram companion.
 *
 * Pairing is deliberately half client, half server. The app asks for a
 * short-lived code (`issueTelegramPairingCode`), the student sends it to the
 * bot, and `telegram-webhook` redeems it and writes the `telegram_links` row.
 * The client never writes that row — its INSERT path is revoked at the
 * database (see 20260902090000_telegram_pairing.sql). That split is the whole
 * security argument: `telegram_user_id` is a string the browser could invent,
 * and only Telegram itself can vouch that an id really belongs to the person
 * holding the chat.
 *
 * The screen therefore shows the code and polls `getTelegramLink()` until the
 * row appears, rather than submitting anything itself.
 */

/** The bot's @username, used for the t.me deep link. */
export const TELEGRAM_BOT_USERNAME =
  process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || 'OrbitBuddyBot';

export async function getTelegramLink(): Promise<TelegramLinksRow | null> {
  return unwrapMaybe<TelegramLinksRow>(
    await supabase().from('telegram_links').select('*').maybeSingle(),
    'Your Telegram link',
  );
}

/**
 * Issues (or returns the still-live) pairing code for the signed-in student.
 *
 * Calling this repeatedly is safe and returns the same code until it expires —
 * the screen would otherwise rotate the code out from under someone in the
 * middle of typing it into Telegram.
 */
export async function issueTelegramPairingCode(): Promise<TelegramPairingCode> {
  const { data, error } = await supabase().rpc('issue_telegram_pairing_code');
  if (error) throw new DataError(error.message, error.code ?? null);

  // The function returns a one-row table, which PostgREST hands back as an array.
  const row = (Array.isArray(data) ? data[0] : data) as TelegramPairingCode | undefined;
  if (!row?.code) throw new DataError('Could not create a connect code. Please try again.');
  return row;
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
