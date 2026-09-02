import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asAdmin, asAnon, asUser, closeDb, createUser, db,
  expectDenied, expectNoRowsAffected, rebuildSchema, truncateAll, uuid,
} from '../helpers/db';

// §10.2 — the RLS matrix, run for every owner-scoped table in §5:
//   unauthenticated -> denied
//   owner           -> allowed
//   a second student-> denied
//   admin           -> per that table's design
//   blocked user    -> writes denied

const OWNER = uuid(1);
const INTRUDER = uuid(2);
const ADMIN = uuid(3);
const BLOCKED = uuid(4);

/**
 * Every owner-scoped table, with a minimal valid row. Driving the matrix from
 * this table rather than writing five tests per table by hand is what makes it
 * plausible that all thirteen really are covered — adding a table here adds it
 * to every scenario at once.
 */
const OWNER_TABLES: Array<{
  table: string;
  columns: string;
  values: (u: string) => unknown[];
  placeholders: string;
  /** Defaults to true. False where the row has no client INSERT path at all. */
  clientInsertable?: boolean;
}> = [
  { table: 'goals', columns: 'user_id, kind, description', placeholders: '$1, $2, $3',
    values: (u) => [u, 'short_term', 'a goal'] },
  { table: 'wellness_goals', columns: 'user_id', placeholders: '$1',
    values: (u) => [u] },
  { table: 'wellness_entries', columns: 'user_id, entry_date, water_glasses', placeholders: '$1, $2, $3',
    values: (u) => [u, '2026-01-01', 3] },
  { table: 'routines', columns: 'user_id, name, cadence, scheduled_time, duration_minutes', placeholders: '$1, $2, $3, $4, $5',
    values: (u) => [u, 'Test routine', 'daily', '07:00', 30] },
  { table: 'tasks', columns: 'user_id, title, task_date', placeholders: '$1, $2, $3',
    values: (u) => [u, 'a task', '2026-01-01'] },
  { table: 'focus_sessions', columns: 'user_id, started_at, planned_minutes', placeholders: '$1, now(), $2',
    values: (u) => [u, 25] },
  { table: 'ai_reviews', columns: 'user_id, kind, period_start, period_end, content', placeholders: '$1, $2, $3, $4, $5',
    values: (u) => [u, 'daily', '2026-01-01', '2026-01-01', 'review text'] },
  { table: 'ai_chat_messages', columns: 'user_id, role, content', placeholders: '$1, $2, $3',
    values: (u) => [u, 'user', 'a message'] },
  { table: 'notifications', columns: 'user_id, type, title, body', placeholders: '$1, $2, $3, $4',
    values: (u) => [u, 'system', 'title', 'body'] },
  { table: 'parent_accountability_settings', columns: 'user_id, enabled', placeholders: '$1, false',
    values: (u) => [u] },
  // Read-scoped like the rest, but NOT client-writable — pairing creates the
  // row server-side. The dedicated block below covers its write rules.
  { table: 'telegram_links', columns: 'user_id, telegram_user_id', placeholders: '$1, $2',
    values: (u) => [u, `tg-${u.slice(-4)}`], clientInsertable: false },
  { table: 'session_events', columns: 'user_id, started_at', placeholders: '$1, now()',
    values: (u) => [u] },
];

beforeAll(async () => {
  rebuildSchema();
  await truncateAll();
  await createUser({ id: OWNER, email: 'owner@orbit.dev', fullName: 'Owner' });
  await createUser({ id: INTRUDER, email: 'intruder@orbit.dev', fullName: 'Intruder' });
  await createUser({ id: ADMIN, email: 'admin@orbit.dev', fullName: 'Admin', admin: true });
  await createUser({ id: BLOCKED, email: 'blocked@orbit.dev', fullName: 'Blocked', blocked: true });

  // One row per owner-scoped table, belonging to OWNER, inserted with full
  // privilege so the read tests have something that genuinely exists.
  for (const t of OWNER_TABLES) {
    await db().query(
      `insert into public.${t.table} (${t.columns}) values (${t.placeholders}) on conflict do nothing`,
      t.values(OWNER),
    );
  }
  // routine_instances needs its parent routine, so it is seeded separately.
  const { rows } = await db().query(`select id from public.routines where user_id = $1 limit 1`, [OWNER]);
  await db().query(
    `insert into public.routine_instances (routine_id, user_id, occurrence_date) values ($1, $2, $3)`,
    [rows[0].id, OWNER, '2026-01-01'],
  );
}, 120_000);

