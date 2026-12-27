// ============================================================
// idb-upgrade-v20.test.ts — v19 → v20 archived account flag backfill
// ============================================================

import 'fake-indexeddb/auto';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (val: unknown) => JSON.parse(JSON.stringify(val));
}

import { openDB, deleteDB } from 'idb';
import { DB_NAME, DB_VERSION, LAST_USER_STORAGE_KEY, STORES } from './constants';

const OLD_VERSION = 19;

async function seedV19Database(
  accounts: Record<string, unknown>[],
  queue: Record<string, unknown>[]
): Promise<void> {
  const older = await openDB(DB_NAME, OLD_VERSION, {
    upgrade(db) {
      db.createObjectStore(STORES.ACCOUNTS, { keyPath: 'id' });
      db.createObjectStore(STORES.SYNC_QUEUE, { keyPath: 'id' });
    },
  });
  for (const account of accounts) await older.put(STORES.ACCOUNTS, account);
  for (const entry of queue) await older.put(STORES.SYNC_QUEUE, entry);
  older.close();
}

beforeEach(async () => {
  await deleteDB(DB_NAME);
  localStorage.clear();
  localStorage.setItem(LAST_USER_STORAGE_KEY, 'user-v20');
  jest.resetModules();
});

test('v19 -> v20 backfills missing/malformed archived to false, preserves true, and leaves timestamps and sync queue untouched', async () => {
  const accounts = [
    {
      id: 'acct-missing',
      name: 'Missing Flag',
      startingBalance: 100,
      sortOrder: 0,
      createdAt: 11,
      updatedAt: 111,
    },
    {
      id: 'acct-true',
      name: 'Archived Account',
      startingBalance: 200,
      sortOrder: 1000,
      archived: true,
      createdAt: 22,
      updatedAt: 222,
    },
    {
      id: 'acct-false',
      name: 'Explicit Active',
      startingBalance: 300,
      sortOrder: 2000,
      archived: false,
      createdAt: 33,
      updatedAt: 333,
    },
    {
      id: 'acct-string',
      name: 'Malformed String',
      startingBalance: 400,
      sortOrder: 3000,
      archived: 'true',
      createdAt: 44,
      updatedAt: 444,
    },
    {
      id: 'acct-number',
      name: 'Malformed Number',
      startingBalance: 500,
      sortOrder: 4000,
      archived: 1,
      createdAt: 55,
      updatedAt: 555,
    },
  ];
  const queue = [
    {
      id: 'queued-account',
      storeName: STORES.ACCOUNTS,
      recordId: 'acct-missing',
      operation: 'update',
      payload: { ...accounts[0] },
      timestamp: 1,
      retryCount: 0,
      ownerId: 'user-v20',
      state: 'pending',
    },
  ];

  await seedV19Database(accounts, queue);

  const { getDB } = await import('./idb');
  const db = await getDB();
  try {
    expect(db.version).toBe(DB_VERSION);
    expect(DB_VERSION).toBe(20);

    const missing = await db.get(STORES.ACCOUNTS, 'acct-missing');
    expect(missing).toEqual({ ...accounts[0], archived: false });
    expect(missing?.updatedAt).toBe(111);

    const archived = await db.get(STORES.ACCOUNTS, 'acct-true');
    expect(archived).toEqual({ ...accounts[1], archived: true });
    expect(archived?.updatedAt).toBe(222);

    const explicitFalse = await db.get(STORES.ACCOUNTS, 'acct-false');
    expect(explicitFalse).toEqual({ ...accounts[2], archived: false });
    expect(explicitFalse?.updatedAt).toBe(333);

    const malformedString = await db.get(STORES.ACCOUNTS, 'acct-string');
    expect(malformedString).toEqual({ ...accounts[3], archived: false });
    expect(malformedString?.updatedAt).toBe(444);

    const malformedNumber = await db.get(STORES.ACCOUNTS, 'acct-number');
    expect(malformedNumber).toEqual({ ...accounts[4], archived: false });
    expect(malformedNumber?.updatedAt).toBe(555);

    // Pure backfill: no sync entry was added and the existing one is untouched.
    const allQueue = await db.getAll(STORES.SYNC_QUEUE);
    expect(allQueue).toEqual(queue);
  } finally {
    db.close();
  }
});
