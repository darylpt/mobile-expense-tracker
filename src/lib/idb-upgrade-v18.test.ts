// ============================================================
// idb-upgrade-v18.test.ts — v17 → v18 stores, CRUD, validation, UUID remap
// ============================================================

import 'fake-indexeddb/auto';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (val: unknown) => JSON.parse(JSON.stringify(val));
}

import { openDB, deleteDB } from 'idb';
import type { InstallmentBill, PayoutPlan } from '@/types';
import { DB_NAME, DB_VERSION, LAST_USER_STORAGE_KEY, STORES } from './constants';

const OLD_VERSION = 17;

async function seedV17Database(): Promise<void> {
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

  const account = {
    id: 'acct-v17',
    name: 'Cash v17',
    startingBalance: 1000,
    sortOrder: 0,
    accountClass: 'asset',
    accountType: 'cash',
    includeInSpendableTotal: true,
    creditLimit: null,
    statementDay: null,
    paymentDueDay: null,
    rollupGroup: null,
    createdAt: 1,
    updatedAt: 1,
  };
  const legacyPayout = {
    id: 'legacy-payout',
    date: '2026-06-01',
    totalAmount: 1000,
    splitMode: 'amount',
    splits: [{ person: 'Me', value: 1000 }],
  };
  await older.put(STORES.ACCOUNTS, account);
  await older.put(STORES.PAYOUTS, legacyPayout);
  older.close();
}

function payoutPlanInput(
  overrides: Partial<Omit<PayoutPlan, 'id' | 'createdAt' | 'updatedAt'>> = {},
): Omit<PayoutPlan, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    payoutDate: '2026-12-15',
    label: 'Dec 15 Payout',
    incomeSources: [{ id: 'inc-1', label: 'Salary', amount: 25000 }],
    allocations: [
      {
        id: 'alloc-1',
        label: 'Rent',
        accountId: 'acct-bank',
        amount: 10000,
        fractionLabel: '1/4',
        dueDay: 1,
        checked: false,
        includeInTransferChecklist: true,
      },
    ],
    savingsSplits: [
      { id: 'split-1', accountId: 'acct-sav', label: 'Emergency', pct: 50, checked: false },
    ],
    transferChecklistAccountId: 'acct-gotyme',
    notes: null,
    ...overrides,
  };
}

function installmentBillInput(
  overrides: Partial<Omit<InstallmentBill, 'id' | 'createdAt' | 'updatedAt'>> = {},
): Omit<InstallmentBill, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    accountId: 'acct-cc',
    billingDay: 5,
    purchaseDate: '2026-01-10',
    product: 'Phone',
    totalAmount: 12000,
    paidTerms: 0,
    totalTerms: 12,
    monthlyBill: 1000,
    sharedSplitRatio: 1,
    active: true,
    notes: null,
    ...overrides,
  };
}

beforeEach(async () => {
  await deleteDB(DB_NAME);
  localStorage.clear();
  localStorage.setItem(LAST_USER_STORAGE_KEY, 'user-v18');
  jest.resetModules();
});

test('v17 -> v18 adds stores and indexes while preserving existing data', async () => {
  await seedV17Database();

  const { getDB } = await import('./idb');
  const db = await getDB();
  try {
    expect(db.version).toBe(DB_VERSION);
    expect(db.version).toBe(18);
    expect(db.objectStoreNames.contains(STORES.PAYOUT_PLANS)).toBe(true);
    expect(db.objectStoreNames.contains(STORES.INSTALLMENT_BILLS)).toBe(true);

    const planIndexes = db.transaction(STORES.PAYOUT_PLANS).store.indexNames;
    expect(planIndexes.contains('by-payout-date')).toBe(true);
    const billIndexes = db.transaction(STORES.INSTALLMENT_BILLS).store.indexNames;
    expect(billIndexes.contains('by-account')).toBe(true);
    expect(billIndexes.contains('by-billing-day')).toBe(true);

    expect(await db.get(STORES.ACCOUNTS, 'acct-v17')).toMatchObject({
      name: 'Cash v17',
      startingBalance: 1000,
    });
    expect(await db.get(STORES.PAYOUTS, 'legacy-payout')).toMatchObject({
      id: 'legacy-payout',
      totalAmount: 1000,
    });
    expect(await db.getAll(STORES.PAYOUT_PLANS)).toEqual([]);
    expect(await db.getAll(STORES.INSTALLMENT_BILLS)).toEqual([]);
  } finally {
    db.close();
  }
});

