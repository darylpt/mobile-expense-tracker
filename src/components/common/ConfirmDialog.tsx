// ============================================================
// ConfirmDialog — Themed accessible confirmation alertdialog
//
// Portal-rendered modal confirmation used by destructive and
// explicit-verb flows. Cancel receives initial focus; Escape and
// backdrop dismissal respect isLoading through useDialogBehavior.
// ============================================================

'use client';

import React, { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/common/Button';
import { useDialogBehavior } from '@/hooks/useDialogBehavior';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  /** Optional structured detail below the concise aria-describedby summary. */
  extraContent?: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
  isLoading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  extraContent,
  confirmLabel,
  cancelLabel = 'Cancel',
  variant = 'danger',
  isLoading = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps): React.JSX.Element | null {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  const requestCancel = () => {
    if (!isLoading) onCancel();
  };

  useDialogBehavior(dialogRef, {
    isOpen: open,
    onClose: requestCancel,
    canClose: !isLoading,
    initialFocusRef: cancelButtonRef,
  });

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      data-testid="confirm-dialog-backdrop"
      className="fixed inset-0 z-[70] flex cursor-default items-center justify-center bg-black/50 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isLoading) {
          onCancel();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        aria-busy={isLoading || undefined}
        data-testid="confirm-dialog"
        tabIndex={-1}
        className="relative max-h-[92dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5 text-[var(--ink-primary)] shadow-xl focus:outline-none sm:p-6"
      >
        <h2 id={titleId} className="text-base font-semibold text-[var(--ink-primary)]">
          {title}
        </h2>
        <p id={descriptionId} className="mt-2 text-sm text-[var(--ink-secondary)]">
          {description}
        </p>
        {extraContent ? <div className="mt-3">{extraContent}</div> : null}
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            ref={cancelButtonRef}
            type="button"
            variant="secondary"
            onClick={requestCancel}
            disabled={isLoading}
            data-testid="confirm-dialog-cancel"
            className="min-h-11"
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={variant}
            isLoading={isLoading}
            aria-busy={isLoading || undefined}
            onClick={() => {
              if (!isLoading) {
                void onConfirm();
              }
            }}
            data-testid="confirm-dialog-confirm"
            className="min-h-11"
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
}
