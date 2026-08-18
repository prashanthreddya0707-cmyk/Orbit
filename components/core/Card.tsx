import React from 'react';

/** Surface container. 14px radius is the default for cards, per the token set. */
export interface CardProps extends React.HTMLAttributes<HTMLElement> {
  tone?: 'surface' | 'shell' | 'accent' | 'sunken';
  pad?: 'none' | 'tight' | 'md' | 'lg';
  radius?: 'sm' | 'md' | 'lg' | 'xl';
  elevation?: 'none' | 'card' | 'raised' | 'pop';
  as?: 'div' | 'section' | 'article' | 'li';
}

const TONES: Record<NonNullable<CardProps['tone']>, React.CSSProperties> = {
  surface: { background: 'var(--surface-card)', border: '1px solid var(--border-hairline)', color: 'var(--text-body)' },
  shell: { background: 'var(--bg-shell-raised)', border: '1px solid var(--border-on-shell)', color: 'var(--text-on-shell)' },
  accent: { background: 'var(--surface-accent)', border: '1px solid transparent', color: 'var(--text-on-accent)' },
  sunken: { background: 'var(--surface-sunken)', border: '1px solid transparent', color: 'var(--text-body)' },
};

const PADS = { none: 0, tight: 'var(--pad-card-tight)', md: 'var(--pad-card)', lg: 'var(--space-8)' };
const SHADOWS = { none: 'none', card: 'var(--shadow-card)', raised: 'var(--shadow-raised)', pop: 'var(--shadow-pop)' };

export function Card({
  tone = 'surface', pad = 'md', radius = 'lg', elevation = 'card',
  as: Tag = 'div', style, children, ...rest
}: CardProps) {
  // `as` widens the element type, so the spread is cast once here rather than
  // constraining every caller to a div.
  const Element = Tag as React.ElementType;
  return (
    <Element
      style={{
        borderRadius: `var(--radius-${radius})`,
        padding: PADS[pad],
        boxShadow: tone === 'surface' ? SHADOWS[elevation] : 'none',
        ...TONES[tone],
        ...style,
      }}
      {...rest}
    >
      {children}
    </Element>
  );
}
