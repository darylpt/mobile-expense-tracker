import type { Account, BudgetTarget, CashDenomination, Category, Payout, Transaction } from '@/types';
import { normalizeAccountMetadata } from './account-types';
import type { ParsedCsv } from './csv-import';

/** The six stores a CSV import replaces. */
export const MANAGED_STORES = [
  'accounts',
  'categories',
  'transactions',
  'cashDenominations',
  'payouts',
  'budgetTargets',
] as const;

export type ManagedStore = (typeof MANAGED_STORES)[number];

/** Marker key used when Supabase auth is disabled and the app is local-only. */
export const LOCAL_DATASET_OWNER = 'local';

export type DatasetReplacementStatus = 'pending' | 'applied' | 'failed' | 'conflict';

export interface DatasetSnapshot {
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  cashDenominations: CashDenomination[];
  payouts: Payout[];
  budgetTargets: BudgetTarget[];
}

export interface DatasetReplacementMarker {
  userId: string;
  generation: number;
  snapshotId: string;
  status: DatasetReplacementStatus;
  snapshot: DatasetSnapshot | null;
  remoteGeneration: number | null;
  attempts: number;
  lastError: string | null;
  updatedAt: number;
}

export function isManagedStore(storeName: string): storeName is ManagedStore {
  return (MANAGED_STORES as readonly string[]).includes(storeName);
}

/**
 * Deterministic account-name identity rule: Unicode NFKC, trim, collapse
 * internal whitespace to one space, lowercase.
 *
 * Matching only happens when exactly one imported account and exactly one
 * existing account share the normalized name. Duplicate normalized names on
 * either side are ambiguous and never matched.
 */
export function normalizeAccountName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Deterministic category-name identity rule, matching the account rule.
 */
export function normalizeCategoryName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Entity shape accepted by retainExistingCategoryIds (parsed CSV or snapshot). */
export interface CategoryIdentityCarrier {
  categories: Category[];
  transactions: Transaction[];
  budgetTargets?: BudgetTarget[];
}

/**
 * Reuse existing local category IDs for imported categories whose
 * `(normalizedName, type)` key is unambiguous on both sides, then remap
 * transaction categoryId/feeCategoryId references (and optional budgetTarget
 * categoryId references) to those retained IDs.
 */
export function retainExistingCategoryIds<T extends CategoryIdentityCarrier>(
  parsed: T,
  existingCategories: Category[],
  budgetTargetsArg?: BudgetTarget[]
): T & { budgetTargets?: BudgetTarget[] } {
  const existingByKey = new Map<string, Category[]>();
  for (const category of existingCategories) {
    const key = `${normalizeCategoryName(category.name)}\u0000${category.type}`;
    const matches = existingByKey.get(key) ?? [];
    matches.push(category);
    existingByKey.set(key, matches);
  }

  const parsedKeyCounts = new Map<string, number>();
  for (const category of parsed.categories) {
    const key = `${normalizeCategoryName(category.name)}\u0000${category.type}`;
    parsedKeyCounts.set(key, (parsedKeyCounts.get(key) ?? 0) + 1);
  }

  const oldToNewId = new Map<string, string>();
  const categories = parsed.categories.map((category) => {
    const key = `${normalizeCategoryName(category.name)}\u0000${category.type}`;
    const matches = existingByKey.get(key) ?? [];
    const retained =
      parsedKeyCounts.get(key) === 1 && matches.length === 1 ? matches[0] : null;
    const id = retained?.id ?? category.id;
    oldToNewId.set(category.id, id);
    if (retained) {
      return {
        ...category,
        id,
        createdAt: retained.createdAt,
      };
    }
    return { ...category };
  });

  const remapCategoryRef = (
    id: string | null | undefined
  ): string | null | undefined => {
    if (id === undefined) return undefined;
    if (id === null) return null;
    return oldToNewId.get(id) ?? id;
  };

  const transactions = parsed.transactions.map((tx) => {
    const next: Transaction = { ...tx };
    if (tx.categoryId !== undefined) {
      next.categoryId = remapCategoryRef(tx.categoryId) as string | null;
    }
    if (tx.feeCategoryId !== undefined) {
      next.feeCategoryId = remapCategoryRef(tx.feeCategoryId) as string | null;
    }
    return next;
  });

  const sourceTargets = budgetTargetsArg ?? parsed.budgetTargets;
  const budgetTargets = sourceTargets?.map((target) => {
    if (target.categoryId === undefined || target.categoryId === null) {
      return { ...target };
    }
    return {
      ...target,
      categoryId: (oldToNewId.get(target.categoryId) ?? target.categoryId),
    };
  });

  return {
    ...parsed,
    categories,
    transactions,
    ...(budgetTargets !== undefined ? { budgetTargets } : {}),
  } as T & { budgetTargets?: BudgetTarget[] };
}

/**
 * Reuse existing local account IDs for imported accounts whose normalized
 * names are unambiguous on both sides, then remap transaction account
 * references to those retained IDs. Unmatched accounts keep the
 * parser-generated ID.
 */
export function retainExistingAccountIds(parsed: ParsedCsv, existingAccounts: Account[]): ParsedCsv {
  const accountsByNormalized = new Map<string, Account[]>();
  for (const account of existingAccounts) {
    const key = normalizeAccountName(account.name);
    const matches = accountsByNormalized.get(key) ?? [];
    matches.push(account);
    accountsByNormalized.set(key, matches);
  }

  const parsedKeyCounts = new Map<string, number>();
  for (const account of parsed.accounts) {
    const key = normalizeAccountName(account.name);
    parsedKeyCounts.set(key, (parsedKeyCounts.get(key) ?? 0) + 1);
  }

  const oldToNewId = new Map<string, string>();
  const accounts = parsed.accounts.map((account) => {
    const key = normalizeAccountName(account.name);
    const matches = accountsByNormalized.get(key) ?? [];
    const retained = parsedKeyCounts.get(key) === 1 && matches.length === 1 ? matches[0] : null;
    const id = retained?.id ?? account.id;
    oldToNewId.set(account.id, id);
    if (retained) {
      const retainedMeta = normalizeAccountMetadata(retained);
      return {
        ...account,
        ...retainedMeta,
        id,
        createdAt: retained.createdAt,
      };
    }
    return {
      ...account,
      ...normalizeAccountMetadata(account),
    };
  });

  const remap = (id: string | null): string | null => {
    if (!id) return null;
    return oldToNewId.get(id) ?? id;
  };

  const transactions = parsed.transactions.map((tx) => ({
    ...tx,
    fromAccount: remap(tx.fromAccount),
    toAccount: remap(tx.toAccount),
  }));

  return { ...parsed, accounts, transactions };
}

/**
 * Next local generation for an import. A conflicted marker adopts the remote
 * generation plus one, so the user's explicit retry supersedes the other device.
 */
export function nextDatasetGeneration(previous: DatasetReplacementMarker | null): number {
  if (!previous) return 1;
  if (previous.status === 'conflict' && previous.remoteGeneration !== null) {
    return Math.max(previous.generation, previous.remoteGeneration) + 1;
  }
  return previous.generation + 1;
}