test('payout plans and installment bills CRUD validate, sort, stamp and enqueue sync', async () => {
  const idb = await import('./idb');
  const db = await idb.getDB();
  try {
    // Unsorted insertion dates show getAllPayoutPlans sorts by payoutDate ASC.
    const later = await idb.addPayoutPlan(
      payoutPlanInput({ payoutDate: '2026-12-22', label: 'Dec 22' }),
    );
    const earlier = await idb.addPayoutPlan(
      payoutPlanInput({ payoutDate: '2026-12-15', label: 'Dec 15' }),
    );

    expect(later.id).toEqual(expect.any(String));
    expect(later.createdAt).toEqual(expect.any(Number));
    expect(later.updatedAt).toBe(later.createdAt);
    expect(later.allocations[0].linkedInstallmentAccountId).toBeUndefined();

    const plans = await idb.getAllPayoutPlans();
    expect(plans.map((entry) => entry.id)).toEqual([earlier.id, later.id]);

    const updatedPlan = await idb.updatePayoutPlan(later.id, {
      notes: 'Updated notes',
      allocations: [
        {
          ...later.allocations[0],
          checked: true,
          linkedInstallmentAccountId: 'acct-cc',
        },
      ],
    });
    expect(updatedPlan.notes).toBe('Updated notes');
    expect(updatedPlan.allocations[0].checked).toBe(true);
    expect(updatedPlan.allocations[0].linkedInstallmentAccountId).toBe('acct-cc');
    expect(updatedPlan.createdAt).toBe(later.createdAt);

    await idb.deletePayoutPlan(earlier.id);
    expect((await idb.getAllPayoutPlans()).map((entry) => entry.id)).toEqual([later.id]);

    // Installment bills sorted by billingDay ASC, purchaseDate ASC, createdAt ASC.
    const billLaterDay = await idb.addInstallmentBill(
      installmentBillInput({ billingDay: 15, purchaseDate: '2026-02-01', product: 'Laptop' }),
    );
    const billEarly = await idb.addInstallmentBill(
      installmentBillInput({ billingDay: 5, purchaseDate: '2026-01-10', product: 'Phone' }),
    );
    const billSameDayLaterPurchase = await idb.addInstallmentBill(
      installmentBillInput({ billingDay: 5, purchaseDate: '2026-03-01', product: 'Tablet' }),
    );

    const bills = await idb.getAllInstallmentBills();
    expect(bills.map((entry) => entry.id)).toEqual([
      billEarly.id,
      billSameDayLaterPurchase.id,
      billLaterDay.id,
    ]);
    expect(billEarly).toMatchObject({
      product: 'Phone',
      paidTerms: 0,
      sharedSplitRatio: 1,
      active: true,
      createdAt: expect.any(Number),
      updatedAt: expect.any(Number),
    });

    const updatedBill = await idb.updateInstallmentBill(billEarly.id, {
      paidTerms: 1,
      monthlyBill: 1000.5,
      sharedSplitRatio: 0.5,
    });
    expect(updatedBill).toMatchObject({
      paidTerms: 1,
      monthlyBill: 1000.5,
      sharedSplitRatio: 0.5,
    });

    await idb.deleteInstallmentBill(billLaterDay.id);
    expect((await idb.getAllInstallmentBills()).map((entry) => entry.id)).toEqual([
      billEarly.id,
      billSameDayLaterPurchase.id,
    ]);

    // Validation failures reject before writing or queueing.
    const queueBefore = (await db.getAll(STORES.SYNC_QUEUE)).length;
    await expect(
      idb.addPayoutPlan(payoutPlanInput({ payoutDate: '2026-02-30' })),
    ).rejects.toThrow(/date/i);
    await expect(
      idb.addPayoutPlan(
        payoutPlanInput({
          allocations: [
            { id: 'bad', label: 'Bad', accountId: null, amount: -5, checked: false },
          ],
        }),
      ),
    ).rejects.toThrow(/amount/i);
    await expect(
      idb.updatePayoutPlan(later.id, { payoutDate: 'not-a-date' }),
    ).rejects.toThrow(/date/i);

    await expect(
      idb.addInstallmentBill(installmentBillInput({ billingDay: 29 })),
    ).rejects.toThrow(/billing day/i);
    await expect(
      idb.addInstallmentBill(installmentBillInput({ paidTerms: 13, totalTerms: 12 })),
    ).rejects.toThrow(/paid terms/i);
    await expect(
      idb.addInstallmentBill(installmentBillInput({ sharedSplitRatio: 0 })),
    ).rejects.toThrow(/split ratio/i);
    await expect(
      idb.addInstallmentBill(installmentBillInput({ product: '   ' })),
    ).rejects.toThrow(/product/i);
    await expect(
      idb.updateInstallmentBill(billEarly.id, { billingDay: 0 }),
    ).rejects.toThrow(/billing day/i);
    expect((await db.getAll(STORES.SYNC_QUEUE)).length).toBe(queueBefore);

    // Queue entries carry full payloads and owner stamps for both stores.
    const queue = await db.getAll(STORES.SYNC_QUEUE);
    const planEntries = queue.filter((entry) => entry.storeName === STORES.PAYOUT_PLANS);
    expect(planEntries.map((entry) => entry.operation).sort()).toEqual(
      ['create', 'create', 'delete', 'update'].sort(),
    );
    expect(planEntries.every((entry) => entry.ownerId === 'user-v18')).toBe(true);
    const planUpdate = planEntries.find((entry) => entry.operation === 'update')!;
    expect(planUpdate.payload).toMatchObject({
      id: later.id,
      notes: 'Updated notes',
    });
    const planDelete = planEntries.find((entry) => entry.operation === 'delete')!;
    expect(planDelete).toMatchObject({ recordId: earlier.id, payload: null });

    const billEntries = queue.filter((entry) => entry.storeName === STORES.INSTALLMENT_BILLS);
    expect(billEntries.map((entry) => entry.operation).sort()).toEqual(
      ['create', 'create', 'create', 'delete', 'update'].sort(),
    );
    expect(
      billEntries.every(
        (entry) => entry.ownerId === 'user-v18' && entry.state === 'pending',
      ),
    ).toBe(true);
  } finally {
    db.close();
  }
});

