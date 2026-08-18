import type {
  ActivityEventsRow, AdminSlashCommandsRow, ApiKeyStatus, UserRole,
} from '@/lib/types/database';
import { db, notifyChanged, nowISO } from './store';
import { fixtureId } from './ids';
import { resolveFixture } from './latency';

/**
 * The Super Admin surface.
 *
 * The shapes here mirror the aggregate RPCs, NOT direct table reads. That is a
 * consequence of the Phase 1 RLS design rather than a stylistic choice: the
 * thirteen owner-scoped tables are owner-only with no admin override, so an
 * admin genuinely cannot read another student's tasks or wellness history. Any
 * screen designed around "fetch this user's tasks" would be unbuildable in
 * Phase 3.
 *
 * PHASE 3 MAP
 *   getPlatformKpis      -> supabase.rpc('admin_platform_kpis')
 *   searchUsers          -> supabase.rpc('admin_search_users', { p_query, p_limit })
 *   setUserBlocked       -> supabase.rpc('admin_set_user_blocked', { p_user_id, p_blocked })
 *   listApiKeys          -> supabase.from('admin_api_keys_public').select('*')
 *                            (the redacted VIEW — the table itself has no client grant,
 *                             so `encrypted_key` is unreachable even for an admin)
 *   addApiKey            -> supabase.rpc('add_api_key', { p_name, p_provider, p_plaintext_key,
 *                                                          p_encryption_key, p_status })
 *                            which returns the redacted row, never the key
 *   removeApiKey         -> supabase.from('admin_api_keys').update({ status: 'revoked' }).eq('id', id)
 *   listSlashCommands    -> supabase.rpc('admin_slash_command_usage')   [usage is derived]
 *   upsertSlashCommand   -> supabase.from('admin_slash_commands').insert/update
 *   deleteSlashCommand   -> supabase.from('admin_slash_commands').delete().eq('id', id)
 *   subscribeActivity    -> supabase.channel('activity').on('postgres_changes',
 *                             { event: 'INSERT', schema: 'public', table: 'activity_events' }, cb)
 *
 * Every one of these requires an aal2 session: is_admin_session() demands the
 * JWT's `aal` claim be 'aal2', so a password-only admin session gets nothing.
 */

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
  return resolveFixture<PlatformKpis>(
    {
      registered_users: 1248,
      blocked_users: 3,
      onboarded_users: 1189,
      active_today: 187,
      active_this_week: 642,
      interactions_today: 4820,
      ai_requests_today: 361,
      telegram_connected: 418,
      flagged_users: 4,
      avg_session_seconds: 512,
      deletion_pending: 2,
      new_users_24h: 32,
    },
    {
      registered_users: 0, blocked_users: 0, onboarded_users: 0, active_today: 0,
      active_this_week: 0, interactions_today: 0, ai_requests_today: 0,
      telegram_connected: 0, flagged_users: 0, avg_session_seconds: 0,
      deletion_pending: 0, new_users_24h: 0,
    },
  );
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

const PLATFORM_USERS: AdminUserRow[] = [
  { id: 'u-1', full_name: 'Ananya Rao', college_email: 'ananya.rao@vitstudent.ac.in', college: 'VIT Vellore', role: 'student', is_blocked: false, onboarded_at: '2026-06-02T09:00:00Z', created_at: '2026-06-02T09:00:00Z', telegram_connected: true, interaction_count: 1284, open_reports: 0 },
  { id: 'u-2', full_name: 'Rohit Menon', college_email: 'rohit.menon@vitstudent.ac.in', college: 'VIT Vellore', role: 'student', is_blocked: false, onboarded_at: '2026-05-19T09:00:00Z', created_at: '2026-05-19T09:00:00Z', telegram_connected: false, interaction_count: 402, open_reports: 3 },
  { id: 'u-3', full_name: 'Priya Nair', college_email: 'priya.nair@vitstudent.ac.in', college: 'NIT Trichy', role: 'student', is_blocked: false, onboarded_at: '2026-07-11T09:00:00Z', created_at: '2026-07-11T09:00:00Z', telegram_connected: true, interaction_count: 912, open_reports: 0 },
  { id: 'u-4', full_name: 'Karthik Iyer', college_email: 'karthik.iyer@vitstudent.ac.in', college: 'VIT Vellore', role: 'student', is_blocked: false, onboarded_at: null, created_at: '2026-04-02T09:00:00Z', telegram_connected: false, interaction_count: 41, open_reports: 0 },
  { id: 'u-5', full_name: 'Sana Qureshi', college_email: 'sana.q@vitstudent.ac.in', college: 'BITS Pilani', role: 'student', is_blocked: true, onboarded_at: '2026-03-08T09:00:00Z', created_at: '2026-03-08T09:00:00Z', telegram_connected: false, interaction_count: 233, open_reports: 1 },
];

let platformUsers = [...PLATFORM_USERS];

export function resetAdminFixtures(): void {
  platformUsers = PLATFORM_USERS.map((u) => ({ ...u }));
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
  const q = query.trim().toLowerCase();
  const rows = platformUsers
    .filter((u) => !q || u.full_name.toLowerCase().includes(q) || u.college_email.toLowerCase().includes(q))
    .slice(0, limit);
  return resolveFixture(rows, []);
}

