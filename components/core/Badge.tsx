import React from 'react';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: 'accent' | 'neutral' | 'onShell';
  count?: number;
  label?: string;
}

const TONES = {
  accent: { background: 'var(--orbit-coral-500)', color: '#fff' },
  neutral: { background: 'var(--neutral-200)', color: 'var(--text-body)' },
  onShell: { background: 'rgba(255,255,255,.12)', color: '#fff' },
};

export function Badge({ tone = 'accent', count, label, style, ...rest }: BadgeProps) {
  const text = label !== undefined ? label : String(count ?? 0);
  return (
    <span
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        minWidth: 20, height: 20, padding: '0 6px', borderRadius: 'var(--radius-pill)',
        fontFamily: 'var(--font-display)', fontSize: 11,
        fontWeight: 'var(--weight-semibold)' as unknown as number, lineHeight: '20px',
        ...TONES[tone], ...style,
      }}
      {...rest}
    >
      {text}
    </span>
  );
}
