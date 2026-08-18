import type {
  GoalsRow, GoalKind, ParentAccountabilitySettingsRow, ParentGracePeriod,
  ParentPriorityThreshold, ProfilesRow,
} from '@/lib/types/database';
import { db, notifyChanged, nowISO } from './store';
import { fixtureId, FIXTURE_USER_ID } from './ids';
import { resolveFixture } from './latency';

/**
 * Profile, goals and Parent Accountability.
 *
 * PHASE 3 MAP
 *   getProfile              -> supabase.from('profiles').select('*').eq('id', user.id).single()
 *   updateProfile           -> supabase.from('profiles').update(patch).eq('id', user.id)
 *                              (role / is_blocked are rejected by a database trigger — the
 *                               form must never offer them)
 *   completeOnboarding      -> supabase.from('profiles').update({ onboarded_at: new Date() })
 *   requestAccountDeletion  -> supabase.rpc('request_account_deletion')
 *   cancelAccountDeletion   -> supabase.rpc('cancel_account_deletion')
 *   listGoals / createGoal / updateGoal / deleteGoal -> from('goals') CRUD
 *   getParentSettings       -> from('parent_accountability_settings').select().maybeSingle()
 *   updateParentSettings    -> from('parent_accountability_settings').upsert({...})
 *   uploadAvatar            -> supabase.storage.from('avatars').upload(`${user.id}/${file.name}`, file)
 *                              then profiles.update({ avatar_url })
 */

export async function getProfile(): Promise<ProfilesRow> {
  const row = db().profiles.find((p) => p.id === FIXTURE_USER_ID)!;
  return resolveFixture(row);
}

export interface ProfilePatch {
  full_name?: string;
  college?: string | null;
  course_and_year?: string | null;
  avatar_url?: string | null;
}

export async function updateProfile(patch: ProfilePatch): Promise<ProfilesRow> {
  const row = db().profiles.find((p) => p.id === FIXTURE_USER_ID)!;
  Object.assign(row, patch, { updated_at: nowISO() });
  notifyChanged();
  return resolveFixture(row);
}

export async function completeOnboarding(): Promise<ProfilesRow> {
  const row = db().profiles.find((p) => p.id === FIXTURE_USER_ID)!;
  row.onboarded_at = nowISO();
  row.updated_at = nowISO();
  notifyChanged();
  return resolveFixture(row);
}

export async function requestAccountDeletion(): Promise<ProfilesRow> {
  const row = db().profiles.find((p) => p.id === FIXTURE_USER_ID)!;
  row.deletion_requested_at = nowISO();
  notifyChanged();
  return resolveFixture(row);
}

export async function cancelAccountDeletion(): Promise<ProfilesRow> {
  const row = db().profiles.find((p) => p.id === FIXTURE_USER_ID)!;
  row.deletion_requested_at = null;
  notifyChanged();
  return resolveFixture(row);
}

/**
 * Avatar upload. The bucket's real constraints are enforced here so the UI
 * refuses the same files Storage would: images only, 5MB ceiling.
 */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

export async function uploadAvatar(file: File): Promise<string> {
  if (!AVATAR_MIME_TYPES.includes(file.type)) {
    throw new Error('That file type is not supported. Use a PNG, JPEG, WebP or GIF image.');
  }
  if (file.size > AVATAR_MAX_BYTES) {
    throw new Error('That image is over 5MB. Choose a smaller file.');
  }
  const url = `${FIXTURE_USER_ID}/${file.name}`;
  await updateProfile({ avatar_url: url });
  return resolveFixture(url);
}

// --- goals -----------------------------------------------------------------
export async function listGoals(): Promise<GoalsRow[]> {
  return resolveFixture([...db().goals], []);
}

export async function createGoal(input: {
  kind: GoalKind; description: string; target_date: string | null;
}): Promise<GoalsRow> {
  const now = nowISO();
  const row: GoalsRow = {
    id: fixtureId('goal'), user_id: FIXTURE_USER_ID, ...input,
    status: 'active', created_at: now, updated_at: now,
  };
  db().goals.push(row);
  notifyChanged();
  return resolveFixture(row);
}

export async function updateGoal(id: string, patch: Partial<GoalsRow>): Promise<GoalsRow> {
  const row = db().goals.find((g) => g.id === id);
  if (!row) throw new Error('goal not found');
  Object.assign(row, patch, { updated_at: nowISO() });
  notifyChanged();
  return resolveFixture(row);
}

export async function deleteGoal(id: string): Promise<void> {
  const store = db();
  const i = store.goals.findIndex((g) => g.id === id);
  if (i >= 0) store.goals.splice(i, 1);
  notifyChanged();
  return resolveFixture(undefined);
}

// --- parent accountability -------------------------------------------------
export interface ParentSettingsInput {
  enabled: boolean;
  parent_name: string | null;
  parent_phone: string | null;
  priority_threshold: ParentPriorityThreshold;
  grace_period: ParentGracePeriod;
  daily_alert_cap: number;
}

export async function getParentSettings(): Promise<ParentAccountabilitySettingsRow | null> {
  return resolveFixture(
    db().parent_accountability_settings.find((s) => s.user_id === FIXTURE_USER_ID) ?? null,
    null,
  );
}

export async function updateParentSettings(
  input: ParentSettingsInput,
): Promise<ParentAccountabilitySettingsRow> {
  // The database has a CHECK constraint that refuses enabled = true without a
  // name and phone. Rejecting it here too means the UI fails the same way the
  // server would, rather than discovering it at save time in Phase 3.
  if (input.enabled && (!input.parent_name?.trim() || !input.parent_phone?.trim())) {
    throw new Error('Add your parent or guardian’s name and phone number before turning this on.');
  }

  const store = db();
  let row = store.parent_accountability_settings.find((s) => s.user_id === FIXTURE_USER_ID);
  if (!row) {
    row = {
      user_id: FIXTURE_USER_ID, ...input,
      alerts_sent_today: 0, alerts_reset_date: nowISO().slice(0, 10),
      created_at: nowISO(), updated_at: nowISO(),
    };
    store.parent_accountability_settings.push(row);
  } else {
    Object.assign(row, input, { updated_at: nowISO() });
  }
  notifyChanged();
  return resolveFixture(row);
}
