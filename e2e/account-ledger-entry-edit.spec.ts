import { test, expect, type Page } from '@playwright/test';
import { seedIndexedDB, type SeedData } from './fixtures';

const ACCOUNTS = {
  bank: 'acct-bank',
  gcash: 'acct-gcash',
  cash: 'acct-cash',
  old: 'acct-old',
} as const;

const CATEGORIES = {
  food: 'cat-food',
  transport: 'cat-transport',
  salary: 'cat-salary',
  transfer: 'cat-transfer',
} as const;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function monthDate(offsetMonths: number, day: number): string {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth() + offsetMonths, day);
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}`;
}

function currentMonthDate(day: number): string {
  return monthDate(0, day);
}

function previousMonthDate(day: number): string {
  return monthDate(-1, day);
}

const CATEGORY_SEED: SeedData['categories'] = [
  { id: CATEGORIES.food, name: 'Food', type: 'expense' },
  { id: CATEGORIES.transport, name: 'Transport', type: 'expense' },
  { id: CATEGORIES.salary, name: 'Salary', type: 'income' },
  { id: CATEGORIES.transfer, name: 'Transfer', type: 'transaction' },
];

function baseSeed(overrides: Partial<SeedData> = {}): SeedData {
  return {
    accounts: [
      { id: ACCOUNTS.bank, name: 'BPI Checking', startingBalance: 10000 },
      { id: ACCOUNTS.gcash, name: 'GCash', startingBalance: 2000 },
      { id: ACCOUNTS.cash, name: 'Cash Wallet', startingBalance: 1000 },
      { id: ACCOUNTS.old, name: 'Old GoTyme', startingBalance: 500, archived: true },
    ],
    categories: CATEGORY_SEED,
    transactions: [
      {
        id: 'tx-seed-lunch',
        amount: 500,
        date: currentMonthDate(5),
        type: 'expense',
        category: 'Food',
        categoryId: CATEGORIES.food,
        fromAccount: ACCOUNTS.bank,
        toAccount: null,
        description: 'Seed Lunch',
      },
    ],
    ...overrides,
  };
}

async function openGlobalQuickAdd(page: Page) {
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

async function assertNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    docClient: document.documentElement.clientWidth,
    bodyScroll: document.body.scrollWidth,
    bodyClient: document.body.clientWidth,
  }));
  expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);
  expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.bodyClient + 1);
}

async function expandPassbookRow(page: Page, headline: string): Promise<void> {
  const desktopToggle = page.getByRole('button', {
    name: `Toggle details for ${headline}`,
    exact: true,
  });
  const mobileToggle = page
    .locator('[data-testid^="passbook-mobile-toggle-"]')
    .filter({ hasText: headline });
  const toggle = (await desktopToggle.filter({ visible: true }).first().isVisible())
    ? desktopToggle.filter({ visible: true }).first()
    : mobileToggle.filter({ visible: true }).first();
  if (!(await toggle.isVisible())) return;
  const expanded = await toggle.getAttribute('aria-expanded');
  if (expanded !== 'true') {
    await toggle.click();
  }
}

test.describe('Account-scoped entry and account passbook editing', () => {
  test('account hub and detail Outflow/Inflow both target the selected account and update balances without reload', async ({
    page,
  }) => {
    await seedIndexedDB(page, baseSeed());
    await page.goto('/accounts');
    await expect(page.getByRole('heading', { name: 'BPI Checking', exact: true })).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as Record<string, string>).__spaMarker = 'hub-entry';
    });

    const bankCard = page
      .locator('article')
      .filter({ has: page.getByRole('heading', { name: 'BPI Checking', exact: true }) })
      .first();
    await expect(bankCard.getByText('₱9,500.00').first()).toBeVisible();

    // Hub Outflow shortcut opens account-scoped Quick Add with no locked chip rail.
    await bankCard.getByRole('button', { name: '+ Add', exact: true }).click();
    let dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('quick-add-account-context-label')).toHaveText(
      'From BPI Checking',
    );
    await expect(dialog.getByRole('group', { name: 'From Account' })).toHaveCount(0);
    await expect(dialog.getByRole('group', { name: 'To Account' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'BPI Checking', exact: true })).toHaveCount(0);
    await dialog
      .getByRole('group', { name: 'Category' })
      .getByRole('button', { name: 'Food', exact: true })
      .click();
    await dialog.getByLabel('Amount').fill('300');
    await dialog.getByLabel('Note').fill('Hub outflow');
    await dialog.getByRole('button', { name: 'Save Expense' }).click();
    await expect(dialog).toBeHidden();
    await expect(bankCard.getByText('₱9,200.00').first()).toBeVisible();

    // Hub Inflow shortcut keeps the same locked account on the destination side.
    await bankCard.getByRole('button', { name: '+ Add', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole('group', { name: 'Transaction type' })
      .getByRole('button', { name: 'Income' })
      .click();
    await expect(dialog.getByTestId('quick-add-account-context-label')).toHaveText(
      'To BPI Checking',
    );
    await dialog
      .getByRole('group', { name: 'Category' })
      .getByRole('button', { name: 'Salary', exact: true })
      .click();
    await dialog.getByLabel('Amount').fill('100');
    await dialog.getByLabel('Note').fill('Hub inflow');
    await dialog.getByRole('button', { name: 'Save Income' }).click();
    await expect(dialog).toBeHidden();
    await expect(bankCard.getByText('₱9,300.00').first()).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as Record<string, string>).__spaMarker)).toBe(
      'hub-entry',
    );

    // Client-side navigation to detail preserves the SPA session and balance.
    await bankCard.getByRole('link', { name: 'Statement', exact: true }).click();
    await expect(page).toHaveURL(/\/accounts\/detail\/\?id=acct-bank/);
    await expect(page.getByRole('heading', { name: 'BPI Checking', exact: true })).toBeVisible();
    await expect(page.getByText('₱9,300.00').first()).toBeVisible();

    // Detail Outflow targets BPI Checking and updates ending/running balances in-session.
    // Sticky type from the prior hub Inflow opens as Inflow; switch to Outflow explicitly.
    await page.getByRole('button', { name: 'Add Entry', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('quick-add-account-context-label')).toHaveText(
      'To BPI Checking',
    );
    await dialog
      .getByRole('group', { name: 'Transaction type' })
      .getByRole('button', { name: 'Expense' })
      .click();
    await expect(dialog.getByTestId('quick-add-account-context-label')).toHaveText(
      'From BPI Checking',
    );
    await dialog
      .getByRole('group', { name: 'Category' })
      .getByRole('button', { name: 'Food', exact: true })
      .click();
    await dialog.getByLabel('Amount').fill('50');
    await dialog.getByLabel('Note').fill('Detail outflow');
    await dialog.getByRole('button', { name: 'Save Expense' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('₱9,250.00').first()).toBeVisible();
    await expect(page.getByText('Detail outflow').filter({ visible: true }).first()).toBeVisible();

    // Detail Inflow targets BPI Checking on the destination side.
    await page.getByRole('button', { name: 'Add Entry', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole('group', { name: 'Transaction type' })
      .getByRole('button', { name: 'Income' })
      .click();
    await expect(dialog.getByTestId('quick-add-account-context-label')).toHaveText(
      'To BPI Checking',
    );
    await dialog
      .getByRole('group', { name: 'Category' })
      .getByRole('button', { name: 'Salary', exact: true })
      .click();
    await dialog.getByLabel('Amount').fill('25');
    await dialog.getByLabel('Note').fill('Detail inflow');
    await dialog.getByRole('button', { name: 'Save Income' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('₱9,275.00').first()).toBeVisible();
    await expect(page.getByText('Detail inflow').filter({ visible: true }).first()).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as Record<string, string>).__spaMarker)).toBe(
      'hub-entry',
    );
  });

  test('global Add still shows both editable account chip rails and templates', async ({
    page,
  }) => {
    await seedIndexedDB(
      page,
      baseSeed({
        transactionTemplates: [
          {
            id: 'tpl-lunch',
            name: 'Lunch Template',
            type: 'expense',
            entryKind: 'standard',
            amount: 120,
            category: 'Food',
            categoryId: CATEGORIES.food,
            fromAccount: ACCOUNTS.bank,
            toAccount: null,
            description: 'Default lunch',
            feeAmount: 0,
            feeCategory: null,
            feeCategoryId: null,
            schedule: null,
            sortOrder: 0,
          },
        ],
      }),
    );
    await page.goto('/accounts');
    const dialog = await openGlobalQuickAdd(page);

    await expect(dialog.getByTestId('quick-add-account-context')).toHaveCount(0);
    await expect(dialog.getByTestId('quick-add-templates-strip')).toBeVisible();
    await expect(dialog.getByTestId('btn-open-save-template')).toBeVisible();
    await expect(dialog.getByRole('group', { name: 'From Account' })).toBeVisible();
    await dialog
      .getByRole('group', { name: 'Transaction type' })
      .getByRole('button', { name: 'Transfer' })
      .click();
    await expect(dialog.getByRole('group', { name: 'From Account' })).toBeVisible();
    await expect(dialog.getByRole('group', { name: 'To Account' })).toBeVisible();
    await expect(dialog.getByTestId('quick-add-transfer-direction')).toHaveCount(0);
  });

  test('account-context Transfer supports out/in direction, counterparty selection, and rejects self-transfer', async ({
    page,
  }) => {
    await seedIndexedDB(page, baseSeed());
    await page.goto(`/accounts/detail/?id=${ACCOUNTS.bank}`);
    await expect(page.getByRole('heading', { name: 'BPI Checking', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Add Entry', exact: true }).click();
    let dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole('group', { name: 'Transaction type' })
      .getByRole('button', { name: 'Transfer' })
      .click();
    await expect(dialog.getByTestId('quick-add-account-context-label')).toHaveText(
      'From BPI Checking',
    );
    await expect(dialog.getByRole('button', { name: 'Out of BPI Checking' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(dialog.getByRole('button', { name: 'Into BPI Checking' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    const toGroup = dialog.getByRole('group', { name: 'To Account' });
    await expect(toGroup).toBeVisible();
    await expect(toGroup.getByRole('button', { name: 'BPI Checking', exact: true })).toHaveCount(0);
    await expect(toGroup.getByRole('button', { name: /Old GoTyme/ })).toHaveCount(0);

    // Self-transfer guard: no counterparty means validation blocks submit.
    await dialog.getByLabel('Amount').fill('100');
    await dialog.getByRole('button', { name: 'Save Transfer' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'Please select both From Account and To Account.',
    );

    await toGroup.getByRole('button', { name: 'GCash', exact: true }).click();
    await dialog.getByLabel('Note').fill('Transfer out entry');
    await dialog.getByRole('button', { name: 'Save Transfer' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('₱9,400.00').first()).toBeVisible();
    await expect(
      page.getByText('Transfer out entry').filter({ visible: true }).first(),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Add Entry', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('quick-add-account-context-label')).toHaveText(
      'From BPI Checking',
    );
    await expect(dialog.getByRole('button', { name: 'Out of BPI Checking' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await dialog.getByRole('button', { name: 'Into BPI Checking' }).click();
    await expect(dialog.getByTestId('quick-add-account-context-label')).toHaveText(
      'Into BPI Checking',
    );
    await expect(dialog.getByRole('button', { name: 'Into BPI Checking' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const fromGroup = dialog.getByRole('group', { name: 'From Account' });
    await expect(fromGroup).toBeVisible();
    await expect(
      fromGroup.getByRole('button', { name: 'GCash', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(fromGroup.getByRole('button', { name: 'BPI Checking', exact: true })).toHaveCount(
      0,
    );
    await expect(fromGroup.getByRole('button', { name: /Old GoTyme/ })).toHaveCount(0);
    await dialog.getByLabel('Amount').fill('40');
    await dialog.getByLabel('Note').fill('Transfer in entry');
    await dialog.getByRole('button', { name: 'Save Transfer' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('₱9,440.00').first()).toBeVisible();
    await expect(
      page.getByText('Transfer in entry').filter({ visible: true }).first(),
    ).toBeVisible();
  });

  test('passbook expand -> Edit saves amount/date/description/category, refreshes in-session, reopens, and persists on reload', async ({
    page,
  }) => {
    await seedIndexedDB(page, baseSeed());
    await page.goto(`/accounts/detail/?id=${ACCOUNTS.bank}`);
    await expect(page.getByRole('heading', { name: 'BPI Checking', exact: true })).toBeVisible();
    await expect(page.getByText('₱9,500.00').first()).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as Record<string, string>).__spaMarker = 'passbook-edit';
    });

    await expandPassbookRow(page, 'Seed Lunch');
    const editButton = page.getByRole('button', { name: 'Edit', exact: true }).filter({
      visible: true,
    }).first();
    await expect(editButton).toBeVisible();

    // Focus restore on Escape from the shared edit modal.
    await editButton.click();
    let dialog = page.getByRole('dialog', { name: 'Edit Transaction' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(editButton).toBeFocused();

    await editButton.click();
    dialog = page.getByRole('dialog', { name: 'Edit Transaction' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Amount').fill('750');
    await dialog.getByLabel('Date').fill(currentMonthDate(12));
    await dialog.getByLabel('Description (optional)').fill('Edited groceries');
    await dialog.getByLabel('Category').selectOption('Transport');
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).toBeHidden();

    // Same SPA session: row, running balance, and ending balance update without reload.
    await expect(
      page.getByText('Edited groceries').filter({ visible: true }).first(),
    ).toBeVisible();
    await expect(page.getByText('Transport').filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText(/750\.00/).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText('₱9,250.00').first()).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as Record<string, string>).__spaMarker)).toBe(
      'passbook-edit',
    );

    // Reopen the edit modal and confirm all persisted values.
    await expandPassbookRow(page, 'Edited groceries');
    const reopenedEdit = page
      .getByRole('button', { name: 'Edit', exact: true })
      .filter({ visible: true })
      .first();
    await reopenedEdit.click();
    dialog = page.getByRole('dialog', { name: 'Edit Transaction' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Amount')).toHaveValue('750');
    await expect(dialog.getByLabel('Date')).toHaveValue(currentMonthDate(12));
    await expect(dialog.getByLabel('Description (optional)')).toHaveValue('Edited groceries');
    await expect(dialog.getByLabel('Category')).toHaveValue('Transport');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();

    // Reload confirms persistence from IndexedDB.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'BPI Checking', exact: true })).toBeVisible();
    await expect(
      page.getByText('Edited groceries').filter({ visible: true }).first(),
    ).toBeVisible();
    await expect(page.getByText('₱9,250.00').first()).toBeVisible();
  });

  test('archived account keeps Add Entry disabled while passbook Edit stays available', async ({
    page,
  }) => {
    await seedIndexedDB(
      page,
      baseSeed({
        transactions: [
          {
            id: 'tx-old-lunch',
            amount: 250,
            date: currentMonthDate(5),
            type: 'expense',
            category: 'Food',
            categoryId: CATEGORIES.food,
            fromAccount: ACCOUNTS.old,
            toAccount: null,
            description: 'Legacy archived lunch',
          },
        ],
      }),
    );
    await page.goto(`/accounts/detail/?id=${ACCOUNTS.old}`);
    await expect(page.getByRole('heading', { name: 'Old GoTyme', exact: true })).toBeVisible();
    await expect(page.getByText('Archived — no new entries.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add Entry', exact: true })).toBeDisabled();

    await expandPassbookRow(page, 'Legacy archived lunch');
    await page
      .getByRole('button', { name: 'Edit', exact: true })
      .filter({ visible: true })
      .first()
      .click();
    const dialog = page.getByRole('dialog', { name: 'Edit Transaction' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Description (optional)').fill('Legacy archived edited');
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText('Legacy archived edited', { exact: true }).filter({ visible: true }).first(),
    ).toBeVisible();
  });

  test('View in Ledger opens the filtered account/month view and Edit works there', async ({
    page,
  }) => {
    await seedIndexedDB(
      page,
      baseSeed({
        transactions: [
          {
            id: 'tx-older-bpi',
            amount: 100,
            date: previousMonthDate(10),
            type: 'expense',
            category: 'Food',
            categoryId: CATEGORIES.food,
            fromAccount: ACCOUNTS.bank,
            toAccount: null,
            description: 'Older BPI expense',
          },
          {
            id: 'tx-current-bpi',
            amount: 50,
            date: currentMonthDate(5),
            type: 'expense',
            category: 'Food',
            categoryId: CATEGORIES.food,
            fromAccount: ACCOUNTS.bank,
            toAccount: null,
            description: 'Current BPI expense',
          },
          {
            id: 'tx-gcash-only',
            amount: 25,
            date: currentMonthDate(6),
            type: 'expense',
            category: 'Food',
            categoryId: CATEGORIES.food,
            fromAccount: ACCOUNTS.gcash,
            toAccount: null,
            description: 'GCash only expense',
          },
        ],
      }),
    );
    await page.goto(`/accounts/detail/?id=${ACCOUNTS.bank}`);
    await expect(page.getByRole('heading', { name: 'BPI Checking', exact: true })).toBeVisible();
    await expandPassbookRow(page, 'Current BPI expense');
    await page
      .getByRole('link', { name: /View in Ledger/ })
      .filter({ visible: true })
      .first()
      .click();

    await expect(page).toHaveURL(/\/transactions\/?\?account=acct-bank&month=all/);
    await expect(page.getByText('Current BPI expense').filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText('Older BPI expense').filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText('GCash only expense')).toHaveCount(0);

    const viewportWidth = page.viewportSize()?.width ?? 1280;
    if (viewportWidth >= 1024) {
      await page
        .locator('table')
        .getByRole('button', { name: 'Edit transaction', exact: true })
        .filter({ visible: true })
        .first()
        .click();
    } else {
      await page
        .getByRole('button', { name: 'Transaction actions', exact: true })
        .filter({ visible: true })
        .first()
        .click();
      await page
        .getByRole('menuitem', { name: 'Edit', exact: true })
        .filter({ visible: true })
        .first()
        .click();
    }
    const dialog = page.getByRole('dialog', { name: 'Edit Transaction' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Description (optional)').fill('Ledger edited transaction');
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText('Ledger edited transaction').filter({ visible: true }).first(),
    ).toBeVisible();
  });

  test('layout matrix: viewports x themes x reduced motion stay overflow-free, touch-sized, focus-safe, and error-free', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const consoleProblems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleProblems.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => consoleProblems.push(`pageerror: ${error.message}`));

    await seedIndexedDB(page, baseSeed());

    const viewports = [
      { width: 320, height: 640 },
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1280, height: 900 },
    ];

    for (const theme of [
      { name: 'light', colorScheme: 'light' as const },
      { name: 'twilight', colorScheme: 'dark' as const },
    ]) {
      await page.emulateMedia({ colorScheme: theme.colorScheme, reducedMotion: 'no-preference' });
      await page.evaluate((name) => {
        localStorage.setItem('expense_tracker_theme_v1', name);
      }, theme.name);
      await page.goto(`/accounts/detail/?id=${ACCOUNTS.bank}`);
      await expect(page.getByRole('heading', { name: 'BPI Checking', exact: true })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme.name);

      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await assertNoOverflow(page);

        // Passbook row expand + Edit modal layout/focus restore.
        await expandPassbookRow(page, 'Seed Lunch');
        const editButton = page
          .getByRole('button', { name: 'Edit', exact: true })
          .filter({ visible: true })
          .first();
        await expect(editButton).toBeVisible();
        if (viewport.width < 1024) {
          const box = await editButton.boundingBox();
          expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        }
        await editButton.click();
        let dialog = page.getByRole('dialog', { name: 'Edit Transaction' });
        await expect(dialog).toBeVisible();
        await assertNoOverflow(page);
        const modalClose = dialog.getByRole('button', { name: 'Close' });
        const closeBox = await modalClose.boundingBox();
        expect(closeBox?.width ?? 0).toBeGreaterThanOrEqual(44);
        expect(closeBox?.height ?? 0).toBeGreaterThanOrEqual(44);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(editButton).toBeFocused();

        // Account-scoped Quick Add layout, direction control, and touch targets.
        const addEntry = page.getByRole('button', { name: 'Add Entry', exact: true });
        await addEntry.click();
        dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByTestId('quick-add-account-context-label')).toHaveText(
          'From BPI Checking',
        );
        await assertNoOverflow(page);
        await dialog
          .getByRole('group', { name: 'Transaction type' })
          .getByRole('button', { name: 'Transfer' })
          .click();
        await expect(dialog.getByRole('button', { name: 'Out of BPI Checking' })).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Into BPI Checking' })).toBeVisible();
        await assertNoOverflow(page);

        if (viewport.width < 1024) {
          const tooSmall = await dialog.evaluate((node) => {
            const visible = (el: HTMLElement) => {
              const rect = el.getBoundingClientRect();
              return rect.width > 0 && rect.height > 0;
            };
            return Array.from(node.querySelectorAll<HTMLElement>('button, a[href]'))
              .filter(visible)
              .map((el) => {
                const rect = el.getBoundingClientRect();
                return {
                  label: el.getAttribute('aria-label') || el.textContent?.trim() || el.tagName,
                  height: rect.height,
                };
              })
              .filter((item) => item.height < 44);
          });
          expect(tooSmall).toEqual([]);
        }

        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(addEntry).toBeFocused();
      }

      // Reduced-motion pass at mobile width: context quick add still overflow-free.
      await page.emulateMedia({
        colorScheme: theme.colorScheme,
        reducedMotion: 'reduce',
      });
      await page.setViewportSize({ width: 390, height: 844 });
      expect(
        await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches),
      ).toBe(true);
      await page.getByRole('button', { name: 'Add Entry', exact: true }).click();
      const reducedDialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
      await expect(reducedDialog).toBeVisible();
      await reducedDialog
        .getByRole('group', { name: 'Transaction type' })
        .getByRole('button', { name: 'Transfer' })
        .click();
      await assertNoOverflow(page);
      await page.keyboard.press('Escape');
      await expect(reducedDialog).toBeHidden();

      await page.goto('/accounts');
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await expect(page.getByRole('heading', { name: 'BPI Checking', exact: true })).toBeVisible();
        await assertNoOverflow(page);
      }
    }

    expect(consoleProblems).toEqual([]);
  });
});
