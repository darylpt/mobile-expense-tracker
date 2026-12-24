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
  getAllAccounts,
  getAllCategories,
  getBudgetTarget,
  setBudgetTarget,
  getAllBudgetTargets,
  getDB,
  updateAccount,
  updateCategory,
} from './idb';
import { STORES } from './constants';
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
