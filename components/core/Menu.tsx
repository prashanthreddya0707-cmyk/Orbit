'use client';

import React, { useEffect, useRef } from 'react';
import { MoreVertical } from 'lucide-react';
import { IconButton } from './IconButton';

/**
 * The per-row 3-dot menu.
 *
 * Closes on Escape and on a click outside, and returns focus to the trigger so
 * keyboard users are not dropped at the top of the document.
 */
export interface MenuAction {
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

export function Menu({ label, actions }: { label: string; actions: MenuAction[] }) {
  const [open, setOpen] = React.useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} style={{ position: 'relative' }}>
      <IconButton
        ref={triggerRef}
        label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <MoreVertical size={18} aria-hidden="true" />
      </IconButton>
      {open && (
        <div className="menu" role="menu">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              className={`menu__item${action.danger ? ' menu__item--danger' : ''}`}
              onClick={() => {
                setOpen(false);
                action.onSelect();
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
