// ============================================================
// useMaskUntilFocus — DD-115 mask-until-focus state for monetary inputs
//
// When `hidden` is true, the input is masked while unfocused and reveals
// the raw draft on focus (blur re-masks). Toggling `hidden` on while the
// input is focused clears the reveal immediately (render-time reset).
// ============================================================

'use client';

import { useCallback, useState } from 'react';

export interface MaskUntilFocusState {
  /** True when the input should render an empty value + `****` placeholder. */
  masked: boolean;
  handleFocus: () => void;
  handleBlur: () => void;
}

export function useMaskUntilFocus(
  hidden: boolean,
  resetKey?: unknown
): MaskUntilFocusState {
  const [focused, setFocused] = useState(false);
  const [prevHidden, setPrevHidden] = useState(hidden);
  const [prevResetKey, setPrevResetKey] = useState(resetKey);

  if (hidden !== prevHidden) {
    setPrevHidden(hidden);
    if (hidden && focused) {
      setFocused(false);
    }
  }
  if (resetKey !== prevResetKey) {
    setPrevResetKey(resetKey);
    if (focused) {
      setFocused(false);
    }
  }

  const handleFocus = useCallback(() => setFocused(true), []);
  const handleBlur = useCallback(() => setFocused(false), []);

  return {
    masked: hidden && !focused,
    handleFocus,
    handleBlur,
  };
}
