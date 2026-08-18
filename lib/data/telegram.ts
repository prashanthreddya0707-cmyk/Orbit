import type { TelegramLinksRow } from '@/lib/types/database';
import { db, notifyChanged, nowISO } from './store';
import { FIXTURE_USER_ID } from './ids';
import { resolveFixture } from './latency';

/**
 * Telegram companion.
 *
 * PHASE 3 MAP
 *   getTelegramLink  -> supabase.from('telegram_links').select('*').maybeSingle()
 *   connectTelegram  -> the real flow is: the student sends a code to @OrbitBuddyBot,
 *                       the telegram-webhook Edge Function verifies it and inserts the
 *                       telegram_links row. The client only polls getTelegramLink().
 *   disconnect       -> supabase.from('telegram_links').delete().eq('user_id', user.id)
 *
 * The bot transcript on this screen is a mock of what the deployed webhook
 * replies with; it is presentational only and has no Phase 3 counterpart.
 */

export async function getTelegramLink(): Promise<TelegramLinksRow | null> {
  return resolveFixture(
    db().telegram_links.find((t) => t.user_id === FIXTURE_USER_ID) ?? null,
    null,
  );
}

/** The 6-digit code the student sends to the bot. Fixed in fixtures so it is testable. */
export const FIXTURE_PAIRING_CODE = '482913';

export async function verifyPairingCode(code: string): Promise<TelegramLinksRow> {
  if (code.trim() !== FIXTURE_PAIRING_CODE) {
    throw new Error('That code has expired or was already used. Generate a new one and send it to @OrbitBuddyBot.');
  }
  const now = nowISO();
  const row: TelegramLinksRow = {
    user_id: FIXTURE_USER_ID,
    telegram_user_id: '58120931',
    telegram_username: 'ananyarao',
    connected_at: now,
    is_active: true,
    updated_at: now,
  };
  db().telegram_links.push(row);
  notifyChanged();
  return resolveFixture(row);
}

export async function disconnectTelegram(): Promise<void> {
  const store = db();
  store.telegram_links = store.telegram_links.filter((t) => t.user_id !== FIXTURE_USER_ID);
  notifyChanged();
  return resolveFixture(undefined);
}

/** The mocked bot transcript, mirroring what the deployed webhook actually replies. */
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
