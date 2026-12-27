import { test, expect, type Page } from '@playwright/test';
import {
  seedIndexedDB,
  type SeedAccount,
  type SeedCategory,
  type SeedTransaction,
} from './fixtures';

// ============================================================
// Hide Archived Accounts from Pickers
//
// Journey 1: archive from Settings -> badge + QuickAdd hides it ->
//            Ledger/account history stays visible -> unarchive restores.
// Journey 2: archived accounts are blocked from entry shortcuts and
//            existing transaction edit preserves only its referenced
//            archived account as "(Archived)".
// ============================================================

function currentMonthDate(day: number): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-${String(day).padStart(2, '0')}`;
}

async function openSettingsAccounts(page: Page): Promise<void> {
  await page.goto('/settings');
  await page.waitForLoadState('networkidle');
  const mobileHub = page.getByRole('button', { name: /Accounts & Balances/i });
  if (await mobileHub.isVisible()) {
    await mobileHub.click();
  }
  await expect(
    page.getByRole('heading', { name: 'Accounts', exact: true }).filter({ visible: true }).first()
  ).toBeVisible();
}

async function clickEditAccount(page: Page, name: string): Promise<void> {
  const mobileEdit = page.getByRole('button', { name: `Edit ${name}`, exact: true });
  if (await mobileEdit.isVisible()) {
    await mobileEdit.click();
    return;
  }
  const row = page
    .locator('table tr')
    .filter({ hasText: name })
    .filter({ has: page.getByRole('button', { name: 'Edit', exact: true }) })
    .first();
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
}

async function saveVisibleAccountForm(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: 'Save', exact: true })
    .filter({ visible: true })
    .first()
    .click();
}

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

const DINING_CATEGORY: SeedCategory = { id: 'cat-dining', name: 'Dining', type: 'expense' };

test('archive from Settings hides the account from QuickAdd while Ledger and history stay visible, and unarchive restores it', async ({
  page,
}) => {
  await seedIndexedDB(page, {
    accounts: [
      { id: 'acct-bank', name: 'BPI Checking', startingBalance: 20000 },
      { id: 'acct-cash', name: 'Cash', startingBalance: 1000 },
      { id: 'acct-old', name: 'Old GoTyme', startingBalance: 5000 },
    ],
    categories: [DINING_CATEGORY],
    transactions: [
      {
        amount: 250,
        date: currentMonthDate(5),
        type: 'expense',
        category: 'Dining',
        fromAccount: 'acct-old',
        toAccount: null,
        description: 'Legacy lunch',
      },
    ],
  });

  await openSettingsAccounts(page);
  await clickEditAccount(page, 'Old GoTyme');

  const hideCheckbox = page.getByLabel('Hide from pickers').filter({ visible: true });
  await expect(hideCheckbox).toBeVisible();
  await expect(hideCheckbox).not.toBeChecked();
  await expect(
    page
      .getByText(
        'Keeps this account out of new transaction, payout-plan, and installment pickers. History, balances, and reports stay visible.'
      )
      .filter({ visible: true })
      .first()
  ).toBeVisible();

  await hideCheckbox.check();
  await saveVisibleAccountForm(page);

  await expect(page.getByText('Archived', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('expense-tracker-db');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const record = await new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
          const tx = db.transaction('accounts', 'readonly');
          const request = tx.objectStore('accounts').get('acct-old');
          request.onsuccess = () => resolve(request.result as Record<string, unknown> | undefined);
          request.onerror = () => reject(request.error);
        });
        db.close();
        return record?.archived;
      })
    )
    .toBe(true);

  // QuickAdd (the persistent root-layout sheet) reflects the Settings change
  // immediately in the same SPA session, without a page reload.
  let dialog = await openQuickAdd(page);
  let fromGroup = dialog.getByRole('group', { name: 'From Account' });
  await expect(
    fromGroup.getByRole('button', { name: 'BPI Checking', exact: true })
  ).toBeVisible();
  await expect(
    fromGroup.getByRole('button', { name: 'Old GoTyme', exact: true })
  ).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toBeHidden();

  // Ledger and account history still include the archived account and rows.
  await page.goto('/transactions');
  await expect(
    page.getByText('Legacy lunch', { exact: true }).filter({ visible: true }).first()
  ).toBeVisible();
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    await page
      .getByRole('button', { name: /^Filters/ })
      .filter({ visible: true })
      .click();
  }
  const accountFilter = page
    .locator('select[aria-label="Filter by account"]')
    .filter({ visible: true })
    .first();
  await expect(accountFilter.locator('option', { hasText: 'Old GoTyme' })).toHaveCount(1);

  await page.goto('/accounts');
  const archivedCard = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: 'Old GoTyme', exact: true }) })
    .first();
  await expect(archivedCard).toBeVisible();
  await expect(archivedCard).toContainText('Archived — no new entries.');

  await page.goto('/accounts/detail/?id=acct-old');
  await expect(page.getByRole('heading', { name: 'Old GoTyme', exact: true })).toBeVisible();
  await expect(page.getByText('Archived — no new entries.', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Legacy lunch', { exact: true }).filter({ visible: true }).first()
  ).toBeVisible();

  // Unarchive from Settings restores the QuickAdd chip.
  await openSettingsAccounts(page);
  await clickEditAccount(page, 'Old GoTyme');
  const restoreCheckbox = page.getByLabel('Hide from pickers').filter({ visible: true });
  await expect(restoreCheckbox).toBeChecked();
  await restoreCheckbox.uncheck();
  await saveVisibleAccountForm(page);
  await expect(page.getByText('Archived', { exact: true }).filter({ visible: true })).toHaveCount(0);

  // Unarchive also refreshes the persistent QuickAdd sheet immediately.
  dialog = await openQuickAdd(page);
  fromGroup = dialog.getByRole('group', { name: 'From Account' });
  await expect(
    fromGroup.getByRole('button', { name: 'Old GoTyme', exact: true })
  ).toBeVisible();
});

interface ArchiveSeedAccount extends SeedAccount {
  accountClass?: 'asset' | 'liability';
  accountType?: 'cash' | 'bank' | 'ewallet' | 'credit_card';
  includeInSpendableTotal?: boolean;
}

async function seedArchiveData(
  page: Page,
  accounts: ArchiveSeedAccount[],
  categories: SeedCategory[],
  transactions: SeedTransaction[]
): Promise<void> {
  await seedIndexedDB(page, {
    accounts: accounts.map(({ id, name, startingBalance, archived }) => ({
      id,
      name,
      startingBalance,
      archived: archived === true,
    })),
    categories,
    transactions,
  });

  await page.evaluate(async (typedAccounts) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const existing = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
      const tx = db.transaction('accounts', 'readonly');
      const request = tx.objectStore('accounts').getAll();
      request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('accounts', 'readwrite');
      const store = tx.objectStore('accounts');
      for (const account of typedAccounts) {
        const base = existing.find((row) => row.id === account.id) ?? {};
        store.put({
          ...base,
          ...account,
          archived: account.archived === true,
        });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, accounts);

  await page.goto('/');
}

test('archived accounts are blocked from entry shortcuts and edit preserves only referenced archived accounts', async ({
  page,
}) => {
  await seedArchiveData(
    page,
    [
      {
        id: 'acct-cash',
        name: 'Cash',
        startingBalance: 1000,
        accountClass: 'asset',
        accountType: 'cash',
        includeInSpendableTotal: true,
      },
      {
        id: 'acct-bank',
        name: 'BPI Checking',
        startingBalance: 20000,
        accountClass: 'asset',
        accountType: 'bank',
        includeInSpendableTotal: true,
      },
      {
        id: 'acct-old',
        name: 'Old GoTyme',
        startingBalance: 5000,
        accountClass: 'asset',
        accountType: 'ewallet',
        includeInSpendableTotal: true,
        archived: true,
      },
      {
        id: 'acct-old-other',
        name: 'Old Maya',
        startingBalance: 3000,
        accountClass: 'asset',
        accountType: 'ewallet',
        includeInSpendableTotal: true,
        archived: true,
      },
      {
        id: 'acct-old-card',
        name: 'Old Card',
        startingBalance: -2000,
        accountClass: 'liability',
        accountType: 'credit_card',
        includeInSpendableTotal: false,
        archived: true,
      },
    ],
    [DINING_CATEGORY],
    [
      {
        amount: 250,
        date: currentMonthDate(6),
        type: 'expense',
        category: 'Dining',
        fromAccount: 'acct-old',
        toAccount: null,
        description: 'Legacy lunch',
      },
    ]
  );

  // Accounts hub keeps archived cards visible, disables entry shortcuts,
  // and keeps Statement/Reconcile links available.
  await page.goto('/accounts');
  const archivedAssetCard = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: 'Old GoTyme', exact: true }) })
    .first();
  await expect(archivedAssetCard).toBeVisible();
  await expect(archivedAssetCard).toContainText('Archived — no new entries.');
  await expect(
    archivedAssetCard.getByRole('button', { name: '+ Add', exact: true })
  ).toBeDisabled();
  await expect(
    archivedAssetCard.getByRole('link', { name: 'Statement', exact: true })
  ).toBeVisible();
  await expect(
    archivedAssetCard.getByRole('link', { name: 'Reconcile', exact: true })
  ).toBeVisible();

  const archivedLiabilityCard = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: 'Old Card', exact: true }) })
    .first();
  await expect(archivedLiabilityCard).toBeVisible();
  await expect(archivedLiabilityCard).toContainText('Archived — no new entries.');
  await expect(
    archivedLiabilityCard.getByRole('button', { name: 'Pay Card', exact: true })
  ).toBeDisabled();
  await expect(
    archivedLiabilityCard.getByRole('button', { name: '+ Add', exact: true })
  ).toBeDisabled();

  // Archived detail page disables Add Entry but keeps Reconcile and history.
  await page.goto('/accounts/detail/?id=acct-old');
  await expect(page.getByRole('heading', { name: 'Old GoTyme', exact: true })).toBeVisible();
  await expect(page.getByText('Archived — no new entries.', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Add Entry', exact: true })
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Reconcile', exact: true })
  ).toBeEnabled();
  await expect(
    page.getByText('Legacy lunch', { exact: true }).filter({ visible: true }).first()
  ).toBeVisible();

  // Existing transaction edit offers its archived account, labeled, while
  // other archived accounts stay hidden; switching to an active account works.
  await page.goto('/transactions');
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
      .click();
  }

  const editDialog = page.getByRole('dialog', { name: 'Edit Transaction' });
  await expect(editDialog).toBeVisible();
  const fromSelect = editDialog.getByLabel('From Account');
  await expect(fromSelect).toHaveValue('acct-old');
  const fromOptions = await fromSelect.locator('option').allTextContents();
  expect(fromOptions).toContain('Old GoTyme (Archived)');
  expect(fromOptions).not.toContain('Old Maya (Archived)');
  expect(fromOptions).not.toContain('Old Card (Archived)');
  expect(fromOptions).not.toContain('Old Maya');
  expect(fromOptions).not.toContain('Old Card');

  await fromSelect.selectOption('acct-cash');
  await editDialog.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(editDialog).toBeHidden();
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('expense-tracker-db');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const transactions = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
          const tx = db.transaction('transactions', 'readonly');
          const request = tx.objectStore('transactions').getAll();
          request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
          request.onerror = () => reject(request.error);
        });
        db.close();
        return transactions.find((tx) => tx.description === 'Legacy lunch')?.fromAccount;
      })
    )
    .toBe('acct-cash');
});
