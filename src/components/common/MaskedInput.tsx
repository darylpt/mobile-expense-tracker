// ============================================================
// MaskedInput — native <input> wrapper with DD-115 mask-until-focus
//
// Renders an empty value + `****` placeholder while unfocused when
// `masked` (hideAmounts) is on; focus reveals the raw draft, blur
// re-masks, and toggling hidden mode on clears any active reveal.
// Raw draft state stays in the parent; validation/save are unchanged.
// ============================================================

'use client';

import React from 'react';
import { useMaskUntilFocus } from '@/hooks/useMaskUntilFocus';

type MaskedInputProps = React.InputHTMLAttributes<HTMLInputElement> & {
  /** Whether hideAmounts masking is active for this monetary field. */
  masked?: boolean;
};

export const MaskedInput = React.forwardRef<HTMLInputElement, MaskedInputProps>(
  function MaskedInput(
    {
      masked = false,
      required,
      value,
      placeholder,
      onFocus,
      onBlur,
      'aria-required': ariaRequired,
      ...rest
    },
    ref
  ) {
    const mask = useMaskUntilFocus(masked);

    return (
      <input
        ref={ref}
        {...rest}
        required={mask.masked ? undefined : required}
        aria-required={mask.masked && required ? true : ariaRequired}
        value={mask.masked ? '' : value}
        placeholder={mask.masked ? '****' : placeholder}
        onFocus={(event) => {
          mask.handleFocus();
          onFocus?.(event);
        }}
        onBlur={(event) => {
          mask.handleBlur();
          onBlur?.(event);
        }}
      />
    );
  }
);

MaskedInput.displayName = 'MaskedInput';
