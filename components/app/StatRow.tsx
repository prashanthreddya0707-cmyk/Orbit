import React from 'react';

export interface StatRowProps {
  label: string;
  value: React.ReactNode;
  meta?: React.ReactNode;
  icon?: React.ReactNode;
}

export function StatRow({ label, value, meta, icon }: StatRowProps) {
  return (
    <div
      className="row"
      style={{ minHeight: 'var(--row-height)', gap: 'var(--space-3)', padding: 'var(--space-2) 0' }}
    >
      {icon && <span aria-hidden="true" style={{ display: 'flex', flexShrink: 0 }}>{icon}</span>}
      <span style={{ flex: 1, fontSize: 'var(--text-base)', color: 'var(--text-heading)' }}>{label}</span>
      <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, color: 'var(--text-heading)' }}>{value}</span>
      {meta && <span className="caption">{meta}</span>}
    </div>
  );
}
