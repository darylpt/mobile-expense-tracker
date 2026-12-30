// ============================================================
// E2E: Overview tab redesign (v0.31.0)
//
// Isolated synthetic IndexedDB data only. Verifies:
// - locked section order + desktop/mobile responsive layout
// - unified Expense-first Breakdown visible at all widths
// - budget health summary + alert-first ordering
// - compact account snapshot all four values, archived visible,
//   zero horizontal overflow at 320/390
// - previous-month spending context + hideAmounts masking
// ============================================================

import { test, expect, type Page } from '@playwright/test';
import {
  seedIndexedDB,
  parseCurrency,
  type SeedAccount,
  type SeedCategory,
  type SeedTransaction,
  type SeedTransactionTemplate,
  type SeedOccurrenceResolution,
} from './fixtures';

function currentMonthDate(day: number): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-${String(day).padStart(2, '0')}`;
}

function previousMonthDate(day: number): string {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, day);
  const year = prev.getFullYear();
  const month = String(prev.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-${String(day).padStart(2, '0')}`;
}

function currentMonthKey(): string {
  return currentMonthDate(1).slice(0, 7);
}

function previousMonthLabel(): string {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return prev.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

interface OverviewBudgetTarget {
  id: string;
  category: string;
  month: string | null;
  amount: number;
}

interface OverviewAccount extends SeedAccount {
  accountClass?: 'asset' | 'liability';
  accountType?: string;
  includeInSpendableTotal?: boolean;
  creditLimit?: number | null;
}

interface OverviewSeed {
  accounts: OverviewAccount[];
  categories: SeedCategory[];
  transactions: SeedTransaction[];
  budgetTargets?: OverviewBudgetTarget[];
  transactionTemplates?: SeedTransactionTemplate[];
  occurrenceResolutions?: SeedOccurrenceResolution[];
}

async function seedOverviewIndexedDB(page: Page, data: OverviewSeed): Promise<void> {
  await seedIndexedDB(page, {
    accounts: data.accounts,
    categories: data.categories,
    transactions: data.transactions,
    transactionTemplates: data.transactionTemplates,
    occurrenceResolutions: data.occurrenceResolutions,
  });
  if (data.budgetTargets && data.budgetTargets.length > 0) {
    await page.evaluate(async (targets) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('expense-tracker-db');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const now = Date.now();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('budgetTargets', 'readwrite');
          for (const target of targets) {
            tx.objectStore('budgetTargets').put({
              id: target.id,
              category: target.category,
              month: target.month,
              amount: target.amount,
              createdAt: now,
              updatedAt: now,
            });
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    }, data.budgetTargets);
  }
  await page.goto('/');
}

const OVERVIEW_ACCOUNTS: OverviewAccount[] = [
  { id: 'bank-a', name: 'BPI Checking', startingBalance: 10000 },
  { id: 'cash', name: 'Cash', startingBalance: 2000 },
  { id: 'old-archived', name: 'Old GoTyme Wallet', startingBalance: 300, archived: true },
  {
    id: 'card-big',
    name: 'Big Overpaid Card',
    startingBalance: 1234567.89,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    creditLimit: 50000,
  },
];

const OVERVIEW_CATEGORIES: SeedCategory[] = [
  { id: 'cat-food', name: 'Food', type: 'expense' },
  { id: 'cat-utilities', name: 'Utilities', type: 'expense' },
  { id: 'cat-transport', name: 'Transport', type: 'expense' },
  { id: 'cat-groceries', name: 'Groceries', type: 'expense' },
  { id: 'cat-salary', name: 'Salary', type: 'income' },
  { id: 'cat-transfer', name: 'Bank Transfer', type: 'transaction' },
];

const OVERVIEW_TRANSACTIONS: SeedTransaction[] = [
  {
    amount: 50000,
    date: currentMonthDate(1),
    type: 'income',
    category: 'Salary',
    fromAccount: null,
    toAccount: 'bank-a',
    description: 'Monthly salary',
  },
  {
    amount: 2500,
    date: currentMonthDate(2),
    type: 'expense',
    category: 'Food',
    fromAccount: 'cash',
    toAccount: null,
    description: 'Groceries run',
  },
  {
    amount: 850,
    date: currentMonthDate(3),
    type: 'expense',
    category: 'Utilities',
    fromAccount: 'bank-a',
    toAccount: null,
    description: 'Electric bill',
  },
  {
    amount: 200,
    date: currentMonthDate(4),
    type: 'expense',
    category: 'Transport',
    fromAccount: 'cash',
    toAccount: null,
    description: 'Train fare',
  },
  {
    amount: 100,
    date: currentMonthDate(5),
    type: 'expense',
    category: 'Groceries',
    fromAccount: 'bank-a',
    toAccount: null,
    description: 'Quick errand',
  },
  {
    amount: 1000,
    date: currentMonthDate(6),
    type: 'transaction',
    category: 'Bank Transfer',
    fromAccount: 'bank-a',
    toAccount: 'cash',
    description: 'Cash top-up',
  },
];

const OVERVIEW_BUDGET_TARGETS: OverviewBudgetTarget[] = [
  { id: 'bt-food', category: 'Food', month: currentMonthKey(), amount: 2000 },
  { id: 'bt-utilities', category: 'Utilities', month: currentMonthKey(), amount: 1000 },
  { id: 'bt-groceries', category: 'Groceries', month: currentMonthKey(), amount: 1000 },
];

test('Overview keeps locked section order and a unified Expense-first Breakdown on desktop and mobile', async ({
  page,
}) => {
  await seedOverviewIndexedDB(page, {
    accounts: OVERVIEW_ACCOUNTS,
    categories: OVERVIEW_CATEGORIES,
    transactions: OVERVIEW_TRANSACTIONS,
    budgetTargets: OVERVIEW_BUDGET_TARGETS,
  });

  for (const viewport of [
    { name: 'desktop', width: 1280, height: 800 },
    { name: 'mobile', width: 390, height: 844 },
  ] as const) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/');
    await expect(page.getByText('Net Cash Flow', { exact: true })).toBeVisible();

    const hero = page.getByRole('region', { name: 'Monthly overview' });
    const budget = page.getByRole('region', { name: 'Monthly Budget' });
    const trend = page.getByTestId('cash-flow-trend-chart');
    const accounts = page.getByRole('region', { name: 'Accounts' });
    const recent = page.getByRole('region', { name: 'Recent Transactions' });
    const balanceSheet = page.getByRole('region', { name: 'Balance Sheet' });
    const breakdown = page.getByRole('region', { name: 'Breakdown' });
    const breakdownHeading = breakdown.getByRole('heading', { name: 'Breakdown', exact: true });

    for (const locator of [hero, budget, trend, accounts, recent, balanceSheet, breakdown]) {
      await expect(locator).toBeVisible();
    }
    await expect(page.getByTestId('due-suggestions-card')).toHaveCount(0);
    for (const group of ['Expenses', 'Income', 'Transfers'] as const) {
      await expect(breakdown.getByRole('region', { name: group })).toBeVisible();
    }

    // Unified Breakdown is visible on every viewport and groups Expenses before Income.
    const groupHeadings = await page.locator('main h3').allTextContents();
    expect(groupHeadings).toEqual(['Expenses', 'Income', 'Transfers']);

    const [heroBox, budgetBox, trendBox, accountsBox, recentBox, balanceBox, breakdownBox] =
      await Promise.all([
        hero.boundingBox(),
        budget.boundingBox(),
        trend.boundingBox(),
        accounts.boundingBox(),
        recent.boundingBox(),
        balanceSheet.boundingBox(),
        breakdownHeading.boundingBox(),
      ]);
    expect(heroBox && budgetBox && trendBox && accountsBox && recentBox && balanceBox && breakdownBox).toBeTruthy();
    if (!heroBox || !budgetBox || !trendBox || !accountsBox || !recentBox || !balanceBox || !breakdownBox) continue;

    if (viewport.name === 'mobile') {
      // Locked mobile order: Hero → Budget → Trend → Recent → Balance → Accounts → Breakdown.
      expect(budgetBox.y).toBeGreaterThanOrEqual(heroBox.y);
      expect(trendBox.y).toBeGreaterThan(budgetBox.y);
      expect(recentBox.y).toBeGreaterThan(trendBox.y);
      expect(balanceBox.y).toBeGreaterThan(recentBox.y);
      expect(accountsBox.y).toBeGreaterThan(balanceBox.y);
      expect(breakdownBox.y).toBeGreaterThan(accountsBox.y);
    } else {
      // Left column: Budget + Trend; right column: Recent + Balance Sheet.
      expect(Math.abs(trendBox.x - budgetBox.x)).toBeLessThanOrEqual(2);
      expect(trendBox.y).toBeGreaterThan(budgetBox.y + budgetBox.height - 1);
      expect(recentBox.x).toBeGreaterThan(budgetBox.x);
      expect(Math.abs(balanceBox.x - recentBox.x)).toBeLessThanOrEqual(2);
      expect(balanceBox.y).toBeGreaterThan(recentBox.y);
      // AccountsSnapshot spans full width below the pair; Breakdown sits below it.
      expect(Math.abs(accountsBox.x - budgetBox.x)).toBeLessThanOrEqual(2);
      expect(accountsBox.width).toBeGreaterThan(budgetBox.width + 50);
      expect(accountsBox.width).toBeGreaterThan(recentBox.width + 50);
      expect(accountsBox.y).toBeGreaterThanOrEqual(
        Math.max(
          budgetBox.y + budgetBox.height,
          trendBox.y + trendBox.height,
          balanceBox.y + balanceBox.height
        ) - 2
      );
      expect(breakdownBox.y).toBeGreaterThanOrEqual(accountsBox.y + accountsBox.height - 1);
    }
  }
});

