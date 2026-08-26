'use client';

import React from 'react';
import { Check } from 'lucide-react';
import type { TasksRow } from '@/lib/types/database';
import { Chip } from '@/components/core/Chip';
import { Menu } from '@/components/core/Menu';
import { formatTime, timeToMinutes } from '@/lib/utils/date';

/**
 * A task row in the Smart Daily Planner.
 *
 * Completed tasks are struck through at reduced opacity, which the handoff
 * calls for explicitly. The 3-dot menu carries the four documented actions;
 * "complete" is also available directly on the checkbox, because burying the
 * most common action in a menu would be a worse design than the handoff's.
 */
export interface TaskItemProps {
  task: TasksRow;
  nowMinutes?: number;
  onToggle: (id: string) => void;
  onEdit?: (id: string) => void;
  onReschedule?: (id: string) => void;
  onMoveToTomorrow?: (id: string) => void;
  onDelete?: (id: string) => void;
  onStartFocus?: (id: string) => void;
}

const TAG_CHIP: Record<string, 'todo' | 'done' | 'break'> = {
  Career: 'todo',
  Health: 'done',
  Wellness: 'break',
};

export function TaskItem({
  task, nowMinutes, onToggle, onEdit, onReschedule, onMoveToTomorrow, onDelete, onStartFocus,
}: TaskItemProps) {
  const done = task.status === 'done';
  const scheduled = timeToMinutes(task.scheduled_time);
  const overdue = !done && nowMinutes !== undefined && task.scheduled_time !== null && scheduled < nowMinutes;

  return (
    <li
      className="row"
      style={{
        gap: 'var(--space-3)',
        padding: 'var(--space-3) 0',
        borderBottom: '1px solid var(--border-hairline)',
        opacity: done ? 0.55 : 1,
        transition: 'opacity var(--dur-fast) var(--ease-standard)',
      }}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `Mark ${task.title} as not done` : `Complete ${task.title}`}
        onClick={() => onToggle(task.id)}
        style={{
          width: 24, height: 24, borderRadius: 99, flexShrink: 0, cursor: 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: done ? 'var(--data-exercise)' : 'transparent',
          border: done ? '1px solid var(--data-exercise)' : '1.6px solid var(--border-strong)',
          transition: 'background var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard)',
        }}
      >
        {done && <Check size={14} color="#fff" strokeWidth={3} aria-hidden="true" />}
      </button>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 'var(--text-base)',
            color: done ? 'var(--text-muted)' : 'var(--text-heading)',
            textDecoration: done ? 'line-through' : 'none',
            wordBreak: 'break-word',
          }}
        >
          {task.title}
        </div>
        <div className="row" style={{ gap: 'var(--space-2)', marginTop: 4 }}>
          {task.scheduled_time && (
            <span
              className="caption"
              style={{ color: overdue ? 'var(--status-live-fg)' : 'var(--text-muted)' }}
            >
              {formatTime(task.scheduled_time)}
              {overdue ? ' · overdue' : ''}
            </span>
          )}
          {task.duration_minutes !== null && (
            <span className="caption">~{task.duration_minutes} min</span>
          )}
          {task.priority === 'High' && !done && <Chip size="sm" status="live" label="High" />}
        </div>
      </div>

      {task.tag && <Chip size="sm" status={TAG_CHIP[task.tag] ?? 'planned'} label={task.tag} />}

      <Menu
        label={`Actions for ${task.title}`}
        actions={[
          { label: done ? 'Mark as not done' : 'Complete', onSelect: () => onToggle(task.id) },
          ...(onEdit ? [{ label: 'Edit', onSelect: () => onEdit(task.id) }] : []),
          ...(onStartFocus && !done ? [{ label: 'Start focus session', onSelect: () => onStartFocus(task.id) }] : []),
          ...(onReschedule ? [{ label: 'Reschedule', onSelect: () => onReschedule(task.id) }] : []),
          ...(onMoveToTomorrow ? [{ label: 'Move to tomorrow', onSelect: () => onMoveToTomorrow(task.id) }] : []),
          ...(onDelete ? [{ label: 'Delete', onSelect: () => onDelete(task.id), danger: true }] : []),
        ]}
      />
    </li>
  );
}
