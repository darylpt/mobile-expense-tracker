'use client';

// ============================================================
// usePassbookMode.ts — Shared passbook label mode hook
//
// Persists 'consumer' | 'accounting' in localStorage and syncs
// across components & browser tabs via useSyncExternalStore.
// ============================================================

import { useCallback, useSyncExternalStore } from 'react';
import type { PassbookLabelMode } from '@/lib/passbook';

export const PASSBOOK_MODE_STORAGE_KEY = 'passbook_label_mode';

const PASSBOOK_MODE_EVENT = 'passbook-mode-change';
const DEFAULT_MODE: PassbookLabelMode = 'consumer';

function getServerSnapshot(): PassbookLabelMode {
  return DEFAULT_MODE;
}

function getSnapshot(): PassbookLabelMode {
  if (typeof window === 'undefined') return DEFAULT_MODE;
  try {
    const stored = window.localStorage.getItem(PASSBOOK_MODE_STORAGE_KEY);
    return stored === 'accounting' ? 'accounting' : DEFAULT_MODE;
  } catch {
    return DEFAULT_MODE;
  }
}

function subscribe(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleCustomEvent = () => {
    onStoreChange();
  };

  const handleStorageEvent = (event: StorageEvent) => {
    if (event.key === null || event.key === PASSBOOK_MODE_STORAGE_KEY) {
      onStoreChange();
    }
  };

  window.addEventListener(PASSBOOK_MODE_EVENT, handleCustomEvent);
  window.addEventListener('storage', handleStorageEvent);

  return () => {
    window.removeEventListener(PASSBOOK_MODE_EVENT, handleCustomEvent);
    window.removeEventListener('storage', handleStorageEvent);
  };
}

/**
 * React hook returning the current PassbookLabelMode ('consumer' | 'accounting')
 * and a setter that persists to localStorage and broadcasts updates to all
 * mounted consumers.
 */
export function usePassbookMode(): [
  PassbookLabelMode,
  (mode: PassbookLabelMode) => void,
] {
  const mode = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setMode = useCallback((nextMode: PassbookLabelMode) => {
    const normalized: PassbookLabelMode =
      nextMode === 'accounting' ? 'accounting' : DEFAULT_MODE;
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(PASSBOOK_MODE_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage quota / private-mode errors
    }
    window.dispatchEvent(
      new CustomEvent<PassbookLabelMode>(PASSBOOK_MODE_EVENT, {
        detail: normalized,
      })
    );
  }, []);

  return [mode, setMode];
}
