'use client';

import React from 'react';
import { Bell, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Field } from '@/components/core/Field';
import { ConfirmDialog } from '@/components/core/Modal';
import { Toggle } from '@/components/core/Toggle';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import { useInvalidate } from '@/lib/state/use-orbit-query';
import { useAction } from '@/lib/state/use-action';
import { useToast } from '@/lib/state/toast';
import * as profileApi from '@/lib/data/profile';
import {
  fieldErrors, parentAccountabilitySchema, profileSchema, PARENT_CONTACT_REQUIRED_COPY,
} from '@/lib/schemas';
import {
  ParentGracePeriodValues, ParentPriorityThresholdValues,
  type ParentGracePeriod, type ParentPriorityThreshold,
} from '@/lib/types/database';
import { COUNTRY_CODES, joinPhone, splitPhone } from '@/lib/utils/phone';

const THRESHOLD_LABEL: Record<ParentPriorityThreshold, string> = {
  high_only: 'High only',
  high_and_normal: 'High and normal',
  any_task: 'Any task',
};

const GRACE_LABEL: Record<ParentGracePeriod, string> = {
  '30_min': '30 min',
  '60_min': '60 min',
  '2_hours': '2 hrs',
  end_of_day: 'End of day',
};

/**
 * Profile — account settings, avatar, goals, and Parent Accountability.
 *
 * The Parent Accountability toggle is genuinely gated: it stays disabled until
 * both a name and a phone number are present, because the database has a CHECK
 * constraint that refuses `enabled = true` without them. Letting the toggle
 * flip and failing at save time would just move the error later.
 */
export function ProfileScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { showToast } = useToast();
  const profile = useOrbitQuery(qk.profile(), () => profileApi.getProfile());
  const goals = useOrbitQuery(qk.goals(), () => profileApi.listGoals());
  const parent = useOrbitQuery(qk.parentSettings(), () => profileApi.getParentSettings());
  const invalidate = useInvalidate();
  const act = useAction();

  return (
    <ScreenStates
      screen="profile"
      loading={profile.loading || parent.loading}
      error={profile.error ?? parent.error}
      onRetry={profile.reload}
      onEmptyAction={() => onNavigate('/setup')}
      onSuccessAction={() => onNavigate('/profile')}
      loadingLabel="Loading your profile"
    >
      <div className="stack">
        <AccountCard
          fullName={profile.data?.full_name ?? ''}
          college={profile.data?.college ?? ''}
          courseAndYear={profile.data?.course_and_year ?? ''}
          avatarUrl={profile.data?.avatar_url ?? null}
          onSaved={() => act(async () => {
            await invalidate(qk.profile());
            showToast('Profile saved.');
          })}
        />

        <Card>
          <SectionHeader title="Your goals" subtitle="What this semester and the long run are for." />
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {(goals.data ?? []).map((goal) => (
              <li
                key={goal.id}
                className="row row--between"
                style={{ padding: 'var(--space-3) 0', borderBottom: '1px solid var(--border-hairline)' }}
              >
                <div>
                  <p className="eyebrow" style={{ margin: 0 }}>
                    {goal.kind === 'short_term' ? 'Short term' : 'Long term'}
                  </p>
                  <p className="body" style={{ margin: '2px 0 0' }}>{goal.description}</p>
                </div>
                {goal.target_date && <span className="caption">Due {goal.target_date}</span>}
              </li>
            ))}
          </ul>
        </Card>

        <NotificationSettingsCard
          enabled={profile.data?.notifications_enabled ?? true}
          onChanged={(enabled) => act(async () => {
            await profileApi.updateProfile({ notifications_enabled: enabled });
            await invalidate(qk.profile());
            showToast(enabled ? 'Notifications are on.' : 'Notifications are off.');
          })}
        />

        <ParentAccountabilityCard
          initial={parent.data}
          onSaved={(enabled) => act(async () => {
            await invalidate(qk.parentSettings());
            showToast(enabled ? 'Parent Accountability is on.' : 'Parent Accountability is off.');
          })}
        />

        <DangerZone
          deletionRequestedAt={profile.data?.deletion_requested_at ?? null}
          onChanged={(requested) => act(async () => {
            await invalidate(qk.profile());
            showToast(requested ? 'Deletion requested. You have 30 days to change your mind.' : 'Deletion request cancelled.');
          })}
        />
      </div>
    </ScreenStates>
  );
}