test('ensureUuids remaps account references in installment bills and payout plans', async () => {
  const legacyAccountId = 'acct-legacy-cash';
  const billId = '11111111-1111-4111-8111-111111111111';
  const planId = '22222222-2222-4222-8222-222222222222';

  const idb = await import('./idb');
  const db = await idb.getDB();
  try {
    await db.put(STORES.ACCOUNTS, {
      id: legacyAccountId,
      name: 'Legacy Cash',
      startingBalance: 100,
      sortOrder: 0,
      accountClass: 'asset',
      accountType: 'cash',
      includeInSpendableTotal: true,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.put(STORES.INSTALLMENT_BILLS, {
      ...installmentBillInput({ accountId: legacyAccountId }),
      id: billId,
      createdAt: 1,
      updatedAt: 1,
    });
    const plan: PayoutPlan = {
      ...payoutPlanInput({
        transferChecklistAccountId: legacyAccountId,
        allocations: [
          {
            id: 'alloc-legacy',
            label: 'Rent',
            accountId: legacyAccountId,
            amount: 500,
            checked: false,
            linkedInstallmentAccountId: legacyAccountId,
          },
        ],
        savingsSplits: [
          { id: 'split-legacy', accountId: legacyAccountId, pct: 50, checked: false },
        ],
      }),
      id: planId,
      createdAt: 1,
      updatedAt: 2,
    };
    await db.put(STORES.PAYOUT_PLANS, plan);
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queued-plan',
      storeName: STORES.PAYOUT_PLANS,
      recordId: planId,
      operation: 'update',
      payload: plan,
      timestamp: 1,
      retryCount: 0,
    });
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queued-bill',
      storeName: STORES.INSTALLMENT_BILLS,
      recordId: billId,
      operation: 'update',
      payload: { ...installmentBillInput({ accountId: legacyAccountId }), id: billId, createdAt: 1, updatedAt: 1 },
      timestamp: 2,
      retryCount: 0,
    });

    await idb.ensureUuids();

    const accounts = await db.getAll(STORES.ACCOUNTS);
    expect(accounts).toHaveLength(1);
    const newAccountId = accounts[0].id;
    expect(newAccountId).not.toBe(legacyAccountId);
    expect(newAccountId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    const savedBill = (await db.get(STORES.INSTALLMENT_BILLS, billId)) as InstallmentBill;
    expect(savedBill.accountId).toBe(newAccountId);

    const savedPlan = (await db.get(STORES.PAYOUT_PLANS, planId)) as PayoutPlan;
    expect(savedPlan.transferChecklistAccountId).toBe(newAccountId);
    expect(savedPlan.allocations[0].accountId).toBe(newAccountId);
    expect(savedPlan.allocations[0].linkedInstallmentAccountId).toBe(newAccountId);
    expect(savedPlan.savingsSplits[0].accountId).toBe(newAccountId);

    const queuedPlan = (await db.get(STORES.SYNC_QUEUE, 'queued-plan')) as {
      payload: PayoutPlan;
    };
    expect(queuedPlan.payload.transferChecklistAccountId).toBe(newAccountId);
    expect(queuedPlan.payload.allocations[0].accountId).toBe(newAccountId);
    expect(queuedPlan.payload.allocations[0].linkedInstallmentAccountId).toBe(newAccountId);
    expect(queuedPlan.payload.savingsSplits[0].accountId).toBe(newAccountId);

    const queuedBill = (await db.get(STORES.SYNC_QUEUE, 'queued-bill')) as {
      payload: { accountId: string };
    };
    expect(queuedBill.payload.accountId).toBe(newAccountId);
  } finally {
    db.close();
  }
});

