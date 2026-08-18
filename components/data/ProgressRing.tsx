'use client';

import React from 'react';

/**
 * The wellness score ring. Animates once on mount at the chart duration (700ms)
 * — no spring, no bounce, per the motion rules.
 */
export interface ProgressRingProps {
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  track?: string;
  showLabel?: boolean;
  animate?: boolean;
  label?: string;
}

export function ProgressRing({
  value, size = 56, stroke = 7,
  color = 'var(--orbit-coral-500)', track = 'var(--track-empty)',
  showLabel = true, animate = true, label,
}: ProgressRingProps) {
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const [shown, setShown] = React.useState(animate ? 0 : value);

  React.useEffect(() => {
    const t = setTimeout(() => setShown(value), 30);
    return () => clearTimeout(t);
  }, [value]);

  return (
    <div
      style={{ position: 'relative', width: size, height: size }}
      role="img"
      aria-label={label ?? `${Math.round(value)} percent`}
    >
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color}
          strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - shown / 100)}
          style={{ transition: 'stroke-dashoffset var(--dur-chart) var(--ease-out)' }}
        />
      </svg>
      {showLabel && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute', inset: 0, display: 'flex',
            alignItems: 'center', justifyContent: 'center',
            fontFamily: 'var(--font-display)', fontWeight: 700,
            fontSize: Math.round(size * 0.24), color: 'var(--text-heading)',
            letterSpacing: 'var(--tracking-tight)',
          }}
        >
          {Math.round(value)}%
        </div>
      )}
    </div>
  );
}
