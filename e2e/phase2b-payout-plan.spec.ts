import { test, expect, type Page } from '@playwright/test';
import {
  seedIndexedDB,
  type SeedAccount,
  type SeedCategory,
  type SeedData,
  type SeedTransaction,
} from './fixtures';

// ============================================================
// Phase 2B — Rolling PayoutPlan, CC/BNPL Installment Bills & Legacy /payout
// ============================================================

const DESKTOP = { width: 1280, height: 800 } as const;
const MOBILE = { width: 390, height: 844 } as const;

type ViewportConfig = { name: string; width: number; height: number };
const VIEWPORTS: readonly ViewportConfig[] = [
  { name: 'desktop', ...DESKTOP },
  { name: 'mobile', ...MOBILE },
];

interface TypedSeedAccount extends SeedAccount {
  accountClass: 'asset' | 'liability';
  accountType:
    | 'cash'
    | 'bank'
    | 'ewallet'
    | 'savings'
    | 'investment'
    | 'receivable'
    | 'custodial'
    | 'other'
    | 'credit_card'
    | 'bnpl'
    | 'loan';
  includeInSpendableTotal: boolean;
  creditLimit: number | null;
  statementDay: number | null;
  paymentDueDay: number | null;
  rollupGroup: string | null;
}

interface SeedInstallmentBill {
  id: string;
  accountId: string;
  billingDay: number;
  purchaseDate: string;
  product: string;
  totalAmount: number | null;
  paidTerms: number;
  totalTerms: number | null;
  monthlyBill: number;
  sharedSplitRatio: number;
  active: boolean;
  notes: string | null;
  createdAt: number;
  updatedAt: number;
}

interface StoredPayoutPlan {
  id: string;
  payoutDate: string;
}

interface SeedPayoutPlan {
  id: string;
  payoutDate: string;
  label: string | null;
  incomeSources: Array<{ id: string; label: string; amount: number }>;
  allocations: Array<{
    id: string;
    label: string;
    accountId: string | null;
    amount: number;
    checked: boolean;
  }>;
  savingsSplits: Array<{
    id: string;
    accountId: string | null;
    label: string | null;
    pct: number;
    checked: boolean;
  }>;
  transferChecklistAccountId: string | null;
  notes: string | null;
  createdAt: number;
  updatedAt: number;
}

/**
 * Seed fixture data, then patch typed account metadata, optional
 * installment bills, and optional payout plans into IndexedDB, and reload
 * so app contexts read them.
 */
async function seedPhase2BIndexedDB(
  page: Page,
  data: {
    accounts: TypedSeedAccount[];
    categories: SeedCategory[];
    transactions: SeedTransaction[];
    bills?: SeedInstallmentBill[];
    payoutPlans?: SeedPayoutPlan[];
  }
): Promise<void> {
  const base: SeedData = {
    accounts: data.accounts.map(({ id, name, startingBalance }) => ({
      id,
      name,
      startingBalance,
    })),
    categories: data.categories,
    transactions: data.transactions,
  };
  await seedIndexedDB(page, base);

  await page.evaluate(
    async ({ typedAccounts, bills, payoutPlans }) => {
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
        const tx = db.transaction(
          ['accounts', 'installmentBills', 'payoutPlans'],
          'readwrite'
        );
        const accountStore = tx.objectStore('accounts');
        for (const account of typedAccounts) {
          const baseRecord = existing.find((row) => row.id === account.id) ?? {};
          accountStore.put({ ...baseRecord, ...account });
        }
        const billStore = tx.objectStore('installmentBills');
        for (const bill of bills) {
          billStore.put(bill);
        }
        const planStore = tx.objectStore('payoutPlans');
        for (const plan of payoutPlans) {
          planStore.put(plan);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });

      db.close();
    },
    {
      typedAccounts: data.accounts,
      bills: data.bills ?? [],
      payoutPlans: data.payoutPlans ?? [],
    }
  );

  // Reload so the app's transaction/account/plan contexts read the patched rows.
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

