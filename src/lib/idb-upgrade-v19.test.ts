// ============================================================
// idb-upgrade-v19.test.ts — v18 → v19 Phase 3 backfill
// ============================================================

import 'fake-indexeddb/auto';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (val: unknown) => JSON.parse(JSON.stringify(val));
}

import { openDB, deleteDB } from 'idb';
import { DB_NAME, DB_VERSION, LAST_USER_STORAGE_KEY, STORES } from './constants';
import type { BudgetTarget, Category, Transaction } from '@/types';
import type { SyncQueueEntry } from './idb';

const OLD_VERSION = 18;

const CAT_FOOD = '11111111-1111-4111-8111-111111111111';
const CAT_SALARY = '22222222-2222-4222-8222-222222222222';
const CAT_DUP_A = '33333333-3333-4333-8333-333333333333';
const CAT_DUP_B = '44444444-4444-4444-8444-444444444444';

async function seedV18Database(
  categories: Category[],
  transactions: Transaction[],
  budgetTargets: BudgetTarget[],
  queue: SyncQueueEntry[]
): Promise<void> {
  const older = await openDB(DB_NAME, OLD_VERSION, {
    upgrade(db) {
      db.createObjectStore(STORES.TRANSACTIONS, { keyPath: 'id' });
      db.createObjectStore(STORES.ACCOUNTS, { keyPath: 'id' });
      db.createObjectStore(STORES.CATEGORIES, { keyPath: 'id' });
      db.createObjectStore(STORES.CASH_DENOMINATIONS, { keyPath: 'id' });
      db.createObjectStore(STORES.PAYOUTS, { keyPath: 'id' });
      db.createObjectStore(STORES.PAYOUT_PLANS, { keyPath: 'id' });
      db.createObjectStore(STORES.INSTALLMENT_BILLS, { keyPath: 'id' });
      db.createObjectStore(STORES.BUDGET_TARGETS, { keyPath: 'id' });
      db.createObjectStore(STORES.SYNC_QUEUE, { keyPath: 'id' });
      db.createObjectStore(STORES.SYNC_DELETIONS, { keyPath: 'id' });
      db.createObjectStore(STORES.SYNC_META, { keyPath: 'id' });
      db.createObjectStore(STORES.DATASET_MARKERS, { keyPath: 'userId' });
      db.createObjectStore(STORES.STOCKS, { keyPath: 'id' });
      db.createObjectStore(STORES.STOCK_TRANSACTIONS, { keyPath: 'id' });
      db.createObjectStore(STORES.DIVIDENDS, { keyPath: 'id' });
      db.createObjectStore(STORES.BALANCE_SNAPSHOTS, { keyPath: 'id' });
    },
  });

  for (const category of categories) await older.put(STORES.CATEGORIES, category);
  for (const tx of transactions) await older.put(STORES.TRANSACTIONS, tx);
  for (const target of budgetTargets) await older.put(STORES.BUDGET_TARGETS, target);
  for (const entry of queue) await older.put(STORES.SYNC_QUEUE, entry);
  older.close();
}

beforeEach(async () => {
  await deleteDB(DB_NAME);
  localStorage.clear();
  localStorage.setItem(LAST_USER_STORAGE_KEY, 'user-v19');
  jest.resetModules();
});

