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
  placeholder = 'Select...',
  error,
  className = '',
  id,
  ...rest
}: DropdownProps) {
  const selectId = id || label?.toLowerCase().replace(/\s+/g, '-');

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
        className={`
          w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm
          text-[var(--ink-primary)] transition-colors
          focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]
          disabled:cursor-not-allowed disabled:bg-[var(--surface-subtle)] disabled:text-[var(--ink-muted)]
          ${error ? 'border-[var(--semantic-danger)] focus:border-[var(--semantic-danger)] focus:ring-[var(--semantic-danger)]' : ''}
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
        <p className="text-xs text-[var(--semantic-danger)]">{error}</p>
      )}
    </div>
  );
}