const SEED_CATEGORIES: SeedCategory[] = [
  { id: 'cat-savings-transfer', name: 'Savings Transfer', type: 'transaction' },
];

const SEED_ACCOUNTS: TypedSeedAccount[] = [
  {
    id: 'acct-card',
    name: 'BPI Visa',
    startingBalance: -2000,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    creditLimit: 50000,
    statementDay: 5,
    paymentDueDay: 25,
    rollupGroup: null,
  },
  {
    id: 'acct-bank',
    name: 'BPI Checking',
    startingBalance: 20000,
    accountClass: 'asset',
    accountType: 'bank',
    includeInSpendableTotal: true,
    creditLimit: null,
    statementDay: null,
    paymentDueDay: null,
    rollupGroup: null,
  },
  {
    id: 'acct-gotyme',
    name: 'GoTyme',
    startingBalance: 8000,
    accountClass: 'asset',
    accountType: 'bank',
    includeInSpendableTotal: true,
    creditLimit: null,
    statementDay: null,
    paymentDueDay: null,
    rollupGroup: null,
  },
  {
    id: 'acct-emergency',
    name: 'Emergency Fund',
    startingBalance: 10000,
    accountClass: 'asset',
    accountType: 'savings',
    includeInSpendableTotal: false,
    creditLimit: null,
    statementDay: null,
    paymentDueDay: null,
    rollupGroup: null,
  },
];

const ACTIVE_INSTALLMENT_BILL: SeedInstallmentBill = {
  id: 'bill-phone-installment',
  accountId: 'acct-card',
  billingDay: 5,
  purchaseDate: '2026-11-15',
  product: 'Phone 0% Installment',
  totalAmount: 48000,
  paidTerms: 2,
  totalTerms: 12,
  monthlyBill: 4000,
  sharedSplitRatio: 0.5,
  active: true,
  notes: null,
  createdAt: Date.UTC(2026, 10, 15),
  updatedAt: Date.UTC(2026, 10, 15),
};

async function seedBaseAccounts(
  page: Page,
  bills?: SeedInstallmentBill[],
  payoutPlans?: SeedPayoutPlan[]
): Promise<void> {
  await seedPhase2BIndexedDB(page, {
    accounts: SEED_ACCOUNTS,
    categories: SEED_CATEGORIES,
    transactions: [],
    bills,
    payoutPlans,
  });
}

function payoutColumn(page: Page, isoDate: string) {
  return page
    .locator('article[data-testid^="payout-column-"]')
    .filter({ hasText: isoDate });
}

async function selectMobileCycle(page: Page, label: string): Promise<void> {
  const cycleTabs = page.getByRole('tablist', { name: 'Select payout cycle' });
  if (await cycleTabs.isVisible()) {
    await cycleTabs.getByRole('tab').filter({ hasText: label }).click();
  }
}

// ============================================================
// Journey 1 — CC / BNPL Installment Bills (/plan?tab=bills)
// ============================================================

