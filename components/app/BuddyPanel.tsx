import React from 'react';
import { Card } from '@/components/core/Card';

/**
 * Buddy, the AI companion. The mascot is a 3D-render PNG shipped with the
 * design system: never redrawn as SVG, never recoloured, never below 40px.
 */
export interface BuddyPanelProps {
  title?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  size?: number;
}

export function BuddyPanel({ title, children, action, size = 72 }: BuddyPanelProps) {
  return (
    <Card>
      <div className="row" style={{ alignItems: 'flex-start', gap: 'var(--space-4)' }}>
        <img
          src="/assets/mascot-buddy.png"
          alt=""
          width={size}
          height={size}
          style={{ flexShrink: 0, objectFit: 'contain' }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          {title && (
            <h3 style={{ fontSize: 'var(--text-h3)', lineHeight: 'var(--lh-h3)', marginBottom: 'var(--space-2)' }}>
              {title}
            </h3>
          )}
          <div className="body">{children}</div>
          {action && <div style={{ marginTop: 'var(--space-4)' }}>{action}</div>}
        </div>
      </div>
    </Card>
  );
}
