'use client';

import React from 'react';
import { Button } from '@/components/core/Button';
import { Field } from '@/components/core/Field';
import { Modal } from '@/components/core/Modal';

export interface RescheduleTarget {
  id: string;
  label: string;
  time?: string | null;
}

/**
 * Asks for a new time, then hands it back — the caller places the item by it.
 * Shared between the Planner (rescheduling a task) and Notifications
 * (rescheduling straight from a missed-task or missed-routine alert), so the
 * two do not drift into two different "ask for a time" experiences.
 */
export function RescheduleModal({
  target, onClose, onRescheduled,
}: {
  target: RescheduleTarget | null;
  onClose: () => void;
  onRescheduled: (time: string) => void | Promise<void>;
}) {
  const [time, setTime] = React.useState('');
  const [error, setError] = React.useState<string | undefined>();
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (target) {
      setTime(target.time ? target.time.slice(0, 5) : '');
      setError(undefined);
    }
  }, [target]);

  const submit = async () => {
    if (!time) {
      setError('Choose a time.');
      return;
    }
    setError(undefined);
    setSaving(true);
    try {
      await onRescheduled(time);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      title="Reschedule"
      description={target ? `Choose a new time for "${target.label}".` : ''}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={saving}>Reschedule</Button>
        </>
      }
    >
      <Field label="New time" error={error} required>
        {(p) => (
          <input {...p} className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        )}
      </Field>
    </Modal>
  );
}
