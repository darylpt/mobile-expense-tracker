// ============================================================
// E2E: Retention & Discoverability UX Pass (v0.37.0)
//
// Isolated synthetic IndexedDB data only. Covers getting-started
// checklist + QuickAdd setup guidance, aggregate budget pacing,
// budget bootstrap from last month's spending, month continuity,
// sticky QuickAdd persistence, Ledger Repeat, liability bill
// Review & Log, cash denomination default/opt-in, mobile reconcile
// sheet, and mobile/tablet polish.
// ============================================================

import { test, expect, type Page } from '@playwright/test';
import { seedIndexedDB, type SeedAccount, type SeedCategory, type SeedData } from './fixtures';

const DESKTOP = { width: 1280, height: 900 } as const;
const MOBILE = { width: 390, height: 844 } as const;

function isoToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function currentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function previousMonthDate(day: number): string {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, day);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function previousMonthKey(): string {
  return previousMonthDate(1).slice(0, 7);
}

function currentMonthDate(day: number): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(Math.min(day, 28)).padStart(2, '0')}`;
}

const ACCOUNTS: SeedAccount[] = [
  { id: 'acct-bank', name: 'Bank A With A Very Long Account Name For Wrapping Checks', startingBalance: 10000, accountClass: 'asset', accountType: 'bank' },
  { id: 'acct-cash', name: 'Cash', startingBalance: 2000, accountClass: 'asset', accountType: 'cash' },
];

const CATEGORIES: SeedCategory[] = [
  { id: 'cat-food', name: 'Food', type: 'expense' },
  { id: 'cat-util', name: 'Utilities', type: 'expense' },
  { id: 'cat-fun', name: 'Entertainment', type: 'expense' },
];

async function seedStore(page: Page, store: string, records: Record<string, unknown>[]): Promise<void> {
  await page.evaluate(
    async ({ storeName, rows }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('expense-tracker-db');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        for (const row of rows) tx.objectStore(storeName).put(row);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { storeName: store, rows: records },
  );
}

async function replaceAllSeed(page: Page, data: SeedData): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (seedData) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const storeNames = Array.from(db.objectStoreNames);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      for (const name of storeNames) tx.objectStore(name).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    const now = Date.now();
    const stores = ['accounts', 'categories', 'transactions'];
    if (seedData.budgetTargets?.length) stores.push('budgetTargets');
    if (seedData.transactionTemplates?.length) stores.push('transactionTemplates');
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      for (const a of seedData.accounts) {
        tx.objectStore('accounts').add({ ...a, archived: a.archived === true });
      }
      for (const c of seedData.categories) tx.objectStore('categories').add(c);
      for (const t of seedData.transactions) {
        tx.objectStore('transactions').add({
          ...t,
          id: t.id ?? 'seed-' + Math.random().toString(36).slice(2, 10),
          createdAt: t.createdAt ?? now,
          updatedAt: t.updatedAt ?? now,
        });
      }
      for (const t of seedData.budgetTargets ?? []) {
        tx.objectStore('budgetTargets').put({ categoryId: null, createdAt: now, updatedAt: now, ...t });
      }
      for (const tpl of seedData.transactionTemplates ?? []) {
        tx.objectStore('transactionTemplates').put({
          entryKind: 'standard',
          description: '',
          feeAmount: 0,
          feeCategory: null,
          feeCategoryId: null,
          categoryId: null,
          fromAccount: null,
          toAccount: null,
          schedule: null,
          createdAt: now,
          updatedAt: now,
          ...tpl,
        });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, data);
}

async function readStore<T>(page: Page, store: string): Promise<T[]> {
  return (await page.evaluate(async (storeName) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const rows = await new Promise<unknown[]>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows;
  }, store)) as T[];
}

async function openQuickAdd(page: Page) {
  const desktopAdd = page.locator('header').getByRole('button', { name: 'Add', exact: true });
  if (await desktopAdd.filter({ visible: true }).count()) {
    await desktopAdd.filter({ visible: true }).first().click();
  } else {
    await page.getByRole('button', { name: 'Quick Add', exact: true }).click();
  }
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('R1: empty Overview getting-started checklist, deep links, QuickAdd setup notice, and eligible CTA', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await seedIndexedDB(page, { accounts: [], categories: [], transactions: [] });
  await page.goto('/');
  const main = page.locator('main');
  await expect(main.getByText('No data yet').first()).toBeVisible();
  await expect(main.getByRole('link', { name: 'Open Settings' })).toHaveAttribute('href', /^\/settings\/?$/);
  const checklist = main.getByTestId('getting-started-checklist');
  await expect(checklist).toBeVisible();
  await expect(checklist.getByTestId('getting-started-status-account')).toContainText('To do');
  await expect(checklist.getByTestId('getting-started-status-categories')).toContainText('To do');
  await expect(checklist.getByRole('link', { name: 'Add an account' })).toHaveAttribute('href', /^\/settings\/?\?section=accounts$/);
  await expect(checklist.getByRole('link', { name: 'Add categories' })).toHaveAttribute('href', /^\/settings\/?\?section=categories$/);
  await expect(checklist.getByRole('link', { name: 'Import a spreadsheet' })).toHaveAttribute('href', /^\/settings\/?\?section=data$/);
  await expect(checklist.getByTestId('getting-started-primary-cta')).toHaveCount(0);

  const dialog = await openQuickAdd(page);
  const notice = dialog.getByTestId('quick-add-setup-notice');
  await expect(notice).toBeVisible();
  await expect(notice.getByRole('link', { name: 'Add an account in Settings' })).toHaveAttribute('href', /^\/settings\/?\?section=accounts$/);
  await expect(notice.getByRole('link', { name: 'Add categories in Settings' })).toHaveAttribute('href', /^\/settings\/?\?section=categories$/);
  await dialog.getByLabel('Amount', { exact: true }).fill('10');
  await dialog.getByRole('button', { name: 'Save Outflow' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Add one in Settings');
  await page.keyboard.press('Escape');

  // Prerequisites satisfied -> Done steps and primary CTA opening QuickAdd.
  await seedIndexedDB(page, {
    accounts: [ACCOUNTS[1]],
    categories: [CATEGORIES[0]],
    transactions: [],
  });
  await page.goto('/');
  const readyChecklist = page.locator('main').getByTestId('getting-started-checklist');
  await expect(readyChecklist.getByTestId('getting-started-status-account')).toContainText('Done');
  await expect(readyChecklist.getByTestId('getting-started-status-categories')).toContainText('Done');
  await readyChecklist.getByTestId('getting-started-primary-cta').click();
  await expect(page.getByRole('dialog', { name: 'Quick Add Transaction' })).toBeVisible();
});

test('R2: aggregate current-month pacing line, hideAmounts masking, and exception omission', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  const monthKey = currentMonthKey();
  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    transactions: [
      {
        amount: 100,
        date: currentMonthDate(1),
        type: 'expense',
        category: 'Food',
        categoryId: 'cat-food',
        fromAccount: 'acct-cash',
        toAccount: null,
      },
    ],
    budgetTargets: [
      { id: 'bt-food', category: 'Food', categoryId: 'cat-food', month: monthKey, amount: 500 },
    ],
  });
  await page.goto('/');
  const pacing = page.getByTestId('budget-pacing-line');
  await expect(pacing).toBeVisible();
  await expect(pacing).toContainText('≈ ₱');
  await expect(pacing).toContainText('/day left for');
  await expect(page.getByTestId('budget-summary-net-label')).toHaveText('Left');
  await expect(page.getByTestId('budget-summary-net-value')).toHaveClass(/text-semantic-positive/);

  await page.getByRole('button', { name: 'Toggle hide amounts' }).click();
  await expect(pacing).toContainText('≈ ****/day left for');
  await expect(pacing).not.toContainText('₱');

  // Previous month omits the line.
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.getByTestId('budget-pacing-line')).toHaveCount(0);

  // Unbudgeted exception omits the line.
  await replaceAllSeed(page, {
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    transactions: [
      {
        amount: 100,
        date: currentMonthDate(1),
        type: 'expense',
        category: 'Food',
        categoryId: 'cat-food',
        fromAccount: 'acct-cash',
        toAccount: null,
      },
      {
        amount: 40,
        date: currentMonthDate(1),
        type: 'expense',
        category: 'Entertainment',
        categoryId: 'cat-fun',
        fromAccount: 'acct-cash',
        toAccount: null,
      },
    ],
    budgetTargets: [
      { id: 'bt-food', category: 'Food', categoryId: 'cat-food', month: monthKey, amount: 500 },
    ],
  });
  await page.goto('/');
  await expect(page.getByTestId('budget-summary-net-label')).toHaveText('Left');
  await expect(page.getByTestId('budget-pacing-line')).toHaveCount(0);
});

test('R3: budgetless prompt and Use last month spending draft-only bootstrap', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  const monthKey = currentMonthKey();
  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    transactions: [
      {
        amount: 900,
        date: previousMonthDate(3),
        type: 'expense',
        category: 'Food',
        categoryId: 'cat-food',
        fromAccount: 'acct-cash',
        toAccount: null,
      },
      {
        amount: 300,
        date: previousMonthDate(4),
        type: 'expense',
        category: 'Utilities',
        categoryId: 'cat-util',
        fromAccount: 'acct-cash',
        toAccount: null,
      },
    ],
    budgetTargets: [
      { id: 'bt-prev', category: 'Food', categoryId: 'cat-food', month: previousMonthKey(), amount: 800 },
    ],
  });
  await page.goto('/');
  const prompt = page.getByTestId('budget-budgetless-prompt');
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText('Copy last month');
  await expect(prompt).toContainText('Use last month');
  await prompt.getByTestId('budget-budgetless-setup').click();

  const editor = page.getByTestId('budget-editor');
  await expect(editor).toBeVisible();
  await editor.getByRole('button', { name: "Use last month's spending" }).click();
  await expect(editor.getByLabel('Food budget target')).toHaveValue('900');
  await expect(editor.getByLabel('Utilities budget target')).toHaveValue('300');
  await expect(editor.getByTestId('budget-editor-change-summary')).toContainText('2 changes');
  expect(await readStore(page, 'budgetTargets')).toHaveLength(1);

  await editor.getByRole('button', { name: 'Save Budgets' }).click();
  await expect(page.getByTestId('budget-save-status')).toContainText('Saved 2 budget targets');
  const targets = await readStore<{ category: string; month: string | null; amount: number }>(
    page,
    'budgetTargets',
  );
  expect(targets.some((t) => t.category === 'Food' && t.month === monthKey && t.amount === 900)).toBe(true);
  expect(targets.some((t) => t.category === 'Utilities' && t.month === monthKey && t.amount === 300)).toBe(true);
});

test('R4: This month resets on Overview, Plan, and mobile Ledger month controls', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    transactions: [
      {
        amount: 100,
        date: previousMonthDate(2),
        type: 'expense',
        category: 'Food',
        categoryId: 'cat-food',
        fromAccount: 'acct-cash',
        toAccount: null,
      },
    ],
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Previous month' }).click();
  const hero = page.getByRole('region', { name: 'Monthly overview' });
  await hero.getByRole('button', { name: 'This month' }).click();
  const now = new Date();
  const currentLabel = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  await expect(hero.getByRole('heading', { name: currentLabel })).toBeVisible();

  await page.goto('/plan?tab=budgets');
  await page.getByRole('button', { name: 'Previous month' }).click();
  const planMain = page.locator('main');
  await planMain.getByRole('button', { name: 'This month' }).click();
  await expect(planMain.getByRole('heading', { name: currentLabel })).toBeVisible();

  await page.setViewportSize(MOBILE);
  await page.goto('/transactions');
  const controls = page.getByTestId('ledger-mobile-month-controls');
  await expect(controls).toBeVisible();
  await controls.getByRole('button', { name: 'Previous month' }).click();
  await controls.getByRole('button', { name: 'This month' }).click();
  await expect(page).toHaveURL(new RegExp(`month=${currentMonthKey()}`));
  await expect(controls.getByRole('button', { name: 'All time' })).toBeVisible();
});

test('R5: sticky QuickAdd defaults persist per scope without sensitive fields', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    transactions: [],
  });
  await page.goto('/');
  let dialog = await openQuickAdd(page);
  await dialog.getByRole('group', { name: 'From Account' }).getByRole('button', { name: ACCOUNTS[0].name }).click();
  await dialog.getByRole('group', { name: 'Category' }).getByRole('button', { name: 'Food' }).click();
  await dialog.getByLabel('Amount', { exact: true }).fill('77');
  await dialog.getByLabel('Note').fill('Secret lunch note');
  await dialog.getByRole('button', { name: 'Save Outflow' }).click();
  await expect(dialog).toBeHidden();
  const stored = await page.evaluate(() => localStorage.getItem('expense_tracker_quick_add_defaults_v1'));
  expect(stored).toBeTruthy();
  expect(stored).not.toContain('77');
  expect(stored).not.toContain('Secret lunch note');
  expect(stored).not.toContain(isoToday());

  await page.reload();
  dialog = await openQuickAdd(page);
  await expect(
    dialog.getByRole('group', { name: 'From Account' }).getByRole('button', { name: ACCOUNTS[0].name }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    dialog.getByRole('group', { name: 'Category' }).getByRole('button', { name: 'Food' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByLabel('Amount', { exact: true })).toHaveValue('');
  await expect(dialog.getByLabel('Note')).toHaveValue('');
});

test('R6: Ledger Repeat prefills QuickAdd with today date and writes nothing until Save', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    transactions: [
      {
        amount: 125,
        date: currentMonthDate(2),
        type: 'expense',
        category: 'Food',
        categoryId: 'cat-food',
        fromAccount: 'acct-cash',
        toAccount: null,
        description: 'Coffee run',
      },
    ],
  });
  await page.goto('/transactions');
  const row = page.locator('tbody tr').filter({ hasText: 'Coffee run' }).first();
  await row.getByRole('button', { name: 'Repeat transaction' }).click();
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Amount', { exact: true })).toHaveValue('125');
  await expect(dialog.getByLabel('Note')).toHaveValue('Coffee run');
  await expect(dialog.getByLabel('Date')).toHaveValue(isoToday());
  await expect(
    dialog.getByRole('group', { name: 'From Account' }).getByRole('button', { name: 'Cash' }),
  ).toHaveAttribute('aria-pressed', 'true');
  expect(await readStore(page, 'transactions')).toHaveLength(1);
});

test('R7: liability bill Review & Log shows neutral source guidance from Overview and Plan bills', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  const dueDay = Math.min(28, new Date().getDate());
  const card: SeedAccount = {
    id: 'acct-card',
    name: 'BPI Visa',
    startingBalance: -1500,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    creditLimit: 20000,
    paymentDueDay: dueDay,
  };
  await seedIndexedDB(page, {
    accounts: [card, ACCOUNTS[1]],
    categories: CATEGORIES,
    transactions: [],
  });
  const now = Date.now();
  await seedStore(page, 'installmentBills', [
    {
      id: 'bill-1',
      accountId: 'acct-card',
      billingDay: dueDay,
      purchaseDate: '2026-01-10',
      product: 'Phone',
      totalAmount: 12000,
      paidTerms: 1,
      totalTerms: 12,
      monthlyBill: 1000,
      sharedSplitRatio: 1,
      active: true,
      notes: null,
      createdAt: now,
      updatedAt: now,
    },
  ]);
  await page.goto('/');
  await page.locator('[data-testid^="btn-review-due-"]').first().click();
  let dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog.getByRole('group', { name: 'To Account' }).getByRole('button', { name: 'BPI Visa' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByTestId('quick-add-guidance')).toHaveText('Choose a source account to continue.');
  await expect(dialog.getByText(/archived or unavailable/)).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.goto('/plan?tab=bills');
  await page.getByTestId('btn-review-due-account-acct-card').click();
  dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog.getByRole('group', { name: 'To Account' }).getByRole('button', { name: 'BPI Visa' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByTestId('quick-add-guidance')).toHaveText('Choose a source account to continue.');
  await expect(dialog.getByText(/archived or unavailable/)).toHaveCount(0);
});

test('R8: cash defaults to plain total, denominations are opt-in full-width with coherent carry/save, and multi-cash accounts get independent scoped toggles', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await seedIndexedDB(page, {
    accounts: [ACCOUNTS[1], ACCOUNTS[0]],
    categories: CATEGORIES,
    transactions: [],
  });
  await page.goto('/available-balance');
  const cashRow = page.locator('table tbody tr').filter({ hasText: 'Cash' }).first();
  const cashInput = cashRow.getByLabel('Current balance for Cash');
  await expect(cashInput).toBeVisible();
  await treatPlainTotal(page, cashInput, '1234');
  await expect.poll(async () => (await readStore<{ accountId: string; value: number }>(page, 'balanceSnapshots')).find((s) => s.accountId === 'acct-cash')?.value).toBe(1234);

  await cashRow.getByRole('button', { name: 'Use denominations' }).click();
  const region = page.locator('[data-testid="cash-denomination-region-acct-cash"]').filter({ visible: true }).first();
  await expect(region).toBeVisible();
  await expect(region.getByTestId('cash-denomination-fallback-note')).toBeVisible();
  await expect(region).toContainText('₱1,234.00');
  await expect(region).not.toContainText('Total₱0.00');
  await region.getByLabel('₱100', { exact: true }).fill('5');
  await expect(region).toContainText('₱500.00');
  const saveBreakdown = region.getByRole('button', { name: 'Save Breakdown' });
  await expect(saveBreakdown).toBeEnabled();
  await saveBreakdown.click();
  await expect.poll(async () => (await readStore<{ accountId: string; value: number }>(page, 'balanceSnapshots')).find((s) => s.accountId === 'acct-cash')?.value).toBe(500);

  // Plain edit after a breakdown supersedes the old snapshot; toggling back or
  // reloading must not resurrect the stale ₱500 breakdown.
  await cashRow.getByRole('button', { name: 'Enter total instead' }).click();
  await treatPlainTotal(page, cashInput, '1234');
  await expect.poll(async () => (await readStore<{ date: string }>(page, 'cashDenominations')).length).toBe(0);
  await cashRow.getByRole('button', { name: 'Use denominations' }).click();
  const resumed = page.locator('[data-testid="cash-denomination-region-acct-cash"]').filter({ visible: true }).first();
  await expect(resumed.getByTestId('cash-denomination-fallback-note')).toBeVisible();
  await expect(resumed).toContainText('₱1,234.00');
  await expect(resumed.getByLabel('₱100', { exact: true })).toHaveValue('0');
  await page.reload();
  await expect(page.locator('[data-testid^="cash-denomination-region-"]')).toHaveCount(0);
  const reloadedRow = page.locator('table tbody tr').filter({ hasText: 'Cash' }).first();
  await expect(reloadedRow.getByLabel('Current balance for Cash')).toHaveValue('1234');
  await expect.poll(async () => (await readStore<{ accountId: string; value: number }>(page, 'balanceSnapshots')).find((s) => s.accountId === 'acct-cash')?.value).toBe(1234);

  // Multi-cash note (historical guard retired in v0.38.0): a second active
  // cash account gets its own scoped denomination toggle; cash scope specs in
  // e2e/cash-account-scope.spec.ts cover independent breakdowns in depth.
  await replaceAllSeed(page, {
    accounts: [
      ACCOUNTS[1],
      { id: 'acct-cash-2', name: 'Petty Cash', startingBalance: 300, accountClass: 'asset', accountType: 'cash' },
    ],
    categories: CATEGORIES,
    transactions: [],
  });
  await page.goto('/available-balance');
  await expect(
    page.getByRole('button', { name: 'Use denominations' }).filter({ visible: true }),
  ).toHaveCount(2);
  await expect(page.getByLabel('Current balance for Cash').filter({ visible: true }).first()).toBeVisible();

  // Mobile layout keeps the picker full-width and overflow-free.
  await page.setViewportSize({ width: 320, height: 640 });
  await replaceAllSeed(page, {
    accounts: [ACCOUNTS[1]],
    categories: CATEGORIES,
    transactions: [],
  });
  await page.goto('/available-balance');
  await page.getByRole('button', { name: 'Use denominations' }).filter({ visible: true }).first().click();
  const mobileRegion = page.locator('[data-testid="cash-denomination-region-acct-cash"]').filter({ visible: true }).first();
  await expect(mobileRegion).toBeVisible();
  const overflow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client + 1);
});

async function treatPlainTotal(page: Page, input: ReturnType<Page['getByLabel']>, value: string) {
  await input.fill(value);
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
}

test('R9: mobile reconcile selection opens sheet with visible form and Escape restores row focus; desktop stays side-by-side', async ({
  page,
}) => {
  await page.setViewportSize(MOBILE);
  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    transactions: [],
  });
  await page.goto('/accounts?tab=reconcile');
  const rowButton = page.getByTestId('reconcile-row-acct-bank');
  await rowButton.click();
  const dialog = page.getByRole('dialog', { name: /Reconcile Bank A/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Current balance for Bank A With A Very Long Account Name For Wrapping Checks')).toBeVisible();
  await expect(page.getByTestId('reconcile-mobile-backdrop')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(rowButton).toBeFocused();

  await page.setViewportSize(DESKTOP);
  await page.goto('/accounts?tab=reconcile');
  await expect(page.getByRole('region', { name: 'Reconcile Bank A With A Very Long Account Name For Wrapping Checks' })).toBeVisible();
  await expect(page.getByTestId('reconcile-mobile-backdrop')).toHaveCount(0);
});

test('R10: wrap identities, templates desktop action row, installment touch targets, payout cycle rail, broken template indicator, compact bills summary', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  const now = Date.now();
  await seedIndexedDB(page, {
    accounts: [
      ...ACCOUNTS,
      { id: 'acct-card', name: 'BPI Credit Card With A Long Name', startingBalance: -5000, accountClass: 'liability', accountType: 'credit_card', includeInSpendableTotal: false, paymentDueDay: 15 },
      { id: 'acct-old', name: 'Old Archived Account', startingBalance: 0, archived: true },
    ],
    categories: [
      ...CATEGORIES,
      { id: 'cat-long', name: 'Long Category Name That Should Wrap Instead Of Being Truncated', type: 'expense' },
    ],
    transactions: [],
    transactionTemplates: [
      {
        id: 'tpl-long',
        name: 'Long Template Name For Action Column Checks',
        type: 'expense',
        category: 'Food',
        categoryId: 'cat-food',
        amount: 250,
        fromAccount: 'acct-cash',
        toAccount: null,
        schedule: { cadence: 'monthly', dayOfMonth: 1, anchorDate: '2026-01-01', active: true },
      },
      {
        id: 'tpl-broken',
        name: 'Broken Template',
        type: 'expense',
        category: 'Food',
        categoryId: 'cat-food',
        amount: 100,
        fromAccount: 'acct-old',
        toAccount: null,
      },
    ],
  });
  await seedStore(page, 'installmentBills', [
    {
      id: 'bill-long',
      accountId: 'acct-card',
      billingDay: 15,
      purchaseDate: '2026-01-10',
      product: 'Phone',
      totalAmount: 12000,
      paidTerms: 1,
      totalTerms: 12,
      monthlyBill: 1000,
      sharedSplitRatio: 1,
      active: true,
      notes: null,
      createdAt: now,
      updatedAt: now,
    },
  ]);
  await seedStore(page, 'payoutPlans', [
    { id: 'plan-1', payoutDate: currentMonthDate(15), label: 'First Cycle', incomeSources: [], allocations: [], savingsSplits: [], notes: null, createdAt: now, updatedAt: now },
    { id: 'plan-2', payoutDate: currentMonthDate(20), label: 'Second Cycle', incomeSources: [], allocations: [], savingsSplits: [], notes: null, createdAt: now, updatedAt: now },
  ]);

  // Templates desktop: action buttons stay on a single line.
  await page.goto('/settings?section=templates');
  const templateRow = page.getByTestId('template-row-tpl-long');
  await expect(templateRow).toBeVisible();
  const templatesSection = page.getByTestId('templates-section');
  const tableLayout = await templatesSection.locator('table').evaluate((table) => {
    const wrapper = table.parentElement as HTMLElement;
    const section = table.closest('[data-testid="templates-section"]') as HTMLElement;
    const sectionBox = section.getBoundingClientRect();
    const actionButtons = Array.from(
      table.querySelectorAll('tbody td:last-child button'),
    ).map((button) => {
      const rect = button.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
      };
    });
    return {
      scrollWidth: wrapper.scrollWidth,
      clientWidth: wrapper.clientWidth,
      sectionLeft: sectionBox.left,
      sectionRight: sectionBox.right,
      sectionTop: sectionBox.top,
      sectionBottom: sectionBox.bottom,
      actionButtons,
    };
  });
  expect(tableLayout.scrollWidth).toBeLessThanOrEqual(tableLayout.clientWidth + 1);
  expect(tableLayout.actionButtons.length).toBeGreaterThanOrEqual(6);
  for (const box of tableLayout.actionButtons) {
    expect(box.left).toBeGreaterThanOrEqual(tableLayout.sectionLeft - 1);
    expect(box.right).toBeLessThanOrEqual(tableLayout.sectionRight + 1);
    expect(box.top).toBeGreaterThanOrEqual(tableLayout.sectionTop - 1);
    expect(box.bottom).toBeLessThanOrEqual(tableLayout.sectionBottom + 1);
  }
  const actionBoxes = await Promise.all([
    templateRow.getByRole('button', { name: 'Use in Quick Add' }).boundingBox(),
    templateRow.getByRole('button', { name: 'Edit', exact: true }).boundingBox(),
    templateRow.getByRole('button', { name: 'Delete', exact: true }).boundingBox(),
  ]);
  expect(actionBoxes.every(Boolean)).toBe(true);
  expect(Math.abs((actionBoxes[0]?.y ?? 0) - (actionBoxes[1]?.y ?? 0))).toBeLessThan(4);
  expect(Math.abs((actionBoxes[1]?.y ?? 0) - (actionBoxes[2]?.y ?? 0))).toBeLessThan(4);

  // Broken template chip marks warning accessibly in QuickAdd.
  await page.goto('/');
  const dialog = await openQuickAdd(page);
  await expect(dialog.getByTestId('template-chip-warning-tpl-broken')).toBeVisible();
  await expect(dialog.getByTestId('template-chip-tpl-broken')).toHaveAttribute('aria-label', /Needs template update/);
  await page.keyboard.press('Escape');

  // Mobile settings long identity wraps without horizontal overflow.
  await page.setViewportSize(MOBILE);
  await page.goto('/settings?section=accounts');
  const longName = page.getByText(ACCOUNTS[0].name).filter({ visible: true }).first();
  await expect(longName).toBeVisible();
  expect(await longName.evaluate((el) => el.className)).not.toContain('truncate');
  await page.goto('/settings?section=categories');
  const longCat = page.getByText('Long Category Name That Should Wrap Instead Of Being Truncated').filter({ visible: true }).first();
  await expect(longCat).toBeVisible();
  expect(await longCat.evaluate((el) => el.className)).not.toContain('truncate');

  // Mobile installment bill action targets >=44px.
  await page.goto('/plan?tab=bills');
  for (const testId of [
    'btn-mark-term-paid-bill-long',
    'btn-toggle-active-bill-long',
    'btn-edit-bill-bill-long',
    'btn-delete-bill-bill-long',
  ]) {
    const box = await page.getByTestId(testId).filter({ visible: true }).first().boundingBox();
    expect(box).toBeTruthy();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const summaryBox = await page.getByTestId('installment-bills-summary').boundingBox();
  expect(summaryBox?.height ?? 999).toBeLessThan(190);

  // Payout mobile cycle rail shows all cycles without clipping/overflow.
  await page.goto('/plan?tab=payout');
  const rail = page.getByTestId('payout-mobile-cycle-rail');
  await expect(rail).toBeVisible();
  for (const id of ['plan-1', 'plan-2']) {
    const chip = page.getByTestId(`payout-chip-${id}`);
    await expect(chip).toBeVisible();
    const box = await chip.boundingBox();
    expect(box).toBeTruthy();
    expect((box?.x ?? 0) >= 0).toBe(true);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(MOBILE.width + 1);
  }
  const overflow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client + 1);
});
