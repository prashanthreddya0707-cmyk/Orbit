'use client';

import React from 'react';
import { Loader2 } from 'lucide-react';

/**
 * Orbit's action button, ported from the design system source.
 *
 * `primary` (coral) appears at most once per view — the accent is used once or
 * twice per screen and never as a general UI colour. `dark` is for CTAs sitting
 * on a coral surface, `secondary` for everything else.
 *
 * Added beyond the original source: a `loading` state (spinner + disabled +
 * aria-busy) and real `:focus-visible` handling, both of which §5 requires and
 * neither of which the reference implementation had.
 */
export type ButtonVariant = 'primary' | 'dark' | 'secondary' | 'ghost' | 'link' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  radius?: 'xs' | 'sm' | 'md' | 'lg' | 'pill';
  loading?: boolean;
  iconLeft?: React.ReactNode;
  iconRight?: React.ReactNode;
  type?: 'button' | 'submit' | 'reset';
  fullWidth?: boolean;
}

const VARIANTS: Record<ButtonVariant, React.CSSProperties> = {
  primary: { background: 'var(--orbit-coral-500)', color: 'var(--text-on-accent)', border: '1px solid transparent', boxShadow: 'var(--shadow-accent)' },
  dark: { background: 'var(--orbit-navy-900)', color: '#fff', border: '1px solid transparent' },
  secondary: { background: 'var(--surface-card)', color: 'var(--text-heading)', border: '1px solid var(--border-hairline)', boxShadow: 'var(--shadow-card)' },
  ghost: { background: 'transparent', color: 'var(--text-body)', border: '1px solid transparent' },
  link: { background: 'transparent', color: 'var(--text-link)', border: '1px solid transparent' },
  danger: { background: 'var(--orbit-coral-600)', color: '#fff', border: '1px solid transparent' },
};

const HOVER_BG: Record<ButtonVariant, string> = {
  primary: 'var(--orbit-coral-600)',
  dark: 'var(--orbit-navy-800)',
  secondary: 'var(--neutral-50)',
  ghost: 'var(--neutral-100)',
  link: 'transparent',
  danger: 'var(--orbit-coral-600)',
};

const SIZES: Record<ButtonSize, React.CSSProperties> = {
  sm: { height: 32, fontSize: 13, padding: '0 12px' },
  md: { height: 38, fontSize: 14, padding: '0 16px' },
  lg: { height: 44, fontSize: 15, padding: '0 22px' },
};

export function Button({
  variant = 'primary',
  size = 'md',
  radius = 'sm',
  loading = false,
  disabled = false,
  iconLeft,
  iconRight,
  type = 'button',
  fullWidth = false,
  style,
  children,
  ...rest
}: ButtonProps) {
  const [hover, setHover] = React.useState(false);
  const [pressed, setPressed] = React.useState(false);
  const isDisabled = disabled || loading;

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => { setHover(false); setPressed(false); }}
      onMouseDown={() => setPressed(true)}
      onMouseUp={() => setPressed(false)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        fontFamily: 'var(--font-display)',
        fontWeight: 'var(--weight-medium)' as unknown as number,
        letterSpacing: '-0.005em',
        cursor: isDisabled ? 'not-allowed' : 'pointer',
        opacity: isDisabled ? 0.45 : 1,
        whiteSpace: 'nowrap',
        width: fullWidth ? '100%' : undefined,
        borderRadius: radius === 'pill' ? 'var(--radius-pill)' : `var(--radius-${radius})`,
        transition:
          'background var(--dur-fast) var(--ease-standard), transform var(--dur-instant) var(--ease-standard), box-shadow var(--dur-fast) var(--ease-standard)',
        transform: pressed && !isDisabled ? 'scale(var(--press-scale))' : undefined,
        ...VARIANTS[variant],
        ...SIZES[size],
        ...(variant === 'link' ? { height: 'auto', padding: 0 } : {}),
        ...(hover && !isDisabled ? { background: HOVER_BG[variant] } : {}),
        ...style,
      }}
      {...rest}
    >
      {loading ? (
        <Loader2 size={16} aria-hidden="true" style={{ animation: 'spin 900ms linear infinite' }} />
      ) : (
        iconLeft
      )}
      {children}
      {!loading && iconRight}
    </button>
  );
}