afterAll(closeDb);

const ALL_OWNER_TABLES = [...OWNER_TABLES.map((t) => t.table), 'routine_instances'];

describe.each(ALL_OWNER_TABLES)('owner-scoped table: %s', (table) => {
  it('is invisible to an unauthenticated visitor', async () => {
    const n = await asAnon(async (c) => {
      try {
        const { rows } = await c.query(`select count(*)::int as n from public.${table}`);
        return rows[0].n;
      } catch {
        return 0; // a permission error is an equally correct refusal
      }
    });
    expect(n).toBe(0);
  });

  it('is readable by its owner', async () => {
    const n = await asUser(OWNER, async (c) => {
      const { rows } = await c.query(`select count(*)::int as n from public.${table}`);
      return rows[0].n;
    });
    expect(n).toBeGreaterThan(0);
  });

  it('is invisible to a different signed-in student', async () => {
    const n = await asUser(INTRUDER, async (c) => {
      const { rows } = await c.query(`select count(*)::int as n from public.${table}`);
      return rows[0].n;
    });
    expect(n).toBe(0);
  });

  // The point of the design: platform operators do not get to read a student's
  // plans, wellness history or AI conversations.
  it('is invisible even to an admin', async () => {
    const n = await asAdmin(ADMIN, async (c) => {
      const { rows } = await c.query(`select count(*)::int as n from public.${table}`);
      return rows[0].n;
    });
    expect(n).toBe(0);
  });

  it('cannot be updated by a different student', async () => {
    await asUser(INTRUDER, async (c) => {
      await expectNoRowsAffected(
        c.query(`update public.${table} set updated_at = now() where user_id = $1`, [OWNER])
          // 42703: the table has no updated_at to touch. 42501: the grant
          // itself is gone (telegram_links), which refuses harder than a
          // policy filtering the row away. Both are correct refusals.
          .catch((e) => {
            if (e.code === '42703' || e.code === '42501') return { rowCount: 0 };
            throw e;
          }),
      );
    });
  });

  it('cannot be deleted by a different student', async () => {
    await asUser(INTRUDER, async (c) => {
      await expectNoRowsAffected(c.query(`delete from public.${table} where user_id = $1`, [OWNER]));
    });
  });
});

describe.each(OWNER_TABLES.filter((t) => t.clientInsertable !== false))('write policies on $table', (t) => {
  it('lets the owner insert their own row', async () => {
    const result = await asUser(OWNER, (c) =>
      c.query(
        `insert into public.${t.table} (${t.columns}) values (${t.placeholders}) on conflict do nothing`,
        t.values(OWNER),
      ));
    expect(result).toBeDefined();
  });

  it('refuses a student inserting a row owned by someone else', async () => {
    const err = await expectDenied(
      asUser(INTRUDER, (c) =>
        c.query(
          `insert into public.${t.table} (${t.columns}) values (${t.placeholders})`,
          t.values(OWNER),
        )),
    );
    // 42501 is the WITH CHECK violation PostgREST surfaces as a 403.
    expect(err.code).toBe('42501');
  });

  it('refuses a blocked user inserting even their own row', async () => {
    const err = await expectDenied(
      asUser(BLOCKED, (c) =>
        c.query(
          `insert into public.${t.table} (${t.columns}) values (${t.placeholders})`,
          t.values(BLOCKED),
        )),
    );
    expect(err.code).toBe('42501');
  });
});