test('Overview budget health summary and alert-first row ordering work with a single Edit Budgets button', async ({
  page,
}) => {
  await seedOverviewIndexedDB(page, {
    accounts: OVERVIEW_ACCOUNTS,
    categories: OVERVIEW_CATEGORIES,
    transactions: OVERVIEW_TRANSACTIONS,
    budgetTargets: OVERVIEW_BUDGET_TARGETS,
  });

  await expect(page.getByTestId('budget-health-summary')).toBeVisible();
  await expect(page.getByTestId('budget-health-over')).toHaveText('1 over');
  await expect(page.getByTestId('budget-health-warn')).toHaveText('1 near limit');
  await expect(page.getByTestId('budget-health-unbudgeted')).toHaveText('1 unbudgeted');
  await expect(page.getByTestId('budget-health-ok')).toHaveText('1 on track');

  const budgetRegion = page.getByRole('region', { name: 'Monthly Budget' });
  // Alert-first row order; unbudgeted spending (Transport) has no progressbar.
  const rowOrder = await budgetRegion
    .locator('[data-testid^="budget-row-"][data-budget-category]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-budget-category')));
  expect(rowOrder).toEqual(['Food', 'Utilities', 'Transport', 'Groceries']);
  const order = await budgetRegion.getByRole('progressbar').evaluateAll((bars) =>
    bars.map((bar) => bar.getAttribute('aria-label'))
  );
  expect(order).toEqual([
    'Food budget usage',
    'Utilities budget usage',
    'Groceries budget usage',
  ]);
  const transportRow = budgetRegion.getByTestId('budget-row-Transport');
  await expect(transportRow.getByRole('progressbar')).toHaveCount(0);
  await expect(transportRow.getByRole('button', { name: 'Set budget for Transport' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Budgets', exact: true })).toHaveCount(1);

  const foodBar = budgetRegion.getByRole('progressbar', { name: 'Food budget usage' });
  const foodRow = foodBar.locator('xpath=..');
  await expect(foodRow.getByTestId('budget-row-spent-planned')).toHaveText('₱2,500.00 of ₱2,000.00');
  await expect(foodRow.getByTestId('budget-row-outcome')).toHaveText('₱500.00 over');
  await expect(foodBar).toHaveAttribute('aria-valuemax', '125');
  await expect(foodBar).toHaveAttribute('aria-valuenow', '125');
  await expect(foodBar).toHaveAttribute('aria-valuetext', '125% used, ₱500.00 over budget');
  await expect(budgetRegion.getByTestId('budget-exception-line')).toContainText(
    '₱200.00 unbudgeted · 1 category over budget'
  );
});

test('Overview accounts snapshot shows all four values and archived accounts at 320px and 390px with zero horizontal overflow', async ({
  page,
}) => {
  await seedOverviewIndexedDB(page, {
    accounts: OVERVIEW_ACCOUNTS,
    categories: OVERVIEW_CATEGORIES,
    transactions: OVERVIEW_TRANSACTIONS,
    budgetTargets: OVERVIEW_BUDGET_TARGETS,
  });

  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
  ] as const) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
    expect(
      await page.locator('main table').evaluateAll((tables) =>
        tables.filter((table) => !table.closest('.sr-only')).length,
      ),
    ).toBe(0);
    const monthButtons = await page
      .locator('[data-testid^="cash-flow-month-"]')
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getBoundingClientRect().width)
      );
    expect(monthButtons.length).toBe(6);
    for (const width of monthButtons) {
      expect(width).toBeGreaterThanOrEqual(44);
    }

    const bankRow = page.getByTestId('account-snapshot-row-bank-a');
    await expect(bankRow).toBeVisible();
    const bankLink = bankRow.getByRole('link', { name: 'BPI Checking', exact: true });
    await expect(bankLink).toBeVisible();
    const bankLinkBox = await bankLink.boundingBox();
    expect(bankLinkBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    for (const field of ['starting', 'inflow', 'outflow', 'ending']) {
      await expect(bankRow.getByTestId(`account-snapshot-${field}`)).toBeVisible();
    }
    expect(parseCurrency((await bankRow.getByTestId('account-snapshot-starting').textContent()) ?? '')).toBe(10000);
    expect(parseCurrency((await bankRow.getByTestId('account-snapshot-inflow').textContent()) ?? '')).toBe(50000);
    expect(parseCurrency((await bankRow.getByTestId('account-snapshot-outflow').textContent()) ?? '')).toBe(1950);
    expect(parseCurrency((await bankRow.getByTestId('account-snapshot-ending').textContent()) ?? '')).toBe(58050);

    const archivedRow = page.getByTestId('account-snapshot-row-old-archived');
    await expect(archivedRow).toBeVisible();
    await expect(archivedRow.getByRole('link', { name: 'Old GoTyme Wallet', exact: true })).toBeVisible();
    for (const field of ['starting', 'inflow', 'outflow', 'ending']) {
      await expect(archivedRow.getByTestId(`account-snapshot-${field}`)).toBeVisible();
    }
    expect(parseCurrency((await archivedRow.getByTestId('account-snapshot-ending').textContent()) ?? '')).toBe(300);

    await expect(page.getByTestId('account-snapshot-total')).toBeVisible();
    await expect(
      page.getByText(/Internal transfers .* are excluded from TOTAL inflow and outflow/)
    ).toBeVisible();

    // Large overpaid liability stays visible and wraps without overflow at 320/390.
    const bigCardRow = page.getByTestId('account-snapshot-row-card-big');
    await expect(bigCardRow).toBeVisible();
    await expect(bigCardRow.getByTestId('account-snapshot-ending')).toContainText(
      'Credit ₱1,234,567.89'
    );
    // Overpaid Starting credit keeps the currency figure unbroken in the narrow grid cell.
    const startingRects = await bigCardRow
      .getByTestId('account-snapshot-starting')
      .evaluate((dd) => {
        const walker = document.createTreeWalker(dd, NodeFilter.SHOW_TEXT);
        let node: Node | null;
        while ((node = walker.nextNode())) {
          if (node.textContent?.includes('1,234,567.89')) {
            const range = document.createRange();
            range.selectNodeContents(node);
            return range.getClientRects().length;
          }
        }
        return 0;
      });
    expect(startingRects).toBe(1);
    const startingCreditBadgeHeight = await bigCardRow
      .getByTestId('account-snapshot-starting')
      .evaluate((dd) => {
        const badge = Array.from(dd.querySelectorAll('span.rounded-full')).find(
          (span) => span.textContent?.includes('Credit ₱1,234,567.89'),
        );
        return badge ? badge.getBoundingClientRect().height : 0;
      });
    expect(startingCreditBadgeHeight).toBeGreaterThan(0);
    expect(startingCreditBadgeHeight).toBeLessThanOrEqual(24);

    // Budget summary totals are full text (no ellipsis/truncation) at 320/390.
    const budgetRegion = page.getByRole('region', { name: 'Monthly Budget' });
    await expect(budgetRegion.getByTestId('budget-summary-planned')).toHaveText('₱4,000.00');
    await expect(budgetRegion.getByTestId('budget-summary-spent')).toHaveText('₱3,650.00');
    await expect(budgetRegion.getByTestId('budget-summary-net-label')).toHaveText('Left');
    await expect(budgetRegion.getByTestId('budget-summary-net-value')).toHaveText('₱350.00');
    await expect(budgetRegion.getByTestId('budget-exception-line')).toHaveText(
      '₱200.00 unbudgeted · 1 category over budget'
    );
    const budgetSummaryStyles = await budgetRegion
      .getByTestId('budget-summary')
      .locator('.tabular-money')
      .evaluateAll((els) =>
        els.map((el) => ({
          overflow: getComputedStyle(el).textOverflow,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        }))
      );
    expect(budgetSummaryStyles).toHaveLength(3);
    for (const style of budgetSummaryStyles) {
      expect(style.overflow).not.toBe('ellipsis');
      expect(style.scrollWidth).toBeLessThanOrEqual(style.clientWidth + 1);
    }
    const budgetEllipsisCount = await budgetRegion.locator('*').evaluateAll((els) =>
      els.filter((el) => getComputedStyle(el).textOverflow === 'ellipsis').length
    );
    expect(budgetEllipsisCount).toBe(0);

    // Balance sheet figures never break mid-number.
    const balanceRegion = page.getByRole('region', { name: 'Balance Sheet' });
    const balanceWhiteSpaces = await balanceRegion
      .locator('.tabular-money')
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).whiteSpace));
    expect(balanceWhiteSpaces.length).toBeGreaterThan(0);
    for (const whiteSpace of balanceWhiteSpaces) {
      expect(whiteSpace).toBe('nowrap');
    }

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

