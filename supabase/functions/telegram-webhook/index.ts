// ---------------------------------------------------------------------------
// telegram-webhook (§7.3)
// ---------------------------------------------------------------------------
// The inbound webhook Telegram calls.
//
// Two rules shape this file. First, every action maps onto the same tables the
// app writes to — there is no parallel data path for the bot, so a task marked
// done here is the same row the planner shows. Second, every inbound message is
// logged to telegram_command_logs whatever its outcome, because the admin panel
// derives both the live feed and the per-command usage counts from that table.
//
// Authentication is the shared secret Telegram echoes in
// X-Telegram-Bot-Api-Secret-Token. Without it this endpoint would act on
// anything that could guess a telegram_user_id.
// ---------------------------------------------------------------------------
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { z, type SupabaseClient } from '../_shared/deps.ts';
import {
  PublicError, errorResponse, jsonResponse, newRequestId, parseBody, requireEnv, timingSafeEqual,
} from '../_shared/http.ts';
import { logActivity, serviceClient } from '../_shared/supabase.ts';
import { sendTelegramMessage } from '../_shared/telegram.ts';
import { bestMatch, parseCommand } from '../_shared/matching.ts';

// Telegram sends a large envelope; only these fields matter, and passthrough
// keeps the schema from rejecting updates carrying anything else.
const UpdateSchema = z.object({
  message: z.object({
    chat: z.object({ id: z.union([z.number(), z.string()]) }),
    from: z.object({
      id: z.union([z.number(), z.string()]),
      username: z.string().optional(),
    }),
    text: z.string().optional(),
  }).passthrough().optional(),
}).passthrough();

type LogStatus = 'ok' | 'blocked' | 'denied' | 'no_match';

Deno.serve(async (req: Request) => {
  const requestId = newRequestId();
  const admin = serviceClient();

  try {
    if (req.method !== 'POST') {
      throw new PublicError(405, 'method_not_allowed', 'Use POST.');
    }

    // Prove the caller is Telegram before touching any data.
    const presented = req.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '';
    if (!presented || !timingSafeEqual(presented, requireEnv('TELEGRAM_WEBHOOK_SECRET'))) {
      throw new PublicError(401, 'unauthenticated', 'This endpoint is not publicly callable.');
    }

    const update = await parseBody(req, UpdateSchema);
    const message = update.message;

    // Non-message updates (edits, reactions, channel posts) are acknowledged
    // and ignored. Returning non-200 would make Telegram retry them forever.
    if (!message?.text) {
      return jsonResponse({ ok: true, ignored: true, request_id: requestId });
    }

    const telegramUserId = String(message.from.id);
    const telegramUsername = message.from.username ?? null;
    const chatId = message.chat.id;
    const rawText = message.text;
    const { command, argument } = parseCommand(rawText);

    const result = await handleCommand(admin, {
      telegramUserId, telegramUsername, command, argument,
    });

    await admin.from('telegram_command_logs').insert({
      user_id: result.userId ?? null,
      telegram_user_id: telegramUserId,
      command: command || '(no command)',
      raw_text: rawText,
      status: result.status,
    });

    await sendTelegramMessage(chatId, result.reply);

    if (result.activity) {
      await logActivity(admin, {
        event_type: 'telegram_command',
        user_id: result.userId ?? null,
        summary: result.activity,
        detail: command,
      });
    }

    return jsonResponse({ ok: true, request_id: requestId });
  } catch (err) {
    return errorResponse(err, requestId);
  }
});

type Outcome = { status: LogStatus; reply: string; userId?: string; activity?: string };

