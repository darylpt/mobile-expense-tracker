// ============================================================
// Input - Reusable text/number/date input component
// ============================================================

'use client';

import React from 'react';
import { useMaskUntilFocus } from '@/hooks/useMaskUntilFocus';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  /** Leading icon or text (e.g., currency symbol) */
  leading?: React.ReactNode;
  /** Trailing icon or text */
  trailing?: React.ReactNode;
  /**
   * DD-115 opt-in: mask monetary drafts while unfocused when hideAmounts is
   * on (empty value, `****` placeholder, leading currency prefix hidden).
   * Focus reveals the raw draft; blur re-masks; parent state stays raw.
   */
  masked?: boolean;
  /** Change to force-clear an active focus reveal (for example on form submit). */
  maskResetKey?: unknown;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      label,
      error,
      leading,
      trailing,
      className = '',
      id,
      masked = false,
      maskResetKey,
      required,
      value,
      placeholder,
      onFocus,
      onBlur,
      'aria-required': ariaRequired,
      'aria-describedby': ariaDescribedBy,
      'aria-invalid': ariaInvalid,
      ...rest
    },
    ref
  ) => {
    const generatedId = React.useId();
    const inputId = id || label?.toLowerCase().replace(/\s+/g, '-') || generatedId;
    const errorId = `${generatedId}-error`;
    const describedBy =
      [ariaDescribedBy, error ? errorId : null].filter(Boolean).join(' ') || undefined;
    const mask = useMaskUntilFocus(masked, maskResetKey);
    const isMasked = mask.masked;
    const renderedLeading = isMasked ? undefined : leading;

    return (
      <div className="flex flex-col gap-1.5">
        {label && (
          <label
            htmlFor={inputId}
            className="text-sm font-medium text-[var(--ink-secondary)]"
          >
            {label}
          </label>
        )}
        <div className="relative">
          {renderedLeading && (
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-[var(--ink-muted)]">
              {renderedLeading}
            </div>
          )}
          <input
            ref={ref}
            id={inputId}
            aria-invalid={error ? 'true' : ariaInvalid}
            aria-describedby={describedBy}
            className={`
              min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm lg:min-h-9
              text-[var(--ink-primary)] transition-colors placeholder:text-[var(--ink-muted)]
              focus-visible:border-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]
              disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)]
              ${renderedLeading ? 'pl-8' : ''}
              ${trailing ? 'pr-8' : ''}
              ${error ? 'border-[var(--semantic-danger)] focus-visible:border-[var(--semantic-danger)] focus-visible:ring-[var(--semantic-danger)]' : ''}
              ${className}
            `}
            {...rest}
            // A masked (empty) input must not trip native `required`
            // constraint validation before custom validation sees the raw
            // parent draft; expose required semantics via aria-required while
            // masked and restore the native attribute when revealed.
            required={isMasked ? undefined : required}
            aria-required={isMasked && required ? true : ariaRequired}
            value={isMasked ? '' : value}
            placeholder={isMasked ? '****' : placeholder}
            onFocus={(event) => {
              mask.handleFocus();
              onFocus?.(event);
            }}
            onBlur={(event) => {
              mask.handleBlur();
              onBlur?.(event);
            }}
          />
          {trailing && (
            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3 text-[var(--ink-muted)]">
              {trailing}
            </div>
          )}
        </div>
        {error && (
          <p id={errorId} role="alert" className="text-xs text-[var(--semantic-danger)]">
            {error}
          </p>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';
