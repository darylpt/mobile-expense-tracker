// ============================================================
// account-entry.ts — Pure account-scoped Quick Add resolver
//
// Maps an ephemeral account context (the account shortcut that opened
// QuickAdd) plus the current transaction type / entry kind / transfer
// direction onto the canonical fromAccount / toAccount slots.
// Zero side effects; safe for UI handlers, render sync, and tests.
// ============================================================

import type { Account, TransactionEntryKind, TransactionType } from '@/types';
import { getAccountPickerAccounts, isArchivedAccount } from '@/lib/account-types';

export type AccountEntryDirection = 'out' | 'in';

export interface QuickAddAccountContext {
  accountId: string;
  /** Only meaningful for Transfer; default 'out'. */
  direction?: AccountEntryDirection;
}

export type AccountEntryLockedSlot = 'from' | 'to';

export interface AccountEntryResolution {
  fromAccount: string;
  toAccount: string;
  lockedSlot: AccountEntryLockedSlot;
  /** Read-only context label, e.g. "From BPI" / "Refund to Cash" / "Into Card". */
  label: string;
  direction: AccountEntryDirection;
  /** True when the locked account is archived or missing. */
  lockedAccountUnavailable: boolean;
  /** Active accounts allowed as the transfer counterparty (locked excluded). */
  counterpartyAccounts: Account[];
  /** Valid active counterparty id for a Transfer, otherwise ''. */
  counterpartyId: string;
  /** True when a previously selected counterparty was archived/missing. */
  counterpartyCleared: boolean;
}

export interface ResolveAccountEntryInput {
  context: QuickAddAccountContext;
  type: TransactionType;
  entryKind?: TransactionEntryKind | string | null;
  accounts: readonly Account[];
  /** Current slots used to preserve a valid transfer counterparty. */
  fromAccount?: string;
  toAccount?: string;
  /** Explicit transfer direction state; falls back to context.direction then 'out'. */
  direction?: AccountEntryDirection;
  /** When false, account validity checks are deferred (accounts still loading). */
  validateAccounts?: boolean;
}

export function normalizeAccountEntryDirection(
  value: AccountEntryDirection | string | null | undefined
): AccountEntryDirection {
  return value === 'in' ? 'in' : 'out';
}

function normalizeEntryKindForContext(
  value: TransactionEntryKind | string | null | undefined
): TransactionEntryKind {
  return value === 'refund' || value === 'reconciliation_adjustment'
    ? value
    : 'standard';
}

export function resolveAccountEntry(
  input: ResolveAccountEntryInput
): AccountEntryResolution {
  const { context, accounts } = input;
  const lockedId = context.accountId;
  const direction = normalizeAccountEntryDirection(input.direction ?? context.direction);
  const validateAccounts = input.validateAccounts !== false;
  const entryKind = normalizeEntryKindForContext(input.entryKind);

  const lockedAccount = lockedId
    ? accounts.find((account) => account.id === lockedId)
    : undefined;
  const accountName = lockedAccount?.name || lockedId;
  const lockedAccountUnavailable = validateAccounts
    ? !lockedAccount || isArchivedAccount(lockedAccount)
    : false;

  const activeIds = new Set(
    accounts
      .filter((account) => !isArchivedAccount(account))
      .map((account) => account.id)
  );

  const counterpartyAccounts = getAccountPickerAccounts(accounts).filter(
    (account) => !lockedId || account.id !== lockedId
  );

  const rawCandidates =
    input.type === 'transaction'
      ? direction === 'out'
        ? [input.toAccount ?? '', input.fromAccount ?? '']
        : [input.fromAccount ?? '', input.toAccount ?? '']
      : [];
  const candidates = rawCandidates.filter(
    (candidate) => candidate !== '' && candidate !== lockedId
  );

  let counterpartyId = '';
  let counterpartyCleared = false;
  if (input.type === 'transaction' && candidates.length > 0) {
    if (!validateAccounts) {
      counterpartyId = candidates[0];
    } else {
      const valid = candidates.find((candidate) => activeIds.has(candidate));
      if (valid) {
        counterpartyId = valid;
      } else {
        counterpartyCleared = true;
      }
    }
  }

  if (input.type === 'income') {
    return {
      fromAccount: '',
      toAccount: lockedId,
      lockedSlot: 'to',
      label: `To ${accountName}`,
      direction,
      lockedAccountUnavailable,
      counterpartyAccounts,
      counterpartyId: '',
      counterpartyCleared: false,
    };
  }

  if (input.type === 'expense') {
    if (entryKind === 'refund') {
      return {
        fromAccount: '',
        toAccount: lockedId,
        lockedSlot: 'to',
        label: `Refund to ${accountName}`,
        direction,
        lockedAccountUnavailable,
        counterpartyAccounts,
        counterpartyId: '',
        counterpartyCleared: false,
      };
    }
    return {
      fromAccount: lockedId,
      toAccount: '',
      lockedSlot: 'from',
      label: `From ${accountName}`,
      direction,
      lockedAccountUnavailable,
      counterpartyAccounts,
      counterpartyId: '',
      counterpartyCleared: false,
    };
  }

  // type === 'transaction'
  if (direction === 'in') {
    return {
      fromAccount: counterpartyId,
      toAccount: lockedId,
      lockedSlot: 'to',
      label: `Into ${accountName}`,
      direction,
      lockedAccountUnavailable,
      counterpartyAccounts,
      counterpartyId,
      counterpartyCleared,
    };
  }

  return {
    fromAccount: lockedId,
    toAccount: counterpartyId,
    lockedSlot: 'from',
    label: `From ${accountName}`,
    direction,
    lockedAccountUnavailable,
    counterpartyAccounts,
    counterpartyId,
    counterpartyCleared,
  };
}
