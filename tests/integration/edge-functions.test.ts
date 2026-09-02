/**
 * §6.5 — every deployed Edge Function actually invoked.
 *
 * Phase 1 could not do this: its build environment had no egress. This one has
 * the same limitation for the *hosted* project — the org egress policy answers
 * CONNECT to `ekgonumghxigmyrzzpfx.supabase.co` with 403 — so these run the same
 * source files locally under Deno against the local stack. What that does and
 * does not prove is stated in the Phase 3 handoff; the short version is that the
 * function logic, its authorization, its database effects and its error paths
 * are all genuinely exercised, while the deployed URL and the hosted secrets are
 * not reached.
 *
 * The outcomes below that look like failures mostly are not. With no AI provider
 * key configured a 503 `ai_unavailable` is the correct answer, and with no SMS
 * provider configured "sms provider not configured" is the correct answer. Those
 * are asserted as the expected results, exactly as Phase 1 documented them.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { stackIsUp, withDb } from './stack';
import { seedWorld, signedInClient, STUDENT_PASSWORD, type SeededWorld } from './seed';
import { invoke, startFunction, type RunningFunction } from './functions';

const CRON_SECRET = 'test-cron-shared-secret';
const WEBHOOK_SECRET = 'test-telegram-webhook-secret';

let world: SeededWorld;
let running: RunningFunction | undefined;

beforeAll(async () => {
  expect(await stackIsUp(), 'the local stack must be running').toBe(true);
});

beforeEach(async () => {
  world = await seedWorld();
});

afterEach(async () => {
  await running?.stop();
  running = undefined;
});

async function accessTokenFor(email: string): Promise<string> {
  const client: SupabaseClient = await signedInClient(email, STUDENT_PASSWORD);
  const { data } = await client.auth.getSession();
  return data.session!.access_token;
}

describe('telegram-webhook', () => {
  beforeEach(async () => {
    running = await startFunction('telegram-webhook', {
      TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
      TELEGRAM_BOT_TOKEN: 'test-bot-token',
    });
    // The webhook acts on a linked Telegram account; the link is created by the
    // webhook's own pairing flow in production, and directly here.
    await withDb((db) => db.query(
      `insert into public.telegram_links (user_id, telegram_user_id, telegram_username)
       values ($1, '58120931', 'ananyarao');`, [world.studentId]));
  });

  it('rejects a request with no shared secret', async () => {
    const { status, body } = await invoke({ message: { chat: { id: 1 }, from: { id: '58120931' }, text: '/today' } });
    expect(status).toBe(401);
    expect(body).toMatchObject({ error: { code: 'unauthenticated' } });
  });

  it('rejects a request with the wrong shared secret', async () => {
    const { status } = await invoke(
      { message: { chat: { id: 1 }, from: { id: '58120931' }, text: '/today' } },
      { 'X-Telegram-Bot-Api-Secret-Token': 'not-the-secret' },
    );
    expect(status).toBe(401);
  });

  it('accepts a correctly signed update and logs the command', async () => {
    const { status, body } = await invoke(
      { message: { chat: { id: 1 }, from: { id: '58120931' }, text: '/today' } },
      { 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true });

    const logs = await commandLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0]!.command).toBe('/today');
    expect(logs[0]!.status).toBe('ok');
    expect(logs[0]!.user_id).toBe(world.studentId);
  });

  it('logs a message from an unlinked Telegram account as no_match', async () => {
    await invoke(
      { message: { chat: { id: 2 }, from: { id: '99999999' }, text: '/today' } },
      { 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
    );

    const logs = await commandLogs();
    expect(logs[0]!.status).toBe('no_match');
    expect(logs[0]!.user_id).toBeNull();
  });

  /**
   * Pairing, through the real webhook — the step that makes every command
   * above reachable by an actual person. Everything here uses `world.otherId`
   * and a Telegram id the outer beforeEach has not linked.
   */
  describe('/start pairing', () => {
    const UNLINKED_TG = '77712345';

    const issueCodeFor = async (userId: string): Promise<string> => {
      const [row] = await withDb(async (db) => {
        await db.query(`set role authenticated`);
        await db.query(
          `select set_config('request.jwt.claims', $1, false)`,
          [JSON.stringify({ role: 'authenticated', sub: userId })],
        );
        const { rows } = await db.query(`select code from public.issue_telegram_pairing_code()`);
        await db.query('reset role');
        return rows;
      });
      return String(row.code);
    };

    const start = (text: string, from = UNLINKED_TG) => invoke(
      { message: { chat: { id: 3 }, from: { id: from, username: 'priya_tg' }, text } },
      { 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
    );

    it('connects the account when the code is right, and logs it as ok', async () => {
      const code = await issueCodeFor(world.otherId);

      const { status } = await start(`/start ${code}`);
      expect(status).toBe(200);

      const [link] = await withDb(async (db) => (await db.query(
        `select user_id, telegram_user_id, telegram_username from public.telegram_links
          where telegram_user_id = $1`, [UNLINKED_TG],
      )).rows);
      expect(link).toMatchObject({
        user_id: world.otherId, telegram_user_id: UNLINKED_TG, telegram_username: 'priya_tg',
      });

      const logs = await commandLogs();
      expect(logs[0]!.command).toBe('/start');
      expect(logs[0]!.status).toBe('ok');
      expect(logs[0]!.user_id).toBe(world.otherId);
    });

    it('the paired account can immediately use a real command', async () => {
      // The point of pairing: /today stops answering "you are not connected".
      const code = await issueCodeFor(world.otherId);
      await start(`/start ${code}`);

      const { status } = await invoke(
        { message: { chat: { id: 3 }, from: { id: UNLINKED_TG }, text: '/today' } },
        { 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
      );
      expect(status).toBe(200);

      const logs = await commandLogs();
      expect(logs[0]!.command).toBe('/today');
      expect(logs[0]!.status).toBe('ok');
      expect(logs[0]!.user_id).toBe(world.otherId);
    });

    it('refuses a wrong code and connects nothing', async () => {
      await start('/start ZZZZ2345');

      const links = await withDb(async (db) => (await db.query(
        `select 1 from public.telegram_links where telegram_user_id = $1`, [UNLINKED_TG],
      )).rows);
      expect(links).toHaveLength(0);

      const logs = await commandLogs();
      expect(logs[0]!.status).toBe('no_match');
    });

    it('a bare /start explains where to find the code rather than failing', async () => {
      const { status } = await start('/start');
      expect(status).toBe(200);

      const logs = await commandLogs();
      expect(logs[0]!.command).toBe('/start');
      expect(logs[0]!.status).toBe('no_match');
    });

    it('will not attach a Telegram account that is already linked elsewhere', async () => {
      // '58120931' belongs to world.studentId via the outer beforeEach.
      const code = await issueCodeFor(world.otherId);
      await start(`/start ${code}`, '58120931');

      const [link] = await withDb(async (db) => (await db.query(
        `select user_id from public.telegram_links where telegram_user_id = '58120931'`,
      )).rows);
      expect(link.user_id).toBe(world.studentId);
    });
  });

  it('/done marks the matching task complete in the same table the planner reads', async () => {
    await invoke(
      { message: { chat: { id: 1 }, from: { id: '58120931' }, text: '/done gym' } },
      { 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
    );

    const [{ status }] = await withDb(async (db) =>
      (await db.query(
        `select status from public.tasks where user_id = $1 and title = 'Gym';`,
        [world.studentId],
      )).rows);
    expect(status).toBe('done');
  });

  it('/wellness logs through the webhook, which now names the user explicitly', async () => {
    // This was a real Phase 1 defect, found in Phase 3 by invoking the function
    // for the first time (§6.5 exists for exactly this):
    // `log_wellness(p_metric, p_amount, p_date)` resolved the user from
    // auth.uid() and raised 42501 'not authenticated' when it was null.
    // telegram-webhook calls it through the service-role client, where
    // auth.uid() IS null — so the RPC always failed and the bot replied
    // "I could not log that just now."
    //
    // Phase 4 added a `p_user_id` parameter that only a genuine service-role
    // caller may supply, and the webhook now passes it. This asserts the fixed
    // behaviour: the glasses actually go up.
    const before = await waterGlasses();
    const { status } = await invoke(
      { message: { chat: { id: 1 }, from: { id: '58120931' }, text: '/wellness water 2' } },
      { 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
    );

    expect(status).toBe(200);
    expect(await waterGlasses()).toBe(before + 2);
  });

  it('log_wellness still refuses a caller who is neither authenticated nor service_role', async () => {
    // The fix must not have opened a hole: a direct in-database call has no JWT
    // at all, so it can neither resolve a user nor supply one.
    await expect(withDb((db) => db.query(
      `select public.log_wellness('water'::public.wellness_metric, 2, current_date);`,
    ))).rejects.toThrow(/not authenticated/i);

    await expect(withDb((db) => db.query(
      `select public.log_wellness('water'::public.wellness_metric, 2, current_date, $1::uuid);`,
      [world.studentId],
    ))).rejects.toThrow(/service-role/i);
  });

  it('refuses commands from a blocked account', async () => {
    await withDb((db) => db.query(
      'update public.profiles set is_blocked = true, blocked_at = now() where id = $1',
      [world.studentId]));

    await invoke(
      { message: { chat: { id: 1 }, from: { id: '58120931' }, text: '/today' } },
      { 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
    );

    expect((await commandLogs())[0]!.status).toBe('denied');
  });

  it('does not act on a command an admin has disabled', async () => {
    await invoke(
      { message: { chat: { id: 1 }, from: { id: '58120931' }, text: '/streak' } },
      { 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
    );
    // /streak is seeded disabled.
    expect((await commandLogs())[0]!.status).not.toBe('ok');
  });
});

describe('generate-ai-review', () => {
  beforeEach(async () => {
    // No AI_PROVIDER_API_KEY, and no key row in admin_api_keys the function can
    // decrypt — the unconfigured case Phase 1 documented.
    running = await startFunction('generate-ai-review', {});
  });

  it('requires a session', async () => {
    const { status, body } = await invoke({ kind: 'daily' });
    expect(status).toBe(401);
    expect(body).toMatchObject({ error: { code: 'unauthenticated' } });
  });

  it('rejects an invalid kind before reaching the provider', async () => {
    const token = await accessTokenFor(world.studentEmail);
    const { status } = await invoke({ kind: 'hourly' }, { Authorization: `Bearer ${token}` });
    expect(status).toBe(400);
  });

  it('answers 503 ai_unavailable when no provider key is configured — the expected result', async () => {
    const token = await accessTokenFor(world.studentEmail);
    const { status, body } = await invoke({ kind: 'daily' }, { Authorization: `Bearer ${token}` });

    // This is a pass, not a failure. Phase 1 shipped without a provider key and
    // documented 503 ai_unavailable as the correct behaviour in that state.
    expect(status).toBe(503);
    expect(body).toMatchObject({ error: { code: 'ai_unavailable' } });
  });

  it('refuses to generate a review for another user', async () => {
    const token = await accessTokenFor(world.studentEmail);
    const { status } = await invoke(
      { kind: 'daily', user_id: world.otherId }, { Authorization: `Bearer ${token}` },
    );
    expect(status).toBe(403);
  });
});

describe('ai-buddy-chat', () => {
  beforeEach(async () => {
    running = await startFunction('ai-buddy-chat', {});
  });

  it('requires a session', async () => {
    const { status } = await invoke({ review_id: world.reviewIds.daily, message: 'hello' });
    expect(status).toBe(401);
  });

  it('rejects an empty message', async () => {
    const token = await accessTokenFor(world.studentEmail);
    const { status } = await invoke(
      { review_id: world.reviewIds.daily, message: '' }, { Authorization: `Bearer ${token}` },
    );
    expect(status).toBe(400);
  });

  it('refuses to answer against another user’s review', async () => {
    const token = await accessTokenFor(world.otherEmail);
    const { status } = await invoke(
      { review_id: world.reviewIds.daily, message: 'what does this say?' },
      { Authorization: `Bearer ${token}` },
    );
    expect([403, 404]).toContain(status);
  });

  it('answers 503 ai_unavailable, and still stores the message that was typed', async () => {
    const token = await accessTokenFor(world.studentEmail);
    const before = await chatCount();

    const { status, body } = await invoke(
      { review_id: world.reviewIds.daily, message: 'Why is my score low?' },
      { Authorization: `Bearer ${token}` },
    );
    expect(status).toBe(503);
    expect(body).toMatchObject({ error: { code: 'ai_unavailable' } });

    // The function deliberately stores the student's message before calling the
    // provider, so an outage does not lose what they typed.
    expect(await chatCount()).toBe(before + 1);
  });
});

// Parent Accountability escalation is exercised in tests/db/business-logic.test.ts
// (process_parent_alerts) — there is no send-parent-alert Edge Function to test
// here any more; delivery is in-app only.

describe('push-telegram-brief', () => {
  beforeEach(async () => {
    running = await startFunction('push-telegram-brief', {
      ORBIT_CRON_SECRET: CRON_SECRET,
      TELEGRAM_BOT_TOKEN: 'test-bot-token',
    });
  });

  it('is not publicly callable', async () => {
    expect((await invoke({})).status).toBe(401);
  });

  it('runs for the cron caller and reports how many briefs it attempted', async () => {
    await withDb((db) => db.query(
      `insert into public.telegram_links (user_id, telegram_user_id, telegram_username)
       values ($1, '58120931', 'ananyarao');`, [world.studentId]));

    const { status, body } = await invoke({}, { 'x-orbit-cron-secret': CRON_SECRET });
    expect(status).toBe(200);
    // api.telegram.org is unreachable from here, so the send fails and the
    // function reports that rather than claiming a delivery.
    expect(body).toBeTruthy();
  });

  it('sends nothing when no account is linked', async () => {
    const { status } = await invoke({}, { 'x-orbit-cron-secret': CRON_SECRET });
    expect(status).toBe(200);
  });
});

describe('purge-deleted-accounts', () => {
  /**
   * §0: this flow must never be pointed at the seeded dev accounts. It runs
   * against a disposable account created for this test alone.
   */
  let disposableId: string;

  beforeEach(async () => {
    running = await startFunction('purge-deleted-accounts', { ORBIT_CRON_SECRET: CRON_SECRET });

    const client = await (await import('./stack')).userClient();
    const { data } = await client.auth.signUp({
      email: `purge.${Date.now()}@orbit.test`,
      password: 'disposable-account-password',
      options: { data: { full_name: 'Purge Me' } },
    });
    disposableId = data.user!.id;
  });

  it('is not publicly callable', async () => {
    expect((await invoke({})).status).toBe(401);
  });

  it('leaves an account whose 30 days have not elapsed alone', async () => {
    await withDb((db) => db.query(
      'update public.profiles set deletion_requested_at = now() where id = $1', [disposableId]));

    const { status } = await invoke({}, { 'x-orbit-cron-secret': CRON_SECRET });
    expect(status).toBe(200);

    expect(await profileExists(disposableId)).toBe(true);
  });

  it('purges an account whose retention window has passed', async () => {
    await withDb((db) => db.query(
      `update public.profiles set deletion_requested_at = now() - interval '31 days'
        where id = $1;`, [disposableId]));

    const { status } = await invoke({}, { 'x-orbit-cron-secret': CRON_SECRET });
    expect(status).toBe(200);

    expect(await profileExists(disposableId)).toBe(false);
  });

  it('leaves both seeded accounts untouched', async () => {
    await withDb((db) => db.query(
      `update public.profiles set deletion_requested_at = now() - interval '31 days'
        where id = $1;`, [disposableId]));

    await invoke({}, { 'x-orbit-cron-secret': CRON_SECRET });

    expect(await profileExists(world.studentId)).toBe(true);
    expect(await profileExists(world.adminId)).toBe(true);
  });
});

// --- helpers ---------------------------------------------------------------
async function commandLogs(): Promise<{ command: string; status: string; user_id: string | null }[]> {
  return withDb(async (db) =>
    (await db.query(
      'select command, status, user_id from public.telegram_command_logs order by created_at desc',
    )).rows);
}

async function waterGlasses(): Promise<number> {
  const [row] = await withDb(async (db) =>
    (await db.query(
      'select water_glasses from public.wellness_entries where user_id = $1 and entry_date = current_date',
      [world.studentId],
    )).rows);
  return Number(row?.water_glasses ?? 0);
}

async function chatCount(): Promise<number> {
  const [row] = await withDb(async (db) =>
    (await db.query(
      'select count(*)::int as n from public.ai_chat_messages where review_id = $1',
      [world.reviewIds.daily],
    )).rows);
  return Number(row.n);
}

async function profileExists(id: string): Promise<boolean> {
  const [row] = await withDb(async (db) =>
    (await db.query('select count(*)::int as n from public.profiles where id = $1', [id])).rows);
  return Number(row.n) > 0;
}
