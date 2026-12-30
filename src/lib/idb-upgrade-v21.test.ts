// ============================================================
// idb-upgrade-v21.test.ts — v20 → v21 stores + indexes
// ============================================================

import 'fake-indexeddb/auto';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (val: unknown) => JSON.parse(JSON.stringify(val));
}

import { openDB, deleteDB } from 'idb';
import { DB_NAME, DB_VERSION, LAST_USER_STORAGE_KEY, STORES } from './constants';
import type { Transaction } from '@/types';

const OLD_VERSION = 20;

const ACCOUNT = {
  id: 'acct-v21',
  name: 'V21 Account',
  startingBalance: 100,
  sortOrder: 0,
  accountClass: 'asset',
  accountType: 'other',
  includeInSpendableTotal: true,
  archived: false,
  createdAt: 11,
  updatedAt: 22,
};

const TRANSACTION: Transaction = {
  id: 'tx-v21',
  amount: 50,
  date: '2026-01-02',
  type: 'expense',
  category: 'Food',
  fromAccount: 'acct-v21',
  toAccount: null,
  description: 'Existing row',
  createdAt: 33,
  updatedAt: 44,
};

const QUEUE_ENTRY = {
  id: 'queue-v21',
  storeName: STORES.TRANSACTIONS,
  recordId: 'tx-v21',
  operation: 'update',
  payload: TRANSACTION,
  timestamp: 5,
  retryCount: 0,
  ownerId: 'user-v21',
  state: 'pending',
};

async function seedV20Database(): Promise<void> {
  const older = await openDB(DB_NAME, OLD_VERSION, {
    upgrade(db) {
      db.createObjectStore(STORES.ACCOUNTS, { keyPath: 'id' });
      db.createObjectStore(STORES.TRANSACTIONS, { keyPath: 'id' });
      db.createObjectStore(STORES.SYNC_QUEUE, { keyPath: 'id' });
    },
  });
  await older.put(STORES.ACCOUNTS, ACCOUNT);
  await older.put(STORES.TRANSACTIONS, TRANSACTION);
  await older.put(STORES.SYNC_QUEUE, QUEUE_ENTRY);
  older.close();
}

beforeEach(async () => {
  await deleteDB(DB_NAME);
  localStorage.clear();
  localStorage.setItem(LAST_USER_STORAGE_KEY, 'user-v21');
  jest.resetModules();
});

test('v20 -> v21 adds template and occurrence resolution stores and indexes without mutating existing data', async () => {
  await seedV20Database();

  const { getDB } = await import('./idb');
  const db = await getDB();
  try {
    expect(db.version).toBe(DB_VERSION);
    expect(DB_VERSION).toBe(21);
    expect(db.objectStoreNames.contains(STORES.TRANSACTION_TEMPLATES)).toBe(true);
    expect(db.objectStoreNames.contains(STORES.OCCURRENCE_RESOLUTIONS)).toBe(true);

    const templateTx = db.transaction(STORES.TRANSACTION_TEMPLATES, 'readonly');
    expect(Array.from(templateTx.store.indexNames).sort()).toEqual([
      'by-sort-order',
      'by-type',
    ]);
    await templateTx.done;

    const occurrenceTx = db.transaction(STORES.OCCURRENCE_RESOLUTIONS, 'readonly');
    expect(Array.from(occurrenceTx.store.indexNames).sort()).toEqual([
      'by-due-date',
      'by-occurrence-key',
      'by-source',
    ]);
    await occurrenceTx.done;

    // Existing records and queued work are untouched by the upgrade.
    expect(await db.get(STORES.ACCOUNTS, ACCOUNT.id)).toEqual(ACCOUNT);
    expect(await db.get(STORES.TRANSACTIONS, TRANSACTION.id)).toEqual(TRANSACTION);
    expect(await db.getAll(STORES.SYNC_QUEUE)).toEqual([QUEUE_ENTRY]);
    expect(await db.getAll(STORES.TRANSACTION_TEMPLATES)).toEqual([]);
    expect(await db.getAll(STORES.OCCURRENCE_RESOLUTIONS)).toEqual([]);
  } finally {
    db.close();
  }
});
