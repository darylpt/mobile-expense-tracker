// ============================================================
// E2E: Budget UX improvements (v0.35.0)
//
// Isolated synthetic IndexedDB data only. Covers the shared BudgetEditor
// on Overview and /plan, explicit This month / Monthly default scopes,
// source badges, Copy last month, summary clarity, simplified rows,
// Set budget, focus/restore, sticky footer, inactive defaults, wide Plan
// layout, pacing, hideAmounts masking, and 320/390/768/1280 overflow.
// ============================================================

import { test, expect, type Page } from '@playwright/test';
import { seedIndexedDB, type SeedAccount, type SeedBudgetTarget, type SeedCategory, type SeedTransaction } from './fixtures';

const ACCOUNTS: SeedAccount[] = [
  { id: 'acct-bank', name: 'BPI Checking', startingBalance: 100000 },
  { id: 'acct-cash', name: 'Cash', startingBalance: 10000 },
];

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

function previousMonthKey(): string {
  return previousMonthDate(1).slice(0, 7);
}

function currentMonthLabel(): string {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
}

function currentMonthPacing(days: number): { perDay: string; dayLabel: string } {
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysRemaining = daysInMonth - now.getDate() + 1;
  const daysForTest = days;
  const perDay = Math.round((daysForTest / daysRemaining) * 100) / 100;
  const formatted = new Intl.NumberFormat('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(perDay);
  return { perDay: `₱${formatted}`, dayLabel: daysRemaining === 1 ? 'day' : 'days' };
}

interface StoredBudgetTarget {
  id: string;
  category: string;
  categoryId?: string | null;
  month: string | null;
  amount: number;
}

async function readBudgetTargets(page: Page): Promise<StoredBudgetTarget[]> {
  return (await page.evaluate(async () => {
    return await new Promise<unknown[]>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('budgetTargets', 'readonly');
        const getAll = tx.objectStore('budgetTargets').getAll();
        getAll.onerror = () => reject(getAll.error);
        getAll.onsuccess = () => {
          db.close();
          resolve(getAll.result);
        };
      };
    });
  })) as StoredBudgetTarget[];
}

function expense(
  day: number,
  amount: number,
  category: string,
  categoryId: string
): SeedTransaction {
  return {
    amount,
    date: currentMonthDate(day),
    type: 'expense',
    category,
    categoryId,
    fromAccount: 'acct-cash',
    toAccount: null,
    description: `${category} spend`,
  };
}

const SCOPE_CATEGORIES: SeedCategory[] = [
  { id: 'cat-food', name: 'Food', type: 'expense' },
  { id: 'cat-utilities', name: 'Utilities', type: 'expense' },
  { id: 'cat-transport', name: 'Transport', type: 'expense' },
];

