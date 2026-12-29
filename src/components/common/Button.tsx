// ============================================================
// Button - Reusable button component with variants
// ============================================================

'use client';

import React from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  children: React.ReactNode;
}

const variantStyles: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--accent-primary)] text-white enabled:hover:bg-[var(--accent-primary-hover)] focus-visible:ring-[var(--accent-ring)]',
  secondary:
    'bg-[var(--surface-subtle)] text-[var(--ink-primary)] enabled:hover:bg-[var(--accent-soft)] border border-[var(--border-hairline)] focus-visible:ring-[var(--accent-ring)]',
  danger:
    'bg-[var(--semantic-danger-fill)] text-white enabled:hover:opacity-90 focus-visible:ring-[var(--semantic-danger)]',
  ghost:
    'bg-transparent text-[var(--ink-secondary)] enabled:hover:bg-[var(--surface-subtle)] enabled:hover:text-[var(--ink-primary)] focus-visible:ring-[var(--accent-ring)]',
};

const sizeStyles: Record<ButtonSize, string> = {
  sm: 'min-h-11 px-3 py-1.5 text-sm rounded-md lg:min-h-8',
  md: 'min-h-11 px-4 py-2 text-sm rounded-lg lg:min-h-10',
  lg: 'min-h-12 px-6 py-3 text-base rounded-lg',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = 'primary',
      size = 'md',
      isLoading = false,
      disabled,
      className = '',
      children,
      ...rest
    },
    ref
  ) {
    return (
      <button
        ref={ref}
        type="button"
        className={`
          inline-flex items-center justify-center gap-2 font-medium
          transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)]
          disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] disabled:opacity-100
          ${variantStyles[variant]}
          ${sizeStyles[size]}
          ${className}
        `}
        disabled={disabled || isLoading}
        {...rest}
      >
        {isLoading && (
          <svg
            className="h-4 w-4 motion-safe:animate-spin"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
            />
          </svg>
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';
