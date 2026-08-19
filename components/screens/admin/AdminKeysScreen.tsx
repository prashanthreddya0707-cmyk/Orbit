'use client';

import React from 'react';
import { KeyRound, Plus, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Chip } from '@/components/core/Chip';
import { Field } from '@/components/core/Field';
import { ConfirmDialog, Modal } from '@/components/core/Modal';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import { useAction } from '@/lib/state/use-action';
import { useToast } from '@/lib/state/toast';
import * as adminApi from '@/lib/data/admin';
import { apiKeySchema, fieldErrors } from '@/lib/schemas';
import { ApiKeyStatusValues, type ApiKeyStatus } from '@/lib/types/database';

const STATUS_CHIP: Record<ApiKeyStatus, 'done' | 'planned' | 'break'> = {
  connected: 'done',
  standby: 'planned',
  revoked: 'break',
};

/**
 * AI API Keys.
 *
 * There is deliberately no state anywhere in this screen that displays a full
 * key. The list reads `admin_api_keys_public`, a view whose projection has no
 * `encrypted_key` column at all, and creating a key returns the same redacted
 * row — so even the moment right after creation shows only the last four
 * characters. That is not politeness: the base table has no client grant, so a
 * screen expecting the raw value back would simply have nothing to render.
 */
export function AdminKeysScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { showToast } = useToast();
  const keys = useOrbitQuery(qk.adminApiKeys(), () => adminApi.listApiKeys());
  const act = useAction();
  const [addOpen, setAddOpen] = React.useState(false);
  const [confirmRemove, setConfirmRemove] = React.useState<adminApi.AdminApiKeyPublic | null>(null);

  const list = keys.data ?? [];

  return (
    <>
    <ScreenStates
      screen="adminKeys"
      loading={keys.loading}
      error={keys.error}
      isEmpty={list.length === 0}
      onRetry={keys.reload}
      onEmptyAction={() => setAddOpen(true)}
      onSuccessAction={() => onNavigate('/admin/keys')}
      loadingLabel="Loading API keys"
    >
      <Card>
        <SectionHeader
          title="AI provider keys"
          subtitle="Used server-side for review generation and Buddy replies."
          action={
            <Button variant="primary" iconLeft={<Plus size={16} />} onClick={() => setAddOpen(true)}>
              Add key
            </Button>
          }
        />

        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {list.map((key) => (
            <li
              key={key.id}
              className="row row--between row--wrap"
              style={{ gap: 'var(--space-3)', padding: 'var(--space-4) 0', borderBottom: '1px solid var(--border-hairline)' }}
            >
              <div className="row" style={{ gap: 'var(--space-3)' }}>
                <KeyRound size={20} color="var(--text-muted)" aria-hidden="true" />
                <div>
                  <div className="row" style={{ gap: 'var(--space-2)' }}>
                    <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, color: 'var(--text-heading)' }}>
                      {key.name}
                    </span>
                    <Chip size="sm" status={STATUS_CHIP[key.status]} label={key.status} />
                  </div>
                  <p className="caption" style={{ margin: '2px 0 0' }}>
                    <span aria-label={`key ending ${key.last_four}`}>
                      ••••••••••••{key.last_four}
                    </span>
                    {' · '}
                    {key.last_called_at
                      ? `last call ${key.last_call_ms ?? '—'} ms`
                      : 'never called'}
                  </p>
                </div>
              </div>
              <Button size="sm" variant="danger" onClick={() => setConfirmRemove(key)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>

        <p className="caption" style={{ marginTop: 'var(--space-4)' }}>
          <ShieldAlert size={12} aria-hidden="true" /> Keys are encrypted at rest and decrypted only
          inside an Edge Function. Only the last four characters are ever shown again.
        </p>
      </Card>

    </ScreenStates>

    {/*
      * Outside ScreenStates on purpose. ScreenStates renders the empty/error/
      * loading state *instead of* its children, so a modal placed inside it does
      * not exist in those states — and an empty state whose call to action opens
      * a modal would then do nothing at all when clicked.
      */}
    <AddKeyModal
      open={addOpen}
      onClose={() => setAddOpen(false)}
      onSaved={(lastFour) => {
        setAddOpen(false);
        showToast(`Key saved. Only ••••${lastFour} will be shown from now on.`);
        keys.reload();
      }}
    />

    <ConfirmDialog
      open={confirmRemove !== null}
      onClose={() => setConfirmRemove(null)}
      onConfirm={() => act(async () => {
        const key = confirmRemove!;
        setConfirmRemove(null);
        await adminApi.removeApiKey(key.id);
        showToast(`${key.name} removed.`);
        keys.reload();
      })}
      title="Remove this key?"
      description={
        confirmRemove?.status === 'connected'
          ? 'This is the connected key. Review generation pauses until another key is promoted.'
          : 'The key is deleted permanently. Adding it back means pasting it in again.'
      }
      confirmLabel="Remove key"
      tone="danger"
    />
    </>
  );
}

function AddKeyModal({
  open, onClose, onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (lastFour: string) => void;
}) {
  const [values, setValues] = React.useState({
    name: '', provider: 'openai-compatible', plaintext_key: '', status: 'standby' as ApiKeyStatus,
  });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setValues({ name: '', provider: 'openai-compatible', plaintext_key: '', status: 'standby' });
      setErrors({});
    }
  }, [open]);

  const submit = async () => {
    const parsed = apiKeySchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const created = await adminApi.addApiKey({
        name: parsed.data.name,
        provider: parsed.data.provider || null,
        plaintext_key: parsed.data.plaintext_key,
        status: parsed.data.status,
      });
      onSaved(created.last_four);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add an API key"
      description="Paste the key once. It is encrypted immediately and never shown again — only its last four characters."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={saving}>Save key</Button>
        </>
      }
    >
      <div className="stack" style={{ gap: 'var(--space-4)' }}>
        <Field label="Key name" hint="How it appears in this list." error={errors.name} required>
          {(p) => <input {...p} className="input" value={values.name}
            onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))} />}
        </Field>
        <Field label="Provider" hint="Any OpenAI-compatible endpoint." error={errors.provider}>
          {(p) => <input {...p} className="input" value={values.provider}
            onChange={(e) => setValues((v) => ({ ...v, provider: e.target.value }))} />}
        </Field>
        <Field label="API key" error={errors.plaintext_key} required>
          {(p) => (
            <input
              {...p}
              className="input"
              type="password"
              autoComplete="off"
              value={values.plaintext_key}
              onChange={(e) => setValues((v) => ({ ...v, plaintext_key: e.target.value }))}
            />
          )}
        </Field>
        <Field label="Status" error={errors.status}>
          {(p) => (
            <select {...p} className="select" value={values.status}
              onChange={(e) => setValues((v) => ({ ...v, status: e.target.value as ApiKeyStatus }))}>
              {ApiKeyStatusValues.filter((s) => s !== 'revoked').map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          )}
        </Field>
      </div>
    </Modal>
  );
}