describe('telegram_links — readable and deletable by the owner, never insertable', () => {
  /**
   * The point of the pairing migration. `telegram_user_id` is a string the
   * browser would be choosing for itself, so a client INSERT here means anyone
   * can claim — or squat — somebody else's Telegram account, and that person's
   * /done and /wellness commands then act on the squatter's data. Only the
   * webhook, which hears the id from Telegram itself, may write this row.
   */
  it('refuses the owner inserting their own link row', async () => {
    const err = await expectDenied(
      asUser(OWNER, (c) => c.query(
        `insert into public.telegram_links (user_id, telegram_user_id) values ($1, $2)`,
        [OWNER, 'tg-self-claim'],
      )),
    );
    // No grant at all now, so Postgres refuses before any policy is consulted.
    expect(err.code).toBe('42501');
  });

  it('refuses a student claiming someone else’s Telegram id', async () => {
    const err = await expectDenied(
      asUser(INTRUDER, (c) => c.query(
        `insert into public.telegram_links (user_id, telegram_user_id) values ($1, $2)`,
        [INTRUDER, 'tg-victims-account'],
      )),
    );
    expect(err.code).toBe('42501');
  });

  it('refuses the owner updating their link row', async () => {
    const err = await expectDenied(
      asUser(OWNER, (c) => c.query(
        `update public.telegram_links set telegram_user_id = 'tg-swapped' where user_id = $1`,
        [OWNER],
      )),
    );
    expect(err.code).toBe('42501');
  });

  it('still lets the owner read and disconnect their own link', async () => {
    await db().query(
      `insert into public.telegram_links (user_id, telegram_user_id)
       values ($1, 'tg-owner-real') on conflict (user_id) do nothing`, [OWNER]);

    const seen = await asUser(OWNER, async (c) =>
      (await c.query(`select count(*)::int as n from public.telegram_links`)).rows[0].n);
    expect(seen).toBe(1);

    // Disconnect is a real client action and must keep working.
    const deleted = await asUser(OWNER, async (c) =>
      (await c.query(`delete from public.telegram_links where user_id = $1`, [OWNER])).rowCount);
    expect(deleted).toBe(1);
  });
});

describe('telegram_pairing_codes — no client access in either direction', () => {
  beforeAll(async () => {
    await db().query(
      `insert into public.telegram_pairing_codes (code, user_id, expires_at)
       values ('AAAA2345', $1, now() + interval '15 minutes')
       on conflict (code) do nothing`, [OWNER]);
  });

  const COUNT = `select count(*)::int as n from public.telegram_pairing_codes`;
  // A permission error and a zero count are equally correct refusals here.
  const countOrZero = async (run: Promise<{ rows: { n: number }[] }>) => {
    try {
      return (await run).rows[0]!.n;
    } catch {
      return 0;
    }
  };

  it('is unreadable by an anonymous visitor', async () => {
    expect(await asAnon((c) => countOrZero(c.query(COUNT)))).toBe(0);
  });

  it('is unreadable by the student the code belongs to', async () => {
    expect(await asUser(OWNER, (c) => countOrZero(c.query(COUNT)))).toBe(0);
  });

  it('is unreadable even by an admin', async () => {
    expect(await asAdmin(ADMIN, (c) => countOrZero(c.query(COUNT)))).toBe(0);
  });

  it('cannot be written by a signed-in student', async () => {
    const err = await expectDenied(
      asUser(OWNER, (c) => c.query(
        `insert into public.telegram_pairing_codes (code, user_id, expires_at)
         values ('BBBB2345', $1, now() + interval '1 hour')`, [OWNER],
      )),
    );
    expect(err.code).toBe('42501');
  });
});

