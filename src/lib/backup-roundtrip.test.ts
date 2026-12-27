// ============================================================
// backup-roundtrip.test.ts — the JSON backup carries every store
//
// Real IndexedDB (fake-indexeddb) and the real idb module; no Supabase client
// is involved because export/import are local-only.
// ============================================================

import 'fake-indexeddb/auto';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (val: unknown) => JSON.parse(JSON.stringify(val));
}

import { STORES } from './constants';
import {
  exportAllData,
  getDB,
  importAllData,
  type BackupData,
  type LegacyBackupV1,
} from './idb';

const RECORDS: Record<string, Record<string, unknown>> = {
  [STORES.ACCOUNTS]: {
    id: 'acct-1',
    name: 'BPI Visa',
    startingBalance: 0,
    sortOrder: 0,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    creditLimit: 50000,
    statementDay: 15,
    paymentDueDay: 5,
    rollupGroup: 'BPI Cards',
    archived: false,
    createdAt: 1,
    updatedAt: 1,
  },
  [STORES.CATEGORIES]: { id: 'cat-1', name: 'Food', type: 'expense', color: '#f00', sortOrder: 0, createdAt: 1, updatedAt: 1 },
  [STORES.TRANSACTIONS]: {
    id: 'tx-1',
    date: '2026-01-01',
    type: 'expense',
    category: 'Food',
    fromAccount: 'Cash',
    amount: 10,
    entryKind: 'standard',
    feeAmount: 0,
    feeCategory: null,
    categoryId: 'cat-1',
    feeCategoryId: null,
    createdAt: 1,
    updatedAt: 1,
  },
  [STORES.CASH_DENOMINATIONS]: { id: 'cash-1', date: '2026-01-01', denomination: 100, count: 1, createdAt: 1 },
  [STORES.PAYOUTS]: { id: 'pay-1', date: '2026-01-01', grossAmount: 100, netAmount: 90, createdAt: 1, updatedAt: 1 },
  [STORES.PAYOUT_PLANS]: {
    id: 'plan-1',
    payoutDate: '2026-12-15',
    label: 'Dec 15 Payout',
    incomeSources: [{ id: 'inc-1', label: 'Salary', amount: 20000 }],
    allocations: [
      {
        id: 'alloc-1',
        label: 'Rent',
        accountId: 'acct-1',
        amount: 10000,
        fractionLabel: '1/4',
        dueDay: 1,
        checked: false,
        includeInTransferChecklist: true,
        linkedInstallmentAccountId: 'acct-1',
      },
    ],
    savingsSplits: [{ id: 'split-1', accountId: 'acct-1', label: 'Emergency', pct: 50, checked: false }],
    transferChecklistAccountId: 'acct-1',
    notes: 'Backup notes',
    createdAt: 1,
    updatedAt: 1,
  },
  [STORES.INSTALLMENT_BILLS]: {
    id: 'bill-1',
    accountId: 'acct-1',
    billingDay: 5,
    purchaseDate: '2026-01-01',
    product: 'Phone',
    totalAmount: 12000,
    paidTerms: 1,
    totalTerms: 12,
    monthlyBill: 1000,
    sharedSplitRatio: 0.5,
    active: true,
    notes: null,
    createdAt: 1,
    updatedAt: 1,
  },
  [STORES.BUDGET_TARGETS]: { id: 'bt-1', categoryId: 'cat-1', amount: 50, month: null, createdAt: 1, updatedAt: 1 },
  [STORES.BALANCE_SNAPSHOTS]: { id: 'snap-1', accountId: 'acct-1', date: '2026-01-31', actualBalance: 5, createdAt: 1, updatedAt: 1 },
  [STORES.STOCKS]: { id: 'stock-1', ticker: 'AAA', name: 'AAA Fund', type: 'fund', shares: 1, avgPrice: 1, sortOrder: 0, createdAt: 1, updatedAt: 1 },
  [STORES.STOCK_TRANSACTIONS]: { id: 'stx-1', stockId: 'stock-1', type: 'buy', shares: 1, price: 1, date: '2026-01-01', createdAt: 1 },
  [STORES.DIVIDENDS]: { id: 'div-1', stockId: 'stock-1', date: '2026-01-01', qty: 1, rate: 1, fee: 0, amount: 1, createdAt: 1, updatedAt: 1 },
  [STORES.SYNC_QUEUE]: { id: 'q-1', storeName: STORES.ACCOUNTS, recordId: 'acct-1', operation: 'create', payload: {}, timestamp: 1, retryCount: 0 },
  [STORES.SYNC_DELETIONS]: { id: 'del-1', storeName: STORES.ACCOUNTS, recordId: 'gone', payload: {}, deletedAt: 1, reason: 'remote-tombstone', remoteDeletedAt: null },
  [STORES.SYNC_META]: { id: 'meta-1', storeName: STORES.ACCOUNTS, recordId: 'acct-1', ownerId: 'user-1', baselineRevision: 'rev-1', updatedAt: 1 },
  [STORES.DATASET_MARKERS]: { userId: 'user-1', generation: 1, snapshotId: 's', status: 'applied', snapshot: null, remoteGeneration: 1, attempts: 0, lastError: null, updatedAt: 1 },
};

