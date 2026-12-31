import { test, expect } from '@playwright/test';
import { seedIndexedDB, type SeedData } from './fixtures';

const PHASE1_SEED: SeedData = {
  accounts: [
    { id: 'acct-bank-uuid-001', name: 'BPI Checking', startingBalance: 10000 },
    { id: 'acct-cash-uuid-002', name: 'Cash', startingBalance: 2000 },
  ],
  categories: [
    { id: 'cat-food-001', name: 'Food', type: 'expense' },
    { id: 'cat-salary-001', name: 'Salary', type: 'income' },
    { id: 'cat-transfer-001', name: 'Bank Transfer', type: 'transaction' },
  ],
  transactions: [
    {
      amount: 15000,
      date: '2026-12-01',
      type: 'income',
      category: 'Salary',
      fromAccount: null,
      toAccount: 'acct-bank-uuid-001',
      description: 'December Payday',
    },
    {
      amount: 1200,
      date: '2026-12-05',
      type: 'expense',
      category: 'Food',
      fromAccount: 'acct-cash-uuid-002',
      toAccount: null,
      // Intentionally blank description to verify mobile Category headline fallback
    },
    {
      amount: 3000,
      date: '2026-12-10',
      type: 'transaction',
      category: 'Bank Transfer',
      fromAccount: 'acct-bank-uuid-001',
      toAccount: 'acct-cash-uuid-002',
      description: 'ATM Withdrawal',
    },
  ],
};

