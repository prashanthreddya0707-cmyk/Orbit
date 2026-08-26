import type {
  GoalsRow, GoalKind, ParentAccountabilitySettingsRow, ParentGracePeriod,
  ParentPriorityThreshold, ProfilesRow,
} from '@/lib/types/database';
import {
  DataError, NotFoundError, requireAffected, supabase, unwrap, unwrapMaybe,
} from '@/lib/supabase/client';

/**
 * Profile, goals and Parent Accountability.
 *
 * `role` and `is_blocked` are never sent from here. A database trigger rejects
 * them outright, and the integration suite asserts that rejection rather than
 * relying on this module's restraint — a convention that is only enforced by
 * convention is not enforced.
 */

async function currentUserId(): Promise<string> {
  const { data } = await supabase().auth.getUser();
  if (!data.user) throw new NotFoundError('Your session');
  return data.user.id;
}

export async function getProfile(): Promise<ProfilesRow> {
  return unwrap<ProfilesRow>(
    await supabase().from('profiles').select('*').eq('id', await currentUserId()).single(),
    'Your profile',
  );
}

export interface ProfilePatch {
  full_name?: string;
  college?: string | null;
  course_and_year?: string | null;
  avatar_url?: string | null;
  notifications_enabled?: boolean;
}

export async function updateProfile(patch: ProfilePatch): Promise<ProfilesRow> {
  const rows = unwrap<ProfilesRow[]>(
    await supabase().from('profiles').update(patch).eq('id', await currentUserId()).select('*'),
    'Your profile',
  );
  return requireAffected(rows, 'Your profile');
}

export async function completeOnboarding(): Promise<ProfilesRow> {
  const rows = unwrap<ProfilesRow[]>(
    await supabase()
      .from('profiles')
      .update({ onboarded_at: new Date().toISOString() })
      .eq('id', await currentUserId())
      .select('*'),
    'Your profile',
  );
  return requireAffected(rows, 'Your profile');
}

export async function requestAccountDeletion(): Promise<ProfilesRow> {
  const { data, error } = await supabase().rpc('request_account_deletion');
  if (error) throw new DataError(error.message, error.code ?? null);
  if (!data) throw new NotFoundError('Your profile');
  return data as ProfilesRow;
}

export async function cancelAccountDeletion(): Promise<ProfilesRow> {
  const { data, error } = await supabase().rpc('cancel_account_deletion');
  if (error) throw new DataError(error.message, error.code ?? null);
  if (!data) throw new NotFoundError('Your profile');
  return data as ProfilesRow;
}

/**
 * Avatar upload. The bucket's real constraints are checked here so the UI
 * refuses the same files Storage would, and gives a useful message instead of a
 * generic 400 from the API: images only, 5MB ceiling.
 */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

export async function uploadAvatar(file: File): Promise<string> {
  if (!AVATAR_MIME_TYPES.includes(file.type)) {
    throw new DataError('That file type is not supported. Use a PNG, JPEG, WebP or GIF image.');
  }
  if (file.size > AVATAR_MAX_BYTES) {
    throw new DataError('That image is over 5MB. Choose a smaller file.');
  }

  const userId = await currentUserId();
  // The user id has to be the first path segment: the Storage policy checks
  // `storage.foldername(name)[1] = auth.uid()::text`, so any other layout is
  // refused no matter who is signed in.
  const path = `${userId}/${file.name}`;

  const { error } = await supabase()
    .storage
    .from('avatars')
    // upsert so replacing an avatar with the same filename works rather than
    // failing on "resource already exists".
    .upload(path, file, { upsert: true, contentType: file.type });
  if (error) throw new DataError(error.message);

  const { data: pub } = supabase().storage.from('avatars').getPublicUrl(path);
  await updateProfile({ avatar_url: pub.publicUrl });
  return pub.publicUrl;
}

// --- goals -----------------------------------------------------------------
export async function listGoals(): Promise<GoalsRow[]> {
  return unwrap<GoalsRow[]>(
    await supabase().from('goals').select('*').order('created_at', { ascending: true }),
    'Your goals',
  );
}

export async function createGoal(input: {
  kind: GoalKind; description: string; target_date: string | null;
}): Promise<GoalsRow> {
  return unwrap<GoalsRow>(
    await supabase()
      .from('goals')
      .insert({ ...input, user_id: await currentUserId(), status: 'active' })
      .select('*')
      .single(),
    'That goal',
  );
}

export async function updateGoal(id: string, patch: Partial<GoalsRow>): Promise<GoalsRow> {
  const rows = unwrap<GoalsRow[]>(
    await supabase().from('goals').update(patch).eq('id', id).select('*'),
    'That goal',
  );
  return requireAffected(rows, 'That goal');
}

export async function deleteGoal(id: string): Promise<void> {
  const rows = unwrap<{ id: string }[]>(
    await supabase().from('goals').delete().eq('id', id).select('id'),
    'That goal',
  );
  requireAffected(rows, 'That goal');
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
  return unwrapMaybe<ParentAccountabilitySettingsRow>(
    await supabase().from('parent_accountability_settings').select('*').maybeSingle(),
    'Your Parent Accountability settings',
  );
}

export async function updateParentSettings(
  input: ParentSettingsInput,
): Promise<ParentAccountabilitySettingsRow> {
  // The database has a CHECK constraint that refuses enabled = true without a
  // name and phone. Rejecting it here too means the user gets the sentence that
  // explains what to do rather than a constraint name from Postgres — the
  // constraint is still the actual authority, and the integration suite proves
  // it fires when this check is bypassed.
  if (input.enabled && (!input.parent_name?.trim() || !input.parent_phone?.trim())) {
    throw new DataError('Add your parent or guardian’s name and phone number before turning this on.');
  }

  return unwrap<ParentAccountabilitySettingsRow>(
    await supabase()
      .from('parent_accountability_settings')
      .upsert({ ...input, user_id: await currentUserId() }, { onConflict: 'user_id' })
      .select('*')
      .single(),
    'Your Parent Accountability settings',
  );
}