test('Overview shows next-to-previous month spending context and masks it with hide amounts', async ({
  page,
}) => {
  const prevLabel = previousMonthLabel();
  await seedOverviewIndexedDB(page, {
    accounts: OVERVIEW_ACCOUNTS,
    categories: OVERVIEW_CATEGORIES,
    transactions: [
      {
        amount: 2500,
        date: currentMonthDate(10),
        type: 'expense',
        category: 'Food',
        fromAccount: 'cash',
        toAccount: null,
        description: 'Current month dining',
      },
      {
        amount: 2000,
        date: previousMonthDate(10),
        type: 'expense',
        category: 'Food',
        fromAccount: 'cash',
        toAccount: null,
        description: 'Previous month dining',
      },
    ],
    budgetTargets: OVERVIEW_BUDGET_TARGETS,
  });

  const context = page.getByTestId('overview-prior-month-context');
  await expect(context).toBeVisible();
  await expect(context).toHaveText(`Spending is ₱500.00 higher than ${prevLabel}`);

  await page.getByRole('button', { name: 'Toggle hide amounts' }).click();
  await expect(page.getByTestId('overview-metric-expenses')).toContainText('****');
  await expect(page.getByTestId('overview-net-cash-flow')).toContainText('****');
  await expect(context).toHaveText(`Spending is **** higher than ${prevLabel}`);
  await expect(context).not.toContainText('₱500.00');
  const accountsRegion = page.getByRole('region', { name: 'Accounts' });
  await expect(accountsRegion).not.toContainText('₱');
  const trendChart = page.getByTestId('cash-flow-trend-chart');
  await expect(trendChart).not.toContainText('₱');
  await expect(trendChart.getByTestId('cash-flow-selected-net')).toContainText('****');
});