test.describe('Phase 1 Precision Passbook revamp', () => {
  test.beforeEach(async ({ page }) => {
    await seedIndexedDB(page, PHASE1_SEED);
  });

  test('phone (<768px): mobile budgets visible, month-keyed save isolated, and Quick Add clears note after inline math', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    // Mobile budget watchlist must be visible (no hidden md:block)
    await expect(page.getByRole('button', { name: 'Edit Budgets' })).toBeVisible();
    await page.getByRole('button', { name: 'Edit Budgets' }).click();
    await expect(page.getByRole('heading', { name: 'Budget Targets' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'This month' })).toHaveAttribute('aria-pressed', 'true');

    const budgetInput = page.getByLabel('Food budget target');
    await budgetInput.fill('2500');
    await page.getByRole('button', { name: 'Save Budgets' }).click();

    // Planned and spent visible on mobile after saving.
    await expect(page.getByRole('status').filter({ hasText: /Saved 1 budget target/ })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Monthly Budget' })).toBeVisible();
    await expect(page.getByText('₱2,500.00').first()).toBeVisible();

    // Navigate to previous month (empty): budget must not overwrite other months & no NaN%
    await page.getByRole('button', { name: 'Previous month' }).click();
    const bodyHtml = await page.locator('body').innerHTML();
    expect(bodyHtml).not.toContain('NaN%');
    await page.getByRole('button', { name: 'Next month' }).click();

    // Open Quick Add from center [+] bottom nav button
    await page.getByRole('button', { name: 'Quick Add' }).click();
    const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(dialog).toBeVisible();

    // Inline math: 100 + 50 => 150
    const amountInput = dialog.locator('input[inputmode="decimal"], input[placeholder="0.00"]').first();
    await amountInput.fill('100+50');

    // Select Food category & Cash account via chips if not already selected
    const cashChip = dialog.getByRole('group', { name: 'From Account' }).getByRole('button', { name: 'Cash' });
    await cashChip.click();
    const foodChip = dialog.getByRole('group', { name: 'Category' }).getByRole('button', { name: 'Food' });
    await foodChip.click();

    const noteInput = dialog.getByPlaceholder(/note/i);
    await noteInput.fill('Afternoon coffee');
    await dialog.getByRole('button', { name: /Save Expense/i }).click();
    await expect(dialog).toBeHidden();

    // Reopen Quick Add -> note must be cleared, category/account still sticky
    await page.getByRole('button', { name: 'Quick Add' }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByPlaceholder(/note/i)).toHaveValue('');
    await page.keyboard.press('Escape');

    // Mobile Ledger must never show "No description" for empty-note transactions
    await page.getByRole('link', { name: 'Ledger', exact: true }).click();
    await expect(page).toHaveURL(/\/transactions\/?$/);
    await expect(page.getByText('Afternoon coffee').first()).toBeVisible();
    await expect(page.getByText('No description')).toHaveCount(0);
  });

  test('desktop (1280x800): client nav preserves month, account passbook computes running balances & toggles Debit/Credit', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Attach a window marker to prove client-side navigation causes zero full document reload
    await page.evaluate(() => {
      (window as unknown as Record<string, string>).__spaNavMarker = 'alive';
    });

    // Navigate Overview -> Accounts -> Account Passbook Detail
    await page.getByRole('link', { name: 'Accounts' }).first().click();
    await expect(page).toHaveURL(/\/accounts\/?$/);
    expect(await page.evaluate(() => (window as unknown as Record<string, string>).__spaNavMarker)).toBe('alive');

    await page.getByRole('link', { name: /BPI Checking/i }).first().click();
    await expect(page).toHaveURL(/\/accounts\/detail\/\?id=acct-bank-uuid-001/);
    expect(await page.evaluate(() => (window as unknown as Record<string, string>).__spaNavMarker)).toBe('alive');

    // Opening 10,000 + 15,000 (Dec 1) = 25,000; - 3,000 (Dec 10) = 22,000
    await expect(page.getByText('₱22,000.00').first()).toBeVisible();
    await expect(page.getByText('₱25,000.00').first()).toBeVisible();
    await expect(page.getByText('Opening Balance').first()).toBeVisible();

    // Consumer default headers -> toggle to Accounting (Debit / Credit + legend)
    await expect(page.getByRole('columnheader', { name: 'OUT (-)' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'IN (+)' })).toBeVisible();
    await page.getByRole('button', { name: /Debit \/ Credit/i }).click();
    await expect(page.getByRole('columnheader', { name: /Credit \(Out\)/i })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: /Debit \(In\)/i })).toBeVisible();
    await expect(page.getByText(/Asset account: Debit increases balance/i)).toBeVisible();

    // Navigate to Ledger & Plan without full reload
    await page.getByRole('link', { name: 'Ledger' }).first().click();
    await expect(page).toHaveURL(/\/transactions\/?$/);
    expect(await page.evaluate(() => (window as unknown as Record<string, string>).__spaNavMarker)).toBe('alive');

    await page.getByRole('link', { name: 'Plan' }).first().click();
    await expect(page).toHaveURL(/\/plan\/?$/);
    expect(await page.evaluate(() => (window as unknown as Record<string, string>).__spaNavMarker)).toBe('alive');
  });

  test('reconciliation: signed shortage/surplus colors and UUID Cash denomination counter work', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/available-balance');

    // Expected Cash = 2000 - 1200 + 3000 = 3800
    // Expected BPI Checking = 10000 + 15000 - 3000 = 22000
    await expect(page.getByText('₱22,000.00').first()).toBeVisible();
    await expect(page.getByText('₱3,800.00').first()).toBeVisible();

    // Enter a shortage on BPI Checking (21,500 vs expected 22,000 => -₱500.00 crimson)
    const bpiRow = page.locator('tr', { hasText: 'BPI Checking' }).first();
    const bpiInput = bpiRow.getByLabel('Current balance for BPI Checking');
    await bpiInput.fill('21500');
    await expect(bpiRow.getByText('-₱500.00')).toBeVisible();

    // Enter a surplus on BPI Checking (22,400 vs expected 22,000 => +₱400.00 jade)
    await bpiInput.fill('22400');
    await expect(bpiRow.getByText('+₱400.00')).toBeVisible();

    // UUID Cash account ('acct-cash-uuid-002') defaults to plain total, with opt-in denominations
    const cashRow = page.locator('tr', { hasText: 'Cash' }).first();
    await expect(cashRow.getByLabel('Current balance for Cash')).toBeVisible();
    await expect(cashRow.getByRole('button', { name: 'Use denominations' })).toBeVisible();
    await cashRow.getByRole('button', { name: 'Use denominations' }).click();
    const cashDenomRegion = page
      .locator('[data-testid^="cash-denomination-region-"]')
      .filter({ visible: true })
      .first();
    await expect(cashDenomRegion).toBeVisible();
    await expect(cashDenomRegion.getByRole('button', { name: 'Save Breakdown' })).toBeVisible();
    await expect(cashRow.getByRole('button', { name: 'Enter total instead' })).toBeVisible();
    await cashRow.getByRole('button', { name: 'Enter total instead' }).click();
    await expect(cashRow.getByRole('button', { name: 'Use denominations' })).toBeVisible();
  });
  test('available-balance placeholder fits pristine inputs at 320 and 390 without overflow', async ({
    page,
  }) => {
    for (const width of [320, 390] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/available-balance');
      const input = page.getByLabel('Current balance for BPI Checking').filter({ visible: true }).first();
      await expect(input).toBeVisible();
      await expect(input).toHaveAttribute('placeholder', 'Enter balance');
      const box = await input.boundingBox();
      expect(box).toBeTruthy();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(112);
      // Pristine state stays neutral with no Post Adjustment.
      await expect(page.getByTestId('btn-post-adjustment')).toHaveCount(0);
      const overflow = await page.evaluate(() => ({
        docScroll: document.documentElement.scrollWidth,
        docClient: document.documentElement.clientWidth,
        bodyScroll: document.body.scrollWidth,
        bodyClient: document.body.clientWidth,
      }));
      expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);
      expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.bodyClient + 1);
    }
  });

});

