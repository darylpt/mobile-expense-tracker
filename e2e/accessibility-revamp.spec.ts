// ============================================================
// E2E: UI/UX & Accessibility Revamp coverage
//
// Uses isolated synthetic IndexedDB data only. External network requests
// (including Phisix and any Supabase origin) are aborted; no live services.
// ============================================================

import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  seedIndexedDB,
  type SeedCategory,
  type SeedData,
  type SeedTransaction,
} from './fixtures';

const DESKTOP = { width: 1280, height: 800 } as const;
const MOBILE = { width: 390, height: 844 } as const;

// ── Synthetic IDs (valid UUID shape; canonicalized by app helpers) ──

const BANK_ID = '10000000-0000-4000-8000-000000000001';
const CASH_ID = '10000000-0000-4000-8000-000000000002';
const CARD_ID = '10000000-0000-4000-8000-000000000003';
const BNPL_ID = '10000000-0000-4000-8000-000000000004';
const LOAN_ID = '10000000-0000-4000-8000-000000000005';
const CUSTODIAL_ID = '10000000-0000-4000-8000-000000000006';

const CAT_FOOD = '20000000-0000-4000-8000-000000000001';
const CAT_SALARY = '20000000-0000-4000-8000-000000000002';
const CAT_TRANSFER = '20000000-0000-4000-8000-000000000003';
const CAT_CARD_PAYMENT = '20000000-0000-4000-8000-000000000004';

const STOCK_ID = '30000000-0000-4000-8000-000000000001';
const STOCK_TX_ID = '30000000-0000-4000-8000-000000000002';
const DIVIDEND_ID = '30000000-0000-4000-8000-000000000003';
const BILL_ID = '40000000-0000-4000-8000-000000000001';

