// ============================================================
// E2E: App-wide cursor affordance policy (Wave 1C)
//
// Verifies the canonical @layer base cursor policy across desktop
// (1280x800) and mobile (390x844):
//   - enabled buttons, tabs, radios, selects, checkboxes, links and
//     clickable passbook rows resolve to `pointer`
//   - disabled controls resolve to `not-allowed`
//   - text/number inputs resolve to `text`
//   - modal backdrops and static ledger rows never resolve to `pointer`
// ============================================================

import { test, expect, type Locator, type Page } from '@playwright/test';
import { seedIndexedDB, type SeedData } from './fixtures';

const DESKTOP = { width: 1280, height: 800 } as const;
const MOBILE = { width: 390, height: 844 } as const;

type ViewportConfig = { name: 'desktop' | 'mobile'; width: number; height: number };
const VIEWPORTS: readonly ViewportConfig[] = [
  { name: 'desktop', ...DESKTOP },
  { name: 'mobile', ...MOBILE },
];

function currentMonthDate(day: number): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-${String(day).padStart(2, '0')}`;
}

const CURSOR_SEED: SeedData = {
  accounts: [
    { id: 'acct-bank', name: 'BPI Checking', startingBalance: 10000 },
    { id: 'acct-cash', name: 'Cash', startingBalance: 2000 },
  ],
  categories: [
    { id: 'cat-food', name: 'Food', type: 'expense' },
    { id: 'cat-salary', name: 'Salary', type: 'income' },
    { id: 'cat-transfer', name: 'Transfer', type: 'transaction' },
  ],
  transactions: [
    {
      amount: 5000,
      date: currentMonthDate(5),
      type: 'income',
      category: 'Salary',
      fromAccount: null,
      toAccount: 'acct-bank',
      description: 'Salary credit',
    },
    {
      amount: 250,
      date: currentMonthDate(6),
      type: 'expense',
      category: 'Food',
      fromAccount: 'acct-cash',
      toAccount: null,
      description: 'Coffee',
    },
  ],
};

const FUND_STOCK = {
  id: 'fund-stock-1',
  ticker: 'FUNDX',
  type: 'fund',
  name: 'Test Fund',
  currentPrice: 10,
  priceUpdatedAt: 1,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
};

const FUND_STOCK_LABEL = 'FUNDX — Test Fund';

async function seedCursorIndexedDB(page: Page): Promise<void> {
  await seedIndexedDB(page, CURSOR_SEED);

  await page.evaluate(async (stock) => {
    const opened = Promise.withResolvers<IDBDatabase>();
    const request = indexedDB.open('expense-tracker-db');
    request.onsuccess = () => opened.resolve(request.result);
    request.onerror = () => opened.reject(request.error);
    const db = await opened.promise;

    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('stocks', 'readwrite');
        tx.objectStore('stocks').put(stock);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, FUND_STOCK);

  await page.goto('/');
}

function visible(locator: Locator): Locator {
  return locator.filter({ visible: true }).first();
}

async function expectCursor(locator: Locator, expected: string | readonly string[]): Promise<void> {
  const allowed = typeof expected === 'string' ? [expected] : expected;
  await expect(locator).toBeVisible();
  await expect
    .poll(async () => {
      const cursor = await locator.evaluate((el) => getComputedStyle(el).cursor);
      return allowed.includes(cursor);
    })
    .toBe(true);
}

for (const viewport of VIEWPORTS) {
  test.describe(`cursor affordance policy (${viewport.name})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await seedCursorIndexedDB(page);
      await expect(visible(page.getByRole('button', { name: 'Previous month' }))).toBeVisible();
    });

    test('enabled controls point, disabled controls block, text inputs show text, and non-interactive surfaces are not pointers', async ({
      page,
    }) => {
      const isDesktop = viewport.name === 'desktop';

      // ── Overview: primary Add trigger, Settings link, month nav ──
      if (isDesktop) {
        await expectCursor(
          visible(page.locator('header').getByRole('button', { name: 'Add', exact: true })),
          'pointer'
        );
      } else {
        await expectCursor(
          visible(page.getByRole('button', { name: 'Quick Add', exact: true })),
          'pointer'
        );
      }
      await expectCursor(
        visible(page.locator('header').getByRole('link', { name: 'Settings' })),
        'pointer'
      );
      await expectCursor(
        visible(page.getByRole('button', { name: 'Previous month' })),
        'pointer'
      );

      // ── Quick Add modal: backdrop, text inputs, enabled submit ──
      if (isDesktop) {
        await visible(page.locator('header').getByRole('button', { name: 'Add', exact: true })).click();
      } else {
        await visible(page.getByRole('button', { name: 'Quick Add', exact: true })).click();
      }
      const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
      await expect(dialog).toBeVisible();
      await expectCursor(page.getByTestId('quick-add-backdrop'), ['default', 'auto']);
      await expectCursor(dialog.getByLabel('Amount', { exact: true }), 'text');
      await expectCursor(dialog.getByLabel('Note', { exact: true }), 'text');
      await expectCursor(dialog.locator('button[type="submit"]'), 'pointer');
      await dialog.getByRole('button', { name: 'Close' }).click();
      await expect(dialog).toBeHidden();

      // ── Ledger: filter chips, view toggle, month nav, search, static rows ──
      await page.goto('/transactions');
      await expectCursor(
        visible(page.getByRole('button', { name: 'Income', exact: true })),
        'pointer'
      );
      await expectCursor(
        visible(page.getByRole('button', { name: 'Group by date', exact: true })),
        'pointer'
      );
      await expectCursor(
        visible(page.getByRole('button', { name: 'Previous month' })),
        'pointer'
      );

      if (!isDesktop) {
        await visible(page.getByRole('button', { name: /^Filters/ })).click();
      }
      await expectCursor(
        visible(page.getByRole('textbox', { name: 'Search transactions' })),
        'text'
      );

      // Static (non-clickable) ledger rows must never advertise a pointer.
      if (isDesktop) {
        const staticRow = page.locator('table tbody tr').filter({ hasText: 'Coffee' }).first();
        await expectCursor(staticRow, ['default', 'auto']);
      } else {
        await expect
          .poll(async () =>
            visible(page.getByText('Coffee', { exact: true })).evaluate(
              (el) => getComputedStyle(el).cursor
            )
          )
          .not.toBe('pointer');
      }

      // ── Accounts: segmented tabs, clickable passbook row, anchor link ──
      await page.goto('/accounts');
      await expectCursor(
        visible(page.getByRole('tab', { name: 'Reconcile' })),
        'pointer'
      );

      await page.goto('/accounts/detail/?id=acct-bank');
      await expect(page.getByRole('heading', { name: 'BPI Checking', exact: true })).toBeVisible();
      if (isDesktop) {
        const clickableRow = visible(
          page
            .locator('main table tbody tr')
            .filter({ has: page.locator('button[aria-expanded]') })
        );
        const expandTrigger = clickableRow.locator('button[aria-expanded]').first();
        await expect(clickableRow).toBeVisible();
        await expectCursor(clickableRow, 'pointer');
        await expect(expandTrigger).toHaveAttribute('aria-expanded', 'false');
        await expect(expandTrigger).toHaveAttribute('aria-controls', /.+/);
        await expectCursor(expandTrigger, 'pointer');
        expect(await clickableRow.getAttribute('tabindex')).toBeNull();
        expect(await clickableRow.getAttribute('aria-expanded')).toBeNull();
      } else {
        const mobilePassbookToggle = visible(
          page.locator('main .passbook-card button[aria-expanded]').first()
        );
        await expectCursor(mobilePassbookToggle, 'pointer');
      }
      await expectCursor(
        visible(page.getByRole('link', { name: /Back to Accounts/ })),
        'pointer'
      );

      // ── Plan: segmented tabs ──
      await page.goto('/plan');
      await expectCursor(
        visible(page.getByRole('tab', { name: 'Payout' })),
        'pointer'
      );

      // ── Settings: appearance radio, mobile back, select, checkbox, number input ──
      await page.goto('/settings');
      await expect(
        page.getByRole('heading', { level: 1, name: /^Settings/ })
      ).toBeVisible();

      if (isDesktop) {
        await visible(
          page.getByRole('button', { name: 'Preferences & Sync', exact: true })
        ).click();
      } else {
        await visible(
          page.getByRole('button', { name: 'Preferences & Cloud Sync', exact: true })
        ).click();
      }
      await expectCursor(
        visible(page.getByRole('radio', { name: 'Light', exact: true })),
        'pointer'
      );

      if (!isDesktop) {
        const back = visible(page.getByRole('button', { name: /Back to Settings/ }));
        await expectCursor(back, 'pointer');
        await back.click();
        await visible(
          page.getByRole('button', { name: 'Accounts & Balances', exact: true })
        ).click();
      } else {
        await visible(page.getByRole('button', { name: 'Accounts', exact: true })).click();
      }

      const addAccount = visible(page.getByRole('button', { name: /\+ Add Account/ }));
      await expect(addAccount).toBeVisible();
      await addAccount.click();

      await expectCursor(
        visible(page.locator('select[aria-label="Account Type"]')),
        'pointer'
      );
      const includeCheckbox = visible(
        page.getByRole('checkbox', { name: 'Include in Spendable Cash' })
      );
      await expectCursor(includeCheckbox, 'pointer');
      await expectCursor(includeCheckbox.locator('xpath=..'), 'pointer');
      await expectCursor(
        visible(page.getByLabel('Starting balance', { exact: true })),
        'text'
      );

      // ── Legacy /payout: disabled Save Payout button ──
      await page.goto('/payout');
      const savePayout = visible(page.getByRole('button', { name: 'Save Payout' }));
      await expect(savePayout).toBeDisabled();
      await expectCursor(savePayout, 'not-allowed');

      // ── Stocks: section tabs + disabled fund checkbox and its wrapping label ──
      await page.goto('/stocks');
      await expect(page.getByRole('button', { name: 'Refresh Prices' })).toBeVisible();
      const transactionsTab = visible(page.getByRole('tab', { name: /^transactions$/i }));
      await expectCursor(transactionsTab, 'pointer');
      await transactionsTab.click();
      await expect(transactionsTab).toHaveAttribute('aria-selected', 'true');
      await expect.poll(() => new URL(page.url()).searchParams.get('section')).toBe('transactions');
      await visible(page.getByRole('button', { name: /\+ Add Transaction/ })).click();

      const stockSelect = visible(page.getByLabel('Stock', { exact: true }));
      await stockSelect.selectOption({ label: FUND_STOCK_LABEL });

      const fundCheckbox = visible(page.getByRole('checkbox'));
      await expect(fundCheckbox).toBeDisabled();
      await expectCursor(fundCheckbox, 'not-allowed');
      await expectCursor(fundCheckbox.locator('xpath=..'), 'not-allowed');
    });
  });
}
