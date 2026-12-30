// ============================================================
// Static constants for the Expense Tracker
// ============================================================

/** IDB database configuration */
export const DB_NAME = 'expense-tracker-db';
export const DB_VERSION = 22;

/** Default fee category label for atomic transfer fees. */
export const DEFAULT_TRANSFER_FEE_CATEGORY = 'Bank Fees';

/** Category label for posted reconciliation adjustments. */
export const RECONCILIATION_ADJUSTMENT_CATEGORY = 'Reconciliation Adjustment';

/** localStorage key recording how many legacy expense-to-account rows were migrated in IDB v17. */
export const SAVINGS_MIGRATION_NOTICE_KEY = 'savings_transfer_migration_notice_v17';

/** localStorage key identifying which account's data is cached locally. */
export const LAST_USER_STORAGE_KEY = 'lastUserId';

/**
 * Device-local viewing preference for masking monetary amounts (`hideAmounts`).
 * Never synced to Supabase or stored in IndexedDB (DD-114).
 */
export const HIDE_AMOUNTS_STORAGE_KEY = 'expense_tracker_hide_amounts_v1';

/** Object store names */
export const STORES = {
  TRANSACTIONS: 'transactions',
  ACCOUNTS: 'accounts',
  CATEGORIES: 'categories',
  CASH_DENOMINATIONS: 'cashDenominations',
  PAYOUTS: 'payouts',
  PAYOUT_PLANS: 'payoutPlans',
  INSTALLMENT_BILLS: 'installmentBills',
  BUDGET_TARGETS: 'budgetTargets',
  DATASET_MARKERS: 'datasetMarkers',
  SYNC_QUEUE: 'syncQueue',
  /** Recoverable snapshots of records removed by a pull or replacement. */
  SYNC_DELETIONS: 'syncDeletions',
  /** Per-record server revision observed at the last successful sync. */
  SYNC_META: 'syncMeta',
  STOCKS: 'stocks',
  STOCK_TRANSACTIONS: 'stockTransactions',
  DIVIDENDS: 'dividends',
  BALANCE_SNAPSHOTS: 'balanceSnapshots',
  TRANSACTION_TEMPLATES: 'transactionTemplates',
  OCCURRENCE_RESOLUTIONS: 'occurrenceResolutions',
} as const;