export async function setUserBlocked(userId: string, blocked: boolean): Promise<AdminUserRow> {
  const row = platformUsers.find((u) => u.id === userId);
  if (!row) throw new Error('user not found');
  row.is_blocked = blocked;
  if (blocked) row.telegram_connected = false;
  notifyChanged();
  return resolveFixture(row);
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
  const rows: AdminApiKeyPublic[] = db().admin_api_keys.map((k) => ({
    id: k.id, name: k.name, provider: k.provider, last_four: k.last_four, status: k.status,
    last_called_at: k.last_called_at, last_call_ms: k.last_call_ms,
    failure_count: k.failure_count, created_at: k.created_at, updated_at: k.updated_at,
  }));
  return resolveFixture(rows, []);
}

/**
 * Adding a key takes the plaintext exactly once and returns only the redacted
 * row. There is deliberately no path anywhere in this codebase that shows a
 * full key back after creation.
 */
export async function addApiKey(input: {
  name: string; provider: string | null; plaintext_key: string; status: ApiKeyStatus;
}): Promise<AdminApiKeyPublic> {
  const now = nowISO();
  const row = {
    id: fixtureId('akey'),
    name: input.name,
    provider: input.provider,
    encrypted_key: '(never exposed to any client)',
    last_four: input.plaintext_key.slice(-4),
    status: input.status,
    last_called_at: null,
    last_call_ms: null,
    failure_count: 0,
    created_by: null,
    created_at: now,
    updated_at: now,
  };
  db().admin_api_keys.push(row);
  notifyChanged();
  const { encrypted_key: _omitted, created_by: _createdBy, ...redacted } = row;
  return resolveFixture(redacted);
}

export async function removeApiKey(id: string): Promise<void> {
  const store = db();
  const i = store.admin_api_keys.findIndex((k) => k.id === id);
  if (i >= 0) store.admin_api_keys.splice(i, 1);
  notifyChanged();
  return resolveFixture(undefined);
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

const USAGE: Record<string, number> = {
  '/today': 1904, '/pending': 1120, '/done': 2671, '/wellness': 1488, '/help': 640, '/streak': 203,
};

export async function listSlashCommands(): Promise<SlashCommandUsage[]> {
  const rows = db()
    .admin_slash_commands.map((c) => ({
      id: c.id, command: c.command, description: c.description,
      is_enabled: c.is_enabled, usage_count: USAGE[c.command] ?? 0,
    }))
    .sort((a, b) => a.command.localeCompare(b.command));
  return resolveFixture(rows, []);
}

export async function upsertSlashCommand(input: {
  id?: string; command: string; description: string; is_enabled: boolean;
}): Promise<AdminSlashCommandsRow> {
  const store = db();
  const existing = input.id ? store.admin_slash_commands.find((c) => c.id === input.id) : undefined;
  if (existing) {
    Object.assign(existing, {
      command: input.command, description: input.description,
      is_enabled: input.is_enabled, updated_at: nowISO(),
    });
    notifyChanged();
    return resolveFixture(existing);
  }
  const row: AdminSlashCommandsRow = {
    id: fixtureId('scmd'), command: input.command, description: input.description,
    is_enabled: input.is_enabled, created_at: nowISO(), updated_at: nowISO(),
  };
  store.admin_slash_commands.push(row);
  notifyChanged();
  return resolveFixture(row);
}

export async function deleteSlashCommand(id: string): Promise<void> {
  const store = db();
  const i = store.admin_slash_commands.findIndex((c) => c.id === id);
  if (i >= 0) store.admin_slash_commands.splice(i, 1);
  notifyChanged();
  return resolveFixture(undefined);
}

// --- realtime activity feed ------------------------------------------------
export async function listActivity(limit = 20): Promise<ActivityEventsRow[]> {
  const rows = [...db().activity_events]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, limit);
  return resolveFixture(rows, []);
}

const LIVE_EVENTS: [string, string, string | null][] = [
  ['task_completed', 'Task completed: Read 20 pages', 'priority Low, source manual'],
  ['telegram_command', 'Viewed today via Telegram', '/today'],
  ['signup', 'Meera Krishnan signed up', 'meera.k@vitstudent.ac.in'],
  ['ai_review_generated', 'weekly AI review generated', '388ms'],
  ['routine_created', 'Routine created: Evening wind-down', 'daily at 22:30'],
  ['task_completed', 'Task completed: Gym', 'priority Normal, source routine'],
];

/**
 * Stands in for `supabase.channel(...).on('postgres_changes', ...)`.
 *
 * Deliberately shaped as a subscription with an unsubscribe function rather
 * than a polling loop, because that is the shape Phase 3 needs — swapping it
 * means replacing the body, not restructuring the caller.
 */
export function subscribeActivity(
  onEvent: (event: ActivityEventsRow) => void,
  intervalMs = 4000,
): () => void {
  let i = 0;
  const timer = setInterval(() => {
    const seed = LIVE_EVENTS[i % LIVE_EVENTS.length]!;
    i += 1;
    onEvent({
      id: fixtureId('actv'),
      event_type: seed[0],
      user_id: null,
      summary: seed[1],
      detail: seed[2],
      created_at: nowISO(),
    });
  }, intervalMs);
  return () => clearInterval(timer);
}

// --- analytics -------------------------------------------------------------
export interface AnalyticsSeries {
  labels: string[];
  interactions: number[];
  aiRequests: number[];
  registered: number[];
  activeDaily: number[];
}

export async function getAnalytics(): Promise<AnalyticsSeries> {
  return resolveFixture<AnalyticsSeries>(
    {
      labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      interactions: [62, 71, 68, 80, 76, 44, 58],
      aiRequests: [28, 34, 31, 42, 38, 19, 25],
      registered: [55, 58, 61, 66, 70, 72, 78],
      activeDaily: [41, 48, 45, 57, 52, 30, 39],
    },
    { labels: [], interactions: [], aiRequests: [], registered: [], activeDaily: [] },
  );
}
