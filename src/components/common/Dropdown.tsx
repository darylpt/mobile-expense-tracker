// ============================================================
// Dropdown - Reusable select/dropdown component
// ============================================================

'use client';

import React from 'react';

interface DropdownOption {
  value: string;
  label: string;
}

interface DropdownProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
  label?: string;
  options: DropdownOption[];
  placeholder?: string;
  error?: string;
}

export function Dropdown({
  label,
  options,
  placeholder = 'Select…',
  error,
  className = '',
  id,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  ...rest
}: DropdownProps) {
  const generatedId = React.useId();
  const selectId = id || label?.toLowerCase().replace(/\s+/g, '-') || generatedId;
  const errorId = `${generatedId}-error`;
  const describedBy =
    [ariaDescribedBy, error ? errorId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label
          htmlFor={selectId}
          className="text-sm font-medium text-[var(--ink-secondary)]"
        >
          {label}
        </label>
      )}
      <select
        id={selectId}
        aria-invalid={error ? 'true' : ariaInvalid}
        aria-describedby={describedBy}
        className={`
          min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm lg:min-h-9
          text-[var(--ink-primary)] transition-colors
          focus-visible:border-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]
          disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)]
          ${error ? 'border-[var(--semantic-danger)] focus-visible:border-[var(--semantic-danger)] focus-visible:ring-[var(--semantic-danger)]' : ''}
          ${className}
        `}
        {...rest}
      >
        <option value="" disabled>
          {placeholder}
        </option>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {error && (
        <p id={errorId} role="alert" className="text-xs text-[var(--semantic-danger)]">
          {error}
        </p>
      )}
    </div>
  );
}
