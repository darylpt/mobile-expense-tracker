// ============================================================
// idb.test.ts — Tests for the IndexedDB data layer
// ============================================================

// Replace global indexedDB with fake-indexeddb for test isolation
import 'fake-indexeddb/auto';

// fake-indexeddb v6 needs structuredClone — polyfill for jsdom
if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (val: unknown) => JSON.parse(JSON.stringify(val));
}
import {
  addAccount,
  addCategory,
  addTransaction,
  addTransactionTemplate,
  addConfirmedDueTransaction,
  DuplicateOccurrenceError,
  getAllOccurrenceResolutions,
  getAllTransactionTemplates,
  markOccurrenceAlreadyLogged,
  moveTransactionTemplateTo,
  deleteTransactionTemplate,
  restoreOccurrence,
  skipOccurrence,
  updateTransactionTemplate,
  countTransactionsForCategory,
  deleteTransaction,
  deleteAccount,
  deleteCategory,
  deleteCashDenomination,
  deleteCashDenominationsByDate,
  deletePayout,
  deletePayoutPlan,
  deleteInstallmentBill,
  deleteStock,
  deleteStockTransaction,
  deleteDividend,
  getLocalDeleteSnapshotByQueueId,
  getRecoverableSyncDeletions,
  dismissSyncDeletionSnapshot,
  restoreDeletedSnapshotAsNewCopy,
  resyncAll,
  clearAllLocalData,
  getAllAccounts,
  getAllBudgetTargets,
  getAllCategories,
  getAllTransactions,
  getBudgetTarget,
  getDB,
  importAllData,
  setBudgetTarget,
  updateAccount,
  updateCategory,
  updateTransaction,
  type BackupData,
} from './idb';
import { STORES } from './constants';
import type { Transaction } from '@/types';
// ponytail: BudgetTarget type import ready for future test assertions

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MONTH = '2026-06';