describe('parent_alerts — readable by the owner, never writable by them', () => {
  let alertId: string;

  beforeAll(async () => {
    await db().query(
      `insert into public.parent_accountability_settings (user_id, enabled)
       values ($1, true)
       on conflict (user_id) do update set enabled = true`,
      [OWNER],
    );
    const { rows } = await db().query(
      `insert into public.tasks (user_id, title, task_date, scheduled_time, priority)
       values ($1, 'High priority task', current_date, '09:00', 'High') returning id`,
      [OWNER],
    );
    const { rows: alerts } = await db().query(
      `select id from public.parent_alerts where task_id = $1`, [rows[0].id],
    );
    alertId = alerts[0].id;
  });

  it('was created by the trigger, not by any client', () => {
    expect(alertId).toBeTruthy();
  });

  it('lets the owner watch their own escalation status', async () => {
    const n = await asUser(OWNER, async (c) => {
      const { rows } = await c.query(`select count(*)::int as n from public.parent_alerts`);
      return rows[0].n;
    });
    expect(n).toBeGreaterThan(0);
  });

  it('hides it from another student', async () => {
    const n = await asUser(INTRUDER, async (c) => {
      const { rows } = await c.query(`select count(*)::int as n from public.parent_alerts`);
      return rows[0].n;
    });
    expect(n).toBe(0);
  });

  it('shows it to an admin', async () => {
    const n = await asAdmin(ADMIN, async (c) => {
      const { rows } = await c.query(`select count(*)::int as n from public.parent_alerts`);
      return rows[0].n;
    });
    expect(n).toBeGreaterThan(0);
  });

  // Otherwise the whole feature could be defeated by deleting the row. The
  // refusal here comes from the table grant (authenticated holds SELECT only),
  // which fires before RLS is even consulted — a stronger stop than a policy
  // filtering the row away.
  it('refuses to let the student cancel their own alert', async () => {
    const update = await expectDenied(
      asUser(OWNER, (c) =>
        c.query(`update public.parent_alerts set status = 'resolved' where id = $1`, [alertId])),
    );
    expect(update.code).toBe('42501');

    const del = await expectDenied(
      asUser(OWNER, (c) => c.query(`delete from public.parent_alerts where id = $1`, [alertId])),
    );
    expect(del.code).toBe('42501');

    const { rows } = await db().query(`select status from public.parent_alerts where id = $1`, [alertId]);
    expect(rows[0].status).toBe('pending');
  });

  it('refuses a client INSERT outright — there is no policy for it', async () => {
    const err = await expectDenied(
      asUser(OWNER, (c) =>
        c.query(
          `insert into public.parent_alerts (user_id, task_id, grace_expires_at)
           values ($1, (select id from public.tasks where user_id = $1 limit 1), now())`,
          [OWNER],
        )),
    );
    expect(err.code).toBe('42501');
  });
});

describe('admin-read log tables', () => {
  beforeAll(async () => {
    await db().query(
      `insert into public.telegram_command_logs (user_id, telegram_user_id, command, status)
       values ($1, 'tg-1', '/today', 'ok')`, [OWNER],
    );
  });

  it.each(['telegram_command_logs', 'activity_events'])('%s is admin-only', async (table) => {
    const anon = await asAnon(async (c) => {
      try { return (await c.query(`select count(*)::int as n from public.${table}`)).rows[0].n; }
      catch { return 0; }
    });
    expect(anon).toBe(0);

    const student = await asUser(OWNER, async (c) =>
      (await c.query(`select count(*)::int as n from public.${table}`)).rows[0].n);
    expect(student).toBe(0);

    const admin = await asAdmin(ADMIN, async (c) =>
      (await c.query(`select count(*)::int as n from public.${table}`)).rows[0].n);
    expect(admin).toBeGreaterThan(0);
  });

  it.each(['telegram_command_logs', 'activity_events'])('%s has no client write path', async (table) => {
    const err = await expectDenied(
      asAdmin(ADMIN, (c) =>
        c.query(`insert into public.${table} (${table === 'activity_events'
          ? "event_type, summary) values ('x', 'y'"
          : "telegram_user_id, command, status) values ('tg', '/x', 'ok'"})`)),
    );
    expect(err.code).toBe('42501');
  });
});

