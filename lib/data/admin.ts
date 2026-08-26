import type {
  ActivityEventsRow, AdminSlashCommandsRow, ApiKeyStatus, UserRole,
} from '@/lib/types/database';
import {
  DataError, NotFoundError, requireAffected, supabase, unwrap,
} from '@/lib/supabase/client';
import { addDays, today } from '@/lib/utils/date';

/**
 * The Super Admin surface.
 *
 * The shapes here mirror the aggregate RPCs, NOT direct table reads. That is a
 * consequence of the Phase 1 RLS design rather than a stylistic choice: the
 * thirteen owner-scoped tables are owner-only with no admin override, so an
 * admin genuinely cannot read another student's tasks or wellness history. Any
 * screen designed around "fetch this user's tasks" would be unbuildable.
 *
 * Every one of these requires an admin session: is_admin_session() demands
 * `profiles.role = 'admin'`, so a non-admin caller gets a 42501 from the
 * database, not a partial view. There is no second factor — email and
 * password are the whole flow.
 */

/** Every admin RPC refuses the same way; this turns that into one user-facing state. */
export class AdminAccessError extends DataError {
  constructor() {
    super('This needs an admin session. Sign in again and try once more.', '42501');
    this.name = 'AdminAccessError';
  }
}

function adminError(error: { message: string; code?: string | null }): DataError {
  if (error.code === '42501' || /admin privileges required/i.test(error.message)) {
    return new AdminAccessError();
  }
  return new DataError(error.message, error.code ?? null);
}

// --- KPIs ------------------------------------------------------------------
export interface PlatformKpis {
  registered_users: number;
  blocked_users: number;
  onboarded_users: number;
  active_today: number;
  active_this_week: number;
  interactions_today: number;
  ai_requests_today: number;
  telegram_connected: number;
  flagged_users: number;
  avg_session_seconds: number;
  deletion_pending: number;
  new_users_24h: number;
}

export async function getPlatformKpis(): Promise<PlatformKpis> {
  const { data, error } = await supabase().rpc('admin_platform_kpis');
  if (error) throw adminError(error);
  return data as PlatformKpis;
}

// --- users -----------------------------------------------------------------
/** Mirrors one row of `admin_search_users`. */
export interface AdminUserRow {
  id: string;
  full_name: string;
  college_email: string;
  college: string | null;
  role: UserRole;
  is_blocked: boolean;
  onboarded_at: string | null;
  created_at: string;
  telegram_connected: boolean;
  interaction_count: number;
  open_reports: number;
}

/** Derived label the UI shows as a status chip. */
export type AdminUserStatus = 'Active' | 'Flagged' | 'Dormant' | 'Blocked';

export function userStatus(user: AdminUserRow): AdminUserStatus {
  if (user.is_blocked) return 'Blocked';
  if (user.open_reports > 0) return 'Flagged';
  if (!user.onboarded_at) return 'Dormant';
  return 'Active';
}

export async function searchUsers(query = '', limit = 50): Promise<AdminUserRow[]> {
  const { data, error } = await supabase().rpc('admin_search_users', {
    p_query: query.trim(), p_limit: limit,
  });
  if (error) throw adminError(error);
  // The RPC returns bigint counts, which PostgREST renders as JSON numbers
  // already — but they arrive as strings if they ever exceed 2^53, so they are
  // coerced rather than trusted to be numeric.
  return ((data ?? []) as AdminUserRow[]).map((u) => ({
    ...u,
    interaction_count: Number(u.interaction_count),
    open_reports: Number(u.open_reports),
  }));
}

export async function setUserBlocked(userId: string, blocked: boolean): Promise<AdminUserRow> {
  const { data, error } = await supabase().rpc('admin_set_user_blocked', {
    p_user_id: userId, p_blocked: blocked,
  });
  if (error) throw adminError(error);

  const profile = data as { college_email?: string } | null;
  if (!profile?.college_email) throw new NotFoundError('That user');

  // The RPC returns the profiles row, but the screen's row type carries derived
  // columns (telegram_connected, interaction_count, open_reports) that only
  // admin_search_users computes. Reading the row back through the search RPC —
  // by the email the RPC just returned, so it is an exact lookup rather than a
  // scan of the first page — keeps this function's return shape identical to
  // Phase 2's.
  const found = (await searchUsers(profile.college_email)).find((u) => u.id === userId);
  if (!found) throw new NotFoundError('That user');
  return found;
}

// --- API keys --------------------------------------------------------------
/** Mirrors a row of the `admin_api_keys_public` view. `encrypted_key` is absent by design. */
export interface AdminApiKeyPublic {
  id: string;
  name: string;
  provider: string | null;
  last_four: string;
  status: ApiKeyStatus;
  last_called_at: string | null;
  last_call_ms: number | null;
  failure_count: number;
  created_at: string;
  updated_at: string;
}