for (const viewport of VIEWPORTS) {
  test(`Journey 1 (${viewport.name}): CC/BNPL installment bills lifecycle`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await seedBaseAccounts(page);

    await page.goto('/plan?tab=bills');
    await expect(page.getByTestId('installment-bills-panel')).toBeVisible();

    // Open create modal — BPI Visa is the only liability account and its
    // statementDay 5 should auto-fill the billing day.
    await page.getByTestId('btn-add-bill').click();
    const dialog = page.getByRole('dialog', { name: 'Add Installment Bill' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('selected-account-type-pill')).toHaveText('Credit Card');
    await expect(dialog.locator('#installment-bill-billing-day')).toHaveValue('5');

    await dialog.locator('#installment-bill-product').fill('Phone 0% Installment');
    await dialog.locator('#installment-bill-monthly').fill('4000');
    await dialog.locator('#installment-bill-paid-terms').fill('2');
    await dialog.locator('#installment-bill-total-terms').fill('12');
    await dialog.locator('#installment-bill-custom-ratio').fill('0.5');

    await dialog.getByRole('button', { name: 'Add Bill', exact: true }).click();
    await expect(dialog).toBeHidden();

    const group = page.getByTestId('account-bills-group-acct-card');
    await expect(group).toBeVisible();
    await expect(page.getByTestId('account-billing-day-acct-card')).toHaveText('Every 5th');
    await expect(page.getByTestId('combined-monthly-total')).toHaveText('₱4,000.00');
    await expect(page.getByTestId('combined-half-total')).toHaveText('₱2,000.00');
    await expect(page.getByTestId('account-monthly-total-acct-card')).toHaveText('₱4,000.00');
    await expect(page.getByTestId('account-half-total-acct-card')).toHaveText('₱2,000.00');
    await expect(page.getByTestId('account-weekly-sinking-acct-card')).toContainText('₱1,000.00');
    await expect(page.getByTestId('account-footer-weekly-sinking-acct-card')).toHaveText(
      '₱1,000.00'
    );

    const storedBills = await getStoredRecords<SeedInstallmentBill>(
      page,
      'installmentBills'
    );
    const createdBill = storedBills.find(
      (bill) => bill.product === 'Phone 0% Installment'
    );
    expect(createdBill).toBeTruthy();
    const billId = createdBill!.id;
    expect(createdBill).toMatchObject({
      accountId: 'acct-card',
      billingDay: 5,
      monthlyBill: 4000,
      paidTerms: 2,
      totalTerms: 12,
      sharedSplitRatio: 0.5,
      active: true,
    });

    const termBadge = page.getByTestId(`term-badge-${billId}`);
    await expect(termBadge).toHaveText('2/12');

    // 1-tap "+1 Paid" advances the term and persists across reload.
    await page.getByTestId(`btn-mark-term-paid-${billId}`).click();
    await expect(termBadge).toHaveText('3/12');
    await expect(group.getByText('9 left')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('installment-bills-panel')).toBeVisible();
    await expect(page.getByTestId(`term-badge-${billId}`)).toHaveText('3/12');
    await expect.poll(async () => {
      const bills = await getStoredRecords<SeedInstallmentBill>(
        page,
        'installmentBills'
      );
      return bills.find((bill) => bill.id === billId)?.paidTerms;
    }).toBe(3);
  });
}

// ============================================================
// Journey 2 — Rolling PayoutPlan + Linked Sinking + Clone + Prefill
// ============================================================