function AccountCard({
  fullName, college, courseAndYear, avatarUrl, onSaved,
}: {
  fullName: string;
  college: string;
  courseAndYear: string;
  avatarUrl: string | null;
  onSaved: () => void | Promise<void>;
}) {
  const [values, setValues] = React.useState({ full_name: fullName, college, course_and_year: courseAndYear });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [avatar, setAvatar] = React.useState(avatarUrl);

  React.useEffect(() => {
    setValues({ full_name: fullName, college, course_and_year: courseAndYear });
    setAvatar(avatarUrl);
  }, [fullName, college, courseAndYear, avatarUrl]);

  const save = async () => {
    const parsed = profileSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await profileApi.updateProfile(parsed.data);
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  const onFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    try {
      const url = await profileApi.uploadAvatar(file);
      setAvatar(url);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    }
  };

  return (
    <Card>
      <SectionHeader title="Account" subtitle="Your details and photo." />

      <div className="row" style={{ gap: 'var(--space-5)', alignItems: 'flex-start', marginBottom: 'var(--space-5)' }}>
        <div
          aria-hidden="true"
          style={{
            width: 72, height: 72, borderRadius: 'var(--radius-pill)',
            background: 'var(--surface-sunken)', flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 600,
            color: 'var(--text-muted)', overflow: 'hidden',
          }}
        >
          {avatar ? '🙂' : (fullName || 'O').charAt(0)}
        </div>
        {/* minWidth: 0 lets this flex child shrink below its content width. A
            flex item defaults to min-width:auto, so the file input's intrinsic
            width was pushing the whole page sideways on a 390px viewport. */}
        <div style={{ minWidth: 0, flex: 1 }}>
          <label className="field__label" htmlFor="avatar-input">Profile photo</label>
          <p className="field__hint" id="avatar-hint" style={{ marginBottom: 'var(--space-2)' }}>
            PNG, JPEG, WebP or GIF, up to 5MB.
          </p>
          <input
            id="avatar-input"
            type="file"
            accept={profileApi.AVATAR_MIME_TYPES.join(',')}
            aria-describedby={uploadError ? 'avatar-error' : 'avatar-hint'}
            aria-invalid={uploadError ? true : undefined}
            onChange={onFile}
            style={{ fontSize: 'var(--text-sm)', maxWidth: '100%' }}
          />
          {uploadError && (
            <p className="field__error" id="avatar-error" role="alert" style={{ marginTop: 'var(--space-2)' }}>
              {uploadError}
            </p>
          )}
          {avatar && !uploadError && (
            <p className="caption" style={{ marginTop: 'var(--space-2)' }} role="status">
              <Upload size={12} aria-hidden="true" /> Uploaded to your own folder in the avatars bucket.
            </p>
          )}
        </div>
      </div>

      <div className="stack" style={{ gap: 'var(--space-4)' }}>
        <Field label="Full name" error={errors.full_name} required>
          {(p) => <input {...p} className="input" value={values.full_name}
            onChange={(e) => setValues((v) => ({ ...v, full_name: e.target.value }))} />}
        </Field>
        <Field label="College" error={errors.college}>
          {(p) => <input {...p} className="input" value={values.college ?? ''}
            onChange={(e) => setValues((v) => ({ ...v, college: e.target.value }))} />}
        </Field>
        <Field label="Course and year" error={errors.course_and_year}>
          {(p) => <input {...p} className="input" value={values.course_and_year ?? ''}
            onChange={(e) => setValues((v) => ({ ...v, course_and_year: e.target.value }))} />}
        </Field>
        <div>
          <Button variant="primary" onClick={save} loading={saving}>Save changes</Button>
        </div>
      </div>
    </Card>
  );
}

function NotificationSettingsCard({
  enabled, onChanged,
}: {
  enabled: boolean;
  onChanged: (enabled: boolean) => void | Promise<void>;
}) {
  return (
    <Card>
      <SectionHeader
        title="Notification settings"
        subtitle="Missed tasks, missed routines, wellness gaps and goal deadlines."
        action={
          <Toggle
            checked={enabled}
            onChange={(next) => onChanged(next)}
            label="Show notifications in your inbox"
          />
        }
      />
      <div className="row" style={{ gap: 'var(--space-3)', alignItems: 'flex-start' }}>
        <Bell size={20} color="var(--text-muted)" aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
        <p className="body muted" style={{ margin: 0 }}>
          {enabled
            ? "Orbit still tracks what's missed or due either way — this only controls whether your Notifications inbox shows it."
            : 'Your Notifications inbox is hidden. Orbit keeps tracking what\'s missed or due behind the scenes, so nothing is lost if you turn this back on.'}
        </p>
      </div>
    </Card>
  );
}

