import { requireEnv } from './http.ts';

export { matchScore, MATCH_THRESHOLD, parseCommand, bestMatch } from './matching.ts';

/** Sends a plain-text message back to a Telegram chat. */
export async function sendTelegramMessage(chatId: string | number, text: string): Promise<boolean> {
  const token = requireEnv('TELEGRAM_BOT_TOKEN');
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
    });
    if (!res.ok) {
      // The Telegram error body echoes the request, which includes the bot
      // token path — logged as a status only.
      console.error(`telegram sendMessage returned ${res.status}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error('telegram sendMessage threw:', err);
    return false;
  }
}