function currentMonthDate(day: number): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-${String(day).padStart(2, '0')}`;
}

interface TypedAccount {
  id: string;
  name: string;
  startingBalance: number;
  accountClass: 'asset' | 'liability';
  accountType:
    | 'cash'
    | 'bank'
    | 'ewallet'
    | 'savings'
    | 'investment'
    | 'receivable'
    | 'custodial'
    | 'other'
    | 'credit_card'
    | 'bnpl'
    | 'loan';
  includeInSpendableTotal: boolean;
  creditLimit?: number | null;
  statementDay?: number | null;
  paymentDueDay?: number | null;
  rollupGroup?: string | null;
}

function assetAccount(
  id: string,
  name: string,
  startingBalance: number,
  accountType: TypedAccount['accountType'] = 'bank',
  extra: Partial<TypedAccount> = {}
): TypedAccount {
  return {
    id,
    name,
    startingBalance,
    accountClass: 'asset',
    accountType,
    includeInSpendableTotal: ['cash', 'bank', 'ewallet', 'other'].includes(accountType),
    creditLimit: null,
    statementDay: null,
    paymentDueDay: null,
    rollupGroup: null,
    ...extra,
  };
}

function liabilityAccount(
  id: string,
  name: string,
  owed: number,
  accountType: TypedAccount['accountType'],
  extra: Partial<TypedAccount> = {}
): TypedAccount {
  return {
    id,
    name,
    startingBalance: owed === 0 ? 0 : -owed,
    accountClass: 'liability',
    accountType,
    includeInSpendableTotal: false,
    creditLimit: 50000,
    statementDay: 5,
    paymentDueDay: 25,
    rollupGroup: null,
    ...extra,
  };
}

interface SeedBill {
  id: string;
  accountId: string;
  billingDay: number;
  purchaseDate: string;
  product: string;
  totalAmount: number | null;
  paidTerms: number;
  totalTerms: number | null;
  monthlyBill: number;
  sharedSplitRatio: number;
  active: boolean;
  notes: string | null;
  createdAt: number;
  updatedAt: number;
}

async function seedTypedIndexedDB(
  page: Page,
  data: {
    accounts: TypedAccount[];
    categories?: SeedCategory[];
    transactions?: SeedTransaction[];
    bills?: SeedBill[];
    payoutPlans?: Array<Record<string, unknown>>;
  }
): Promise<void> {
  const base: SeedData = {
    accounts: data.accounts.map(({ id, name, startingBalance }) => ({
      id,
      name,
      startingBalance,
    })),
    categories: data.categories ?? [],
    transactions: data.transactions ?? [],
  };
  await seedIndexedDB(page, base);

  await page.evaluate(
    async ({ accounts, bills, payoutPlans }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('expense-tracker-db');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const existing = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
          const tx = db.transaction('accounts', 'readonly');
          const req = tx.objectStore('accounts').getAll();
          req.onsuccess = () => resolve(req.result as Record<string, unknown>[]);
          req.onerror = () => reject(req.error);
        });
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(['accounts', 'installmentBills', 'payoutPlans'], 'readwrite');
          const accountStore = tx.objectStore('accounts');
          for (const account of accounts) {
            const baseRecord = existing.find((row) => row.id === account.id) ?? {};
            accountStore.put({ ...baseRecord, ...account });
          }
          for (const bill of bills) {
            tx.objectStore('installmentBills').put(bill);
          }
          for (const plan of payoutPlans) {
            tx.objectStore('payoutPlans').put(plan);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
    { accounts: data.accounts, bills: data.bills ?? [], payoutPlans: data.payoutPlans ?? [] }
  );

  await page.goto('/');
}

async function readBalanceSnapshot(
  page: Page,
  accountId: string
): Promise<{ id: string; accountId: string; value: number } | null> {
  return page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<{ id: string; accountId: string; value: number } | null>(
        (resolve, reject) => {
          const tx = db.transaction('balanceSnapshots', 'readonly');
          const req = tx.objectStore('balanceSnapshots').get(id);
          req.onsuccess = () => resolve(req.result ?? null);
          req.onerror = () => reject(req.error);
        }
      );
    } finally {
      db.close();
    }
  }, accountId);
}

async function seedStocks(page: Page): Promise<void> {
  const stock = {
    id: STOCK_ID,
    ticker: 'BDO',
    type: 'stock',
    name: 'BDO Unibank',
    currentPrice: 100,
    priceUpdatedAt: 1,
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  const stockTx = {
    id: STOCK_TX_ID,
    stockId: STOCK_ID,
    date: '2026-01-02',
    type: 'buy',
    shares: 10,
    pricePerShare: 100,
    fees: 0,
    totalAmount: 1000,
    createdAt: 1,
    updatedAt: 1,
  };
  const dividend = {
    id: DIVIDEND_ID,
    stockId: STOCK_ID,
    exDate: '2026-03-01',
    payDate: '2026-03-15',
    type: 'cash',
    qty: 10,
    rate: 5,
    amount: 50,
    fee: 0,
    dividendYield: 5,
    sharesReceived: null,
    notes: null,
    createdAt: 1,
    updatedAt: 1,
  };

  await seedIndexedDB(page, { accounts: [], categories: [], transactions: [] });
  await page.evaluate(
    async ({ stock: s, stockTx: t, dividend: d }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('expense-tracker-db');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(
            ['stocks', 'stockTransactions', 'dividends'],
            'readwrite'
          );
          tx.objectStore('stocks').put(s);
          tx.objectStore('stockTransactions').put(t);
          tx.objectStore('dividends').put(d);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
    { stock, stockTx, dividend }
  );
}

async function visibleTablesHaveCaptionAndScopes(page: Page): Promise<void> {
  const tables = await page.locator('table:visible').evaluateAll((elements) =>
    elements.map((table) => {
      const caption = table.querySelector('caption')?.textContent?.trim() ?? '';
      const headers = Array.from(table.querySelectorAll('th'));
      return {
        hasName: caption.length > 0 || table.getAttribute('aria-label') !== null,
        missingScope: headers.filter((th) => !th.getAttribute('scope')).length,
      };
    })
  );
  for (const table of tables) {
    expect(table.hasName).toBe(true);
    expect(table.missingScope).toBe(0);
  }
}

test.beforeEach(async ({ page }) => {
  // Abort every external HTTP request; allow only the local app origin.
  await page.route(
    /^https?:\/\/(?!(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$))/,
    (route) => route.abort()
  );
});

// ============================================================
// B1 — Modal focus, scroll lock, Escape, focus restore
// ============================================================

test('B1: QuickAddSheet traps focus, locks body scroll, closes on Escape and restores focus', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await seedTypedIndexedDB(page, {
    accounts: [
      assetAccount(BANK_ID, 'BPI Checking', 10000),
      assetAccount(CASH_ID, 'Cash Wallet', 2000, 'cash'),
    ],
    categories: [
      { id: CAT_FOOD, name: 'Food', type: 'expense' },
      { id: CAT_TRANSFER, name: 'Savings Transfer', type: 'transaction' },
    ],
    transactions: [
      {
        amount: 500,
        date: currentMonthDate(5),
        type: 'expense',
        category: 'Food',
        fromAccount: CASH_ID,
        toAccount: null,
        description: 'Lunch',
      },
    ],
  });
  await page.goto('/');

  const trigger = page.locator('header').getByRole('button', { name: 'Add', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog).toBeVisible();

  // Initial focus lands on the amount input and body scrolling is locked.
  await expect(dialog.getByLabel('Amount', { exact: true })).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');

  const focusables = dialog.locator(
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  const first = focusables.first();
  const last = focusables.last();
  await last.focus();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
});

test('B1: Edit/Payout/Installment modals lock scroll, contain focus, close on Escape and restore trigger focus', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await seedTypedIndexedDB(page, {
    accounts: [
      assetAccount(BANK_ID, 'BPI Checking', 10000),
      liabilityAccount(CARD_ID, 'BPI Visa', 2000, 'credit_card'),
    ],
    categories: [
      { id: CAT_FOOD, name: 'Food', type: 'expense' },
      { id: CAT_CARD_PAYMENT, name: 'Card Payment', type: 'transaction' },
    ],
    transactions: [
      {
        amount: 500,
        date: currentMonthDate(5),
        type: 'expense',
        category: 'Food',
        fromAccount: BANK_ID,
        toAccount: null,
        description: 'Lunch',
      },
    ],
    payoutPlans: [
      {
        id: '50000000-0000-4000-8000-000000000001',
        payoutDate: currentMonthDate(28),
        label: 'Menu focus plan',
        incomeSources: [{ id: 'inc-1', label: 'Salary', amount: 10000 }],
        allocations: [],
        savingsSplits: [],
        transferChecklistAccountId: null,
        notes: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  });

  const expectModal = async (dialog: Locator, trigger: Locator) => {
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
    expect(
      await dialog.evaluate((el) => el.contains(document.activeElement))
    ).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
  };

  // Edit transaction modal
  await page.goto('/transactions');
  const editTrigger = page
    .locator('table')
    .getByRole('button', { name: 'Edit transaction' })
    .first();
  await editTrigger.click();
  await expectModal(page.getByRole('dialog', { name: 'Edit Transaction' }), editTrigger);

  // Payout plan editor modal
  await page.goto('/plan?tab=payout');
  const newPlanTrigger = page.getByTestId('btn-new-payout');
  await newPlanTrigger.click();
  await expectModal(page.getByTestId('payout-editor-modal'), newPlanTrigger);

  // Opening from the card ⋯ menu restores focus to the still-mounted menu trigger.
  const payoutMenuTrigger = page.getByTestId('btn-payout-actions').first();
  await payoutMenuTrigger.click();
  await page.getByTestId('btn-edit-payout').first().click();
  const payoutEditor = page.getByTestId('payout-editor-modal');
  await expect(payoutEditor).toBeVisible();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
  expect(await payoutEditor.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(payoutEditor).toBeHidden();
  await expect(payoutMenuTrigger).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('');

  // Installment bill modal
  await page.goto('/plan?tab=bills');
  const addBillTrigger = page.getByTestId('btn-add-bill');
  await addBillTrigger.click();
  await expectModal(page.getByRole('dialog', { name: 'Add Installment Bill' }), addBillTrigger);
});

// ============================================================
// B2 / H1 — Settings responsive layout, orphan deep link, mobile URL sync
// ============================================================

test('B2/H1 desktop: /settings/#orphan-review keeps sidebar visible with Data Tools active and scrolls review into view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));

  await page.goto('/settings/#orphan-review');

  const sidebar = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(sidebar).toBeVisible();
  await expect(sidebar.getByRole('button', { name: 'Accounts', exact: true })).toBeVisible();
  await expect(sidebar.getByRole('button', { name: 'Data Tools', exact: true })).toHaveClass(
    /accent-soft/
  );

  const review = page.locator('#orphan-review');
  await expect(review.getByRole('heading', { name: 'Missing Account Review' })).toBeInViewport();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect(consoleErrors.filter((text) => /hydrat|did not match|server-rendered/i.test(text))).toEqual(
    []
  );
});

test('B2/H1 mobile: Settings drill-in syncs ?section=, Back button works, and browser Back returns to hub', async ({
  page,
}) => {
  await page.setViewportSize(MOBILE);
  await seedTypedIndexedDB(page, {
    accounts: [assetAccount(BANK_ID, 'BPI Checking', 10000)],
    categories: [{ id: CAT_FOOD, name: 'Food', type: 'expense' }],
    transactions: [],
  });
  await page.goto('/settings');

  const accountsHub = page.getByRole('button', { name: 'Accounts & Balances', exact: true });
  await expect(accountsHub).toBeVisible();
  await accountsHub.click();
  await expect.poll(() => new URL(page.url()).searchParams.get('section')).toBe('accounts');

  const backButton = page.getByRole('button', { name: /Back to Settings/ });
  await expect(backButton).toBeVisible();
  await expect(backButton).toHaveAttribute('type', 'button');
  const backHeight = await backButton.evaluate((el) => el.getBoundingClientRect().height);
  expect(backHeight).toBeGreaterThanOrEqual(44);

  await backButton.click();
  await expect.poll(() => new URL(page.url()).search).toBe('');
  await expect(accountsHub).toBeVisible();

  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('section')).toBe('categories');
  await page.goBack();
  await expect.poll(() => new URL(page.url()).search).toBe('');
  await expect(accountsHub).toBeVisible();
});

// ============================================================
// H2 — Mobile Ledger actions menu
// ============================================================

test('H2 mobile: Ledger actions menu uses menu semantics, arrow navigation, Escape close and focus restore', async ({
  page,
}) => {
  await page.setViewportSize(MOBILE);
  await seedTypedIndexedDB(page, {
    accounts: [assetAccount(CASH_ID, 'Cash Wallet', 2000, 'cash')],
    categories: [{ id: CAT_FOOD, name: 'Food', type: 'expense' }],
    transactions: [
      {
        amount: 250,
        date: currentMonthDate(6),
        type: 'expense',
        category: 'Food',
        fromAccount: CASH_ID,
        toAccount: null,
        description: 'Coffee',
      },
    ],
  });
  await page.goto('/transactions?month=all');

  const trigger = page.getByRole('button', { name: 'Transaction actions' }).first();
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  const menuId = await trigger.getAttribute('aria-controls');
  expect(menuId).toBeTruthy();

  await trigger.click();
  const menu = page.getByRole('menu').first();
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute('id', menuId ?? '');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');

  const editItem = menu.getByRole('menuitem', { name: 'Edit', exact: true });
  const repeatItem = menu.getByRole('menuitem', { name: 'Repeat', exact: true });
  const deleteItem = menu.getByRole('menuitem', { name: 'Delete', exact: true });
  await expect(editItem).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(repeatItem).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(deleteItem).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(editItem).toBeFocused();
  await page.keyboard.press('End');
  await expect(deleteItem).toBeFocused();
  await page.keyboard.press('Home');
  await expect(editItem).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(deleteItem).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

// ============================================================
// H3 — ConfirmDialog alertdialog
// ============================================================

test('H3: transaction delete uses themed alertdialog with Cancel focused, cancel/confirm work and no native dialog appears', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  const nativeDialogs: string[] = [];
  page.on('dialog', async (dialog) => {
    nativeDialogs.push(dialog.message());
    await dialog.dismiss();
  });

  await seedTypedIndexedDB(page, {
    accounts: [assetAccount(CASH_ID, 'Cash Wallet', 2000, 'cash')],
    categories: [{ id: CAT_FOOD, name: 'Food', type: 'expense' }],
    transactions: [
      {
        amount: 250,
        date: currentMonthDate(6),
        type: 'expense',
        category: 'Food',
        fromAccount: CASH_ID,
        toAccount: null,
        description: 'Coffee',
      },
    ],
  });
  await page.goto('/transactions?month=all');

  const row = page.locator('tbody tr').filter({ hasText: 'Coffee' }).first();
  await expect(row).toBeVisible();
  const deleteTrigger = row.getByRole('button', { name: 'Delete transaction' });
  await deleteTrigger.click();

  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('confirm-dialog')).toBeVisible();
  await expect(dialog).toContainText('Delete Transaction');
  await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');

  await page.getByTestId('confirm-dialog-cancel').click();
  await expect(dialog).toBeHidden();
  await expect(row).toBeVisible();
  await expect(deleteTrigger).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('');

  await deleteTrigger.click();
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('confirm-dialog-confirm')).toHaveText('Delete Transaction');
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('tbody tr').filter({ hasText: 'Coffee' })).toHaveCount(0);
  expect(nativeDialogs).toEqual([]);
});

// ============================================================
// H5 — Typed Cash Wallet & liability reconciliation UX
// ============================================================

test('H5: typed Cash Wallet shows denomination input; liability displays neutral owed, accepts positive owed and persists canonical signed snapshot', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await seedTypedIndexedDB(page, {
    accounts: [
      assetAccount(CASH_ID, 'Cash Wallet', 1500, 'cash'),
      liabilityAccount(CARD_ID, 'BPI Visa', 2000, 'credit_card', {
        creditLimit: 50000,
        statementDay: 5,
        paymentDueDay: 25,
      }),
    ],
    categories: [],
    transactions: [],
  });
  await page.goto('/available-balance');

  // Cash Wallet is classified by accountType:'cash', not by the legacy name "Cash".
  // Plain total is the default; denominations are opt-in and render below the row.
  const cashRow = page.locator('table tbody tr').filter({ hasText: 'Cash Wallet' }).first();
  await expect(cashRow).toBeVisible();
  await expect(cashRow.getByLabel('Current balance for Cash Wallet')).toBeVisible();
  await expect(cashRow.getByRole('button', { name: 'Use denominations' })).toBeVisible();
  await cashRow.getByRole('button', { name: 'Use denominations' }).click();
  const cashDenomRegion = page
    .locator('[data-testid^="cash-denomination-region-"]')
    .filter({ visible: true })
    .first();
  await expect(cashDenomRegion).toBeVisible();
  await expect(cashDenomRegion.getByRole('button', { name: 'Save Breakdown' })).toBeVisible();
  await expect(cashDenomRegion.getByLabel('₱1,000', { exact: true })).toBeVisible();
  await expect(cashRow.getByRole('button', { name: 'Enter total instead' })).toBeVisible();

  // Liability expected balance is neutral owed (positive), never crimson negative.
  const liabilityRow = page.locator('table tbody tr').filter({ hasText: 'BPI Visa' }).first();
  await expect(liabilityRow).toBeVisible();
  const expectedCell = liabilityRow.locator('td').nth(1);
  await expect(expectedCell).toContainText('Amount Owed');
  await expect(expectedCell).toContainText('₱2,000.00');
  await expect(liabilityRow).not.toContainText('-₱2,000.00');

  const owedInput = liabilityRow.getByLabel('Current owed for BPI Visa');
  await expect(owedInput).toBeVisible();
  await expect(owedInput).toHaveValue('');
  await owedInput.fill('2500');

  const saveStatus = page.getByTestId('save-status');
  await expect(saveStatus).toHaveAttribute('role', 'status');
  await expect(saveStatus).toHaveAttribute('aria-live', 'polite');
  await expect(saveStatus).toHaveText('Saved');

  await expect
    .poll(async () => (await readBalanceSnapshot(page, CARD_ID))?.value)
    .toBe(-2500);

  await page.reload();
  const reloadedLiabilityRow = page.locator('table tbody tr').filter({ hasText: 'BPI Visa' }).first();
  await expect(reloadedLiabilityRow.getByLabel('Current owed for BPI Visa')).toHaveValue('2500');
  const reloadedSnapshot = await readBalanceSnapshot(page, CARD_ID);
  expect(reloadedSnapshot?.value).toBe(-2500);

  // Mobile layout exposes the same neutral owed labels and opt-in denomination controls.
  await page.setViewportSize(MOBILE);
  await expect(page.getByText('Expected Owed').first()).toBeVisible();
  await expect(page.getByText('Current Owed').first()).toBeVisible();
  const useDenoms = page
    .getByRole('button', { name: 'Use denominations' })
    .filter({ visible: true })
    .first();
  if (await useDenoms.count()) {
    await useDenoms.click();
  }
  await expect(
    page.getByRole('button', { name: 'Save Breakdown' }).filter({ visible: true }).first(),
  ).toBeVisible();
});

// ============================================================
// H7 — Skip link, passbook trigger semantics, table captions/scopes
// ============================================================

test('H7 desktop: skip link targets main; passbook trigger is a button with aria-expanded/controls; tables have captions and scoped headers', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await seedTypedIndexedDB(page, {
    accounts: [assetAccount(BANK_ID, 'BPI Checking', 10000)],
    categories: [
      { id: CAT_FOOD, name: 'Food', type: 'expense' },
      { id: CAT_SALARY, name: 'Salary', type: 'income' },
    ],
    transactions: [
      {
        amount: 1200,
        date: currentMonthDate(5),
        type: 'expense',
        category: 'Food',
        fromAccount: BANK_ID,
        toAccount: null,
        description: 'Team lunch',
      },
    ],
  });

  await page.goto('/');
  await page.keyboard.press('Tab');
  const skipLink = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeVisible();
  await expect(skipLink).toHaveAttribute('href', '#main-content');
  const main = page.locator('main#main-content');
  await expect(main).toBeVisible();
  await expect(main).toHaveAttribute('tabindex', '-1');
  await visibleTablesHaveCaptionAndScopes(page);

  await page.goto('/transactions?month=all');
  await visibleTablesHaveCaptionAndScopes(page);
  await expect(page.getByRole('table', { name: 'Transactions list' })).toBeVisible();

  await page.goto(`/accounts/detail/?id=${BANK_ID}`);
  await expect(page.getByRole('heading', { name: 'BPI Checking', exact: true })).toBeVisible();
  await visibleTablesHaveCaptionAndScopes(page);

  const passbook = page
    .locator('table')
    .filter({ has: page.locator('caption', { hasText: 'BPI Checking passbook statement' }) })
    .first();
  await expect(passbook).toBeVisible();

  const trigger = passbook.locator('tbody button[aria-expanded]').first();
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveAttribute('type', 'button');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  const controlsId = await trigger.getAttribute('aria-controls');
  expect(controlsId).toBeTruthy();
  await expect(page.locator(`[id="${controlsId}"]`)).toHaveCount(1);
  await expect(page.locator(`[id="${controlsId}"]`)).toBeHidden();

  const row = trigger.locator('xpath=ancestor::tr[1]');
  expect(await row.getAttribute('aria-expanded')).toBeNull();
  expect(await row.getAttribute('tabindex')).toBeNull();

  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator(`[id="${controlsId}"]`)).toBeVisible();
});

// ============================================================
// H8 / H9 / M4 — Stocks tabs, 320px overflow, tabular money, PWA & theme
// ============================================================

test('H8/M4 mobile: /stocks?section= syncs role=tab selection, has zero horizontal overflow at 320px, and uses .tabular-money', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await seedStocks(page);

  for (const section of ['holdings', 'transactions', 'dividends'] as const) {
    await page.goto(`/stocks?section=${section}`);
    const tablist = page.getByRole('tablist', { name: 'Stock sections' });
    await expect(tablist).toBeVisible();
    const activeTab = tablist.getByRole('tab', { name: section, exact: true });
    await expect(activeTab).toBeVisible();
    await expect(activeTab).toHaveAttribute('aria-selected', 'true');
    for (const other of ['holdings', 'transactions', 'dividends'] as const) {
      if (other === section) continue;
      await expect(tablist.getByRole('tab', { name: other, exact: true })).toHaveAttribute(
        'aria-selected',
        'false'
      );
    }
    const panel = page.locator(`#stocks-panel-${section}`);
    await expect(panel).toBeVisible();
    expect(await panel.locator('.tabular-money').count()).toBeGreaterThan(0);

    const overflow = await page.evaluate(() => ({
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
      bodyScroll: document.body.scrollWidth,
      bodyClient: document.body.clientWidth,
    }));
    expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);
    expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.bodyClient + 1);
  }

  await page.goto('/stocks?section=holdings');
  await expect(page.getByText('Unrealized Gain / Loss', { exact: true })).toBeVisible();
  const bodyText = await page.locator('body').innerText();
  expect(bodyText).not.toMatch(/📈|📋|⚠/);
});

