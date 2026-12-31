// ============================================================
// QuickAddContext - Global state for the Quick Add Sheet
// Allows any page/header/FAB to open the quick-add transaction
// sheet with optional prefilled fields.
// ============================================================

'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { DueSourceKind, TransactionEntryKind, TransactionType } from '@/types';
import type { QuickAddAccountContext } from '@/lib/account-entry';

export type { AccountEntryDirection, QuickAddAccountContext } from '@/lib/account-entry';

export interface QuickAddSuggestionContext {
  occurrenceKey: string;
  sourceKind: DueSourceKind;
  sourceId: string;
  title: string;
  dueDate: string; // YYYY-MM-DD
  expectedAmount: number | null;
}

export interface QuickAddPrefill {
  type?: TransactionType;
  amount?: string;
  date?: string;
  category?: string;
  fromAccount?: string;
  toAccount?: string;
  description?: string;
  entryKind?: TransactionEntryKind;
  feeAmount?: string;
  feeCategory?: string;
  templateId?: string;
  suggestionContext?: QuickAddSuggestionContext;
  /** Ephemeral account shortcut context; wins over conflicting account fields. */
  accountContext?: QuickAddAccountContext;
}

export interface QuickAddContextValue {
  isOpen: boolean;
  prefill: QuickAddPrefill | null;
  openQuickAdd: (prefill?: QuickAddPrefill) => void;
  closeQuickAdd: () => void;
}

const DEFAULT_CONTEXT_VALUE: QuickAddContextValue = {
  isOpen: false,
  prefill: null,
  openQuickAdd: () => {},
  closeQuickAdd: () => {},
};

const QuickAddContext = createContext<QuickAddContextValue>(DEFAULT_CONTEXT_VALUE);

export function QuickAddProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const [prefill, setPrefill] = useState<QuickAddPrefill | null>(null);

  const openQuickAdd = useCallback((nextPrefill?: QuickAddPrefill) => {
    setPrefill(nextPrefill ? { ...nextPrefill } : null);
    setIsOpen(true);
  }, []);

  const closeQuickAdd = useCallback(() => {
    setIsOpen(false);
    setPrefill(null);
  }, []);

  const value = useMemo<QuickAddContextValue>(
    () => ({ isOpen, prefill, openQuickAdd, closeQuickAdd }),
    [isOpen, prefill, openQuickAdd, closeQuickAdd]
  );

  return (
    <QuickAddContext.Provider value={value}>
      {children}
    </QuickAddContext.Provider>
  );
}

export function useQuickAdd(): QuickAddContextValue {
  return useContext(QuickAddContext);
}
