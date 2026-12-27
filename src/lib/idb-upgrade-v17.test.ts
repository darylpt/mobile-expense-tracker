// ============================================================
// idb-upgrade-v17.test.ts — v16 → v17 upgrade migration
//
// Seeds a real fake-indexeddb database at version 16 with accounts, regular
// expenses, income, transfers, and legacy expense rows that carry a
// toAccount (savings/investment transfers). Opens the DB via getDB() at v17
// and asserts:
//   - Every account receives canonical default typed metadata without losing
//     id, name, startingBalance, sortOrder, createdAt, or updatedAt.
//   - Legacy expense+toAccount rows become type='transaction' with preserved
//     amount, date, category, fromAccount, toAccount, description, createdAt,
//     and bumped updatedAt.
//   - SAVINGS_MIGRATION_NOTICE_KEY is recorded in localStorage with the count.
//   - Regular expenses, incomes, and existing transfers are completely untouched.
// ============================================================

import 'fake-indexeddb/auto';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (val: unknown) => JSON.parse(JSON.stringify(val));
}

import { openDB, deleteDB } from 'idb';
import {
  DB_NAME,
  DB_VERSION,
  LAST_USER_STORAGE_KEY,
  SAVINGS_MIGRATION_NOTICE_KEY,
  STORES,
} from './constants';

const OLD_VERSION = 16;

/** v18->v19 backfilled semantic defaults (no matching categories seeded). */
const PHASE3_DEFAULTS = {
  entryKind: 'standard',
  feeAmount: 0,
  feeCategory: null,
  categoryId: null,
  feeCategoryId: null,
};

async function seedV16Database(
  accounts: Record<string, unknown>[],
  transactions: Record<string, unknown>[],
  markers: Record<string, unknown>[] = []
): Promise<void> {
  const older = await openDB(DB_NAME, OLD_VERSION, {
    upgrade(db) {
      const txStore = db.createObjectStore(STORES.TRANSACTIONS, { keyPath: 'id' });
      txStore.createIndex('date', 'date', { unique: false });
      txStore.createIndex('type', 'type', { unique: false });
      txStore.createIndex('category', 'category', { unique: false });
      txStore.createIndex('account', 'account', { unique: false });
      txStore.createIndex('fromAccount', 'fromAccount', { unique: false });
      txStore.createIndex('toAccount', 'toAccount', { unique: false });

      const acctStore = db.createObjectStore(STORES.ACCOUNTS, { keyPath: 'id' });
      acctStore.createIndex('name', 'name', { unique: true });

      const catStore = db.createObjectStore(STORES.CATEGORIES, { keyPath: 'id' });
      catStore.createIndex('name', 'name', { unique: false });
      catStore.createIndex('type', 'type', { unique: false });

      db.createObjectStore(STORES.CASH_DENOMINATIONS, { keyPath: 'id' }).createIndex('date', 'date', { unique: false });
      db.createObjectStore(STORES.PAYOUTS, { keyPath: 'id' }).createIndex('date', 'date', { unique: false });
      const btStore = db.createObjectStore(STORES.BUDGET_TARGETS, { keyPath: 'id' });
      btStore.createIndex('category', 'category', { unique: false });
      btStore.createIndex('month', 'month', { unique: false });
      db.createObjectStore(STORES.SYNC_QUEUE, { keyPath: 'id' }).createIndex('byTimestamp', 'timestamp', { unique: false });
      db.createObjectStore(STORES.SYNC_DELETIONS, { keyPath: 'id' }).createIndex('storeName', 'storeName', { unique: false });
      db.createObjectStore(STORES.SYNC_META, { keyPath: 'id' }).createIndex('storeName', 'storeName', { unique: false });
      db.createObjectStore(STORES.DATASET_MARKERS, { keyPath: 'userId' });
      db.createObjectStore(STORES.STOCKS, { keyPath: 'id' }).createIndex('ticker', 'ticker', { unique: true });
      const stStore = db.createObjectStore(STORES.STOCK_TRANSACTIONS, { keyPath: 'id' });
      stStore.createIndex('stockId', 'stockId', { unique: false });
      stStore.createIndex('date', 'date', { unique: false });
      stStore.createIndex('type', 'type', { unique: false });
      const divStore = db.createObjectStore(STORES.DIVIDENDS, { keyPath: 'id' });
      divStore.createIndex('stockId', 'stockId', { unique: false });
      divStore.createIndex('exDate', 'exDate', { unique: false });
      divStore.createIndex('payDate', 'payDate', { unique: false });
      divStore.createIndex('type', 'type', { unique: false });
      db.createObjectStore(STORES.BALANCE_SNAPSHOTS, { keyPath: 'id' }).createIndex('accountId', 'accountId', { unique: false });
    },
  });

  for (const acct of accounts) {
    await older.put(STORES.ACCOUNTS, acct);
  }
  for (const tx of transactions) {
    await older.put(STORES.TRANSACTIONS, tx);
  }
  for (const marker of markers) {
    await older.put(STORES.DATASET_MARKERS, marker);
  }
  older.close();
}