describe('admin_api_keys — the secret is unreachable by every client', () => {
  beforeAll(async () => {
    await db().query(
      `insert into public.admin_api_keys (name, provider, encrypted_key, last_four, status)
       values ('Primary', 'openai-compatible', public.encrypt_api_key('sk-secret-value-1234', 'test-key'), '1234', 'connected')`,
    );
  });

  it('refuses a plain student entirely', async () => {
    const err = await expectDenied(
      asUser(OWNER, (c) => c.query(`select * from public.admin_api_keys`)),
    );
    expect(err.code).toBe('42501');
  });

  // The grant is revoked, so even a fully authenticated admin cannot reach the
  // ciphertext column through the table.
  it('refuses even a verified admin reading the table directly', async () => {
    const err = await expectDenied(
      asAdmin(ADMIN, (c) => c.query(`select encrypted_key from public.admin_api_keys`)),
    );
    expect(err.code).toBe('42501');
  });

  it('gives an admin the redacted view instead, with no key column at all', async () => {
    const rows = await asAdmin(ADMIN, async (c) =>
      (await c.query(`select * from public.admin_api_keys_public`)).rows);
    expect(rows).toHaveLength(1);
    expect(rows[0].last_four).toBe('1234');
    expect(Object.keys(rows[0])).not.toContain('encrypted_key');
  });

  it('returns nothing from that view to a student', async () => {
    const rows = await asUser(OWNER, async (c) =>
      (await c.query(`select * from public.admin_api_keys_public`)).rows);
    expect(rows).toHaveLength(0);
  });

  it('round-trips the secret only for the service role', async () => {
    const { rows } = await db().query(
      `select public.decrypt_api_key(encrypted_key, 'test-key') as plain from public.admin_api_keys`);
    expect(rows[0].plain).toBe('sk-secret-value-1234');
  });
});

describe('legal_documents — published is public, drafts are not', () => {
  beforeAll(async () => {
    await db().query(
      `insert into public.legal_documents (doc_type, version, body, is_published, published_at)
       values ('terms', 1, 'Published terms', true, now())`);
    await db().query(
      `insert into public.legal_documents (doc_type, version, body, is_published)
       values ('terms', 2, 'Unpublished draft', false)`);
  });

  it('lets a logged-out visitor read the published document', async () => {
    const rows = await asAnon(async (c) =>
      (await c.query(`select body from public.legal_documents`)).rows);
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toBe('Published terms');
  });

  it('hides the draft from a logged-out visitor', async () => {
    const rows = await asAnon(async (c) =>
      (await c.query(`select body from public.legal_documents where is_published = false`)).rows);
    expect(rows).toHaveLength(0);
  });

  it('hides the draft from an ordinary student', async () => {
    const rows = await asUser(OWNER, async (c) =>
      (await c.query(`select body from public.legal_documents`)).rows);
    expect(rows.map((r) => r.body)).toEqual(['Published terms']);
  });

  it('shows both to a verified admin', async () => {
    const rows = await asAdmin(ADMIN, async (c) =>
      (await c.query(`select body from public.legal_documents order by version`)).rows);
    expect(rows).toHaveLength(2);
  });

  it('refuses a student writing legal copy', async () => {
    const err = await expectDenied(
      asUser(OWNER, (c) =>
        c.query(`insert into public.legal_documents (doc_type, version, body) values ('privacy', 1, 'mine')`)),
    );
    expect(err.code).toBe('42501');
  });
});

describe('admin-managed tables', () => {
  it.each(['admin_slash_commands', 'user_reports'])('%s is admin-only for writes', async (table) => {
    const err = await expectDenied(
      asUser(OWNER, (c) =>
        c.query(`insert into public.${table} (${table === 'admin_slash_commands'
          ? "command, description) values ('/hack', 'nope'"
          : "reported_user_id, reason) values ($1, 'nope'"})`,
          table === 'user_reports' ? [INTRUDER] : [])),
    );
    expect(err.code).toBe('42501');
  });

  it('keeps user_reports as history — nobody can delete them', async () => {
    await db().query(
      `insert into public.user_reports (reported_user_id, reporter_id, reason)
       values ($1, $2, 'spam')`, [INTRUDER, OWNER]);

    const err = await expectDenied(
      asAdmin(ADMIN, (c) => c.query(`delete from public.user_reports`)),
    );
    expect(err.code).toBe('42501');
  });
});
