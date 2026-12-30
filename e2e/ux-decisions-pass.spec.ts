// ============================================================
// E2E: UX Decisions Pass (v0.36.0)
//
// DD-114 device-local hideAmounts persistence and DD-115
// mask-until-focus for monetary inputs across forms. Isolated
// synthetic IndexedDB data only; blank-env local-only export.
// ============================================================

import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  seedIndexedDB,
  type SeedAccount,
  type SeedCategory,
  type SeedTransaction,
} from './fixtures';

const HIDE_KEY = 'expense_tracker_hide_amounts_v1';
const THEME_KEY = 'expense_tracker_theme_v1';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function currentMonthDate(day: number): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(day)}`;
}

async function putRecords(
  page: Page,
  storeName: string,
  records: Record<string, unknown>[],
): Promise<void> {
  await page.evaluate(
    async ({ storeName: name, records: rows }) => {
      const opened = Promise.withResolvers<IDBDatabase>();
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => opened.resolve(request.result);
      request.onerror = () => opened.reject(request.error);
      const db = await opened.promise;
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(name, 'readwrite');
          for (const row of rows) tx.objectStore(name).put(row);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
    { storeName, records },
  );
}

async function readStore<T>(page: Page, storeName: string): Promise<T[]> {
  return (await page.evaluate(async (name) => {
    return await new Promise<unknown[]>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(name, 'readonly');
        const getAll = tx.objectStore(name).getAll();
        getAll.onerror = () => reject(getAll.error);
        getAll.onsuccess = () => {
          db.close();
          resolve(getAll.result);
        };
      };
    });
  }, storeName)) as T[];
}

async function ensureHideAmounts(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Toggle hide amounts' });
  await expect(toggle).toBeVisible();
  // Retry until hydration has settled and the pressed state is true so a
  // pre-hydration click cannot silently no-op.
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if ((await toggle.getAttribute('aria-pressed')) === 'true') return;
    await toggle.click();
    await page.waitForTimeout(100);
  }
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
}

async function expectNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    docClient: document.documentElement.clientWidth,
    bodyScroll: document.body.scrollWidth,
    bodyClient: document.body.clientWidth,
  }));
  expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);
  expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.bodyClient + 1);
}

async function expectNoCurrencyDigits(locator: Locator): Promise<void> {
  const text = await locator.innerText();
  expect(text).not.toMatch(/\u20b1\s?\d/);
  const attrs = await locator.evaluate((root) =>
    Array.from(root.querySelectorAll('*')).flatMap((el) =>
      Array.from(el.attributes).map((attr) => attr.value),
    ),
  );
  for (const value of attrs) {
    expect(value).not.toMatch(/\u20b1\s?\d/);
  }
}

async function expectMaskedInput(input: Locator, raw: string): Promise<void> {
  await expect(input).toHaveValue('');
  await expect(input).toHaveAttribute('placeholder', '****');
  const state = await input.evaluate((el) => ({
    value: (el as HTMLInputElement).value,
    valueAttr: el.getAttribute('value') ?? '',
    outer: el.outerHTML,
    aria: el.getAttribute('aria-label') ?? '',
    title: el.getAttribute('title') ?? '',
  }));
  expect(state.value).toBe('');
  expect(state.valueAttr).toBe('');
  expect(state.outer).not.toContain(raw);
  expect(state.aria).not.toContain(raw);
  expect(state.title).not.toContain(raw);
}

async function focusRevealAndEdit(
  input: Locator,
  expectedRaw: string,
  nextRaw?: string,
  expectedPlaceholder: string | null = '0.00',
): Promise<void> {
  await input.focus();
  await expect(input).toHaveValue(expectedRaw);
  if (expectedPlaceholder === null) {
    await expect(input).not.toHaveAttribute('placeholder');
  } else {
    await expect(input).toHaveAttribute('placeholder', expectedPlaceholder);
  }
  if (nextRaw !== undefined) {
    await input.fill(nextRaw);
    await expect(input).toHaveValue(nextRaw);
  }
  await input.blur();
  await expect(input).toHaveValue('');
  await expect(input).toHaveAttribute('placeholder', '****');
}

async function openQuickAdd(page: Page): Promise<Locator> {
  const width = page.viewportSize()?.width ?? 0;
  if (width >= 768) {
    await page.locator('header').getByRole('button', { name: 'Add', exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Quick Add', exact: true }).click();
  }
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openFirstEditTransaction(page: Page): Promise<void> {
  const direct = page.getByRole('button', { name: 'Edit transaction' }).filter({ visible: true });
  const actions = page
    .getByRole('button', { name: 'Transaction actions' })
    .filter({ visible: true });
  await expect
    .poll(async () => (await direct.count()) + (await actions.count()))
    .toBeGreaterThan(0);
  if ((await direct.count()) > 0) {
    await direct.first().click();
    return;
  }
  await actions.first().click();
  await page.getByRole('menu').getByRole('menuitem', { name: 'Edit' }).click();
}

const BASE_ACCOUNTS: Array<SeedAccount & Record<string, unknown>> = [
  {
    id: 'acct-bank',
    name: 'BPI Checking',
    startingBalance: 12345,
    sortOrder: 0,
    accountClass: 'asset',
    accountType: 'bank',
    includeInSpendableTotal: true,
    archived: false,
  },
  {
    id: 'acct-cash',
    name: 'Cash Wallet',
    startingBalance: 1000,
    sortOrder: 1,
    accountClass: 'asset',
    accountType: 'cash',
    includeInSpendableTotal: true,
    archived: false,
  },
  {
    id: 'acct-card',
    name: 'BPI Credit Card',
    startingBalance: -1500,
    sortOrder: 2,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    creditLimit: 50000,
    statementDay: 5,
    paymentDueDay: 15,
    archived: false,
  },
];

const BASE_CATEGORIES: SeedCategory[] = [
  { id: 'cat-food', name: 'Food', type: 'expense' },
  { id: 'cat-fees', name: 'Bank Fees', type: 'expense' },
  { id: 'cat-transfer', name: 'Transfer', type: 'transaction' },
  { id: 'cat-salary', name: 'Salary', type: 'income' },
];

function monthKey(): string {
  return todayIso().slice(0, 7);
}

function seededExpense(): SeedTransaction {
  return {
    id: 'tx-seed-lunch',
    amount: 500,
    date: currentMonthDate(1),
    type: 'expense',
    category: 'Food',
    categoryId: 'cat-food',
    fromAccount: 'acct-cash',
    toAccount: null,
    description: 'Seed lunch',
  };
}

test('W1/R1/R2: hideAmounts persists device-locally across reloads, routes, months, and corrupt fallback', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [seededExpense()],
    budgetTargets: [
      {
        id: 'bt-food',
        category: 'Food',
        categoryId: 'cat-food',
        month: monthKey(),
        amount: 1500,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  });

  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'Toggle hide amounts' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('overview-metric-expenses')).toContainText('₱');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate((key) => localStorage.getItem(key), HIDE_KEY)).toBe('true');
  await expect(page.getByTestId('overview-metric-expenses')).toContainText('****');
  await expectNoCurrencyDigits(page.locator('main'));

  // Reload restores hidden mode after mount.
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('overview-metric-expenses')).toContainText('****');

  // Month change preserves the device preference.
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('overview-net-cash-flow')).toContainText('****');

  // Routes preserve the device preference.
  await page.goto('/accounts');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('main')).toContainText('****');
  await expectNoCurrencyDigits(page.locator('main'));

  await page.goto('/plan?tab=budgets');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  const budgetRegion = page.getByRole('region', { name: 'Monthly Budget' });
  await expect(budgetRegion).toBeVisible();
  await expect(budgetRegion).toContainText('****');
  await expectNoCurrencyDigits(budgetRegion);

  // Toggling off persists false across reload.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate((key) => localStorage.getItem(key), HIDE_KEY)).toBe('false');
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toContainText('₱');

  // Corrupt stored value falls back to visible safely.
  await page.evaluate((key) => localStorage.setItem(key, 'corrupted'), HIDE_KEY);
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toContainText('₱');

  // 320px: preference still persists across reload without overflow.
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await ensureHideAmounts(page);
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('overview-metric-expenses')).toContainText('****');
  await expectNoOverflow(page);
});

test('W2/R3/R4: Settings, QuickAdd, and Edit transaction mask unfocused monetary inputs and save raw drafts', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [seededExpense()],
  });

  // Settings account starting balance + credit limit.
  await page.goto('/settings?section=accounts');
  await ensureHideAmounts(page);
  const editBankMobile = page
    .getByRole('button', { name: 'Edit BPI Checking', exact: true })
    .filter({ visible: true });
  if ((await editBankMobile.count()) > 0) {
    await editBankMobile.first().click();
  } else {
    const row = page
      .getByRole('table', { name: 'Accounts' })
      .locator('tr')
      .filter({ hasText: 'BPI Checking' });
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
  }
  const startingInput = page
    .getByLabel(/Starting balance/i)
    .filter({ visible: true })
    .first();
  await expectMaskedInput(startingInput, '12345');
  await focusRevealAndEdit(startingInput, '12345', '13000', null);
  await page.getByRole('button', { name: 'Save', exact: true }).filter({ visible: true }).first().click();
  await expect
    .poll(async () => {
      const accounts = await readStore<{ id: string; startingBalance: number }>(page, 'accounts');
      return accounts.find((account) => account.id === 'acct-bank')?.startingBalance;
    })
    .toBe(13000);

  const editCardMobile = page
    .getByRole('button', { name: 'Edit BPI Credit Card', exact: true })
    .filter({ visible: true });
  if ((await editCardMobile.count()) > 0) {
    await editCardMobile.first().click();
  } else {
    const row = page
      .getByRole('table', { name: 'Accounts' })
      .locator('tr')
      .filter({ hasText: 'BPI Credit Card' });
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
  }
  const creditLimit = page
    .getByLabel('Credit Limit (₱)')
    .filter({ visible: true })
    .first();
  await expectMaskedInput(creditLimit, '50000');
  await focusRevealAndEdit(creditLimit, '50000', '60000', 'Optional');
  // Non-monetary fields stay visible.
  await expect(
    page.getByLabel('Statement Day (1–28)').filter({ visible: true }).first()
  ).toHaveValue('5');
  await page.getByRole('button', { name: 'Save', exact: true }).filter({ visible: true }).first().click();
  await expect
    .poll(async () => {
      const accounts = await readStore<{ id: string; creditLimit?: number }>(page, 'accounts');
      return accounts.find((account) => account.id === 'acct-card')?.creditLimit;
    })
    .toBe(60000);

  // QuickAdd amount + transfer fee.
  await page.goto('/');
  await ensureHideAmounts(page);
  const dialog = await openQuickAdd(page);
  await dialog
    .getByRole('group', { name: 'Transaction type' })
    .getByRole('button', { name: 'Transfer' })
    .click();
  const amountInput = dialog.getByLabel('Amount', { exact: true });
  await amountInput.blur();
  await expectMaskedInput(amountInput, '100');
  await amountInput.focus();
  await amountInput.fill('100');
  await amountInput.blur();
  await expectMaskedInput(amountInput, '100');

  await dialog.getByRole('group', { name: 'From Account' }).getByRole('button', { name: 'BPI Checking' }).click();
  await dialog.getByRole('group', { name: 'To Account' }).getByRole('button', { name: 'Cash Wallet' }).click();
  await dialog.getByTestId('toggle-transfer-fee').click();
  const feeInput = dialog.getByTestId('input-transfer-fee');
  await expectMaskedInput(feeInput, '15');
  await feeInput.focus();
  await feeInput.fill('15');
  await feeInput.blur();
  await expectMaskedInput(feeInput, '15');
  await expect(dialog.getByTestId('transfer-fee-preview')).toContainText('****');
  await dialog.getByRole('button', { name: 'Save Transfer', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(async () => {
      const txs = await readStore<{ amount: number; feeAmount?: number; type: string }>(
        page,
        'transactions',
      );
      const created = txs.find(
        (tx) => tx.type === 'transaction' && tx.amount === 100 && tx.feeAmount === 15,
      );
      return Boolean(created);
    })
    .toBe(true);

  // Edit transaction modal amount + fee.
  await page.goto('/transactions?month=all');
  await ensureHideAmounts(page);
  await openFirstEditTransaction(page);
  const editDialog = page.getByRole('dialog', { name: 'Edit Transaction' });
  await expect(editDialog).toBeVisible();
  const editAmount = editDialog.getByLabel('Amount', { exact: true });
  await expectMaskedInput(editAmount, '100');
  await focusRevealAndEdit(editAmount, '100', '250');
  const editFee = editDialog.getByTestId('input-transfer-fee');
  await expectMaskedInput(editFee, '15');
  await focusRevealAndEdit(editFee, '15', '25', '15');
  await editDialog.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(editDialog).toHaveCount(0);
  await expect
    .poll(async () => {
      const txs = await readStore<{ amount: number; feeAmount?: number; type: string }>(
        page,
        'transactions',
      );
      const edited = txs.find(
        (tx) => tx.type === 'transaction' && tx.amount === 250 && tx.feeAmount === 25,
      );
      return Boolean(edited);
    })
    .toBe(true);
});

test('W2/R3/R4: Reconcile, Available Balance, and Installment modal mask monetary inputs and save raw values', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [seededExpense()],
  });
  await putRecords(page, 'installmentBills', []);

  // Reconcile drawer current balance.
  await page.goto('/accounts?tab=reconcile');
  await ensureHideAmounts(page);
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    await page.getByTestId('reconcile-row-acct-bank').click();
  }
  const drawer = page.locator('section[aria-label="Reconcile BPI Checking"]');
  await expect(drawer).toBeVisible();
  const reconcileInput = drawer.getByLabel('Current balance for BPI Checking');
  await expectMaskedInput(reconcileInput, '5000');
  await reconcileInput.focus();
  await reconcileInput.fill('5000');
  await reconcileInput.blur();
  await expectMaskedInput(reconcileInput, '5000');
  await focusRevealAndEdit(reconcileInput, '5000', '5200', 'Enter balance');
  await expectNoCurrencyDigits(drawer);
  await expect
    .poll(async () => {
      const snapshots = await readStore<{ accountId: string; value: number }>(
        page,
        'balanceSnapshots',
      );
      return snapshots.find((snap) => snap.accountId === 'acct-bank')?.value;
    })
    .toBe(5200);

  // Available Balance current + sub-split amounts.
  await page.goto('/available-balance');
  await ensureHideAmounts(page);
  const availableInput = page
    .getByLabel('Current balance for BPI Checking')
    .filter({ visible: true })
    .first();
  await expectMaskedInput(availableInput, '5200');
  await focusRevealAndEdit(availableInput, '5200', '6000', 'Enter balance');
  await expect
    .poll(async () => {
      const snapshots = await readStore<{ accountId: string; value: number }>(
        page,
        'balanceSnapshots',
      );
      return snapshots.find((snap) => snap.accountId === 'acct-bank')?.value;
    })
    .toBe(6000);

  await page.getByRole('button', { name: 'Enable sub-split' }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: '+ Add sub-split' }).filter({ visible: true }).first().click();
  const subAmount = page.getByLabel('Sub-split amount').filter({ visible: true }).first();
  await expectMaskedInput(subAmount, '2000');
  await subAmount.focus();
  await subAmount.fill('2000');
  await subAmount.blur();
  await expectMaskedInput(subAmount, '2000');
  await focusRevealAndEdit(subAmount, '2000', undefined, '0.00');
  await expect(
    page.getByLabel('Sub-split label').filter({ visible: true }).first()
  ).toHaveAttribute('placeholder', 'Label');

  // Installment modal total/monthly.
  await page.goto('/plan?tab=bills');
  await ensureHideAmounts(page);
  await page.getByTestId('btn-add-bill').filter({ visible: true }).first().click();
  const billDialog = page.getByRole('dialog');
  await expect(billDialog).toBeVisible();
  const totalInput = billDialog.getByLabel('Total Amount (₱)');
  await expectMaskedInput(totalInput, '1200');
  await totalInput.focus();
  await totalInput.fill('1200');
  await billDialog.getByLabel('Product / Description').fill('Test Installment');
  await expectMaskedInput(totalInput, '1200');
  const monthlyInput = billDialog.getByLabel('Monthly Bill (₱)');
  await expectMaskedInput(monthlyInput, '100');
  await monthlyInput.focus();
  await monthlyInput.fill('100');
  await billDialog.getByLabel('Total Terms').fill('12');
  await expect(billDialog.getByLabel('Total Terms')).toHaveValue('12');
  await expectMaskedInput(monthlyInput, '100');
  await expect(billDialog.getByTestId('installment-monthly-preview')).toContainText('****');
  await expectNoCurrencyDigits(billDialog);
  await billDialog.getByRole('button', { name: 'Add Bill', exact: true }).click();
  await expect(billDialog).toHaveCount(0);
  await expect
    .poll(async () => {
      const bills = await readStore<{
        product: string;
        totalAmount: number;
        monthlyBill: number;
        totalTerms: number;
      }>(page, 'installmentBills');
      const created = bills.find((bill) => bill.product === 'Test Installment');
      return created
        ? { totalAmount: created.totalAmount, monthlyBill: created.monthlyBill, totalTerms: created.totalTerms }
        : null;
    })
    .toEqual({ totalAmount: 1200, monthlyBill: 100, totalTerms: 12 });
});

test('W2/R3/R4: Stock transaction and Payout calculator mask monetary inputs, keep quantities/percentages visible, and save raw values', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [],
  });
  await putRecords(page, 'stocks', [
    {
      id: 'stock-bdo',
      ticker: 'BDO',
      type: 'stock',
      name: 'BDO Unibank',
      currentPrice: 110,
      priceUpdatedAt: 1,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  ]);

  // Stock transaction form: Amount / Price / Fees masked; Shares visible.
  await page.goto('/stocks?section=transactions');
  await ensureHideAmounts(page);
  await page.getByRole('button', { name: '+ Add Transaction' }).click();
  await page.getByLabel('Stock', { exact: true }).selectOption('stock-bdo');
  const sharesInput = page.getByLabel('Shares');
  await sharesInput.fill('10');
  await expect(sharesInput).toHaveValue('10');

  const amountToggle = page
    .locator('label', { hasText: 'Enter by total amount' })
    .filter({ visible: true })
    .first();
  await amountToggle.click();
  const stockAmount = page.getByLabel('Amount', { exact: true });
  await expectMaskedInput(stockAmount, '500');
  await stockAmount.focus();
  await stockAmount.fill('500');
  await stockAmount.blur();
  await expectMaskedInput(stockAmount, '500');
  await amountToggle.click();
  await sharesInput.fill('10');

  const priceInput = page.getByLabel('Price per Share');
  const feesInput = page.getByLabel('Fees');
  await expectMaskedInput(priceInput, '100');
  await priceInput.focus();
  await priceInput.fill('100');
  await priceInput.blur();
  await expectMaskedInput(priceInput, '100');
  await focusRevealAndEdit(priceInput, '100', undefined, '0.00');

  await feesInput.focus();
  await feesInput.fill('5');
  await feesInput.blur();
  await expectMaskedInput(feesInput, '5');
  await focusRevealAndEdit(feesInput, '5', undefined, '0.00');
  await expect(page.getByText(/^Total \(/).locator('xpath=..')).toContainText('****');
  await expectNoCurrencyDigits(page.locator('form'));
  await page.getByRole('button', { name: /Add Transaction/i }).click();
  await expect(page.getByLabel('Shares')).toHaveCount(0);
  await expect
    .poll(async () => {
      const txs = await readStore<{
        stockId: string;
        shares: number;
        pricePerShare: number;
        fees: number;
        totalAmount: number;
      }>(page, 'stockTransactions');
      const created = txs.find((tx) => tx.stockId === 'stock-bdo');
      return created
        ? {
            shares: created.shares,
            pricePerShare: created.pricePerShare,
            fees: created.fees,
            totalAmount: created.totalAmount,
          }
        : null;
    })
    .toEqual({ shares: 10, pricePerShare: 100, fees: 5, totalAmount: 1005 });

  // Legacy /payout Total + amount-mode row; percentages stay visible.
  await page.goto('/payout');
  await ensureHideAmounts(page);
  const payoutTotal = page.getByLabel('Total Amount');
  await expectMaskedInput(payoutTotal, '1000');
  await payoutTotal.focus();
  await payoutTotal.fill('1000');
  await payoutTotal.blur();
  await expectMaskedInput(payoutTotal, '1000');
  await page.getByRole('button', { name: 'By Amount' }).click();
  const rowAmount = page.getByLabel('Savings amount');
  await expectMaskedInput(rowAmount, '1000');
  await rowAmount.focus();
  await rowAmount.fill('1000');
  await rowAmount.blur();
  await expectMaskedInput(rowAmount, '1000');
  await focusRevealAndEdit(rowAmount, '1000', undefined, '0');

  await page.getByRole('button', { name: 'Enable sub-split for Savings' }).click();
  await page.getByRole('button', { name: /Savings Sub-Split/ }).click();
  const emergencyPct = page.getByLabel('Savings Emergency percentage');
  await expect(emergencyPct).toHaveValue('50');
  const output = page.getByRole('heading', { name: 'Output' }).locator('xpath=../..');
  await expect(output).toContainText('****');
  await expectNoCurrencyDigits(output);
  await expectNoCurrencyDigits(page.locator('main'));
  await page.getByRole('button', { name: 'Save Payout' }).click();
  await expect
    .poll(async () => {
      const payouts = await readStore<{
        totalAmount: number;
        splitMode: string;
        splits: Array<{ person: string; value: number }>;
      }>(page, 'payouts');
      const latest = payouts.at(-1);
      return latest
        ? {
            totalAmount: latest.totalAmount,
            splitMode: latest.splitMode,
            savings: latest.splits[0]?.value,
          }
        : null;
    })
    .toEqual({ totalAmount: 1000, splitMode: 'amount', savings: 1000 });
});

test('W2/R7: masked inputs remain usable without horizontal overflow at 320/390 in Light and Twilight', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [seededExpense()],
  });
  await putRecords(page, 'installmentBills', []);

  // 320 Light: QuickAdd masked amount + fee inside the viewport.
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await ensureHideAmounts(page);
  await expectNoOverflow(page);
  const dialog = await openQuickAdd(page);
  await dialog
    .getByRole('group', { name: 'Transaction type' })
    .getByRole('button', { name: 'Transfer' })
    .click();
  const amountInput = dialog.getByLabel('Amount', { exact: true });
  await amountInput.blur();
  await expectMaskedInput(amountInput, '100');
  await dialog.getByTestId('toggle-transfer-fee').click();
  await expectMaskedInput(dialog.getByTestId('input-transfer-fee'), '15');
  await expectNoOverflow(page);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);

  // 390 Twilight: Installment modal masked inputs stay inside the viewport.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate((key) => localStorage.setItem(key, 'twilight'), THEME_KEY);
  await page.goto('/plan?tab=bills');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.classList.contains('dark')))
    .toBe(true);
  await ensureHideAmounts(page);
  await expectNoOverflow(page);
  await page.getByTestId('btn-add-bill').filter({ visible: true }).first().click();
  const billDialog = page.getByRole('dialog');
  await expect(billDialog).toBeVisible();
  await expectMaskedInput(billDialog.getByLabel('Total Amount (₱)'), '1200');
  await expectMaskedInput(billDialog.getByLabel('Monthly Bill (₱)'), '100');
  await expectNoOverflow(page);
  const modalBox = await billDialog.boundingBox();
  expect(modalBox?.width ?? 999).toBeLessThanOrEqual(390);
});
