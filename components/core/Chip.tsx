import React from 'react';

/**
 * Status chip: pale-tint background with saturated same-hue text, never a solid
 * fill. The six statuses map onto the token set's `--status-*` pairs.
 */
export type ChipStatus = 'live' | 'done' | 'break' | 'todo' | 'focus' | 'planned';

export interface ChipProps extends React.HTMLAttributes<HTMLSpanElement> {
  status?: ChipStatus;
  label?: string;
  size?: 'sm' | 'md';
}

const STATUSES: ChipStatus[] = ['live', 'done', 'break', 'todo', 'focus', 'planned'];

export function Chip({ status = 'planned', label, size = 'md', style, ...rest }: ChipProps) {
  const key = STATUSES.includes(status) ? status : 'planned';
  const sizing = size === 'sm' ? { fontSize: 12, padding: '3px 10px' } : { fontSize: 13, padding: '5px 14px' };
  return (
    <span
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        fontFamily: 'var(--font-body)', fontWeight: 'var(--weight-medium)' as unknown as number,
        lineHeight: '18px', borderRadius: 'var(--radius-sm)', minWidth: 74,
        background: `var(--status-${key}-bg)`, color: `var(--status-${key}-fg)`,
        ...sizing, ...style,
      }}
      {...rest}
    >
      {label ?? key.charAt(0).toUpperCase() + key.slice(1)}
    </span>
  );
}