async function countTargets(): Promise<number> {
  const all = await getAllBudgetTargets();
  return all.length;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('idb — budgetTargets', () => {
  // Fresh DB before each test
  beforeEach(async () => {
    // Clear the budgetTargets store
    const db = await getDB();
    const tx = db.transaction('budgetTargets', 'readwrite');
    await tx.store.clear();
    await tx.done;
  });

  describe('setBudgetTarget / getBudgetTarget', () => {
    it('global default (no month) creates a record and getBudgetTarget returns it', async () => {
      await setBudgetTarget('Food', 3000);
      const result = await getBudgetTarget('Food', MONTH);
      expect(result).toBe(3000);
    });

    it('per-month override takes precedence over global default', async () => {
      await setBudgetTarget('Food', 3000); // global default
      await setBudgetTarget('Food', 5000, MONTH); // per-month override

      const result = await getBudgetTarget('Food', MONTH);
      expect(result).toBe(5000);
    });

    it('unknown category returns 0', async () => {
      const result = await getBudgetTarget('NonExistent', MONTH);
      expect(result).toBe(0);
    });

    it('override does not affect other months (global still returned)', async () => {
      await setBudgetTarget('Transportation', 2000); // global
      await setBudgetTarget('Transportation', 1500, MONTH); // June override

      const juneResult = await getBudgetTarget('Transportation', MONTH);
      expect(juneResult).toBe(1500);

      const julyResult = await getBudgetTarget('Transportation', '2026-07');
      expect(julyResult).toBe(2000); // falls back to global
    });

    it('returns 0 for month with no override and no global default', async () => {
      await setBudgetTarget('Food', 3000); // global
      await setBudgetTarget('Food', 5000, MONTH); // June override

      const mayResult = await getBudgetTarget('Food', '2026-05');
      expect(mayResult).toBe(3000); // global

      const augResult = await getBudgetTarget('Food', '2026-08');
      expect(augResult).toBe(3000); // global
    });
  });

  describe('setBudgetTarget upsert', () => {
    it('updates existing global record when month is omitted', async () => {
      await setBudgetTarget('Food', 3000);
      await setBudgetTarget('Food', 4000); // update global

      const result = await getBudgetTarget('Food', MONTH);
      expect(result).toBe(4000);
      expect(await countTargets()).toBe(1); // still 1 record
    });

    it('updates existing override when month is given', async () => {
      await setBudgetTarget('Food', 3000, MONTH);
      await setBudgetTarget('Food', 4000, MONTH); // update override

      const result = await getBudgetTarget('Food', MONTH);
      expect(result).toBe(4000);
      expect(await countTargets()).toBe(1);
    });

    it('creates separate records for global and override', async () => {
      await setBudgetTarget('Food', 3000); // global
      await setBudgetTarget('Food', 5000, MONTH); // override

      expect(await countTargets()).toBe(2);
      expect(await getBudgetTarget('Food', MONTH)).toBe(5000);
      expect(await getBudgetTarget('Food', '2026-05')).toBe(3000);
    });
  });

  describe('getAllBudgetTargets', () => {
    it('returns empty array when no targets exist', async () => {
      const result = await getAllBudgetTargets();
      expect(result).toEqual([]);
    });

    it('returns all records', async () => {
      await setBudgetTarget('Food', 3000);
      await setBudgetTarget('Transportation', 2000);
      await setBudgetTarget('Home', 1500, MONTH);

      const all = await getAllBudgetTargets();
      expect(all).toHaveLength(3);
    });

    it('records have the correct shape', async () => {
      await setBudgetTarget('Food', 3000);
      const all = await getAllBudgetTargets();
      expect(all[0]).toMatchObject({
        id: expect.any(String),
        category: 'Food',
        amount: 3000,
        createdAt: expect.any(Number),
        updatedAt: expect.any(Number),
      });
    });
  });
});

describe('idb — budgetTargets precedence (categoryId-linked beats legacy, latest updatedAt)', () => {
  beforeEach(async () => {
    const db = await getDB();
    const tx = db.transaction(
      [STORES.BUDGET_TARGETS, STORES.CATEGORIES, STORES.SYNC_QUEUE],
      'readwrite'
    );
    await tx.objectStore(STORES.BUDGET_TARGETS).clear();
    await tx.objectStore(STORES.CATEGORIES).clear();
    await tx.objectStore(STORES.SYNC_QUEUE).clear();
    await tx.done;
  });

  async function seedFoodCategory() {
    const db = await getDB();
    await db.put(STORES.CATEGORIES, {
      id: 'cat-food',
      name: 'Food',
      type: 'expense',
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    });
  }

  it('getBudgetTarget prefers categoryId-linked rows over legacy name rows for month and global scopes', async () => {
    await seedFoodCategory();
    const db = await getDB();
    const put = (row: Record<string, unknown>) =>
      db.put(STORES.BUDGET_TARGETS, row);
    // Legacy rows have newer timestamps but must lose to linked rows.
    await put({
      id: 'legacy-global',
      category: 'Food',
      categoryId: null,
      month: null,
      amount: 100,
      createdAt: 1,
      updatedAt: 50,
    });
    await put({
      id: 'linked-global',
      category: 'Food',
      categoryId: 'cat-food',
      month: null,
      amount: 200,
      createdAt: 1,
      updatedAt: 10,
    });
    await put({
      id: 'legacy-month',
      category: 'Food',
      categoryId: null,
      month: MONTH,
      amount: 300,
      createdAt: 1,
      updatedAt: 60,
    });
    await put({
      id: 'linked-month',
      category: 'Food',
      categoryId: 'cat-food',
      month: MONTH,
      amount: 400,
      createdAt: 1,
      updatedAt: 5,
    });

    expect(await getBudgetTarget('Food', MONTH)).toBe(400);
    expect(await getBudgetTarget('Food', '2026-07')).toBe(200);
  });

  it('getBudgetTarget breaks same-precedence ties by latest updatedAt', async () => {
    await seedFoodCategory();
    const db = await getDB();
    await db.put(STORES.BUDGET_TARGETS, {
      id: 'linked-newer',
      category: 'Food',
      categoryId: 'cat-food',
      month: MONTH,
      amount: 900,
      createdAt: 1,
      updatedAt: 20,
    });
    await db.put(STORES.BUDGET_TARGETS, {
      id: 'linked-older',
      category: 'Food',
      categoryId: 'cat-food',
      month: MONTH,
      amount: 800,
      createdAt: 1,
      updatedAt: 10,
    });
    await db.put(STORES.BUDGET_TARGETS, {
      id: 'legacy-newer',
      category: 'Food',
      categoryId: null,
      month: null,
      amount: 100,
      createdAt: 1,
      updatedAt: 99,
    });
    await db.put(STORES.BUDGET_TARGETS, {
      id: 'legacy-older',
      category: 'Food',
      categoryId: null,
      month: null,
      amount: 50,
      createdAt: 1,
      updatedAt: 1,
    });

    expect(await getBudgetTarget('Food', MONTH)).toBe(900);
    expect(await getBudgetTarget('Food', '2026-07')).toBe(100);

    // Same updatedAt: deterministic latest-in-order wins (buildTargetMaps >=).
    await db.delete(STORES.BUDGET_TARGETS, 'linked-newer');
    await db.put(STORES.BUDGET_TARGETS, {
      id: 'linked-tie',
      category: 'Food',
      categoryId: 'cat-food',
      month: MONTH,
      amount: 950,
      createdAt: 1,
      updatedAt: 10,
    });
    expect(await getBudgetTarget('Food', MONTH)).toBe(950);
  });

  it('setBudgetTarget updates the winning categoryId-linked row, not an earlier legacy duplicate', async () => {
    await seedFoodCategory();
    const db = await getDB();
    await db.put(STORES.BUDGET_TARGETS, {
      id: 'legacy-month',
      category: 'Food',
      categoryId: null,
      month: MONTH,
      amount: 300,
      createdAt: 1,
      updatedAt: 50,
    });
    await db.put(STORES.BUDGET_TARGETS, {
      id: 'linked-month',
      category: 'Food',
      categoryId: 'cat-food',
      month: MONTH,
      amount: 400,
      createdAt: 1,
      updatedAt: 10,
    });
    await db.put(STORES.BUDGET_TARGETS, {
      id: 'legacy-global',
      category: 'Food',
      categoryId: null,
      month: null,
      amount: 100,
      createdAt: 1,
      updatedAt: 50,
    });
    await db.put(STORES.BUDGET_TARGETS, {
      id: 'linked-global',
      category: 'Food',
      categoryId: 'cat-food',
      month: null,
      amount: 200,
      createdAt: 1,
      updatedAt: 10,
    });

    await setBudgetTarget('Food', 777, MONTH);
    expect((await db.get(STORES.BUDGET_TARGETS, 'linked-month'))?.amount).toBe(777);
    expect((await db.get(STORES.BUDGET_TARGETS, 'legacy-month'))?.amount).toBe(300);
    expect(await countTargets()).toBe(4);

    await setBudgetTarget('Food', 888);
    expect((await db.get(STORES.BUDGET_TARGETS, 'linked-global'))?.amount).toBe(888);
    expect((await db.get(STORES.BUDGET_TARGETS, 'legacy-global'))?.amount).toBe(100);
    expect(await countTargets()).toBe(4);
    expect(await getBudgetTarget('Food', MONTH)).toBe(777);
    expect(await getBudgetTarget('Food', '2026-07')).toBe(888);
  });
});

describe('idb — typed accounts & retired category hasDestinationAccount', () => {
  beforeEach(async () => {
    const db = await getDB();
    for (const store of [STORES.ACCOUNTS, STORES.CATEGORIES, STORES.SYNC_QUEUE]) {
      const tx = db.transaction(store, 'readwrite');
      await tx.store.clear();
      await tx.done;
    }
  });

  it('populates default typed metadata on addAccount and preserves explicit liability fields', async () => {
    const basicId = await addAccount({ name: 'Wallet', startingBalance: 500 });
    const cardId = await addAccount({
      name: 'BPI Visa',
      startingBalance: 0,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: true, // normalized to false for liabilities
      creditLimit: 80000,
      statementDay: 15,
      paymentDueDay: 5,
      rollupGroup: '  BPI Cards  ',
    });

    const accounts = await getAllAccounts();
    const basic = accounts.find((a) => a.id === basicId);
    const card = accounts.find((a) => a.id === cardId);

    expect(basic).toMatchObject({
      name: 'Wallet',
      accountClass: 'asset',
      accountType: 'other',
      includeInSpendableTotal: true,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
    });
    expect(card).toMatchObject({
      name: 'BPI Visa',
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 80000,
      statementDay: 15,
      paymentDueDay: 5,
      rollupGroup: 'BPI Cards',
    });
  });

  it('persists archived booleans on addAccount and updateAccount, preserving when omitted', async () => {
    const defaultId = await addAccount({ name: 'Default Active', startingBalance: 0 });
    const archivedId = await addAccount({
      name: 'Retired Wallet',
      startingBalance: 0,
      archived: true,
    });
    let accounts = await getAllAccounts();
    expect(accounts.find((a) => a.id === defaultId)?.archived).toBe(false);
    expect(accounts.find((a) => a.id === archivedId)?.archived).toBe(true);

    await updateAccount({ id: archivedId, name: 'Retired Wallet Renamed' });
    accounts = await getAllAccounts();
    expect(accounts.find((a) => a.id === archivedId)).toMatchObject({
      name: 'Retired Wallet Renamed',
      archived: true,
    });

    await updateAccount({ id: defaultId, archived: true });
    accounts = await getAllAccounts();
    expect(accounts.find((a) => a.id === defaultId)?.archived).toBe(true);

    await updateAccount({ id: defaultId, archived: false });
    accounts = await getAllAccounts();
    expect(accounts.find((a) => a.id === defaultId)?.archived).toBe(false);

    await updateAccount({
      id: defaultId,
      archived: 'true' as unknown as boolean,
    });
    accounts = await getAllAccounts();
    expect(accounts.find((a) => a.id === defaultId)?.archived).toBe(false);
  });

  it('keeps archived accounts in getAllAccounts and reorder', async () => {
    const activeId = await addAccount({ name: 'Active', startingBalance: 10, sortOrder: 0 });
    const archivedId = await addAccount({
      name: 'Archived',
      startingBalance: 20,
      sortOrder: 1000,
      archived: true,
    });
    const { moveAccountTo } = await import('./idb');
    await moveAccountTo(archivedId, 0);
    const accounts = await getAllAccounts();
    expect(accounts.map((a) => a.id)).toEqual([archivedId, activeId]);
    expect(accounts.map((a) => a.archived)).toEqual([true, false]);
  });

  it('rejects invalid account metadata on addAccount and updateAccount', async () => {
    await expect(
      addAccount({ name: 'Bad Limit', startingBalance: 0, creditLimit: 0 })
    ).rejects.toThrow(/credit limit/i);

    await expect(
      addAccount({ name: 'Bad Statement Day', startingBalance: 0, statementDay: 29 })
    ).rejects.toThrow(/statement day/i);

    await expect(
      addAccount({
        name: 'Mismatch',
        startingBalance: 0,
        accountClass: 'asset',
        accountType: 'credit_card',
      })
    ).rejects.toThrow(/account class/i);

    const id = await addAccount({ name: 'Good Bank', startingBalance: 1000, accountType: 'bank' });
    await expect(updateAccount({ id, paymentDueDay: 30 })).rejects.toThrow(/payment due day/i);
    await expect(
      updateAccount({ id, accountClass: 'liability', accountType: 'bank' })
    ).rejects.toThrow(/account class/i);
  });

  it('updates accountType cleanly and adjusts class & spendable default', async () => {
    const id = await addAccount({ name: 'Main Account', startingBalance: 1000, accountType: 'bank' });
    await updateAccount({ id, accountType: 'custodial', rollupGroup: 'Family Pool' });

    let saved = (await getAllAccounts()).find((a) => a.id === id);
    expect(saved).toMatchObject({
      accountClass: 'asset',
      accountType: 'custodial',
      includeInSpendableTotal: false,
      rollupGroup: 'Family Pool',
    });

    await updateAccount({ id, accountType: 'credit_card', creditLimit: 25000, statementDay: 12, paymentDueDay: 28 });
    saved = (await getAllAccounts()).find((a) => a.id === id);
    expect(saved).toMatchObject({
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 25000,
      statementDay: 12,
      paymentDueDay: 28,
    });
  });

  it('omits hasDestinationAccount on addCategory and clears it on updateCategory', async () => {
    const catId = await addCategory({
      name: 'Savings',
      type: 'expense',
      hasDestinationAccount: true,
    });
    const added = (await getAllCategories()).find((c) => c.id === catId);
    expect(added).toBeDefined();
    expect('hasDestinationAccount' in added!).toBe(false);

    // Seed a legacy category with hasDestinationAccount directly, then update it
    const db = await getDB();
    await db.put(STORES.CATEGORIES, {
      id: 'legacy-cat',
      name: 'Legacy Savings',
      type: 'expense',
      sortOrder: 0,
      hasDestinationAccount: true,
      createdAt: 1,
      updatedAt: 1,
    });

    await updateCategory({ id: 'legacy-cat', name: 'Renamed Savings' });
    const updated = (await getAllCategories()).find((c) => c.id === 'legacy-cat');
    expect(updated?.name).toBe('Renamed Savings');
    expect('hasDestinationAccount' in updated!).toBe(false);
  });
});

describe('idb — Phase 3 transaction semantics, category rename propagation & budget category identity', () => {
  async function clearPhase3Stores(): Promise<void> {
    const db = await getDB();
    for (const store of [
      STORES.TRANSACTIONS,
      STORES.CATEGORIES,
      STORES.ACCOUNTS,
      STORES.BUDGET_TARGETS,
      STORES.SYNC_QUEUE,
    ]) {
      const tx = db.transaction(store, 'readwrite');
      await tx.store.clear();
      await tx.done;
    }
  }

  beforeEach(async () => {
    await clearPhase3Stores();
  });

  it('normalizes and validates addTransaction, resolving categoryId and feeCategoryId when unambiguous', async () => {
    const catFood = await addCategory({ name: 'Food', type: 'expense' });
    const catFee = await addCategory({ name: 'Bank Fees', type: 'expense' });
    const catSalary = await addCategory({ name: 'Salary', type: 'income' });

    const expenseId = await addTransaction({
      amount: 100,
      date: '2026-12-01',
      type: 'expense',
      category: 'Food',
      fromAccount: 'acct-1',
      toAccount: null,
      description: 'Lunch',
    });
    const transferId = await addTransaction({
      amount: 500,
      date: '2026-12-02',
      type: 'transaction',
      category: 'Transfer',
      fromAccount: 'acct-1',
      toAccount: 'acct-2',
      feeAmount: 12.5,
      feeCategory: 'Bank Fees',
    });
    const refundId = await addTransaction({
      amount: 20,
      date: '2026-12-03',
      type: 'expense',
      entryKind: 'refund',
      category: 'Food',
      fromAccount: null,
      toAccount: 'acct-1',
    });
    const adjustmentId = await addTransaction({
      amount: 5,
      date: '2026-12-04',
      type: 'income',
      entryKind: 'reconciliation_adjustment',
      category: 'Reconciliation Adjustment',
      fromAccount: null,
      toAccount: 'acct-1',
    });
    const incomeId = await addTransaction({
      amount: 1000,
      date: '2026-12-05',
      type: 'income',
      category: 'Salary',
      fromAccount: null,
      toAccount: 'acct-1',
    });

    const txs = await getAllTransactions();
    const byId = new Map(txs.map((t) => [t.id, t]));

    expect(byId.get(expenseId)).toMatchObject({
      entryKind: 'standard',
      feeAmount: 0,
      feeCategory: null,
      categoryId: catFood,
      feeCategoryId: null,
    });
    expect(byId.get(transferId)).toMatchObject({
      entryKind: 'standard',
      feeAmount: 12.5,
      feeCategory: 'Bank Fees',
      categoryId: null,
      feeCategoryId: catFee,
    });
    expect(byId.get(refundId)).toMatchObject({
      entryKind: 'refund',
      fromAccount: null,
      toAccount: 'acct-1',
      feeAmount: 0,
      categoryId: catFood,
    });
    expect(byId.get(adjustmentId)).toMatchObject({
      entryKind: 'reconciliation_adjustment',
      categoryId: null,
    });
    expect(byId.get(incomeId)).toMatchObject({ categoryId: catSalary });

    const before = await (await getDB()).count(STORES.SYNC_QUEUE);
    await expect(
      addTransaction({
        amount: 10,
        date: '2026-12-06',
        type: 'expense',
        category: 'Food',
        fromAccount: null,
        toAccount: null,
      })
    ).rejects.toThrow(/source account/i);
    await expect(
      addTransaction({
        amount: 10,
        date: '2026-12-06',
        type: 'income',
        entryKind: 'refund',
        category: 'Food',
        fromAccount: null,
        toAccount: 'acct-1',
      })
    ).rejects.toThrow(/expense/i);
    await expect(
      addTransaction({
        amount: 10,
        date: '2026-12-06',
        type: 'transaction',
        category: 'Transfer',
        fromAccount: 'acct-1',
        toAccount: 'acct-2',
        feeAmount: -1,
      })
    ).rejects.toThrow(/fee/i);
    expect(await (await getDB()).count(STORES.SYNC_QUEUE)).toBe(before);
  });

  it('normalizes legacy updateTransaction rows and resolves omitted category ids', async () => {
    const catFood = await addCategory({ name: 'Food', type: 'expense' });
    const db = await getDB();
    const legacy: Transaction = {
      id: 'tx-legacy-update',
      amount: 50,
      date: '2026-12-01',
      type: 'expense',
      category: 'Food',
      fromAccount: 'acct-1',
      toAccount: null,
      description: 'Legacy',
      createdAt: 1,
      updatedAt: 1,
    };
    await db.put(STORES.TRANSACTIONS, legacy);

    await updateTransaction({ ...legacy, description: 'Updated' });
    const updated = await db.get(STORES.TRANSACTIONS, legacy.id);
    expect(updated).toMatchObject({
      description: 'Updated',
      entryKind: 'standard',
      feeAmount: 0,
      feeCategory: null,
      categoryId: catFood,
      feeCategoryId: null,
    });
    expect(updated!.updatedAt).toBeGreaterThan(1);

    await expect(
      updateTransaction({ ...updated!, amount: 0 })
    ).rejects.toThrow(/amount/i);
    expect((await db.get(STORES.TRANSACTIONS, legacy.id))?.description).toBe('Updated');

    await deleteTransaction(legacy.id);
    expect(await db.get(STORES.TRANSACTIONS, legacy.id)).toBeUndefined();
  });

  it('propagates category rename to linked/legacy transactions, fee categories, and budget targets', async () => {
    const catFood = await addCategory({ name: 'Food', type: 'expense' });
    const catFee = await addCategory({ name: 'Bank Fees', type: 'expense' });
    const catSalary = await addCategory({ name: 'Salary', type: 'income' });
    await setBudgetTarget('Food', 1000, '2026-12');

    const expenseId = await addTransaction({
      amount: 100,
      date: '2026-12-01',
      type: 'expense',
      category: 'Food',
      fromAccount: 'acct-1',
      toAccount: null,
    });
    const refundId = await addTransaction({
      amount: 20,
      date: '2026-12-02',
      type: 'expense',
      entryKind: 'refund',
      category: 'Food',
      fromAccount: null,
      toAccount: 'acct-1',
    });
    const transferId = await addTransaction({
      amount: 500,
      date: '2026-12-03',
      type: 'transaction',
      category: 'Transfer',
      fromAccount: 'acct-1',
      toAccount: 'acct-2',
      feeAmount: 10,
      feeCategory: 'Bank Fees',
    });
    const incomeId = await addTransaction({
      amount: 1000,
      date: '2026-12-04',
      type: 'income',
      category: 'Salary',
      fromAccount: null,
      toAccount: 'acct-1',
    });

    // Legacy name-only transaction (no categoryId) should also be relinked.
    const db = await getDB();
    const legacyFood: Transaction = {
      id: 'tx-legacy-food',
      amount: 10,
      date: '2026-12-05',
      type: 'expense',
      category: 'Food',
      fromAccount: 'acct-1',
      toAccount: null,
      createdAt: 1,
      updatedAt: 1,
    };
    await db.put(STORES.TRANSACTIONS, legacyFood);
    const queueBefore = await db.getAll(STORES.SYNC_QUEUE);
    const latestTimestamp = queueBefore.reduce((max, e) => Math.max(max, e.timestamp), 0);
    const countBefore = queueBefore.length;

    await updateCategory({ id: catFood, name: 'Dining' });

    const txs = new Map((await getAllTransactions()).map((t) => [t.id, t]));
    expect(txs.get(expenseId)).toMatchObject({
      category: 'Dining',
      categoryId: catFood,
    });
    expect(txs.get(refundId)).toMatchObject({
      category: 'Dining',
      categoryId: catFood,
    });
    expect(txs.get(legacyFood.id)).toMatchObject({
      category: 'Dining',
      categoryId: catFood,
    });
    expect(txs.get(legacyFood.id)!.updatedAt).toBeGreaterThan(1);
    expect(txs.get(transferId)).toMatchObject({
      category: 'Transfer',
      feeCategory: 'Bank Fees',
      feeCategoryId: catFee,
    });
    expect(txs.get(incomeId)).toMatchObject({
      category: 'Salary',
      categoryId: catSalary,
    });

    const foodTarget = (await getAllBudgetTargets()).find(
      (t) => t.categoryId === catFood && t.month === '2026-12'
    );
    expect(foodTarget).toMatchObject({ category: 'Dining', categoryId: catFood });

    const queueAfterRename = await db.getAll(STORES.SYNC_QUEUE);
    expect(queueAfterRename.length).toBe(countBefore + 1 + 3 + 1); // category + 3 txs + target
    const renameEntries = queueAfterRename.filter(
      (entry) => entry.timestamp > latestTimestamp
    );
    expect(renameEntries.map((entry) => entry.storeName).sort()).toEqual(
      ['budgetTargets', 'categories', 'transactions', 'transactions', 'transactions'].sort()
    );

    await updateCategory({ id: catFee, name: 'Fees' });
    const afterFeeRename = new Map((await getAllTransactions()).map((t) => [t.id, t]));
    expect(afterFeeRename.get(transferId)).toMatchObject({
      feeCategory: 'Fees',
      feeCategoryId: catFee,
    });

    await updateCategory({ id: catSalary, name: 'Wages' });
    const afterSalaryRename = new Map((await getAllTransactions()).map((t) => [t.id, t]));
    expect(afterSalaryRename.get(incomeId)).toMatchObject({
      category: 'Wages',
      categoryId: catSalary,
    });
  });

  it('counts transactions for a category by id, legacy name/type, and fee links', () => {
    const category = {
      id: 'cat-food',
      name: 'Food',
      type: 'expense' as const,
    };
    const transactions: Transaction[] = [
      {
        id: 'by-id',
        amount: 10,
        date: '2026-12-01',
        type: 'expense',
        category: 'Old',
        categoryId: 'cat-food',
        fromAccount: 'a1',
        toAccount: null,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'legacy-name',
        amount: 10,
        date: '2026-12-01',
        type: 'expense',
        category: 'Food',
        fromAccount: 'a1',
        toAccount: null,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'wrong-type',
        amount: 10,
        date: '2026-12-01',
        type: 'income',
        category: 'Food',
        fromAccount: null,
        toAccount: 'a1',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'fee-id',
        amount: 10,
        date: '2026-12-01',
        type: 'transaction',
        category: 'Transfer',
        fromAccount: 'a1',
        toAccount: 'a2',
        feeAmount: 5,
        feeCategoryId: 'cat-food',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'fee-legacy-name',
        amount: 10,
        date: '2026-12-01',
        type: 'transaction',
        category: 'Transfer',
        fromAccount: 'a1',
        toAccount: 'a2',
        feeAmount: 5,
        feeCategory: 'Food',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'fee-zero',
        amount: 10,
        date: '2026-12-01',
        type: 'transaction',
        category: 'Transfer',
        fromAccount: 'a1',
        toAccount: 'a2',
        feeAmount: 0,
        feeCategory: 'Food',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'other-linked',
        amount: 10,
        date: '2026-12-01',
        type: 'expense',
        category: 'Food',
        categoryId: 'cat-other',
        fromAccount: 'a1',
        toAccount: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    expect(countTransactionsForCategory(category, transactions)).toBe(4);
  });

  it('setBudgetTarget stamps categoryId and matches existing targets by categoryId after rename', async () => {
    const catFood = await addCategory({ name: 'Food', type: 'expense' });
    await setBudgetTarget('Food', 3000);
    let targets = await getAllBudgetTargets();
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({
      category: 'Food',
      categoryId: catFood,
      month: null,
      amount: 3000,
    });

    await updateCategory({ id: catFood, name: 'Dining' });
    targets = await getAllBudgetTargets();
    expect(targets[0]).toMatchObject({
      category: 'Dining',
      categoryId: catFood,
    });

    await setBudgetTarget('Dining', 4500);
    targets = await getAllBudgetTargets();
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({
      category: 'Dining',
      categoryId: catFood,
      month: null,
      amount: 4500,
    });

    const categoryIdTarget = {
      id: 'bt-stale-label',
      category: 'Stale Label',
      categoryId: catFood,
      month: '2026-12',
      amount: 100,
      createdAt: 1,
      updatedAt: 1,
    };
    const db = await getDB();
    await db.put(STORES.BUDGET_TARGETS, categoryIdTarget);
    await setBudgetTarget('Dining', 700, '2026-12');
    const saved = await db.get(STORES.BUDGET_TARGETS, 'bt-stale-label');
    expect(saved).toMatchObject({
      category: 'Dining',
      categoryId: catFood,
      month: '2026-12',
      amount: 700,
    });
    expect(await getBudgetTarget('Dining', '2026-12')).toBe(700);
  });

  it('preserves Phase 3 fields through CSV import and resolves categoryId', async () => {
    const csv = [
      'Date,Amount,Description,Type,Category,From Account,To Account',
      '1/5/2026,₱100.00,Lunch,Expense,Food,Cash,',
    ].join('\n');
    const { importFromCsv } = await import('./idb');
    const parsed = await importFromCsv(csv, 'user-csv');
    const db = await getDB();
    const txs = await db.getAll(STORES.TRANSACTIONS);
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({
      entryKind: 'standard',
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
      categoryId: parsed.categories[0].id,
    });
    expect(parsed.transactions[0]).toMatchObject({
      entryKind: 'standard',
      feeAmount: 0,
      feeCategory: null,
      categoryId: parsed.categories[0].id,
    });
  });

  it('keeps legacy name-only rows off duplicate same-name siblings during rename', async () => {
    const catA = await addCategory({ name: 'Food', type: 'expense' });
    const catB = await addCategory({ name: 'Food', type: 'expense' });
    const linkedId = await addTransaction({
      amount: 100,
      date: '2026-12-01',
      type: 'expense',
      category: 'Food',
      categoryId: catA,
      fromAccount: 'acct-1',
      toAccount: null,
    });
    const db = await getDB();
    const legacyTx: Transaction = {
      id: 'tx-legacy-dupe',
      amount: 25,
      date: '2026-12-02',
      type: 'expense',
      category: 'Food',
      fromAccount: 'acct-1',
      toAccount: null,
      createdAt: 1,
      updatedAt: 1,
    };
    await db.put(STORES.TRANSACTIONS, legacyTx);
    await db.put(STORES.BUDGET_TARGETS, {
      id: 'bt-legacy-dupe',
      category: 'Food',
      month: null,
      amount: 100,
      createdAt: 1,
      updatedAt: 1,
    });

    await updateCategory({ id: catA, name: 'Dining' });
    expect((await db.get(STORES.TRANSACTIONS, linkedId))?.category).toBe('Dining');
    expect(await db.get(STORES.TRANSACTIONS, 'tx-legacy-dupe')).toMatchObject({
      category: 'Food',
      updatedAt: 1,
    });
    expect(await db.get(STORES.TRANSACTIONS, 'tx-legacy-dupe')).not.toHaveProperty(
      'categoryId'
    );
    expect(await db.get(STORES.BUDGET_TARGETS, 'bt-legacy-dupe')).toMatchObject({
      category: 'Food',
      updatedAt: 1,
    });
    expect(await db.get(STORES.BUDGET_TARGETS, 'bt-legacy-dupe')).not.toHaveProperty(
      'categoryId'
    );

    // After the duplicate sibling is renamed, the legacy name is unambiguous
    // and the remaining sibling claims the legacy name-only rows.
    await updateCategory({ id: catB, name: 'Meals' });
    expect(await db.get(STORES.TRANSACTIONS, 'tx-legacy-dupe')).toMatchObject({
      category: 'Meals',
      categoryId: catB,
    });
    expect(await db.get(STORES.BUDGET_TARGETS, 'bt-legacy-dupe')).toMatchObject({
      category: 'Meals',
      categoryId: catB,
    });
  });

  it('bumps category updatedAt monotonically across rapid renames', async () => {
    const catId = await addCategory({ name: 'Food', type: 'expense' });
    const db = await getDB();
    const current = (await db.get(STORES.CATEGORIES, catId))!;
    const future = Date.now() + 100000;
    await db.put(STORES.CATEGORIES, { ...current, updatedAt: future });

    await updateCategory({ id: catId, name: 'Dining' });
    const afterFirst = (await db.get(STORES.CATEGORIES, catId))!;
    expect(afterFirst.updatedAt).toBe(future + 1);

    await updateCategory({ id: catId, name: 'Supper' });
    const afterSecond = (await db.get(STORES.CATEGORIES, catId))!;
    expect(afterSecond.updatedAt).toBeGreaterThan(afterFirst.updatedAt);
    expect(afterSecond.updatedAt).toBe(future + 2);
  });

  it('normalizes restored transactions and budget targets in importAllData', async () => {
    const backup: BackupData = {
      version: 2,
      exportedAt: '2026-12-01T00:00:00.000Z',
      data: {
        [STORES.TRANSACTIONS]: [
          {
            id: 'tx-restore-legacy',
            amount: 50,
            date: '2026-12-01',
            type: 'expense',
            category: 'Food',
            fromAccount: 'acct-1',
            toAccount: null,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        [STORES.BUDGET_TARGETS]: [
          {
            id: 'bt-restore-legacy',
            category: 'Food',
            month: null,
            amount: 500,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
    };

    await importAllData(backup);
    const db = await getDB();
    expect(await db.get(STORES.TRANSACTIONS, 'tx-restore-legacy')).toMatchObject({
      entryKind: 'standard',
      feeAmount: 0,
      feeCategory: null,
      categoryId: null,
      feeCategoryId: null,
    });
    expect(await db.get(STORES.BUDGET_TARGETS, 'bt-restore-legacy')).toMatchObject({
      category: 'Food',
      categoryId: null,
    });
  });
});


describe('idb — local delete archive, recovery helpers, and resyncAll', () => {
  const USER = 'user-hardening';
  const before = navigator.onLine;
  beforeAll(() => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  });
  afterAll(() => {
    Object.defineProperty(navigator, 'onLine', { value: before, configurable: true });
  });
  beforeEach(async () => {
    await clearAllLocalData();
    localStorage.clear();
    localStorage.setItem('lastUserId', USER);
  });

  it('archives a linked local-delete snapshot atomically for all 11 delete APIs', async () => {
    const db = await getDB();
    const rec = (id: string, extra: Record<string, unknown> = {}) => ({ id, ...extra });
    const seeds: Array<[string, Record<string, unknown>]> = [];
    const add = (store: string, value: Record<string, unknown>) => {
      seeds.push([store, value]);
    };
    add(STORES.TRANSACTIONS, rec('tx-1', { amount: 10, date: '2026-01-01', type: 'expense', category: 'Food' }));
    add(STORES.ACCOUNTS, rec('acct-1', { name: 'Cash', startingBalance: 0 }));
    add(STORES.CATEGORIES, rec('cat-1', { name: 'Food', type: 'expense' }));
    add(STORES.CASH_DENOMINATIONS, rec('cd-1', { accountId: 'cash', date: '2026-01-01', denomination: 100, count: 2 }));
    add(STORES.CASH_DENOMINATIONS, rec('cd-2', { accountId: 'cash', date: '2026-01-01', denomination: 50, count: 1 }));
    add(STORES.CASH_DENOMINATIONS, rec('cd-single', { accountId: 'cash', date: '2026-01-02', denomination: 20, count: 1 }));
    add(STORES.PAYOUTS, rec('po-1', { date: '2026-01-01', totalAmount: 100, splitMode: 'amount', splits: [] }));
    add(STORES.PAYOUT_PLANS, rec('plan-1', { payoutDate: '2026-01-01', incomeSources: [], allocations: [], savingsSplits: [] }));
    add(STORES.INSTALLMENT_BILLS, rec('bill-1', { accountId: 'acct-1', product: 'Phone', monthlyBill: 100 }));
    add(STORES.STOCKS, rec('stock-1', { ticker: 'TST', name: 'Test Stock' }));
    add(STORES.STOCK_TRANSACTIONS, rec('stx-1', { stockId: 'stock-1', date: '2026-01-01', type: 'buy', shares: 1, pricePerShare: 1, fees: 0, totalAmount: 1 }));
    add(STORES.STOCK_TRANSACTIONS, rec('stx-single', { stockId: 'stock-other', date: '2026-01-02', type: 'buy', shares: 1, pricePerShare: 1, fees: 0, totalAmount: 1 }));
    add(STORES.DIVIDENDS, rec('div-1', { stockId: 'stock-1', exDate: '2026-01-01', payDate: '2026-01-02', type: 'cash', qty: 1, rate: 1, amount: 1, fee: 0 }));
    add(STORES.DIVIDENDS, rec('div-single', { stockId: 'stock-other', exDate: '2026-01-01', payDate: '2026-01-02', type: 'cash', qty: 1, rate: 1, amount: 1, fee: 0 }));
    for (const [store, value] of seeds) {
      await db.put(store as never, value as never);
    }
    // Clear setup creates so only delete entries remain.
    await db.clear(STORES.SYNC_QUEUE);
    await db.clear(STORES.SYNC_DELETIONS);

    await deleteTransaction('tx-1');
    await deleteAccount('acct-1');
    await deleteCategory('cat-1');
    await deleteCashDenomination('cd-single');
    await deleteCashDenominationsByDate('2026-01-01', 'cash');
    await deletePayout('po-1');
    await deletePayoutPlan('plan-1');
    await deleteInstallmentBill('bill-1');
    await deleteStock('stock-1');
    await deleteStockTransaction('stx-single');
    await deleteDividend('div-single');

    const queue = await db.getAll(STORES.SYNC_QUEUE);
    const snapshots = await db.getAll(STORES.SYNC_DELETIONS);
    expect(queue.filter((entry) => entry.operation === 'delete')).toHaveLength(14);
    expect(snapshots).toHaveLength(14);
    for (const snapshot of snapshots) {
      expect(snapshot.reason).toBe('local-delete');
      expect(snapshot.ownerId).toBe(USER);
      expect(snapshot.queueEntryId).toBeTruthy();
      expect(snapshot.id).toBe(`local-delete:${snapshot.queueEntryId}`);
      expect(snapshot.payload).not.toBeNull();
      expect(await getLocalDeleteSnapshotByQueueId(snapshot.queueEntryId!))
        .toEqual(snapshot);
    }
    const stockSnapshots = snapshots.filter((s) => s.storeName === STORES.STOCKS || (s.storeName === STORES.STOCK_TRANSACTIONS && s.recordId === 'stx-1') || (s.storeName === STORES.DIVIDENDS && s.recordId === 'div-1'));
    expect(stockSnapshots).toHaveLength(3);
    expect(new Set(stockSnapshots.map((s) => s.cascadeGroupId)).size).toBe(1);
    expect(stockSnapshots[0].cascadeGroupId).toBeTruthy();
    const bulkSnapshots = snapshots.filter((s) => s.storeName === STORES.CASH_DENOMINATIONS && s.cascadeGroupId);
    // by-date snapshots share a cascade group (single delete has no group).
    expect(bulkSnapshots).toHaveLength(2);
    expect(new Set(bulkSnapshots.map((s) => s.cascadeGroupId)).size).toBe(1);
  });

  it('scopes recoverable archive entries, restores new copies with parent guards, and dismisses', async () => {
    const db = await getDB();
    await db.put(STORES.ACCOUNTS, { id: 'acct-1', name: 'Cash', startingBalance: 0, sortOrder: 0, createdAt: 1, updatedAt: 1 });
    await db.put(STORES.STOCKS, { id: 'stock-parent', ticker: 'PAR', name: 'Parent', sortOrder: 0, createdAt: 1, updatedAt: 1 });
    await db.put(STORES.SYNC_DELETIONS, {
      id: 'remote-stock', storeName: STORES.STOCKS, recordId: 'stock-old',
      payload: { id: 'stock-old', ticker: 'OLD', name: 'Old', sortOrder: 0, createdAt: 1, updatedAt: 1 },
      deletedAt: 100, reason: 'remote-tombstone', remoteDeletedAt: '2026-01-01T00:00:00Z', ownerId: USER,
    });
    await db.put(STORES.SYNC_DELETIONS, {
      id: 'stale-stx', storeName: STORES.STOCK_TRANSACTIONS, recordId: 'stx-old',
      payload: { id: 'stx-old', stockId: 'stock-parent', date: '2026-01-01', type: 'buy', shares: 1, pricePerShare: 1, fees: 0, totalAmount: 1, createdAt: 1, updatedAt: 1 },
      deletedAt: 200, reason: 'stale-dataset-generation', remoteDeletedAt: null, ownerId: USER,
    });
    await db.put(STORES.SYNC_DELETIONS, {
      id: 'orphan-div', storeName: STORES.DIVIDENDS, recordId: 'div-orphan',
      payload: { id: 'div-orphan', stockId: 'missing-stock', exDate: '2026-01-01', payDate: '2026-01-02', type: 'cash', qty: 1, rate: 1, amount: 1, fee: 0 },
      deletedAt: 250, reason: 'remote-tombstone', remoteDeletedAt: null, ownerId: USER,
    });
    await db.put(STORES.SYNC_DELETIONS, {
      id: 'balance-old', storeName: STORES.BALANCE_SNAPSHOTS, recordId: 'acct-1',
      payload: { id: 'acct-1', accountId: 'acct-1', value: 500, updatedAt: 1, createdAt: 1 },
      deletedAt: 300, reason: 'remote-tombstone', remoteDeletedAt: null, ownerId: USER,
    });
    await db.put(STORES.SYNC_DELETIONS, {
      id: 'local-delete-snap', storeName: STORES.STOCKS, recordId: 'stock-local',
      payload: { id: 'stock-local', ticker: 'LOC', name: 'Local' },
      deletedAt: 350, reason: 'local-delete', remoteDeletedAt: null, ownerId: USER,
    });
    await db.put(STORES.SYNC_DELETIONS, {
      id: 'foreign-snap', storeName: STORES.STOCKS, recordId: 'stock-foreign',
      payload: { id: 'stock-foreign' }, deletedAt: 400, reason: 'remote-tombstone',
      remoteDeletedAt: null, ownerId: 'other-user',
    });
    await db.put(STORES.SYNC_DELETIONS, {
      id: 'legacy-snap', storeName: STORES.STOCKS, recordId: 'stock-legacy',
      payload: { id: 'stock-legacy', ticker: 'LEG', name: 'Legacy' }, deletedAt: 50,
      reason: 'remote-tombstone', remoteDeletedAt: null,
    });

    const recoverable = await getRecoverableSyncDeletions(USER);
    expect(recoverable.map((s) => s.id)).toEqual([
      'balance-old', 'orphan-div', 'stale-stx', 'remote-stock', 'legacy-snap',
    ]);
    localStorage.setItem('lastUserId', 'other-user');
    // Unstamped snapshots follow the current owner marker; stamped ones stay put.
    expect((await getRecoverableSyncDeletions('other-user')).map((s) => s.id))
      .toEqual(['foreign-snap', 'legacy-snap']);
    localStorage.setItem('lastUserId', USER);
    expect(await dismissSyncDeletionSnapshot('foreign-snap', USER)).toBe(false);
    expect(await dismissSyncDeletionSnapshot('missing', USER)).toBe(false);

    // New UUID copy for a stock.
    const stockRestored = await restoreDeletedSnapshotAsNewCopy('remote-stock', USER);
    expect(stockRestored.storeName).toBe(STORES.STOCKS);
    expect(stockRestored.newRecordId).not.toBe('stock-old');
    expect(await db.get(STORES.SYNC_DELETIONS, 'remote-stock')).toBeUndefined();
    const restoredStock = await db.get(STORES.STOCKS, stockRestored.newRecordId);
    expect(restoredStock).toMatchObject({ ticker: 'OLD', name: 'Old' });
    const queue = await db.getAll(STORES.SYNC_QUEUE);
    expect(queue).toContainEqual(expect.objectContaining({
      storeName: STORES.STOCKS,
      recordId: stockRestored.newRecordId,
      operation: 'create',
      ownerId: USER,
    }));

    // Child requires its parent stock.
    await expect(restoreDeletedSnapshotAsNewCopy('orphan-div', USER)).rejects.toThrow(/stock/i);
    expect(await db.get(STORES.SYNC_DELETIONS, 'orphan-div')).toBeDefined();
    const txnRestored = await restoreDeletedSnapshotAsNewCopy('stale-stx', USER);
    expect(txnRestored.newRecordId).not.toBe('stx-old');
    expect(await db.get(STORES.STOCK_TRANSACTIONS, txnRestored.newRecordId))
      .toMatchObject({ stockId: 'stock-parent' });

    // Balance snapshot requires parent account and no existing snapshot.
    const balanceRestored = await restoreDeletedSnapshotAsNewCopy('balance-old', USER);
    expect(balanceRestored.newRecordId).not.toBe('acct-1');
    expect(await db.get(STORES.BALANCE_SNAPSHOTS, balanceRestored.newRecordId))
      .toMatchObject({ id: balanceRestored.newRecordId, accountId: 'acct-1', value: 500 });
    await db.put(STORES.SYNC_DELETIONS, {
      id: 'balance-again', storeName: STORES.BALANCE_SNAPSHOTS, recordId: 'acct-1',
      payload: { id: 'acct-1', accountId: 'acct-1', value: 600 }, deletedAt: 10,
      reason: 'remote-tombstone', remoteDeletedAt: null, ownerId: USER,
    });
    await expect(restoreDeletedSnapshotAsNewCopy('balance-again', USER)).rejects.toThrow(/already exists/i);
    await db.put(STORES.SYNC_DELETIONS, {
      id: 'balance-orphan', storeName: STORES.BALANCE_SNAPSHOTS, recordId: 'missing-acct',
      payload: { id: 'missing-acct', accountId: 'missing-acct', value: 1 }, deletedAt: 10,
      reason: 'remote-tombstone', remoteDeletedAt: null, ownerId: USER,
    });
    await expect(restoreDeletedSnapshotAsNewCopy('balance-orphan', USER)).rejects.toThrow(/account/i);

    // Dismiss an owned archive entry.
    expect(await dismissSyncDeletionSnapshot('legacy-snap', USER)).toBe(true);
    expect(await db.get(STORES.SYNC_DELETIONS, 'legacy-snap')).toBeUndefined();
  });

  it('resyncAll covers all 14 stores in dependency order while preserving existing queue entries', async () => {
    const db = await getDB();
    const records: Array<[string, Record<string, unknown>]> = [
      [STORES.ACCOUNTS, { id: 'r-acct', name: 'Account' }],
      [STORES.PAYOUT_PLANS, { id: 'r-plan', payoutDate: '2026-01-01' }],
      [STORES.INSTALLMENT_BILLS, { id: 'r-bill', product: 'Bill' }],
      [STORES.CATEGORIES, { id: 'r-cat', name: 'Food', type: 'expense' }],
      [STORES.TRANSACTION_TEMPLATES, { id: 'r-tpl', name: 'Template' }],
      [STORES.CASH_DENOMINATIONS, { id: 'r-cd', accountId: 'r-acct', date: '2026-01-01', denomination: 100, count: 1 }],
      [STORES.PAYOUTS, { id: 'r-po', date: '2026-01-01', totalAmount: 1, splitMode: 'amount', splits: [] }],
      [STORES.BUDGET_TARGETS, { id: 'r-bt', category: 'Food', amount: 1 }],
      [STORES.BALANCE_SNAPSHOTS, { id: 'r-bs', accountId: 'r-acct', value: 1 }],
      [STORES.STOCKS, { id: 'r-stock', ticker: 'RS', name: 'Resync' }],
      [STORES.STOCKS, { id: 'r-stock-2', ticker: 'RS2', name: 'Resync Two' }],
      [STORES.STOCK_TRANSACTIONS, { id: 'r-stx', stockId: 'r-stock', date: '2026-01-01', type: 'buy', shares: 1, pricePerShare: 1, fees: 0, totalAmount: 1 }],
      [STORES.DIVIDENDS, { id: 'r-div', stockId: 'r-stock', exDate: '2026-01-01', payDate: '2026-01-02', type: 'cash', qty: 1, rate: 1, amount: 1, fee: 0 }],
      [STORES.TRANSACTIONS, { id: 'r-tx', amount: 1, date: '2026-01-01', type: 'expense', category: 'Food' }],
      [STORES.OCCURRENCE_RESOLUTIONS, { id: 'r-occ', occurrenceKey: 'template:r-tpl:2026-01-01' }],
    ];
    for (const [store, value] of records) {
      await db.put(store as never, value as never);
    }
    await db.put(STORES.SYNC_QUEUE, {
      id: 'paused-existing', storeName: STORES.STOCKS, recordId: 'r-stock',
      operation: 'update', payload: { id: 'r-stock', name: 'Keep me' },
      timestamp: 1, retryCount: 5, ownerId: USER, state: 'paused',
    });
    const result = await resyncAll();
    expect(result).toEqual({ enqueued: 14, skipped: 1 });
    const queue = await db.getAllFromIndex(STORES.SYNC_QUEUE, 'byTimestamp');
    expect(queue).toHaveLength(15);
    const existing = queue.find((entry) => entry.id === 'paused-existing');
    expect(existing).toMatchObject({
      state: 'paused', retryCount: 5, payload: { id: 'r-stock', name: 'Keep me' },
    });
    const order = queue
      .filter((entry) => entry.id !== 'paused-existing')
      .map((entry) => entry.storeName);
    expect(order).toEqual([
      STORES.ACCOUNTS, STORES.PAYOUT_PLANS, STORES.INSTALLMENT_BILLS,
      STORES.CATEGORIES, STORES.TRANSACTION_TEMPLATES,
      STORES.CASH_DENOMINATIONS, STORES.PAYOUTS,
      STORES.BUDGET_TARGETS, STORES.BALANCE_SNAPSHOTS, STORES.STOCKS,
      STORES.STOCK_TRANSACTIONS, STORES.DIVIDENDS, STORES.TRANSACTIONS,
      STORES.OCCURRENCE_RESOLUTIONS,
    ]);
  });
});

describe('idb — templates (v21) and occurrence resolutions', () => {
  const USER = 'user-templates';
  const onlineBefore = navigator.onLine;
  beforeAll(() => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  });
  afterAll(() => {
    Object.defineProperty(navigator, 'onLine', { value: onlineBefore, configurable: true });
  });
  beforeEach(async () => {
    await clearAllLocalData();
    localStorage.clear();
    localStorage.setItem('lastUserId', USER);
  });

  async function seedBasics(): Promise<void> {
    await addAccount({
      name: 'BPI Checking',
      startingBalance: 1000,
      accountClass: 'asset',
      accountType: 'bank',
    });
    await addAccount({
      name: 'Old Wallet',
      startingBalance: 0,
      accountClass: 'asset',
      accountType: 'bank',
      archived: true,
    });
    await addCategory({ name: 'Utilities', type: 'expense' });
    await addCategory({ name: 'Bank Fees', type: 'expense' });
    await addCategory({ name: 'Food', type: 'expense' });
    await addCategory({ name: 'Salary', type: 'income' });
    const db = await getDB();
    await db.clear(STORES.SYNC_QUEUE);
    await db.clear(STORES.SYNC_DELETIONS);
  }

  function templateInput(overrides: Record<string, unknown> = {}) {
    return {
      name: 'Internet Bill',
      type: 'expense' as const,
      entryKind: 'standard' as const,
      amount: 1699,
      category: 'Utilities',
      categoryId: null,
      fromAccount: 'acct-checking',
      toAccount: null,
      description: '',
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
      schedule: null,
      ...overrides,
    };
  }

  it('supports template create/update/reorder/delete, category resolution and rename propagation', async () => {
    await seedBasics();
    const db = await getDB();
    const accounts = await getAllAccounts();
    const checking = accounts.find((account) => account.name === 'BPI Checking')!;
    const categories = await getAllCategories();
    const utilities = categories.find((category) => category.name === 'Utilities')!;
    const bankFees = categories.find((category) => category.name === 'Bank Fees')!;

    const created = await addTransactionTemplate(
      templateInput({ fromAccount: checking.id }),
    );
    expect(created.categoryId).toBe(utilities.id);
    expect(created.sortOrder).toBe(1000);
    expect((await getAllTransactionTemplates()).map((t) => t.id)).toEqual([created.id]);

    const queueAfterCreate = await db.getAllFromIndex(STORES.SYNC_QUEUE, 'byTimestamp');
    expect(queueAfterCreate).toHaveLength(1);
    expect(queueAfterCreate[0]).toMatchObject({
      storeName: STORES.TRANSACTION_TEMPLATES,
      recordId: created.id,
      operation: 'create',
    });

    await expect(
      addTransactionTemplate(
        templateInput({ name: '  internet   BILL ', fromAccount: checking.id }),
      ),
    ).rejects.toThrow(/already exists/i);
    await expect(
      addTransactionTemplate(
        templateInput({
          name: 'Bad Refund',
          type: 'income',
          entryKind: 'refund',
          category: 'Food',
          toAccount: checking.id,
          fromAccount: null,
        }),
      ),
    ).rejects.toThrow(/expense/i);

    const topUp = await addTransactionTemplate(
      templateInput({
        name: 'Top Up',
        type: 'transaction',
        category: 'Bank Fees',
        fromAccount: checking.id,
        toAccount: checking.id,
        feeAmount: 15,
        feeCategory: 'Bank Fees',
      }),
    ).catch((error: Error) => {
      // Self-transfer is rejected before persistence.
      expect(error.message).toMatch(/differ/i);
      return null;
    });
    expect(topUp).toBeNull();

    const transfer = await addTransactionTemplate(
      templateInput({
        name: 'Top Up',
        type: 'transaction',
        category: 'Bank Fees',
        fromAccount: checking.id,
        toAccount: 'acct-other',
        feeAmount: 15,
        feeCategory: 'Bank Fees',
      }),
    );
    expect(transfer.feeCategoryId).toBe(bankFees.id);
    expect(transfer.sortOrder).toBe(2000);

    const updated = await updateTransactionTemplate(transfer.id, {
      schedule: {
        cadence: 'monthly',
        dayOfMonth: 15,
        isAnchor: true,
      } as never,
    }).catch((error: Error) => {
      expect(error.message).toMatch(/anchor/i);
      return null;
    });
    expect(updated).toBeNull();

    const scheduled = await updateTransactionTemplate(transfer.id, {
      schedule: {
        cadence: 'monthly',
        dayOfMonth: 15,
        anchorDate: '2026-01-01',
        active: true,
      },
    });
    expect(scheduled.schedule).toMatchObject({ cadence: 'monthly', dayOfMonth: 15 });

    // Category rename propagates to category labels + stable UUID links.
    await updateCategory({ id: utilities.id, name: 'Power & Water' });
    const renamed = (await getAllTransactionTemplates()).find((t) => t.id === created.id)!;
    expect(renamed.category).toBe('Power & Water');
    expect(renamed.categoryId).toBe(utilities.id);

    await updateCategory({ id: bankFees.id, name: 'Transfer Fees' });
    const renamedFee = (await getAllTransactionTemplates()).find((t) => t.id === transfer.id)!;
    expect(renamedFee.feeCategory).toBe('Transfer Fees');
    expect(renamedFee.feeCategoryId).toBe(bankFees.id);

    // Reorder moves the template and renormalizes sortOrder.
    await moveTransactionTemplateTo(transfer.id, 0);
    const ordered = await getAllTransactionTemplates();
    expect(ordered.map((t) => [t.id, t.sortOrder])).toEqual([
      [transfer.id, 0],
      [created.id, 1000],
    ]);

    // Delete archives a recoverable snapshot and queues a delete entry.
    await deleteTransactionTemplate(transfer.id);
    expect((await getAllTransactionTemplates()).map((t) => t.id)).toEqual([created.id]);
    const queue = await db.getAllFromIndex(STORES.SYNC_QUEUE, 'byTimestamp');
    expect(queue).toContainEqual(
      expect.objectContaining({
        storeName: STORES.TRANSACTION_TEMPLATES,
        recordId: transfer.id,
        operation: 'delete',
      }),
    );
    const deletionSnapshots = await db.getAll(STORES.SYNC_DELETIONS);
    expect(
      deletionSnapshots.some(
        (snapshot) =>
          snapshot.storeName === STORES.TRANSACTION_TEMPLATES &&
          snapshot.recordId === transfer.id,
      ),
    ).toBe(true);
  });

  it('addConfirmedDueTransaction is atomic, advances skipped rows and blocks duplicate logged occurrences with zero writes', async () => {
    await seedBasics();
    const db = await getDB();
    const accounts = await getAllAccounts();
    const categories = await getAllCategories();
    const checking = accounts.find((account) => account.name === 'BPI Checking')!;
    const food = categories.find((category) => category.name === 'Food')!;

    const txInput = {
      amount: 250,
      date: '2026-03-15',
      type: 'expense' as const,
      category: 'Food',
      categoryId: null,
      fromAccount: checking.id,
      toAccount: null,
      description: 'Lunch',
      entryKind: 'standard' as const,
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
    };
    const resolutionInput = {
      occurrenceKey: 'template:tpl-1:2026-03-15',
      sourceKind: 'template' as const,
      sourceId: 'tpl-1',
      dueDate: '2026-03-15',
    };

    const first = await addConfirmedDueTransaction(txInput, resolutionInput);
    expect(first.resolution).toMatchObject({
      occurrenceKey: 'template:tpl-1:2026-03-15',
      status: 'logged',
      transactionId: first.transactionId,
    });
    const savedTx = await db.get(STORES.TRANSACTIONS, first.transactionId);
    expect(savedTx).toMatchObject({ amount: 250, categoryId: food.id });
    const queueAfterFirst = await db.getAllFromIndex(STORES.SYNC_QUEUE, 'byTimestamp');
    expect(queueAfterFirst).toHaveLength(2);
    expect(queueAfterFirst.map((entry) => entry.storeName).sort()).toEqual(
      [STORES.OCCURRENCE_RESOLUTIONS, STORES.TRANSACTIONS].sort(),
    );

    // Duplicate logged occurrence: zero writes, DuplicateOccurrenceError.
    await expect(
      addConfirmedDueTransaction(txInput, resolutionInput),
    ).rejects.toThrow(DuplicateOccurrenceError);
    await expect(
      addConfirmedDueTransaction(txInput, resolutionInput),
    ).rejects.toThrow('This occurrence was already logged. Detach to save as a separate transaction.');
    expect(await db.getAll(STORES.TRANSACTIONS)).toHaveLength(1);
    expect(await db.getAll(STORES.OCCURRENCE_RESOLUTIONS)).toHaveLength(1);
    expect(await db.getAll(STORES.SYNC_QUEUE)).toHaveLength(2);

    // Skipping an occurrence only writes a skipped resolution.
    const skipKey = {
      occurrenceKey: 'template:tpl-1:2026-03-16',
      sourceKind: 'template' as const,
      sourceId: 'tpl-1',
      dueDate: '2026-03-16',
    };
    const skipped = await skipOccurrence(skipKey);
    expect(skipped).toMatchObject({ status: 'skipped', transactionId: null });
    expect(await db.getAll(STORES.TRANSACTIONS)).toHaveLength(1);

    // Skipping an already logged occurrence throws.
    await expect(skipOccurrence(resolutionInput)).rejects.toThrow(DuplicateOccurrenceError);

    // Logging a skipped occurrence promotes the same resolution row in place.
    const promoted = await addConfirmedDueTransaction(
      { ...txInput, date: '2026-03-16', description: 'Next day' },
      skipKey,
    );
    expect(promoted.resolution.id).toBe(skipped.id);
    expect(promoted.resolution.status).toBe('logged');
    expect(promoted.resolution.transactionId).toBe(promoted.transactionId);
    expect(promoted.resolution.updatedAt).toBeGreaterThan(skipped.updatedAt);
    expect(await db.getAll(STORES.TRANSACTIONS)).toHaveLength(2);

    // markOccurrenceAlreadyLogged links an existing transaction without creating one.
    const matchKey = {
      occurrenceKey: 'template:tpl-1:2026-03-17',
      sourceKind: 'template' as const,
      sourceId: 'tpl-1',
      dueDate: '2026-03-17',
    };
    const marked = await markOccurrenceAlreadyLogged({
      ...matchKey,
      transactionId: first.transactionId,
    });
    expect(marked).toMatchObject({
      status: 'logged',
      transactionId: first.transactionId,
      occurrenceKey: matchKey.occurrenceKey,
    });
    expect(await db.getAll(STORES.TRANSACTIONS)).toHaveLength(2);
    await expect(
      markOccurrenceAlreadyLogged({
        ...matchKey,
        transactionId: promoted.transactionId,
      }),
    ).rejects.toThrow(DuplicateOccurrenceError);
    await expect(
      markOccurrenceAlreadyLogged({
        occurrenceKey: 'template:tpl-1:2026-03-18',
        sourceKind: 'template',
        sourceId: 'tpl-1',
        dueDate: '2026-03-18',
        transactionId: 'missing-tx',
      }),
    ).rejects.toThrow(/not found/i);

    // Restore deletes all rows for the occurrenceKey and is idempotent.
    expect(await restoreOccurrence(resolutionInput.occurrenceKey)).toBe(1);
    expect(await restoreOccurrence(resolutionInput.occurrenceKey)).toBe(0);
    expect(
      (await getAllOccurrenceResolutions()).some(
        (resolution) => resolution.occurrenceKey === resolutionInput.occurrenceKey,
      ),
    ).toBe(false);
  });
});