beforeEach(async () => {
  await deleteDB(DB_NAME);
  localStorage.clear();
  jest.resetModules();
});

test('v16 -> v17 backfills account metadata and migrates legacy expense+toAccount rows to transfers', async () => {
  const cashAccount = {
    id: 'acct-cash',
    name: 'Cash',
    startingBalance: 2500.75,
    sortOrder: 0,
    createdAt: 1000,
    updatedAt: 2000,
  };
  const savingsAccount = {
    id: 'acct-savings',
    name: 'Emergency Fund',
    startingBalance: 15000,
    sortOrder: 1000,
    createdAt: 1100,
    updatedAt: 2100,
  };

  const regularExpense = {
    id: 'tx-expense',
    amount: 250,
    date: '2026-06-01',
    type: 'expense',
    category: 'Food',
    fromAccount: 'acct-cash',
    toAccount: null,
    description: 'Lunch',
    createdAt: 3000,
    updatedAt: 3000,
  };
  const expenseEmptyTo = {
    id: 'tx-expense-empty-to',
    amount: 120,
    date: '2026-06-02',
    type: 'expense',
    category: 'Coffee',
    fromAccount: 'acct-cash',
    toAccount: '',
    description: 'Iced latte',
    createdAt: 3100,
    updatedAt: 3100,
  };
  const incomeTx = {
    id: 'tx-income',
    amount: 30000,
    date: '2026-06-01',
    type: 'income',
    category: 'Salary',
    fromAccount: null,
    toAccount: 'acct-cash',
    description: 'Payday',
    createdAt: 3200,
    updatedAt: 3200,
  };
  const existingTransfer = {
    id: 'tx-transfer',
    amount: 1000,
    date: '2026-06-03',
    type: 'transaction',
    category: 'Transfer',
    fromAccount: 'acct-cash',
    toAccount: 'acct-savings',
    description: 'Normal transfer',
    createdAt: 3300,
    updatedAt: 3300,
  };
  const legacySavingsExpense1 = {
    id: 'tx-legacy-savings-1',
    amount: 5000,
    date: '2026-06-04',
    type: 'expense',
    category: 'Savings',
    fromAccount: 'acct-cash',
    toAccount: 'acct-savings',
    description: 'Monthly emergency fund contribution',
    createdAt: 3400,
    updatedAt: 3400,
  };
  const legacySavingsExpense2 = {
    id: 'tx-legacy-savings-2',
    amount: 2000,
    date: '2026-06-05',
    type: 'expense',
    category: 'Investment',
    fromAccount: 'acct-cash',
    toAccount: 'acct-savings',
    description: 'MP2 deposit',
    createdAt: 3500,
    updatedAt: 3500,
  };

  localStorage.setItem(LAST_USER_STORAGE_KEY, 'user-upgrade');
  await seedV16Database(
    [cashAccount, savingsAccount],
    [
      regularExpense,
      expenseEmptyTo,
      incomeTx,
      existingTransfer,
      legacySavingsExpense1,
      legacySavingsExpense2,
    ],
    [
      {
        userId: 'user-upgrade',
        generation: 7,
        snapshotId: 'snapshot-1',
        status: 'applied',
        snapshot: null,
        remoteGeneration: 7,
        attempts: 0,
        lastError: null,
        updatedAt: 1,
      },
    ]
  );

  const { getDB } = await import('./idb');
  const db = await getDB();
  try {
    expect(db.version).toBe(DB_VERSION);
    expect(db.version).toBe(DB_VERSION);

    // Accounts receive canonical defaults while preserving all original fields & timestamps
    expect(await db.get(STORES.ACCOUNTS, 'acct-cash')).toEqual({
      ...cashAccount,
      accountClass: 'asset',
      accountType: 'other',
      includeInSpendableTotal: true,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
      archived: false,
    });
    expect(await db.get(STORES.ACCOUNTS, 'acct-savings')).toEqual({
      ...savingsAccount,
      accountClass: 'asset',
      accountType: 'other',
      includeInSpendableTotal: true,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
      archived: false,
    });

    // Legacy expense+toAccount rows become type='transaction' with updatedAt bumped
    const migrated1 = await db.get(STORES.TRANSACTIONS, 'tx-legacy-savings-1');
    expect(migrated1).toEqual({
      ...legacySavingsExpense1,
      ...PHASE3_DEFAULTS,
      type: 'transaction',
      updatedAt: expect.any(Number),
    });
    expect(migrated1!.updatedAt).toBeGreaterThan(legacySavingsExpense1.updatedAt);

    const migrated2 = await db.get(STORES.TRANSACTIONS, 'tx-legacy-savings-2');
    expect(migrated2).toEqual({
      ...legacySavingsExpense2,
      ...PHASE3_DEFAULTS,
      type: 'transaction',
      updatedAt: expect.any(Number),
    });
    expect(migrated2!.updatedAt).toBeGreaterThan(legacySavingsExpense2.updatedAt);

    // Notice key recorded with exact migrated count
    expect(localStorage.getItem(SAVINGS_MIGRATION_NOTICE_KEY)).toBe('2');

    // Migrated rows enqueue sync-queue updates with owner/generation and full payload
    const queueEntries = await db.getAll(STORES.SYNC_QUEUE);
    expect(queueEntries).toHaveLength(2);
    const byRecordId = new Map(queueEntries.map((entry) => [entry.recordId, entry]));
    expect(byRecordId.has('tx-expense')).toBe(false);
    expect(byRecordId.has('tx-expense-empty-to')).toBe(false);
    expect(byRecordId.has('tx-income')).toBe(false);
    expect(byRecordId.has('tx-transfer')).toBe(false);

    const entry1 = byRecordId.get('tx-legacy-savings-1')!;
    const entry2 = byRecordId.get('tx-legacy-savings-2')!;
    expect(entry1).toMatchObject({
      storeName: STORES.TRANSACTIONS,
      recordId: 'tx-legacy-savings-1',
      operation: 'update',
      retryCount: 0,
      ownerId: 'user-upgrade',
      datasetGeneration: 7,
      state: 'pending',
    });
    expect(entry1.payload).toEqual(migrated1);
    expect(entry2).toMatchObject({
      storeName: STORES.TRANSACTIONS,
      recordId: 'tx-legacy-savings-2',
      operation: 'update',
      retryCount: 0,
      ownerId: 'user-upgrade',
      datasetGeneration: 7,
      state: 'pending',
    });
    expect(entry2.payload).toEqual(migrated2);
    expect(typeof entry1.timestamp).toBe('number');
    expect(typeof entry2.timestamp).toBe('number');
    expect(entry1.timestamp).not.toBe(entry2.timestamp);
    expect(Math.max(entry1.timestamp, entry2.timestamp)).toBeGreaterThan(
      Math.min(entry1.timestamp, entry2.timestamp)
    );

    // Normal expenses, incomes, and existing transfers are untouched
    expect(await db.get(STORES.TRANSACTIONS, 'tx-expense')).toEqual({
      ...regularExpense,
      ...PHASE3_DEFAULTS,
    });
    expect(await db.get(STORES.TRANSACTIONS, 'tx-expense-empty-to')).toEqual({
      ...expenseEmptyTo,
      ...PHASE3_DEFAULTS,
    });
    expect(await db.get(STORES.TRANSACTIONS, 'tx-income')).toEqual({
      ...incomeTx,
      ...PHASE3_DEFAULTS,
    });
    expect(await db.get(STORES.TRANSACTIONS, 'tx-transfer')).toEqual({
      ...existingTransfer,
      ...PHASE3_DEFAULTS,
    });
  } finally {
    db.close();
  }
});

test('v16 -> v17 does not set migration notice when no legacy expense+toAccount rows exist', async () => {
  await seedV16Database(
    [
      {
        id: 'acct-1',
        name: 'Wallet',
        startingBalance: 500,
        sortOrder: 0,
        createdAt: 100,
        updatedAt: 100,
      },
    ],
    [
      {
        id: 'tx-1',
        amount: 50,
        date: '2026-06-01',
        type: 'expense',
        category: 'Food',
        fromAccount: 'acct-1',
        toAccount: null,
        createdAt: 200,
        updatedAt: 200,
      },
    ]
  );

  const { getDB } = await import('./idb');
  const db = await getDB();
  try {
    expect(db.version).toBe(DB_VERSION);
    expect(localStorage.getItem(SAVINGS_MIGRATION_NOTICE_KEY)).toBeNull();
    expect(await db.getAll(STORES.SYNC_QUEUE)).toEqual([]);
  } finally {
    db.close();
  }
});
