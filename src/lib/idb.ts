// ============================================================
// IndexedDB wrapper using the `idb` library
// Provides CRUD operations for transactions, accounts, categories,
// cash denominations, and payouts.
// ============================================================

import { openDB, type IDBPDatabase, type IDBPObjectStore } from 'idb';
import type { Transaction, Account, Category, CashDenomination, Payout, PayoutPlan, InstallmentBill, BudgetTarget, Stock, StockTransaction, Dividend, BalanceSnapshot, TransactionTemplate, OccurrenceResolution, DueSourceKind } from '@/types';
import { DB_NAME, DB_VERSION, STORES, LAST_USER_STORAGE_KEY, SAVINGS_MIGRATION_NOTICE_KEY, DEFAULT_TRANSFER_FEE_CATEGORY } from './constants';
import { validateInstallmentBill, validatePayoutPlan } from './payout-plan';
import { normalizeTransactionTemplate, validateTransactionTemplate } from './templates';
import { normalizeOccurrenceResolution } from './due-suggestions';
import {
  getAccountClassForType,
  getDefaultIncludeInSpendable,
  normalizeAccountMetadata,
  validateAccountMetadata,
} from './account-types';
import { isCashAccount } from './reconciliation';
import { generateId } from './utils';
import { parseCsv, type ParsedCsv } from './csv-import';
import { selectBudgetTargetForScope } from './budgets';
import {
  LOCAL_DATASET_OWNER,
  MANAGED_STORES,
  isManagedStore,
  nextDatasetGeneration,
  retainExistingAccountIds,
  retainExistingCategoryIds,
  type DatasetReplacementMarker,
  type DatasetSnapshot,
} from './dataset-replacement';
import {
  normalizeTransactionSemantics,
  validateTransactionSemantics,
} from './transaction-semantics';
import {
  affectedTransactionIds,
  findSelfTransferConflicts,
  groupTransactionsByMissingAccount,
  relinkTransactionReferences,
  type MissingAccountGroup,
} from './orphans';

// ============================================================
// Sync Queue Types (stored in IndexedDB, processed by sync.ts)
// ============================================================

export type SyncOperation = 'create' | 'update' | 'delete';

export interface SyncQueueEntry {
  id: string;
  storeName: string;
  recordId: string;
  operation: SyncOperation;
  // ponytail: unknown is fine here — IndexedDB accepts any structured-cloneable value
  payload: unknown;
  timestamp: number;
  retryCount: number;
  /** Applied dataset generation when the entry was enqueued. */
  datasetGeneration?: number;
  /**
   * Expected revision captured before the first revision-RPC attempt. Retries
   * reuse this exact value so an interrupted cleanup cannot change the request
   * fingerprint and force a false manual reconciliation.
   */
  expectedRevision?: number;
  /**
   * Set when a revision conflict was explicitly resolved. If the revision RPC
   * is absent on retry, the entry must become manual/discardable instead of
   * falling back to legacy compare-and-set with a stale timestamp.
   */
  requiresRevisionRpc?: boolean;
  /**
   * Account that produced this mutation. `null`/absent means ownership is
   * unproven: the entry is never replayed for a different account.
   */
  ownerId?: string | null;
  /**
   * `paused` means automatic retries stopped after repeated failures. The entry
   * and its payload stay on disk until the user retries it; it is never deleted
   * for failing. `blocked` means it must not be attempted under the current
   * account (ownership mismatch, a server revision it cannot prove, or a
   * receipt requiring manual reconciliation).
   */
  state?: 'pending' | 'paused' | 'blocked';
  /**
   * Why automatic replay is refused: another account's work, a revision
   * conflict, a receipt whose content cannot be verified, or a server/app
   * version that rejects the revision protocol.
   */
  blockReason?: 'ownership' | 'revision' | 'manual' | 'upgrade';
  /** Last failure message, kept for the paused/retry UI and export. */
  lastError?: string | null;
}

/** Durable snapshot of a record removed by a pull or a local delete. */
export interface SyncDeletionSnapshot {
  id: string;
  storeName: string;
  recordId: string;
  payload: unknown;
  deletedAt: number;
  reason: 'remote-tombstone' | 'stale-dataset-generation' | 'local-delete';
  remoteDeletedAt: string | null;
  /** Account that owned the cache when the snapshot was archived. */
  ownerId?: string | null;
  /** Queue entry that caused a `local-delete` snapshot (for cleanup). */
  queueEntryId?: string | null;
  /** Shared group id for cascade / bulk local deletes. */
  cascadeGroupId?: string | null;
}

/**
 * Server revision a record had at its last successful sync. Used as the
 * compare-and-set token on the next write and to detect a remote change made by
 * another client.
 */
export interface SyncMetaEntry {
  /** `${storeName}:${recordId}` */
  id: string;
  storeName: string;
  recordId: string;
  ownerId: string | null;
  /** Raw server `updated_at` (or immutable `created_at`) of that row. */
  baselineRevision: string | null;
  /** Server-owned `revision`, present only once the revision protocol is live. */
  revision?: number | null;
  updatedAt: number;
}

// ============================================================
// DB Schema
// ============================================================

/** Schema type for our IndexedDB database */
export interface ExpenseTrackerDB {
  [STORES.TRANSACTIONS]: {
    key: string;
    value: Transaction;
    indexes: {
      date: string;
      type: string;
      category: string;
      account: string;
      fromAccount: string | null;
      toAccount: string | null;
    };
  };
  [STORES.ACCOUNTS]: {
    key: string;
    value: Account;
    indexes: {
      name: string;
    };
  };
  [STORES.CATEGORIES]: {
    key: string;
    value: Category;
    indexes: {
      name: string;
      type: string;
    };
  };
  [STORES.CASH_DENOMINATIONS]: {
    key: string;
    value: CashDenomination;
    indexes: {
      date: string;
      'by-account-date': [string, string];
    };
  };
  [STORES.PAYOUTS]: {
    key: string;
    value: Payout;
    indexes: {
      date: string;
    };
  };
  [STORES.PAYOUT_PLANS]: {
    key: string;
    value: PayoutPlan;
    indexes: {
      'by-payout-date': string;
    };
  };
  [STORES.INSTALLMENT_BILLS]: {
    key: string;
    value: InstallmentBill;
    indexes: {
      'by-account': string;
      'by-billing-day': number;
    };
  };
  [STORES.BUDGET_TARGETS]: {
    key: string;
    value: BudgetTarget;
    indexes: {
      category: string;
      month: string;
    };
  };
  [STORES.SYNC_QUEUE]: {
    key: string;
    value: SyncQueueEntry;
    indexes: {
      byTimestamp: number;
    };
  };
  [STORES.SYNC_DELETIONS]: {
    key: string;
    value: SyncDeletionSnapshot;
    indexes: {
      storeName: string;
    };
  };
  [STORES.SYNC_META]: {
    key: string;
    value: SyncMetaEntry;
    indexes: {
      storeName: string;
    };
  };
  [STORES.DATASET_MARKERS]: {
    key: string;
    value: DatasetReplacementMarker;
  };
  [STORES.STOCKS]: {
    key: string;
    value: Stock;
    indexes: { ticker: string; };
  };
  [STORES.STOCK_TRANSACTIONS]: {
    key: string;
    value: StockTransaction;
    indexes: { stockId: string; date: string; type: string; };
  };
  [STORES.DIVIDENDS]: {
    key: string;
    value: Dividend;
    indexes: { stockId: string; exDate: string; payDate: string; type: string; };
  };
  [STORES.BALANCE_SNAPSHOTS]: {
    key: string;
    value: BalanceSnapshot;
    indexes: {
      accountId: string;
    };
  };
  [STORES.TRANSACTION_TEMPLATES]: {
    key: string;
    value: TransactionTemplate;
    indexes: {
      'by-sort-order': number;
      'by-type': string;
    };
  };
  [STORES.OCCURRENCE_RESOLUTIONS]: {
    key: string;
    value: OccurrenceResolution;
    indexes: {
      'by-occurrence-key': string;
      'by-due-date': string;
      'by-source': string;
    };
  };
}

/**
 * Single in-flight open. Every caller awaits this promise, so none of them can
 * use the database before the persisted dataset generation is hydrated.
 */
let dbPromise: Promise<IDBPDatabase<ExpenseTrackerDB>> | null = null;

let activeDatasetGeneration = 0;

/**
 * Open (or create) the IndexedDB database and initialize stores/indexes.
 * Resolves only after dataset markers have hydrated the active generation.
 */
