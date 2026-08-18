import React from 'react';

export interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  as?: 'h2' | 'h3';
}

export function SectionHeader({ title, subtitle, action, as: Tag = 'h2' }: SectionHeaderProps) {
  return (
    <div className="row row--between" style={{ marginBottom: 'var(--space-4)', alignItems: 'flex-start' }}>
      <div>
        <Tag style={{ fontSize: 'var(--text-h3)', lineHeight: 'var(--lh-h3)', fontWeight: 600 }}>{title}</Tag>
        {subtitle && <p className="caption" style={{ margin: '4px 0 0' }}>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
