import React from 'react';

export interface SparklineProps {
  points: number[];
  width?: number;
  height?: number;
  color?: string;
  fill?: boolean;
  dots?: boolean;
  label?: string;
}

export function Sparkline({
  points, width = 110, height = 42,
  color = 'var(--orbit-coral-500)', fill = true, dots = true, label,
}: SparklineProps) {
  const gradientId = React.useId();
  if (points.length === 0) return null;

  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const px = (i: number) => (points.length === 1 ? width / 2 : (i / (points.length - 1)) * (width - 8) + 4);
  const py = (v: number) => height - 6 - ((v - min) / span) * (height - 14);
  const d = points.map((v, i) => `${i ? 'L' : 'M'}${px(i)} ${py(v)}`).join(' ');

  return (
    <svg width={width} height={height} role="img" aria-label={label ?? 'Trend'}>
      {fill && (
        <>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity=".16" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d={`${d} L${px(points.length - 1)} ${height} L${px(0)} ${height} Z`}
            fill={`url(#${gradientId})`}
          />
        </>
      )}
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {dots && points.map((v, i) => <circle key={i} cx={px(i)} cy={py(v)} r="2.6" fill={color} />)}
    </svg>
  );
}
