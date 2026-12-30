// ============================================================
// E2E: Overview liability-row Pay action (v0.38.0, DD-123)
//
// Narrow DD-110/111 exception: active owed liability rows in the Overview
// Accounts Snapshot expose a compact Pay action; everything else stays hidden.
// Clicking opens QuickAdd prefill with no write until Save.
// ============================================================

import { test, expect, type Page } from '@playwright/test';
import { seedIndexedDB, type SeedAccount, type SeedTransaction } from './fixtures';

function currentMonthDate(day: number): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const ACCOUNTS: SeedAccount[] = [
  {
    id: 'card-active',
    name: 'BPI Visa',
    startingBalance: -2500,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    creditLimit: 20000,
    rollupGroup: 'Cards Total',
  },
  {
    id: 'bnpl-active',
    name: 'Shopee PayLater',
    startingBalance: -800,
    accountClass: 'liability',
    accountType: 'bnpl',
    includeInSpendableTotal: false,
  },
  {
    id: 'loan-active',
    name: 'Car Loan',
    startingBalance: -15000,
    accountClass: 'liability',
    accountType: 'loan',
    includeInSpendableTotal: false,
  },
  {
    id: 'card-archived',
    name: 'Old Card',
    startingBalance: -400,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    archived: true,
  },
  {
    id: 'card-overpaid',
    name: 'Overpaid Card',
    startingBalance: 500,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
  },
  {
    id: 'cash-active',
    name: 'Cash Wallet',
    startingBalance: 1000,
    accountClass: 'asset',
    accountType: 'cash',
    includeInSpendableTotal: true,
  },
];

const CATEGORIES = [
  { id: 'cat-food', name: 'Food', type: 'expense' },
  { id: 'cat-salary', name: 'Salary', type: 'income' },
  { id: 'cat-transfer', name: 'Bank Transfer', type: 'transaction' },
];

function seedTransactions(): SeedTransaction[] {
  return [
    {
      amount: 25,
      date: currentMonthDate(2),
      type: 'expense',
      category: 'Food',
      fromAccount: 'missing-account',
      toAccount: null,
      description: 'Orphan expense',
    },
    {
      amount: 5000,
      date: currentMonthDate(1),
      type: 'income',
      category: 'Salary',
      fromAccount: null,
      toAccount: 'cash-active',
      description: 'Salary',
    },
  ];
}

async function transactionCount(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<number>((resolve, reject) => {
        const tx = db.transaction('transactions', 'readonly');
        const request = tx.objectStore('transactions').count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
}

async function readTransactions(page: Page): Promise<Array<Record<string, unknown>>> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const tx = db.transaction('transactions', 'readonly');
        const request = tx.objectStore('transactions').getAll();
        request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
}

test('Overview Pay action is limited to active owed liabilities, opens prefilled QuickAdd without writing, and Cancel leaves data untouched', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    transactions: seedTransactions(),
  });
  await page.goto('/');

  const activeRow = page.getByTestId('account-snapshot-row-card-active');
  const payButton = activeRow.getByRole('button', { name: 'Pay Card for BPI Visa' });
  await expect(payButton).toBeVisible();
  await expect(payButton).toHaveText('Pay Card');
  await expect(payButton).toHaveAttribute('aria-label', 'Pay Card for BPI Visa');
  await expect(page.getByTestId('account-snapshot-row-bnpl-active').getByRole('button', { name: 'Pay BNPL for Shopee PayLater' })).toHaveText('Pay BNPL');
  await expect(page.getByTestId('account-snapshot-row-loan-active').getByRole('button', { name: 'Pay Loan for Car Loan' })).toHaveText('Pay Loan');

  for (const hiddenAccountId of [
    'card-archived',
    'card-overpaid',
    'cash-active',
  ]) {
    const row = page.getByTestId(`account-snapshot-row-${hiddenAccountId}`);
    await expect(row).toBeVisible();
    await expect(row.getByRole('button', { name: /^Pay / })).toHaveCount(0);
  }
  await expect(page.getByTestId('account-snapshot-row-_orphaned').getByRole('button', { name: /^Pay / })).toHaveCount(0);
  await expect(page.getByTestId('account-snapshot-rollup-Cards Total').getByRole('button', { name: /^Pay / })).toHaveCount(0);
  await expect(page.getByTestId('account-snapshot-total').getByRole('button', { name: /^Pay / })).toHaveCount(0);

  const before = await transactionCount(page);
  await payButton.click();
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('group', { name: 'Transaction type' }).getByRole('button', { name: 'Transfer' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    dialog.getByRole('group', { name: 'To Account' }).getByRole('button', { name: 'BPI Visa' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('#quick-add-note')).toHaveValue('Pay BPI Visa');
  await expect(dialog.getByLabel('Amount')).toHaveValue('');
  await expect(
    dialog.getByRole('group', { name: 'From Account' }).locator('[aria-pressed="true"]'),
  ).toHaveCount(0);
  expect(await transactionCount(page)).toBe(before);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await transactionCount(page)).toBe(before);

  // Save flow writes a transfer into the liability once the user supplies a source and amount.
  await payButton.click();
  const dialog2 = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await dialog2.getByRole('group', { name: 'From Account' }).getByRole('button', { name: 'Cash Wallet' }).click();
  await dialog2.getByLabel('Amount').fill('500');
  await dialog2.getByRole('button', { name: 'Save Transfer' }).click();
  await expect(dialog2).toBeHidden();
  await expect.poll(() => transactionCount(page)).toBe(before + 1);
  const saved = (await readTransactions(page)).find((tx) => tx.description === 'Pay BPI Visa');
  expect(saved).toMatchObject({
    type: 'transaction',
    fromAccount: 'cash-active',
    toAccount: 'card-active',
    category: 'Bank Transfer',
    amount: 500,
  });
});

test('Overview Pay action is mobile-accessible with 44px target and no overflow at 320/390', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    transactions: seedTransactions(),
  });
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    const activeRow = page.getByTestId('account-snapshot-row-card-active');
    const payButton = activeRow.getByRole('button', { name: 'Pay Card for BPI Visa' });
    await expect(payButton).toBeVisible();
    const box = await payButton.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    const overflow = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(overflow.scroll).toBeLessThanOrEqual(overflow.client + 1);

    // Locked Overview order remains intact with the inline action present.
    const hero = page.getByRole('region', { name: 'Monthly overview' });
    const budget = page.getByRole('region', { name: 'Monthly Budget' });
    const accounts = page.getByRole('region', { name: 'Accounts' });
    await expect(hero).toBeVisible();
    await expect(budget).toBeVisible();
    await expect(accounts).toBeVisible();
    const [heroBox, budgetBox, accountsBox] = await Promise.all([
      hero.boundingBox(),
      budget.boundingBox(),
      accounts.boundingBox(),
    ]);
    expect(heroBox && budgetBox && accountsBox).toBeTruthy();
    if (heroBox && budgetBox && accountsBox) {
      expect(budgetBox.y).toBeGreaterThanOrEqual(heroBox.y);
      expect(accountsBox.y).toBeGreaterThanOrEqual(budgetBox.y);
    }
  }
});
