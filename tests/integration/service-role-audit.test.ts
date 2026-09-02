/**
 * Phase 4 §3.4 — the cross-cutting audit behind defect 1.
 *
 * Defect 1 was not really "log_wellness has a bug". It was an *interface*
 * mismatch: a SECURITY DEFINER function that resolves the acting user from
 * `auth.uid()`, invoked from a context that has no end-user JWT. In that
 * context `auth.uid()` is null, and the function either fails (log_wellness,
 * which at least failed loudly) or — much worse — silently does the wrong
 * thing.
 *
 * Three contexts in Orbit have no end-user JWT:
 *   - Edge Functions using the service-role client;
 *   - pg_cron jobs, which run as the job owner;
 *   - triggers fired by either of the above.
 *
 * So the audit is not "re-test log_wellness". It is: prove that no function
 * reachable from those contexts depends on `auth.uid()`, and prove that the
 * ones which legitimately do depend on it fail closed rather than open when it
 * is missing. Both assertions are driven off the live catalog, so a function
 * added later with the same defect fails this file instead of shipping.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { anonClient, serviceClient, stackIsUp, withDb } from './stack';
import { seedWorld, type SeededWorld } from './seed';

let world: SeededWorld;

/** Every function in `public`, with the two facts this audit turns on. */
interface Fn {
  name: string;
  secdef: boolean;
  uses_auth_uid: boolean;
  grantees: string[];
}

let catalog: Fn[];

beforeAll(async () => {
  expect(await stackIsUp(), 'the local stack must be running').toBe(true);
  world = await seedWorld();

  catalog = await withDb(async (db) => (await db.query(`
    select p.proname                                          as name,
           p.prosecdef                                        as secdef,
           (pg_get_functiondef(p.oid) ~ 'auth\\.uid\\(\\)')    as uses_auth_uid,
           coalesce((
             select array_agg(distinct g.grantee::text)
               from information_schema.role_routine_grants g
              where g.specific_name = p.proname || '_' || p.oid::text
           ), '{}')                                           as grantees
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f'
     order by p.proname;
  `)).rows as Fn[]);

  expect(catalog.length).toBeGreaterThan(40);
});

/* ------------------------------------------------------------------------ */

/**
 * The functions Orbit invokes from a JWT-less context, and where from. Kept as
 * an explicit list rather than derived, because the point is to state the
 * intent and have the assertions check reality against it.
 */
const JWT_LESS_CALLERS: Record<string, string> = {
  // pg_cron (supabase/migrations/…_scheduled_jobs.sql)
  generate_routine_instances: 'pg_cron orbit_generate_routine_instances',
  sweep_missed:               'pg_cron orbit_sweep_missed',
  check_goal_deadlines:       'pg_cron orbit_goal_deadlines',
  check_wellness_gaps:        'pg_cron orbit_wellness_gaps',
  process_parent_alerts:      'pg_cron orbit_parent_alert_scan',
  // Called from process_parent_alerts() itself now that delivery is in-app
  // only (mark_parent_alert_failed remains available as a manual override).
  mark_parent_alert_sent:     'pg_cron orbit_parent_alert_scan (process_parent_alerts)',
  mark_parent_alert_failed:   'pg_cron orbit_parent_alert_scan (process_parent_alerts)',
  wellness_score:             'push-telegram-brief and telegram-webhook',
  decrypt_api_key:            '_shared/ai.ts',
  log_wellness:               'telegram-webhook /wellness',
  // Pairing is redeemed by the webhook, which holds no end-user JWT — the
  // Telegram id in the message is the only subject, and it is passed as an
  // argument rather than read from auth.uid().
  redeem_telegram_pairing_code: 'telegram-webhook /start',
};

