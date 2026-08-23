'use client';

import React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { IconButton } from '@/components/core/IconButton';

/**
 * A password `<input>` with a show/hide toggle.
 *
 * Built to sit inside `Field`'s render-prop: spread the props `Field` hands you
 * onto this component exactly as you would onto a bare `<input>`. The `id` and
 * `aria-*` attributes land on the input itself, so `Field`'s `<label
 * htmlFor={id}>` keeps working and `getByLabelText('Password')` keeps finding
 * the real control in tests.
 *
 * The toggle is a genuine button, not a decoration: it is keyboard-reachable
 * and is `type="button"` so it can never submit the form it sits in.
 * Revealing a password is a real state change, so `aria-pressed` reflects it
 * for assistive tech the way a two-state control should.
 *
 * The accessible name is "Show" / "Hide", deliberately not "Show password" /
 * "Hide password": `getByLabel('Password')` — used throughout this codebase's
 * own tests to find the field itself — matches by accessible name with a
 * case-insensitive *contains*, so a label containing the word "password"
 * matches this button too and turns every such query ambiguous. Screen-reader
 * users still get the context: the toggle sits immediately after the labelled
 * Password field it controls.
 */
export const PasswordInput = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>
>(function PasswordInput({ style, ...props }, ref) {
  const [visible, setVisible] = React.useState(false);

  return (
    <div style={{ position: 'relative' }}>
      <input
        {...props}
        ref={ref}
        type={visible ? 'text' : 'password'}
        className={props.className ?? 'input'}
        style={{ paddingRight: 40, ...style }}
      />
      <IconButton
        label={visible ? 'Hide' : 'Show'}
        aria-pressed={visible}
        onClick={() => setVisible((v) => !v)}
        size={28}
        style={{
          position: 'absolute', top: '50%', right: 5, transform: 'translateY(-50%)',
        }}
      >
        {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
      </IconButton>
    </div>
  );
});
