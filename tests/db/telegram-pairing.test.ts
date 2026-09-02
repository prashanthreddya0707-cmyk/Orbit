import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  asAnon, asRole, asUser, closeDb, createUser, db, expectDenied,
  rebuildSchema, truncateAll, uuid,
} from '../helpers/db';

/**
 * Telegram pairing — the flow that connects a Telegram account to an Orbit one.
 *
 * The security argument this file is holding up: `telegram_user_id` is a value
 * the browser could invent, so the link row may only ever be created by the
 * webhook, which learns the id from Telegram itself. Everything below is either
 * "the student's half works" or "the client cannot short-circuit the server's
 * half".
 */
const STUDENT = uuid(11);
const OTHER = uuid(12);
const BLOCKED = uuid(13);

/** The webhook's context: service_role, with the JWT claim to match. */
const asService = <T>(fn: (c: import('pg').Client) => Promise<T>) =>
  asRole('service_role', {}, fn);

/**
 * Runs one statement as a request role on the shared connection, so its effect
 * SURVIVES.
 *
 * `asRole` wraps each call in a transaction it rolls back, which is right for
 * the permission checks below — but this flow spans two contexts on purpose
 * (the student issues, the webhook redeems), and a rolled-back code cannot
 * then be redeemed. `is_service_role()` needs the session role and the JWT
 * claim to agree, so both are set and both are reset.
 */
async function asPersisted<T>(
  role: 'authenticated' | 'service_role',
  claims: Record<string, unknown>,
  run: () => Promise<T>,
): Promise<T> {
  await db().query(`set role ${role}`);
  await db().query(`select set_config('request.jwt.claims', $1, false)`,
    [JSON.stringify({ role, ...claims })]);
  try {
    return await run();
  } finally {
    await db().query('reset role');
    await db().query(`select set_config('request.jwt.claims', '', false)`);
  }
}

const issueFor = (userId: string) =>
  asPersisted('authenticated', { sub: userId }, async () =>
    (await db().query(`select * from public.issue_telegram_pairing_code()`)).rows[0]);

const redeem = (code: string, telegramUserId: string, username: string | null = null) =>
  asPersisted('service_role', {}, async () =>
    (await db().query(
      `select public.redeem_telegram_pairing_code($1, $2, $3) as result`,
      [code, telegramUserId, username],
    )).rows[0].result);

beforeAll(async () => {
  rebuildSchema();
  await truncateAll();
  await createUser({ id: STUDENT, email: 'pairing@orbit.dev', fullName: 'Priya Sharma' });
  await createUser({ id: OTHER, email: 'other-pairing@orbit.dev', fullName: 'Other Student' });
  await createUser({ id: BLOCKED, email: 'blocked-pairing@orbit.dev', fullName: 'Blocked', blocked: true });
}, 120_000);

afterAll(closeDb);

beforeEach(async () => {
  await db().query(`delete from public.telegram_links`);
  await db().query(`delete from public.telegram_pairing_codes`);
});

describe('issue_telegram_pairing_code', () => {
  it('issues a code in the documented shape', async () => {
    const row = await issueFor(STUDENT);
    expect(row.code).toMatch(/^[A-Z0-9]{8}$/);
    // No characters that are ambiguous when read off a screen and retyped.
    expect(row.code).not.toMatch(/[OIL01]/);
    expect(new Date(row.expires_at).getTime()).toBeGreaterThan(Date.now());
  });

  it('returns the same code while one is still live, rather than rotating it', async () => {
    // Otherwise the code changes under a student who is mid-way through typing
    // it into Telegram, and their correct attempt fails for no visible reason.
    const first = await issueFor(STUDENT);
    const second = await issueFor(STUDENT);
    expect(second.code).toBe(first.code);
  });

  it('issues a fresh code once the previous one has expired', async () => {
    const first = await issueFor(STUDENT);
    await db().query(
      `update public.telegram_pairing_codes set expires_at = now() - interval '1 minute' where code = $1`,
      [first.code],
    );
    const second = await issueFor(STUDENT);
    expect(second.code).not.toBe(first.code);
  });

  it('gives two students different codes', async () => {
    const a = await issueFor(STUDENT);
    const b = await issueFor(OTHER);
    expect(a.code).not.toBe(b.code);
  });

  it('refuses an anonymous caller', async () => {
    const err = await expectDenied(
      asAnon((c) => c.query(`select * from public.issue_telegram_pairing_code()`)),
    );
    expect(err.code).toBe('42501');
  });

  it('refuses a blocked account', async () => {
    const err = await expectDenied(
      asUser(BLOCKED, (c) => c.query(`select * from public.issue_telegram_pairing_code()`)),
    );
    expect(err.code).toBe('42501');
  });

  it('refuses an account that is already connected', async () => {
    await db().query(
      `insert into public.telegram_links (user_id, telegram_user_id) values ($1, 'tg-existing')`,
      [STUDENT],
    );
    const err = await expectDenied(
      asUser(STUDENT, (c) => c.query(`select * from public.issue_telegram_pairing_code()`)),
    );
    expect(err.code).toBe('23505');
  });
});

