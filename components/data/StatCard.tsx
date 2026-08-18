import React from 'react';
import { Card } from '@/components/core/Card';

export interface StatCardProps {
  label: string;
  value: React.ReactNode;
  caption?: string;
  visual?: React.ReactNode;
}

export function StatCard({ label, value, caption, visual }: StatCardProps) {
  return (
    <Card
      pad="tight"
      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, minHeight: 126 }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%', flex: 1 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 600, color: 'var(--text-heading)' }}>
          {label}
        </div>
        <div className="metric" style={{ margin: '12px 0 4px' }}>{value}</div>
        {caption && <div className="caption">{caption}</div>}
      </div>
      {visual && <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{visual}</div>}
    </Card>
  );
}