async function handleCommand(
  admin: SupabaseClient,
  input: {
    telegramUserId: string;
    telegramUsername: string | null;
    command: string;
    argument: string;
  },
): Promise<Outcome> {
  const { telegramUserId, telegramUsername, command, argument } = input;

  const { data: link } = await admin
    .from('telegram_links')
    .select('user_id, is_active')
    .eq('telegram_user_id', telegramUserId)
    .maybeSingle();

  // Pairing is handled before everything below, because everything below
  // requires a link that only this branch can create. It is also deliberately
  // not routed through admin_slash_commands: an operator switching /start off
  // would leave no way for anyone to ever connect.
  if (command === '/start') {
    return await cmdStart(admin, { link, telegramUserId, telegramUsername, argument });
  }

  if (!link) {
    return {
      status: 'no_match',
      reply:
        'This Telegram account is not connected to an Orbit account yet.\n\n' +
        'Open Orbit, go to <b>Telegram</b> in the menu, and send me the connect code it shows you — ' +
        'like <code>/start ABCD2345</code>.',
    };
  }

  const { data: profile } = await admin
    .from('profiles')
    .select('is_blocked, full_name')
    .eq('id', link.user_id)
    .maybeSingle();

  // A blocked account loses the bot as well as the app.
  if (profile?.is_blocked || !link.is_active) {
    return {
      status: 'denied',
      userId: link.user_id,
      reply: 'This Orbit account is blocked. Please contact support.',
    };
  }

  const { data: slash } = await admin
    .from('admin_slash_commands')
    .select('command, description, is_enabled')
    .eq('command', command)
    .maybeSingle();

  if (!slash) {
    return {
      status: 'no_match',
      userId: link.user_id,
      reply: `I do not recognise ${command || 'that'}. Send /help to see what I can do.`,
    };
  }

  // An admin can switch a command off; /streak ships disabled this way.
  if (!slash.is_enabled) {
    return {
      status: 'blocked',
      userId: link.user_id,
      reply: `${command} is currently switched off. Send /help to see what is available.`,
    };
  }

  const userId = link.user_id;
  const today = new Date().toISOString().slice(0, 10);

  switch (command) {
    case '/today':      return await cmdToday(admin, userId, today);
    case '/pending':    return await cmdPending(admin, userId, today);
    case '/done':       return await cmdDone(admin, userId, today, argument);
    case '/wellness':   return await cmdWellness(admin, userId, argument);
    case '/streak':     return await cmdStreak(admin, userId);
    case '/help':       return await cmdHelp(admin, userId);
    default:
      return {
        status: 'no_match',
        userId,
        reply: `${command} is listed but not implemented yet. Send /help for what works today.`,
      };
  }
}

/**
 * /start — the pairing branch, and the only way a telegram_links row is ever
 * created.
 *
 * Telegram delivers the code two ways and both land here: typed by hand as
 * `/start ABCD2345`, or filled in automatically when the student taps a
 * `t.me/<bot>?start=ABCD2345` deep link from the app. The redeem RPC does the
 * real work under a row lock — this function's job is turning its status into
 * a sentence a person can act on.
 */
async function cmdStart(
  admin: SupabaseClient,
  input: {
    link: { user_id: string; is_active: boolean } | null;
    telegramUserId: string;
    telegramUsername: string | null;
    argument: string;
  },
): Promise<Outcome> {
  const { link, telegramUserId, telegramUsername, argument } = input;
  const code = argument.trim();

  if (!code) {
    if (link) {
      return {
        status: 'ok',
        userId: link.user_id,
        reply: 'You are already connected. Send /help to see what I can do.',
      };
    }
    return {
      status: 'no_match',
      reply:
        'Welcome to Orbit 👋\n\n' +
        'To connect this Telegram account, open Orbit, go to <b>Telegram</b> in the menu, ' +
        'and send me the code it shows you — like <code>/start ABCD2345</code>.',
    };
  }

  const { data, error } = await admin.rpc('redeem_telegram_pairing_code', {
    p_code: code,
    p_telegram_user_id: telegramUserId,
    p_telegram_username: telegramUsername,
  });

  if (error) {
    console.error(`telegram pairing rpc failed: ${error.message}`);
    return {
      status: 'no_match',
      reply: 'I could not check that code just now. Please try again in a moment.',
    };
  }

  const result = (data ?? {}) as { status?: string; full_name?: string; user_id?: string };

  switch (result.status) {
    case 'linked':
      return {
        status: 'ok',
        userId: result.user_id,
        reply:
          `✅ Connected to ${escapeHtml(result.full_name ?? 'your Orbit account')}.\n\n` +
          'You will get your Morning Brief here, and you can log without opening the app. ' +
          'Send /help to see what I can do.',
        activity: 'Connected Telegram',
      };
    case 'expired':
      return {
        status: 'no_match',
        reply: 'That code has expired. Open Orbit’s Telegram page for a fresh one — they last 15 minutes.',
      };
    case 'already_used':
      return {
        status: 'no_match',
        reply: 'That code has already been used. Open Orbit’s Telegram page to get a new one.',
      };
    case 'telegram_already_linked':
      return {
        status: 'no_match',
        reply:
          'This Telegram account is already connected to an Orbit account. ' +
          'Disconnect it from that account’s Telegram page first.',
      };
    case 'account_already_linked':
      return {
        status: 'no_match',
        reply:
          'That Orbit account is already connected to a different Telegram account. ' +
          'Disconnect it in the app first, then try again.',
      };
    case 'blocked':
      return { status: 'denied', reply: 'This Orbit account is blocked. Please contact support.' };
    default:
      return {
        status: 'no_match',
        reply: 'That code is not valid. Check it and try again, or get a fresh one from Orbit’s Telegram page.',
      };
  }
}

