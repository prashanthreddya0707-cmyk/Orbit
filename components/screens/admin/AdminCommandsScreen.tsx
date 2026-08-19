'use client';

import React from 'react';
import { Plus, Terminal } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Field } from '@/components/core/Field';
import { ConfirmDialog, Modal } from '@/components/core/Modal';
import { Toggle } from '@/components/core/Toggle';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import { useAction } from '@/lib/state/use-action';
import { useToast } from '@/lib/state/toast';
import * as adminApi from '@/lib/data/admin';
import { fieldErrors, slashCommandSchema } from '@/lib/schemas';

/**
 * Slash Commands.
 *
 * Usage counts are read-only, and deliberately so: they are derived from
 * telegram_command_logs by `admin_slash_command_usage()` rather than stored on
 * the command row, so there is no editable field here that could drift from
 * what the bot actually did.
 */
export function AdminCommandsScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { showToast } = useToast();
  const commands = useOrbitQuery(qk.adminCommands(), () => adminApi.listSlashCommands());
  const act = useAction();
  const [editing, setEditing] = React.useState<adminApi.SlashCommandUsage | null>(null);
  const [addOpen, setAddOpen] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState<adminApi.SlashCommandUsage | null>(null);

  const list = commands.data ?? [];

  return (
    <>
    <ScreenStates
      screen="adminCommands"
      loading={commands.loading}
      error={commands.error}
      isEmpty={list.length === 0}
      onRetry={commands.reload}
      onEmptyAction={() => setAddOpen(true)}
      onSuccessAction={() => onNavigate('/admin/commands')}
      loadingLabel="Loading slash commands"
    >
      <Card>
        <SectionHeader
          title="Telegram commands"
          subtitle="What the companion bot accepts. Usage is derived from the command log."
          action={
            <Button variant="primary" iconLeft={<Plus size={16} />} onClick={() => setAddOpen(true)}>
              New command
            </Button>
          }
        />

        <div className="table__wrap">
          <table className="table">
            <caption className="sr-only">Slash commands with usage counts</caption>
            <thead>
              <tr>
                <th scope="col">Command</th>
                <th scope="col">Description</th>
                <th scope="col">Usage</th>
                <th scope="col">Enabled</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {list.map((command) => (
                <tr key={command.id}>
                  <td>
                    <span className="row" style={{ gap: 6 }}>
                      <Terminal size={14} aria-hidden="true" color="var(--text-muted)" />
                      <code>{command.command}</code>
                    </span>
                  </td>
                  <td>{command.description}</td>
                  <td>
                    {command.usage_count.toLocaleString()} calls
                    <span className="sr-only"> (read-only, derived from the command log)</span>
                  </td>
                  <td>
                    <Toggle
                      checked={command.is_enabled}
                      label={`${command.is_enabled ? 'Disable' : 'Enable'} ${command.command}`}
                      onChange={(next) => act(async () => {
                        await adminApi.upsertSlashCommand({
                          id: command.id,
                          command: command.command,
                          description: command.description,
                          is_enabled: next,
                        });
                        showToast(`${command.command} ${next ? 'enabled' : 'disabled'}.`);
                        commands.reload();
                      })}
                    />
                  </td>
                  <td>
                    <div className="row" style={{ gap: 'var(--space-2)', justifyContent: 'flex-end' }}>
                      <Button size="sm" variant="secondary" onClick={() => setEditing(command)}>Edit</Button>
                      <Button size="sm" variant="danger" onClick={() => setConfirmDelete(command)}>Delete</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

    </ScreenStates>

    {/*
      * Outside ScreenStates on purpose. ScreenStates renders the empty/error/
      * loading state *instead of* its children, so a modal placed inside it does
      * not exist in those states — and an empty state whose call to action opens
      * a modal would then do nothing at all when clicked.
      */}
    <CommandModal
      open={addOpen || editing !== null}
      command={editing}
      onClose={() => { setAddOpen(false); setEditing(null); }}
      onSaved={(name) => {
        setAddOpen(false);
        setEditing(null);
        showToast(`${name} is live for all connected students.`);
        commands.reload();
      }}
    />

    <ConfirmDialog
      open={confirmDelete !== null}
      onClose={() => setConfirmDelete(null)}
      onConfirm={() => act(async () => {
        const command = confirmDelete!;
        setConfirmDelete(null);
        await adminApi.deleteSlashCommand(command.id);
        showToast(`${command.command} deleted.`);
        commands.reload();
      })}
      title="Delete this command?"
      description={`${confirmDelete?.command} stops working immediately for every connected student. Its usage history is kept.`}
      confirmLabel="Delete command"
      tone="danger"
    />
    </>
  );
}

function CommandModal({
  open, command, onClose, onSaved,
}: {
  open: boolean;
  command: adminApi.SlashCommandUsage | null;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const [values, setValues] = React.useState({ command: '', description: '', is_enabled: true });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setValues({
      command: command?.command ?? '/',
      description: command?.description ?? '',
      is_enabled: command?.is_enabled ?? true,
    });
    setErrors({});
  }, [open, command]);

  const submit = async () => {
    const parsed = slashCommandSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await adminApi.upsertSlashCommand({ id: command?.id, ...parsed.data });
      onSaved(parsed.data.command);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={command ? 'Edit command' : 'New command'}
      description="Commands start with / and use lowercase letters or underscores."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={saving}>Save command</Button>
        </>
      }
    >
      <div className="stack" style={{ gap: 'var(--space-4)' }}>
        <Field label="Command" error={errors.command} required>
          {(p) => <input {...p} className="input" value={values.command}
            onChange={(e) => setValues((v) => ({ ...v, command: e.target.value }))} />}
        </Field>
        <Field label="Description" hint="Shown to students in /help." error={errors.description} required>
          {(p) => <input {...p} className="input" value={values.description}
            onChange={(e) => setValues((v) => ({ ...v, description: e.target.value }))} />}
        </Field>
        <div className="row row--between">
          <span className="field__label">Enabled</span>
          <Toggle
            checked={values.is_enabled}
            label="Command enabled"
            onChange={(next) => setValues((v) => ({ ...v, is_enabled: next }))}
          />
        </div>
      </div>
    </Modal>
  );
}
