import React from 'react';
import { Card } from '@/components/core/Card';

/** The "unlock more" moment. Uses the lightning 3D render, per the asset notes. */
export function UpsellCard({
  title, body, action,
}: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <Card tone="shell">
      <div className="row" style={{ alignItems: 'flex-start', gap: 'var(--space-4)' }}>
        <img src="/assets/icon-lightning.png" alt="" width={48} height={48} style={{ flexShrink: 0 }} />
        <div style={{ flex: 1 }}>
          <h3 style={{ color: 'var(--text-on-shell)', fontSize: 'var(--text-h3)', marginBottom: 4 }}>{title}</h3>
          <p style={{ color: 'var(--text-on-shell-muted)', fontSize: 'var(--text-sm)', margin: 0 }}>{body}</p>
          {action && <div style={{ marginTop: 'var(--space-4)' }}>{action}</div>}
        </div>
      </div>
    </Card>
  );
}
