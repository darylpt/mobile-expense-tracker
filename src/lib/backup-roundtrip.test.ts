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
  [STORES.CASH_DENOMINATIONS]: { id: 'cash-1', accountId: 'acct-1', date: '2026-01-01', denomination: 100, count: 1, createdAt: 1 },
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
  [STORES.TRANSACTION_TEMPLATES]: {
    id: 'tpl-1',
    name: 'Internet Bill',
    type: 'expense',
    entryKind: 'standard',
    amount: 1699,
    category: 'Food',
    categoryId: 'cat-1',
    fromAccount: 'acct-1',
    toAccount: null,
    description: 'Monthly internet',
    feeAmount: 0,
    feeCategory: null,
    feeCategoryId: null,
    schedule: {
      cadence: 'monthly',
      dayOfMonth: 15,
      isLastDay: false,
      semiMonthlyDays: null,
      anchorDate: '2026-01-01',
      active: true,
    },
    sortOrder: 1000,
    createdAt: 1,
    updatedAt: 2,
  },
  [STORES.OCCURRENCE_RESOLUTIONS]: {
    id: 'occ-1',
    occurrenceKey: 'template:tpl-1:2026-01-15',
    sourceKind: 'template',
    sourceId: 'tpl-1',
    dueDate: '2026-01-15',
    status: 'skipped',
    transactionId: null,
    resolvedAt: 5,
    createdAt: 5,
    updatedAt: 5,
  },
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

test('a pre-v21 v2 backup that omits templates and occurrence resolutions imports cleanly as empty arrays', async () => {
  const db = await getDB();
  await db.put(STORES.TRANSACTION_TEMPLATES, RECORDS[STORES.TRANSACTION_TEMPLATES]);
  await db.put(STORES.OCCURRENCE_RESOLUTIONS, RECORDS[STORES.OCCURRENCE_RESOLUTIONS]);

  const oldV2Backup: BackupData = {
    version: 2,
    exportedAt: '2026-12-01T00:00:00.000Z',
    data: {
      [STORES.ACCOUNTS]: [RECORDS[STORES.ACCOUNTS]],
      [STORES.CATEGORIES]: [RECORDS[STORES.CATEGORIES]],
      [STORES.TRANSACTIONS]: [RECORDS[STORES.TRANSACTIONS]],
      [STORES.CASH_DENOMINATIONS]: [RECORDS[STORES.CASH_DENOMINATIONS]],
      [STORES.PAYOUTS]: [RECORDS[STORES.PAYOUTS]],
      [STORES.PAYOUT_PLANS]: [RECORDS[STORES.PAYOUT_PLANS]],
      [STORES.INSTALLMENT_BILLS]: [RECORDS[STORES.INSTALLMENT_BILLS]],
      [STORES.BUDGET_TARGETS]: [RECORDS[STORES.BUDGET_TARGETS]],
      [STORES.BALANCE_SNAPSHOTS]: [RECORDS[STORES.BALANCE_SNAPSHOTS]],
      [STORES.STOCKS]: [RECORDS[STORES.STOCKS]],
      [STORES.STOCK_TRANSACTIONS]: [RECORDS[STORES.STOCK_TRANSACTIONS]],
      [STORES.DIVIDENDS]: [RECORDS[STORES.DIVIDENDS]],
    },
  };

  await importAllData(oldV2Backup);

  expect(await db.getAll(STORES.TRANSACTION_TEMPLATES)).toEqual([]);
  expect(await db.getAll(STORES.OCCURRENCE_RESOLUTIONS)).toEqual([]);
  const exported = await exportAllData();
  expect(exported.data[STORES.TRANSACTION_TEMPLATES]).toEqual([]);
  expect(exported.data[STORES.OCCURRENCE_RESOLUTIONS]).toEqual([]);
});

