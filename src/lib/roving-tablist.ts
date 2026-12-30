// ============================================================
// roving-tablist — WAI-ARIA tablist keyboard navigation helper
// ============================================================

/**
 * Resolve the next tab for ArrowLeft/ArrowRight (wrapping) and Home/End.
 * Returns null for any other key or an empty/invalid tab order.
 */
export function getRovingTabTarget<T>(
  key: string,
  order: readonly T[],
  current: T
): T | null {
  if (order.length === 0) return null;
  const index = order.indexOf(current);
  if (index < 0) return null;
  if (key === 'ArrowRight') return order[(index + 1) % order.length];
  if (key === 'ArrowLeft') return order[(index - 1 + order.length) % order.length];
  if (key === 'Home') return order[0];
  if (key === 'End') return order[order.length - 1];
  return null;
}

export function isRovingTabKey(key: string): boolean {
  return (
    key === 'ArrowRight' ||
    key === 'ArrowLeft' ||
    key === 'Home' ||
    key === 'End'
  );
}