test('H9: PNG icons and manifest entries return 200; theme colorScheme is light/dark in computed style', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);

  for (const iconPath of ['/icons/icon-192x192.png', '/icons/icon-512x512.png']) {
    const response = await page.request.get(iconPath);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('image/png');
    expect((await response.body()).byteLength).toBeGreaterThan(0);
  }

  const manifestResponse = await page.request.get('/manifest.json');
  expect(manifestResponse.status()).toBe(200);
  const manifest = (await manifestResponse.json()) as {
    theme_color?: string;
    icons?: Array<{ src: string; sizes: string; type: string }>;
  };
  expect(manifest.theme_color).toBe('#f7f6fb');
  expect(manifest.icons).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ src: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' }),
      expect.objectContaining({ src: '/icons/icon-512x512.png', sizes: '512x512', type: 'image/png' }),
    ])
  );

  await page.goto('/');
  expect(
    await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)
  ).toBe('light');

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Preferences & Sync', exact: true }).click();
  await page.getByTestId('theme-option-twilight').click();
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
    .toBe('dark');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.classList.contains('dark')))
    .toBe(true);

  // Full reload with the persisted preference re-applies dark color-scheme.
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
    .toBe('dark');

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Preferences & Sync', exact: true }).click();
  await page.getByTestId('theme-option-light').click();
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
    .toBe('light');

  // prefers-reduced-motion disables smooth scrolling and collapses animations/transitions.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reduced = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const body = getComputedStyle(document.body);
    return {
      scrollBehavior: root.scrollBehavior,
      animationDuration: body.animationDuration,
      transitionDuration: body.transitionDuration,
    };
  });
  expect(reduced.scrollBehavior).toBe('auto');
  expect(parseFloat(reduced.animationDuration)).toBeLessThan(0.001);
  expect(parseFloat(reduced.transitionDuration)).toBeLessThan(0.001);
  await page.emulateMedia({ reducedMotion: null });
});