test('backup import tolerates malformed accounts with an empty cash-denomination array', async () => {
  const backup: BackupData = {
    version: 2,
    exportedAt: '2026-12-31T00:00:00.000Z',
    data: {
      [STORES.ACCOUNTS]: [
        { id: 'acct-missing-name', startingBalance: 0, sortOrder: 0 },
        { id: 'acct-numeric-name', name: 123, startingBalance: 0, sortOrder: 1 },
      ],
      [STORES.CATEGORIES]: [],
      [STORES.TRANSACTIONS]: [],
      [STORES.CASH_DENOMINATIONS]: [],
      [STORES.PAYOUTS]: [],
      [STORES.BUDGET_TARGETS]: [],
    },
  };

  await expect(importAllData(backup)).resolves.toBeUndefined();
  const db = await getDB();
  expect(await db.getAll(STORES.CASH_DENOMINATIONS)).toEqual([]);
  expect(await db.get(STORES.ACCOUNTS, 'acct-missing-name')).toMatchObject({
    accountType: 'other',
    archived: false,
  });
});

test('backup import handles malformed accounts alongside missing/explicit-null cash denomination scopes', async () => {
  const backup: BackupData = {
    version: 2,
    exportedAt: '2026-12-31T00:00:00.000Z',
    data: {
      [STORES.ACCOUNTS]: [
        { id: 'acct-missing-name', startingBalance: 0, sortOrder: 0 },
        { id: 'acct-numeric-name', name: 123, startingBalance: 0, sortOrder: 1 },
        {
          id: 'acct-petty-cash',
          name: 'Petty Cash',
          startingBalance: 0,
          sortOrder: 2,
          accountClass: 'asset',
          accountType: 'cash',
          includeInSpendableTotal: true,
        },
      ],
      [STORES.CATEGORIES]: [],
      [STORES.TRANSACTIONS]: [],
      [STORES.CASH_DENOMINATIONS]: [
        { id: 'missing-scope', date: '2026-12-31', denomination: 100, count: 1 },
        { id: 'explicit-null', accountId: null, date: '2026-12-31', denomination: 50, count: 2 },
      ],
      [STORES.PAYOUTS]: [],
      [STORES.BUDGET_TARGETS]: [],
    },
  };

  await expect(importAllData(backup)).resolves.toBeUndefined();
  const db = await getDB();
  expect(await db.get(STORES.CASH_DENOMINATIONS, 'missing-scope')).toMatchObject({
    accountId: 'acct-petty-cash',
  });
  expect(await db.get(STORES.CASH_DENOMINATIONS, 'explicit-null')).toMatchObject({
    accountId: null,
  });
});

test('import normalizes template semantics and occurrence resolutions', async () => {
  const db = await getDB();
  const backup: BackupData = {
    version: 2,
    exportedAt: '2026-12-01T00:00:00.000Z',
    data: {
      [STORES.TRANSACTION_TEMPLATES]: [
        {
          id: 'tpl-import',
          name: '  Refund  ',
          type: 'income',
          entryKind: 'refund',
          amount: 10.005,
          category: 'Food',
          fromAccount: 'acct-1',
          toAccount: 'acct-2',
          feeAmount: 15,
          feeCategory: 'Bank Fees',
          feeCategoryId: 'cat-1',
          description: '  note  ',
        },
      ],
      [STORES.OCCURRENCE_RESOLUTIONS]: [
        {
          id: 'occ-import',
          occurrenceKey: 'template:tpl-import:2026-01-15',
          sourceKind: 'template',
          sourceId: 'tpl-import',
          dueDate: '2026-01-15',
          status: 'logged',
          transactionId: '',
          resolvedAt: 9,
          createdAt: 9,
          updatedAt: 9,
        },
      ],
    },
  };

  await importAllData(backup);

  const stored = await db.get(STORES.TRANSACTION_TEMPLATES, 'tpl-import');
  expect(stored).toMatchObject({
    name: 'Refund',
    type: 'expense',
    entryKind: 'refund',
    amount: 10.01,
    fromAccount: null,
    feeAmount: 0,
    feeCategory: null,
    feeCategoryId: null,
    description: 'note',
  });
  const resolution = await db.get(STORES.OCCURRENCE_RESOLUTIONS, 'occ-import');
  expect(resolution).toMatchObject({
    status: 'skipped',
    transactionId: null,
    occurrenceKey: 'template:tpl-import:2026-01-15',
  });
});

