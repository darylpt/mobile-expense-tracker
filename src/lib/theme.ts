'use client';

// ============================================================
// Lavender Passbook theme engine
//
// Shared preference storage, resolution, document application, and
// a React hook for live system-preference / cross-component sync.
// ============================================================

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
  LIGHT_THEME_COLOR,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  TWILIGHT_THEME_COLOR,
} from './theme-script';

export { THEME_INIT_SCRIPT, THEME_STORAGE_KEY };
export { LIGHT_THEME_COLOR, TWILIGHT_THEME_COLOR };

export type ThemePreference = 'light' | 'twilight' | 'system';
export type ResolvedTheme = 'light' | 'twilight';

export const THEME_CHANGE_EVENT = 'expense-tracker-theme-change';

// Fallback used when localStorage is blocked/throwing (private mode, etc.).
let memoryPreference: ThemePreference | null = null;
let storageWriteFailed = false;

function isThemePreference(value: string | null): value is ThemePreference {
  return value === 'light' || value === 'twilight' || value === 'system';
}

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

export function getStoredThemePreference(): ThemePreference {
  if (typeof window === 'undefined') return 'light';
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isThemePreference(stored)) {
      return stored;
    }
    if (stored !== null) {
      return 'light';
    }
    return storageWriteFailed ? (memoryPreference ?? 'light') : 'light';
  } catch {
    /* storage blocked — use the in-memory fallback */
    return memoryPreference ?? 'light';
  }
}

export function resolveTheme(
  pref: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (pref === 'twilight') return 'twilight';
  if (pref === 'system') return systemPrefersDark ? 'twilight' : 'light';
  return 'light';
}

function syncThemeColorMeta(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const color =
    resolved === 'twilight' ? TWILIGHT_THEME_COLOR : LIGHT_THEME_COLOR;
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  if (metas.length > 0) {
    metas.forEach((meta) => meta.setAttribute('content', color));
    return;
  }
  const meta = document.createElement('meta');
  meta.setAttribute('name', 'theme-color');
  meta.setAttribute('content', color);
  document.head?.appendChild(meta);
}

export function applyThemeToDocument(pref: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(pref, getSystemPrefersDark());
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.classList.toggle('dark', resolved === 'twilight');
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.style.colorScheme =
      resolved === 'twilight' ? 'dark' : 'light';
    syncThemeColorMeta(resolved);
  }
  return resolved;
}

export function setThemePreference(pref: ThemePreference): ResolvedTheme {
  const normalized: ThemePreference = isThemePreference(pref) ? pref : 'light';
  memoryPreference = normalized;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
      storageWriteFailed = false;
    } catch {
      /* storage unavailable (private mode / quota) — retain in memory */
      storageWriteFailed = true;
    }
  }
  const resolved = applyThemeToDocument(normalized);
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      const event =
        typeof CustomEvent === 'function'
          ? new CustomEvent(THEME_CHANGE_EVENT, {
              detail: { preference: normalized, resolvedTheme: resolved },
            })
          : new Event(THEME_CHANGE_EVENT);
      window.dispatchEvent(event);
    } catch {
      /* dispatch unavailable */
    }
  }
  return resolved;
}

interface ThemeSnapshot {
  preference: ThemePreference;
  systemPrefersDark: boolean;
}

let cachedSnapshot: ThemeSnapshot | null = null;

function getThemeSnapshot(): ThemeSnapshot {
  const preference = getStoredThemePreference();
  const systemPrefersDark = getSystemPrefersDark();
  if (
    !cachedSnapshot ||
    cachedSnapshot.preference !== preference ||
    cachedSnapshot.systemPrefersDark !== systemPrefersDark
  ) {
    cachedSnapshot = { preference, systemPrefersDark };
  }
  return cachedSnapshot;
}

const SERVER_THEME_SNAPSHOT: ThemeSnapshot = {
  preference: 'light',
  systemPrefersDark: false,
};

function getServerThemeSnapshot(): ThemeSnapshot {
  return SERVER_THEME_SNAPSHOT;
}

function subscribeToTheme(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleThemeChange = () => {
    callback();
  };

  const handleStorage = (event: StorageEvent) => {
    if (event.key === null) {
      memoryPreference = null;
      storageWriteFailed = false;
      callback();
      return;
    }
    if (event.key === THEME_STORAGE_KEY) {
      memoryPreference = isThemePreference(event.newValue)
        ? event.newValue
        : null;
      storageWriteFailed = false;
      callback();
    }
  };

  const handleMediaChange = () => {
    // Only the 'system' preference follows OS changes and re-applies.
    if (getStoredThemePreference() === 'system') {
      applyThemeToDocument('system');
    }
    callback();
  };

  window.addEventListener(THEME_CHANGE_EVENT, handleThemeChange);
  window.addEventListener('storage', handleStorage);

  let mediaQuery: MediaQueryList | null = null;
  if (typeof window.matchMedia === 'function') {
    mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleMediaChange);
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleMediaChange);
    }
  }

  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, handleThemeChange);
    window.removeEventListener('storage', handleStorage);
    if (mediaQuery) {
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', handleMediaChange);
      } else if (typeof mediaQuery.removeListener === 'function') {
        mediaQuery.removeListener(handleMediaChange);
      }
    }
  };
}

export function useThemePreference(): {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setPreference: (pref: ThemePreference) => void;
} {
  const snapshot = useSyncExternalStore(
    subscribeToTheme,
    getThemeSnapshot,
    getServerThemeSnapshot,
  );
  const { preference, systemPrefersDark } = snapshot;
  const resolvedTheme = resolveTheme(preference, systemPrefersDark);

  // Keep the document class/data attribute/meta in sync with the resolved theme.
  useEffect(() => {
    applyThemeToDocument(preference);
  }, [preference, resolvedTheme]);

  const setPreference = useCallback((pref: ThemePreference) => {
    setThemePreference(pref);
  }, []);

  return { preference, resolvedTheme, setPreference };
}