export function ParentAccountabilityCard({
  initial, onSaved,
}: {
  initial: { enabled: boolean; parent_name: string | null; parent_phone: string | null;
    priority_threshold: ParentPriorityThreshold; grace_period: ParentGracePeriod; daily_alert_cap: number } | null | undefined;
  onSaved: (enabled: boolean) => void | Promise<void>;
}) {
  const [values, setValues] = React.useState({
    enabled: initial?.enabled ?? false,
    parent_name: initial?.parent_name ?? '',
    parent_phone: initial?.parent_phone ?? '',
    priority_threshold: (initial?.priority_threshold ?? 'high_only') as ParentPriorityThreshold,
    grace_period: (initial?.grace_period ?? '60_min') as ParentGracePeriod,
    daily_alert_cap: initial?.daily_alert_cap ?? 1,
  });
  // Held separately from `values.parent_phone` rather than re-derived from it
  // on every render: the phone string is the only place a country code would
  // otherwise live, so clearing the number to retype it (a normal thing to do)
  // would blank the string and silently snap the code back to the default.
  const [phoneCountryCode, setPhoneCountryCode] = React.useState(
    () => splitPhone(initial?.parent_phone ?? null).countryCode,
  );
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!initial) return;
    setValues({
      enabled: initial.enabled,
      parent_name: initial.parent_name ?? '',
      parent_phone: initial.parent_phone ?? '',
      priority_threshold: initial.priority_threshold,
      grace_period: initial.grace_period,
      daily_alert_cap: initial.daily_alert_cap,
    });
    setPhoneCountryCode(splitPhone(initial.parent_phone).countryCode);
  }, [initial]);

  const contactComplete = Boolean(values.parent_name.trim() && values.parent_phone.trim());

  const save = async (next = values) => {
    const parsed = parentAccountabilitySchema.safeParse(next);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await profileApi.updateParentSettings({
        enabled: parsed.data.enabled,
        parent_name: parsed.data.parent_name || null,
        parent_phone: parsed.data.parent_phone || null,
        priority_threshold: parsed.data.priority_threshold,
        grace_period: parsed.data.grace_period,
        daily_alert_cap: parsed.data.daily_alert_cap,
      });
      await onSaved(parsed.data.enabled);
    } catch (err) {
      setErrors({ _form: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setSaving(false);
    }
  };

  const toggle = (next: boolean) => {
    if (next && !contactComplete) {
      // Refuse the flip and say why, rather than enabling something the
      // database will reject.
      setErrors({
        parent_name: values.parent_name.trim() ? '' : PARENT_CONTACT_REQUIRED_COPY,
        parent_phone: values.parent_phone.trim() ? '' : PARENT_CONTACT_REQUIRED_COPY,
      });
      return;
    }
    const updated = { ...values, enabled: next };
    setValues(updated);
    void save(updated);
  };

  return (
    <Card>
      <SectionHeader
        title="Parent Accountability"
        subtitle="One-way alerts to a parent or guardian when a flagged task passes its grace period."
        action={
          <Toggle
            checked={values.enabled}
            onChange={toggle}
            label="Enable Parent Accountability"
            disabled={!contactComplete && !values.enabled}
            describedBy="pa-gate-hint"
          />
        }
      />

      <p className="caption" id="pa-gate-hint" style={{ marginBottom: 'var(--space-4)' }}>
        {contactComplete
          ? 'Your parent or guardian never signs in and only ever receives a message.'
          : PARENT_CONTACT_REQUIRED_COPY}
      </p>

      {errors._form && <p className="field__error" role="alert">{errors._form}</p>}

      <div className="stack" style={{ gap: 'var(--space-4)' }}>
        <div className="grid grid--2">
          <Field label="Parent or guardian name" error={errors.parent_name || undefined}>
            {(p) => <input {...p} className="input" value={values.parent_name}
              onChange={(e) => setValues((v) => ({ ...v, parent_name: e.target.value }))} />}
          </Field>
          <Field label="Their phone number" error={errors.parent_phone || undefined}>
            {(p) => {
              const { localNumber } = splitPhone(values.parent_phone);
              return (
                <div className="row" style={{ gap: 'var(--space-2)' }}>
                  <label className="sr-only" htmlFor="parent-phone-country">Country code</label>
                  <select
                    id="parent-phone-country"
                    className="select"
                    style={{ width: 148, flexShrink: 0 }}
                    value={phoneCountryCode}
                    onChange={(e) => {
                      setPhoneCountryCode(e.target.value);
                      setValues((v) => ({ ...v, parent_phone: joinPhone(e.target.value, splitPhone(v.parent_phone).localNumber) }));
                    }}
                  >
                    {COUNTRY_CODES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
                  </select>
                  <input
                    {...p}
                    className="input"
                    type="tel"
                    style={{ flex: 1 }}
                    value={localNumber}
                    onChange={(e) => setValues((v) => ({ ...v, parent_phone: joinPhone(phoneCountryCode, e.target.value) }))}
                  />
                </div>
              );
            }}
          </Field>
        </div>

        <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
          <legend className="field__label" style={{ marginBottom: 'var(--space-2)' }}>
            Which tasks can trigger an alert
          </legend>
          <div className="row row--wrap" style={{ gap: 'var(--space-2)' }}>
            {ParentPriorityThresholdValues.map((option) => (
              <Button
                key={option}
                size="sm"
                variant={values.priority_threshold === option ? 'primary' : 'secondary'}
                aria-pressed={values.priority_threshold === option}
                onClick={() => setValues((v) => ({ ...v, priority_threshold: option }))}
              >
                {THRESHOLD_LABEL[option]}
              </Button>
            ))}
          </div>
        </fieldset>

        <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
          <legend className="field__label" style={{ marginBottom: 'var(--space-2)' }}>Grace period</legend>
          <div className="row row--wrap" style={{ gap: 'var(--space-2)' }}>
            {ParentGracePeriodValues.map((option) => (
              <Button
                key={option}
                size="sm"
                variant={values.grace_period === option ? 'primary' : 'secondary'}
                aria-pressed={values.grace_period === option}
                onClick={() => setValues((v) => ({ ...v, grace_period: option }))}
              >
                {GRACE_LABEL[option]}
              </Button>
            ))}
          </div>
        </fieldset>

        <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
          <legend className="field__label" style={{ marginBottom: 'var(--space-2)' }}>Daily alert cap</legend>
          <div className="row row--wrap" style={{ gap: 'var(--space-2)' }}>
            {[1, 2, 3].map((option) => (
              <Button
                key={option}
                size="sm"
                variant={values.daily_alert_cap === option ? 'primary' : 'secondary'}
                aria-pressed={values.daily_alert_cap === option}
                onClick={() => setValues((v) => ({ ...v, daily_alert_cap: option }))}
              >
                {option} alert{option === 1 ? '' : 's'}/day
              </Button>
            ))}
          </div>
        </fieldset>

        <div>
          <Button variant="primary" onClick={() => save()} loading={saving}>
            Save accountability settings
          </Button>
        </div>
      </div>
    </Card>
  );
}

function DangerZone({
  deletionRequestedAt, onChanged,
}: {
  deletionRequestedAt: string | null;
  onChanged: (requested: boolean) => void | Promise<void>;
}) {
  const [confirm, setConfirm] = React.useState(false);
  const requested = Boolean(deletionRequestedAt);

  return (
    <Card>
      <SectionHeader title="Delete your account" subtitle="Everything is removed within 30 days of the request." />
      {requested ? (
        <div className="row row--between row--wrap" style={{ gap: 'var(--space-3)' }}>
          <p className="body" style={{ margin: 0 }} role="status">
            Deletion was requested on {deletionRequestedAt?.slice(0, 10)}. Your plans, routines and
            wellness history are removed 30 days after that date.
          </p>
          <Button
            variant="secondary"
            onClick={async () => {
              await profileApi.cancelAccountDeletion();
              await onChanged(false);
            }}
          >
            Cancel the request
          </Button>
        </div>
      ) : (
        <div className="row row--between row--wrap" style={{ gap: 'var(--space-3)' }}>
          <p className="body muted" style={{ margin: 0 }}>
            You can change your mind at any point in those 30 days.
          </p>
          <Button variant="danger" iconLeft={<Trash2 size={16} />} onClick={() => setConfirm(true)}>
            Request deletion
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          await profileApi.requestAccountDeletion();
          await onChanged(true);
        }}
        title="Request account deletion?"
        description="Your plans, routines and wellness history are permanently removed 30 days from now. You can cancel at any point before then."
        confirmLabel="Request deletion"
        tone="danger"
      />
    </Card>
  );
}