test('v18 -> v19 backfills transaction/budget semantics and categoryId without enqueueing sync entries', async () => {
  const categories: Category[] = [
    { id: CAT_FOOD, name: 'Food', type: 'expense', createdAt: 1, updatedAt: 1 },
    { id: CAT_SALARY, name: 'Salary', type: 'income', createdAt: 1, updatedAt: 1 },
    { id: CAT_DUP_A, name: 'Ambiguous', type: 'expense', createdAt: 1, updatedAt: 1 },
    { id: CAT_DUP_B, name: 'Ambiguous', type: 'expense', createdAt: 1, updatedAt: 1 },
  ];

  const transactions = [
    {
      id: 'tx-food',
      amount: 100,
      date: '2026-12-01',
      type: 'expense',
      category: 'Food',
      fromAccount: 'acct-1',
      toAccount: null,
      description: 'Lunch',
      createdAt: 10,
      updatedAt: 20,
    },
    {
      id: 'tx-salary',
      amount: 5000,
      date: '2026-12-01',
      type: 'income',
      category: 'Salary',
      fromAccount: null,
      toAccount: 'acct-1',
      createdAt: 10,
      updatedAt: 20,
    },
    {
      id: 'tx-type-mismatch',
      amount: 50,
      date: '2026-12-02',
      type: 'income',
      category: 'Food',
      fromAccount: null,
      toAccount: 'acct-1',
      createdAt: 10,
      updatedAt: 20,
    },
    {
      id: 'tx-ambiguous',
      amount: 25,
      date: '2026-12-02',
      type: 'expense',
      category: 'Ambiguous',
      fromAccount: 'acct-1',
      toAccount: null,
      createdAt: 10,
      updatedAt: 20,
    },
    {
      id: 'tx-unknown',
      amount: 15,
      date: '2026-12-03',
      type: 'expense',
      category: 'Unknown',
      fromAccount: 'acct-1',
      toAccount: null,
      createdAt: 10,
      updatedAt: 20,
    },
  ] as unknown as Transaction[];

  const targets: BudgetTarget[] = [
    {
      id: 'bt-food',
      category: 'Food',
      month: null,
      amount: 500,
      createdAt: 1,
      updatedAt: 2,
    },
    {
      id: 'bt-salary',
      category: 'Salary',
      month: null,
      amount: 1000,
      createdAt: 1,
      updatedAt: 2,
    },
    {
      id: 'bt-ambiguous',
      category: 'Ambiguous',
      month: '2026-12',
      amount: 100,
      createdAt: 1,
      updatedAt: 2,
    },
    {
      id: 'bt-unknown',
      category: 'Unknown',
      month: null,
      amount: 50,
      createdAt: 1,
      updatedAt: 2,
    },
  ];

  const queue = [
    {
      id: 'q-tx',
      storeName: STORES.TRANSACTIONS,
      recordId: 'tx-food',
      operation: 'update',
      payload: { ...transactions[0] },
      timestamp: 1,
      retryCount: 0,
    },
    {
      id: 'q-bt',
      storeName: STORES.BUDGET_TARGETS,
      recordId: 'bt-food',
      operation: 'update',
      payload: { ...targets[0] },
      timestamp: 2,
      retryCount: 0,
    },
    {
      id: 'q-delete',
      storeName: STORES.TRANSACTIONS,
      recordId: 'tx-unknown',
      operation: 'delete',
      payload: null,
      timestamp: 3,
      retryCount: 0,
    },
  ] as unknown as SyncQueueEntry[];

  await seedV18Database(categories, transactions, targets, queue);

  const { getDB } = await import('./idb');
  const db = await getDB();
  try {
    expect(db.version).toBe(DB_VERSION);
    expect(DB_VERSION).toBe(19);

    const food = await db.get(STORES.TRANSACTIONS, 'tx-food');
    expect(food).toMatchObject({
      entryKind: 'standard',
      feeAmount: 0,
      feeCategory: null,
      categoryId: CAT_FOOD,
      feeCategoryId: null,
      updatedAt: 20,
    });
    const salary = await db.get(STORES.TRANSACTIONS, 'tx-salary');
    expect(salary).toMatchObject({ categoryId: CAT_SALARY });
    const mismatch = await db.get(STORES.TRANSACTIONS, 'tx-type-mismatch');
    expect(mismatch).toMatchObject({ categoryId: null });
    const ambiguous = await db.get(STORES.TRANSACTIONS, 'tx-ambiguous');
    expect(ambiguous).toMatchObject({ categoryId: null });
    const unknown = await db.get(STORES.TRANSACTIONS, 'tx-unknown');
    expect(unknown).toMatchObject({ categoryId: null });

    expect(await db.get(STORES.BUDGET_TARGETS, 'bt-food')).toMatchObject({
      categoryId: CAT_FOOD,
      updatedAt: 2,
    });
    // Income categories never match budget targets.
    expect(await db.get(STORES.BUDGET_TARGETS, 'bt-salary')).toMatchObject({
      categoryId: null,
    });
    expect(await db.get(STORES.BUDGET_TARGETS, 'bt-ambiguous')).toMatchObject({
      categoryId: null,
    });
    expect(await db.get(STORES.BUDGET_TARGETS, 'bt-unknown')).toMatchObject({
      categoryId: null,
    });

    // Pure backfill: no new sync entries; existing queued payloads stay
    // consistent with the backfilled columns.
    const allQueue = await db.getAll(STORES.SYNC_QUEUE);
    expect(allQueue).toHaveLength(3);
    expect(await db.get(STORES.SYNC_QUEUE, 'q-tx')).toMatchObject({
      payload: {
        entryKind: 'standard',
        feeAmount: 0,
        feeCategory: null,
        categoryId: CAT_FOOD,
        feeCategoryId: null,
      },
    });
    expect(await db.get(STORES.SYNC_QUEUE, 'q-bt')).toMatchObject({
      payload: { categoryId: CAT_FOOD },
    });
    expect((await db.get(STORES.SYNC_QUEUE, 'q-delete'))?.payload).toBeNull();
  } finally {
    db.close();
  }
});