test('resyncAll enqueues accounts before payout plans and installment bills', async () => {
  const idb = await import('./idb');
  const db = await idb.getDB();
  try {
    const accountId = '33333333-3333-4333-8333-333333333333';
    await db.put(STORES.ACCOUNTS, {
      id: accountId,
      name: 'Main Bank',
      startingBalance: 100,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    const planId = '44444444-4444-4444-8444-444444444444';
    await db.put(STORES.PAYOUT_PLANS, {
      ...payoutPlanInput(),
      id: planId,
      createdAt: 1,
      updatedAt: 1,
    });
    const billId = '55555555-5555-4555-8555-555555555555';
    await db.put(STORES.INSTALLMENT_BILLS, {
      ...installmentBillInput({ accountId }),
      id: billId,
      createdAt: 1,
      updatedAt: 1,
    });

    const result = await idb.resyncAll();
    expect(result.enqueued).toBeGreaterThanOrEqual(3);

    const queue = (await db.getAll(STORES.SYNC_QUEUE)).sort(
      (a, b) => a.timestamp - b.timestamp,
    );
    const accountIndex = queue.findIndex((entry) => entry.storeName === STORES.ACCOUNTS);
    const planIndex = queue.findIndex(
      (entry) => entry.storeName === STORES.PAYOUT_PLANS && entry.recordId === planId,
    );
    const billIndex = queue.findIndex(
      (entry) => entry.storeName === STORES.INSTALLMENT_BILLS && entry.recordId === billId,
    );
    expect(accountIndex).toBeGreaterThanOrEqual(0);
    expect(planIndex).toBeGreaterThan(accountIndex);
    expect(billIndex).toBeGreaterThan(accountIndex);
  } finally {
    db.close();
  }
});