test('shared BudgetEditor scopes, source badges, Copy last month, and Plan parity', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const currentKey = currentMonthKey();
  const previousKey = previousMonthKey();
  const monthLabel = currentMonthLabel();
  const budgetTargets: SeedBudgetTarget[] = [
    {
      id: 'bt-util-global',
      category: 'Utilities',
      categoryId: 'cat-utilities',
      month: null,
      amount: 1000,
    },
    {
      id: 'bt-food-current',
      category: 'Food',
      categoryId: 'cat-food',
      month: currentKey,
      amount: 1500,
    },
    {
      id: 'bt-food-previous',
      category: 'Food',
      categoryId: 'cat-food',
      month: previousKey,
      amount: 900,
    },
    {
      id: 'bt-transport-previous',
      category: 'Transport',
      categoryId: 'cat-transport',
      month: previousKey,
      amount: 400,
    },
  ];

  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories: SCOPE_CATEGORIES,
    transactions: [
      expense(1, 1200, 'Food', 'cat-food'),
      expense(2, 500, 'Utilities', 'cat-utilities'),
      expense(3, 200, 'Transport', 'cat-transport'),
    ],
    budgetTargets,
  });

  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Budgets' }).click();

  const heading = page.getByRole('heading', { name: 'Budget Targets' });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page.getByText(`Monthly targets for ${monthLabel}`)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toHaveCount(0);

  // Default scope is This month; source badges reflect current resolution.
  await expect(page.getByRole('button', { name: 'This month' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Monthly default' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('budget-source-Food')).toHaveText('Override');
  await expect(page.getByTestId('budget-source-Utilities')).toHaveText('Default');
  await expect(page.getByTestId('budget-source-Transport')).toHaveText('Not set');
  await expect(page.getByLabel('Food budget target')).toHaveValue('1500');
  await expect(page.getByLabel('Utilities budget target')).toHaveValue('1000');
  await expect(page.getByLabel('Transport budget target')).toHaveValue('');

  // Monthly default drafts initialize from global targets only.
  await page.getByRole('button', { name: 'Monthly default' }).click();
  await expect(page.getByRole('button', { name: 'Copy last month' })).toHaveCount(0);
  await expect(page.getByLabel('Food budget target')).toHaveValue('');
  await expect(page.getByLabel('Utilities budget target')).toHaveValue('1000');
  await expect(page.getByLabel('Transport budget target')).toHaveValue('');
  await page.getByLabel('Food budget target').fill('2500');

  // This month drafts were preserved separately; Copy last month fills drafts only.
  await page.getByRole('button', { name: 'This month' }).click();
  await expect(page.getByLabel('Food budget target')).toHaveValue('1500');
  await expect(page.getByRole('button', { name: 'Copy last month' })).toBeVisible();
  const beforeCopy = await readBudgetTargets(page);
  expect(beforeCopy.find((t) => t.category === 'Food' && t.month === currentKey)?.amount).toBe(1500);
  await page.getByRole('button', { name: 'Copy last month' }).click();
  await expect(page.getByLabel('Food budget target')).toHaveValue('900');
  await expect(page.getByLabel('Utilities budget target')).toHaveValue('1000');
  await expect(page.getByLabel('Transport budget target')).toHaveValue('400');
  await expect(page.getByTestId('budget-editor-change-summary')).toContainText('2 changes');
  await expect(page.getByTestId('budget-editor-delta')).toHaveText('-₱200.00');

  // Copy last month never writes until Save Budgets.
  const afterCopy = await readBudgetTargets(page);
  expect(afterCopy.find((t) => t.category === 'Food' && t.month === currentKey)?.amount).toBe(1500);
  expect(afterCopy.find((t) => t.category === 'Transport' && t.month === currentKey)).toBeUndefined();

  await page.getByRole('button', { name: 'Save Budgets' }).click();
  await expect(page.getByTestId('budget-save-status')).toHaveText(
    `Saved 2 budget targets for ${monthLabel} and 1 monthly default target.`
  );
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Budgets' })).toBeFocused();

  // Both dirty scopes saved: month overrides for changed rows only, plus the
  // earlier Monthly default draft (Food 2500) that was still pending.
  const saved = await readBudgetTargets(page);
  expect(saved.find((t) => t.category === 'Food' && t.month === currentKey)?.amount).toBe(900);
  expect(saved.find((t) => t.category === 'Transport' && t.month === currentKey)?.amount).toBe(400);
  expect(saved.find((t) => t.category === 'Utilities' && t.month === null)?.amount).toBe(1000);
  expect(saved.find((t) => t.category === 'Utilities' && t.month === currentKey)).toBeUndefined();
  expect(saved.find((t) => t.category === 'Food' && t.month === null)?.amount).toBe(2500);
  expect(saved.find((t) => t.category === 'Food' && t.month === previousKey)?.amount).toBe(900);

  // Plan parity: same shared editor replaces the watchlist, same badges/drafts.
  await page.goto('/plan?tab=budgets');
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toBeVisible();
  await expect(page.getByTestId('budget-health-summary')).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit Budgets' }).click();
  await expect(page.getByRole('heading', { name: 'Budget Targets' })).toBeFocused();
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toHaveCount(0);
  await expect(page.getByTestId('budget-source-Food')).toHaveText('Override');
  await expect(page.getByTestId('budget-source-Utilities')).toHaveText('Default');
  await expect(page.getByTestId('budget-source-Transport')).toHaveText('Override');
  await expect(page.getByLabel('Food budget target')).toHaveValue('900');
  await expect(page.getByLabel('Transport budget target')).toHaveValue('400');

  // Monthly default writes month=null and a new month inherits the global default.
  await page.getByRole('button', { name: 'Monthly default' }).click();
  await expect(page.getByLabel('Food budget target')).toHaveValue('2500');
  await page.getByLabel('Utilities budget target').fill('1200');
  await page.getByRole('button', { name: 'Save Budgets' }).click();
  await expect(page.getByTestId('budget-save-status')).toHaveText('Saved 1 monthly default target.');
  const afterDefault = await readBudgetTargets(page);
  expect(afterDefault.find((t) => t.category === 'Utilities' && t.month === null)?.amount).toBe(1200);
  expect(afterDefault.find((t) => t.category === 'Utilities' && t.month === currentKey)).toBeUndefined();
  expect(afterDefault.find((t) => t.category === 'Food' && t.month === null)?.amount).toBe(2500);

  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toBeVisible();
  const utilitiesRow = page.getByTestId('budget-row-Utilities');
  await expect(utilitiesRow).toBeVisible();
  await expect(utilitiesRow.getByTestId('budget-row-spent-planned')).toHaveText(
    '₱0.00 of ₱1,200.00'
  );
});

test('summary clarity, simplified rows, Set budget focus, pacing, inactive default, and hideAmounts', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const currentKey = currentMonthKey();
  const monthLabel = currentMonthLabel();
  const categories: SeedCategory[] = [
    { id: 'cat-food', name: 'Food', type: 'expense' },
    { id: 'cat-utilities', name: 'Utilities', type: 'expense' },
    { id: 'cat-transport', name: 'Transport', type: 'expense' },
    { id: 'cat-groceries', name: 'Groceries', type: 'expense' },
    { id: 'cat-entertainment', name: 'Entertainment', type: 'expense' },
  ];
  const budgetTargets: SeedBudgetTarget[] = [
    { id: 'bt-food', category: 'Food', categoryId: 'cat-food', month: currentKey, amount: 1000 },
    { id: 'bt-utilities', category: 'Utilities', categoryId: 'cat-utilities', month: currentKey, amount: 500 },
    { id: 'bt-transport', category: 'Transport', categoryId: 'cat-transport', month: currentKey, amount: 2000 },
  ];

  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories,
    transactions: [
      expense(1, 1250, 'Food', 'cat-food'),
      expense(2, 500, 'Utilities', 'cat-utilities'),
      expense(3, 400, 'Transport', 'cat-transport'),
      expense(4, 300, 'Groceries', 'cat-groceries'),
    ],
    budgetTargets,
  });

  await page.goto('/');
  const region = page.getByRole('region', { name: 'Monthly Budget' });
  await expect(region).toBeVisible();
  await expect(page.getByTestId('budget-health-over')).toHaveText('1 over');
  await expect(page.getByTestId('budget-health-warn')).toHaveText('1 near limit');
  await expect(page.getByTestId('budget-health-unbudgeted')).toHaveText('1 unbudgeted');
  await expect(page.getByTestId('budget-health-ok')).toHaveText('1 on track');

  await expect(page.getByTestId('budget-summary-planned')).toHaveText('₱3,500.00');
  await expect(page.getByTestId('budget-summary-spent')).toHaveText('₱2,450.00');
  await expect(page.getByTestId('budget-summary-net-label')).toHaveText('Left');
  const net = page.getByTestId('budget-summary-net-value');
  await expect(net).toHaveText('₱1,050.00');
  expect(await net.getAttribute('class')).not.toContain('text-semantic-positive');
  await expect(page.getByTestId('budget-exception-line')).toHaveText(
    '₱300.00 unbudgeted · 1 category over budget'
  );

  const foodRow = page.getByTestId('budget-row-Food');
  await expect(foodRow.getByTestId('budget-row-spent-planned')).toHaveText(
    '₱1,250.00 of ₱1,000.00'
  );
  await expect(foodRow.getByTestId('budget-row-outcome')).toHaveText('₱250.00 over');
  await expect(foodRow.getByText('Over', { exact: true })).toBeVisible();
  const foodBar = page.getByRole('progressbar', { name: 'Food budget usage' });
  await expect(foodBar).toHaveAttribute('aria-valuemin', '0');
  await expect(foodBar).toHaveAttribute('aria-valuemax', '125');
  await expect(foodBar).toHaveAttribute('aria-valuenow', '125');
  await expect(foodBar).toHaveAttribute('aria-valuetext', '125% used, ₱250.00 over budget');

  const utilitiesRow = page.getByTestId('budget-row-Utilities');
  await expect(utilitiesRow.getByText('At limit', { exact: true })).toBeVisible();
  await expect(utilitiesRow.getByTestId('budget-row-meta')).toContainText('At limit · 100% used');
  await expect(utilitiesRow.getByTestId('budget-row-outcome')).toHaveText('₱0.00 left');
  await expect(page.getByRole('progressbar', { name: 'Utilities budget usage' })).toHaveAttribute(
    'aria-valuetext',
    '100% used'
  );

  const daysInMonth = new Date(
    new Date().getFullYear(),
    new Date().getMonth() + 1,
    0
  ).getDate();
  const daysRemaining = daysInMonth - new Date().getDate() + 1;
  const pacing = currentMonthPacing(1600);
  const transportRow = page.getByTestId('budget-row-Transport');
  await expect(transportRow.getByTestId('budget-row-meta')).toContainText(
    `On track · 20% used · ${pacing.perDay}/day left for ${daysRemaining} ${pacing.dayLabel}`
  );
  await expect(transportRow.getByTestId('budget-row-outcome')).toHaveText('₱1,600.00 left');

  // Unbudgeted spending: no progressbar, no signed difference, one-tap Set budget.
  const groceriesRow = page.getByTestId('budget-row-Groceries');
  await expect(groceriesRow.getByRole('progressbar')).toHaveCount(0);
  await expect(groceriesRow.getByTestId('budget-row-spent')).toHaveText('₱300.00 spent');
  await expect(groceriesRow.getByText('No budget set')).toBeVisible();
  await expect(groceriesRow.getByRole('button', { name: 'Set budget for Groceries' })).toBeVisible();
  await expect(groceriesRow).not.toContainText('-₱300.00');

  // Inactive categories are collapsed by default with the toggle preserved.
  await expect(region.getByText('Entertainment', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show 1 inactive category' }).click();
  const entertainmentRow = page.getByTestId('budget-row-Entertainment');
  await expect(entertainmentRow.getByText('No budget set')).toBeVisible();
  await expect(entertainmentRow.getByRole('progressbar')).toHaveCount(0);
  await expect(entertainmentRow.getByRole('button', { name: 'Set budget for Entertainment' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide 1 inactive category' }).click();

  // hideAmounts masks every amount surface including exception line, ARIA, and pacing.
  await page.getByRole('button', { name: 'Toggle hide amounts' }).click();
  await expect(page.getByTestId('budget-summary-planned')).toHaveText('****');
  await expect(page.getByTestId('budget-summary-spent')).toHaveText('****');
  await expect(page.getByTestId('budget-summary-net-value')).toHaveText('****');
  await expect(page.getByTestId('budget-exception-line')).toHaveText(
    '**** unbudgeted · 1 category over budget'
  );
  await expect(foodBar).toHaveAttribute('aria-valuetext', '125% used, **** over budget');
  await expect(foodRow.getByTestId('budget-row-outcome')).toHaveText('**** over');
  await expect(transportRow.getByTestId('budget-row-meta')).toContainText(
    `****/day left for ${daysRemaining}`
  );
  await expect(groceriesRow.getByTestId('budget-row-spent')).toHaveText('**** spent');
  await expect(region).not.toContainText('₱');
  await page.getByRole('button', { name: 'Toggle hide amounts' }).click();

  // Set budget opens the shared editor focused on that category input.
  await groceriesRow.getByRole('button', { name: 'Set budget for Groceries' }).click();
  await expect(page.getByRole('heading', { name: 'Budget Targets' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toHaveCount(0);
  await expect(page.getByLabel('Groceries budget target')).toBeFocused();
  await page.getByLabel('Groceries budget target').fill('450');
  await page.getByRole('button', { name: 'Save Budgets' }).click();
  await expect(page.getByTestId('budget-save-status')).toHaveText(
    `Saved 1 budget target for ${monthLabel}.`
  );
  await expect(page.getByRole('button', { name: 'Edit Budgets' })).toBeFocused();
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toBeVisible();
  const updatedGroceries = page.getByTestId('budget-row-Groceries');
  await expect(updatedGroceries.getByTestId('budget-row-spent-planned')).toHaveText(
    '₱300.00 of ₱450.00'
  );
  await expect(updatedGroceries.getByTestId('budget-row-outcome')).toHaveText('₱150.00 left');
  await expect(page.getByTestId('budget-exception-line')).toHaveText('1 category over budget');

  // Plan keeps default category order, no health pills, and collapsed inactive rows.
  await page.goto('/plan?tab=budgets');
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toBeVisible();
  await expect(page.getByTestId('budget-health-summary')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show 1 inactive category' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Monthly Budget' }).getByText('Entertainment', { exact: true })).toHaveCount(0);
  const planOrder = await page
    .locator('[data-testid^="budget-row-"][data-budget-category]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-budget-category')));
  expect(planOrder).toEqual(['Food', 'Groceries', 'Transport', 'Utilities']);
});

test('focus/restore, sticky footer above BottomNav, wide Plan layout, and overflow 320/390/768/1280', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const currentKey = currentMonthKey();
  const categories: SeedCategory[] = [
    { id: 'cat-food', name: 'Food', type: 'expense' },
    { id: 'cat-household', name: 'Household Groceries and Supplies', type: 'expense' },
    { id: 'cat-entertainment', name: 'Entertainment', type: 'expense' },
  ];
  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories,
    transactions: [expense(1, 12345.67, 'Food', 'cat-food'), expense(2, 8765.43, 'Household Groceries and Supplies', 'cat-household')],
    budgetTargets: [
      { id: 'bt-food', category: 'Food', categoryId: 'cat-food', month: currentKey, amount: 10000 },
      {
        id: 'bt-household',
        category: 'Household Groceries and Supplies',
        categoryId: 'cat-household',
        month: currentKey,
        amount: 15000,
      },
    ],
  });

  const viewports = [
    { width: 320, height: 640 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1280, height: 900 },
  ] as const;

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    for (const route of ['/', '/plan?tab=budgets'] as const) {
      await page.goto(route);
      const region = page.getByRole('region', { name: 'Monthly Budget' });
      await expect(region).toBeVisible();

      const assertNoOverflow = async () => {
        const overflow = await page.evaluate(() => ({
          docScroll: document.documentElement.scrollWidth,
          docClient: document.documentElement.clientWidth,
          bodyScroll: document.body.scrollWidth,
          bodyClient: document.body.clientWidth,
        }));
        expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);
        expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.bodyClient + 1);
      };

      const assertNoEllipsisOrSplitAmounts = async () => {
        const ellipsisCount = await region.locator('*').evaluateAll(
          (els) => els.filter((el) => getComputedStyle(el).textOverflow === 'ellipsis').length
        );
        expect(ellipsisCount).toBe(0);
        const splitAmounts = await region.evaluate((root) => {
          const offenders: string[] = [];
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          let node: Node | null;
          while ((node = walker.nextNode())) {
            const text = node.textContent ?? '';
            const re = /₱[\d,]+\.\d{2}/g;
            let match: RegExpExecArray | null;
            while ((match = re.exec(text)) !== null) {
              const range = document.createRange();
              range.setStart(node, match.index);
              range.setEnd(node, match.index + match[0].length);
              const rects = Array.from(range.getClientRects()).filter(
                (rect) => rect.width > 0 && rect.height > 0
              );
              if (rects.length > 1) offenders.push(match[0]);
            }
          }
          return offenders;
        });
        expect(splitAmounts).toEqual([]);
      };

      await assertNoOverflow();
      await assertNoEllipsisOrSplitAmounts();

      const foodRow = page.getByTestId('budget-row-Food');
      const householdRow = page.getByTestId('budget-row-Household Groceries and Supplies');
      const [foodBox, householdBox] = await Promise.all([
        foodRow.boundingBox(),
        householdRow.boundingBox(),
      ]);
      expect(foodBox && householdBox).toBeTruthy();
      if (!foodBox || !householdBox) continue;
      if (route === '/plan?tab=budgets' && viewport.width >= 1024) {
        // Plan wide layout: two category columns at lg+.
        expect(Math.abs(householdBox.y - foodBox.y)).toBeLessThanOrEqual(2);
        expect(householdBox.x).toBeGreaterThan(foodBox.x + 100);
      } else {
        // Overview and narrower viewports stay single-column.
        expect(Math.abs(householdBox.x - foodBox.x)).toBeLessThanOrEqual(2);
        expect(householdBox.y).toBeGreaterThan(foodBox.y);
      }

      await page.getByRole('button', { name: 'Edit Budgets' }).click();
      const editorHeading = page.getByRole('heading', { name: 'Budget Targets' });
      await expect(editorHeading).toBeFocused();
      // Programmatic heading focus shows a visible replacement ring.
      const headingBoxShadow = await editorHeading.evaluate((el) => getComputedStyle(el).boxShadow);
      expect(headingBoxShadow).not.toBe('none');
      await assertNoOverflow();
      const editor = page.getByTestId('budget-editor');
      await expect(editor).toBeVisible();
      const editorEllipsisCount = await editor.locator('*').evaluateAll(
        (els) => els.filter((el) => getComputedStyle(el).textOverflow === 'ellipsis').length
      );
      expect(editorEllipsisCount).toBe(0);

      const footer = page.getByTestId('budget-editor-footer');
      await expect(footer).toBeVisible();
      expect(await footer.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
      const footerBox = await footer.boundingBox();
      expect(footerBox).toBeTruthy();
      expect(footerBox?.y ?? -1).toBeGreaterThanOrEqual(0);
      expect((footerBox?.y ?? 0) + (footerBox?.height ?? 0)).toBeLessThanOrEqual(viewport.height + 1);

      if (viewport.width < 768) {
        const nav = page.getByRole('navigation', { name: 'Primary navigation' });
        await expect(nav).toBeVisible();
        const navBox = await nav.boundingBox();
        expect(navBox).toBeTruthy();
        if (footerBox && navBox) {
          expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(navBox.y + 1);
        }
        // Compact mobile footer does not dominate the viewport.
        expect(footerBox?.height ?? 999).toBeLessThanOrEqual(120);

        // Helper copy and first input are readable on open (clear of the sticky footer).
        const helper = editor.getByText(/Copy last month fills the form/);
        const firstInput = editor.locator('input[type="number"]').first();
        await expect(helper).toBeVisible();
        await expect(firstInput).toBeVisible();
        const [helperBox, firstInputBox, initialFooterBox] = await Promise.all([
          helper.boundingBox(),
          firstInput.boundingBox(),
          footer.boundingBox(),
        ]);
        expect(helperBox && firstInputBox && initialFooterBox).toBeTruthy();
        if (helperBox && firstInputBox && initialFooterBox) {
          expect(helperBox.y).toBeGreaterThanOrEqual(0);
          expect(helperBox.y + helperBox.height).toBeLessThanOrEqual(viewport.height + 1);
          expect(helperBox.y + helperBox.height).toBeLessThanOrEqual(initialFooterBox.y + 1);
          const overlapsFooter = (box: { y: number; height: number }) =>
            box.y < initialFooterBox.y + initialFooterBox.height &&
            initialFooterBox.y < box.y + box.height;
          expect(overlapsFooter(firstInputBox)).toBe(false);
          expect(firstInputBox.y).toBeGreaterThanOrEqual(0);
          expect(firstInputBox.y + firstInputBox.height).toBeLessThanOrEqual(viewport.height + 1);
        }

        // Scroll the last input into view and confirm the sticky footer does not cover it.
        const lastInput = page.locator('[data-testid="budget-editor"] input[type="number"]').last();
        await lastInput.scrollIntoViewIfNeeded();
        const [inputBox, footerBoxAfter] = await Promise.all([
          lastInput.boundingBox(),
          footer.boundingBox(),
        ]);
        expect(inputBox && footerBoxAfter).toBeTruthy();
        if (inputBox && footerBoxAfter) {
          const overlaps =
            inputBox.y < footerBoxAfter.y + footerBoxAfter.height &&
            footerBoxAfter.y < inputBox.y + inputBox.height;
          expect(overlaps).toBe(false);
        }

        // Scroll the last input to the bottom-most position above the footer.
        await lastInput.evaluate((el) => {
          const root = document.documentElement;
          const previous = root.style.scrollBehavior;
          root.style.scrollBehavior = 'auto';
          el.scrollIntoView({ block: 'end', inline: 'nearest' });
          root.style.scrollBehavior = previous;
        });
        const [bottomInputBox, bottomFooterBox, bottomNavBox] = await Promise.all([
          lastInput.boundingBox(),
          footer.boundingBox(),
          nav.boundingBox(),
        ]);
        expect(bottomInputBox && bottomFooterBox && bottomNavBox).toBeTruthy();
        if (bottomInputBox && bottomFooterBox && bottomNavBox) {
          const overlapsAtBottom =
            bottomInputBox.y < bottomFooterBox.y + bottomFooterBox.height &&
            bottomFooterBox.y < bottomInputBox.y + bottomInputBox.height;
          expect(overlapsAtBottom).toBe(false);
          expect(bottomInputBox.y + bottomInputBox.height).toBeLessThanOrEqual(bottomFooterBox.y + 1);
          expect(bottomInputBox.y).toBeGreaterThanOrEqual(0);
          expect(bottomInputBox.y + bottomInputBox.height).toBeLessThanOrEqual(viewport.height + 1);
          expect(bottomFooterBox.y + bottomFooterBox.height).toBeLessThanOrEqual(bottomNavBox.y + 1);
        }

        // At page max scroll the sticky footer still never overlaps the last input.
        await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
        });
        await page.waitForFunction(() => {
          const doc = document.documentElement;
          return window.scrollY + window.innerHeight >= doc.scrollHeight - 2;
        });
        const [maxInputBox, maxFooterBox] = await Promise.all([
          lastInput.boundingBox(),
          footer.boundingBox(),
        ]);
        expect(maxInputBox && maxFooterBox).toBeTruthy();
        if (maxInputBox && maxFooterBox) {
          const overlapsAtMax =
            maxInputBox.y < maxFooterBox.y + maxFooterBox.height &&
            maxFooterBox.y < maxInputBox.y + maxInputBox.height;
          expect(overlapsAtMax).toBe(false);
        }
        await assertNoOverflow();
      }

      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect(page.getByRole('button', { name: 'Edit Budgets' })).toBeFocused();
      await expect(page.getByRole('region', { name: 'Monthly Budget' })).toBeVisible();
    }
  }
});
