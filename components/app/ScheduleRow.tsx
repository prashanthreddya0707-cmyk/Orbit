import React from 'react';
import { Chip, type ChipStatus } from '@/components/core/Chip';

/** A time-anchored row: used by the dashboard outlook and the routine list. */
export interface ScheduleRowProps {
  time: string;
  title: string;
  meta?: string;
  status?: ChipStatus;
  statusLabel?: string;
  action?: React.ReactNode;
}

export function ScheduleRow({ time, title, meta, status, statusLabel, action }: ScheduleRowProps) {
  return (
    <div
      className="row"
      style={{
        minHeight: 'var(--row-height)', gap: 'var(--space-4)',
        padding: 'var(--space-2) 0', borderBottom: '1px solid var(--border-hairline)',
      }}
    >
      <span
        style={{
          fontFamily: 'var(--font-display)', fontSize: 'var(--text-sm)',
          color: 'var(--text-muted)', width: 76, flexShrink: 0,
        }}
      >
        {time}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 'var(--text-base)', color: 'var(--text-heading)' }}>{title}</div>
        {meta && <div className="caption">{meta}</div>}
      </div>
      {status && <Chip size="sm" status={status} label={statusLabel} />}
      {action}
    </div>
  );
}