// ============================================================
// M1 / M2 / M3 — Quick checks
// ============================================================

test('M1 desktop: neutral liability ending balance, Pay BNPL/Loan/Card labels and Grouped Accounts helper', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await seedTypedIndexedDB(page, {
    accounts: [
      assetAccount(BANK_ID, 'BPI Checking', 20000, 'bank'),
      liabilityAccount(CARD_ID, 'BPI Visa', 2000, 'credit_card'),
      liabilityAccount(BNPL_ID, 'Afterpay', 500, 'bnpl'),
      liabilityAccount(LOAN_ID, 'Car Loan', 10000, 'loan'),
      assetAccount(CUSTODIAL_ID, 'Shared Bucket', 10000, 'custodial', {
        rollupGroup: 'Household',
        includeInSpendableTotal: false,
      }),
    ],
    categories: [{ id: CAT_FOOD, name: 'Food', type: 'expense' }],
    transactions: [
      {
        amount: 850,
        date: currentMonthDate(10),
        type: 'expense',
        category: 'Food',
        fromAccount: CARD_ID,
        toAccount: null,
        description: 'Team dinner',
      },
    ],
  });
  await page.goto('/');

  // Liability ending balance on Overview is neutral positive Owed, never crimson negative.
  const visaRow = page
    .locator('[data-testid^="account-snapshot-row-"]')
    .filter({ hasText: 'BPI Visa' })
    .first();
  await expect(visaRow).toBeVisible();
  const endingCell = visaRow.getByTestId('account-snapshot-ending');
  await expect(endingCell).toContainText('₱2,850.00');
  await expect(endingCell).not.toContainText('-₱2,850.00');
  await expect(visaRow).toContainText('Owed ₱2,850.00');

  // No duplicate Net/Transactions stat cards: the hero row now shows Income/Expenses/Transfers/Saved.
  const summaryText = await page.locator('main').innerText();
  expect(summaryText).toContain('Income');
  expect(summaryText).toContain('Expenses');
  expect(summaryText).toContain('Transfers');
  expect(summaryText).toContain('Saved');

  await page.goto('/accounts');
  await expect(page.getByRole('heading', { name: 'Grouped Accounts', exact: true })).toBeVisible();
  await expect(page.getByText(/Related accounts combined into one summary/)).toBeVisible();
  await expect(page.getByText(/Shared or custodial money is tracked here separately/)).toBeVisible();

  await expect(page.getByRole('button', { name: 'Pay Card', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pay BNPL', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pay Loan', exact: true })).toBeVisible();
});