export async function listApiKeys(): Promise<AdminApiKeyPublic[]> {
  // The redacted VIEW, never the table. `admin_api_keys` has no client grant at
  // all, so `encrypted_key` is unreachable even for a signed-in admin.
  return unwrap<AdminApiKeyPublic[]>(
    await supabase()
      .from('admin_api_keys_public')
      .select('*')
      .order('created_at', { ascending: false }),
    'The API keys',
  );
}

/**
 * Adding a key takes the plaintext exactly once and returns only the redacted
 * row. There is deliberately no path anywhere in this codebase that shows a full
 * key back after creation.
 *
 * This is the one data-layer function that does not call Supabase directly.
 * `add_api_key(...)` takes the symmetric encryption key as an argument, and
 * `ORBIT_ENCRYPTION_KEY` must never reach a browser bundle — sending it from
 * here would put it in the page's JavaScript and in the request body of every
 * user who opens the API-keys screen. The route handler holds it server-side and
 * forwards the admin's own access token, so `is_admin_session()` still evaluates
 * that admin's real session. The service-role key is not involved: this route
 * elevates nothing, it only keeps one secret off the client.
 */
export async function addApiKey(input: {
  name: string; provider: string | null; plaintext_key: string; status: ApiKeyStatus;
}): Promise<AdminApiKeyPublic> {
  const { data: sessionData } = await supabase().auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) throw new AdminAccessError();

  const response = await fetch('/api/admin/api-keys', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(input),
  });

  const body = (await response.json().catch(() => null)) as
    | { key?: Partial<AdminApiKeyPublic>; error?: string; message?: string }
    | null;

  if (!response.ok || !body?.key) {
    if (response.status === 401 || response.status === 403) throw new AdminAccessError();
    throw new DataError(body?.message ?? 'That key could not be added.');
  }

  // `add_api_key` returns only the six columns it is safe to return. The
  // remaining fields on the view row are call statistics, and their values for a
  // key created a moment ago are known exactly — it has never been called.
  const key = body.key;
  return {
    id: key.id!,
    name: key.name!,
    provider: key.provider ?? null,
    last_four: key.last_four!,
    status: key.status!,
    created_at: key.created_at!,
    updated_at: key.updated_at ?? key.created_at!,
    last_called_at: null,
    last_call_ms: null,
    failure_count: 0,
  };
}

/**
 * Phase 4 closes the Phase 3 gap here.
 *
 * The §2 integration map specified
 * `from('admin_api_keys').update({ status: 'revoked' })`, and that path does not
 * exist: Phase 1's `revoke all on public.admin_api_keys from anon, authenticated`
 * removed every client grant on the table, deliberately, so that `encrypted_key`
 * is unreachable from any browser. Writes are therefore impossible too, and
 * Phase 1 shipped `add_api_key()` without a matching revoke function, so the
 * UI's Remove action had nothing behind it. Phase 4 closes that with
 * `revoke_api_key(uuid)` — a SECURITY DEFINER RPC gated on `is_admin_session()`,
 * mirroring `add_api_key()` exactly. The table grant stays revoked.
 *
 * Two properties matter and are covered by tests:
 *   - it revokes rather than deletes, so the call history stays as an audit
 *     trail and `listApiKeys()` still returns the row, now `revoked`;
 *   - it returns only the redacted columns, never `encrypted_key`, so the
 *     ciphertext remains unreachable from any client grant.
 *
 * An id that matches nothing updates nothing and returns no rows. That is a
 * no-op, not an error: the desired end state (that key is not usable) already
 * holds, and reporting failure would be misleading.
 */
export async function removeApiKey(id: string): Promise<void> {
  unwrap(await supabase().rpc('revoke_api_key', { p_id: id }), 'That API key');
}

// --- slash commands --------------------------------------------------------
/** Mirrors a row of `admin_slash_command_usage()`. Usage is derived, never stored. */
export interface SlashCommandUsage {
  id: string;
  command: string;
  description: string;
  is_enabled: boolean;
  usage_count: number;
}

export async function listSlashCommands(): Promise<SlashCommandUsage[]> {
  const { data, error } = await supabase().rpc('admin_slash_command_usage');
  if (error) throw adminError(error);

  const usage = (data ?? []) as {
    command: string; description: string; is_enabled: boolean; usage_count: number;
  }[];
  if (usage.length === 0) return [];

  // The usage RPC returns no id — it is keyed by command. The screen needs the
  // row id to edit and delete, so the ids come from the table (which admins can
  // read) and are joined on the command string, which is unique.
  const rows = unwrap<{ id: string; command: string }[]>(
    await supabase().from('admin_slash_commands').select('id, command'),
    'The slash commands',
  );
  const idByCommand = new Map(rows.map((r) => [r.command, r.id]));

  return usage.map((u) => ({
    id: idByCommand.get(u.command) ?? u.command,
    command: u.command,
    description: u.description,
    is_enabled: u.is_enabled,
    usage_count: Number(u.usage_count),
  }));
}