test('Overview mounts a conditional Due & Payday card directly below Hero and above the grid only when items exist', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const firstOfMonth = `${todayIso.slice(0, 8)}01`;
  const template: SeedTransactionTemplate = {
    id: 'tpl-overview-due',
    name: 'Overview Due Bill',
    type: 'expense',
    entryKind: 'standard',
    amount: 1250,
    category: 'Utilities',
    categoryId: 'cat-utilities',
    fromAccount: 'bank-a',
    toAccount: null,
    description: 'Seeded due template',
    feeAmount: 0,
    feeCategory: null,
    feeCategoryId: null,
    schedule: {
      cadence: 'monthly',
      dayOfMonth: Number(todayIso.slice(8, 10)),
      isLastDay: false,
      anchorDate: firstOfMonth,
      active: true,
    },
    sortOrder: 0,
  };
  const handledResolution: SeedOccurrenceResolution = {
    id: 'occ-overview-skip',
    occurrenceKey: `template:${template.id}:${todayIso}`,
    sourceKind: 'template',
    sourceId: template.id,
    dueDate: todayIso,
    status: 'skipped',
    transactionId: null,
    resolvedAt: Date.now(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  await seedOverviewIndexedDB(page, {
    accounts: OVERVIEW_ACCOUNTS,
    categories: OVERVIEW_CATEGORIES,
    transactions: OVERVIEW_TRANSACTIONS,
    budgetTargets: OVERVIEW_BUDGET_TARGETS,
    transactionTemplates: [template],
  });

  // Seeded active due item renders the card between Hero and the dashboard grid.
  const dueCard = page.getByTestId('due-suggestions-card');
  await expect(dueCard).toBeVisible();
  for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ] as const) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await expect(dueCard).toBeVisible();
    const hero = page.getByRole('region', { name: 'Monthly overview' });
    const budget = page.getByRole('region', { name: 'Monthly Budget' });
    const [heroBox, dueBox, budgetBox] = await Promise.all([
      hero.boundingBox(),
      dueCard.boundingBox(),
      budget.boundingBox(),
    ]);
    expect(heroBox && dueBox && budgetBox).toBeTruthy();
    if (!heroBox || !dueBox || !budgetBox) continue;
    expect(dueBox.y).toBeGreaterThanOrEqual(heroBox.y + heroBox.height - 2);
    expect(budgetBox.y).toBeGreaterThan(dueBox.y + dueBox.height - 2);
    expect(Math.abs(dueBox.x - heroBox.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(dueBox.width - heroBox.width)).toBeLessThanOrEqual(2);
  }

  // Handled-only state renders the calm caught-up card without a reload.
  await page.evaluate(async (resolution) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('occurrenceResolutions', 'readwrite');
        tx.objectStore('occurrenceResolutions').put(resolution);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
    window.dispatchEvent(new Event('sync-complete'));
  }, handledResolution);
  await expect(page.getByTestId('due-suggestions-card')).toBeVisible();
  await expect(page.getByTestId('due-suggestions-heading')).toContainText(
    'All due items handled (1)',
    { timeout: 15_000 },
  );
  await expect(page.getByTestId('due-handled-toggle')).toContainText(
    'Completed & Skipped (1)',
  );
});