async function cmdToday(admin: SupabaseClient, userId: string, today: string): Promise<Outcome> {
  const { data: tasks } = await admin
    .from('tasks')
    .select('title, scheduled_time, status, priority')
    .eq('user_id', userId)
    .eq('task_date', today)
    .order('scheduled_time', { ascending: true, nullsFirst: false });

  if (!tasks || tasks.length === 0) {
    return { status: 'ok', userId, reply: 'Nothing on your plan for today yet.' };
  }

  const lines = tasks.map((t) => {
    const mark = t.status === 'done' ? '✅' : t.status === 'missed' ? '⚠️' : '⬜';
    const time = t.scheduled_time ? `${String(t.scheduled_time).slice(0, 5)} ` : '';
    return `${mark} ${time}${escapeHtml(t.title)}`;
  });
  const done = tasks.filter((t) => t.status === 'done').length;

  return {
    status: 'ok',
    userId,
    reply: `<b>Today</b> (${done}/${tasks.length} done)\n\n${lines.join('\n')}`,
    activity: 'Viewed today via Telegram',
  };
}

async function cmdPending(admin: SupabaseClient, userId: string, today: string): Promise<Outcome> {
  const { data: tasks } = await admin
    .from('tasks')
    .select('title, task_date, priority')
    .eq('user_id', userId)
    .eq('status', 'todo')
    .lte('task_date', today)
    .order('task_date', { ascending: true });

  if (!tasks || tasks.length === 0) {
    return { status: 'ok', userId, reply: 'Nothing open. You are all caught up.' };
  }

  const lines = tasks.map((t) => `⬜ ${escapeHtml(t.title)}${t.task_date < today ? ` (from ${t.task_date})` : ''}`);
  return { status: 'ok', userId, reply: `<b>Open tasks</b>\n\n${lines.join('\n')}` };
}

async function cmdDone(admin: SupabaseClient, userId: string, today: string, argument: string): Promise<Outcome> {
  if (!argument.trim()) {
    return { status: 'ok', userId, reply: 'Tell me which task, e.g. <code>/done submit essay</code>.' };
  }

  // Only today's and overdue open tasks are candidates; completing something
  // scheduled for next week from a one-word message would be a surprise.
  const { data: tasks } = await admin
    .from('tasks')
    .select('id, title')
    .eq('user_id', userId)
    .eq('status', 'todo')
    .lte('task_date', today);

  if (!tasks || tasks.length === 0) {
    return { status: 'ok', userId, reply: 'You have no open tasks to complete.' };
  }

  // Refuse rather than guess: a wrong completion silently loses real work.
  const match = bestMatch(argument, tasks, (t) => t.title);
  if (!match) {
    const sample = tasks.slice(0, 5).map((t) => `• ${escapeHtml(t.title)}`).join('\n');
    return {
      status: 'no_match',
      userId,
      reply: `I could not confidently match "${escapeHtml(argument)}". Your open tasks:\n\n${sample}`,
    };
  }
  const best = match.item;

  // Writing to the same tasks row the app uses means every downstream trigger —
  // routine streaks, parent alert resolution, the activity feed — fires exactly
  // as it would have from the planner.
  const { error } = await admin
    .from('tasks')
    .update({ status: 'done', completed_at: new Date().toISOString() })
    .eq('id', best.id)
    .eq('user_id', userId);

  if (error) {
    console.error(`telegram /done update failed: ${error.message}`);
    return { status: 'ok', userId, reply: 'I could not update that task just now. Please try again.' };
  }

  return {
    status: 'ok',
    userId,
    reply: `✅ Marked <b>${escapeHtml(best.title)}</b> as done.`,
    activity: `Completed a task via Telegram`,
  };
}

