// ============================================================
// account-labels.ts — Pure liability account action labels
// Zero side effects; no dependencies beyond the AccountType type.
// ============================================================

import type { AccountType } from '@/types';

/**
 * Label for the primary liability payment action.
 * Falls back to a neutral label for legacy/unknown account types.
 */
export function getPayLiabilityLabel(accountType?: AccountType | string): string {
  switch (accountType) {
    case 'credit_card':
      return 'Pay Card';
    case 'bnpl':
      return 'Pay BNPL';
    case 'loan':
      return 'Pay Loan';
    default:
      return 'Pay Balance';
  }
}