export async function getDB(): Promise<IDBPDatabase<ExpenseTrackerDB>> {
  if (!dbPromise) {
    dbPromise = openHydratedDB().catch((error: unknown) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

async function openHydratedDB(): Promise<IDBPDatabase<ExpenseTrackerDB>> {
  const db = await openDB<ExpenseTrackerDB>(DB_NAME, DB_VERSION, {
    // ponytail: no automated migration test. If a user reports data loss on upgrade,
    // write a test that opens an old-version DB fixture, runs the upgrade path,
    // and asserts data survives. Classic IndexedDB footgun.
    async upgrade(db, oldVersion, _newVersion, transaction) {
      // ── Create stores if they don't exist yet ──

      // Transactions Store
      if (!db.objectStoreNames.contains(STORES.TRANSACTIONS)) {
        const txStore = db.createObjectStore(STORES.TRANSACTIONS, { keyPath: 'id' });
        txStore.createIndex('date', 'date', { unique: false });
        txStore.createIndex('type', 'type', { unique: false });
        txStore.createIndex('category', 'category', { unique: false });
        txStore.createIndex('account', 'account', { unique: false });
        txStore.createIndex('fromAccount', 'fromAccount', { unique: false });
        txStore.createIndex('toAccount', 'toAccount', { unique: false });
      }

      // Accounts Store
      if (!db.objectStoreNames.contains(STORES.ACCOUNTS)) {
        const acctStore = db.createObjectStore(STORES.ACCOUNTS, { keyPath: 'id' });
        acctStore.createIndex('name', 'name', { unique: true });
      }

      // Categories Store
      if (!db.objectStoreNames.contains(STORES.CATEGORIES)) {
        const catStore = db.createObjectStore(STORES.CATEGORIES, { keyPath: 'id' });
        catStore.createIndex('name', 'name', { unique: false });
        catStore.createIndex('type', 'type', { unique: false });
      }

      // ── New stores added in v3 ──
      if (!db.objectStoreNames.contains(STORES.CASH_DENOMINATIONS)) {
        const cdStore = db.createObjectStore(STORES.CASH_DENOMINATIONS, { keyPath: 'id' });
        cdStore.createIndex('date', 'date', { unique: false });
        cdStore.createIndex('by-account-date', ['accountId', 'date'], { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.PAYOUTS)) {
        const pStore = db.createObjectStore(STORES.PAYOUTS, { keyPath: 'id' });
        pStore.createIndex('date', 'date', { unique: false });
      }

      // ── New stores added in v4 ──
      if (!db.objectStoreNames.contains(STORES.BUDGET_TARGETS)) {
        const btStore = db.createObjectStore(STORES.BUDGET_TARGETS, { keyPath: 'id' });
        btStore.createIndex('category', 'category', { unique: false });
        btStore.createIndex('month', 'month', { unique: false });
      }

      // ── New store added in v5 (sync queue) ──
      if (!db.objectStoreNames.contains(STORES.SYNC_QUEUE)) {
        const sqStore = db.createObjectStore(STORES.SYNC_QUEUE, { keyPath: 'id' });
        sqStore.createIndex('byTimestamp', 'timestamp', { unique: false });
      }

      // ── New store added in v15 (recoverable deletion archive) ──
      if (!db.objectStoreNames.contains(STORES.SYNC_DELETIONS)) {
        const delStore = db.createObjectStore(STORES.SYNC_DELETIONS, { keyPath: 'id' });
        delStore.createIndex('storeName', 'storeName', { unique: false });
      }

      // ── New store added in v16 (per-record server baseline) ──
      if (!db.objectStoreNames.contains(STORES.SYNC_META)) {
        const metaStore = db.createObjectStore(STORES.SYNC_META, { keyPath: 'id' });
        metaStore.createIndex('storeName', 'storeName', { unique: false });
      }

      // ── New store added in v14 (durable dataset replacement marker) ──
      if (!db.objectStoreNames.contains(STORES.DATASET_MARKERS)) {
        db.createObjectStore(STORES.DATASET_MARKERS, { keyPath: 'userId' });
      }

      // ── New stores added in v11 (stock portfolio tracker) ──
      if (!db.objectStoreNames.contains(STORES.STOCKS)) {
        const sStore = db.createObjectStore(STORES.STOCKS, { keyPath: 'id' });
        sStore.createIndex('ticker', 'ticker', { unique: true });
      }

      if (!db.objectStoreNames.contains(STORES.STOCK_TRANSACTIONS)) {
        const stStore = db.createObjectStore(STORES.STOCK_TRANSACTIONS, { keyPath: 'id' });
        stStore.createIndex('stockId', 'stockId', { unique: false });
        stStore.createIndex('date', 'date', { unique: false });
        stStore.createIndex('type', 'type', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.DIVIDENDS)) {
        const dStore = db.createObjectStore(STORES.DIVIDENDS, { keyPath: 'id' });
        dStore.createIndex('stockId', 'stockId', { unique: false });
        dStore.createIndex('exDate', 'exDate', { unique: false });
        dStore.createIndex('payDate', 'payDate', { unique: false });
        dStore.createIndex('type', 'type', { unique: false });
      }

      // ── New stores added in v12 (balance snapshots for sync) ──
      if (!db.objectStoreNames.contains(STORES.BALANCE_SNAPSHOTS)) {
        const bsStore = db.createObjectStore(STORES.BALANCE_SNAPSHOTS, { keyPath: 'id' });
        bsStore.createIndex('accountId', 'accountId', { unique: false });
      }

      // ── New stores added in v18 (rolling payout plans + installment bills) ──
      if (oldVersion < 18) {
        if (!db.objectStoreNames.contains(STORES.PAYOUT_PLANS)) {
          const planStore = db.createObjectStore(STORES.PAYOUT_PLANS, { keyPath: 'id' });
          planStore.createIndex('by-payout-date', 'payoutDate', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.INSTALLMENT_BILLS)) {
          const billStore = db.createObjectStore(STORES.INSTALLMENT_BILLS, { keyPath: 'id' });
          billStore.createIndex('by-account', 'accountId', { unique: false });
          billStore.createIndex('by-billing-day', 'billingDay', { unique: false });
        }
      }

      // ── New stores added in v21 (Quick Add templates + occurrence resolutions) ──
      if (oldVersion < 21) {
        if (!db.objectStoreNames.contains(STORES.TRANSACTION_TEMPLATES)) {
          const templateStore = db.createObjectStore(STORES.TRANSACTION_TEMPLATES, {
            keyPath: 'id',
          });
          templateStore.createIndex('by-sort-order', 'sortOrder', { unique: false });
          templateStore.createIndex('by-type', 'type', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.OCCURRENCE_RESOLUTIONS)) {
          const resolutionStore = db.createObjectStore(STORES.OCCURRENCE_RESOLUTIONS, {
            keyPath: 'id',
          });
          resolutionStore.createIndex('by-occurrence-key', 'occurrenceKey', {
            unique: false,
          });
          resolutionStore.createIndex('by-due-date', 'dueDate', { unique: false });
          resolutionStore.createIndex('by-source', 'sourceId', { unique: false });
        }
      }

      // ── Migration: v5 → v6 (category + account sortOrder) ──
      if (oldVersion < 6) {
        if (db.objectStoreNames.contains(STORES.CATEGORIES)) {
          const catStore = transaction.objectStore(STORES.CATEGORIES);
          let cursor = await catStore.openCursor();
          let order = 0;
          while (cursor) {
            await cursor.update({ ...cursor.value, sortOrder: order });
            order += 1000;
            cursor = await cursor.continue();
          }
        }
        if (db.objectStoreNames.contains(STORES.ACCOUNTS)) {
          const acctStore = transaction.objectStore(STORES.ACCOUNTS);
          let cursor = await acctStore.openCursor();
          let order = 0;
          while (cursor) {
            await cursor.update({ ...cursor.value, sortOrder: order });
            order += 1000;
            cursor = await cursor.continue();
          }
        }
      }

      // ── Migration: v6 → v7 (fill sortOrder on accounts missed by early v6 migration) ──
      if (oldVersion < 7 && db.objectStoreNames.contains(STORES.ACCOUNTS)) {
        const acctStore = transaction.objectStore(STORES.ACCOUNTS);
        // Check if any account lacks sortOrder
        let needsMigration = false;
        let cursor = await acctStore.openCursor();
        while (cursor) {
          if (cursor.value.sortOrder === undefined) { needsMigration = true; break; }
          cursor = await cursor.continue();
        }
        if (needsMigration) {
          let order = 0;
          cursor = await acctStore.openCursor(); // fresh cursor
          while (cursor) {
            await cursor.update({ ...cursor.value, sortOrder: order });
            order += 1000;
            cursor = await cursor.continue();
          }
        }
      }

      // ── Migration: v7 → v8 (user isolation — clear old shared caches) ──
      if (oldVersion < 8) {
        for (const storeName of Object.values(STORES)) {
          const store = transaction.objectStore(storeName);
          await store.clear();
        }
      }

      // ── Migration: v8 → v9 (add createdAt/updatedAt to accounts and categories) ──
      if (oldVersion < 9) {
        const now = Date.now();
        for (const storeName of [STORES.ACCOUNTS, STORES.CATEGORIES] as const) {
          const store = transaction.objectStore(storeName);
          let cursor = await store.openCursor();
          while (cursor) {
            const r = cursor.value;
            if (r.createdAt === undefined || r.updatedAt === undefined) {
              await cursor.update({ ...r, createdAt: r.createdAt ?? now, updatedAt: r.updatedAt ?? now });
            }
            cursor = await cursor.continue();
          }
        }
      }

      // ── Migration: v9 → v10 (mark Savings/Investment expense categories with hasDestinationAccount) ──
      if (oldVersion < 10) {
        const catStore = transaction.objectStore(STORES.CATEGORIES);
        let cursor = await catStore.openCursor();
        while (cursor) {
          const cat = cursor.value;
          if (cat.type === 'expense' && (cat.name === 'Savings' || cat.name === 'Investment')) {
            await cursor.update({ ...cat, hasDestinationAccount: true });
          }
          cursor = await cursor.continue();
        }
      }

      // ── Migration: v2 → v3 ──
      if (oldVersion < 3) {
        const txStore = transaction.objectStore(STORES.TRANSACTIONS);

        // Add new indexes if they don't exist
        if (!txStore.indexNames.contains('fromAccount')) {
          txStore.createIndex('fromAccount', 'fromAccount', { unique: false });
        }
        if (!txStore.indexNames.contains('toAccount')) {
          txStore.createIndex('toAccount', 'toAccount', { unique: false });
        }

        // Migrate existing transaction records
        let cursor = await txStore.openCursor();
        while (cursor) {
          const record = cursor.value;
          const legacy = record as Record<string, unknown>;
          const updates: Partial<Transaction> = {};

          // Rename type: 'Income' → 'income', 'Expense' → 'expense', 'Transfer' → 'transaction'
          if (record.type === 'Income') {
            updates.type = 'income';
            updates.fromAccount = null;
            updates.toAccount = (legacy.account as string) ?? null;
          } else if (record.type === 'Expense') {
            updates.type = 'expense';
            updates.fromAccount = (legacy.account as string) ?? null;
            updates.toAccount = null;
          } else if (record.type === 'Transfer') {
            updates.type = 'transaction';
            updates.fromAccount = (legacy.account as string) ?? null;
            updates.toAccount = (legacy.account as string) ?? null;
          }

          // Keep the old `account` field for backward compat
          cursor.update({ ...record, ...updates });
          cursor = await cursor.continue();
        }
      }

      // ── Migration: v12 → v13 (dividend schema expansion) ──
      if (oldVersion < 13 && db.objectStoreNames.contains(STORES.DIVIDENDS)) {
        const oldStore = transaction.objectStore(STORES.DIVIDENDS);
        const oldRecords: Record<string, unknown>[] = [];
        let cursor = await oldStore.openCursor();
        while (cursor) {
          oldRecords.push(cursor.value as Record<string, unknown>);
          cursor = await cursor.continue();
        }

        db.deleteObjectStore(STORES.DIVIDENDS);
        const dStore = db.createObjectStore(STORES.DIVIDENDS, { keyPath: 'id' });
        dStore.createIndex('stockId', 'stockId', { unique: false });
        dStore.createIndex('exDate', 'exDate', { unique: false });
        dStore.createIndex('payDate', 'payDate', { unique: false });
        dStore.createIndex('type', 'type', { unique: false });

        for (const old of oldRecords) {
          const oldDiv = old as Record<string, unknown>;
          await dStore.put({
            id: oldDiv.id as string,
            stockId: oldDiv.stockId as string,
            exDate: (oldDiv.date as string) ?? '',
            payDate: (oldDiv.date as string) ?? '',
            type: (oldDiv.type as 'cash' | 'stock') ?? 'cash',
            qty: 0,
            rate: 0,
            amount: (oldDiv.amount as number) ?? 0,
            fee: 0,
            dividendYield: null,
            sharesReceived: (oldDiv.sharesReceived as number | null) ?? null,
            notes: (oldDiv.notes as string | null) ?? null,
            createdAt: (oldDiv.createdAt as number) ?? Date.now(),
            updatedAt: (oldDiv.updatedAt as number) ?? Date.now(),
          });
        }
      }

      // ── Migration: v16 → v17 (typed accounts metadata backfill + savings transfer migration) ──
      if (oldVersion < 17) {
        if (db.objectStoreNames.contains(STORES.ACCOUNTS)) {
          const acctStore = transaction.objectStore(STORES.ACCOUNTS);
          let cursor = await acctStore.openCursor();
          while (cursor) {
            const existing = cursor.value;
            const meta = normalizeAccountMetadata(existing);
            await cursor.update({
              ...existing,
              ...meta,
            });
            cursor = await cursor.continue();
          }
        }

        if (db.objectStoreNames.contains(STORES.TRANSACTIONS)) {
          const txStore = transaction.objectStore(STORES.TRANSACTIONS);
          const queueStore = db.objectStoreNames.contains(STORES.SYNC_QUEUE)
            ? transaction.objectStore(STORES.SYNC_QUEUE)
            : null;
          const ownerId = readOwnerMarker();
          let datasetGeneration = 0;
          if (ownerId && db.objectStoreNames.contains(STORES.DATASET_MARKERS)) {
            const markerStore = transaction.objectStore(STORES.DATASET_MARKERS);
            const marker = await markerStore.get(ownerId);
            if (
              marker &&
              typeof marker.generation === 'number' &&
              Number.isFinite(marker.generation)
            ) {
              datasetGeneration = marker.generation;
            }
          }
          let migrationTimestamp = Date.now();
          if (queueStore) {
            const existingEntries = await queueStore.getAll();
            for (const entry of existingEntries) {
              if (
                typeof entry.timestamp === 'number' &&
                entry.timestamp > migrationTimestamp
              ) {
                migrationTimestamp = entry.timestamp;
              }
            }
          }

          let cursor = await txStore.openCursor();
          let migratedCount = 0;
          const migratedAt = Date.now();
          while (cursor) {
            const tx = cursor.value;
            if (tx.type === 'expense' && tx.toAccount !== null && tx.toAccount !== undefined && tx.toAccount !== '') {
              const migratedTx: Transaction = {
                ...tx,
                type: 'transaction',
                updatedAt: Math.max(migratedAt, (tx.updatedAt ?? 0) + 1),
              };
              await cursor.update(migratedTx);
              if (queueStore) {
                const entry: SyncQueueEntry = {
                  id: generateId(),
                  storeName: STORES.TRANSACTIONS,
                  recordId: migratedTx.id,
                  operation: 'update',
                  payload: migratedTx,
                  timestamp: ++migrationTimestamp,
                  retryCount: 0,
                  datasetGeneration,
                  ownerId,
                  state: 'pending',
                };
                await queueStore.add(entry);
              }
              migratedCount += 1;
            }
            cursor = await cursor.continue();
          }
          if (migratedCount > 0 && typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(SAVINGS_MIGRATION_NOTICE_KEY, String(migratedCount));
            } catch {
              // localStorage unavailable — ignore
            }
          }
        }
      }

      // ── Migration: v18 → v19 (Phase 3 ledger semantics + category identity) ──
      if (oldVersion < 19) {
        const categories: Category[] = db.objectStoreNames.contains(STORES.CATEGORIES)
          ? await transaction.objectStore(STORES.CATEGORIES).getAll()
          : [];
        const updatedTransactions = new Map<string, Transaction>();
        const updatedBudgetTargets = new Map<string, BudgetTarget>();

        if (db.objectStoreNames.contains(STORES.TRANSACTIONS)) {
          const txStore = transaction.objectStore(STORES.TRANSACTIONS);
          let cursor = await txStore.openCursor();
          while (cursor) {
            const legacy = cursor.value as Transaction;
            const normalized = normalizeTransactionSemantics(legacy);
            const next: Transaction = {
              ...normalized,
              categoryId:
                legacy.categoryId === undefined
                  ? resolveUnambiguousCategoryId(
                      categories,
                      legacy.category,
                      legacy.type
                    )
                  : normalized.categoryId,
            };
            await cursor.update(next);
            updatedTransactions.set(next.id, next);
            cursor = await cursor.continue();
          }
        }

        if (db.objectStoreNames.contains(STORES.BUDGET_TARGETS)) {
          const btStore = transaction.objectStore(STORES.BUDGET_TARGETS);
          let cursor = await btStore.openCursor();
          while (cursor) {
            const legacy = cursor.value as BudgetTarget;
            const next: BudgetTarget = {
              ...legacy,
              categoryId:
                legacy.categoryId === undefined
                  ? resolveUnambiguousCategoryId(
                      categories,
                      legacy.category,
                      'expense'
                    )
                  : legacy.categoryId ?? null,
            };
            await cursor.update(next);
            updatedBudgetTargets.set(next.id, next);
            cursor = await cursor.continue();
          }
        }

        // Keep any existing queued payloads consistent with the backfilled
        // fields without enqueueing new sync entries.
        if (db.objectStoreNames.contains(STORES.SYNC_QUEUE)) {
          const queueStore = transaction.objectStore(STORES.SYNC_QUEUE);
          let cursor = await queueStore.openCursor();
          while (cursor) {
            const entry = cursor.value as SyncQueueEntry;
            const payload = entry.payload as unknown;
            if (
              payload &&
              typeof payload === 'object' &&
              !Array.isArray(payload)
            ) {
              const record = payload as Record<string, unknown>;
              let nextPayload: Record<string, unknown> | null = null;

              if (entry.storeName === STORES.TRANSACTIONS) {
                const row = updatedTransactions.get(entry.recordId);
                if (row) {
                  nextPayload = {
                    ...record,
                    entryKind: row.entryKind,
                    feeAmount: row.feeAmount,
                    feeCategory: row.feeCategory,
                    categoryId: row.categoryId,
                    feeCategoryId: row.feeCategoryId,
                  };
                } else if (
                  record.entryKind === undefined ||
                  record.feeAmount === undefined ||
                  record.categoryId === undefined
                ) {
                  const normalized = normalizeTransactionSemantics(
                    record as Partial<Transaction>
                  );
                  nextPayload = {
                    ...record,
                    entryKind: normalized.entryKind,
                    feeAmount: normalized.feeAmount,
                    feeCategory: normalized.feeCategory,
                    categoryId:
                      record.categoryId === undefined &&
                      typeof record.category === 'string' &&
                      typeof record.type === 'string'
                        ? resolveUnambiguousCategoryId(
                            categories,
                            record.category,
                            record.type as Transaction['type']
                          )
                        : normalized.categoryId,
                    feeCategoryId: normalized.feeCategoryId,
                  };
                }
              } else if (entry.storeName === STORES.BUDGET_TARGETS) {
                const row = updatedBudgetTargets.get(entry.recordId);
                if (row) {
                  nextPayload = { ...record, categoryId: row.categoryId };
                } else if (record.categoryId === undefined) {
                  nextPayload = {
                    ...record,
                    categoryId:
                      typeof record.category === 'string'
                        ? resolveUnambiguousCategoryId(
                            categories,
                            record.category,
                            'expense'
                          )
                        : null,
                  };
                }
              }

              if (nextPayload) {
                await cursor.update({ ...entry, payload: nextPayload });
              }
            }
            cursor = await cursor.continue();
          }
        }
      }

      // ── Migration: v19 → v20 (archived account flag backfill) ──
      if (oldVersion < 20 && db.objectStoreNames.contains(STORES.ACCOUNTS)) {
        const acctStore = transaction.objectStore(STORES.ACCOUNTS);
        let cursor = await acctStore.openCursor();
        while (cursor) {
          const existing = cursor.value as Account;
          const archived = existing.archived === true;
          if (existing.archived !== archived) {
            await cursor.update({ ...existing, archived });
          }
          cursor = await cursor.continue();
        }
      }

      // ── Migration: v21 → v22 (per-account cash denomination scope) ──
      if (oldVersion < 22 && db.objectStoreNames.contains(STORES.CASH_DENOMINATIONS)) {
        const cdStore = transaction.objectStore(STORES.CASH_DENOMINATIONS);
        if (!cdStore.indexNames.contains('by-account-date')) {
          cdStore.createIndex('by-account-date', ['accountId', 'date'], { unique: false });
        }
        const accounts = db.objectStoreNames.contains(STORES.ACCOUNTS)
          ? ((await transaction.objectStore(STORES.ACCOUNTS).getAll()) as Account[])
          : [];
        const fallbackAccountId = resolveCashDenominationFallbackAccountId(accounts);
        let cursor = await cdStore.openCursor();
        while (cursor) {
          const existing = cursor.value as CashDenomination;
          if (typeof existing.accountId !== 'string' || existing.accountId.trim() === '') {
            await cursor.update({ ...existing, accountId: fallbackAccountId });
          }
          cursor = await cursor.continue();
        }
      }

    },
  });

  try {
    const markers = await db.getAll(STORES.DATASET_MARKERS);
    for (const marker of markers) {
      if (marker.generation > activeDatasetGeneration) {
        activeDatasetGeneration = marker.generation;
      }
    }
  } catch (error) {
    db.close();
    throw error;
  }

  return db;
}

/**
 * Deterministic legacy cash-denomination account fallback used by the v22 IDB
 * upgrade and backup import: prefer the legacy `'cash'` account id, otherwise
 * attribute only when exactly one local cash-type account exists (including
 * archived accounts). Ambiguous or absent data resolves to null.
 */
function resolveCashDenominationFallbackAccountId(accounts: Account[]): string | null {
  const safeAccounts = (Array.isArray(accounts) ? accounts : []).filter(
    (account): account is Account =>
      Boolean(account) && typeof account === 'object' && !Array.isArray(account)
  );
  if (safeAccounts.some((account) => account.id === 'cash')) return 'cash';
  const cashAccounts = safeAccounts.filter((account) => {
    const meta = normalizeAccountMetadata(account);
    if (meta.accountType === 'cash') return true;
    const id = typeof account.id === 'string' ? account.id : '';
    const name = typeof account.name === 'string' ? account.name : '';
    return isCashAccount({ id, name, accountType: meta.accountType });
  });
  if (cashAccounts.length !== 1) return null;
  const onlyId = cashAccounts[0].id;
  return typeof onlyId === 'string' && onlyId.length > 0 ? onlyId : null;
}

/**
 * Clear all local IndexedDB stores.
 * Used on user sign-out or user switch to wipe the previous user's cache.
 */
export async function clearAllLocalData(): Promise<void> {
  const db = await getDB();
  for (const storeName of Object.values(STORES)) {
    const tx = db.transaction(storeName, 'readwrite');
    await tx.objectStore(storeName).clear();
    await tx.done;
  }
  setActiveDatasetGeneration(0);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(SAVINGS_MIGRATION_NOTICE_KEY);
    } catch {
      // localStorage unavailable — ignore
    }
  }
}

// ============================================================
// Sync Queue
// ============================================================

/**
 * Enqueue a sync entry for the outbox pattern.
 * Called after each local CRUD to track unsynced changes.
 *
 * Simple CRUD functions now use enqueueSyncEntryInTx() inside a
 * shared transaction for atomicity. This function is still used by
 * batch operations (import, resync, dedup) where a separate tx is acceptable.
 */
/**
 * Count pending sync entries that haven't been pushed to Supabase yet.
 */
export async function getSyncQueueCount(): Promise<number> {
  const db = await getDB();
  return db.count(STORES.SYNC_QUEUE);
}

// Monotonic counter for sync ordering — assigned synchronously before the
// first await in enqueueSyncEntry, guaranteeing call-order is preserved
// even when thousands of entries are enqueued in the same millisecond.
// Seeded with Date.now() to be roughly time-ordered across page loads.
let syncSeqCounter: number = Date.now();

/** Keep the applied generation current so new queue entries carry it. */
export function setActiveDatasetGeneration(generation: number): void {
  activeDatasetGeneration = generation;
}

/** Current applied dataset generation for new local mutations. */
export function getActiveDatasetGeneration(): number {
  return activeDatasetGeneration;
}

// Debounced auto-sync: every enqueue triggers a push to Supabase after
// a quiet period, so rapid edits (bulk import, batch deletes) collapse
// into a single sync cycle instead of hammering the API per entry.
let _syncTimer: ReturnType<typeof setTimeout> | null = null;

function requestSync(): void {
  if (!navigator.onLine) return;
  if (_syncTimer) clearTimeout(_syncTimer);
  _syncTimer = setTimeout(async () => {
    try {
      const { backgroundSync } = await import('./sync');
      await backgroundSync();
    } catch {
      // ponytail: fire-and-forget, local data is safe either way
    }
  }, 2000);
}

/**
 * Enqueue a sync entry within an existing IDB transaction.
 * Used by CRUD functions to atomically write data + sync queue entry.
 */
function enqueueSyncEntryInTx(
  syncStore: IDBPObjectStore<ExpenseTrackerDB, (typeof STORES)[keyof typeof STORES][], typeof STORES.SYNC_QUEUE, 'readwrite'>,
  storeName: string,
  recordId: string,
  operation: SyncOperation,
  payload: unknown,
  ownerId: string | null = readOwnerMarker()
): string {
  const seq = ++syncSeqCounter;
  const id = generateId();
  syncStore.add({
    id,
    storeName,
    recordId,
    operation,
    payload,
    timestamp: seq,
    retryCount: 0,
    datasetGeneration: activeDatasetGeneration,
    // Same ownership contract as enqueueSyncEntry: the normal CRUD path must
    // preserve the account that produced the mutation, not rely on later
    // adoption.
    ownerId,
    state: 'pending',
  } satisfies SyncQueueEntry);
  return id;
}

/**
 * Archive the pre-delete record and queue its delete in the same transaction.
 * The snapshot shares the queue entry id so an acknowledged delete can prune
 * exactly the linked snapshot without touching unrelated archives.
 */
function enqueueLocalDeleteInTx(
  deletionStore: IDBPObjectStore<ExpenseTrackerDB, (typeof STORES)[keyof typeof STORES][], typeof STORES.SYNC_DELETIONS, 'readwrite'>,
  syncStore: IDBPObjectStore<ExpenseTrackerDB, (typeof STORES)[keyof typeof STORES][], typeof STORES.SYNC_QUEUE, 'readwrite'>,
  storeName: string,
  recordId: string,
  payload: unknown,
  cascadeGroupId: string | null = null
): string {
  const queueEntryId = enqueueSyncEntryInTx(
    syncStore,
    storeName,
    recordId,
    'delete',
    null,
  );
  deletionStore.put({
    id: `local-delete:${queueEntryId}`,
    storeName,
    recordId,
    payload: payload ?? null,
    deletedAt: Date.now(),
    reason: 'local-delete',
    remoteDeletedAt: null,
    ownerId: readOwnerMarker(),
    queueEntryId,
    cascadeGroupId,
  } satisfies SyncDeletionSnapshot);
  return queueEntryId;
}

export async function enqueueSyncEntry<T>(
  storeName: string,
  recordId: string,
  operation: SyncOperation,
  payload: T | null
): Promise<void> {
  const seq = ++syncSeqCounter; // synchronous — order-preserving, no await before this
  const db = await getDB();
  await db.add(STORES.SYNC_QUEUE, {
    id: generateId(),
    storeName,
    recordId,
    operation,
    payload,
    timestamp: seq,
    retryCount: 0,
    datasetGeneration: activeDatasetGeneration,
    // Ownership is captured at write time. Without a marker the cache is
    // local-only or unowned, and the entry is never replayed for a signed-in
    // account until the cache is explicitly claimed.
    ownerId: readOwnerMarker(),
    state: 'pending',
  } satisfies SyncQueueEntry);
  requestSync(); // fire-and-forget, debounced
}

/** Account that owns the local cache, or null when no marker is present. */
function readOwnerMarker(): string | null {
  try {
    return localStorage.getItem(LAST_USER_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

/**
 * Claim work written before the cache had an owner. Only call this after the
 * cache is verified for `userId`, and only for entries with no owner: entries
 * stamped for another account are never reassigned.
 */
export async function adoptUnownedQueueEntries(userId: string): Promise<number> {
  const db = await getDB();
  const tx = db.transaction(STORES.SYNC_QUEUE, 'readwrite');
  const queue = tx.objectStore(STORES.SYNC_QUEUE);
  const all = await queue.getAll();
  let adopted = 0;
  for (const entry of all) {
    if (entry.ownerId) continue;
    await queue.put({ ...entry, ownerId: userId });
    adopted += 1;
  }
  await tx.done;
  return adopted;
}

/** Server revision observed for a record at its last successful sync. */
export async function getSyncBaseline(
  storeName: string,
  recordId: string,
): Promise<SyncMetaEntry | undefined> {
  const db = await getDB();
  return db.get(STORES.SYNC_META, `${storeName}:${recordId}`);
}

/** Record the revision the server now holds for a record. */
export async function putSyncBaseline(
  storeName: string,
  recordId: string,
  ownerId: string | null,
  baselineRevision: string | null,
  revision: number | null = null,
): Promise<void> {
  const db = await getDB();
  await db.put(STORES.SYNC_META, {
    id: `${storeName}:${recordId}`,
    storeName,
    recordId,
    ownerId,
    baselineRevision,
    revision,
    updatedAt: Date.now(),
  } satisfies SyncMetaEntry);
}

// ============================================================
// Transaction CRUD
// ============================================================

/**
 * Retrieve all transactions, sorted by date descending.
 */
export async function getAllTransactions(): Promise<Transaction[]> {
  const db = await getDB();
  const txs = await db.getAll(STORES.TRANSACTIONS);
  return txs.sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) return dateCmp;
    return b.createdAt - a.createdAt;
  });
}

/**
 * Resolve an unambiguous category UUID by exact `(name, type)` match.
 * Returns null when absent or ambiguous.
 */
function resolveUnambiguousCategoryId(
  categories: Pick<Category, 'id' | 'name' | 'type'>[],
  name: string,
  type: Category['type']
): string | null {
  const matches = categories.filter(
    (category) => category.type === type && category.name === name
  );
  return matches.length === 1 ? matches[0].id : null;
}

/**
 * Validate a transaction record against spec §3.2 + Phase 3 semantic rules.
 * Throws on invalid data — callers should catch and surface to user.
 */
function validateTransaction(
  tx: Pick<
    Transaction,
    | 'type'
    | 'amount'
    | 'category'
    | 'date'
    | 'fromAccount'
    | 'toAccount'
    | 'entryKind'
    | 'feeAmount'
    | 'feeCategory'
  >
): void {
  if (!tx.date || !/^\d{4}-\d{2}-\d{2}$/.test(tx.date)) {
    throw new Error('Transaction date must be in YYYY-MM-DD format');
  }
  if (!tx.category || tx.category.trim() === '') {
    throw new Error('Transaction category is required');
  }
  const semanticsError = validateTransactionSemantics(tx);
  if (semanticsError) {
    throw new Error(semanticsError);
  }
}

/**
 * Add a new transaction. Generates id and timestamps if missing.
 */
export async function addTransaction(
  tx: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  validateTransaction(tx);
  const normalized = normalizeTransactionSemantics(tx);
  const db = await getDB();
  const categories = await db.getAll(STORES.CATEGORIES);

  let categoryId = normalized.categoryId;
  if (!categoryId) {
    categoryId = resolveUnambiguousCategoryId(
      categories,
      normalized.category,
      normalized.type
    );
  }
  let feeCategoryId = normalized.feeCategoryId;
  if (normalized.feeAmount > 0 && !feeCategoryId && normalized.feeCategory) {
    feeCategoryId = resolveUnambiguousCategoryId(
      categories,
      normalized.feeCategory,
      'expense'
    );
  }

  const now = Date.now();
  const newTx: Transaction = {
    ...normalized,
    categoryId,
    feeCategoryId,
    id: generateId(),
    createdAt: now,
    updatedAt: now,
  };
  const idbTx = db.transaction([STORES.TRANSACTIONS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.TRANSACTIONS).add(newTx);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.TRANSACTIONS, newTx.id, 'create', newTx);
  await idbTx.done;
  requestSync();
  return newTx.id;
}

/**
 * Update an existing transaction.
 */
export async function updateTransaction(tx: Transaction): Promise<void> {
  validateTransaction(tx);
  const normalized = normalizeTransactionSemantics(tx);
  const db = await getDB();
  const existing = await db.get(STORES.TRANSACTIONS, tx.id);
  if (!existing) {
    throw new Error(`Transaction with id "${tx.id}" not found`);
  }
  const categories = await db.getAll(STORES.CATEGORIES);

  let categoryId = normalized.categoryId;
  if (!categoryId) {
    categoryId = resolveUnambiguousCategoryId(
      categories,
      normalized.category,
      normalized.type
    );
    if (
      !categoryId &&
      existing.categoryId &&
      existing.category === normalized.category &&
      existing.type === normalized.type
    ) {
      categoryId = existing.categoryId;
    }
  }
  let feeCategoryId = normalized.feeCategoryId;
  if (normalized.feeAmount > 0 && !feeCategoryId && normalized.feeCategory) {
    feeCategoryId = resolveUnambiguousCategoryId(
      categories,
      normalized.feeCategory,
      'expense'
    );
    if (
      !feeCategoryId &&
      existing.feeCategoryId &&
      existing.feeCategory === normalized.feeCategory
    ) {
      feeCategoryId = existing.feeCategoryId;
    }
  }

  const updated: Transaction = {
    ...normalized,
    categoryId,
    feeCategoryId,
    updatedAt: Date.now(),
  };
  const idbTx = db.transaction([STORES.TRANSACTIONS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.TRANSACTIONS).put(updated);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.TRANSACTIONS, tx.id, 'update', updated);
  await idbTx.done;
  requestSync();
}

/**
 * Count transactions that reference a category by stable UUID or legacy
 * `(name, type)` fallback, including transfer fee category references.
 * Used by the Settings delete guard.
 */
export function countTransactionsForCategory(
  category: Pick<Category, 'id' | 'name' | 'type'>,
  transactions: Transaction[]
): number {
  let count = 0;
  for (const tx of transactions) {
    const matchesCategory =
      tx.categoryId === category.id ||
      (!tx.categoryId &&
        tx.category === category.name &&
        tx.type === category.type);
    const matchesFeeCategory =
      tx.feeCategoryId === category.id ||
      (category.type === 'expense' &&
        !tx.feeCategoryId &&
        (tx.feeAmount ?? 0) > 0 &&
        tx.feeCategory === category.name);
    if (matchesCategory || matchesFeeCategory) count += 1;
  }
  return count;
}

/**
 * Delete a transaction by ID.
 */
export async function deleteTransaction(id: string): Promise<void> {
  const db = await getDB();
  const idbTx = db.transaction(
    [STORES.TRANSACTIONS, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite'
  );
  const store = idbTx.objectStore(STORES.TRANSACTIONS);
  const existing = await store.get(id);
  await store.delete(id);
  enqueueLocalDeleteInTx(
    idbTx.objectStore(STORES.SYNC_DELETIONS),
    idbTx.objectStore(STORES.SYNC_QUEUE),
    STORES.TRANSACTIONS,
    id,
    existing
  );
  await idbTx.done;
  requestSync();
}

// ============================================================
// Account CRUD
// ============================================================

/**
 * Get all accounts, sorted by sortOrder then name.
 */
export async function getAllAccounts(): Promise<Account[]> {
  const db = await getDB();
  const accts = await db.getAll(STORES.ACCOUNTS);
  return accts.sort((a, b) => {
    const orderCmp = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderCmp !== 0) return orderCmp;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Add a new account. If sortOrder is not set, assigns it to the end.
 */
export async function addAccount(
  account: Omit<Account, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const validationError = validateAccountMetadata(account);
  if (validationError) {
    throw new Error(validationError);
  }
  const meta = normalizeAccountMetadata(account);
  const db = await getDB();
  const now = Date.now();
  const all = await db.getAll(STORES.ACCOUNTS);
  const maxOrder = all.reduce((max, a) => Math.max(max, a.sortOrder ?? 0), 0);
  const record: Account = {
    ...account,
    ...meta,
    id: generateId(),
    createdAt: now,
    updatedAt: now,
    sortOrder: account.sortOrder ?? maxOrder + 1000,
  };
  const idbTx = db.transaction([STORES.ACCOUNTS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.ACCOUNTS).add(record);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.ACCOUNTS, record.id, 'create', record);
  await idbTx.done;
  requestSync();
  return record.id;
}

/**
 * Update an existing account.
 */
export async function updateAccount(
  account: Partial<Account> & Pick<Account, 'id'>
): Promise<void> {
  const validationError = validateAccountMetadata(account);
  if (validationError) {
    throw new Error(validationError);
  }
  const db = await getDB();
  const existing = await db.get(STORES.ACCOUNTS, account.id);
  if (!existing) {
    throw new Error(`Account with id "${account.id}" not found`);
  }
  const existingMeta = normalizeAccountMetadata(existing);
  const mergedInput: Partial<Account> = {
    ...existing,
    ...existingMeta,
    ...account,
  };
  if (account.accountType !== undefined && account.accountClass === undefined) {
    mergedInput.accountClass = getAccountClassForType(account.accountType);
  }
  if (account.accountClass !== undefined && account.accountType === undefined) {
    if (getAccountClassForType(existingMeta.accountType) !== account.accountClass) {
      mergedInput.accountType = account.accountClass === 'liability' ? 'credit_card' : 'other';
    }
  }
  if (
    account.accountType !== undefined &&
    account.accountType !== existingMeta.accountType &&
    account.includeInSpendableTotal === undefined
  ) {
    const nextClass = mergedInput.accountClass ?? getAccountClassForType(account.accountType);
    mergedInput.includeInSpendableTotal = getDefaultIncludeInSpendable(nextClass, account.accountType);
  }
  const meta = normalizeAccountMetadata(mergedInput);
  const updated: Account = {
    ...existing,
    ...account,
    ...meta,
    updatedAt: Date.now(),
  };
  const idbTx = db.transaction([STORES.ACCOUNTS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.ACCOUNTS).put(updated);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.ACCOUNTS, account.id, 'update', updated);
  await idbTx.done;
  requestSync();
}

/**
 * Delete an account by ID.
 */
export async function deleteAccount(id: string): Promise<void> {
  const db = await getDB();
  const idbTx = db.transaction(
    [STORES.ACCOUNTS, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite'
  );
  const store = idbTx.objectStore(STORES.ACCOUNTS);
  const existing = await store.get(id);
  await store.delete(id);
  enqueueLocalDeleteInTx(
    idbTx.objectStore(STORES.SYNC_DELETIONS),
    idbTx.objectStore(STORES.SYNC_QUEUE),
    STORES.ACCOUNTS,
    id,
    existing
  );
  await idbTx.done;
  requestSync();
}

// ============================================================
// Account reordering — moves an account to a target position
// in the sorted list, then renormalizes all sortOrder values.
// Self-heals ties/undefined values instead of swapping raw numbers.
// ============================================================

async function reorderAccountsTo(id: string, targetIndex: number): Promise<void> {
  const db = await getDB();
  const all = await db.getAll(STORES.ACCOUNTS);
  const sorted = all.sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name)
  );

  const fromIdx = sorted.findIndex((a) => a.id === id);
  if (fromIdx < 0 || targetIndex < 0 || targetIndex >= sorted.length || fromIdx === targetIndex) return;

  const [item] = sorted.splice(fromIdx, 1);
  sorted.splice(targetIndex, 0, item);

  const now = Date.now();
  const tx = db.transaction([STORES.ACCOUNTS, STORES.SYNC_QUEUE], 'readwrite');
  const store = tx.objectStore(STORES.ACCOUNTS);
  const syncStore = tx.objectStore(STORES.SYNC_QUEUE);
  const updated = sorted.map((acct, i) => ({ ...acct, sortOrder: i * 1000, updatedAt: now }));
  await Promise.all(updated.map((acct) => store.put(acct)));

  for (const acct of updated) {
    enqueueSyncEntryInTx(syncStore, STORES.ACCOUNTS, acct.id, 'update', acct);
  }

  await tx.done;
  requestSync();
}

/** Move account to a specific position (0-based) in the sorted list. */
export async function moveAccountTo(id: string, targetIndex: number): Promise<void> {
  return reorderAccountsTo(id, targetIndex);
}

// ============================================================
// Category CRUD
// ============================================================

/**
 * Get all categories, sorted by sortOrder then name.
 */
export async function getAllCategories(): Promise<Category[]> {
  const db = await getDB();
  const cats = await db.getAll(STORES.CATEGORIES);
  return cats.sort((a, b) => {
    const orderCmp = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderCmp !== 0) return orderCmp;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Add a new category. If sortOrder is not set, assigns it to the end of its type group.
 */
export async function addCategory(
  category: Omit<Category, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const db = await getDB();
  const now = Date.now();
  const all = await db.getAll(STORES.CATEGORIES);
  const maxOrder = all
    .filter((c) => c.type === category.type)
    .reduce((max, c) => Math.max(max, c.sortOrder ?? 0), 0);
  const { hasDestinationAccount: _retired, ...categoryRest } = category;
  void _retired;
  const record: Category = {
    ...categoryRest,
    id: generateId(),
    createdAt: now,
    updatedAt: now,
    sortOrder: category.sortOrder ?? maxOrder + 1000,
  };
  const idbTx = db.transaction([STORES.CATEGORIES, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.CATEGORIES).add(record);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.CATEGORIES, record.id, 'create', record);
  await idbTx.done;
  requestSync();
  return record.id;
}

/**
 * Update an existing category.
 */
export async function updateCategory(
  category: Partial<Category> & Pick<Category, 'id'>
): Promise<void> {
  const db = await getDB();
  const existing = await db.get(STORES.CATEGORIES, category.id);
  if (!existing) {
    throw new Error(`Category with id "${category.id}" not found`);
  }
  const { hasDestinationAccount: _existingRetired, ...existingRest } = existing;
  const { hasDestinationAccount: _incomingRetired, ...incomingRest } = category;
  void _existingRetired;
  void _incomingRetired;

  const now = Date.now();
  const updatedAt = Math.max(now, (existing.updatedAt ?? 0) + 1);
  const updated: Category = { ...existingRest, ...incomingRest, updatedAt };
  const idbTx = db.transaction(
    [
      STORES.CATEGORIES,
      STORES.TRANSACTIONS,
      STORES.BUDGET_TARGETS,
      STORES.TRANSACTION_TEMPLATES,
      STORES.SYNC_QUEUE,
    ],
    'readwrite'
  );
  const catStore = idbTx.objectStore(STORES.CATEGORIES);
  const syncStore = idbTx.objectStore(STORES.SYNC_QUEUE);
  await catStore.put(updated);
  enqueueSyncEntryInTx(syncStore, STORES.CATEGORIES, category.id, 'update', updated);

  if (updated.name !== existing.name) {
    const oldName = existing.name;
    const newName = updated.name;
    const categoryId = existing.id;
    const categoryType = existing.type;
    const bumpUpdatedAt = (previous: number | undefined): number =>
      Math.max(updated.updatedAt, (previous ?? 0) + 1);

    // Rebind legacy name-only rows only when the old name is unambiguous
    // among same-type categories, so a duplicate sibling keeps its own rows.
    const sameTypeCategories = await catStore.getAll();
    const legacyOldNameAmbiguous = sameTypeCategories.some(
      (candidate) =>
        candidate.id !== categoryId &&
        candidate.type === categoryType &&
        candidate.name === oldName
    );

    // Propagate the rename to category/fee-category-linked transactions and
    // legacy name-only rows, queueing one update per affected row.
    const txStore = idbTx.objectStore(STORES.TRANSACTIONS);
    const transactions = await txStore.getAll();
    for (const tx of transactions) {
      const matchesCategory =
        tx.categoryId === categoryId ||
        (!legacyOldNameAmbiguous &&
          !tx.categoryId &&
          tx.category === oldName &&
          tx.type === categoryType);
      const matchesFeeCategory =
        tx.feeCategoryId === categoryId ||
        (!legacyOldNameAmbiguous &&
          categoryType === 'expense' &&
          !tx.feeCategoryId &&
          (tx.feeAmount ?? 0) > 0 &&
          tx.feeCategory === oldName);

      if (!matchesCategory && !matchesFeeCategory) continue;

      const nextTx: Transaction = {
        ...tx,
        ...(matchesCategory
          ? { category: newName, categoryId }
          : {}),
        ...(matchesFeeCategory
          ? { feeCategory: newName, feeCategoryId: categoryId }
          : {}),
        updatedAt: bumpUpdatedAt(tx.updatedAt),
      };
      await txStore.put(nextTx);
      enqueueSyncEntryInTx(
        syncStore,
        STORES.TRANSACTIONS,
        nextTx.id,
        'update',
        nextTx
      );
    }

    if (categoryType === 'expense') {
      const btStore = idbTx.objectStore(STORES.BUDGET_TARGETS);
      const targets = await btStore.getAll();
      for (const target of targets) {
        const matches =
          target.categoryId === categoryId ||
          (!legacyOldNameAmbiguous &&
            !target.categoryId &&
            target.category === oldName);
        if (!matches) continue;
        const nextTarget: BudgetTarget = {
          ...target,
          category: newName,
          categoryId,
          updatedAt: bumpUpdatedAt(target.updatedAt),
        };
        await btStore.put(nextTarget);
        enqueueSyncEntryInTx(
          syncStore,
          STORES.BUDGET_TARGETS,
          nextTarget.id,
          'update',
          nextTarget
        );
      }
    }

    // Propagate the rename to saved Quick Add templates so their denormalized
    // labels and stable UUID links stay in sync atomically.
    const templateStore = idbTx.objectStore(STORES.TRANSACTION_TEMPLATES);
    const templates = await templateStore.getAll();
    for (const template of templates) {
      const matchesCategory =
        template.categoryId === categoryId ||
        (!legacyOldNameAmbiguous &&
          !template.categoryId &&
          template.category === oldName &&
          template.type === categoryType);
      const matchesFeeCategory =
        template.feeCategoryId === categoryId ||
        (!legacyOldNameAmbiguous &&
          categoryType === 'expense' &&
          !template.feeCategoryId &&
          (template.feeAmount ?? 0) > 0 &&
          template.feeCategory === oldName);
      if (!matchesCategory && !matchesFeeCategory) continue;
      const nextTemplate: TransactionTemplate = {
        ...template,
        ...(matchesCategory
          ? { category: newName, categoryId }
          : {}),
        ...(matchesFeeCategory
          ? { feeCategory: newName, feeCategoryId: categoryId }
          : {}),
        updatedAt: bumpUpdatedAt(template.updatedAt),
      };
      await templateStore.put(nextTemplate);
      enqueueSyncEntryInTx(
        syncStore,
        STORES.TRANSACTION_TEMPLATES,
        nextTemplate.id,
        'update',
        nextTemplate
      );
    }
  }

  await idbTx.done;
  requestSync();
}

/**
 * Delete a category by ID.
 */
export async function deleteCategory(id: string): Promise<void> {
  const db = await getDB();
  const idbTx = db.transaction(
    [STORES.CATEGORIES, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite'
  );
  const store = idbTx.objectStore(STORES.CATEGORIES);
  const existing = await store.get(id);
  await store.delete(id);
  enqueueLocalDeleteInTx(
    idbTx.objectStore(STORES.SYNC_DELETIONS),
    idbTx.objectStore(STORES.SYNC_QUEUE),
    STORES.CATEGORIES,
    id,
    existing
  );
  await idbTx.done;
  requestSync();
}

// ============================================================
// Category reordering — moves a category to a target position
// within its type group, then renormalizes all sortOrder values.
// ============================================================

async function reorderCategoriesTo(id: string, targetIndex: number): Promise<void> {
  const db = await getDB();
  const all = await db.getAll(STORES.CATEGORIES);
  const current = all.find((c) => c.id === id);
  if (!current) throw new Error(`Category "${id}" not found`);

  const group = all
    .filter((c) => c.type === current.type)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name));

  const fromIdx = group.findIndex((c) => c.id === id);
  if (fromIdx < 0 || targetIndex < 0 || targetIndex >= group.length || fromIdx === targetIndex) return;

  const [item] = group.splice(fromIdx, 1);
  group.splice(targetIndex, 0, item);

  const now = Date.now();
  const tx = db.transaction([STORES.CATEGORIES, STORES.SYNC_QUEUE], 'readwrite');
  const store = tx.objectStore(STORES.CATEGORIES);
  const syncStore = tx.objectStore(STORES.SYNC_QUEUE);
  const updated = group.map((cat, i) => ({ ...cat, sortOrder: i * 1000, updatedAt: now }));
  await Promise.all(updated.map((cat) => store.put(cat)));

  for (const cat of updated) {
    enqueueSyncEntryInTx(syncStore, STORES.CATEGORIES, cat.id, 'update', cat);
  }

  await tx.done;
  requestSync();
}

/** Move category to a specific position (0-based) within its type group. */
export async function moveCategoryTo(id: string, targetIndex: number): Promise<void> {
  return reorderCategoriesTo(id, targetIndex);
}

// ============================================================
// Cash Denomination CRUD
// ============================================================

/**
 * Get all cash denomination records (backup/resync/migration use).
 */
export async function getAllCashDenominations(): Promise<CashDenomination[]> {
  const db = await getDB();
  return db.getAll(STORES.CASH_DENOMINATIONS);
}

/**
 * Get cash denomination records scoped to one account and date.
 * Legacy rows with `accountId: null` are intentionally not attributed.
 */
export async function getCashDenominationsForAccountDate(
  accountId: string,
  date: string
): Promise<CashDenomination[]> {
  if (!accountId) return [];
  const db = await getDB();
  return db.getAllFromIndex(STORES.CASH_DENOMINATIONS, 'by-account-date', [accountId, date]);
}

/** New cash-denomination writes always carry a non-null account scope. */
export type CashDenominationInput = Omit<CashDenomination, 'id' | 'accountId'> & {
  accountId: string;
};

/**
 * Add a new cash denomination record scoped to an account.
 */
export async function addCashDenomination(
  cd: CashDenominationInput
): Promise<string> {
  if (typeof cd.accountId !== 'string' || cd.accountId.trim() === '') {
    throw new Error('Cash denomination requires an accountId');
  }
  const db = await getDB();
  const id = generateId();
  const record: CashDenomination = { ...cd, accountId: cd.accountId, id };
  const idbTx = db.transaction([STORES.CASH_DENOMINATIONS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.CASH_DENOMINATIONS).add(record);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.CASH_DENOMINATIONS, id, 'create', record);
  await idbTx.done;
  requestSync();
  return id;
}

/**
 * Delete a cash denomination record by ID.
 */
export async function deleteCashDenomination(id: string): Promise<void> {
  const db = await getDB();
  const idbTx = db.transaction(
    [STORES.CASH_DENOMINATIONS, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite'
  );
  const store = idbTx.objectStore(STORES.CASH_DENOMINATIONS);
  const existing = await store.get(id);
  await store.delete(id);
  enqueueLocalDeleteInTx(
    idbTx.objectStore(STORES.SYNC_DELETIONS),
    idbTx.objectStore(STORES.SYNC_QUEUE),
    STORES.CASH_DENOMINATIONS,
    id,
    existing
  );
  await idbTx.done;
  requestSync();
}

/**
 * Delete all cash denomination records for one account and date.
 * Used to clear just that account's previous snapshot before saving a fresh
 * breakdown; other accounts and legacy unresolved (`accountId: null`) rows are
 * untouched.
 */
export async function deleteCashDenominationsByDate(
  date: string,
  accountId: string
): Promise<void> {
  if (typeof accountId !== 'string' || accountId.trim() === '') {
    throw new Error('deleteCashDenominationsByDate requires an accountId');
  }
  const db = await getDB();
  const tx = db.transaction(
    [STORES.CASH_DENOMINATIONS, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite'
  );
  const store = tx.objectStore(STORES.CASH_DENOMINATIONS);
  const syncStore = tx.objectStore(STORES.SYNC_QUEUE);
  const deletionStore = tx.objectStore(STORES.SYNC_DELETIONS);
  const cascadeGroupId = generateId();
  const index = store.index('by-account-date');
  let cursor = await index.openCursor([accountId, date]);
  while (cursor) {
    const record = cursor.value;
    enqueueLocalDeleteInTx(
      deletionStore,
      syncStore,
      STORES.CASH_DENOMINATIONS,
      record.id,
      record,
      cascadeGroupId
    );
    await cursor.delete();
    cursor = await cursor.continue();
  }
  await tx.done;
  requestSync();
}

// ============================================================
// Balance Snapshot CRUD
// ============================================================

/**
 * Get all balance snapshots from IDB.
 * Returns a map of accountId → snapshot data for easy lookup.
 */
export async function getBalanceSnapshots(): Promise<Record<string, { value: number; updatedAt: number; useSubSplit?: boolean; subSplits?: { id: string; label: string; amount: number }[] }>> {
  const db = await getDB();
  const all = await db.getAll(STORES.BALANCE_SNAPSHOTS);
  const result: Record<string, { value: number; updatedAt: number; useSubSplit?: boolean; subSplits?: { id: string; label: string; amount: number }[] }> = {};
  for (const snap of all) {
    result[snap.accountId] = {
      value: snap.value,
      updatedAt: snap.updatedAt,
      useSubSplit: snap.useSubSplit,
      subSplits: snap.subSplits,
    };
  }
  return result;
}

/**
 * Upsert a balance snapshot for an account.
 * Uses accountId as the record id (one snapshot per account).
 * Enqueues sync entry for cross-device sync.
 */
export async function upsertBalanceSnapshot(accountId: string, data: { value: number; useSubSplit?: boolean; subSplits?: { id: string; label: string; amount: number }[] }): Promise<void> {
  const db = await getDB();
  const now = Date.now();
  // Snapshots are logically one-per-account. Restored copies may carry a fresh
  // UUID id while keeping the parent accountId, so locate by either key.
  const existingAll = await db.getAll(STORES.BALANCE_SNAPSHOTS);
  const existing = existingAll.find(
    (item) => item.accountId === accountId || item.id === accountId,
  );
  const recordId = existing?.id ?? accountId;
  const snapshot: BalanceSnapshot = {
    ...existing,
    id: recordId,
    accountId,
    value: data.value,
    updatedAt: now,
    useSubSplit: data.useSubSplit ?? false,
    subSplits: data.subSplits ?? [],
    createdAt: existing?.createdAt ?? now,
  };
  const operation: SyncOperation = existing ? 'update' : 'create';
  const tx = db.transaction([STORES.BALANCE_SNAPSHOTS, STORES.SYNC_QUEUE], 'readwrite');
  await tx.objectStore(STORES.BALANCE_SNAPSHOTS).put(snapshot);
  enqueueSyncEntryInTx(tx.objectStore(STORES.SYNC_QUEUE), STORES.BALANCE_SNAPSHOTS, recordId, operation, snapshot);
  await tx.done;
  requestSync();
}

// ============================================================
// Payout CRUD
// ============================================================

/**
 * Get all payout records.
 */
export async function getAllPayouts(): Promise<Payout[]> {
  const db = await getDB();
  return db.getAll(STORES.PAYOUTS);
}

/**
 * Add a new payout record.
 */
export async function addPayout(
  payout: Omit<Payout, 'id'>
): Promise<string> {
  const db = await getDB();
  const id = generateId();
  const record = { ...payout, id };
  const idbTx = db.transaction([STORES.PAYOUTS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.PAYOUTS).add(record);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.PAYOUTS, id, 'create', record);
  await idbTx.done;
  requestSync();
  return id;
}

/**
 * Update an existing payout record.
 */
export async function updatePayout(payout: Payout): Promise<void> {
  const db = await getDB();
  const existing = await db.get(STORES.PAYOUTS, payout.id);
  if (!existing) {
    throw new Error(`Payout with id "${payout.id}" not found`);
  }
  const idbTx = db.transaction([STORES.PAYOUTS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.PAYOUTS).put(payout);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.PAYOUTS, payout.id, 'update', payout);
  await idbTx.done;
  requestSync();
}

/**
 * Delete a payout record by ID.
 */
export async function deletePayout(id: string): Promise<void> {
  const db = await getDB();
  const idbTx = db.transaction(
    [STORES.PAYOUTS, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite'
  );
  const store = idbTx.objectStore(STORES.PAYOUTS);
  const existing = await store.get(id);
  await store.delete(id);
  enqueueLocalDeleteInTx(
    idbTx.objectStore(STORES.SYNC_DELETIONS),
    idbTx.objectStore(STORES.SYNC_QUEUE),
    STORES.PAYOUTS,
    id,
    existing
  );
  await idbTx.done;
  requestSync();
}

// ============================================================
// Payout Plan CRUD (IDB v18)
// ============================================================

/** Get all payout plans sorted by payoutDate ASC, createdAt ASC. */
export async function getAllPayoutPlans(): Promise<PayoutPlan[]> {
  const db = await getDB();
  const plans = await db.getAll(STORES.PAYOUT_PLANS);
  return plans.sort((a, b) => {
    const dateCmp = String(a.payoutDate ?? '').localeCompare(String(b.payoutDate ?? ''));
    if (dateCmp !== 0) return dateCmp;
    const createdCmp = (a.createdAt ?? 0) - (b.createdAt ?? 0);
    if (createdCmp !== 0) return createdCmp;
    return String(a.id).localeCompare(String(b.id));
  });
}

/** Add a payout plan, validating input and atomically enqueueing sync. */
export async function addPayoutPlan(
  plan: Omit<PayoutPlan, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<PayoutPlan> {
  const normalized = {
    ...plan,
    incomeSources: plan.incomeSources ?? [],
    allocations: plan.allocations ?? [],
    savingsSplits: plan.savingsSplits ?? [],
  };
  const validationError = validatePayoutPlan({
    ...normalized,
    payoutDate: typeof normalized.payoutDate === 'string' ? normalized.payoutDate : '',
  });
  if (validationError) throw new Error(validationError);
  const db = await getDB();
  const now = Date.now();
  const record: PayoutPlan = {
    ...normalized,
    id: generateId(),
    createdAt: now,
    updatedAt: now,
  };
  const idbTx = db.transaction([STORES.PAYOUT_PLANS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.PAYOUT_PLANS).add(record);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.PAYOUT_PLANS, record.id, 'create', record);
  await idbTx.done;
  requestSync();
  return record;
}

/** Update an existing payout plan. */
export async function updatePayoutPlan(
  id: string,
  updates: Partial<Omit<PayoutPlan, 'id' | 'createdAt'>>,
): Promise<PayoutPlan> {
  const db = await getDB();
  const existing = await db.get(STORES.PAYOUT_PLANS, id);
  if (!existing) throw new Error(`Payout plan with id "${id}" not found`);
  const updated: PayoutPlan = {
    ...existing,
    ...updates,
    id: existing.id,
    createdAt: existing.createdAt,
    updatedAt: Date.now(),
  };
  const validationError = validatePayoutPlan(updated);
  if (validationError) throw new Error(validationError);
  const idbTx = db.transaction([STORES.PAYOUT_PLANS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.PAYOUT_PLANS).put(updated);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.PAYOUT_PLANS, id, 'update', updated);
  await idbTx.done;
  requestSync();
  return updated;
}

/** Delete a payout plan by ID. */
export async function deletePayoutPlan(id: string): Promise<void> {
  const db = await getDB();
  const idbTx = db.transaction(
    [STORES.PAYOUT_PLANS, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite'
  );
  const store = idbTx.objectStore(STORES.PAYOUT_PLANS);
  const existing = await store.get(id);
  await store.delete(id);
  enqueueLocalDeleteInTx(
    idbTx.objectStore(STORES.SYNC_DELETIONS),
    idbTx.objectStore(STORES.SYNC_QUEUE),
    STORES.PAYOUT_PLANS,
    id,
    existing
  );
  await idbTx.done;
  requestSync();
}

// ============================================================
// Installment Bill CRUD (IDB v18)
// ============================================================

/** Get all installment bills sorted by billingDay ASC, purchaseDate ASC, createdAt ASC. */
export async function getAllInstallmentBills(): Promise<InstallmentBill[]> {
  const db = await getDB();
  const bills = await db.getAll(STORES.INSTALLMENT_BILLS);
  return bills.sort((a, b) => {
    const dayCmp = (a.billingDay ?? 0) - (b.billingDay ?? 0);
    if (dayCmp !== 0) return dayCmp;
    const purchaseCmp = String(a.purchaseDate ?? '').localeCompare(String(b.purchaseDate ?? ''));
    if (purchaseCmp !== 0) return purchaseCmp;
    const createdCmp = (a.createdAt ?? 0) - (b.createdAt ?? 0);
    if (createdCmp !== 0) return createdCmp;
    return String(a.id).localeCompare(String(b.id));
  });
}

/** Add an installment bill, validating input and atomically enqueueing sync. */
export async function addInstallmentBill(
  bill: Omit<InstallmentBill, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<InstallmentBill> {
  const normalized = {
    ...bill,
    paidTerms: bill.paidTerms ?? 0,
    sharedSplitRatio: bill.sharedSplitRatio ?? 1,
    active: bill.active ?? true,
  };
  const validationError = validateInstallmentBill({
    ...normalized,
    accountId: typeof normalized.accountId === 'string' ? normalized.accountId : '',
    product: typeof normalized.product === 'string' ? normalized.product : '',
    billingDay: typeof normalized.billingDay === 'number' ? normalized.billingDay : -1,
    purchaseDate: typeof normalized.purchaseDate === 'string' ? normalized.purchaseDate : '',
    monthlyBill: typeof normalized.monthlyBill === 'number' ? normalized.monthlyBill : Number.NaN,
  });
  if (validationError) throw new Error(validationError);
  const db = await getDB();
  const now = Date.now();
  const record: InstallmentBill = {
    ...normalized,
    id: generateId(),
    createdAt: now,
    updatedAt: now,
  };
  const idbTx = db.transaction([STORES.INSTALLMENT_BILLS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.INSTALLMENT_BILLS).add(record);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.INSTALLMENT_BILLS, record.id, 'create', record);
  await idbTx.done;
  requestSync();
  return record;
}

/** Update an existing installment bill. */
export async function updateInstallmentBill(
  id: string,
  updates: Partial<Omit<InstallmentBill, 'id' | 'createdAt'>>,
): Promise<InstallmentBill> {
  const db = await getDB();
  const existing = await db.get(STORES.INSTALLMENT_BILLS, id);
  if (!existing) throw new Error(`Installment bill with id "${id}" not found`);
  const updated: InstallmentBill = {
    ...existing,
    ...updates,
    id: existing.id,
    createdAt: existing.createdAt,
    updatedAt: Date.now(),
  };
  const validationError = validateInstallmentBill(updated);
  if (validationError) throw new Error(validationError);
  const idbTx = db.transaction([STORES.INSTALLMENT_BILLS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.INSTALLMENT_BILLS).put(updated);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.INSTALLMENT_BILLS, id, 'update', updated);
  await idbTx.done;
  requestSync();
  return updated;
}

/** Delete an installment bill by ID. */
export async function deleteInstallmentBill(id: string): Promise<void> {
  const db = await getDB();
  const idbTx = db.transaction(
    [STORES.INSTALLMENT_BILLS, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite'
  );
  const store = idbTx.objectStore(STORES.INSTALLMENT_BILLS);
  const existing = await store.get(id);
  await store.delete(id);
  enqueueLocalDeleteInTx(
    idbTx.objectStore(STORES.SYNC_DELETIONS),
    idbTx.objectStore(STORES.SYNC_QUEUE),
    STORES.INSTALLMENT_BILLS,
    id,
    existing
  );
  await idbTx.done;
  requestSync();
}

// ============================================================
// Quick Add Transaction Template CRUD (IDB v21)
// ============================================================

function sortTemplates(list: TransactionTemplate[]): TransactionTemplate[] {
  return [...list].sort((a, b) => {
    const orderCmp = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderCmp !== 0) return orderCmp;
    const nameCmp = a.name.localeCompare(b.name);
    if (nameCmp !== 0) return nameCmp;
    return String(a.id).localeCompare(String(b.id));
  });
}

/** Get all saved transaction templates in sort order. */
export async function getAllTransactionTemplates(): Promise<TransactionTemplate[]> {
  const db = await getDB();
  const templates = await db.getAll(STORES.TRANSACTION_TEMPLATES);
  return sortTemplates(templates);
}

/** Add a template, resolving unambiguous category links and enqueueing sync. */
export async function addTransactionTemplate(
  input: Omit<TransactionTemplate, 'id' | 'createdAt' | 'updatedAt' | 'sortOrder'> & {
    sortOrder?: number;
  },
): Promise<TransactionTemplate> {
  const db = await getDB();
  const [categories, existing] = await Promise.all([
    db.getAll(STORES.CATEGORIES),
    db.getAll(STORES.TRANSACTION_TEMPLATES),
  ]);
  const effectiveType =
    input.entryKind === 'refund' ? 'expense' : input.type;
  let categoryId = input.categoryId ?? null;
  if (!categoryId && input.category) {
    categoryId = resolveUnambiguousCategoryId(
      categories,
      input.category,
      effectiveType,
    );
  }
  let feeCategoryId = input.feeCategoryId ?? null;
  if ((input.feeAmount ?? 0) > 0 && !feeCategoryId) {
    feeCategoryId = resolveUnambiguousCategoryId(
      categories,
      input.feeCategory ?? DEFAULT_TRANSFER_FEE_CATEGORY,
      'expense',
    );
  }
  const maxOrder = existing.reduce(
    (max, template) => Math.max(max, template.sortOrder ?? 0),
    0,
  );
  const now = Date.now();
  const id = generateId();
  const candidate = {
    ...input,
    id,
    categoryId,
    feeCategoryId,
    sortOrder: input.sortOrder ?? maxOrder + 1000,
    createdAt: now,
    updatedAt: now,
  };
  const validationError = validateTransactionTemplate(candidate, existing);
  if (validationError) throw new Error(validationError);
  const record = normalizeTransactionTemplate(candidate);

  const idbTx = db.transaction(
    [STORES.TRANSACTION_TEMPLATES, STORES.SYNC_QUEUE],
    'readwrite',
  );
  await idbTx.objectStore(STORES.TRANSACTION_TEMPLATES).add(record);
  enqueueSyncEntryInTx(
    idbTx.objectStore(STORES.SYNC_QUEUE),
    STORES.TRANSACTION_TEMPLATES,
    record.id,
    'create',
    record,
  );
  await idbTx.done;
  requestSync();
  return record;
}

/** Update an existing template with validation and atomic sync enqueue. */
export async function updateTransactionTemplate(
  id: string,
  updates: Partial<Omit<TransactionTemplate, 'id' | 'createdAt'>>,
): Promise<TransactionTemplate> {
  const db = await getDB();
  const existing = await db.get(STORES.TRANSACTION_TEMPLATES, id);
  if (!existing) {
    throw new Error(`Transaction template with id "${id}" not found`);
  }
  const [categories, allTemplates] = await Promise.all([
    db.getAll(STORES.CATEGORIES),
    db.getAll(STORES.TRANSACTION_TEMPLATES),
  ]);
  const mergedRaw: TransactionTemplate = {
    ...existing,
    ...updates,
    id: existing.id,
    createdAt: existing.createdAt,
  };
  const effectiveType =
    mergedRaw.entryKind === 'refund' ? 'expense' : mergedRaw.type;

  let categoryId: string | null;
  if (updates.categoryId !== undefined) {
    categoryId = updates.categoryId;
    if (!categoryId && updates.category !== undefined) {
      categoryId = resolveUnambiguousCategoryId(
        categories,
        mergedRaw.category,
        effectiveType,
      );
    }
  } else if (updates.category !== undefined && updates.category !== existing.category) {
    categoryId = resolveUnambiguousCategoryId(
      categories,
      mergedRaw.category,
      effectiveType,
    );
  } else {
    categoryId = existing.categoryId;
  }

  let feeCategoryId: string | null;
  const nextFeeAmount = mergedRaw.feeAmount ?? 0;
  if (updates.feeCategoryId !== undefined) {
    feeCategoryId = updates.feeCategoryId;
    if (nextFeeAmount > 0 && !feeCategoryId && updates.feeCategory !== undefined) {
      feeCategoryId = resolveUnambiguousCategoryId(
        categories,
        updates.feeCategory ?? DEFAULT_TRANSFER_FEE_CATEGORY,
        'expense',
      );
    }
  } else if (
    updates.feeCategory !== undefined &&
    updates.feeCategory !== existing.feeCategory
  ) {
    feeCategoryId =
      nextFeeAmount > 0
        ? resolveUnambiguousCategoryId(
            categories,
            updates.feeCategory ?? DEFAULT_TRANSFER_FEE_CATEGORY,
            'expense',
          )
        : existing.feeCategoryId;
  } else {
    feeCategoryId = existing.feeCategoryId;
  }

  const now = Date.now();
  const candidate: TransactionTemplate = {
    ...mergedRaw,
    categoryId,
    feeCategoryId,
    updatedAt: Math.max(now, (existing.updatedAt ?? 0) + 1),
  };
  const validationError = validateTransactionTemplate(candidate, allTemplates);
  if (validationError) throw new Error(validationError);
  const updated = normalizeTransactionTemplate(candidate);

  const idbTx = db.transaction(
    [STORES.TRANSACTION_TEMPLATES, STORES.SYNC_QUEUE],
    'readwrite',
  );
  await idbTx.objectStore(STORES.TRANSACTION_TEMPLATES).put(updated);
  enqueueSyncEntryInTx(
    idbTx.objectStore(STORES.SYNC_QUEUE),
    STORES.TRANSACTION_TEMPLATES,
    updated.id,
    'update',
    updated,
  );
  await idbTx.done;
  requestSync();
  return updated;
}

/** Delete a template and archive its deletion snapshot atomically. */
export async function deleteTransactionTemplate(id: string): Promise<void> {
  const db = await getDB();
  const idbTx = db.transaction(
    [STORES.TRANSACTION_TEMPLATES, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite',
  );
  const store = idbTx.objectStore(STORES.TRANSACTION_TEMPLATES);
  const existing = await store.get(id);
  await store.delete(id);
  enqueueLocalDeleteInTx(
    idbTx.objectStore(STORES.SYNC_DELETIONS),
    idbTx.objectStore(STORES.SYNC_QUEUE),
    STORES.TRANSACTION_TEMPLATES,
    id,
    existing,
  );
  await idbTx.done;
  requestSync();
}

/** Move a template to a target index and renormalize sortOrder values. */
export async function moveTransactionTemplateTo(
  id: string,
  targetIndex: number,
): Promise<void> {
  const db = await getDB();
  const all = await db.getAll(STORES.TRANSACTION_TEMPLATES);
  const sorted = sortTemplates(all);
  const fromIdx = sorted.findIndex((template) => template.id === id);
  if (
    fromIdx < 0 ||
    targetIndex < 0 ||
    targetIndex >= sorted.length ||
    fromIdx === targetIndex
  ) {
    return;
  }
  const [item] = sorted.splice(fromIdx, 1);
  sorted.splice(targetIndex, 0, item);
  const now = Date.now();
  const idbTx = db.transaction(
    [STORES.TRANSACTION_TEMPLATES, STORES.SYNC_QUEUE],
    'readwrite',
  );
  const store = idbTx.objectStore(STORES.TRANSACTION_TEMPLATES);
  const syncStore = idbTx.objectStore(STORES.SYNC_QUEUE);
  const updated = sorted.map((template, index) => ({
    ...template,
    sortOrder: index * 1000,
    updatedAt: Math.max(now, (template.updatedAt ?? 0) + 1),
  }));
  await Promise.all(updated.map((template) => store.put(template)));
  for (const template of updated) {
    enqueueSyncEntryInTx(
      syncStore,
      STORES.TRANSACTION_TEMPLATES,
      template.id,
      'update',
      template,
    );
  }
  await idbTx.done;
  requestSync();
}

// ============================================================
// Occurrence Resolution CRUD & atomic confirmed-due logging (IDB v21)
// ============================================================

export class DuplicateOccurrenceError extends Error {
  constructor(message = 'This occurrence was already logged. Detach to save as a separate transaction.') {
    super(message);
    this.name = 'DuplicateOccurrenceError';
  }
}

export interface OccurrenceResolutionTarget {
  occurrenceKey: string;
  sourceKind: DueSourceKind;
  sourceId: string;
  dueDate: string;
}

/** Get all occurrence resolutions. */
export async function getAllOccurrenceResolutions(): Promise<OccurrenceResolution[]> {
  const db = await getDB();
  return db.getAll(STORES.OCCURRENCE_RESOLUTIONS);
}

function compareResolutionPrecedence(
  a: OccurrenceResolution,
  b: OccurrenceResolution,
): number {
  if (a.status !== b.status) return a.status === 'logged' ? -1 : 1;
  if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
  return a.id.localeCompare(b.id);
}

/**
 * Atomically persist a confirmed due transaction and its logged occurrence
 * resolution. Refuses to create a second transaction for an already-logged
 * occurrence with zero writes.
 */
export async function addConfirmedDueTransaction(
  txInput: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>,
  resolutionInput: OccurrenceResolutionTarget,
): Promise<{ transactionId: string; resolution: OccurrenceResolution }> {
  validateTransaction(txInput);
  const normalized = normalizeTransactionSemantics(txInput);
  const db = await getDB();
  const idbTx = db.transaction(
    [
      STORES.CATEGORIES,
      STORES.TRANSACTIONS,
      STORES.OCCURRENCE_RESOLUTIONS,
      STORES.SYNC_QUEUE,
      STORES.SYNC_DELETIONS,
    ],
    'readwrite',
  );
  try {
    const categories = await idbTx.objectStore(STORES.CATEGORIES).getAll();
    let categoryId = normalized.categoryId ?? null;
    if (!categoryId) {
      categoryId = resolveUnambiguousCategoryId(
        categories,
        normalized.category,
        normalized.type,
      );
    }
    let feeCategoryId = normalized.feeCategoryId ?? null;
    if (normalized.feeAmount > 0 && !feeCategoryId && normalized.feeCategory) {
      feeCategoryId = resolveUnambiguousCategoryId(
        categories,
        normalized.feeCategory,
        'expense',
      );
    }

    const occurrenceStore = idbTx.objectStore(STORES.OCCURRENCE_RESOLUTIONS);
    const existingRows = await occurrenceStore
      .index('by-occurrence-key')
      .getAll(resolutionInput.occurrenceKey);
    if (existingRows.some((row) => row.status === 'logged')) {
      throw new DuplicateOccurrenceError(
        'This occurrence was already logged. Detach to save as a separate transaction.',
      );
    }

    const now = Date.now();
    const newTx: Transaction = {
      ...normalized,
      categoryId,
      feeCategoryId,
      id: generateId(),
      createdAt: now,
      updatedAt: now,
    };
    const txStore = idbTx.objectStore(STORES.TRANSACTIONS);
    const syncStore = idbTx.objectStore(STORES.SYNC_QUEUE);
    const deletionStore = idbTx.objectStore(STORES.SYNC_DELETIONS);
    await txStore.add(newTx);
    enqueueSyncEntryInTx(
      syncStore,
      STORES.TRANSACTIONS,
      newTx.id,
      'create',
      newTx,
    );

    const skippedRows = existingRows
      .filter((row) => row.status === 'skipped')
      .sort(compareResolutionPrecedence);
    let resolution: OccurrenceResolution;
    if (skippedRows.length > 0) {
      const [winner, ...extras] = skippedRows;
      resolution = {
        ...winner,
        status: 'logged',
        transactionId: newTx.id,
        resolvedAt: now,
        updatedAt: Math.max(now, (winner.updatedAt ?? 0) + 1),
      };
      await occurrenceStore.put(resolution);
      enqueueSyncEntryInTx(
        syncStore,
        STORES.OCCURRENCE_RESOLUTIONS,
        resolution.id,
        'update',
        resolution,
      );
      for (const extra of extras) {
        await occurrenceStore.delete(extra.id);
        enqueueLocalDeleteInTx(
          deletionStore,
          syncStore,
          STORES.OCCURRENCE_RESOLUTIONS,
          extra.id,
          extra,
        );
      }
    } else {
      resolution = {
        id: generateId(),
        occurrenceKey: resolutionInput.occurrenceKey,
        sourceKind: resolutionInput.sourceKind,
        sourceId: resolutionInput.sourceId,
        dueDate: resolutionInput.dueDate,
        status: 'logged',
        transactionId: newTx.id,
        resolvedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      await occurrenceStore.add(resolution);
      enqueueSyncEntryInTx(
        syncStore,
        STORES.OCCURRENCE_RESOLUTIONS,
        resolution.id,
        'create',
        resolution,
      );
    }

    await idbTx.done;
    requestSync();
    return { transactionId: newTx.id, resolution };
  } catch (error) {
    try {
      idbTx.abort();
    } catch {
      // Transaction may already be finished/aborted.
    }
    await idbTx.done.catch(() => undefined);
    throw error;
  }
}

/**
 * Mark one occurrence as skipped. Throws when it is already logged.
 */
export async function skipOccurrence(
  input: OccurrenceResolutionTarget,
): Promise<OccurrenceResolution> {
  const db = await getDB();
  const idbTx = db.transaction(
    [STORES.OCCURRENCE_RESOLUTIONS, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite',
  );
  try {
    const occurrenceStore = idbTx.objectStore(STORES.OCCURRENCE_RESOLUTIONS);
    const existingRows = await occurrenceStore
      .index('by-occurrence-key')
      .getAll(input.occurrenceKey);
    if (existingRows.some((row) => row.status === 'logged')) {
      throw new DuplicateOccurrenceError('This occurrence was already logged.');
    }
    const syncStore = idbTx.objectStore(STORES.SYNC_QUEUE);
    const deletionStore = idbTx.objectStore(STORES.SYNC_DELETIONS);
    const now = Date.now();
    const skippedRows = existingRows
      .filter((row) => row.status === 'skipped')
      .sort(compareResolutionPrecedence);
    let resolution: OccurrenceResolution;
    if (skippedRows.length > 0) {
      const [winner, ...extras] = skippedRows;
      resolution = {
        ...winner,
        occurrenceKey: input.occurrenceKey,
        sourceKind: input.sourceKind,
        sourceId: input.sourceId,
        dueDate: input.dueDate,
        status: 'skipped',
        transactionId: null,
        resolvedAt: now,
        updatedAt: Math.max(now, (winner.updatedAt ?? 0) + 1),
      };
      await occurrenceStore.put(resolution);
      enqueueSyncEntryInTx(
        syncStore,
        STORES.OCCURRENCE_RESOLUTIONS,
        resolution.id,
        'update',
        resolution,
      );
      for (const extra of extras) {
        await occurrenceStore.delete(extra.id);
        enqueueLocalDeleteInTx(
          deletionStore,
          syncStore,
          STORES.OCCURRENCE_RESOLUTIONS,
          extra.id,
          extra,
        );
      }
    } else {
      resolution = {
        id: generateId(),
        occurrenceKey: input.occurrenceKey,
        sourceKind: input.sourceKind,
        sourceId: input.sourceId,
        dueDate: input.dueDate,
        status: 'skipped',
        transactionId: null,
        resolvedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      await occurrenceStore.add(resolution);
      enqueueSyncEntryInTx(
        syncStore,
        STORES.OCCURRENCE_RESOLUTIONS,
        resolution.id,
        'create',
        resolution,
      );
    }
    await idbTx.done;
    requestSync();
    return resolution;
  } catch (error) {
    try {
      idbTx.abort();
    } catch {
      // Transaction may already be finished/aborted.
    }
    await idbTx.done.catch(() => undefined);
    throw error;
  }
}

/**
 * Link an existing ledger transaction to an occurrence as logged without
 * creating a new transaction.
 */
export async function markOccurrenceAlreadyLogged(
  input: OccurrenceResolutionTarget & { transactionId: string },
): Promise<OccurrenceResolution> {
  const db = await getDB();
  const idbTx = db.transaction(
    [
      STORES.TRANSACTIONS,
      STORES.OCCURRENCE_RESOLUTIONS,
      STORES.SYNC_QUEUE,
      STORES.SYNC_DELETIONS,
    ],
    'readwrite',
  );
  try {
    const linkedTx = await idbTx
      .objectStore(STORES.TRANSACTIONS)
      .get(input.transactionId);
    if (!linkedTx) {
      throw new Error(`Transaction with id "${input.transactionId}" not found`);
    }
    const occurrenceStore = idbTx.objectStore(STORES.OCCURRENCE_RESOLUTIONS);
    const existingRows = await occurrenceStore
      .index('by-occurrence-key')
      .getAll(input.occurrenceKey);
    const loggedRows = existingRows.filter((row) => row.status === 'logged');
    if (loggedRows.length > 0) {
      if (loggedRows.some((row) => row.transactionId !== input.transactionId)) {
        throw new DuplicateOccurrenceError(
          'This occurrence was already logged to a different transaction.',
        );
      }
      const winner = [...loggedRows].sort(compareResolutionPrecedence)[0];
      idbTx.abort();
      await idbTx.done.catch(() => undefined);
      return winner;
    }

    const syncStore = idbTx.objectStore(STORES.SYNC_QUEUE);
    const deletionStore = idbTx.objectStore(STORES.SYNC_DELETIONS);
    const now = Date.now();
    const skippedRows = existingRows
      .filter((row) => row.status === 'skipped')
      .sort(compareResolutionPrecedence);
    let resolution: OccurrenceResolution;
    if (skippedRows.length > 0) {
      const [winner, ...extras] = skippedRows;
      resolution = {
        ...winner,
        occurrenceKey: input.occurrenceKey,
        sourceKind: input.sourceKind,
        sourceId: input.sourceId,
        dueDate: input.dueDate,
        status: 'logged',
        transactionId: input.transactionId,
        resolvedAt: now,
        updatedAt: Math.max(now, (winner.updatedAt ?? 0) + 1),
      };
      await occurrenceStore.put(resolution);
      enqueueSyncEntryInTx(
        syncStore,
        STORES.OCCURRENCE_RESOLUTIONS,
        resolution.id,
        'update',
        resolution,
      );
      for (const extra of extras) {
        await occurrenceStore.delete(extra.id);
        enqueueLocalDeleteInTx(
          deletionStore,
          syncStore,
          STORES.OCCURRENCE_RESOLUTIONS,
          extra.id,
          extra,
        );
      }
    } else {
      resolution = {
        id: generateId(),
        occurrenceKey: input.occurrenceKey,
        sourceKind: input.sourceKind,
        sourceId: input.sourceId,
        dueDate: input.dueDate,
        status: 'logged',
        transactionId: input.transactionId,
        resolvedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      await occurrenceStore.add(resolution);
      enqueueSyncEntryInTx(
        syncStore,
        STORES.OCCURRENCE_RESOLUTIONS,
        resolution.id,
        'create',
        resolution,
      );
    }
    await idbTx.done;
    requestSync();
    return resolution;
  } catch (error) {
    try {
      idbTx.abort();
    } catch {
      // Transaction may already be finished/aborted.
    }
    await idbTx.done.catch(() => undefined);
    throw error;
  }
}

/**
 * Delete every resolution row for one occurrenceKey so the item becomes
 * active again. Returns the number of rows removed.
 */
export async function restoreOccurrence(occurrenceKey: string): Promise<number> {
  const db = await getDB();
  const idbTx = db.transaction(
    [STORES.OCCURRENCE_RESOLUTIONS, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite',
  );
  const occurrenceStore = idbTx.objectStore(STORES.OCCURRENCE_RESOLUTIONS);
  const syncStore = idbTx.objectStore(STORES.SYNC_QUEUE);
  const deletionStore = idbTx.objectStore(STORES.SYNC_DELETIONS);
  const rows = await occurrenceStore
    .index('by-occurrence-key')
    .getAll(occurrenceKey);
  for (const row of rows) {
    await occurrenceStore.delete(row.id);
    enqueueLocalDeleteInTx(
      deletionStore,
      syncStore,
      STORES.OCCURRENCE_RESOLUTIONS,
      row.id,
      row,
    );
  }
  await idbTx.done;
  if (rows.length > 0) requestSync();
  return rows.length;
}

// ============================================================
// Budget Target CRUD
// ============================================================

/**
 * Get the effective budget target for a category + month.
 *
 * Hybrid lookup:
 * 1. Look for record where `category = cat AND month = targetMonth`
 * 2. If not found, look for record where `category = cat AND month IS NULL`
 * 3. If neither found, return 0
 */
export async function getBudgetTarget(category: string, month: string): Promise<number> {
  const db = await getDB();
  const tx = db.transaction([STORES.CATEGORIES, STORES.BUDGET_TARGETS], 'readonly');
  const categories = await tx.objectStore(STORES.CATEGORIES).getAll();
  const targets = await tx.objectStore(STORES.BUDGET_TARGETS).getAll();
  await tx.done;

  // 1. Month override wins over the global default; within the scope, a
  //    categoryId-linked row beats a legacy name-only row, and latest
  //    updatedAt breaks ties (same precedence as buildBudgetProgress).
  const override = selectBudgetTargetForScope(categories, targets, category, month);
  if (override) return override.amount;

  // 2. Global default (month IS NULL)
  const globalDefault = selectBudgetTargetForScope(categories, targets, category, null);
  if (globalDefault) return globalDefault.amount;

  // 3. Not found
  return 0;
}

/**
 * Upsert a budget target.
 *
 * If month is omitted (undefined), operates on the global default (month = null):
 *   - updates it if it exists, otherwise inserts a new global default.
 * If month is given:
 *   - updates the record for that category+month if it exists,
 *   - otherwise inserts a new record.
 */
export async function setBudgetTarget(
  category: string,
  amount: number,
  month?: string
): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(
    [STORES.CATEGORIES, STORES.BUDGET_TARGETS, STORES.SYNC_QUEUE],
    'readwrite'
  );
  const store = tx.objectStore(STORES.BUDGET_TARGETS);
  const syncStore = tx.objectStore(STORES.SYNC_QUEUE);

  const targetMonth = month ?? null;
  const now = Date.now();
  const categories = await tx.objectStore(STORES.CATEGORIES).getAll();
  const resolvedCategoryId = resolveUnambiguousCategoryId(
    categories,
    category,
    'expense'
  );

  // Select the winning row with the same precedence as reads/progress:
  // categoryId-linked beats legacy name-only, then latest updatedAt.
  const targets = await store.getAll();
  const existing = selectBudgetTargetForScope(
    categories,
    targets,
    category,
    targetMonth
  );

  if (existing) {
    const updated: BudgetTarget = {
      ...existing,
      category,
      amount,
      categoryId: resolvedCategoryId ?? existing.categoryId ?? null,
      updatedAt: now,
    };
    await store.put(updated);
    enqueueSyncEntryInTx(syncStore, STORES.BUDGET_TARGETS, updated.id, 'update', updated);
    await tx.done;
    requestSync();
    return;
  }

  // Insert new
  const newTarget: BudgetTarget = {
    id: generateId(),
    category,
    categoryId: resolvedCategoryId,
    month: targetMonth,
    amount,
    createdAt: now,
    updatedAt: now,
  };
  await store.add(newTarget);
  enqueueSyncEntryInTx(syncStore, STORES.BUDGET_TARGETS, newTarget.id, 'create', newTarget);
  await tx.done;
  requestSync();
}

/**
 * Get all budget target records.
 */
export async function getAllBudgetTargets(): Promise<BudgetTarget[]> {
  const db = await getDB();
  return db.getAll(STORES.BUDGET_TARGETS);
}

// ============================================================
// Stock CRUD
// ============================================================

/**
 * Get all stocks, sorted by sortOrder.
 */
export async function getAllStocks(): Promise<Stock[]> {
  const db = await getDB();
  const all = await db.getAll(STORES.STOCKS);
  return all.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

/**
 * Add a new stock. Auto-assigns sortOrder to the end.
 */
export async function addStock(
  stock: Omit<Stock, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const db = await getDB();
  const now = Date.now();
  const id = crypto.randomUUID();
  const all = await db.getAll(STORES.STOCKS);
  const maxOrder = all.reduce((max, s) => Math.max(max, s.sortOrder ?? 0), 0);
  const record: Stock = { ...stock, id, sortOrder: maxOrder + 1000, createdAt: now, updatedAt: now };
  const idbTx = db.transaction([STORES.STOCKS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.STOCKS).add(record);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.STOCKS, id, 'create', record);
  await idbTx.done;
  requestSync();
  return id;
}

/**
 * Update an existing stock.
 */
export async function updateStock(
  stock: Partial<Stock> & Pick<Stock, 'id'>
): Promise<void> {
  const db = await getDB();
  const existing = await db.get(STORES.STOCKS, stock.id);
  if (!existing) throw new Error(`Stock "${stock.id}" not found`);
  const updated: Stock = { ...existing, ...stock, updatedAt: Date.now() };
  const idbTx = db.transaction([STORES.STOCKS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.STOCKS).put(updated);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.STOCKS, stock.id, 'update', updated);
  await idbTx.done;
  requestSync();
}

/**
 * Delete a stock by ID, cascading to its stock transactions and dividends.
 */
export async function deleteStock(id: string): Promise<void> {
  const db = await getDB();
  // ponytail: cascade-delete stockTransactions + dividends for this stock
  const idbTx = db.transaction(
    [
      STORES.STOCKS,
      STORES.STOCK_TRANSACTIONS,
      STORES.DIVIDENDS,
      STORES.SYNC_QUEUE,
      STORES.SYNC_DELETIONS,
    ],
    'readwrite'
  );
  const syncStore = idbTx.objectStore(STORES.SYNC_QUEUE);
  const deletionStore = idbTx.objectStore(STORES.SYNC_DELETIONS);
  const cascadeGroupId = generateId();
  const stockStore = idbTx.objectStore(STORES.STOCKS);
  const existingStock = await stockStore.get(id);
  await stockStore.delete(id);
  enqueueLocalDeleteInTx(
    deletionStore,
    syncStore,
    STORES.STOCKS,
    id,
    existingStock,
    cascadeGroupId
  );

  // Delete stock transactions for this stock
  const txnIndex = idbTx.objectStore(STORES.STOCK_TRANSACTIONS).index('stockId');
  let txnCursor = await txnIndex.openCursor(id);
  while (txnCursor) {
    enqueueLocalDeleteInTx(
      deletionStore,
      syncStore,
      STORES.STOCK_TRANSACTIONS,
      txnCursor.value.id,
      txnCursor.value,
      cascadeGroupId
    );
    await txnCursor.delete();
    txnCursor = await txnCursor.continue();
  }

  // Delete dividends for this stock
  const divIndex = idbTx.objectStore(STORES.DIVIDENDS).index('stockId');
  let divCursor = await divIndex.openCursor(id);
  while (divCursor) {
    enqueueLocalDeleteInTx(
      deletionStore,
      syncStore,
      STORES.DIVIDENDS,
      divCursor.value.id,
      divCursor.value,
      cascadeGroupId
    );
    await divCursor.delete();
    divCursor = await divCursor.continue();
  }

  await idbTx.done;
  requestSync();
}

/**
 * Move a stock to a specific position (0-based) in the sorted list.
 */
export async function moveStockTo(id: string, targetIndex: number): Promise<void> {
  return reorderStocksTo(id, targetIndex);
}

async function reorderStocksTo(id: string, targetIndex: number): Promise<void> {
  const db = await getDB();
  const all = await db.getAll(STORES.STOCKS);
  const sorted = all.sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
  );

  const fromIdx = sorted.findIndex((s) => s.id === id);
  if (fromIdx < 0 || targetIndex < 0 || targetIndex >= sorted.length || fromIdx === targetIndex) return;

  const [item] = sorted.splice(fromIdx, 1);
  sorted.splice(targetIndex, 0, item);

  const now = Date.now();
  const tx = db.transaction([STORES.STOCKS, STORES.SYNC_QUEUE], 'readwrite');
  const store = tx.objectStore(STORES.STOCKS);
  const syncStore = tx.objectStore(STORES.SYNC_QUEUE);
  const updated = sorted.map((s, i) => ({ ...s, sortOrder: i * 1000, updatedAt: now }));
  await Promise.all(updated.map((s) => store.put(s)));

  for (const s of updated) {
    enqueueSyncEntryInTx(syncStore, STORES.STOCKS, s.id, 'update', s);
  }

  await tx.done;
  requestSync();
}

// ── Stock Transaction CRUD ──────────────────────────────────

export async function getAllStockTransactions(): Promise<StockTransaction[]> {
  const db = await getDB();
  return db.getAll(STORES.STOCK_TRANSACTIONS);
}

export async function addStockTransaction(tx: Omit<StockTransaction, 'id' | 'createdAt' | 'updatedAt'>): Promise<string> {
  const db = await getDB();
  const now = Date.now();
  const id = crypto.randomUUID();
  const record: StockTransaction = { ...tx, id, createdAt: now, updatedAt: now };
  const idbTx = db.transaction([STORES.STOCK_TRANSACTIONS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.STOCK_TRANSACTIONS).add(record);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.STOCK_TRANSACTIONS, id, 'create', record);
  await idbTx.done;
  requestSync();
  return id;
}

export async function deleteStockTransaction(id: string): Promise<void> {
  const db = await getDB();
  const idbTx = db.transaction(
    [STORES.STOCK_TRANSACTIONS, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite'
  );
  const store = idbTx.objectStore(STORES.STOCK_TRANSACTIONS);
  const existing = await store.get(id);
  await store.delete(id);
  enqueueLocalDeleteInTx(
    idbTx.objectStore(STORES.SYNC_DELETIONS),
    idbTx.objectStore(STORES.SYNC_QUEUE),
    STORES.STOCK_TRANSACTIONS,
    id,
    existing
  );
  await idbTx.done;
  requestSync();
}

// ── Dividend CRUD ───────────────────────────────────────────

export async function getAllDividends(): Promise<Dividend[]> {
  const db = await getDB();
  return db.getAll(STORES.DIVIDENDS);
}

export async function addDividend(d: Omit<Dividend, 'id' | 'createdAt' | 'updatedAt'>): Promise<string> {
  const db = await getDB();
  const now = Date.now();
  const id = crypto.randomUUID();
  const record: Dividend = { ...d, id, createdAt: now, updatedAt: now };
  const idbTx = db.transaction([STORES.DIVIDENDS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.DIVIDENDS).add(record);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.DIVIDENDS, id, 'create', record);
  await idbTx.done;
  requestSync();
  return id;
}

export async function deleteDividend(id: string): Promise<void> {
  const db = await getDB();
  const idbTx = db.transaction(
    [STORES.DIVIDENDS, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite'
  );
  const store = idbTx.objectStore(STORES.DIVIDENDS);
  const existing = await store.get(id);
  await store.delete(id);
  enqueueLocalDeleteInTx(
    idbTx.objectStore(STORES.SYNC_DELETIONS),
    idbTx.objectStore(STORES.SYNC_QUEUE),
    STORES.DIVIDENDS,
    id,
    existing
  );
  await idbTx.done;
  requestSync();
}

export async function updateStockTransaction(id: string, updates: Partial<StockTransaction>): Promise<void> {
  const db = await getDB();
  const existing = await db.get(STORES.STOCK_TRANSACTIONS, id);
  if (!existing) throw new Error(`Stock transaction ${id} not found`);
  const record: StockTransaction = { ...existing, ...updates, id, updatedAt: Date.now() };
  const idbTx = db.transaction([STORES.STOCK_TRANSACTIONS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.STOCK_TRANSACTIONS).put(record);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.STOCK_TRANSACTIONS, id, 'update', record);
  await idbTx.done;
  requestSync();
}

export async function updateDividend(id: string, updates: Partial<Dividend>): Promise<void> {
  const db = await getDB();
  const existing = await db.get(STORES.DIVIDENDS, id);
  if (!existing) throw new Error(`Dividend ${id} not found`);
  const record: Dividend = { ...existing, ...updates, id, updatedAt: Date.now() };
  const idbTx = db.transaction([STORES.DIVIDENDS, STORES.SYNC_QUEUE], 'readwrite');
  await idbTx.objectStore(STORES.DIVIDENDS).put(record);
  enqueueSyncEntryInTx(idbTx.objectStore(STORES.SYNC_QUEUE), STORES.DIVIDENDS, id, 'update', record);
  await idbTx.done;
  requestSync();
}

// ============================================================
// Export / Import
// ============================================================

/** Shape of a full backup JSON. */
export interface BackupData {
  version: 2;
  exportedAt: string;
  /** Records keyed by IndexedDB store name; every store the app owns. */
  data: Record<string, unknown[]>;
}

/** Six-store file written by builds before 0.19.8. */
export interface LegacyBackupV1 {
  version: 1;
  exportedAt: string;
  data: {
    transactions: Transaction[];
    accounts: Account[];
    categories: Category[];
    cashDenominations: CashDenomination[];
    payouts: Payout[];
    budgetTargets: BudgetTarget[];
  };
}

/** Every store the app owns, in dependency-friendly order. */
const BACKUP_STORES = Object.values(STORES);

/** Legacy field name → store name, for version-1 files. */
const LEGACY_STORE_FIELDS: Record<keyof LegacyBackupV1['data'], string> = {
  transactions: STORES.TRANSACTIONS,
  accounts: STORES.ACCOUNTS,
  categories: STORES.CATEGORIES,
  cashDenominations: STORES.CASH_DENOMINATIONS,
  payouts: STORES.PAYOUTS,
  budgetTargets: STORES.BUDGET_TARGETS,
};

/** Financial stores whose restored records must be pushed to the cloud. */
const REENQUEUE_ORDER = [
  STORES.ACCOUNTS,
  STORES.PAYOUT_PLANS,
  STORES.INSTALLMENT_BILLS,
  STORES.CATEGORIES,
  STORES.TRANSACTION_TEMPLATES,
  STORES.CASH_DENOMINATIONS,
  STORES.PAYOUTS,
  STORES.BUDGET_TARGETS,
  STORES.BALANCE_SNAPSHOTS,
  STORES.STOCKS,
  STORES.STOCK_TRANSACTIONS,
  STORES.DIVIDENDS,
  STORES.TRANSACTIONS,
  STORES.OCCURRENCE_RESOLUTIONS,
] as const;

/** Map any supported file to records keyed by store name. */
export function normalizeBackup(input: BackupData | LegacyBackupV1): Record<string, unknown[]> {
  if (input.version === 2) {
    const data: Record<string, unknown[]> = { ...input.data };
    // v16/v17 backups predate these stores; restoring them resets them to empty.
    if (!Array.isArray(data[STORES.PAYOUT_PLANS])) data[STORES.PAYOUT_PLANS] = [];
    if (!Array.isArray(data[STORES.INSTALLMENT_BILLS])) data[STORES.INSTALLMENT_BILLS] = [];
    // Pre-v21 backups predate templates and occurrence resolutions too.
    if (!Array.isArray(data[STORES.TRANSACTION_TEMPLATES])) {
      data[STORES.TRANSACTION_TEMPLATES] = [];
    }
    if (!Array.isArray(data[STORES.OCCURRENCE_RESOLUTIONS])) {
      data[STORES.OCCURRENCE_RESOLUTIONS] = [];
    }
    if (Array.isArray(data[STORES.CASH_DENOMINATIONS])) {
      data[STORES.CASH_DENOMINATIONS] = data[STORES.CASH_DENOMINATIONS].map(
        normalizeBackupCashDenomination
      );
    }
    return data;
  }
  const data: Record<string, unknown[]> = {};
  for (const [field, store] of Object.entries(LEGACY_STORE_FIELDS)) {
    const records = (input.data as Record<string, unknown[] | undefined>)[field];
    if (Array.isArray(records)) {
      data[store] =
        store === STORES.CASH_DENOMINATIONS
          ? records.map(normalizeBackupCashDenomination)
          : records;
    }
  }
  return data;
}

/**
 * Normalize a cash-denomination backup row without attributing legacy rows:
 * a present non-empty accountId is preserved, an invalid present value becomes
 * null, and a missing field stays missing so importAllData can apply the safe
 * single-cash fallback.
 */
function normalizeBackupCashDenomination(record: unknown): unknown {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return record;
  const raw = record as Record<string, unknown>;
  if (!Object.hasOwn(raw, 'accountId')) return raw;
  const accountId =
    typeof raw.accountId === 'string' && raw.accountId.trim() !== ''
      ? raw.accountId
      : null;
  return accountId === raw.accountId ? raw : { ...raw, accountId };
}

export async function exportAllData(): Promise<BackupData> {
  const db = await getDB();
  const tx = db.transaction(BACKUP_STORES, 'readonly');
  const data: Record<string, unknown[]> = {};
  for (const store of BACKUP_STORES) {
    data[store] = (await tx.objectStore(store).getAll()) as unknown[];
  }
  await tx.done;
  return { version: 2, exportedAt: new Date().toISOString(), data };
}

/**
 * Import a full backup — replaces only the stores the file carries, so a
 * six-store legacy file cannot wipe safety stores it never captured.
 */
export async function importAllData(backup: BackupData | LegacyBackupV1): Promise<void> {
  const data = normalizeBackup(backup);
  const provided = BACKUP_STORES.filter((store) => Array.isArray(data[store]));
  const preparedData: Record<string, unknown[]> = {};
  for (const store of provided) {
    if (store === STORES.ACCOUNTS) {
      preparedData[store] = data[store].map((record) => {
        const account = record as Account;
        return {
          ...account,
          ...normalizeAccountMetadata(account),
        };
      });
    } else if (store === STORES.TRANSACTIONS) {
      preparedData[store] = data[store].map((record) =>
        normalizeTransactionSemantics(record as Transaction)
      );
    } else if (store === STORES.BUDGET_TARGETS) {
      preparedData[store] = data[store].map((record) => {
        const target = record as BudgetTarget;
        return {
          ...target,
          categoryId: target.categoryId ?? null,
        };
      });
    } else if (store === STORES.TRANSACTION_TEMPLATES) {
      preparedData[store] = data[store].map((record, index) => {
        const raw = record as Partial<TransactionTemplate> & { id?: unknown };
        if (typeof raw.id !== 'string' || raw.id.trim() === '') {
          throw new Error(
            `Invalid transaction template "row ${index + 1}": template id must be a non-empty string`,
          );
        }
        const template = normalizeTransactionTemplate(
          raw as Partial<TransactionTemplate> & Pick<TransactionTemplate, 'id'>,
        );
        // Structural validation only: normalized-name uniqueness is enforced by
        // local CRUD/UI, so restoring legitimate duplicate names from a backup
        // or LWW merge stays possible.
        const validationError = validateTransactionTemplate(template, []);
        if (validationError) {
          const label = template.name || template.id || `row ${index + 1}`;
          throw new Error(`Invalid transaction template "${label}": ${validationError}`);
        }
        return template;
      });
    } else if (store === STORES.OCCURRENCE_RESOLUTIONS) {
      preparedData[store] = data[store].map((record) =>
        normalizeOccurrenceResolution(
          record as Partial<OccurrenceResolution> & Pick<OccurrenceResolution, 'id'>,
        ),
      );
    } else if (store === STORES.CASH_DENOMINATIONS) {
      const importedAccounts =
        (preparedData[STORES.ACCOUNTS] as Account[] | undefined) ?? [];
      const fallbackAccountId = resolveCashDenominationFallbackAccountId(importedAccounts);
      preparedData[store] = data[store].map((record) => {
        const raw =
          record && typeof record === 'object' && !Array.isArray(record)
            ? (record as Record<string, unknown>)
            : {};
        if (typeof raw.accountId === 'string' && raw.accountId.trim() !== '') {
          return raw;
        }
        // Explicit legacy null stays unresolved; a missing field gets the same
        // deterministic single-cash fallback as the IDB v22 upgrade when safe.
        return {
          ...raw,
          accountId: Object.hasOwn(raw, 'accountId') ? null : fallbackAccountId,
        };
      });
    } else {
      preparedData[store] = data[store];
    }
  }

  const db = await getDB();
  const tx = db.transaction(provided, 'readwrite');
  for (const store of provided) {
    const objectStore = tx.objectStore(store);
    await objectStore.clear();
    for (const record of preparedData[store]) await objectStore.add(record as never);
  }
  await tx.done;

  // Re-enqueue restored financial records so they reach Supabase.
  for (const store of REENQUEUE_ORDER) {
    if (!provided.includes(store)) continue;
    for (const record of preparedData[store]) {
      const id = (record as { id?: unknown }).id;
      if (typeof id !== 'string') continue;
      await enqueueSyncEntry(store, id, 'create', record);
    }
  }
}

/** Every store that can hold user records: financial data, outbox, markers. */
const LOCAL_DATA_STORES = Object.values(STORES);

/**
 * True when any local store holds a record. Used before claiming an unmarked
 * cache for a signed-in account: an unowned cache with data must fail closed,
 * so its records are never exposed or reassigned. Reads only; never mutates.
 */
export async function hasAnyLocalData(): Promise<boolean> {
  const db = await getDB();
  const tx = db.transaction(LOCAL_DATA_STORES, 'readonly');
  let found = false;
  for (const storeName of LOCAL_DATA_STORES) {
    // The whole check stays inside one readonly transaction; the result is
    // only used after it completes.
    found = (await tx.objectStore(storeName).count()) > 0;
    if (found) break;
  }
  await tx.done;
  return found;
}

/**
 * Export transactions as CSV (RFC 4180-ish) for spreadsheet import.
 * Columns: id, date, type, category, fromAccount, toAccount, amount, description, createdAt, updatedAt
 */
export function transactionsToCsv(txs: Transaction[]): string {
  const header = 'id,date,type,category,fromAccount,toAccount,amount,description,createdAt,updatedAt';
  const escape = (v: unknown): string => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = txs.map((tx) =>
    [tx.id, tx.date, tx.type, escape(tx.category), tx.fromAccount ?? '', tx.toAccount ?? '', tx.amount, escape(tx.description ?? ''), tx.createdAt, tx.updatedAt].join(',')
  );
  return [header, ...rows].join('\n');
}

// ============================================================
// UUID data migration — convert existing slug IDs to proper UUIDs
// ============================================================

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(s: string): boolean {
  return UUID_RE.test(s);
}

function remapAccountRef(id: string | null, acctMap: Map<string, string>): string | null {
  if (!id) return null;
  return acctMap.get(id) ?? id;
}

function remapCategoryRef(
  id: string | null | undefined,
  catMap: Map<string, string>
): string | null | undefined {
  if (id === undefined) return undefined;
  if (id === null) return null;
  return catMap.get(id) ?? id;
}

/**
 * Rewrite only the identity fields of a replacement snapshot. Everything else
 * in the snapshot stays byte-for-byte what the import committed.
 */
function remapSnapshot(
  snapshot: DatasetSnapshot,
  acctMap: Map<string, string>,
  catMap: Map<string, string>
): DatasetSnapshot {
  return {
    ...snapshot,
    accounts: snapshot.accounts.map((account) => {
      const id = acctMap.get(account.id);
      return id ? { ...account, id } : account;
    }),
    categories: snapshot.categories.map((category) => {
      const id = catMap.get(category.id);
      return id ? { ...category, id } : category;
    }),
    cashDenominations: snapshot.cashDenominations.map((record) => ({
      ...record,
      accountId: remapAccountRef(record.accountId ?? null, acctMap),
    })),
    transactions: snapshot.transactions.map((transaction) => ({
      ...transaction,
      fromAccount: remapAccountRef(transaction.fromAccount, acctMap),
      toAccount: remapAccountRef(transaction.toAccount, acctMap),
      ...(transaction.categoryId !== undefined
        ? { categoryId: remapCategoryRef(transaction.categoryId, catMap) ?? null }
        : {}),
      ...(transaction.feeCategoryId !== undefined
        ? { feeCategoryId: remapCategoryRef(transaction.feeCategoryId, catMap) ?? null }
        : {}),
    })),
    ...(snapshot.budgetTargets !== undefined
      ? {
          budgetTargets: snapshot.budgetTargets.map((target) => ({
            ...target,
            ...(target.categoryId !== undefined
              ? { categoryId: remapCategoryRef(target.categoryId, catMap) ?? null }
              : {}),
          })),
        }
      : {}),
  };
}

// Bumped from `uuid_migration_done`: installations that ran the earlier
// migration still run this corrected one once, then this key suppresses scans.
const UUID_MIGRATION_DONE_KEY = 'uuid_migration_v2_done';

/**
 * One-shot migration: find all accounts and categories whose IDs are not
 * valid UUIDs (e.g. from an old CSV import that used slugId()), generate
 * new UUIDs for them, and rewrite every persisted reference in the same
 * readwrite transaction:
 *
 *   - accounts store (old key removed, new key written)
 *   - categories store (old key removed, new key written)
 *   - transactions store (fromAccount / toAccount)
 *   - balanceSnapshots store (id / accountId, one snapshot per account)
 *   - sync queue (recordId + payload id / accountId / account refs)
 *   - datasetMarkers snapshots (account IDs, category IDs, transaction refs)
 *
 * Deleting the old primary key before the new one is written is required:
 * `accounts.name` is a unique index, so leaving the old record behind makes
 * the insert fail with a ConstraintError.
 *
 * The completion flag is written only after the transaction commits. A failed
 * transaction rolls back every store, so a retry starts from a clean state.
 *
 * The flag is versioned: `uuid_migration_v2_done` guards this corrected
 * migration. The earlier `uuid_migration_done` key is deliberately ignored,
 * so an installation that ran the first migration still runs this one once
 * instead of trusting a marker from code that left snapshot references stale.
 */
export async function ensureUuids(): Promise<void> {
  // ponytail: one-shot guard for this migration version — skip once it committed
  try {
    if (localStorage.getItem(UUID_MIGRATION_DONE_KEY)) return;
  } catch { /* localStorage unavailable */ }

  const db = await getDB();
  const [existingAccounts, existingCategories] = await Promise.all([
    db.getAll(STORES.ACCOUNTS),
    db.getAll(STORES.CATEGORIES),
  ]);

  // Cheap pre-check so an already-migrated database does not open a six-store
  // readwrite transaction on every sync cycle.
  if (
    !existingAccounts.some((account) => !isUuid(account.id)) &&
    !existingCategories.some((category) => !isUuid(category.id))
  ) {
    return;
  }

  const tx = db.transaction(
    [
      STORES.ACCOUNTS,
      STORES.CATEGORIES,
      STORES.TRANSACTIONS,
      STORES.BUDGET_TARGETS,
      STORES.BALANCE_SNAPSHOTS,
      STORES.CASH_DENOMINATIONS,
      STORES.PAYOUT_PLANS,
      STORES.INSTALLMENT_BILLS,
      STORES.TRANSACTION_TEMPLATES,
      STORES.OCCURRENCE_RESOLUTIONS,
      STORES.SYNC_QUEUE,
      STORES.DATASET_MARKERS,
    ],
    'readwrite'
  );

  // Observe the abort from the start so a failed write never surfaces as an
  // unhandled rejection; the caller still receives the write error.
  const settlement = tx.done.catch(() => undefined);

  try {
    const acctStore = tx.objectStore(STORES.ACCOUNTS);
    const catStore = tx.objectStore(STORES.CATEGORIES);

    const accounts = await acctStore.getAll();
    const categories = await catStore.getAll();

    const acctMap = new Map<string, string>(); // old slug → new UUID
    for (const account of accounts) {
      if (!isUuid(account.id)) acctMap.set(account.id, crypto.randomUUID());
    }
    const catMap = new Map<string, string>(); // old slug → new UUID
    for (const category of categories) {
      if (!isUuid(category.id)) catMap.set(category.id, crypto.randomUUID());
    }
    const remapOccurrenceKey = (key: string): string => {
      const match = /^liability-cycle:([^:]+):(.+)$/.exec(key);
      if (!match) return key;
      const mapped = acctMap.get(match[1]);
      return mapped ? `liability-cycle:${mapped}:${match[2]}` : key;
    };

    if (acctMap.size === 0 && catMap.size === 0) {
      await tx.done;
      return;
    }

    for (const account of accounts) {
      const id = acctMap.get(account.id);
      if (!id) continue;
      await acctStore.delete(account.id);
      await acctStore.put({ ...account, id });
    }

    for (const category of categories) {
      const id = catMap.get(category.id);
      if (!id) continue;
      await catStore.delete(category.id);
      await catStore.put({ ...category, id });
    }

    const txStore = tx.objectStore(STORES.TRANSACTIONS);
    for (const transaction of await txStore.getAll()) {
      const fromAccount = remapAccountRef(transaction.fromAccount, acctMap);
      const toAccount = remapAccountRef(transaction.toAccount, acctMap);
      const categoryId = remapCategoryRef(transaction.categoryId, catMap);
      const feeCategoryId = remapCategoryRef(transaction.feeCategoryId, catMap);
      if (
        fromAccount !== transaction.fromAccount ||
        toAccount !== transaction.toAccount ||
        categoryId !== transaction.categoryId ||
        feeCategoryId !== transaction.feeCategoryId
      ) {
        await txStore.put({
          ...transaction,
          fromAccount,
          toAccount,
          categoryId: categoryId ?? null,
          feeCategoryId: feeCategoryId ?? null,
        });
      }
    }

    const budgetStore = tx.objectStore(STORES.BUDGET_TARGETS);
    for (const target of await budgetStore.getAll()) {
      const categoryId = remapCategoryRef(target.categoryId, catMap);
      if (categoryId !== target.categoryId) {
        await budgetStore.put({
          ...target,
          categoryId: categoryId ?? null,
        });
      }
    }

    const snapshotStore = tx.objectStore(STORES.BALANCE_SNAPSHOTS);
    for (const snapshot of await snapshotStore.getAll()) {
      const accountId = acctMap.get(snapshot.accountId) ?? acctMap.get(snapshot.id);
      if (!accountId) continue;
      await snapshotStore.delete(snapshot.id);
      if (snapshot.accountId !== snapshot.id) await snapshotStore.delete(snapshot.accountId);
      await snapshotStore.put({ ...snapshot, id: accountId, accountId });
    }

    const billStore = tx.objectStore(STORES.INSTALLMENT_BILLS);
    for (const bill of await billStore.getAll()) {
      const accountId = acctMap.get(bill.accountId);
      if (accountId) await billStore.put({ ...bill, accountId });
    }

    const cashDenominationStore = tx.objectStore(STORES.CASH_DENOMINATIONS);
    for (const record of await cashDenominationStore.getAll()) {
      const accountId =
        typeof record.accountId === 'string'
          ? (acctMap.get(record.accountId) ?? record.accountId)
          : null;
      if (accountId !== record.accountId) {
        await cashDenominationStore.put({ ...record, accountId });
      }
    }

    const planStore = tx.objectStore(STORES.PAYOUT_PLANS);
    for (const plan of await planStore.getAll()) {
      let changed = false;
      const remapOptional = (
        value: string | null | undefined,
      ): string | null | undefined => {
        if (value === undefined || value === null || value === '') return value;
        const mapped = acctMap.get(value);
        if (!mapped) return value;
        changed = true;
        return mapped;
      };

      const allocations = plan.allocations.map(
        (item: PayoutPlan['allocations'][number]) => {
          const accountId = remapOptional(item.accountId) ?? null;
          const linkedInstallmentAccountId =
            item.linkedInstallmentAccountId === undefined
              ? undefined
              : (remapOptional(item.linkedInstallmentAccountId) ?? null);
          return {
            ...item,
            accountId,
            ...(item.linkedInstallmentAccountId !== undefined
              ? { linkedInstallmentAccountId }
              : {}),
          };
        },
      );
      const savingsSplits = plan.savingsSplits.map(
        (split: PayoutPlan['savingsSplits'][number]) => ({
          ...split,
          accountId: remapOptional(split.accountId) ?? null,
        }),
      );
      const transferChecklistAccountId = remapOptional(plan.transferChecklistAccountId);

      if (changed) {
        await planStore.put({
          ...plan,
          allocations,
          savingsSplits,
          ...(plan.transferChecklistAccountId !== undefined
            ? { transferChecklistAccountId: transferChecklistAccountId ?? null }
            : {}),
        });
      }
    }

    const templateStore = tx.objectStore(STORES.TRANSACTION_TEMPLATES);
    for (const template of await templateStore.getAll()) {
      const fromAccount = remapAccountRef(template.fromAccount, acctMap);
      const toAccount = remapAccountRef(template.toAccount, acctMap);
      const categoryId = remapCategoryRef(template.categoryId, catMap) ?? null;
      const feeCategoryId = remapCategoryRef(template.feeCategoryId, catMap) ?? null;
      if (
        fromAccount !== template.fromAccount ||
        toAccount !== template.toAccount ||
        categoryId !== template.categoryId ||
        feeCategoryId !== template.feeCategoryId
      ) {
        await templateStore.put({
          ...template,
          fromAccount,
          toAccount,
          categoryId,
          feeCategoryId,
        });
      }
    }

    const occurrenceStore = tx.objectStore(STORES.OCCURRENCE_RESOLUTIONS);
    for (const resolution of await occurrenceStore.getAll()) {
      const sourceId = acctMap.get(resolution.sourceId) ?? resolution.sourceId;
      const occurrenceKey = remapOccurrenceKey(resolution.occurrenceKey);
      if (sourceId !== resolution.sourceId || occurrenceKey !== resolution.occurrenceKey) {
        await occurrenceStore.put({ ...resolution, sourceId, occurrenceKey });
      }
    }

    const queueStore = tx.objectStore(STORES.SYNC_QUEUE);
    for (const entry of await queueStore.getAll()) {
      let changed = false;
      const remapped = { ...entry };

      if (acctMap.has(remapped.recordId)) {
        remapped.recordId = acctMap.get(remapped.recordId)!;
        changed = true;
      } else if (catMap.has(remapped.recordId)) {
        remapped.recordId = catMap.get(remapped.recordId)!;
        changed = true;
      }

      if (remapped.payload) {
        const p = remapped.payload as Record<string, unknown>;
        if (typeof p.id === 'string') {
          if (acctMap.has(p.id)) { p.id = acctMap.get(p.id)!; changed = true; }
          else if (catMap.has(p.id)) { p.id = catMap.get(p.id)!; changed = true; }
        }
        if (typeof p.accountId === 'string' && acctMap.has(p.accountId)) {
          p.accountId = acctMap.get(p.accountId)!;
          changed = true;
        }
        if (typeof p.fromAccount === 'string') {
          const fromAccount = remapAccountRef(p.fromAccount, acctMap);
          if (fromAccount !== p.fromAccount) { p.fromAccount = fromAccount; changed = true; }
        }
        if (typeof p.toAccount === 'string') {
          const toAccount = remapAccountRef(p.toAccount, acctMap);
          if (toAccount !== p.toAccount) { p.toAccount = toAccount; changed = true; }
        }
        if (typeof p.categoryId === 'string' && catMap.has(p.categoryId)) {
          p.categoryId = catMap.get(p.categoryId)!;
          changed = true;
        }
        if (typeof p.feeCategoryId === 'string' && catMap.has(p.feeCategoryId)) {
          p.feeCategoryId = catMap.get(p.feeCategoryId)!;
          changed = true;
        }
        if (typeof p.sourceId === 'string' && acctMap.has(p.sourceId)) {
          p.sourceId = acctMap.get(p.sourceId)!;
          changed = true;
        }
        if (typeof p.occurrenceKey === 'string') {
          const nextKey = remapOccurrenceKey(p.occurrenceKey);
          if (nextKey !== p.occurrenceKey) {
            p.occurrenceKey = nextKey;
            changed = true;
          }
        }
        if (
          typeof p.transferChecklistAccountId === 'string' &&
          acctMap.has(p.transferChecklistAccountId)
        ) {
          p.transferChecklistAccountId = acctMap.get(p.transferChecklistAccountId)!;
          changed = true;
        }
        if (Array.isArray(p.allocations)) {
          for (const raw of p.allocations) {
            if (!raw || typeof raw !== 'object') continue;
            const item = raw as Record<string, unknown>;
            if (typeof item.accountId === 'string' && acctMap.has(item.accountId)) {
              item.accountId = acctMap.get(item.accountId)!;
              changed = true;
            }
            if (
              typeof item.linkedInstallmentAccountId === 'string' &&
              acctMap.has(item.linkedInstallmentAccountId)
            ) {
              item.linkedInstallmentAccountId = acctMap.get(item.linkedInstallmentAccountId)!;
              changed = true;
            }
          }
        }
        if (Array.isArray(p.savingsSplits)) {
          for (const raw of p.savingsSplits) {
            if (!raw || typeof raw !== 'object') continue;
            const split = raw as Record<string, unknown>;
            if (typeof split.accountId === 'string' && acctMap.has(split.accountId)) {
              split.accountId = acctMap.get(split.accountId)!;
              changed = true;
            }
          }
        }
      }

      if (changed) await queueStore.put(remapped);
    }

    const markerStore = tx.objectStore(STORES.DATASET_MARKERS);
    for (const marker of await markerStore.getAll()) {
      if (!marker.snapshot) continue;
      await markerStore.put({
        ...marker,
        snapshot: remapSnapshot(marker.snapshot, acctMap, catMap),
      });
    }

    await tx.done;
  } catch (error) {
    await settlement;
    throw error;
  }

  try { localStorage.setItem(UUID_MIGRATION_DONE_KEY, '1'); } catch { /* ignore */ }
}

/**
 * Re-enqueue every record from every data store into the sync queue.
 * Use this after deploying the monotonic-counter fix to recover entries
 * that were silently dropped after 5 retries due to the FK-ordering bug.
 *
 * Clears the queue first, then enqueues in dependency order:
 * accounts → categories → cash denominations → payouts → budget targets → transactions.
 */
export async function resyncAll(): Promise<{ enqueued: number; skipped: number }> {
  const db = await getDB();

  // Existing work is never discarded. Paused entries, conflicts and delete
  // operations carry payloads a rebuild from local rows cannot reproduce.
  const queued = new Set(
    (await db.getAll(STORES.SYNC_QUEUE)).map((entry) => `${entry.storeName}:${entry.recordId}`),
  );

  // Iterate the shared dependency order so every one of the 14 financial
  // stores is covered and parents come before the records that reference them.
  const ordered: Array<[string, Array<{ id: string }>]> = [];
  for (const storeName of REENQUEUE_ORDER) {
    ordered.push([storeName, await db.getAll(storeName)]);
  }

  let enqueued = 0;
  let skipped = 0;
  for (const [storeName, records] of ordered) {
    for (const record of records) {
      const key = `${storeName}:${record.id}`;
      if (queued.has(key)) {
        skipped += 1;
        continue;
      }
      await enqueueSyncEntry(storeName, record.id, 'create', record);
      queued.add(key);
      enqueued += 1;
    }
  }
  return { enqueued, skipped };
}

// ============================================================
// Sync deletion archive recovery
// ============================================================

function snapshotBelongsToUser(
  snapshot: SyncDeletionSnapshot,
  userId: string,
  ownerMarker: string | null = readOwnerMarker(),
): boolean {
  return (
    snapshot.ownerId === userId ||
    (snapshot.ownerId == null && ownerMarker === userId)
  );
}

/** Linked pre-delete snapshot for an acknowledged or blocked delete entry. */
export async function getLocalDeleteSnapshotByQueueId(
  queueEntryId: string,
): Promise<SyncDeletionSnapshot | null> {
  const db = await getDB();
  const snapshots = await db.getAll(STORES.SYNC_DELETIONS);
  return (
    snapshots.find(
      (snapshot) =>
        snapshot.reason === 'local-delete' &&
        snapshot.queueEntryId === queueEntryId,
    ) ?? null
  );
}

/**
 * Recoverable archive entries written by pulls (`remote-tombstone` or
 * `stale-dataset-generation`), scoped to the verified cache owner.
 */
export async function getRecoverableSyncDeletions(
  userId: string,
): Promise<SyncDeletionSnapshot[]> {
  const db = await getDB();
  const marker = readOwnerMarker();
  const snapshots = await db.getAll(STORES.SYNC_DELETIONS);
  return snapshots
    .filter(
      (snapshot) =>
        (snapshot.reason === 'remote-tombstone' ||
          snapshot.reason === 'stale-dataset-generation') &&
        snapshotBelongsToUser(snapshot, userId, marker),
    )
    .sort((a, b) => b.deletedAt - a.deletedAt);
}

/** Remove one archived snapshot after explicit user confirmation. */
export async function dismissSyncDeletionSnapshot(
  snapshotId: string,
  userId: string,
): Promise<boolean> {
  const db = await getDB();
  const tx = db.transaction(STORES.SYNC_DELETIONS, 'readwrite');
  const store = tx.objectStore(STORES.SYNC_DELETIONS);
  const snapshot = await store.get(snapshotId);
  if (!snapshot || !snapshotBelongsToUser(snapshot, userId)) {
    await tx.done;
    return false;
  }
  await store.delete(snapshotId);
  await tx.done;
  return true;
}

/**
 * Re-add an archived record as a fresh local copy under a new identity, then
 * queue its create. Never runs without a verified scope and parent checks.
 */
export async function restoreDeletedSnapshotAsNewCopy(
  snapshotId: string,
  userId: string,
): Promise<{ storeName: string; newRecordId: string }> {
  const db = await getDB();
  const initial = await db.get(STORES.SYNC_DELETIONS, snapshotId);
  if (!initial || !snapshotBelongsToUser(initial, userId)) {
    throw new Error('Archived item not found.');
  }
  if (
    initial.reason !== 'remote-tombstone' &&
    initial.reason !== 'stale-dataset-generation' &&
    initial.reason !== 'local-delete'
  ) {
    throw new Error('Archived item cannot be restored.');
  }
  const payload = initial.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Archived item has no restorable record.');
  }

  const storeName = initial.storeName;
  const record = payload as Record<string, unknown>;
  let newRecordId = generateId();

  if (storeName === STORES.BALANCE_SNAPSHOTS) {
    // Restore as a fresh UUID copy (a server tombstone may still own the old
    // accountId PK). The record keeps the parent accountId relation; restore
    // only while that account exists and no snapshot already targets it.
    const accountId =
      typeof record.accountId === 'string' && record.accountId
        ? record.accountId
        : initial.recordId;
    newRecordId = generateId();
    const tx = db.transaction(
      [
        STORES.ACCOUNTS,
        STORES.BALANCE_SNAPSHOTS,
        STORES.SYNC_QUEUE,
        STORES.SYNC_DELETIONS,
      ],
      'readwrite',
    );
    const snapshot = await tx.objectStore(STORES.SYNC_DELETIONS).get(snapshotId);
    if (!snapshot || !snapshotBelongsToUser(snapshot, userId)) {
      await tx.done;
      throw new Error('Archived item not found.');
    }
    const parent = await tx.objectStore(STORES.ACCOUNTS).get(accountId);
    if (!parent) {
      await tx.done;
      throw new Error('The account for this balance snapshot no longer exists.');
    }
    const existing = await tx.objectStore(STORES.BALANCE_SNAPSHOTS).getAll();
    if (
      existing.some(
        (item) => item.id === accountId || item.accountId === accountId,
      )
    ) {
      await tx.done;
      throw new Error('A balance snapshot already exists for this account.');
    }
    const now = Date.now();
    const restored = {
      ...record,
      id: newRecordId,
      accountId,
      updatedAt: now,
      createdAt: typeof record.createdAt === 'number' ? record.createdAt : now,
    };
    await tx.objectStore(STORES.BALANCE_SNAPSHOTS).put(restored as never);
    enqueueSyncEntryInTx(
      tx.objectStore(STORES.SYNC_QUEUE),
      STORES.BALANCE_SNAPSHOTS,
      newRecordId,
      'create',
      restored,
      userId,
    );
    await tx.objectStore(STORES.SYNC_DELETIONS).delete(snapshotId);
    await tx.done;
    return { storeName, newRecordId };
  }

  if (
    storeName === STORES.STOCK_TRANSACTIONS ||
    storeName === STORES.DIVIDENDS
  ) {
    const stockId =
      typeof record.stockId === 'string' ? record.stockId : '';
    const tx = db.transaction(
      [
        STORES.STOCKS,
        storeName,
        STORES.SYNC_QUEUE,
        STORES.SYNC_DELETIONS,
      ],
      'readwrite',
    );
    const snapshot = await tx.objectStore(STORES.SYNC_DELETIONS).get(snapshotId);
    if (!snapshot || !snapshotBelongsToUser(snapshot, userId)) {
      await tx.done;
      throw new Error('Archived item not found.');
    }
    const parent = stockId
      ? await tx.objectStore(STORES.STOCKS).get(stockId)
      : undefined;
    if (!parent) {
      await tx.done;
      throw new Error('The stock for this archived item no longer exists.');
    }
    const now = Date.now();
    const restored = {
      ...record,
      id: newRecordId,
      updatedAt: now,
      createdAt: typeof record.createdAt === 'number' ? record.createdAt : now,
    };
    await tx.objectStore(storeName).put(restored as never);
    enqueueSyncEntryInTx(
      tx.objectStore(STORES.SYNC_QUEUE),
      storeName,
      newRecordId,
      'create',
      restored,
      userId,
    );
    await tx.objectStore(STORES.SYNC_DELETIONS).delete(snapshotId);
    await tx.done;
    return { storeName, newRecordId };
  }

  const tx = db.transaction(
    [storeName, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite',
  );
  const snapshot = await tx.objectStore(STORES.SYNC_DELETIONS).get(snapshotId);
  if (!snapshot || !snapshotBelongsToUser(snapshot, userId)) {
    await tx.done;
    throw new Error('Archived item not found.');
  }
  const now = Date.now();
  const restored = {
    ...record,
    id: newRecordId,
    updatedAt: now,
    createdAt: typeof record.createdAt === 'number' ? record.createdAt : now,
  };
  await tx.objectStore(storeName).put(restored as never);
  enqueueSyncEntryInTx(
    tx.objectStore(STORES.SYNC_QUEUE),
    storeName,
    newRecordId,
    'create',
    restored,
    userId,
  );
  await tx.objectStore(STORES.SYNC_DELETIONS).delete(snapshotId);
  await tx.done;
  return { storeName, newRecordId };
}

// ============================================================
// CSV Import
// ============================================================

/**
 * Parse a CSV string and replace the six managed stores in one IndexedDB
 * transaction. The same transaction writes the durable replacement marker
 * holding the immutable snapshot and clears stale managed sync entries.
 *
 * Accounts whose names match exactly one existing account keep that ID so
 * transaction references survive the replacement. An authenticated import also
 * drops any obsolete local-only marker in the same transaction, so a stale
 * local snapshot cannot be adopted by a later account.
 */
export async function importFromCsv(
  csvText: string,
  userId: string = LOCAL_DATASET_OWNER
): Promise<ParsedCsv> {
  const parsed = parseCsv(csvText);

  const db = await getDB();
  const tx = db.transaction(
    [...MANAGED_STORES, STORES.SYNC_QUEUE, STORES.DATASET_MARKERS],
    'readwrite'
  );

  const acctStore = tx.objectStore(STORES.ACCOUNTS);
  const catStore = tx.objectStore(STORES.CATEGORIES);
  const txStore = tx.objectStore(STORES.TRANSACTIONS);
  const markerStore = tx.objectStore(STORES.DATASET_MARKERS);

  // A failed write aborts the transaction. Observe its rejection from the
  // start so the AbortError never surfaces unhandled; the caller gets the
  // write error that caused the abort.
  const settlement = tx.done.catch(() => undefined);

  try {
    const existingAccounts = await acctStore.getAll();
    const existingCategories = await catStore.getAll();
    const withRetainedAccounts = retainExistingAccountIds(parsed, existingAccounts);
    const retained = retainExistingCategoryIds(
      withRetainedAccounts,
      existingCategories
    );

    await acctStore.clear();
    await catStore.clear();
    await txStore.clear();
    await tx.objectStore(STORES.CASH_DENOMINATIONS).clear();
    await tx.objectStore(STORES.PAYOUTS).clear();
    await tx.objectStore(STORES.BUDGET_TARGETS).clear();

    const now = Date.now();

    const addedTransactions: Transaction[] = retained.transactions.map((t) => ({
      ...t,
      id: generateId(),
      createdAt: now,
      updatedAt: now,
    }));

    for (const account of retained.accounts) {
      await acctStore.add(account);
    }
    for (const category of retained.categories) {
      await catStore.add(category);
    }
    for (const transaction of addedTransactions) {
      await txStore.add(transaction);
    }

    const previous = (await markerStore.get(userId)) ?? null;
    const marker: DatasetReplacementMarker = {
      userId,
      generation: nextDatasetGeneration(previous),
      snapshotId: generateId(),
      status: 'pending',
      snapshot: {
        accounts: retained.accounts,
        categories: retained.categories,
        transactions: addedTransactions,
        cashDenominations: [],
        payouts: [],
        budgetTargets: [],
      },
      remoteGeneration: null,
      attempts: 0,
      lastError: null,
      updatedAt: now,
    };
    await markerStore.put(marker);
    if (userId !== LOCAL_DATASET_OWNER) {
      await markerStore.delete(LOCAL_DATASET_OWNER);
    }

    const syncStore = tx.objectStore(STORES.SYNC_QUEUE);
    let syncCursor = await syncStore.index('byTimestamp').openCursor();
    while (syncCursor) {
      if (isManagedStore(syncCursor.value.storeName)) {
        await syncCursor.delete();
      }
      syncCursor = await syncCursor.continue();
    }

    await tx.done;

    setActiveDatasetGeneration(marker.generation);
    requestSync();
    return retained;
  } catch (error) {
    // Wait for the abort to finish rolling back every store, then rethrow the
    // failure that triggered it.
    await settlement;
    throw error;
  }
}

/**
 * Read the durable replacement marker for a user. The marker survives reloads
 * and failed cloud attempts.
 */
export async function getDatasetReplacementMarker(
  userId: string
): Promise<DatasetReplacementMarker | null> {
  const db = await getDB();
  return (await db.get(STORES.DATASET_MARKERS, userId)) ?? null;
}

export async function putDatasetReplacementMarker(
  marker: DatasetReplacementMarker
): Promise<void> {
  const db = await getDB();
  await db.put(STORES.DATASET_MARKERS, marker);
}

/**
 * Rebuild a conflict snapshot from the current local managed stores and clear
 * the managed queue entries it represents in the same transaction. The marker
 * is re-read and validated inside that transaction, and the next generation is
 * derived from it there, so a concurrent import or reconciliation is never
 * overwritten with stale data. Returns the prepared pending marker, or null
 * when the current marker is no longer a conflict.
 */
export async function prepareConflictReplacement(
  userId: string
): Promise<DatasetReplacementMarker | null> {
  const db = await getDB();
  const tx = db.transaction(
    [...MANAGED_STORES, STORES.SYNC_QUEUE, STORES.DATASET_MARKERS],
    'readwrite'
  );
  const markerStore = tx.objectStore(STORES.DATASET_MARKERS);
  const current = await markerStore.get(userId);
  if (!current || current.status !== 'conflict') {
    await tx.done;
    return null;
  }

  const [accounts, categories, transactions, cashDenominations, payouts, budgetTargets] =
    await Promise.all([
      tx.objectStore(STORES.ACCOUNTS).getAll(),
      tx.objectStore(STORES.CATEGORIES).getAll(),
      tx.objectStore(STORES.TRANSACTIONS).getAll(),
      tx.objectStore(STORES.CASH_DENOMINATIONS).getAll(),
      tx.objectStore(STORES.PAYOUTS).getAll(),
      tx.objectStore(STORES.BUDGET_TARGETS).getAll(),
    ]);

  const syncStore = tx.objectStore(STORES.SYNC_QUEUE);
  let cursor = await syncStore.index('byTimestamp').openCursor();
  while (cursor) {
    if (isManagedStore(cursor.value.storeName)) {
      await cursor.delete();
    }
    cursor = await cursor.continue();
  }

  const generation = nextDatasetGeneration(current);
  const marker: DatasetReplacementMarker = {
    ...current,
    generation,
    status: 'pending',
    snapshot: {
      accounts,
      categories,
      transactions,
      cashDenominations,
      payouts,
      budgetTargets,
    },
    snapshotId: generateId(),
    remoteGeneration: null,
    attempts: 0,
    lastError: null,
    updatedAt: Date.now(),
  };
  await markerStore.put(marker);
  await tx.done;

  setActiveDatasetGeneration(generation);
  return marker;
}

// ============================================================
// Orphan review
// ============================================================

export async function getOrphanAccountGroups(): Promise<MissingAccountGroup[]> {
  const db = await getDB();
  const [transactions, accounts] = await Promise.all([
    db.getAll(STORES.TRANSACTIONS),
    db.getAll(STORES.ACCOUNTS),
  ]);
  return groupTransactionsByMissingAccount(transactions, accounts);
}

/**
 * Point every reference to `sourceAccountId` at an existing user-selected
 * account. Only matching from/to references change; no transaction is deleted.
 */
export async function relinkOrphanedAccountRefs(
  sourceAccountId: string,
  targetAccountId: string,
  expectedTransactionIds: string[]
): Promise<number> {
  if (sourceAccountId === targetAccountId) {
    throw new Error('Choose an account that is different from the missing one.');
  }

  const db = await getDB();
  const tx = db.transaction(
    [STORES.TRANSACTIONS, STORES.ACCOUNTS, STORES.SYNC_QUEUE],
    'readwrite'
  );
  const txStore = tx.objectStore(STORES.TRANSACTIONS);
  const syncStore = tx.objectStore(STORES.SYNC_QUEUE);

  const abort = async (message: string): Promise<never> => {
    tx.abort();
    await tx.done.catch(() => {});
    throw new Error(message);
  };

  if (!(await tx.objectStore(STORES.ACCOUNTS).get(targetAccountId))) {
    return abort('Target account not found.');
  }

  const transactions = await txStore.getAll();
  const affectedIds = affectedTransactionIds(transactions, sourceAccountId).sort();
  const reviewedIds = [...new Set(expectedTransactionIds)].sort();
  if (
    affectedIds.length !== reviewedIds.length ||
    affectedIds.some((id, index) => id !== reviewedIds[index])
  ) {
    return abort(
      'The missing-account transactions changed. Review the updated list and try again.'
    );
  }

  const selfTransfers = findSelfTransferConflicts(
    transactions,
    sourceAccountId,
    targetAccountId
  );
  if (selfTransfers.length > 0) {
    return abort(
      `${selfTransfers.length} transfer${selfTransfers.length === 1 ? '' : 's'} would use the same account on both sides. Edit ${selfTransfers.length === 1 ? 'that transaction' : 'those transactions'} individually.`
    );
  }

  const updatedAt = Date.now();
  const { updated, count } = relinkTransactionReferences(
    transactions,
    sourceAccountId,
    targetAccountId,
    updatedAt
  );

  for (const record of updated) {
    await txStore.put(record);
    enqueueSyncEntryInTx(syncStore, STORES.TRANSACTIONS, record.id, 'update', record);
  }

  await tx.done;

  if (count > 0) requestSync();
  return count;
}

// ── Auto-backup ───────────────────────────────────────────────

const AUTO_BACKUP_DATA_KEY = 'auto-backup-data';
const AUTO_BACKUP_TIME_KEY = 'auto-backup-time';
const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Export all data and save to localStorage as an auto-backup.
 * Only runs if the last backup was more than 24 hours ago.
 * Returns true if a backup was saved, false if skipped.
 * Silently catches all errors — never throws.
 */
export async function saveAutoBackup(): Promise<boolean> {
  try {
    const lastTime = localStorage.getItem(AUTO_BACKUP_TIME_KEY);
    if (lastTime) {
      const elapsed = Date.now() - new Date(lastTime).getTime();
      if (elapsed < AUTO_BACKUP_INTERVAL_MS) return false;
    }
    const backup = await exportAllData();
    localStorage.setItem(AUTO_BACKUP_DATA_KEY, JSON.stringify(backup));
    localStorage.setItem(AUTO_BACKUP_TIME_KEY, backup.exportedAt);
    return true;
  } catch {
    // localStorage full, quota exceeded, or IndexedDB error — never throw
    return false;
  }
}

/**
 * Read the auto-backup from localStorage.
 * Returns `{ backup, timestamp }` or `null` if none exists or data is corrupt.
 */
export function getAutoBackup(): { backup: BackupData; timestamp: string } | null {
  try {
    const data = localStorage.getItem(AUTO_BACKUP_DATA_KEY);
    const timestamp = localStorage.getItem(AUTO_BACKUP_TIME_KEY);
    if (!data || !timestamp) return null;
    const backup = JSON.parse(data) as BackupData;
    if (!backup.version || !backup.data) return null;
    return { backup, timestamp };
  } catch {
    return null;
  }
}
