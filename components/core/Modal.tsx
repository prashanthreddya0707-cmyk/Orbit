'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { IconButton } from './IconButton';
import { Button } from './Button';

/**
 * A modal dialog with a real focus trap.
 *
 * §8.6 asks that every modal be openable, tabbable and closable with the
 * keyboard alone, so this does the three things that actually requires:
 * it moves focus in on open, cycles Tab within the panel, and restores focus to
 * whatever opened it on close. Escape closes; a backdrop click closes unless the
 * dialog is a confirmation that ought to be answered deliberately.
 */
export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  dismissOnBackdrop?: boolean;
  labelledById?: string;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({
  open, onClose, title, description, children, footer, dismissOnBackdrop = true,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const titleId = React.useId();
  const descId = React.useId();

  useEffect(() => {
    if (!open) return;
    previouslyFocused.current = document.activeElement as HTMLElement | null;

    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus();

    return () => {
      previouslyFocused.current?.focus?.();
    };
  }, [open]);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;

      const panel = panelRef.current;
      if (!panel) return;
      // Exclude anything hidden from assistive tech or collapsed away. This
      // deliberately avoids offsetParent: it is always null in jsdom, which
      // silently collapsed the trap to a single element and let Tab escape.
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute('hidden') && el.closest('[aria-hidden="true"]') === null,
      );
      if (focusable.length === 0) return;

      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [onClose],
  );

  if (!open) return null;

  return (
    <div
      className="modal__backdrop"
      onMouseDown={(e) => {
        if (dismissOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="modal__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="row row--between" style={{ marginBottom: 'var(--space-4)' }}>
          <h2 id={titleId} style={{ fontSize: 'var(--text-h2)', lineHeight: 'var(--lh-h2)' }}>
            {title}
          </h2>
          <IconButton label="Close dialog" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </IconButton>
        </div>
        {description && (
          <p id={descId} className="body muted" style={{ marginBottom: 'var(--space-5)' }}>
            {description}
          </p>
        )}
        {children}
        {footer && (
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 'var(--space-6)' }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/** A confirmation dialog. Backdrop dismissal is off — these need a real answer. */
export function ConfirmDialog({
  open, onClose, onConfirm, title, description, confirmLabel = 'Confirm',
  cancelLabel = 'Cancel', tone = 'primary', loading = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  loading?: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} description={description} dismissOnBackdrop={false}>
      <div className="row" style={{ justifyContent: 'flex-end', gap: 'var(--space-3)' }}>
        <Button variant="secondary" onClick={onClose}>{cancelLabel}</Button>
        <Button variant={tone} onClick={onConfirm} loading={loading}>{confirmLabel}</Button>
      </div>
    </Modal>
  );
}