export async function upsertSlashCommand(input: {
  id?: string; command: string; description: string; is_enabled: boolean;
}): Promise<AdminSlashCommandsRow> {
  const { id, ...values } = input;

  if (id) {
    const rows = unwrap<AdminSlashCommandsRow[]>(
      await supabase().from('admin_slash_commands').update(values).eq('id', id).select('*'),
      'That command',
    );
    return requireAffected(rows, 'That command');
  }

  return unwrap<AdminSlashCommandsRow>(
    await supabase().from('admin_slash_commands').insert(values).select('*').single(),
    'That command',
  );
}

export async function deleteSlashCommand(id: string): Promise<void> {
  const rows = unwrap<{ id: string }[]>(
    await supabase().from('admin_slash_commands').delete().eq('id', id).select('id'),
    'That command',
  );
  requireAffected(rows, 'That command');
}

// --- realtime activity feed ------------------------------------------------
export async function listActivity(limit = 20): Promise<ActivityEventsRow[]> {
  return unwrap<ActivityEventsRow[]>(
    await supabase()
      .from('activity_events')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit),
    'The activity feed',
  );
}

/**
 * The same four buckets Real-Time Data groups its feed into (§ AdminRealtimeScreen),
 * reused here so "where interactions happen" and "most-used features" read the
 * platform the same way the live feed does rather than inventing a second
 * taxonomy. Counted over whatever sample of `activity_events` the caller
 * fetched — recent history, not an all-time total.
 */
export interface ActivityCategoryCount {
  id: string;
  label: string;
  count: number;
}

const ACTIVITY_CATEGORIES: { id: string; label: string; types: string[] }[] = [
  { id: 'tasks', label: 'Planner (tasks)', types: ['task_completed'] },
  { id: 'routines', label: 'Routines', types: ['routine_created', 'routine_missed'] },
  { id: 'telegram', label: 'Telegram', types: ['telegram_command', 'telegram_brief_pushed'] },
  { id: 'ai', label: 'AI Review & Buddy', types: ['ai_review_generated'] },
  { id: 'account', label: 'Sign-ups & sessions', types: ['signup', 'session_started'] },
];

export function categorizeActivity(events: { event_type: string }[]): ActivityCategoryCount[] {
  return ACTIVITY_CATEGORIES
    .map((c) => ({ id: c.id, label: c.label, count: events.filter((e) => c.types.includes(e.event_type)).length }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Live INSERTs on `activity_events`, which Phase 1 added to the
 * `supabase_realtime` publication.
 *
 * Realtime respects RLS: the channel only delivers rows the subscriber's own
 * JWT can select, so a student subscribing to this channel receives nothing
 * rather than being refused loudly. That is the correct behaviour and §6.4 tests
 * it — a non-admin gets an empty stream, not other people's activity.
 *
 * The second parameter is retained from Phase 2's signature (it was the fixture
 * poll interval) so every caller compiles unchanged; it is unused here because a
 * real subscription is push-based.
 */
export function subscribeActivity(
  onEvent: (event: ActivityEventsRow) => void,
  _intervalMs = 4000,
): () => void {
  void _intervalMs;

  const channel = supabase()
    .channel('activity')
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'activity_events' },
      (payload) => onEvent(payload.new as ActivityEventsRow),
    )
    .subscribe();

  return () => {
    void supabase().removeChannel(channel);
  };
}

// --- analytics -------------------------------------------------------------
export interface AnalyticsSeries {
  labels: string[];
  interactions: number[];
  aiRequests: number[];
  registered: number[];
  activeDaily: number[];
}

interface TimeseriesRow {
  day: string;
  interactions: number;
  ai_requests: number;
  active_users: number;
  registered: number;
}

/**
 * Backed by `admin_engagement_timeseries` — the one backend function added in
 * Phase 3. See the migration for exactly what each series counts and why the
 * definitions match `admin_platform_kpis()` rather than being chosen freely.
 *
 * The default window is the last 7 days, which is what both screens plot and
 * what Phase 2's fixture returned, so the charts keep their shape.
 */
export async function getAnalytics(
  from = addDays(today(), -6),
  to = today(),
): Promise<AnalyticsSeries> {
  const { data, error } = await supabase().rpc('admin_engagement_timeseries', {
    p_start_date: from, p_end_date: to,
  });
  if (error) throw adminError(error);

  const rows = (data ?? []) as TimeseriesRow[];
  return {
    // Weekday initials for a week-long window; a longer one would repeat them,
    // so anything past 7 days falls back to the date.
    labels: rows.map((r) =>
      rows.length <= 7
        ? new Date(`${r.day}T00:00:00Z`).toLocaleDateString('en-US', {
            weekday: 'short', timeZone: 'UTC',
          })
        : r.day.slice(5),
    ),
    interactions: rows.map((r) => Number(r.interactions)),
    aiRequests: rows.map((r) => Number(r.ai_requests)),
    registered: rows.map((r) => Number(r.registered)),
    activeDaily: rows.map((r) => Number(r.active_users)),
  };
}