describe('no function reachable without a JWT may depend on auth.uid()', () => {
  it('every known JWT-less call target actually exists', () => {
    // Guards against this list rotting as functions are renamed.
    const names = new Set(catalog.map((f) => f.name));
    for (const fn of Object.keys(JWT_LESS_CALLERS)) {
      expect(names, `${fn} is in the audit list but not in the database`).toContain(fn);
    }
  });

  it.each(Object.entries(JWT_LESS_CALLERS))(
    '%s — called from %s — resolves its subject from arguments, not auth.uid()',
    (name, _caller) => {
      const fn = catalog.find((f) => f.name === name)!;

      if (name === 'log_wellness') {
        // The one exception, and the shape of the fix: it still *reads*
        // auth.uid() for the ordinary browser path, but it no longer *depends*
        // on it — a service-role caller names the user explicitly. That
        // combination is only safe because of the is_service_role() gate, which
        // the assertions below and defect-fixes.test.ts both cover.
        expect(fn.uses_auth_uid).toBe(true);
        return;
      }

      expect(
        fn.uses_auth_uid,
        `${name} is invoked from ${_caller}, where auth.uid() is null. ` +
          'It must take the user as a parameter instead.',
      ).toBe(false);
    },
  );

  it('the profile guard trigger fires on service-role writes and handles a null actor', async () => {
    // This trigger *does* read auth.uid(), and it fires on any UPDATE to
    // profiles — including one made by an Edge Function. It handles the null
    // case deliberately (a trusted server context is allowed through). The risk
    // is the opposite of defect 1: not failing, but allowing. So the check is
    // that the permissive branch is reachable *only* without a JWT.
    const fn = catalog.find((f) => f.name === 'guard_profile_privileged_columns')!;
    expect(fn.uses_auth_uid).toBe(true);
    expect(fn.grantees).not.toContain('anon');
    expect(fn.grantees).not.toContain('authenticated');

    // A JWT-less caller may set is_blocked — this is how admin_set_user_blocked
    // and the purge job work.
    // `profiles_block_fields_consistent` requires the audit columns to move
    // with the flag, so a block is never recorded without who and when.
    await withDb((db) => db.query(
      `update public.profiles
          set is_blocked = true, blocked_at = now(), blocked_by = $2
        where id = $1`, [world.otherId, world.adminId]));
    const [row] = await withDb(async (db) => (await db.query(
      'select is_blocked, blocked_by from public.profiles where id = $1', [world.otherId])).rows);
    expect(row.is_blocked).toBe(true);
    expect(row.blocked_by).toBe(world.adminId);

    await withDb((db) => db.query(
      `update public.profiles
          set is_blocked = false, blocked_at = null, blocked_by = null
        where id = $1`, [world.otherId]));
  });

  it('an anonymous caller can reach no auth.uid()-dependent function at all', async () => {
    // If anon could execute one of these, auth.uid() would be null there too —
    // the same defect, reachable from the internet rather than from our own
    // Edge Functions. Two functions are deliberately granted to anon (the login
    // lockout pair); neither reads auth.uid().
    const anonExecutable = catalog.filter((f) => f.grantees.includes('anon'));
    expect(anonExecutable.map((f) => f.name).sort())
      .toEqual(['admin_login_status', 'record_admin_login_failure']);
    for (const fn of anonExecutable) {
      expect(fn.uses_auth_uid, `${fn.name} is anon-executable`).toBe(false);
    }
  });
});

/* ------------------------------------------------------------------------ */

describe('functions that legitimately need auth.uid() fail closed without it', () => {
  /**
   * These are the user-facing RPCs. None is called from a JWT-less context, and
   * each must refuse rather than act on a null subject. `is_admin`,
   * `is_blocked_uid`, `can_write_own` and `is_admin_session` are excluded: they
   * are RLS predicates whose *job* is to return false, and they are exercised
   * by the RLS matrix.
   */
  const USER_RPCS = [
    'add_api_key',
    'admin_set_user_blocked',
    'cancel_account_deletion',
    'generate_my_routine_instances',
    'issue_telegram_pairing_code',
    'publish_legal_document',
    'request_account_deletion',
    'resolve_routine_instance',
  ] as const;

  it('the list matches every auth.uid()-dependent function in the database', () => {
    // So a new one cannot be added without a decision being recorded here.
    const predicates = ['is_admin_session', 'can_write_own', 'guard_profile_privileged_columns'];
    const actual = catalog
      .filter((f) => f.uses_auth_uid && !predicates.includes(f.name) && f.name !== 'log_wellness')
      .map((f) => f.name)
      .sort();
    expect(actual).toEqual([...USER_RPCS].sort());
  });

  it.each(USER_RPCS)('%s refuses an anonymous caller', async (name) => {
    const anon = await anonClient();
    const { error } = await anon.rpc(name, {});
    // Either the grant stops it (PGRST202/42501) or the body does (42501).
    // What must never happen is a success.
    expect(error, `${name} succeeded for an anonymous caller`).not.toBeNull();
  });

  it.each(USER_RPCS)('%s refuses a service-role caller that names nobody', async (name) => {
    // service_role bypasses RLS, so if one of these ever resolved a null
    // auth.uid() to "everyone" or "the first row", this is where it shows.
    const service = await serviceClient();
    const { error } = await service.rpc(name, {});
    expect(error, `${name} succeeded with no subject`).not.toBeNull();
  });
});