async function cmdWellness(admin: SupabaseClient, userId: string, argument: string): Promise<Outcome> {
  const parts = argument.trim().split(/\s+/).filter(Boolean);
  const metric = (parts[0] ?? '').toLowerCase();
  const amount = Number(parts[1] ?? '1');

  const allowed = ['sleep', 'water', 'exercise', 'steps'];
  if (!allowed.includes(metric) || !Number.isFinite(amount) || amount <= 0) {
    return {
      status: 'ok',
      userId,
      reply:
        'Tell me what to log, e.g.\n' +
        '<code>/wellness water 2</code>\n' +
        '<code>/wellness sleep 7.5</code>\n' +
        '<code>/wellness exercise 30</code>\n' +
        '<code>/wellness steps 4000</code>',
    };
  }

  // Goes through the same log_wellness() upsert the app calls, so concurrent
  // logging from both surfaces merges instead of colliding.
  //
  // `p_user_id` is required here and was the Phase 3 defect: this client is
  // service_role, so `auth.uid()` inside the function is null and every
  // /wellness command failed. The function accepts an explicit user id *only*
  // from a genuine service-role caller — an ordinary signed-in caller passing
  // p_user_id is refused with 42501 — so this does not become a way to write to
  // someone else's row from a browser.
  const { error } = await admin.rpc('log_wellness', {
    p_metric: metric,
    p_amount: amount,
    p_user_id: userId,
  });
  if (error) {
    console.error(`telegram /wellness rpc failed: ${error.message}`);
    return { status: 'ok', userId, reply: 'I could not log that just now. Please try again.' };
  }

  const { data: score } = await admin.rpc('wellness_score', {
    p_user_id: userId,
    p_date: new Date().toISOString().slice(0, 10),
  });

  return {
    status: 'ok',
    userId,
    reply: `Logged ${amount} ${metric}. Your wellness score today is <b>${score ?? 0}/100</b>.`,
    activity: 'Logged wellness via Telegram',
  };
}

async function cmdStreak(admin: SupabaseClient, userId: string): Promise<Outcome> {
  const { data: routines } = await admin
    .from('routines')
    .select('name, current_streak, best_streak')
    .eq('user_id', userId)
    .eq('is_active', true)
    .order('current_streak', { ascending: false });

  if (!routines || routines.length === 0) {
    return { status: 'ok', userId, reply: 'You have no active routines yet.' };
  }

  const lines = routines.map(
    (r) => `🔥 ${escapeHtml(r.name)} — ${r.current_streak} day${r.current_streak === 1 ? '' : 's'} (best ${r.best_streak})`,
  );
  return { status: 'ok', userId, reply: `<b>Streaks</b>\n\n${lines.join('\n')}` };
}

async function cmdHelp(admin: SupabaseClient, userId: string): Promise<Outcome> {
  // Lists what is actually enabled right now, so a command an admin switched
  // off never appears in help.
  const { data: commands } = await admin
    .from('admin_slash_commands')
    .select('command, description')
    .eq('is_enabled', true)
    .order('command');

  const lines = (commands ?? []).map((c) => `<code>${c.command}</code> — ${escapeHtml(c.description)}`);
  return {
    status: 'ok',
    userId,
    reply: `<b>What I can do</b>\n\n${lines.join('\n')}\n\nEverything here mirrors your Orbit app — nothing lives only in Telegram.`,
  };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