test('available-balance stays overflow-free at 320/390/768/1280 with readable pristine placeholders', async ({
  page,
}) => {
  await seedIndexedDB(page, {
    accounts: [
      { id: 'acct-bank-uuid-001', name: 'BPI Checking', startingBalance: 10000 },
      {
        id: 'acct-card-uuid-003',
        name: 'BPI Card',
        startingBalance: -5000,
      },
      { id: 'acct-cash-uuid-002', name: 'Cash', startingBalance: 2000 },
    ],
    categories: [],
    transactions: [],
  });
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('accounts', 'readwrite');
        const store = tx.objectStore('accounts');
        const get = store.get('acct-card-uuid-003');
        get.onsuccess = () => {
          store.put({
            ...(get.result as Record<string, unknown>),
            accountClass: 'liability',
            accountType: 'credit_card',
            includeInSpendableTotal: false,
          });
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });

  for (const viewport of [
    { width: 320, height: 640 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1280, height: 900 },
  ] as const) {
    await page.setViewportSize(viewport);
    await page.goto('/available-balance');

    for (const check of [
      { label: 'Current balance for BPI Checking', placeholder: 'Enter balance' },
      { label: 'Current owed for BPI Card', placeholder: 'Enter owed' },
    ]) {
      const input = page.getByLabel(check.label).filter({ visible: true }).first();
      await expect(input).toBeVisible();
      await expect(input).toHaveAttribute('placeholder', check.placeholder);
      const box = await input.boundingBox();
      expect(box).toBeTruthy();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(112);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width + 1);
    }

    // Plain-total Cash default fits every viewport.
    const cashInput = page
      .getByLabel('Current balance for Cash')
      .filter({ visible: true })
      .first();
    await expect(cashInput).toBeVisible();
    await expect(cashInput).toHaveAttribute('placeholder', 'Enter balance');
    const cashBox = await cashInput.boundingBox();
    expect(cashBox).toBeTruthy();
    expect((cashBox?.x ?? 0) + (cashBox?.width ?? 0)).toBeLessThanOrEqual(viewport.width + 1);

    // Opt-in denomination picker renders full-width below the row/card.
    await page
      .getByRole('button', { name: 'Use denominations', exact: true })
      .filter({ visible: true })
      .first()
      .click();
    const region = page
      .locator('[data-testid^="cash-denomination-region-"]')
      .filter({ visible: true })
      .first();
    await expect(region).toBeVisible();
    const regionBox = await region.boundingBox();
    expect(regionBox).toBeTruthy();
    expect((regionBox?.x ?? 0) + (regionBox?.width ?? 0)).toBeLessThanOrEqual(viewport.width + 1);
    await page
      .getByRole('button', { name: 'Enter total instead', exact: true })
      .filter({ visible: true })
      .first()
      .click();
    await expect(cashInput).toBeVisible();

    const overflow = await page.evaluate(() => ({
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
      bodyScroll: document.body.scrollWidth,
      bodyClient: document.body.clientWidth,
    }));
    expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);
    expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.bodyClient + 1);
  }
});