describe('redeem_telegram_pairing_code', () => {
  it('links the account and reports who it linked', async () => {
    const { code } = await issueFor(STUDENT);
    const result = await redeem(code, '58120931', 'priya_tg');

    expect(result).toMatchObject({ status: 'linked', full_name: 'Priya Sharma', user_id: STUDENT });

    const [link] = (await db().query(
      `select user_id, telegram_user_id, telegram_username, is_active from public.telegram_links`,
    )).rows;
    expect(link).toMatchObject({
      user_id: STUDENT, telegram_user_id: '58120931', telegram_username: 'priya_tg', is_active: true,
    });
  });

  it('accepts the code however the student typed it', async () => {
    const { code } = await issueFor(STUDENT);
    const messy = `${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`;
    expect(await redeem(messy, '58120931')).toMatchObject({ status: 'linked' });
  });

  it('records the connection on the admin activity feed', async () => {
    const { code } = await issueFor(STUDENT);
    await redeem(code, '58120931');
    const [event] = (await db().query(
      `select event_type, user_id, summary from public.activity_events
        where user_id = $1 order by created_at desc limit 1`, [STUDENT],
    )).rows;
    expect(event).toMatchObject({ event_type: 'telegram_command', summary: 'Connected Telegram' });
  });

  it('burns the code: a second attempt is refused', async () => {
    const { code } = await issueFor(STUDENT);
    expect(await redeem(code, '58120931')).toMatchObject({ status: 'linked' });
    // A replayed code must not connect a second Telegram account.
    expect(await redeem(code, '99999999')).toMatchObject({ status: 'already_used' });

    const { rows } = await db().query(`select count(*)::int as n from public.telegram_links`);
    expect(rows[0].n).toBe(1);
  });

  it('refuses an expired code', async () => {
    const { code } = await issueFor(STUDENT);
    await db().query(
      `update public.telegram_pairing_codes set expires_at = now() - interval '1 second' where code = $1`,
      [code],
    );
    expect(await redeem(code, '58120931')).toMatchObject({ status: 'expired' });
    const { rows } = await db().query(`select count(*)::int as n from public.telegram_links`);
    expect(rows[0].n).toBe(0);
  });

  it('refuses a code that was never issued', async () => {
    expect(await redeem('ZZZZ2345', '58120931')).toMatchObject({ status: 'invalid' });
  });

  it('refuses when that Telegram account is already linked elsewhere', async () => {
    const first = await issueFor(STUDENT);
    await redeem(first.code, '58120931');

    // A second student tries to attach the same Telegram account to theirs.
    const second = await issueFor(OTHER);
    expect(await redeem(second.code, '58120931')).toMatchObject({ status: 'telegram_already_linked' });

    // And the original link is untouched.
    const [link] = (await db().query(`select user_id from public.telegram_links`)).rows;
    expect(link.user_id).toBe(STUDENT);
  });

  it('leaves the loser’s code unburned when it could never have succeeded', async () => {
    const first = await issueFor(STUDENT);
    await redeem(first.code, '58120931');

    const second = await issueFor(OTHER);
    await redeem(second.code, '58120931');

    const [row] = (await db().query(
      `select consumed_at from public.telegram_pairing_codes where code = $1`, [second.code],
    )).rows;
    expect(row.consumed_at).toBeNull();
  });

  it('refuses when the Orbit account already has a different Telegram account', async () => {
    const { code } = await issueFor(STUDENT);
    await db().query(
      `insert into public.telegram_links (user_id, telegram_user_id) values ($1, 'tg-already-there')`,
      [STUDENT],
    );
    expect(await redeem(code, '58120931')).toMatchObject({ status: 'account_already_linked' });
  });

  it('refuses a blocked account even with a valid code', async () => {
    const { code } = await issueFor(STUDENT);
    await db().query(`update public.profiles set is_blocked = true, blocked_at = now() where id = $1`, [STUDENT]);
    try {
      expect(await redeem(code, '58120931')).toMatchObject({ status: 'blocked' });
      const { rows } = await db().query(`select count(*)::int as n from public.telegram_links`);
      expect(rows[0].n).toBe(0);
    } finally {
      await db().query(
        `update public.profiles set is_blocked = false, blocked_at = null where id = $1`, [STUDENT]);
    }
  });

  it('requires a telegram user id', async () => {
    const { code } = await issueFor(STUDENT);
    const err = await expectDenied(
      asService((c) => c.query(
        `select public.redeem_telegram_pairing_code($1, $2)`, [code, '   '])),
    );
    expect(err.code).toBe('22023');
  });

  it('is not callable by a signed-in student', async () => {
    // The whole point: a student redeeming their own code from the browser
    // would be asserting a Telegram id nobody verified.
    const { code } = await issueFor(STUDENT);
    const err = await expectDenied(
      asUser(STUDENT, (c) => c.query(
        `select public.redeem_telegram_pairing_code($1, $2)`, [code, '58120931'])),
    );
    expect(err.code).toBe('42501');
  });

  it('is not callable anonymously', async () => {
    const { code } = await issueFor(STUDENT);
    const err = await expectDenied(
      asAnon((c) => c.query(
        `select public.redeem_telegram_pairing_code($1, $2)`, [code, '58120931'])),
    );
    expect(err.code).toBe('42501');
  });
});