for (const viewport of VIEWPORTS) {
  test(`Journey 2 (${viewport.name}): rolling payout plan, clone and transfer prefill`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await seedBaseAccounts(page, [ACTIVE_INSTALLMENT_BILL]);

    await page.goto('/plan?tab=payout');
    await expect(page.getByTestId('payout-plan-board')).toBeVisible();
    await expect(page.getByText('No payout cycles yet')).toBeVisible();

    await page.getByTestId('btn-new-payout').click();
    const dialog = page.getByTestId('payout-editor-modal');
    await expect(dialog).toBeVisible();

    await dialog.getByTestId('payout-date-input').fill('2026-12-15');
    await dialog.getByTestId('payout-transfer-account-select').selectOption('acct-gotyme');

    // Income: Salary 20,000.
    await dialog.getByTestId('income-label-0').fill('Salary');
    await dialog.getByTestId('income-amount-0').fill('20000');

    // Fixed allocation: Rent 5,000, fraction 2/4, included in transfer checklist.
    await dialog.getByTestId('allocation-label-0').fill('Rent');
    await dialog.getByTestId('allocation-account-0').selectOption('acct-bank');
    await dialog.getByTestId('allocation-amount-0').fill('5000');
    await dialog.getByTestId('allocation-fraction-0').fill('2/4');
    await dialog.getByTestId('allocation-transfer-0').check();

    // Linked allocation: BPI Visa installments -> auto weekly sinking (4,000 ÷ 4 = 1,000).
    await dialog.getByTestId('btn-add-allocation').click();
    await dialog.getByTestId('allocation-label-1').fill('BPI Visa Installment');
    await dialog.getByTestId('allocation-account-1').selectOption('acct-gotyme');
    await dialog.getByTestId('allocation-link-1').selectOption('acct-card');
    await expect(dialog.getByTestId('allocation-amount-1')).toBeDisabled();
    await expect(dialog.getByTestId('allocation-amount-1')).toHaveAttribute(
      'placeholder',
      'Auto (÷4)'
    );
    await dialog.getByTestId('allocation-transfer-1').check();

    // Savings split: Emergency Fund 50%.
    await dialog.getByTestId('btn-add-savings').click();
    await dialog.getByTestId('savings-account-0').selectOption('acct-emergency');
    await dialog.getByTestId('savings-pct-0').fill('50');

    await dialog.getByTestId('btn-save-payout').click();
    await expect(dialog).toBeHidden();

    const original = payoutColumn(page, '2026-12-15').first();
    await expect(original).toBeVisible();
    await expect(original).toContainText('Dec 15, 2026');
    await expect(original.getByTestId('total-income-value')).toHaveText('₱20,000.00');
    await expect(original.getByTestId('total-expenses-value')).toHaveText('₱6,000.00');
    await expect(original.getByTestId('net-savings-value')).toHaveText('+₱14,000.00');
    await expect(original.getByTestId('transfer-checklist-total')).toHaveText('₱6,000.00');
    await expect(original.getByText('Transfer to GoTyme')).toBeVisible();

    const allocationsSection = original.locator(
      'section[aria-label="Bill allocations"]'
    );
    await expect(allocationsSection.getByText('GoTyme', { exact: true })).toBeVisible();

    const rentRow = allocationsSection.locator('li').filter({ hasText: 'Rent' });
    await expect(rentRow).toContainText('2/4');
    await expect(rentRow).toContainText('₱5,000.00');

    const linkedRow = allocationsSection
      .locator('li')
      .filter({ hasText: 'BPI Visa Installment' });
    await expect(linkedRow).toContainText('₱1,000.00');
    await expect(linkedRow).toContainText('Linked CC/BNPL (÷4)');

    const savingsSection = original.locator(
      'section[aria-label="Net savings and auto-split"]'
    );
    const emergencyRow = savingsSection
      .locator('li')
      .filter({ hasText: 'Emergency Fund' });
    await expect(emergencyRow).toContainText('50%');
    await expect(emergencyRow).toContainText('₱7,000.00');

    // Inline allocation checkbox toggles and persists across reload.
    const rentCheckbox = original.getByLabel('Mark Rent as done');
    await expect(rentCheckbox).not.toBeChecked();
    await rentCheckbox.click();
    await expect(rentCheckbox).toBeChecked();
    await expect(original.getByTestId('transfer-checklist-count')).toContainText('1 / 2');

    await page.reload();
    await expect(page.getByTestId('payout-plan-board')).toBeVisible();
    const reloadedOriginal = payoutColumn(page, '2026-12-15').first();
    await expect(reloadedOriginal).toBeVisible();
    await expect(reloadedOriginal.getByLabel('Mark Rent as done')).toBeChecked();
    await expect(
      reloadedOriginal
        .locator('section[aria-label="Bill allocations"]')
        .locator('li')
        .filter({ hasText: 'Rent' })
    ).toContainText('₱5,000.00');

    // Clone +7d -> 2026-12-22, fraction 2/4 -> 3/4, checkboxes reset.
    await reloadedOriginal.getByTestId('btn-payout-actions').click();
    await reloadedOriginal.getByTestId('btn-clone-payout').click();
    await expect
      .poll(async () => {
        const plans = await getStoredRecords<StoredPayoutPlan>(page, 'payoutPlans');
        return plans.length;
      })
      .toBe(2);
    await expect(
      page.locator('article[data-testid^="payout-column-"]')
    ).toHaveCount(2);

    await selectMobileCycle(page, 'Dec 22, 2026');
    const cloned = payoutColumn(page, '2026-12-22').first();
    await expect(cloned).toBeVisible();
    await expect(cloned.getByText('2026-12-22', { exact: true })).toBeVisible();
    const clonedAllocations = cloned.locator(
      'section[aria-label="Bill allocations"]'
    );
    const clonedRentRow = clonedAllocations.locator('li').filter({ hasText: 'Rent' });
    await expect(clonedRentRow).toContainText('3/4');
    await expect(clonedRentRow).toContainText('₱5,000.00');
    await expect(
      clonedAllocations.locator('li').filter({ hasText: 'BPI Visa Installment' })
    ).toContainText('₱1,000.00');
    await expect(cloned.getByLabel('Mark Rent as done')).not.toBeChecked();
    await expect(
      cloned.getByLabel('Mark BPI Visa Installment as done')
    ).not.toBeChecked();
    await expect(cloned.getByTestId('transfer-checklist-total')).toHaveText('₱6,000.00');

    // Original column keeps its checked state and 2/4 fraction.
    await selectMobileCycle(page, 'Dec 15, 2026');
    const originalAfterClone = payoutColumn(page, '2026-12-15').first();
    await expect(originalAfterClone).toBeVisible();
    await expect(
      originalAfterClone
        .locator('section[aria-label="Bill allocations"]')
        .locator('li')
        .filter({ hasText: 'Rent' })
    ).toContainText('2/4');
    await expect(originalAfterClone.getByLabel('Mark Rent as done')).toBeChecked();

    // 1-tap Prefill Transfer opens QuickAddSheet prefilled, no auto-post.
    await originalAfterClone.getByTestId('btn-prefill-transfer').click();
    const quickAdd = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(quickAdd).toBeVisible();
    await expect(
      quickAdd
        .getByRole('group', { name: 'Transaction type' })
        .getByRole('button', { name: 'Transfer', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(quickAdd.getByLabel('Amount')).toHaveValue('6000.00');
    await expect(
      quickAdd
        .getByRole('group', { name: 'To Account' })
        .getByRole('button', { name: 'GoTyme', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');
    const storedTransactions = await getStoredRecords<Record<string, unknown>>(
      page,
      'transactions'
    );
    expect(storedTransactions).toHaveLength(0);
  });
}

// ============================================================
// Journey 2B — 4-column desktop titles & payout overflow menu
// ============================================================

test('desktop 4-cycle board keeps payout titles untruncated and uses accessible overflow menu actions', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  const confirmDialogs: string[] = [];
  page.on('dialog', async (dialog) => {
    confirmDialogs.push(dialog.message());
    await dialog.dismiss();
  });

  const longLabels = [
    '1st Cutoff — Dec 15 Payout',
    '2nd Cutoff — Dec 22 Payout',
    '3rd Cutoff — Dec 29 Payout',
    '4th Cutoff — Jan 5 Payout',
  ];
  const payoutDates = [
    '2026-12-15',
    '2026-12-22',
    '2026-12-29',
    '2027-01-05',
  ];
  const seededPlans: SeedPayoutPlan[] = payoutDates.map((payoutDate, index) => ({
    id: `plan-long-${index + 1}`,
    payoutDate,
    label: longLabels[index],
    incomeSources: [
      { id: `inc-long-${index + 1}`, label: 'Salary', amount: 20000 },
    ],
    allocations: [],
    savingsSplits: [],
    transferChecklistAccountId: null,
    notes: null,
    createdAt: Date.UTC(2026, 11, 1, 0, index),
    updatedAt: Date.UTC(2026, 11, 1, 0, index),
  }));

  await seedBaseAccounts(page, undefined, seededPlans);
  await page.goto('/plan?tab=payout');
  await expect(page.getByTestId('payout-plan-board')).toBeVisible();

  const columns = page.locator('article[data-testid^="payout-column-"]');
  await expect(columns).toHaveCount(4);
  const titles = page.getByTestId('payout-card-title');
  await expect(titles).toHaveCount(4);

  for (let index = 0; index < longLabels.length; index++) {
    const title = titles.nth(index);
    await expect(title).toHaveText(longLabels[index]);
    await expect(title).toBeVisible();
    const layout = await title.evaluate((element) => {
      const style = window.getComputedStyle(element);
      return {
        textOverflow: style.textOverflow,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      };
    });
    expect(layout.textOverflow).not.toBe('ellipsis');
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + 1);
  }

  const targetColumn = columns.first();
  const trigger = targetColumn.getByTestId('btn-payout-actions');
  await trigger.click();
  const menu = targetColumn.getByRole('menu');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(menu).toBeVisible();
  await targetColumn.getByTestId('btn-delete-payout').click();
  await expect(targetColumn.getByTestId('btn-confirm-delete-payout')).toBeVisible();
  await expect(
    targetColumn.getByTestId('btn-cancel-delete-payout')
  ).toBeFocused();
  await targetColumn.getByTestId('btn-cancel-delete-payout').click();
  await expect(
    targetColumn.getByTestId('btn-cancel-delete-payout')
  ).toBeHidden();
  await expect(columns).toHaveCount(4);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(menu).toBeVisible();
  await targetColumn.getByTestId('btn-delete-payout').click();
  await targetColumn.getByTestId('btn-confirm-delete-payout').click();
  await expect(columns).toHaveCount(3);
  await expect(
    page.locator('article[data-testid="payout-column-plan-long-1"]')
  ).toHaveCount(0);
  await expect
    .poll(async () => {
      const plans = await getStoredRecords<StoredPayoutPlan>(page, 'payoutPlans');
      return plans.length;
    })
    .toBe(3);
  expect(confirmDialogs).toEqual([]);
});

// ============================================================
// Journey 3 — Legacy /payout compatibility (desktop)
// ============================================================

test('Journey 3 (desktop): legacy standalone /payout calculator and banner link', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await seedBaseAccounts(page);

  await page.goto('/payout');
  await expect(page.getByLabel('Total Amount')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save Payout' })).toBeVisible();
  await expect(
    page.getByText(/Looking for the new Rolling Payout Plan/)
  ).toBeVisible();

  const planLink = page.getByRole('link', { name: /Open Plan .* Payout/ });
  await expect(planLink).toBeVisible();
  await expect(planLink).toHaveAttribute('href', /^\/plan\/?\?tab=payout$/);

  await planLink.click();
  await expect(page).toHaveURL(/\/plan\/?\?tab=payout$/);
  await expect(page.getByTestId('payout-plan-board')).toBeVisible();
});

test('Payout editor stays within 90dvh with visible sticky footer at 390x844 and 320x640', async ({
  page,
}) => {
  await seedBaseAccounts(page);
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ] as const) {
    await page.setViewportSize(viewport);
    await page.goto('/plan?tab=payout');
    await expect(page.getByTestId('payout-plan-board')).toBeVisible();
    await page.getByTestId('btn-new-payout').click();
    const dialog = page.getByTestId('payout-editor-modal');
    await expect(dialog).toBeVisible();

    const box = await dialog.boundingBox();
    expect(box).toBeTruthy();
    expect((box?.height ?? 0)).toBeLessThanOrEqual(viewport.height * 0.9 + 2);
    expect((box?.y ?? 0)).toBeGreaterThanOrEqual(0);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport.height + 1);

    const footer = page.getByTestId('payout-editor-footer');
    await expect(footer).toBeVisible();
    const save = page.getByTestId('btn-save-payout');
    await expect(save).toBeVisible();
    const saveBox = await save.boundingBox();
    expect(saveBox).toBeTruthy();
    expect((saveBox?.y ?? 0) + (saveBox?.height ?? 0)).toBeLessThanOrEqual(viewport.height + 1);

    const layout = await dialog.evaluate((root) => {
      const body = root.querySelector('[data-testid="payout-editor-scroll-body"]');
      const footerEl = root.querySelector('[data-testid="payout-editor-footer"]');
      return {
        inBody: Boolean(body && footerEl && body.contains(footerEl)),
        overflowY: body ? getComputedStyle(body).overflowY : '',
        scrollTop: body ? (body as HTMLElement).scrollTop : -1,
      };
    });
    expect(layout.inBody).toBe(false);
    expect(layout.overflowY).toBe('auto');
    expect(layout.scrollTop).toBe(0);

    const dateInput = page.getByTestId('payout-date-input');
    const dateBox = await dateInput.boundingBox();
    expect(dateBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
});
