// ============================================================
// idb-upgrade-v22.test.ts — v21 → v22 cash-denomination account scope
// ============================================================

import 'fake-indexeddb/auto';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (val: unknown) => JSON.parse(JSON.stringify(val));
}

import { openDB, deleteDB } from 'idb';
import { DB_NAME, DB_VERSION, STORES } from './constants';
import type { Account } from '@/types';

const OLD_VERSION = 21;

function account(overrides: Partial<Account> & Pick<Account, 'id' | 'name'>): Account {
  return {
    startingBalance: 0,
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const DENOM_A = {
  id: 'denom-a',
  date: '2026-12-30',
  denomination: 100,
  count: 5,
};

const DENOM_B = {
  id: 'denom-b',
  date: '2026-12-31',
  denomination: 50,
  count: 2,
};

const QUEUE_ENTRY = {
  id: 'queue-v21',
  storeName: STORES.CASH_DENOMINATIONS,
  recordId: 'denom-a',
  operation: 'create',
  payload: DENOM_A,
  timestamp: 5,
  retryCount: 0,
  ownerId: 'user-v21',
  state: 'pending',
};

async function seedV21Database(accounts: Account[]): Promise<void> {
  const older = await openDB(DB_NAME, OLD_VERSION, {
    upgrade(db) {
      db.createObjectStore(STORES.ACCOUNTS, { keyPath: 'id' });
      db.createObjectStore(STORES.CASH_DENOMINATIONS, { keyPath: 'id' }).createIndex(
        'date',
        'date',
        { unique: false },
      );
      db.createObjectStore(STORES.SYNC_QUEUE, { keyPath: 'id' });
      db.createObjectStore(STORES.DATASET_MARKERS, { keyPath: 'userId' });
    },
  });
  for (const acct of accounts) {
    await older.put(STORES.ACCOUNTS, acct);
  }
  await older.put(STORES.CASH_DENOMINATIONS, DENOM_A);
  await older.put(STORES.CASH_DENOMINATIONS, DENOM_B);
  await older.put(STORES.SYNC_QUEUE, QUEUE_ENTRY);
  older.close();
}

beforeEach(async () => {
  await deleteDB(DB_NAME);
  localStorage.clear();
  jest.resetModules();
});

test('fresh DB v0 creates cashDenominations with date and by-account-date indexes at v22', async () => {
  const { getDB } = await import('./idb');
  const db = await getDB();
  try {
    expect(db.version).toBe(DB_VERSION);
    expect(DB_VERSION).toBe(22);
    const tx = db.transaction(STORES.CASH_DENOMINATIONS, 'readonly');
    expect(Array.from(tx.store.indexNames).sort()).toEqual(['by-account-date', 'date']);
    expect(tx.store.index('by-account-date').keyPath).toEqual(['accountId', 'date']);
    await tx.done;
  } finally {
    db.close();
  }
});

test('v21 -> v22 creates the compound index and backfills the legacy cash account id', async () => {
  await seedV21Database([
    account({ id: 'cash', name: 'Cash' }),
    account({ id: 'bank-uuid', name: 'Bank' }),
  ]);
  const { getDB } = await import('./idb');
  const db = await getDB();
  try {
    expect(db.version).toBe(22);
    const tx = db.transaction(STORES.CASH_DENOMINATIONS, 'readonly');
    expect(Array.from(tx.store.indexNames).sort()).toEqual(['by-account-date', 'date']);
    await tx.done;

    const records = await db.getAll(STORES.CASH_DENOMINATIONS);
    expect(records).toHaveLength(2);
    for (const record of records) {
      expect(record.accountId).toBe('cash');
    }
    expect(records.find((r) => r.id === 'denom-a')).toMatchObject({
      ...DENOM_A,
      accountId: 'cash',
    });
    // Existing queued work is not mutated or duplicated by the backfill.
    expect(await db.getAll(STORES.SYNC_QUEUE)).toEqual([QUEUE_ENTRY]);
  } finally {
    db.close();
  }
});

test('v21 -> v22 backfills the single local cash-type account even when archived', async () => {
  const archivedCash = account({
    id: 'uuid-archived-cash',
    name: 'Old Wallet',
    accountClass: 'asset',
    accountType: 'cash',
    archived: true,
  });
  await seedV21Database([archivedCash, account({ id: 'uuid-bank', name: 'Bank', accountType: 'bank' })]);
  const { getDB } = await import('./idb');
  const db = await getDB();
  try {
    const records = await db.getAll(STORES.CASH_DENOMINATIONS);
    expect(records.map((r) => r.accountId)).toEqual(['uuid-archived-cash', 'uuid-archived-cash']);
  } finally {
    db.close();
  }
});

test('v21 -> v22 tolerates malformed/missing account name or non-string id rows without throwing', async () => {
  const malformedAccounts = [
    { id: 'acct-missing-name', startingBalance: 0, sortOrder: 0, createdAt: 1, updatedAt: 1 },
    { id: 42, name: 'Numeric Id Account', startingBalance: 0, sortOrder: 1, createdAt: 1, updatedAt: 1 },
    { id: 'acct-missing-name-cash', name: 'Cash', startingBalance: 0, sortOrder: 2, createdAt: 1, updatedAt: 1 },
  ];
  await seedV21Database(malformedAccounts as unknown as Account[]);
  const { getDB } = await import('./idb');
  const db = await getDB();
  try {
    const records = await db.getAll(STORES.CASH_DENOMINATIONS);
    expect(records).toHaveLength(2);
    // The single named "Cash" row has a valid id, so it is the only cash
    // account candidate; malformed rows never throw during classification.
    expect(records.map((r) => r.accountId)).toEqual([
      'acct-missing-name-cash',
      'acct-missing-name-cash',
    ]);
  } finally {
    db.close();
  }
});

test('v21 -> v22 leaves ambiguous multi-cash rows null and preserves explicit scopes', async () => {
  await seedV21Database([
    account({ id: 'uuid-cash-1', name: 'Cash Wallet', accountType: 'cash' }),
    account({ id: 'uuid-cash-2', name: 'Petty Cash', accountType: 'cash' }),
  ]);
  // Pre-existing explicit scope (if any early adopter wrote one) is preserved.
  const older = await openDB(DB_NAME, OLD_VERSION);
  await older.put(STORES.CASH_DENOMINATIONS, {
    ...DENOM_A,
    id: 'denom-explicit',
    accountId: 'uuid-cash-1',
  });
  older.close();

  const { getDB } = await import('./idb');
  const db = await getDB();
  try {
    const records = await db.getAll(STORES.CASH_DENOMINATIONS);
    expect(records.find((r) => r.id === 'denom-a')?.accountId).toBeNull();
    expect(records.find((r) => r.id === 'denom-b')?.accountId).toBeNull();
    expect(records.find((r) => r.id === 'denom-explicit')?.accountId).toBe('uuid-cash-1');
    // Records with null accountId stay retrievable by primary key but are not
    // indexed under any account scope.
    const unscoped = await db.getAllFromIndex(
      STORES.CASH_DENOMINATIONS,
      'by-account-date',
      ['uuid-cash-1', '2026-12-30'],
    );
    expect(unscoped.map((r) => r.id)).toEqual(['denom-explicit']);
    expect(await db.getAll(STORES.SYNC_QUEUE)).toEqual([QUEUE_ENTRY]);
  } finally {
    db.close();
  }
});
