import { test, expect, type Page } from '@playwright/test';
import {
  seedIndexedDB,
  type SeedAccount,
  type SeedCategory,
  type SeedData,
  type SeedTransaction,
} from './fixtures';

// ============================================================
// Phase 3 — Ledger semantics: refunds, transfer fees, explicit
// reconciliation adjustments, and UUID-safe category renaming.
// ============================================================

const DESKTOP = { width: 1280, height: 800 } as const;
const MOBILE = { width: 390, height: 844 } as const;

type ViewportConfig = { name: 'desktop' | 'mobile'; width: number; height: number };
const VIEWPORTS: readonly ViewportConfig[] = [
  { name: 'desktop', ...DESKTOP },
  { name: 'mobile', ...MOBILE },
];

interface Phase3BudgetTarget {
  id: string;
  category: string;
  categoryId: string | null;
  month: string | null;
  amount: number;
}

interface Phase3SeedData {
  accounts: SeedAccount[];
  categories: SeedCategory[];
  transactions: SeedTransaction[];
  budgetTargets?: Phase3BudgetTarget[];
}

interface StoredBudgetTarget {
  id: string;
  category: string;
  categoryId?: string | null;
  month: string | null;
  amount: number;
}

function currentMonthDate(day: number): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-${String(day).padStart(2, '0')}`;
}

function currentMonthKey(): string {
  return currentMonthDate(1).slice(0, 7);
}

/**
 * Seed fixture data, stamp unambiguous category UUIDs onto legacy fixture
 * transactions, insert budget targets, and reload so app contexts read them.
 */
async function seedPhase3IndexedDB(page: Page, data: Phase3SeedData): Promise<void> {
  const base: SeedData = {
    accounts: data.accounts,
    categories: data.categories,
    transactions: data.transactions,
  };
  await seedIndexedDB(page, base);

  await page.evaluate(
    async ({ categories, budgetTargets }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('expense-tracker-db');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });

      const now = Date.now();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['transactions', 'budgetTargets'], 'readwrite');
        const txStore = tx.objectStore('transactions');
        const getAll = txStore.getAll();
        getAll.onerror = () => reject(getAll.error);
        getAll.onsuccess = () => {
          const rows = getAll.result as Record<string, unknown>[];
          for (const row of rows) {
            if (typeof row.categoryId === 'string' && row.categoryId.length > 0) continue;
            const categoryName = typeof row.category === 'string' ? row.category : '';
            const txType = typeof row.type === 'string' ? row.type : '';
            const match = categories.find(
              (category) => category.name === categoryName && category.type === txType
            );
            if (match) {
              txStore.put({ ...row, categoryId: match.id });
            }
          }
        };

        const targetStore = tx.objectStore('budgetTargets');
        for (const target of budgetTargets) {
          targetStore.put({
            id: target.id,
            category: target.category,
            categoryId: target.categoryId,
            month: target.month,
            amount: target.amount,
            createdAt: now,
            updatedAt: now,
          });
        }

        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      });
    },
    { categories: data.categories, budgetTargets: data.budgetTargets ?? [] }
  );

  // Reload so the app's transaction/category/budget contexts read patched rows.
  await page.goto('/');
}

async function getStoredRecords<T>(page: Page, storeName: string): Promise<T[]> {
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

/** Open the global Quick Add sheet via the desktop [+] or mobile bottom-nav [+]. */
async function openQuickAdd(page: Page, viewport: 'desktop' | 'mobile'): Promise<void> {
  if (viewport === 'desktop') {
    await page.locator('header').getByRole('button', { name: 'Add', exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Quick Add', exact: true }).click();
  }
  await expect(page.getByRole('dialog', { name: 'Quick Add Transaction' })).toBeVisible();
}

/** Assert a metric card containing the label also shows the expected amount. */
async function expectLabeledAmount(page: Page, label: RegExp, amount: string): Promise<void> {
  const labelEl = page.getByText(label).filter({ visible: true }).first();
  await expect(labelEl).toBeVisible();
  await expect
    .poll(async () =>
      labelEl.evaluate((el, expectedAmount) => {
        let node: Element | null = el;
        for (let depth = 0; depth < 6 && node; depth += 1) {
          if ((node.textContent ?? '').includes(expectedAmount)) return true;
          node = node.parentElement;
        }
        return false;
      }, amount)
    )
    .toBe(true);
}

/** Row root of a Monthly Budget category, anchored by its progress bar. */
function budgetRow(page: Page, category: string) {
  return page.getByRole('progressbar', { name: `${category} budget usage` }).locator('xpath=..');
}

/** Overview compact accounts snapshot row by account name. */
function overviewAccountRow(page: Page, accountName: string) {
  return page
    .locator('[data-testid^="account-snapshot-row-"]')
    .filter({ hasText: accountName })
    .first();
}

const JOURNEY1_ACCOUNTS: SeedAccount[] = [
  { id: 'acct-bank', name: 'BPI Checking', startingBalance: 20000 },
  { id: 'acct-gcash', name: 'GCash', startingBalance: 1000 },
];

const JOURNEY1_CATEGORIES: SeedCategory[] = [
  { id: 'cat-dining', name: 'Dining', type: 'expense' },
  { id: 'cat-bank-fees', name: 'Bank Fees', type: 'expense' },
  { id: 'cat-transfer', name: 'Transfer', type: 'transaction' },
];

// ============================================================
// Journey 1 — Refund (contra-expense) & Transfer + Fee
// ============================================================

for (const viewport of VIEWPORTS) {
  test(`Journey 1 (${viewport.name}): refund contra-expense and transfer + fee via Quick Add`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await seedPhase3IndexedDB(page, {
      accounts: JOURNEY1_ACCOUNTS,
      categories: JOURNEY1_CATEGORIES,
      transactions: [
        {
          amount: 1200,
          date: currentMonthDate(10),
          type: 'expense',
          category: 'Dining',
          fromAccount: 'acct-bank',
          toAccount: null,
          description: 'Team dinner',
        },
      ],
      budgetTargets: [
        {
          id: 'bt-dining-current',
          category: 'Dining',
          categoryId: 'cat-dining',
          month: currentMonthKey(),
          amount: 2000,
        },
      ],
    });

    // — Refund / Reimbursement: Dining 1200 expense minus 400 refund = 800 net —
    await openQuickAdd(page, viewport.name);
    const refundDialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(refundDialog).toBeVisible();

    const refundTypeGroup = refundDialog.getByRole('group', { name: 'Transaction type' });
    await refundTypeGroup.getByRole('button', { name: 'Outflow', exact: true }).click();
    await expect(
      refundTypeGroup.getByRole('button', { name: 'Outflow', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');

    const refundToggle = refundDialog.getByTestId('toggle-refund-mode');
    await expect(refundToggle).toHaveAttribute('aria-pressed', 'false');
    await refundToggle.click();
    await expect(refundToggle).toHaveAttribute('aria-pressed', 'true');

    await refundDialog.getByLabel('Amount', { exact: true }).fill('400');
    await refundDialog
      .getByRole('group', { name: 'Category' })
      .getByRole('button', { name: 'Dining', exact: true })
      .click();

    const refundToGroup = refundDialog.getByRole('group', { name: 'Refund To Account' });
    await refundToGroup.getByRole('button', { name: 'BPI Checking', exact: true }).click();
    await expect(
      refundToGroup.getByRole('button', { name: 'BPI Checking', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');

    await refundDialog.getByRole('button', { name: 'Save Outflow', exact: true }).click();
    await expect(refundDialog).toBeHidden();

    // Overview: refund reduces Dining net spend and never inflates income.
    await expectLabeledAmount(page, /^Expenses$/, '₱800.00');
    await expectLabeledAmount(page, /^Income$/, '₱0.00');
    const diningRow = budgetRow(page, 'Dining');
    await expect(diningRow.getByTestId('budget-row-spent-planned')).toHaveText(
      '₱800.00 of ₱2,000.00'
    );
    await expect(diningRow.getByTestId('budget-row-outcome')).toHaveText('₱1,200.00 left');
    await expect(overviewAccountRow(page, 'BPI Checking')).toContainText('₱19,200.00');

    // — Transfer 1000 BPI Checking -> GCash with + Fee 15 under Bank Fees —
    await openQuickAdd(page, viewport.name);
    const transferDialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(transferDialog).toBeVisible();

    const transferTypeGroup = transferDialog.getByRole('group', { name: 'Transaction type' });
    await transferTypeGroup.getByRole('button', { name: 'Transfer', exact: true }).click();
    await expect(
      transferTypeGroup.getByRole('button', { name: 'Transfer', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');

    await transferDialog.getByLabel('Amount', { exact: true }).fill('1000');
    await transferDialog
      .getByRole('group', { name: 'From Account' })
      .getByRole('button', { name: 'BPI Checking', exact: true })
      .click();
    await transferDialog
      .getByRole('group', { name: 'To Account' })
      .getByRole('button', { name: 'GCash', exact: true })
      .click();

    const feeToggle = transferDialog.getByTestId('toggle-transfer-fee');
    await expect(feeToggle).toHaveAttribute('aria-pressed', 'false');
    await feeToggle.click();
    await expect(feeToggle).toHaveAttribute('aria-pressed', 'true');

    await transferDialog.getByTestId('input-transfer-fee').fill('15');
    await transferDialog
      .getByTestId('select-fee-category')
      .selectOption({ label: 'Bank Fees' });

    const feePreview = transferDialog.getByTestId('transfer-fee-preview');
    await expect(feePreview).toContainText('Total deducted from BPI Checking: ₱1,015.00');
    await expect(feePreview).toContainText('GCash receives: ₱1,000.00');
    await expect(feePreview).toContainText('Fee expense: ₱15.00');

    await transferDialog.getByRole('button', { name: 'Save Transfer', exact: true }).click();
    await expect(transferDialog).toBeHidden();

    // Balances: BPI drops principal + fee, GCash gains principal only.
    await expect(overviewAccountRow(page, 'BPI Checking')).toContainText('₱18,185.00');
    await expect(overviewAccountRow(page, 'GCash')).toContainText('₱2,000.00');
    await expectLabeledAmount(page, /^Expenses$/, '₱815.00');
    await expectLabeledAmount(page, /^Income$/, '₱0.00');

    // Ledger shows the refund badge/positive inflow and atomic fee sublabel.
    await page.goto('/transactions');
    await expect(
      page.getByText('Refund', { exact: true }).filter({ visible: true }).first()
    ).toBeVisible();
    await expect(
      page.getByText('+₱400.00', { exact: true }).filter({ visible: true }).first()
    ).toBeVisible();
    await expect(
      page.getByText('+ ₱15.00 fee', { exact: true }).filter({ visible: true }).first()
    ).toBeVisible();
  });
}

// ============================================================
// Journey 2 — Explicit "Post Adjustment" in Reconcile
// ============================================================

for (const viewport of VIEWPORTS) {
  test(`Journey 2 (${viewport.name}): explicit Post Adjustment converges expected balance and is excluded from budgets`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await seedPhase3IndexedDB(page, {
      accounts: [{ id: 'acct-bank', name: 'BPI Checking', startingBalance: 10000 }],
      categories: [],
      transactions: [],
    });

    await page.goto('/accounts/detail/?id=acct-bank');
    const reconcileToggle = page.getByRole('button', { name: 'Reconcile', exact: true });
    await expect(reconcileToggle).toBeVisible();
    await reconcileToggle.click();

    const reconcile = page.locator('section[aria-label="Reconcile BPI Checking"]');
    await expect(reconcile).toBeVisible();

    const expectedCard = reconcile
      .getByText('Expected Balance', { exact: true })
      .locator('xpath=..');
    await expect(expectedCard).toContainText('₱10,000.00');

    const currentInput = reconcile.getByLabel('Current balance for BPI Checking');
    await currentInput.fill('9750');
    await expect(reconcile.getByText('Shortage', { exact: true })).toBeVisible();
    await expect(reconcile.getByText('-₱250.00').first()).toBeVisible();
    await expect(reconcile.getByTestId('btn-post-adjustment')).toBeVisible();

    // Explicit opt-in: request then confirm; snapshot alone never auto-posts.
    await reconcile.getByTestId('btn-post-adjustment').click();
    await expect(reconcile.getByTestId('btn-confirm-adjustment')).toBeVisible();
    await reconcile.getByTestId('btn-confirm-adjustment').click();

    await expect(reconcile.getByTestId('adjustment-status')).toContainText(
      'Reconciliation adjustment posted'
    );
    await expect(expectedCard).toContainText('₱9,750.00');
    const differenceCard = reconcile
      .getByText('Difference', { exact: true })
      .locator('xpath=..');
    await expect(differenceCard).toContainText('₱0.00');
    await expect(reconcile.getByTestId('btn-post-adjustment')).toHaveCount(0);

    // Passbook statement shows Adjustment badge and converged closing balance.
    const passbook = page.locator('section[aria-label="BPI Checking passbook statement"]');
    await expect(
      passbook.getByText('Adjustment', { exact: true }).filter({ visible: true }).first()
    ).toBeVisible();
    await expect(
      passbook.getByText('Closing Balance', { exact: true }).locator('xpath=..')
    ).toContainText('₱9,750.00');

    // Adjustment is excluded from monthly spending and income.
    await page.goto('/');
    await expectLabeledAmount(page, /^Expenses$/, '₱0.00');
    await expectLabeledAmount(page, /^Income$/, '₱0.00');
  });
}

// ============================================================
// Journey 3 — Category Rename Propagation & UUID-Safe Delete Guard
// ============================================================

test('Journey 3 (desktop): category rename propagates to transactions and budgets with delete guard', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await seedPhase3IndexedDB(page, {
    accounts: [{ id: 'acct-bank', name: 'BPI Checking', startingBalance: 10000 }],
    categories: [
      { id: 'cat-dining', name: 'Dining', type: 'expense' },
      { id: 'cat-transfer', name: 'Transfer', type: 'transaction' },
    ],
    transactions: [
      {
        amount: 1200,
        date: currentMonthDate(12),
        type: 'expense',
        category: 'Dining',
        fromAccount: 'acct-bank',
        toAccount: null,
        description: 'Team lunch',
      },
    ],
    budgetTargets: [
      {
        id: 'bt-dining-current',
        category: 'Dining',
        categoryId: 'cat-dining',
        month: currentMonthKey(),
        amount: 2000,
      },
    ],
  });

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Categories', exact: true })).toBeVisible();

  const diningRow = () =>
    page.locator('tr').filter({ hasText: 'Dining' }).filter({ visible: true }).first();

  await expect(diningRow()).toBeVisible();

  // Delete guard blocks category with linked transactions before confirmation.
  await diningRow().getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(
    page.getByRole('status').filter({ hasText: 'Cannot delete "Dining"' })
  ).toBeVisible();
  await expect(diningRow()).toBeVisible();

  // Rename Dining -> Eating Out and verify confirmation feedback.
  await diningRow().getByRole('button', { name: 'Edit', exact: true }).click();
  const categoryNameInput = page
    .getByLabel('Category name')
    .filter({ visible: true })
    .first();
  await expect(categoryNameInput).toBeVisible();
  await categoryNameInput.fill('Eating Out');
  await page
    .getByRole('button', { name: 'Save', exact: true })
    .filter({ visible: true })
    .click();

  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Renamed category and updated linked transactions & budgets.' })
  ).toBeVisible();
  await expect(
    page.locator('tr').filter({ hasText: 'Eating Out' }).filter({ visible: true }).first()
  ).toBeVisible();
  await expect(
    page.locator('tr').filter({ hasText: 'Dining' }).filter({ visible: true })
  ).toHaveCount(0);

  // Budget target keeps amount and UUID under the new display name.
  await expect
    .poll(async () => {
      const targets = await getStoredRecords<StoredBudgetTarget>(page, 'budgetTargets');
      const target = targets.find((row) => row.id === 'bt-dining-current') ?? targets[0];
      return target
        ? {
            category: target.category,
            categoryId: target.categoryId ?? null,
            amount: target.amount,
            month: target.month,
          }
        : null;
    })
    .toEqual({
      category: 'Eating Out',
      categoryId: 'cat-dining',
      amount: 2000,
      month: currentMonthKey(),
    });

  // Historical transaction displays the new category name, zero data loss.
  await page.goto('/transactions');
  const ledgerRow = page.locator('tbody tr').filter({ hasText: 'Team lunch' }).first();
  await expect(ledgerRow).toBeVisible();
  await expect(ledgerRow).toContainText('Eating Out');
  await expect(ledgerRow).not.toContainText('Dining');

  // Overview monthly budget row displays the new name with original spend/plan.
  await page.goto('/');
  const renamedBudgetBar = page.getByRole('progressbar', { name: 'Eating Out budget usage' });
  await expect(renamedBudgetBar).toBeVisible();
  const renamedBudgetRow = renamedBudgetBar.locator('xpath=..');
  await expect(renamedBudgetRow.getByTestId('budget-row-spent-planned')).toHaveText(
    '₱1,200.00 of ₱2,000.00'
  );
  await expect(renamedBudgetRow.getByTestId('budget-row-outcome')).toHaveText('₱800.00 left');
  await expect(page.getByRole('progressbar', { name: 'Dining budget usage' })).toHaveCount(0);
  await expectLabeledAmount(page, /^Expenses$/, '₱1,200.00');
});
