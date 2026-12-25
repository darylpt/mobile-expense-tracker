'use client';

import { useThemePreference } from '@/lib/theme';

/**
 * Keeps the document theme synchronized with stored preference, live OS
 * dark-mode changes (system preference), and cross-component theme events.
 */
export function ThemeSync() {
  useThemePreference();
  return null;
}