test('import rejects malformed transaction templates before writing or enqueueing', async () => {
  const db = await getDB();
  const backup: BackupData = {
    version: 2,
    exportedAt: '2026-12-01T00:00:00.000Z',
    data: {
      [STORES.TRANSACTION_TEMPLATES]: [
        {
          id: 'tpl-invalid-expense',
          name: 'Missing Source',
          type: 'expense',
          entryKind: 'standard',
          amount: 25,
          category: 'Food',
          fromAccount: null,
          toAccount: null,
          feeAmount: 0,
          description: '',
        },
      ],
    },
  };

  await expect(importAllData(backup)).rejects.toThrow(/source account/i);
  expect(await db.get(STORES.TRANSACTION_TEMPLATES, 'tpl-invalid-expense')).toBeUndefined();
  const queue = await db.getAll(STORES.SYNC_QUEUE);
  expect(
    queue.some(
      (entry) =>
        (entry as { storeName?: string; recordId?: string }).storeName ===
          STORES.TRANSACTION_TEMPLATES &&
        (entry as { recordId?: string }).recordId === 'tpl-invalid-expense',
    ),
  ).toBe(false);
});

test('import rejects blank and non-string template ids before writing or enqueueing', async () => {
  const db = await getDB();
  for (const invalidId of ['   ', '', 42, null]) {
    const backup: BackupData = {
      version: 2,
      exportedAt: '2026-12-01T00:00:00.000Z',
      data: {
        [STORES.TRANSACTION_TEMPLATES]: [
          {
            ...RECORDS[STORES.TRANSACTION_TEMPLATES],
            id: invalidId as unknown as string,
          },
        ],
      },
    };
    await expect(importAllData(backup)).rejects.toThrow(/non-empty string/i);
    expect(await db.getAll(STORES.TRANSACTION_TEMPLATES)).toEqual([]);
    const queue = await db.getAll(STORES.SYNC_QUEUE);
    expect(
      queue.some(
        (entry) => (entry as { storeName?: string }).storeName === STORES.TRANSACTION_TEMPLATES,
      ),
    ).toBe(false);
  }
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

test('backup import normalizes missing cash-denomination accountId with safe fallback while preserving explicit null', async () => {
  const cashAccount = {
    id: 'cash-wallet-1',
    name: 'Cash Wallet',
    startingBalance: 100,
    sortOrder: 0,
    accountClass: 'asset',
    accountType: 'cash',
    includeInSpendableTotal: true,
    createdAt: 1,
    updatedAt: 1,
  };
  const backup: BackupData = {
    version: 2,
    exportedAt: '2026-12-31T00:00:00.000Z',
    data: {
      [STORES.ACCOUNTS]: [cashAccount],
      [STORES.CATEGORIES]: [],
      [STORES.TRANSACTIONS]: [],
      [STORES.CASH_DENOMINATIONS]: [
        { id: 'missing-scope', date: '2026-12-31', denomination: 100, count: 1 },
        { id: 'explicit-null', accountId: null, date: '2026-12-31', denomination: 50, count: 2 },
        { id: 'explicit-scope', accountId: 'other-account', date: '2026-12-31', denomination: 20, count: 3 },
      ],
      [STORES.PAYOUTS]: [],
      [STORES.BUDGET_TARGETS]: [],
    },
  };

  await importAllData(backup);
  const db = await getDB();
  expect(await db.get(STORES.CASH_DENOMINATIONS, 'missing-scope')).toMatchObject({
    accountId: 'cash-wallet-1',
  });
  expect(await db.get(STORES.CASH_DENOMINATIONS, 'explicit-null')).toMatchObject({
    accountId: null,
  });
  expect(await db.get(STORES.CASH_DENOMINATIONS, 'explicit-scope')).toMatchObject({
    accountId: 'other-account',
  });

  const exported = await exportAllData();
  expect(exported.data[STORES.CASH_DENOMINATIONS]).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'missing-scope', accountId: 'cash-wallet-1' }),
      expect.objectContaining({ id: 'explicit-null', accountId: null }),
      expect.objectContaining({ id: 'explicit-scope', accountId: 'other-account' }),
    ]),
  );
});