const STORE_NAMES = Object.keys(RECORDS);

async function clearEverything(): Promise<void> {
  const db = await getDB();
  for (const store of STORE_NAMES) {
    await db.clear(store);
  }
}

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem('lastUserId', 'user-1');
  await clearEverything();
});

test('the export carries every store the app owns', async () => {
  const db = await getDB();
  for (const [store, record] of Object.entries(RECORDS)) {
    await db.put(store, record);
  }

  const backup = await exportAllData();

  expect(backup.version).toBe(2);
  for (const store of STORE_NAMES) {
    expect(backup.data[store]).toEqual([RECORDS[store]]);
  }
  expect(Object.keys(backup.data).sort()).toEqual([...STORE_NAMES].sort());
});

test('a full export restores every store, including the safety stores', async () => {
  const db = await getDB();
  for (const [store, record] of Object.entries(RECORDS)) {
    await db.put(store, record);
  }
  const backup = await exportAllData();
  await clearEverything();

  await importAllData(backup);

  for (const [store, record] of Object.entries(RECORDS)) {
    expect(await db.get(store, (record.id ?? record.userId) as string)).toEqual(record);
  }
});

test('a legacy six-store file replaces only the stores it carries', async () => {
  const db = await getDB();
  await db.put(STORES.SYNC_QUEUE, RECORDS[STORES.SYNC_QUEUE]);
  await db.put(STORES.SYNC_DELETIONS, RECORDS[STORES.SYNC_DELETIONS]);

  const legacyAccount = {
    id: 'acct-legacy',
    name: 'Legacy Cash',
    startingBalance: 250,
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  };

  const legacy: LegacyBackupV1 = {
    version: 1,
    exportedAt: '2026-01-01T00:00:00.000Z',
    data: {
      accounts: [legacyAccount as unknown as never],
      categories: [RECORDS[STORES.CATEGORIES] as unknown as never],
      transactions: [],
      cashDenominations: [],
      payouts: [],
      budgetTargets: [],
    },
  };

  await importAllData(legacy as unknown as BackupData | LegacyBackupV1);

  expect(await db.get(STORES.ACCOUNTS, 'acct-legacy')).toEqual({
    ...legacyAccount,
    accountClass: 'asset',
    accountType: 'other',
    includeInSpendableTotal: true,
    creditLimit: null,
    statementDay: null,
    paymentDueDay: null,
    rollupGroup: null,
    archived: false,
  });
  expect(await db.get(STORES.SYNC_QUEUE, 'q-1')).toEqual(RECORDS[STORES.SYNC_QUEUE]);
  expect(await db.get(STORES.SYNC_DELETIONS, 'del-1')).toEqual(RECORDS[STORES.SYNC_DELETIONS]);
});