test('M1 mobile: empty Overview hides CategoryBreakdown', async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await seedTypedIndexedDB(page, {
    accounts: [assetAccount(CASH_ID, 'Cash Wallet', 1000, 'cash')],
    categories: [{ id: CAT_FOOD, name: 'Food', type: 'expense' }],
    transactions: [],
  });
  await page.goto('/');
  await expect(page.getByText('No data yet').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Breakdown', exact: true })).toHaveCount(0);
});

test('M2: disabled-auth login shows Expense Tracker brand h1', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/login');
  await expect(page.getByRole('heading', { level: 1, name: 'Expense Tracker' })).toBeVisible();
  await expect(page.getByText('No authentication configured.')).toBeVisible();
});

test('M3 desktop: plain copy in QuickAdd, Ledger, Plan bills and no raw emoji icons', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await seedTypedIndexedDB(page, {
    accounts: [
      assetAccount(BANK_ID, 'BPI Checking', 20000, 'bank'),
      liabilityAccount(CARD_ID, 'BPI Visa', 4000, 'credit_card', {
        creditLimit: 50000,
        statementDay: 5,
        paymentDueDay: 25,
      }),
    ],
    categories: [
      { id: CAT_FOOD, name: 'Food', type: 'expense' },
      { id: CAT_TRANSFER, name: 'Savings Transfer', type: 'transaction' },
    ],
    transactions: [
      {
        amount: 850,
        date: currentMonthDate(10),
        type: 'expense',
        category: 'Food',
        fromAccount: BANK_ID,
        toAccount: null,
        description: 'Team dinner',
      },
    ],
    bills: [
      {
        id: BILL_ID,
        accountId: CARD_ID,
        billingDay: 5,
        purchaseDate: '2026-11-15',
        product: 'Phone 0% Installment',
        totalAmount: 48000,
        paidTerms: 2,
        totalTerms: 12,
        monthlyBill: 4000,
        sharedSplitRatio: 0.5,
        active: true,
        notes: null,
        createdAt: Date.UTC(2026, 10, 15),
        updatedAt: Date.UTC(2026, 10, 15),
      },
    ],
  });

  // QuickAdd plain copy
  await page.goto('/');
  await page.locator('header').getByRole('button', { name: 'Add', exact: true }).click();
  const quickAdd = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(quickAdd).toBeVisible();
  await quickAdd.getByTestId('toggle-refund-mode').click();
  await expect(quickAdd.getByText('Reduces category spend', { exact: true })).toBeVisible();
  await expect(quickAdd).not.toContainText(/Contra-expense/i);
  await quickAdd.getByRole('button', { name: 'Transfer', exact: true }).click();
  await expect(quickAdd.getByText(/Recorded together with this transfer/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(quickAdd).toBeHidden();
  expect(await page.locator('body').innerText()).not.toMatch(/Contra-expense|📈|📋|⚠/);

  // Ledger labels (default shared month, no explicit month override)
  await page.goto('/transactions');
  await expect(page.getByRole('button', { name: 'Debit / Credit', exact: true })).toBeVisible();
  await expect(page.getByText('Shared Month', { exact: true })).toBeVisible();
  expect(await page.locator('body').innerText()).not.toMatch(/Contra-expense|📈|📋|⚠/);

  // Plan / Installment Bills copy
  await page.goto('/plan?tab=bills');
  await expect(page.getByTestId('installment-bills-panel')).toBeVisible();
  await expect(page.getByText('Phone 0% Installment')).toBeVisible();
  const planText = await page.locator('main').innerText();
  expect(planText).toMatch(/Installment Bills/i);
  expect(planText).toMatch(/Your Monthly Share/i);
  expect(planText).toMatch(/Shared Monthly Total/i);
  expect(planText).toMatch(/Weekly Set-Aside \(÷4\)/i);
  expect(planText).not.toMatch(/📈|📋|⚠/);
  await visibleTablesHaveCaptionAndScopes(page);
});

test('Settings accounts uses stacked cards at 768×1024 with zero clipping and the table at 1280', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await seedTypedIndexedDB(page, {
    accounts: [
      assetAccount(BANK_ID, 'BPI Checking', 157250),
      liabilityAccount(CARD_ID, 'BPI Visa', 38000, 'credit_card', {
        creditLimit: 100000,
      }),
    ],
    categories: [],
    transactions: [],
  });

  for (const path of ['/settings?section=accounts', '/settings']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
    await expect(page.locator('table:visible')).toHaveCount(0);
    const editButton = page.getByRole('button', { name: 'Edit BPI Visa' }).filter({ visible: true }).first();
    await expect(editButton).toBeVisible();
    const editBox = await editButton.boundingBox();
    expect(editBox).toBeTruthy();
    expect((editBox?.x ?? 0) + (editBox?.width ?? 0)).toBeLessThanOrEqual(768 + 1);
    const overflow = await page.evaluate(() => ({
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
    }));
    expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/settings?section=accounts');
  const table = page.locator('table:visible');
  await expect(table).toHaveCount(1);
  await expect(page.getByRole('columnheader', { name: 'Actions' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Starting Balance' })).toBeVisible();
});
