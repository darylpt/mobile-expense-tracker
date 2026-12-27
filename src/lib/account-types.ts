// ============================================================
// account-types.ts — Pure account classification helpers & defaults
// Zero side effects; safe for client, server, and IDB upgrade callbacks.
// ============================================================

import type {
  Account,
  AccountClass,
  AccountType,
  AssetAccountType,
  LiabilityAccountType,
} from '@/types';

export const ASSET_ACCOUNT_TYPES = [
  'cash',
  'bank',
  'ewallet',
  'savings',
  'investment',
  'receivable',
  'custodial',
  'other',
] as const satisfies readonly AssetAccountType[];

export const LIABILITY_ACCOUNT_TYPES = [
  'credit_card',
  'bnpl',
  'loan',
] as const satisfies readonly LiabilityAccountType[];

export const ALL_ACCOUNT_TYPES = [
  ...ASSET_ACCOUNT_TYPES,
  ...LIABILITY_ACCOUNT_TYPES,
] as const satisfies readonly AccountType[];

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  cash: 'Cash',
  bank: 'Bank',
  ewallet: 'E-Wallet',
  savings: 'Savings',
  investment: 'Investment',
  receivable: 'Receivable',
  custodial: 'Custodial / Shared',
  other: 'Other',
  credit_card: 'Credit Card',
  bnpl: 'BNPL',
  loan: 'Loan',
};

const ASSET_TYPE_SET: ReadonlySet<string> = new Set(ASSET_ACCOUNT_TYPES);
const LIABILITY_TYPE_SET: ReadonlySet<string> = new Set(LIABILITY_ACCOUNT_TYPES);
const SPENDABLE_ASSET_TYPE_SET: ReadonlySet<AccountType> = new Set<AccountType>([
  'cash',
  'bank',
  'ewallet',
  'other',
]);
const SAVINGS_OR_GOAL_TYPE_SET: ReadonlySet<AccountType> = new Set<AccountType>([
  'savings',
  'investment',
  'receivable',
]);

const MAX_ROLLUP_GROUP_LENGTH = 64;

function isAssetAccountType(value: unknown): value is AssetAccountType {
  return typeof value === 'string' && ASSET_TYPE_SET.has(value);
}

function isLiabilityAccountType(value: unknown): value is LiabilityAccountType {
  return typeof value === 'string' && LIABILITY_TYPE_SET.has(value);
}

function isAccountType(value: unknown): value is AccountType {
  return isAssetAccountType(value) || isLiabilityAccountType(value);
}

/** Return the owning account class ('asset' | 'liability') for any AccountType. */
export function getAccountClassForType(type: AccountType): AccountClass {
  return isLiabilityAccountType(type) ? 'liability' : 'asset';
}

/**
 * Default spendable inclusion rule:
 * true only for asset accounts of type cash, bank, ewallet, or other;
 * false for savings, investment, receivable, custodial, and all liabilities.
 */
export function getDefaultIncludeInSpendable(
  accountClass: AccountClass,
  accountType: AccountType
): boolean {
  return accountClass === 'asset' && SPENDABLE_ASSET_TYPE_SET.has(accountType);
}

export type NormalizedAccountMetadata = Required<
  Pick<Account, 'accountClass' | 'accountType' | 'includeInSpendableTotal'>
> & {
  creditLimit: number | null;
  statementDay: number | null;
  paymentDueDay: number | null;
  rollupGroup: string | null;
  archived: boolean;
};

/**
 * Normalize an account's typed metadata to canonical defaults and invariants.
 * - Legacy accounts missing accountClass/accountType default to asset / other / spendable=true.
 * - Liabilities always enforce accountClass='liability' and includeInSpendableTotal=false.
 * - Custodial accounts always enforce includeInSpendableTotal=false.
 * - creditLimit must be a positive finite number, else null.
 * - statementDay / paymentDueDay must be integers in 1..28, else null.
 * - rollupGroup is trimmed and capped at 64 chars (empty -> null).
 */
export function normalizeAccountMetadata(account: Partial<Account>): NormalizedAccountMetadata {
  let accountClass: AccountClass;
  let accountType: AccountType;

  if (isLiabilityAccountType(account.accountType)) {
    accountClass = 'liability';
    accountType = account.accountType;
  } else if (account.accountClass === 'liability') {
    accountClass = 'liability';
    accountType = 'credit_card';
  } else if (isAssetAccountType(account.accountType)) {
    accountClass = 'asset';
    accountType = account.accountType;
  } else {
    accountClass = 'asset';
    accountType = 'other';
  }

  const includeInSpendableTotal =
    accountClass === 'liability' || accountType === 'custodial'
      ? false
      : typeof account.includeInSpendableTotal === 'boolean'
        ? account.includeInSpendableTotal
        : getDefaultIncludeInSpendable(accountClass, accountType);

  const creditLimit =
    typeof account.creditLimit === 'number' &&
    Number.isFinite(account.creditLimit) &&
    account.creditLimit > 0
      ? account.creditLimit
      : null;

  const statementDay =
    typeof account.statementDay === 'number' &&
    Number.isInteger(account.statementDay) &&
    account.statementDay >= 1 &&
    account.statementDay <= 28
      ? account.statementDay
      : null;

  const paymentDueDay =
    typeof account.paymentDueDay === 'number' &&
    Number.isInteger(account.paymentDueDay) &&
    account.paymentDueDay >= 1 &&
    account.paymentDueDay <= 28
      ? account.paymentDueDay
      : null;

  let rollupGroup: string | null = null;
  if (typeof account.rollupGroup === 'string') {
    const trimmed = account.rollupGroup.trim();
    if (trimmed.length > 0) {
      rollupGroup = trimmed.slice(0, MAX_ROLLUP_GROUP_LENGTH);
    }
  }

  return {
    accountClass,
    accountType,
    includeInSpendableTotal,
    creditLimit,
    statementDay,
    paymentDueDay,
    rollupGroup,
    archived: account.archived === true,
  };
}

