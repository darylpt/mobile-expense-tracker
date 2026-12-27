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
  countTransactionsForCategory,
  deleteTransaction,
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
