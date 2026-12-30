// ============================================================
// pay-prefill.ts — Shared liability "Pay ..." QuickAdd prefill
//
// Keeps Accounts hub cards, Account Detail, and Overview AccountsSnapshot
// liability Pay actions from drifting apart.
// ============================================================

import type { QuickAddPrefill } from '@/context/QuickAddContext';
import type { Account, Category } from '@/types';

/** Resolve the transfer category label used for liability payments. */
export function getTransferCategoryName(
  categories: readonly Pick<Category, 'name' | 'type'>[] | null | undefined,
): string {
  return categories?.find((category) => category.type === 'transaction')?.name ?? 'Transfer';
}

/**
 * Build the prefilled transaction used by every liability Pay action:
 * transfer into the liability account from a user-chosen source account.
 */
export function buildLiabilityPayPrefill(
  account: Pick<Account, 'id' | 'name'>,
  transferCategory: string,
): QuickAddPrefill {
  return {
    type: 'transaction',
    toAccount: account.id,
    category: transferCategory,
    description: `Pay ${account.name}`,
  };
}