test('a pre-v18 v2 backup that omits payoutPlans and installmentBills imports cleanly as empty arrays', async () => {
  const db = await getDB();
  await db.put(STORES.PAYOUT_PLANS, RECORDS[STORES.PAYOUT_PLANS]);
  await db.put(STORES.INSTALLMENT_BILLS, RECORDS[STORES.INSTALLMENT_BILLS]);

  const oldV2Backup: BackupData = {
    version: 2,
    exportedAt: '2026-12-01T00:00:00.000Z',
    data: {
      [STORES.ACCOUNTS]: [RECORDS[STORES.ACCOUNTS]],
      [STORES.CATEGORIES]: [RECORDS[STORES.CATEGORIES]],
      [STORES.TRANSACTIONS]: [RECORDS[STORES.TRANSACTIONS]],
      [STORES.CASH_DENOMINATIONS]: [RECORDS[STORES.CASH_DENOMINATIONS]],
      [STORES.PAYOUTS]: [RECORDS[STORES.PAYOUTS]],
      [STORES.BUDGET_TARGETS]: [RECORDS[STORES.BUDGET_TARGETS]],
    },
  };

  await importAllData(oldV2Backup);

  expect(await db.getAll(STORES.PAYOUT_PLANS)).toEqual([]);
  expect(await db.getAll(STORES.INSTALLMENT_BILLS)).toEqual([]);
  expect(await db.get(STORES.ACCOUNTS, 'acct-1')).toMatchObject({ name: 'BPI Visa' });

  const exported = await exportAllData();
  expect(exported.data[STORES.PAYOUT_PLANS]).toEqual([]);
  expect(exported.data[STORES.INSTALLMENT_BILLS]).toEqual([]);
});

test('backup round-trips archived true and legacy/malformed accounts re-export as boolean false', async () => {
  const archivedAccount = {
    ...RECORDS[STORES.ACCOUNTS],
    id: 'acct-archived',
    name: 'Old GoTyme',
    archived: true,
  };
  const legacyAccount = {
    id: 'acct-legacy-no-flag',
    name: 'Legacy No Flag',
    startingBalance: 10,
    sortOrder: 1,
    createdAt: 1,
    updatedAt: 1,
  };
  const malformedAccount = {
    ...legacyAccount,
    id: 'acct-malformed',
    name: 'Malformed Flag',
    archived: 'true',
  };

  const backup: BackupData = {
    version: 2,
    exportedAt: '2026-12-27T00:00:00.000Z',
    data: {
      [STORES.ACCOUNTS]: [archivedAccount, legacyAccount, malformedAccount],
      [STORES.CATEGORIES]: [],
      [STORES.TRANSACTIONS]: [],
      [STORES.CASH_DENOMINATIONS]: [],
      [STORES.PAYOUTS]: [],
      [STORES.BUDGET_TARGETS]: [],
    },
  };

  await importAllData(backup);

  const db = await getDB();
  expect(await db.get(STORES.ACCOUNTS, 'acct-archived')).toMatchObject({
    archived: true,
  });
  expect(await db.get(STORES.ACCOUNTS, 'acct-legacy-no-flag')).toMatchObject({
    archived: false,
  });
  expect(await db.get(STORES.ACCOUNTS, 'acct-malformed')).toMatchObject({
    archived: false,
  });

  const exported = await exportAllData();
  const exportedAccounts = exported.data[STORES.ACCOUNTS] as Array<Record<string, unknown>>;
  expect(exportedAccounts.find((a) => a.id === 'acct-archived')?.archived).toBe(true);
  expect(
    exportedAccounts.find((a) => a.id === 'acct-legacy-no-flag')?.archived
  ).toBe(false);
  expect(exportedAccounts.find((a) => a.id === 'acct-malformed')?.archived).toBe(
    false
  );
});
