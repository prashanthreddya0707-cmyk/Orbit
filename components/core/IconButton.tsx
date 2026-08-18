'use client';

import React from 'react';

/**
 * Icon-only button. `label` is required rather than optional: an icon-only
 * control with no accessible name is unusable with a screen reader, and §6
 * asks for accessible names on every one of them.
 *
 * Forwards a ref so callers that must return focus to the trigger — the 3-dot
 * menu, for one — can do so after closing.
 */
export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  size?: number;
  tone?: 'neutral' | 'onShell' | 'accent';
  label: string;
}

const TONES = {
  neutral: { color: 'var(--text-muted)', hover: 'var(--neutral-100)' },
  onShell: { color: 'var(--text-on-shell-muted)', hover: 'rgba(255,255,255,.06)' },
  accent: { color: 'var(--orbit-coral-600)', hover: 'var(--surface-accent-soft)' },
};

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { size = 34, tone = 'neutral', label, disabled, style, children, ...rest },
  ref,
) {
  const [hover, setHover] = React.useState(false);
  const t = TONES[tone];
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      disabled={disabled}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        width: size, height: size,
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        border: 'none', borderRadius: 'var(--radius-sm)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        color: t.color,
        background: hover && !disabled ? t.hover : 'transparent',
        transition: 'background var(--dur-fast) var(--ease-standard)',
        ...style,
      }}
      {...rest}
    >
      {children}
    </button>
  );
});
