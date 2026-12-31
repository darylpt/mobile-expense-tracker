// ============================================================
// E2E: Quick Add → Summary sync (§2.1)
//
// Verifies that adding an income, expense, refund, or transfer
// via the Quick Add sheet correctly updates the Hero metric strip,
// recent transactions strip, and accounts snapshot in real time.
// ============================================================

import { test, expect, type Page } from '@playwright/test';
import { seedIndexedDB, DEFAULT_SEED, parseCurrency } from './fixtures';

async function openDashboard(page: Page) {
  await page.goto('/');
  await expect(page.getByText('Net Cash Flow', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Recent Transactions', exact: true })
  ).toBeVisible();
}

/** Open the Quick Add sheet via the viewport-appropriate trigger. */
async function openQuickAdd(page: Page) {
  const viewportWidth = page.viewportSize()?.width ?? 0;
  if (viewportWidth >= 768) {
    await page.locator('header').getByRole('button', { name: 'Add', exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Quick Add', exact: true }).click();
  }
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Resolve a DEFAULT_SEED account id to the chip label shown in QuickAddSheet. */
function seedAccountName(accountId: string): string {
  return DEFAULT_SEED.accounts.find((account) => account.id === accountId)?.name ?? accountId;
}

const SUMMARY_METRIC_TESTIDS = {
  Income: 'overview-metric-income',
  Expenses: 'overview-metric-expenses',
  Transfers: 'overview-metric-transfers',
  Saved: 'overview-metric-saved',
} as const;

type SummaryMetric = keyof typeof SUMMARY_METRIC_TESTIDS;

/** Return the amount text from a Hero metric identified by its label. */
async function summaryCardAmount(page: Page, heading: SummaryMetric): Promise<string> {
  const card = page.getByTestId(SUMMARY_METRIC_TESTIDS[heading]);
  return (await card.locator('.tabular-money').first().textContent()) ?? '';
}

/** Return the entry-count/subtext from a Hero metric. */
async function summaryCardCount(page: Page, heading: SummaryMetric): Promise<string> {
  const card = page.getByTestId(SUMMARY_METRIC_TESTIDS[heading]);
  return (await card.locator('p').last().textContent()) ?? '';
}

/**
 * Fill the Quick Add sheet and submit.
 * `fields` uses account IDs for fromAccount/toAccount.
 */
async function addTransaction(
  page: Page,
  fields: {
    type: string;
    amount: string;
    category?: string;
    fromAccount?: string;
    toAccount?: string;
    entryKind?: 'refund';
    description?: string;
  },
) {
  const dialog = await openQuickAdd(page);

  const typeLabel =
    fields.type === 'income'
      ? 'Income'
      : fields.type === 'transaction'
        ? 'Transfer'
        : 'Expense';
  await dialog
    .getByRole('group', { name: 'Transaction type' })
    .getByRole('button', { name: typeLabel, exact: true })
    .click();

  if (fields.entryKind === 'refund') {
    await dialog.getByTestId('toggle-refund-mode').click();
  }

  await dialog.getByLabel('Amount', { exact: true }).fill(fields.amount);

  const categoryGroup = dialog.getByRole('group', { name: 'Category' });
  if (fields.category) {
    await categoryGroup
      .getByRole('button', { name: fields.category, exact: true })
      .click();
  } else {
    await categoryGroup.getByRole('button').first().click();
  }

  if (fields.fromAccount) {
    await dialog
      .getByRole('group', { name: 'From Account' })
      .getByRole('button', { name: seedAccountName(fields.fromAccount), exact: true })
      .click();
  }
  if (fields.toAccount) {
    const toGroupName = fields.entryKind === 'refund' ? 'Refund To Account' : 'To Account';
    await dialog
      .getByRole('group', { name: toGroupName })
      .getByRole('button', { name: seedAccountName(fields.toAccount), exact: true })
      .click();
  }

  if (fields.description) {
    await dialog.getByLabel('Note', { exact: true }).fill(fields.description);
  }

  const submitLabel =
    fields.type === 'income'
      ? 'Save Income'
      : fields.type === 'transaction'
        ? 'Save Transfer'
        : 'Save Expense';
  await dialog.getByRole('button', { name: submitLabel, exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Return a specific value from the compact Overview accounts snapshot row. */
async function accountSnapshotValue(
  page: Page,
  accountId: string,
  field: 'starting' | 'inflow' | 'outflow' | 'ending',
): Promise<string> {
  const row = page.getByTestId(`account-snapshot-row-${accountId}`);
  return (await row.getByTestId(`account-snapshot-${field}`).textContent()) ?? '';
}

test.describe('Quick Add → Summary sync', () => {
  test.beforeEach(async ({ page }) => {
    await seedIndexedDB(page, DEFAULT_SEED);
    await openDashboard(page);
  });

  test('add income → Income summary card updates', async ({ page }) => {
    const initialAmount = parseCurrency(await summaryCardAmount(page, 'Income'));
    const initialCountText = await summaryCardCount(page, 'Income');

    await addTransaction(page, {
      type: 'income',
      amount: '1000',
      toAccount: 'bank-a',
    });

    const newAmount = parseCurrency(await summaryCardAmount(page, 'Income'));
    const newCountText = await summaryCardCount(page, 'Income');

    expect(newAmount).toBe(initialAmount + 1000);
    expect(newCountText).not.toBe(initialCountText);
  });

  test('add expense → Expenses card & account row update', async ({ page }) => {
    const initialExpAmount = parseCurrency(await summaryCardAmount(page, 'Expenses'));
    const initialCashOutflow = parseCurrency(await accountSnapshotValue(page, 'cash', 'outflow'));

    await addTransaction(page, {
      type: 'expense',
      amount: '200',
      fromAccount: 'cash',
    });

    const newExpAmount = parseCurrency(await summaryCardAmount(page, 'Expenses'));
    expect(newExpAmount).toBe(initialExpAmount + 200);

    const newCashOutflow = parseCurrency(await accountSnapshotValue(page, 'cash', 'outflow'));
    expect(newCashOutflow).toBe(initialCashOutflow + 200);
  });

  test('add transfer → both account rows update', async ({ page }) => {
    const bankAInflow0 = parseCurrency(await accountSnapshotValue(page, 'bank-a', 'inflow'));
    const bankAOutflow0 = parseCurrency(await accountSnapshotValue(page, 'bank-a', 'outflow'));
    const bankBInflow0 = parseCurrency(await accountSnapshotValue(page, 'bank-b', 'inflow'));
    const bankBOutflow0 = parseCurrency(await accountSnapshotValue(page, 'bank-b', 'outflow'));

    await addTransaction(page, {
      type: 'transaction',
      amount: '500',
      fromAccount: 'bank-a',
      toAccount: 'bank-b',
    });

    const bankAOutflow1 = parseCurrency(await accountSnapshotValue(page, 'bank-a', 'outflow'));
    expect(bankAOutflow1).toBe(bankAOutflow0 + 500);

    const bankAInflow1 = parseCurrency(await accountSnapshotValue(page, 'bank-a', 'inflow'));
    expect(bankAInflow1).toBe(bankAInflow0);

    const bankBInflow1 = parseCurrency(await accountSnapshotValue(page, 'bank-b', 'inflow'));
    expect(bankBInflow1).toBe(bankBInflow0 + 500);

    const bankBOutflow1 = parseCurrency(await accountSnapshotValue(page, 'bank-b', 'outflow'));
    expect(bankBOutflow1).toBe(bankBOutflow0);
  });

  test('add refund → Overview Recent Transactions shows +amount, Refund badge, and destination account', async ({
    page,
  }) => {
    await addTransaction(page, {
      type: 'expense',
      entryKind: 'refund',
      amount: '250',
      category: 'Food',
      toAccount: 'cash',
      description: 'Lunch refund',
    });

    const recent = page.locator('section[aria-label="Recent Transactions"]');
    await expect(recent.getByText('Recent Transactions', { exact: true })).toBeVisible();

    const refundRow = recent.locator('li').filter({ hasText: 'Lunch refund' });
    await expect(refundRow).toBeVisible();
    await expect(refundRow.getByText('+₱250.00', { exact: true })).toBeVisible();
    await expect(refundRow.getByText('Refund', { exact: true })).toBeVisible();
    await expect(refundRow).toContainText('Cash');
    await expect(refundRow).not.toContainText('Unassigned');
  });
});

test.describe('Mobile accounts summary', () => {
  test.beforeEach(async ({ page }) => {
    await seedIndexedDB(page, DEFAULT_SEED);
    await openDashboard(page);
  });

  test('accounts snapshot renders below the md breakpoint with all four values', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) >= 768, 'mobile viewport only');

    const main = page.locator('main');
    await expect(main.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
    expect(
      await main.locator('table').evaluateAll((tables) =>
        tables.filter((table) => !table.closest('.sr-only')).length,
      ),
    ).toBe(0);

    const cashRow = page.getByTestId('account-snapshot-row-cash');
    await expect(cashRow).toBeVisible();
    await expect(cashRow.getByRole('link', { name: 'Cash', exact: true })).toBeVisible();
    expect(parseCurrency(await accountSnapshotValue(page, 'cash', 'starting'))).toBe(500);
    expect(parseCurrency(await accountSnapshotValue(page, 'cash', 'inflow'))).toBe(0);
    expect(parseCurrency(await accountSnapshotValue(page, 'cash', 'outflow'))).toBe(0);
    expect(parseCurrency(await accountSnapshotValue(page, 'cash', 'ending'))).toBe(500);

    const overflow = await page.evaluate(() => ({
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
    }));
    expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);
  });
});

const QUICK_ADD_VIEWPORTS = [
  { name: 'mobile', width: 375, height: 812 },
  { name: 'desktop', width: 1280, height: 800 },
] as const;

test.describe('Quick Add sheet accessibility & focus behavior', () => {
  for (const viewport of QUICK_ADD_VIEWPORTS) {
    test(`${viewport.name}: opens an aria-modal dialog, closes on Escape and backdrop click`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await seedIndexedDB(page, DEFAULT_SEED);
      await openDashboard(page);

      // Legacy inline disclosure is retired.
      await expect(page.locator('#quick-add-panel')).toHaveCount(0);

      const firstDialog = await openQuickAdd(page);
      await expect(firstDialog).toHaveAttribute('aria-modal', 'true');
      await expect(page.locator('#quick-add-panel')).toHaveCount(0);

      // Escape closes the sheet cleanly.
      await page.keyboard.press('Escape');
      await expect(firstDialog).toBeHidden();

      // Reopen and dismiss via a backdrop click outside the sheet.
      const secondDialog = await openQuickAdd(page);
      await expect(secondDialog).toHaveAttribute('aria-modal', 'true');
      const backdrop = page.getByTestId('quick-add-backdrop');
      await expect(backdrop).toHaveClass(/cursor-default/);
      await backdrop.click({ position: { x: 10, y: 10 } });
      await expect(secondDialog).toBeHidden();
    });
  }
});

test.describe('Empty-state onboarding guidance', () => {
  test.beforeEach(async ({ page }) => {
    await seedIndexedDB(page, { accounts: [], categories: [], transactions: [] });
    await page.goto('/');
    await page.waitForSelector('text=No data yet');
  });

  test('guides manual setup through Settings without promising a direct import route', async ({ page }) => {
    const routes = [
      { path: '/', setup: /Add accounts and categories in Settings/ },
      { path: '/transactions', setup: /Add accounts and categories in Settings/ },
      { path: '/available-balance', setup: /Add at least one account in Settings/ },
    ];

    for (const route of routes) {
      await page.goto(route.path);
      const main = page.locator('main');

      await expect(main.getByText('No data yet').first()).toBeVisible();
      await expect(main.getByText(route.setup)).toBeVisible();
      await expect(main.getByText(/Data Tools \(Import \/ Export Data on mobile\)/)).toBeVisible();
      await expect(main.getByText(/then Import from Google Sheets/)).toBeVisible();
      await expect(main.getByRole('link', { name: 'Open Settings' })).toHaveAttribute('href', /^\/settings\/?$/);
      const importLinks = main.getByRole('link', { name: /import/i });
      if (route.path === '/') {
        // The first-run getting-started checklist links to Settings → Data Tools.
        await expect(importLinks).toHaveCount(1);
        await expect(importLinks).toHaveAttribute('href', /^\/settings\/?\?section=data$/);
      } else {
        await expect(importLinks).toHaveCount(0);
      }
    }
  });
});

test.describe('Quick Add sticky mobile footer', () => {
  test('390x844: Save stays visible in the viewport without scrolling the sheet body; Escape restores trigger focus', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedIndexedDB(page, DEFAULT_SEED);
    await openDashboard(page);

    const trigger = page.getByRole('button', { name: 'Quick Add', exact: true });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(dialog).toBeVisible();

    const submit = dialog.getByRole('button', { name: 'Save Expense', exact: true });
    await expect(submit).toBeVisible();
    const box = await submit.boundingBox();
    expect(box).toBeTruthy();
    if (!box) return;
    expect(box.y + box.height).toBeLessThanOrEqual(844);

    const layout = await dialog.evaluate((root) => {
      const body = root.querySelector('[data-testid="quick-add-scroll-body"]');
      const footer = root.querySelector('[data-testid="quick-add-sticky-footer"]');
      const button = footer?.querySelector('button[type="submit"]') ?? null;
      return {
        inBody: Boolean(body && button && body.contains(button)),
        inFooter: Boolean(footer && button && footer.contains(button)),
        scrollTop: body ? (body as HTMLElement).scrollTop : -1,
      };
    });
    expect(layout.inBody).toBe(false);
    expect(layout.inFooter).toBe(true);
    expect(layout.scrollTop).toBe(0);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});