/** True only for an explicitly archived account (`archived === true`). */
export function isArchivedAccount(account: Pick<Account, 'archived'>): boolean {
  return account.archived === true;
}

/**
 * Accounts offered by new-entry pickers: active accounts plus any archived
 * account whose id is explicitly preserved for an existing reference.
 * Preserves input order, ignores unknown ids, and never mutates the input.
 */
export function getAccountPickerAccounts(
  accounts: readonly Account[],
  preserveIds: readonly string[] = []
): Account[] {
  const preserved = new Set(preserveIds);
  return accounts.filter(
    (account) => !isArchivedAccount(account) || preserved.has(account.id)
  );
}

/** Picker label: appends " (Archived)" only for archived accounts. */
export function getAccountPickerLabel(account: Pick<Account, 'name' | 'archived'>): string {
  return isArchivedAccount(account) ? `${account.name} (Archived)` : account.name;
}

/**
 * Resolve an account id only when it names an active account.
 * Unknown and archived ids both resolve to ''.
 */
export function resolveActiveAccountId(
  accounts: readonly Account[],
  id: string
): string {
  if (!id) return '';
  const account = accounts.find((candidate) => candidate.id === id);
  return account && !isArchivedAccount(account) ? account.id : '';
}

/** True when the account is a liability (credit_card, bnpl, loan, or accountClass === 'liability'). */
export function isLiabilityAccount(
  account: Pick<Account, 'accountClass' | 'accountType'>
): boolean {
  return (
    account.accountClass === 'liability' ||
    isLiabilityAccountType(account.accountType)
  );
}

/** True when the account is an asset earmarked for savings, investment, or receivables. */
export function isSavingsOrGoalAccount(
  account: Pick<Account, 'accountClass' | 'accountType'>
): boolean {
  if (isLiabilityAccount(account)) return false;
  return (
    account.accountType !== undefined &&
    SAVINGS_OR_GOAL_TYPE_SET.has(account.accountType)
  );
}

/** True when the account is a custodial / shared asset excluded from personal net worth. */
export function isCustodialAccount(
  account: Pick<Account, 'accountClass' | 'accountType'>
): boolean {
  if (isLiabilityAccount(account)) return false;
  return account.accountType === 'custodial';
}

/**
 * Validate user-supplied account metadata fields.
 * Returns a human-readable error message when invalid, or null if valid.
 */
export function validateAccountMetadata(input: Partial<Account>): string | null {
  if (
    input.accountClass !== undefined &&
    input.accountClass !== 'asset' &&
    input.accountClass !== 'liability'
  ) {
    return `Invalid account class: "${String(input.accountClass)}".`;
  }

  if (input.accountType !== undefined && !isAccountType(input.accountType)) {
    return `Invalid account type: "${String(input.accountType)}".`;
  }

  if (input.accountClass !== undefined && input.accountType !== undefined) {
    const expectedClass = getAccountClassForType(input.accountType);
    if (input.accountClass !== expectedClass) {
      return `Account type "${input.accountType}" requires account class "${expectedClass}", not "${input.accountClass}".`;
    }
  }

  if (
    input.accountType === 'custodial' &&
    input.includeInSpendableTotal === true
  ) {
    return 'Custodial accounts cannot be included in spendable total.';
  }

  if (input.creditLimit !== undefined && input.creditLimit !== null) {
    if (
      typeof input.creditLimit !== 'number' ||
      !Number.isFinite(input.creditLimit) ||
      input.creditLimit <= 0
    ) {
      return 'Credit limit must be a positive number.';
    }
  }

  if (input.statementDay !== undefined && input.statementDay !== null) {
    if (
      typeof input.statementDay !== 'number' ||
      !Number.isInteger(input.statementDay) ||
      input.statementDay < 1 ||
      input.statementDay > 28
    ) {
      return 'Statement day must be a whole number between 1 and 28.';
    }
  }

  if (input.paymentDueDay !== undefined && input.paymentDueDay !== null) {
    if (
      typeof input.paymentDueDay !== 'number' ||
      !Number.isInteger(input.paymentDueDay) ||
      input.paymentDueDay < 1 ||
      input.paymentDueDay > 28
    ) {
      return 'Payment due day must be a whole number between 1 and 28.';
    }
  }

  return null;
}
