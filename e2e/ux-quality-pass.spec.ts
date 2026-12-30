// ============================================================
// E2E: UX Quality Pass (v0.35.1)
//
// Isolated synthetic IndexedDB data only. Covers hideAmounts masking
// across Settings/CSV/Portfolio/Stocks/Payout/BudgetEditor, BudgetEditor
// retry/hidden-input behavior, roving keyboard tablists, Ledger account
// link touch targets, and Twilight Overdue badge contrast.
// ============================================================

import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  seedIndexedDB,
  type SeedAccount,
  type SeedBudgetTarget,
  type SeedCategory,
} from './fixtures';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function isoDaysFromToday(days: number): string {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function currentMonthDate(day: number): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(day)}`;
}

function currentMonthKey(): string {
  return todayIso().slice(0, 7);
}

const TODAY = todayIso();
const TODAY_DAY = Number(TODAY.slice(8, 10));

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

async function expectNoCurrency(locator: Locator): Promise<void> {
  const text = await locator.innerText();
  expect(text).not.toContain('₱');
  const attrs = await locator.evaluate((root) =>
    Array.from(root.querySelectorAll('*')).flatMap((el) => [
      el.getAttribute('aria-label') ?? '',
      el.getAttribute('title') ?? '',
      el.getAttribute('placeholder') ?? '',
    ]),
  );
  for (const value of attrs) {
    expect(value).not.toContain('₱');
  }
}

async function enableHideAmounts(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Toggle hide amounts' });
  await expect(toggle).toBeVisible();
  // Deterministic hydration gate: wait for React to attach props to the
  // server-rendered button before the single click, then poll pressed state.
  await expect
    .poll(
      () =>
        toggle.evaluate((el) =>
          Object.keys(el).some(
            (key) =>
              key.startsWith('__reactProps$') || key.startsWith('__reactFiber$'),
          ),
        ),
      { timeout: 10000 },
    )
    .toBe(true);
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') {
    await toggle.click();
  }
  await expect
    .poll(() => toggle.getAttribute('aria-pressed'), { timeout: 5000 })
    .toBe('true');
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
  { id: 'cat-salary', name: 'Salary', type: 'income' },
  { id: 'cat-transfer', name: 'Transfer', type: 'transaction' },
];

test('hideAmounts masks Settings accounts, orphan review, and CSV preview while edit forms stay usable', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [
      {
        id: 'tx-orphan',
        amount: 750,
        date: currentMonthDate(2),
        type: 'expense',
        category: 'Food',
        fromAccount: 'missing-account-id',
        toAccount: null,
        description: 'Orphan lunch',
      },
    ],
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/settings?section=accounts');
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true }).first()).toBeVisible();
  await enableHideAmounts(page);
  const accountsSection = page
    .getByRole('heading', { name: 'Accounts', exact: true })
    .first()
    .locator('xpath=ancestor::section');
  await expect(accountsSection).toContainText('BPI Checking');
  await expect(accountsSection).toContainText('****');
  await expectNoCurrency(accountsSection);

  // Mobile cards also mask, including liability labels.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(accountsSection.getByText('Owed: ****').filter({ visible: true }).first()).toBeVisible();
  await expect(accountsSection.getByText('Starting: ****').filter({ visible: true }).first()).toBeVisible();
  await expectNoCurrency(accountsSection);

  // Edit form remains usable with raw editable input.
  await accountsSection.getByRole('button', { name: 'Edit BPI Checking', exact: true }).click();
  const startingInput = accountsSection
    .getByLabel(/Starting balance/i)
    .filter({ visible: true })
    .first();
  await expect(startingInput).toHaveValue('');
  await expect(startingInput).toHaveAttribute('placeholder', '****');
  await startingInput.focus();
  await expect(startingInput).toHaveValue('12345');
  await startingInput.blur();
  await expect(startingInput).toHaveValue('');
  await expect(startingInput).toHaveAttribute('placeholder', '****');
  await accountsSection.getByRole('button', { name: 'Cancel', exact: true }).filter({ visible: true }).first().click();

  // Missing Account Review masks totals and per-transaction amounts.
  await page.goto('/settings?section=data');
  await enableHideAmounts(page);
  const orphanHeading = page.getByRole('heading', { name: 'Missing Account Review' });
  await expect(orphanHeading).toBeVisible();
  const orphanSection = orphanHeading.locator('xpath=ancestor::section');
  await expect(orphanSection).toContainText('missing-account-id');
  await expect(orphanSection).toContainText('In ****');
  await expect(orphanSection).toContainText('Out ****');
  await expect(orphanSection).toContainText('Food');
  await expectNoCurrency(orphanSection);

  // CSV import preview masks Total, opening carry-over balances, and sample rows.
  const pasteToggle = page.getByRole('button', { name: /Tap to paste raw CSV text/i });
  if (await pasteToggle.isVisible()) await pasteToggle.click();
  const textarea = page.locator('textarea').filter({ visible: true }).first();
  await textarea.fill(
    [
      'Date,Amount,Description,Type,Category,From Account,To Account',
      '1/1/2026,₱500.00,Opening,Income,Carry over,,Cash Wallet',
      '1/5/2026,₱1489.00,Salary,Income,Salary,,Cash Wallet',
      '1/6/2026,₱250.00,Lunch,Expense,Food,Cash Wallet,',
    ].join('\n'),
  );
  const previewHeading = page.getByRole('heading', { name: 'Preview' });
  await expect(previewHeading).toBeVisible();
  const previewSection = previewHeading.locator('..');
  await expect(previewSection).toContainText('****');
  await expect(previewSection).toContainText('Cash Wallet');
  await expect(previewSection).toContainText('Valid Rows');
  await expectNoCurrency(previewSection);
});

test('hideAmounts masks Portfolio and Stocks surfaces and Copy Summary clipboard while edit inputs stay usable', async ({
  page,
}) => {
  test.setTimeout(90_000);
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
  await putRecords(page, 'stockTransactions', [
    {
      id: 'stock-tx-1',
      stockId: 'stock-bdo',
      date: '2026-01-02',
      type: 'buy',
      shares: 10,
      pricePerShare: 100,
      fees: 25,
      totalAmount: 1025,
      createdAt: 1,
      updatedAt: 1,
    },
  ]);
  await putRecords(page, 'dividends', [
    {
      id: 'div-1',
      stockId: 'stock-bdo',
      exDate: '2026-06-15',
      payDate: '2026-06-20',
      type: 'cash',
      qty: 10,
      rate: 2.5,
      amount: 25,
      fee: 1,
      dividendYield: 5,
      notes: null,
      sharesReceived: null,
      createdAt: 1,
      updatedAt: 1,
    },
  ]);

  await page.goto('/accounts?tab=stocks');
  await enableHideAmounts(page);
  const portfolio = page.getByRole('heading', { name: 'Portfolio' }).locator('xpath=..');
  await expect(portfolio).toBeVisible();
  await expect(portfolio).toContainText('****');
  await expectNoCurrency(portfolio);
  await expect(page.locator('main')).not.toContainText('₱');

  await page.goto('/stocks');
  await enableHideAmounts(page);
  await expect(page.getByRole('heading', { name: 'Portfolio' })).toBeVisible();
  await expect(page.getByText('****').first()).toBeVisible();
  await expectNoCurrency(page.locator('main'));

  // Transactions log masks, edit inputs stay raw.
  await page.getByRole('tab', { name: 'transactions', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Transactions' })).toBeVisible();
  await expect(page.locator('main')).toContainText('****');
  await expectNoCurrency(page.locator('main'));
  await page.getByRole('button', { name: 'Edit transaction' }).filter({ visible: true }).first().click();
  const priceInput = page
    .getByLabel(/Price per [Ss]hare/i)
    .filter({ visible: true })
    .first();
  await expect(priceInput).toHaveValue('');
  await expect(priceInput).toHaveAttribute('placeholder', '****');
  await priceInput.focus();
  await expect(priceInput).toHaveValue('100');
  await priceInput.blur();
  await expect(priceInput).toHaveValue('');
  // Shares quantity stays visible.
  await expect(
    page.getByLabel(/^Shares/i).filter({ visible: true }).first()
  ).toHaveValue('10');
  await page.getByRole('button', { name: 'Cancel', exact: true }).filter({ visible: true }).first().click();

  // Dividends log masks, edit inputs stay raw.
  await page.getByRole('tab', { name: 'dividends', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dividends' })).toBeVisible();
  await expect(page.locator('main')).toContainText('****');
  await expectNoCurrency(page.locator('main'));
  await page.getByRole('button', { name: 'Edit dividend record' }).filter({ visible: true }).first().click();
  const rateInput = page.getByLabel(/^Rate/i).filter({ visible: true }).first();
  await expect(rateInput).toHaveValue('');
  await expect(rateInput).toHaveAttribute('placeholder', '****');
  await rateInput.focus();
  await expect(rateInput).toHaveValue('2.5');
  await rateInput.blur();
  await expect(rateInput).toHaveValue('');
  await expect(
    page.getByLabel(/^Qty/i).filter({ visible: true }).first()
  ).toHaveValue('10');
  await page.getByRole('button', { name: 'Cancel', exact: true }).filter({ visible: true }).first().click();

  // Manage Tickers display price masks.
  await page.getByRole('button', { name: 'Manage Tickers', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
  await expect(page.locator('main')).toContainText('****');
  await expectNoCurrency(page.locator('main'));

  // Copy Summary never copies raw amounts while hidden.
  await page.evaluate(() => {
    let copied = '';
    Object.defineProperty(window, '__copiedSummary', {
      get: () => copied,
      configurable: true,
    });
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          copied = text;
        },
      },
      configurable: true,
    });
  });
  await page.getByRole('button', { name: 'Copy Summary', exact: true }).click();
  await expect
    .poll(async () =>
      page.evaluate(() => (window as unknown as { __copiedSummary: string }).__copiedSummary)
    )
    .toContain('****');
  const copied = await page.evaluate(
    () => (window as unknown as { __copiedSummary: string }).__copiedSummary
  );
  expect(copied).not.toContain('₱');
  expect(copied).not.toContain('1,100.00');
  expect(copied).not.toContain('100.00');
  expect(copied).toContain('Total Invested:      ****');
});

test('hideAmounts masks Payout deficit copy and BudgetEditor target inputs with focus reveal and re-mask', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const monthKey = currentMonthKey();
  const budgetTargets: SeedBudgetTarget[] = [
    {
      id: 'bt-food',
      category: 'Food',
      categoryId: 'cat-food',
      month: monthKey,
      amount: 1500,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [
      {
        amount: 500,
        date: currentMonthDate(2),
        type: 'expense',
        category: 'Food',
        fromAccount: 'acct-cash',
        toAccount: null,
        description: 'Food spend',
      },
    ],
    budgetTargets,
  });
  await putRecords(page, 'payoutPlans', [
    {
      id: 'plan-deficit',
      payoutDate: TODAY,
      label: 'Tight Cycle',
      incomeSources: [{ id: 'inc-1', label: 'Allowance', amount: 1000 }],
      allocations: [
        { id: 'alloc-1', label: 'Rent', accountId: 'acct-cash', amount: 5000, checked: false },
      ],
      savingsSplits: [{ id: 'split-1', accountId: 'acct-bank', pct: 50, checked: false }],
      transferChecklistAccountId: null,
      notes: null,
      createdAt: 1,
      updatedAt: 1,
    },
  ]);

  await page.goto('/plan?tab=payout');
  await enableHideAmounts(page);
  const deficitNote = page.getByTestId('deficit-note');
  await expect(deficitNote).toBeVisible();
  await expect(deficitNote).toHaveText('Deficit — savings splits clamped to ****');
  const column = page.getByTestId('payout-column-plan-deficit');
  await expectNoCurrency(column);

  await page.goto('/');
  await enableHideAmounts(page);
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Budgets' }).click();
  const editor = page.getByTestId('budget-editor');
  await expect(editor).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Budget Targets' })).toBeFocused();
  await expectNoCurrency(editor);

  const foodInput = page.getByLabel('Food budget target');
  await expect(foodInput).toHaveValue('');
  await expect(foodInput).toHaveAttribute('placeholder', '****');
  await expect(editor).not.toContainText('1500');

  await foodInput.focus();
  await expect(foodInput).toHaveValue('1500');
  await foodInput.fill('1600');
  await expect(foodInput).toHaveValue('1600');

  // Blur re-masks; the raw draft is not present in DOM text/value until focus.
  await page.getByRole('heading', { name: 'Budget Targets' }).focus();
  await expect(foodInput).toHaveValue('');
  await expect(foodInput).toHaveAttribute('placeholder', '****');
  await expectNoCurrency(editor);

  await page.getByRole('button', { name: 'Save Budgets' }).click();
  await expect(page.getByTestId('budget-save-status')).toContainText('Saved 1 budget target');
  await expect(page.getByRole('heading', { name: 'Budget Targets' })).toHaveCount(0);
  const stored = await readStore<{ category: string; month: string | null; amount: number }>(
    page,
    'budgetTargets',
  );
  expect(stored.find((target) => target.category === 'Food' && target.month === monthKey)?.amount).toBe(1600);
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toContainText('****');
  await expectNoCurrency(page.getByRole('region', { name: 'Monthly Budget' }));
});

test('Plan, Accounts, and Payout mobile cycle tabs support roving keyboard navigation', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [],
  });
  await putRecords(page, 'payoutPlans', [
    {
      id: 'plan-a',
      payoutDate: TODAY,
      label: 'Cycle A',
      incomeSources: [{ id: 'inc-a', label: 'Salary', amount: 20000 }],
      allocations: [],
      savingsSplits: [],
      transferChecklistAccountId: null,
      notes: null,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'plan-b',
      payoutDate: isoDaysFromToday(7),
      label: 'Cycle B',
      incomeSources: [{ id: 'inc-b', label: 'Salary', amount: 25000 }],
      allocations: [],
      savingsSplits: [],
      transferChecklistAccountId: null,
      notes: null,
      createdAt: 2,
      updatedAt: 2,
    },
  ]);

  // Plan tabs
  await page.goto('/plan?tab=budgets');
  const planTablist = page.getByRole('tablist', { name: 'Plan sections' });
  const budgetsTab = planTablist.getByRole('tab', { name: 'Budgets', exact: true });
  const payoutTab = planTablist.getByRole('tab', { name: 'Payout', exact: true });
  const billsTab = planTablist.getByRole('tab', { name: 'Bills & CC', exact: true });
  await budgetsTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/\/plan\/?\?tab=payout/);
  await expect(payoutTab).toHaveAttribute('aria-selected', 'true');
  await expect(payoutTab).toBeFocused();
  await expect(budgetsTab).toHaveAttribute('tabindex', '-1');

  await page.keyboard.press('End');
  await expect(page).toHaveURL(/\/plan\/?\?tab=bills/);
  await expect(billsTab).toHaveAttribute('aria-selected', 'true');
  await expect(billsTab).toBeFocused();

  await page.keyboard.press('Home');
  await expect(page).toHaveURL(/\/plan\/?\?tab=budgets/);
  await expect(budgetsTab).toHaveAttribute('aria-selected', 'true');
  await expect(budgetsTab).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(/\/plan\/?\?tab=bills/);
  await expect(billsTab).toHaveAttribute('aria-selected', 'true');
  await expect(billsTab).toBeFocused();
  expect(
    await planTablist.locator('[role="tab"][tabindex="0"]').count()
  ).toBe(1);

  // Accounts tabs
  await page.goto('/accounts');
  const accountsTablist = page.getByRole('tablist', { name: 'Accounts workspace sections' });
  const accountsTab = accountsTablist.getByRole('tab', { name: 'Accounts', exact: true });
  const reconcileTab = accountsTablist.getByRole('tab', { name: 'Reconcile', exact: true });
  const stocksTab = accountsTablist.getByRole('tab', { name: 'Stocks', exact: true });
  await accountsTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/\/accounts\/?\?tab=reconcile/);
  await expect(reconcileTab).toHaveAttribute('aria-selected', 'true');
  await expect(reconcileTab).toBeFocused();
  await expect(accountsTab).toHaveAttribute('tabindex', '-1');

  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/\/accounts\/?\?tab=stocks/);
  await expect(stocksTab).toHaveAttribute('aria-selected', 'true');
  await expect(stocksTab).toBeFocused();

  await page.keyboard.press('Home');
  await expect(page).toHaveURL(/\/accounts\/?$/);
  await expect(accountsTab).toHaveAttribute('aria-selected', 'true');
  await expect(accountsTab).toBeFocused();

  await page.keyboard.press('End');
  await expect(page).toHaveURL(/\/accounts\/?\?tab=stocks/);
  await expect(stocksTab).toHaveAttribute('aria-selected', 'true');
  await expect(stocksTab).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(/\/accounts\/?\?tab=reconcile/);
  await expect(reconcileTab).toHaveAttribute('aria-selected', 'true');
  await expect(reconcileTab).toBeFocused();
  expect(
    await accountsTablist.locator('[role="tab"][tabindex="0"]').count()
  ).toBe(1);

  // Payout mobile cycle tabs
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/plan?tab=payout');
  const cycleTablist = page.getByRole('tablist', { name: 'Select payout cycle' });
  await expect(cycleTablist).toBeVisible();
  const cycleTabs = cycleTablist.getByRole('tab');
  await expect(cycleTabs).toHaveCount(2);
  const firstChip = cycleTabs.nth(0);
  const secondChip = cycleTabs.nth(1);
  await expect(firstChip).toHaveAttribute('tabindex', '0');
  await expect(secondChip).toHaveAttribute('tabindex', '-1');
  await firstChip.focus();
  await page.keyboard.press('ArrowRight');
  await expect(secondChip).toHaveAttribute('aria-selected', 'true');
  await expect(secondChip).toHaveAttribute('tabindex', '0');
  await expect(secondChip).toBeFocused();
  await expect(firstChip).toHaveAttribute('tabindex', '-1');

  await page.keyboard.press('ArrowRight');
  await expect(firstChip).toHaveAttribute('aria-selected', 'true');
  await expect(firstChip).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(secondChip).toHaveAttribute('aria-selected', 'true');
  await expect(secondChip).toBeFocused();
  await page.keyboard.press('Home');
  await expect(firstChip).toHaveAttribute('aria-selected', 'true');
  await expect(firstChip).toBeFocused();
  await page.keyboard.press('End');
  await expect(secondChip).toHaveAttribute('aria-selected', 'true');
  await expect(secondChip).toBeFocused();
  expect(
    await cycleTablist.locator('[role="tab"][tabindex="0"]').count()
  ).toBe(1);
});

test('Ledger account links meet ≥44px touch targets with spacing below lg and stay compact on desktop', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [
      {
        amount: 400,
        date: currentMonthDate(3),
        type: 'transaction',
        category: 'Transfer',
        fromAccount: 'acct-bank',
        toAccount: 'acct-cash',
        description: 'Move funds',
      },
      {
        amount: 250,
        date: currentMonthDate(4),
        type: 'expense',
        category: 'Food',
        fromAccount: 'acct-cash',
        toAccount: null,
        description: 'Lunch',
      },
    ],
  });

  for (const viewport of [
    { width: 320, height: 640 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/transactions');
    await expect(page.getByText('Lunch', { exact: true }).filter({ visible: true }).first()).toBeVisible();
    const links = page.locator('a[href^="/accounts/detail/"]:visible');
    const count = await links.count();
    expect(count).toBeGreaterThanOrEqual(3);
    const boxes = await links.evaluateAll((els) =>
      els.map((el) => {
        const rect = el.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      }),
    );
    for (const box of boxes) {
      expect(box.height).toBeGreaterThanOrEqual(43.5);
    }
    // Adjacent links on the same row keep ≥8px spacing.
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const sameRow = Math.abs(a.y - b.y) < Math.min(a.height, b.height) / 2;
        if (!sameRow) continue;
        const gap = a.x < b.x ? b.x - (a.x + a.width) : a.x - (b.x + b.width);
        expect(gap).toBeGreaterThanOrEqual(8);
      }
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

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/transactions');
  await expect(page.getByText('Lunch', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  const desktopBoxes = await page.locator('a[href^="/accounts/detail/"]:visible').evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().height),
  );
  expect(desktopBoxes.length).toBeGreaterThanOrEqual(3);
  for (const height of desktopBoxes) {
    expect(height).toBeLessThan(44);
    expect(height).toBeGreaterThanOrEqual(20);
  }
});

test('Twilight Overdue badges on bills and payout headers meet AA contrast', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const overdueDay = TODAY_DAY >= 3 ? TODAY_DAY - 2 : 28;
  const accounts: Array<SeedAccount & Record<string, unknown>> = [
    {
      id: 'acct-bank',
      name: 'BPI Checking',
      startingBalance: 10000,
      sortOrder: 0,
      accountClass: 'asset',
      accountType: 'bank',
      includeInSpendableTotal: true,
      archived: false,
    },
    {
      id: 'acct-overdue-card',
      name: 'Overdue Card',
      startingBalance: -1500,
      sortOrder: 1,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 50000,
      statementDay: 5,
      paymentDueDay: overdueDay,
      archived: false,
    },
  ];
  await seedIndexedDB(page, {
    accounts,
    categories: BASE_CATEGORIES,
    transactions: [],
  });
  await putRecords(page, 'installmentBills', [
    {
      id: 'bill-overdue',
      accountId: 'acct-overdue-card',
      billingDay: overdueDay,
      purchaseDate: currentMonthDate(1),
      product: 'Overdue Phone',
      totalAmount: 12000,
      paidTerms: 0,
      totalTerms: 12,
      monthlyBill: 1000,
      sharedSplitRatio: 1,
      active: true,
      notes: null,
      createdAt: 1,
      updatedAt: 1,
    },
  ]);
  await putRecords(page, 'payoutPlans', [
    {
      id: 'plan-overdue',
      payoutDate: isoDaysFromToday(-2),
      label: 'Overdue Payday',
      incomeSources: [{ id: 'inc-overdue', label: 'Salary', amount: 20000 }],
      allocations: [],
      savingsSplits: [],
      transferChecklistAccountId: null,
      notes: null,
      createdAt: 1,
      updatedAt: 1,
    },
  ]);

  const measureContrast = async (badge: Locator) => {
    return await badge.evaluate((element) => {
      const parse = (value: string): [number, number, number, number] => {
        const match = /rgba?\(([^)]+)\)/.exec(value);
        if (!match) return [0, 0, 0, 0];
        const parts = match[1].split(',').map((part) => Number(part.trim()));
        return [parts[0], parts[1], parts[2], parts[3] ?? 1];
      };
      const blend = (
        fg: [number, number, number, number],
        bg: [number, number, number, number],
      ): [number, number, number, number] => {
        const alpha = fg[3];
        return [
          fg[0] * alpha + bg[0] * (1 - alpha),
          fg[1] * alpha + bg[1] * (1 - alpha),
          fg[2] * alpha + bg[2] * (1 - alpha),
          1,
        ];
      };
      const effectiveBackground = (start: Element | null) => {
        const layers: [number, number, number, number][] = [];
        let node: Element | null = start;
        while (node) {
          const color = parse(getComputedStyle(node).backgroundColor);
          if (color[3] > 0) {
            layers.push(color);
            if (color[3] >= 1) break;
          }
          node = node.parentElement;
        }
        let result: [number, number, number, number] = [255, 255, 255, 1];
        for (let i = layers.length - 1; i >= 0; i -= 1) {
          result = blend(layers[i], result);
        }
        return result;
      };
      const channel = (value: number) => {
        const normalized = value / 255;
        return normalized <= 0.03928
          ? normalized / 12.92
          : ((normalized + 0.055) / 1.055) ** 2.4;
      };
      const luminance = (color: [number, number, number, number]) =>
        0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2]);
      const style = getComputedStyle(element);
      const fg = parse(style.color);
      const bg = effectiveBackground(element);
      const effectiveFg = blend(fg, bg);
      const l1 = luminance(effectiveFg);
      const l2 = luminance(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      return {
        ratio,
        background: style.backgroundColor,
        isDark: document.documentElement.classList.contains('dark'),
      };
    });
  };

  await page.evaluate(() => {
    window.localStorage.setItem('expense_tracker_theme_v1', 'twilight');
  });
  await page.goto('/plan?tab=bills');
  await expect(page.locator('html')).toHaveClass(/dark/);
  const billPill = page.getByTestId('bill-due-pill-acct-overdue-card');
  await expect(billPill).toHaveText('Overdue');
  const billContrast = await measureContrast(billPill);
  expect(billContrast.isDark).toBe(true);
  expect(billContrast.ratio).toBeGreaterThanOrEqual(4.5);
  expect(billContrast.background).toBe('rgb(31, 29, 46)');

  await page.goto('/plan?tab=payout');
  await expect(page.locator('html')).toHaveClass(/dark/);
  const paydayPill = page.getByTestId('payday-due-pill-plan-overdue');
  await expect(paydayPill).toHaveText('Overdue');
  const paydayContrast = await measureContrast(paydayPill);
  expect(paydayContrast.ratio).toBeGreaterThanOrEqual(4.5);
  expect(paydayContrast.background).toBe('rgb(31, 29, 46)');
});
