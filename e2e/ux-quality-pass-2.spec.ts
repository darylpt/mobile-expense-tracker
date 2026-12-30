// ============================================================
// E2E: UX Quality Pass 2 (v0.35.2)
//
// Isolated synthetic IndexedDB data only. Covers residual hideAmounts
// masking, focus restoration, ARIA IDREF validity, mobile passbook
// semantics, >100% utilization ARIA, touch targets, wrap/labels, and
// layout across 320/390/768/1280.
// ============================================================

import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  seedIndexedDB,
  type SeedAccount,
  type SeedCategory,
} from './fixtures';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function currentMonthDate(day: number): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(day)}`;
}

const TODAY = todayIso();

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
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    docClient: document.documentElement.clientWidth,
    bodyScroll: document.body.scrollWidth,
    bodyClient: document.body.clientWidth,
  }));
  expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);
  expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.bodyClient + 1);
}

async function expectValidAriaControls(page: Page): Promise<void> {
  const controls = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[aria-controls]')).map((el) => ({
      tag: el.tagName.toLowerCase(),
      id: el.getAttribute('id'),
      value: el.getAttribute('aria-controls') ?? '',
    })),
  );
  for (const entry of controls) {
    for (const id of entry.value.split(/\s+/).filter(Boolean)) {
      const count = await page.locator(`[id="${id}"]`).count();
      expect(count, `aria-controls on <${entry.tag} id=${entry.id}> -> ${id}`).toBeGreaterThan(0);
    }
  }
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
  { id: 'cat-fees', name: 'Bank Fees', type: 'expense' },
];

test('R1/R8: legacy /payout masks every display-only amount and exposes accessible labels/state', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [],
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/payout');
  await enableHideAmounts(page);

  const totalInput = page.getByLabel('Total Amount');
  await totalInput.fill('1000');
  const savingsPct = page.getByLabel('Savings percentage');
  await savingsPct.fill('50');

  // Labels derive from current row names/positions (no off-by-one Person N).
  await expect(page.getByLabel('Savings name')).toBeVisible();
  await expect(page.getByLabel('Person 1 name')).toBeVisible();

  const modeGroup = page.getByRole('group', { name: 'Split Mode' });
  const pctButton = modeGroup.getByRole('button', { name: 'By Percentage' });
  const amtButton = modeGroup.getByRole('button', { name: 'By Amount' });
  await expect(pctButton).toHaveAttribute('aria-pressed', 'true');
  await expect(amtButton).toHaveAttribute('aria-pressed', 'false');
  await amtButton.click();
  await expect(amtButton).toHaveAttribute('aria-pressed', 'true');
  await expect(pctButton).toHaveAttribute('aria-pressed', 'false');
  await pctButton.click();

  await page.getByRole('button', { name: 'Enable sub-split for Savings' }).click();
  const disableSubToggle = page.getByRole('button', {
    name: 'Disable sub-split for Savings',
  });
  await expect(disableSubToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(disableSubToggle).toBeVisible();
  await page.getByRole('button', { name: /Savings Sub-Split/ }).click();

  const output = page.getByRole('heading', { name: 'Output' }).locator('xpath=../..');
  await expect(output).toContainText('****');
  await expectNoCurrency(output);

  // Monetary total masks while unfocused; focus reveals the raw draft for
  // editing and blur re-masks. Percentage inputs stay visible.
  await expect(totalInput).toHaveValue('');
  await expect(totalInput).toHaveAttribute('placeholder', '****');
  await totalInput.focus();
  await expect(totalInput).toHaveValue('1000');
  await totalInput.blur();
  await expect(totalInput).toHaveValue('');
  await expect(savingsPct).toHaveValue('50');
});

test('R2: computed form previews mask under hideAmounts while unfocused monetary inputs mask until focus', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [
      {
        amount: 500,
        date: currentMonthDate(2),
        type: 'transaction',
        category: 'Transfer',
        fromAccount: 'acct-bank',
        toAccount: 'acct-cash',
        description: 'Top up with fee',
        feeAmount: 15,
        feeCategory: 'Bank Fees',
      },
    ],
  });
  await putRecords(page, 'installmentBills', []);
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

  // Installment modal preview.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/plan?tab=bills');
  await enableHideAmounts(page);
  await page.getByTestId('btn-add-bill').click();
  await page.getByLabel('Total Amount (₱)').fill('1200');
  await page.getByLabel('Total Terms').fill('12');
  const installmentPreview = page.getByTestId('installment-monthly-preview');
  await expect(installmentPreview).toContainText(
    'Total preview: **** ÷ 12 terms ≈ ****/month',
  );
  await expect(installmentPreview).not.toContainText('₱');
  const installmentTotal = page.getByLabel('Total Amount (₱)');
  await expect(installmentTotal).toHaveValue('');
  await expect(installmentTotal).toHaveAttribute('placeholder', '****');
  await installmentTotal.focus();
  await expect(installmentTotal).toHaveValue('1200');
  await installmentTotal.blur();
  await expect(installmentTotal).toHaveValue('');
  await page.getByRole('button', { name: 'Close' }).click();

  // Stocks computed total preview.
  await page.goto('/stocks?section=transactions');
  await enableHideAmounts(page);
  await page.getByRole('button', { name: '+ Add Transaction' }).click();
  await page.getByLabel('Shares').fill('10');
  await page.getByLabel('Price per Share').fill('100');
  await page.getByLabel('Fees').fill('5');
  const stockTotal = page.getByText(/^Total \(/).locator('xpath=..');
  await expect(stockTotal).toContainText('****');
  await expect(stockTotal).not.toContainText('₱');
  await expect(page.getByLabel('Shares')).toHaveValue('10');
  const stockPrice = page.getByLabel('Price per Share');
  await expect(stockPrice).toHaveValue('');
  await expect(stockPrice).toHaveAttribute('placeholder', '****');
  await stockPrice.focus();
  await expect(stockPrice).toHaveValue('100');
  await stockPrice.blur();
  await expect(stockPrice).toHaveValue('');
  await expect(page.getByLabel('Fees')).toHaveValue('');

  // QuickAdd keypad evaluation + transfer fee preview.
  await page.goto('/transactions?month=all');
  await enableHideAmounts(page);
  await page.getByRole('button', { name: '+ Add' }).filter({ visible: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await dialog.getByRole('group', { name: 'Transaction type' }).getByRole('button', { name: 'Transfer' }).click();
  const amountInput = dialog.getByLabel('Amount', { exact: true });
  await amountInput.fill('100+50');
  await expect(dialog.getByTestId('amount-evaluated-preview')).toHaveText('= ****');
  await expect(amountInput).toHaveValue('100+50');
  await dialog.getByRole('group', { name: 'From Account' }).getByRole('button', { name: 'BPI Checking' }).click();
  await expect(amountInput).toHaveValue('');
  await expect(amountInput).toHaveAttribute('placeholder', '****');
  await dialog.getByRole('group', { name: 'To Account' }).getByRole('button', { name: 'Cash Wallet' }).click();
  await dialog.getByTestId('toggle-transfer-fee').click();
  const quickFeeInput = dialog.getByTestId('input-transfer-fee');
  await expect(quickFeeInput).toHaveValue('');
  await expect(quickFeeInput).toHaveAttribute('placeholder', '****');
  await quickFeeInput.fill('15');
  await expect(quickFeeInput).toHaveValue('15');
  const quickFeePreview = dialog.getByTestId('transfer-fee-preview');
  await expect(quickFeePreview).toContainText(
    'Total deducted from BPI Checking: **** · Cash Wallet receives: **** · Fee expense: ****',
  );
  await expect(quickFeePreview).not.toContainText('₱');
  // Focusing another field blurs the fee input and re-masks it while keeping
  // the raw draft for save/preview.
  await amountInput.focus();
  await expect(quickFeeInput).toHaveValue('');
  await amountInput.blur();
  await expect(amountInput).toHaveValue('');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Edit modal transfer fee preview.
  await page.getByRole('button', { name: 'Edit transaction' }).filter({ visible: true }).first().click();
  const editDialog = page.getByRole('dialog', { name: 'Edit Transaction' });
  const editFeePreview = editDialog.getByTestId('transfer-fee-preview');
  await expect(editFeePreview).toContainText(
    'Total deducted from BPI Checking: **** · Cash Wallet receives: **** · Fee expense: ****',
  );
  await expect(editFeePreview).not.toContainText('₱');
  const editAmount = editDialog.getByLabel('Amount', { exact: true });
  const editFee = editDialog.getByTestId('input-transfer-fee');
  await expect(editAmount).toHaveValue('');
  await expect(editAmount).toHaveAttribute('placeholder', '****');
  await editAmount.focus();
  await expect(editAmount).toHaveValue('500');
  await editAmount.blur();
  await expect(editAmount).toHaveValue('');
  await expect(editFee).toHaveValue('');
  await expect(editFee).toHaveAttribute('placeholder', '****');
  await editFee.focus();
  await expect(editFee).toHaveValue('15');
  await editFee.blur();
  await expect(editFee).toHaveValue('');
  await editDialog.getByRole('button', { name: 'Close' }).click();
});

test('R3: CSV preview masks only amount payloads, keeps diagnostics, and shows account names not UUIDs', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [],
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/settings?section=data');
  await enableHideAmounts(page);

  const pasteToggle = page.getByRole('button', { name: /Tap to paste raw CSV text/i });
  if (await pasteToggle.isVisible().catch(() => false)) await pasteToggle.click();
  const textarea = page.locator('textarea').filter({ visible: true }).first();
  await textarea.fill(
    [
      'Date,Amount,Description,Type,Category,From Account,To Account',
      'not-a-date,₱500.00,Bad date,Expense,Food,Cash Wallet,',
      '1/5/2026,abc,Bad amount,Expense,Food,Cash Wallet,',
      '1/6/2026,₱250.00,Too few',
      '1/7/2026,₱1489.00,Lunch,Expense,Food,Cash Wallet,',
      '1/8/2026,₱100.00,Move,Transfer,Transfer,Cash Wallet,BPI Checking',
    ].join('\n'),
  );
  const previewHeading = page.getByRole('heading', { name: 'Preview' });
  await expect(previewHeading).toBeVisible();
  const preview = previewHeading.locator('..');

  // Parse error diagnostics: column counts/dates intact, amounts masked.
  await expect(preview).toContainText('Expected 7 columns, got 3');
  await expect(preview).toContainText('Invalid date: "not-a-date"');
  await expect(preview).toContainText('Invalid amount: "****"');
  await expect(preview).not.toContainText('₱');
  await expectNoCurrency(preview);

  // Resolved account names in sample rows, never internal UUIDs.
  await expect(preview).toContainText('Cash Wallet → BPI Checking');
  const previewText = await preview.innerText();
  expect(previewText).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
});

test('R4: Ledger row-menu Edit/Delete, Available Balance/Reconcile/Installment inline confirms, and + Add Ticker restore focus', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [
      {
        amount: 250,
        date: currentMonthDate(2),
        type: 'expense',
        category: 'Food',
        fromAccount: 'acct-cash',
        toAccount: null,
        description: 'Lunch',
      },
    ],
  });
  await putRecords(page, 'installmentBills', [
    {
      id: 'bill-focus',
      accountId: 'acct-card',
      billingDay: 5,
      purchaseDate: currentMonthDate(1),
      product: 'Focus Phone',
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

  // Ledger mobile row menu.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/transactions?month=all');
  const trigger = page.getByRole('button', { name: 'Transaction actions' }).filter({ visible: true }).first();
  await trigger.click();
  await page.getByRole('menu').getByRole('menuitem', { name: 'Edit' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit Transaction' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await page.getByRole('menu').getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.getByTestId('confirm-dialog-cancel').click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await page.getByRole('menu').getByRole('menuitem', { name: 'Delete' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // Available Balance inline confirm.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/available-balance');
  const currentInput = page
    .getByLabel('Current balance for BPI Checking')
    .filter({ visible: true })
    .first();
  await currentInput.fill('5000');
  const postButton = page.getByTestId('btn-post-adjustment').filter({ visible: true }).first();
  await expect(postButton).toBeVisible();
  await postButton.click();
  await expect(page.getByTestId('btn-cancel-adjustment').filter({ visible: true }).first()).toBeFocused();
  await page.getByTestId('btn-cancel-adjustment').filter({ visible: true }).first().click();
  await expect(postButton).toBeFocused();

  // Reconcile drawer inline confirm.
  await page.goto('/accounts?tab=reconcile');
  const drawer = page.locator('section[aria-label="Reconcile BPI Checking"]');
  await expect(drawer).toBeVisible();
  await drawer.getByLabel('Current balance for BPI Checking').fill('5000');
  const drawerPost = drawer.getByTestId('btn-post-adjustment');
  await expect(drawerPost).toBeVisible();
  await drawerPost.click();
  await expect(drawer.getByTestId('btn-cancel-adjustment')).toBeFocused();
  await drawer.getByTestId('btn-cancel-adjustment').click();
  await expect(drawer.getByTestId('btn-post-adjustment')).toBeFocused();

  // Installment bills inline delete confirm.
  await page.goto('/plan?tab=bills');
  const deleteButton = page.getByTestId('btn-delete-bill-bill-focus').filter({ visible: true }).first();
  await deleteButton.click();
  await expect(page.getByTestId('btn-cancel-delete-bill-bill-focus').filter({ visible: true }).first()).toBeFocused();
  await page.getByTestId('btn-cancel-delete-bill-bill-focus').filter({ visible: true }).first().click();
  await expect(deleteButton).toBeFocused();

  // Manage Tickers + Add Ticker focus + aria-expanded/controls.
  await page.route('**/phisix-api3.appspot.com/**', (route) => route.abort());
  await page.goto('/settings?section=stocks');
  const addTicker = page.getByRole('button', { name: '+ Add Ticker' });
  await expect(addTicker).toHaveAttribute('aria-expanded', 'false');
  await expect(addTicker).not.toHaveAttribute('aria-controls', /.+/);
  await addTicker.click();
  const tickerInput = page.getByLabel('Ticker', { exact: true });
  await expect(tickerInput).toBeFocused();
  await expect(addTicker).toHaveAttribute('aria-expanded', 'true');
  const addFormId = await addTicker.getAttribute('aria-controls');
  expect(addFormId).toBeTruthy();
  await expect(page.locator(`[id="${addFormId}"]`)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(addTicker).toBeFocused();

  await addTicker.click();
  await page.getByLabel('Ticker', { exact: true }).fill('JFC');
  await page.getByLabel('Name', { exact: true }).fill('Jollibee Foods');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(addTicker).toBeFocused();
});

test('R5/R6: aria-controls IDREFs resolve across tabs/menus/expanders and mobile passbook has no nested interactive role=button', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await seedIndexedDB(page, {
    accounts: BASE_ACCOUNTS,
    categories: BASE_CATEGORIES,
    transactions: [
      {
        amount: 250,
        date: currentMonthDate(2),
        type: 'expense',
        category: 'Food',
        fromAccount: 'acct-cash',
        toAccount: null,
        description: 'Lunch',
      },
      {
        amount: 75,
        date: currentMonthDate(3),
        type: 'expense',
        category: 'Food',
        fromAccount: 'acct-bank',
        toAccount: null,
        description: 'Bank snack',
      },
    ],
  });
  await putRecords(page, 'payoutPlans', [
    {
      id: 'plan-controls',
      payoutDate: TODAY,
      label: 'Controls Cycle',
      incomeSources: [{ id: 'inc-1', label: 'Salary', amount: 20000 }],
      allocations: [],
      savingsSplits: [],
      transferChecklistAccountId: null,
      notes: null,
      createdAt: 1,
      updatedAt: 1,
    },
  ]);

  await page.setViewportSize({ width: 1280, height: 900 });
  for (const route of ['/plan?tab=budgets', '/plan?tab=payout', '/plan?tab=bills']) {
    await page.goto(route);
    await expect(page.getByRole('tablist', { name: 'Plan sections' })).toBeVisible();
    await expectValidAriaControls(page);
  }
  // Payout row-menu trigger resolves to a mounted (hidden) target when closed
  // and to the open menu when expanded. Only the active Plan tab keeps aria-controls.
  await page.goto('/plan?tab=payout');
  const planTabs = page.getByRole('tablist', { name: 'Plan sections' });
  await expect(planTabs.getByRole('tab', { name: 'Payout' })).toHaveAttribute(
    'aria-controls',
    'plan-panel-payout',
  );
  await expect(planTabs.getByRole('tab', { name: 'Budgets' })).not.toHaveAttribute(
    'aria-controls',
    /.+/,
  );
  const actionsTrigger = page.getByTestId('btn-payout-actions').first();
  const menuId = await actionsTrigger.getAttribute('aria-controls');
  expect(menuId).toBeTruthy();
  await expect(page.locator(`[id="${menuId}"]`)).toHaveCount(1);
  await actionsTrigger.click();
  await expect(page.getByRole('menu').first()).toHaveAttribute('id', menuId ?? '');
  await expectValidAriaControls(page);
  await page.keyboard.press('Escape');

  // Accounts tabs + reconcile list.
  await page.goto('/accounts?tab=accounts');
  await expect(page.getByRole('tablist', { name: 'Accounts workspace sections' })).toBeVisible();
  await expectValidAriaControls(page);
  const accountTabs = page.getByRole('tablist', { name: 'Accounts workspace sections' });
  await expect(accountTabs.getByRole('tab', { name: 'Accounts' })).toHaveAttribute(
    'aria-controls',
    'accounts-panel-accounts',
  );
  await expect(accountTabs.getByRole('tab', { name: 'Reconcile' })).not.toHaveAttribute(
    'aria-controls',
    /.+/,
  );
  await page.goto('/accounts?tab=stocks');
  await expectValidAriaControls(page);

  // QuickAdd save-as-template toggle.
  await page.goto('/transactions?month=all');
  await page.getByRole('button', { name: '+ Add' }).filter({ visible: true }).first().click();
  const quickDialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  const saveTemplateButton = quickDialog.getByTestId('btn-open-save-template');
  await expect(saveTemplateButton).not.toHaveAttribute('aria-controls', /.+/);
  await saveTemplateButton.click();
  await expect(saveTemplateButton).toHaveAttribute(
    'aria-controls',
    'quick-add-save-template-panel',
  );
  await expect(page.locator('#quick-add-save-template-panel')).toBeVisible();
  await expectValidAriaControls(page);
  await quickDialog.getByRole('button', { name: 'Close' }).click();

  // Desktop passbook expand target resolves while collapsed and expanded.
  await page.goto('/accounts/detail/?id=acct-bank');
  const table = page.locator('table').filter({ hasText: 'BPI Checking passbook statement' });
  const desktopToggle = table.locator('tbody button[aria-expanded]').first();
  const desktopControls = await desktopToggle.getAttribute('aria-controls');
  expect(desktopControls).toBeTruthy();
  await expect(page.locator(`[id="${desktopControls}"]`)).toHaveCount(1);
  await expect(page.locator(`[id="${desktopControls}"]`)).toBeHidden();
  await desktopToggle.click();
  await expect(desktopToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator(`[id="${desktopControls}"]`)).toBeVisible();
  await expectValidAriaControls(page);

  // Mobile passbook semantics.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/accounts/detail/?id=acct-bank');
  await expect(page.locator('[role="button"][aria-expanded]')).toHaveCount(0);
  const mobileToggle = page
    .getByRole('button', { name: /Toggle details for/ })
    .filter({ visible: true })
    .first();
  await expect(mobileToggle).toBeVisible();
  const mobileBox = await mobileToggle.boundingBox();
  expect(mobileBox?.height ?? 0).toBeGreaterThanOrEqual(43.5);
  const mobileControls = await mobileToggle.getAttribute('aria-controls');
  expect(mobileControls).toBeTruthy();
  const mobileDetails = page.locator(`[id="${mobileControls}"]`);
  await expect(mobileDetails).toBeHidden();
  await mobileToggle.focus();
  await page.keyboard.press('Enter');
  await expect(mobileToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(mobileDetails).toBeVisible();
  const mobileLink = mobileDetails.getByRole('link', { name: 'View in Ledger →' });
  expect(await mobileLink.evaluate((link) => Boolean(link.closest('button')))).toBe(false);
  await expectNoHorizontalOverflow(page);
});

test('R7/R10: >100% utilization ARIA, reconcile selected state, and nowrap reconcile difference at 1280', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await seedIndexedDB(page, {
    accounts: [
      BASE_ACCOUNTS[0],
      {
        id: 'acct-over',
        name: 'Over Limit Card',
        startingBalance: -15000,
        sortOrder: 1,
        accountClass: 'liability',
        accountType: 'credit_card',
        includeInSpendableTotal: false,
        creditLimit: 10000,
        statementDay: 5,
        paymentDueDay: 15,
        archived: false,
      },
    ] as Array<SeedAccount & Record<string, unknown>>,
    categories: BASE_CATEGORIES,
    transactions: [],
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/accounts');
  const progress = page.getByRole('progressbar', { name: 'Over Limit Card credit utilization' });
  await expect(progress).toHaveAttribute('aria-valuemax', '150');
  await expect(progress).toHaveAttribute('aria-valuenow', '150');
  await expect(progress).toHaveAttribute('aria-valuetext', '150% used');
  const fill = progress.locator('div').first();
  await expect(fill).toHaveCSS('width', /.+/);
  expect(await fill.evaluate((el) => (el as HTMLElement).style.width)).toBe('100%');

  await page.goto('/accounts/detail/?id=acct-over');
  const detailProgress = page.getByRole('progressbar', {
    name: 'Over Limit Card credit utilization',
  });
  await expect(detailProgress).toHaveAttribute('aria-valuemax', '150');
  await expect(detailProgress).toHaveAttribute('aria-valuenow', '150');
  await expect(detailProgress).toHaveAttribute('aria-valuetext', '150% used');

  // Reconcile selected state.
  await page.goto('/accounts?tab=reconcile');
  const bankRow = page.getByTestId('reconcile-row-acct-bank');
  const overRow = page.getByTestId('reconcile-row-acct-over');
  await expect(bankRow).toHaveAttribute('aria-pressed', 'true');
  await expect(overRow).toHaveAttribute('aria-pressed', 'false');
  await overRow.click();
  await expect(bankRow).toHaveAttribute('aria-pressed', 'false');
  await expect(overRow).toHaveAttribute('aria-pressed', 'true');

  // Large difference stays single-line and card fits at 1280.
  const drawer = page.locator('section[aria-label="Reconcile Over Limit Card"]');
  await drawer.getByLabel('Current owed for Over Limit Card').fill('12345678.90');
  const difference = drawer.getByTestId('reconcile-difference-value');
  // Expected owed ₱15,000.00 vs current ₱12,345,678.90 -> -₱12,330,678.90.
  await expect(difference).toContainText('₱12,330,678.90');
  expect(await difference.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('nowrap');
  const box = await difference.boundingBox();
  expect(box).toBeTruthy();
  expect(box?.height ?? 99).toBeLessThan(40);
  await expectNoHorizontalOverflow(page);
  const fitsCard = await difference.evaluate((el) => {
    const card = el.closest('.passbook-card') as HTMLElement | null;
    if (!card) return true;
    return el.getBoundingClientRect().right <= card.getBoundingClientRect().right + 1;
  });
  expect(fitsCard).toBe(true);
});

test('R10: Overview and Accounts Snapshot long amounts never wrap mid-figure or overflow at 320/390/768/1280', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await seedIndexedDB(page, {
    accounts: [
      {
        id: 'acct-large',
        name: 'Large Balance Checking',
        startingBalance: 123456789.01,
        sortOrder: 0,
        accountClass: 'asset',
        accountType: 'bank',
        includeInSpendableTotal: true,
        archived: false,
      },
    ] as Array<SeedAccount & Record<string, unknown>>,
    categories: BASE_CATEGORIES,
    transactions: [
      {
        amount: 98765432.1,
        date: currentMonthDate(2),
        type: 'income',
        category: 'Salary',
        fromAccount: null,
        toAccount: 'acct-large',
        description: 'Large income',
      },
    ],
  });

  for (const viewport of [
    { width: 320, height: 640 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1280, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    const netCashFlow = page.getByTestId('overview-net-cash-flow');
    await expect(netCashFlow).toBeVisible();
    expect(await netCashFlow.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('nowrap');
    expect((await netCashFlow.boundingBox())?.height ?? 99).toBeLessThan(50);

    for (const testId of ['overview-metric-income', 'overview-metric-expenses']) {
      const metric = page.getByTestId(testId);
      const value = metric.locator('p').nth(1);
      expect(await value.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('nowrap');
      expect((await value.boundingBox())?.height ?? 99).toBeLessThan(32);
    }

    const ending = page.getByTestId('account-snapshot-ending').filter({ visible: true }).first();
    await expect(ending).toBeVisible();
    expect(await ending.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('nowrap');
    expect((await ending.boundingBox())?.height ?? 99).toBeLessThan(32);
    await expectNoHorizontalOverflow(page);
  }
});

test('R9/R10: touch targets, visible persistent labels, and no overflow across settings/stocks/login/passbook/sub-split', async ({
  page,
}) => {
  test.setTimeout(150_000);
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

  const viewports = [
    { width: 320, height: 640 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
  ];

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);

    // Login link touch target.
    await page.goto('/login');
    const dashboardLink = page.getByRole('link', { name: /Go to Dashboard/ });
    await expect(dashboardLink).toBeVisible();
    expect((await dashboardLink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    await expectNoHorizontalOverflow(page);

    // Settings account labels + spendable checkbox target.
    await page.goto('/settings?section=accounts');
    await page.getByRole('button', { name: '+ Add Account' }).click();
    const accountLabels = ['Account name', 'Starting balance', 'Rollup Group'];
    for (const labelText of accountLabels) {
      const label = page.locator('label', { hasText: labelText }).filter({ visible: true }).first();
      await expect(label).toBeVisible();
      const forId = await label.getAttribute('for');
      expect(forId).toBeTruthy();
      await expect(page.locator(`#${forId}`)).toBeVisible();
    }
    const spendableLabel = page
      .locator('label', { hasText: 'Include in Spendable Cash' })
      .filter({ visible: true })
      .first();
    expect((await spendableLabel.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    await page.getByLabel('Account Type').filter({ visible: true }).first().selectOption('credit_card');
    for (const labelText of [
      'Starting Amount Owed (₱)',
      'Credit Limit (₱)',
      'Statement Day (1–28)',
      'Payment Due Day (1–28)',
    ]) {
      const label = page.locator('label', { hasText: labelText }).filter({ visible: true }).first();
      await expect(label).toBeVisible();
      const forId = await label.getAttribute('for');
      expect(forId).toBeTruthy();
    }
    await expectNoHorizontalOverflow(page);

    // Category inline visible label.
    await page.goto('/settings?section=categories');
    await page.getByRole('button', { name: '+ Add Expense Category' }).click();
    const categoryLabel = page
      .locator('label', { hasText: 'Category name' })
      .filter({ visible: true })
      .first();
    await expect(categoryLabel).toBeVisible();
    const categoryFor = await categoryLabel.getAttribute('for');
    expect(categoryFor).toBeTruthy();
    await expect(page.locator(`#${categoryFor}`)).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // ManageTickers radio targets + visible labels.
    await page.route('**/phisix-api3.appspot.com/**', (route) => route.abort());
    await page.goto('/settings?section=stocks');
    await page.getByRole('button', { name: '+ Add Ticker' }).click();
    for (const radioName of ['Stock', 'Fund']) {
      const radioLabel = page
        .locator('label', { hasText: radioName })
        .filter({ visible: true })
        .first();
      expect((await radioLabel.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    }
    for (const labelText of ['Ticker', 'Name']) {
      const label = page.locator('label', { hasText: labelText }).filter({ visible: true }).first();
      await expect(label).toBeVisible();
      const forId = await label.getAttribute('for');
      expect(forId).toBeTruthy();
      await expect(page.locator(`#${forId}`)).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);

    // StockTransactionForm Buy/Sell and checkbox touch targets.
    await page.goto('/stocks?section=transactions');
    await page.getByRole('button', { name: '+ Add Transaction' }).click();
    for (const labelText of ['Buy', 'Sell']) {
      const radioLabel = page
        .locator('label', { hasText: labelText })
        .filter({ visible: true })
        .first();
      expect((await radioLabel.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    }
    const amountToggle = page
      .locator('label', { hasText: 'Enter by total amount' })
      .filter({ visible: true })
      .first();
    expect((await amountToggle.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    await expectNoHorizontalOverflow(page);

    // Available Balance sub-split inputs >=44px with >=8px gap.
    await page.goto('/available-balance');
    await expect(
      page.getByRole('link', { name: 'BPI Checking' }).filter({ visible: true }).first(),
    ).toBeVisible();
    const enableSubSplit = page
      .getByRole('button', { name: 'Enable sub-split' })
      .filter({ visible: true })
      .first();
    if ((await enableSubSplit.count()) > 0) {
      await enableSubSplit.click();
    }
    const subLabel = page.getByLabel('Sub-split label').filter({ visible: true }).first();
    const subAmount = page.getByLabel('Sub-split amount').filter({ visible: true }).first();
    await expect(subLabel).toBeVisible();
    const labelBox = await subLabel.boundingBox();
    const amountBox = await subAmount.boundingBox();
    expect(labelBox?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    expect(amountBox?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    if (labelBox && amountBox) {
      const gap = amountBox.x - (labelBox.x + labelBox.width);
      expect(gap).toBeGreaterThanOrEqual(7.5);
    }
    await expectNoHorizontalOverflow(page);
  }
});
