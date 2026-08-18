'use client';

import React, { useId } from 'react';

/**
 * A labelled form control wrapper.
 *
 * The inline error is tied to its input via `aria-describedby`, which §6 asks
 * for explicitly: without it a screen-reader user hears the label and the value
 * but never the reason the field was rejected.
 */
export interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: (props: {
    id: string;
    'aria-describedby': string | undefined;
    'aria-invalid': boolean | undefined;
  }) => React.ReactNode;
}

export function Field({ label, hint, error, required, children }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className="field">
      {/*
        The required marker sits outside the <label>, not inside it. Inside, it
        becomes part of the label's text — so the field's accessible name turns
        into "Admin email *" and a screen reader announces the asterisk as part
        of the name. Keeping it a sibling leaves the name clean while the visual
        cue is unchanged.
      */}
      <span className="row" style={{ gap: 2 }}>
        <label className="field__label" htmlFor={id}>
          {label}
        </label>
        {required && (
          <span aria-hidden="true" style={{ color: 'var(--orbit-coral-600)' }}>*</span>
        )}
      </span>
      {hint && <span className="field__hint" id={hintId}>{hint}</span>}
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {error && (
        <span className="field__error" id={errorId} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
