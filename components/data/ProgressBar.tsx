'use client';

import React from 'react';

export interface ProgressBarProps {
  value: number;
  color?: string;
  height?: number;
  track?: string;
  animate?: boolean;
  label?: string;
}

export function ProgressBar({
  value, color = 'var(--orbit-coral-500)', height = 6,
  track = 'var(--track-empty)', animate = true, label,
}: ProgressBarProps) {
  const clamped = Math.max(0, Math.min(100, value));
  const [shown, setShown] = React.useState(animate ? 0 : clamped);

  React.useEffect(() => {
    const t = setTimeout(() => setShown(clamped), 30);
    return () => clearTimeout(t);
  }, [clamped]);

  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      style={{ height, background: track, borderRadius: 'var(--radius-pill)', overflow: 'hidden' }}
    >
      <div
        style={{
          height: '100%', width: `${shown}%`, background: color,
          borderRadius: 'var(--radius-pill)',
          transition: 'width var(--dur-chart) var(--ease-out)',
        }}
      />
    </div>
  );
}
