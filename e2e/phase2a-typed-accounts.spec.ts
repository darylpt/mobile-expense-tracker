import { test, expect, type Page } from '@playwright/test';
import { seedIndexedDB, type SeedCategory, type SeedData, type SeedTransaction } from './fixtures';

// ============================================================
// Phase 2A — Typed accounts, custodial exclusion, credit cards & Pay Card
// ============================================================

const DESKTOP = { width: 1280, height: 800 } as const;
const MOBILE = { width: 390, height: 844 } as const;

type ViewportConfig = { name: string; width: number; height: number };
const VIEWPORTS: readonly ViewportConfig[] = [
  { name: 'desktop', ...DESKTOP },
  { name: 'mobile', ...MOBILE },
];

interface TypedSeedAccount {
  id: string;
  name: string;
  startingBalance: number;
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

interface TypedSeedData {
  accounts: TypedSeedAccount[];
  categories: SeedCategory[];
  transactions: SeedTransaction[];
}

interface StoredAccountRecord extends Partial<TypedSeedAccount> {
  id: string;
  name: string;
  startingBalance: number;
}

function currentMonthDate(day: number): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-${String(day).padStart(2, '0')}`;
}

/** Seed fixture data first, then patch typed account metadata onto its records. */
async function seedTypedIndexedDB(page: Page, data: TypedSeedData): Promise<void> {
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
        const baseRecord = existing.find((row) => row.id === account.id) ?? {};
        store.put({ ...baseRecord, ...account });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, data.accounts);

  // Reload so the app's transaction/account contexts read the patched typed rows.
  await page.goto('/');
}

async function getStoredAccounts(page: Page): Promise<StoredAccountRecord[]> {
  return await page.evaluate(async () => {
    return await new Promise<StoredAccountRecord[]>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('accounts', 'readonly');
        const getAll = tx.objectStore('accounts').getAll();
        getAll.onerror = () => reject(getAll.error);
        getAll.onsuccess = () => {
          db.close();
          resolve(getAll.result as StoredAccountRecord[]);
        };
      };
    });
  });
}

async function expectStoredAccount(
  page: Page,
  name: string,
  expected: Record<string, unknown>
): Promise<void> {
  await expect
    .poll(async () => {
      const accounts = await getStoredAccounts(page);
      return accounts.find((account) => account.name === name) ?? null;
    })
    .toMatchObject(expected);
}

/** Open Settings -> Accounts, handling the mobile hub drill-down. */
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

function visibleAccountField(page: Page, selector: string) {
  return page.locator(`${selector}:visible`).first();
}

async function addTypedAccount(
  page: Page,
  input: {
    name: string;
    accountTypeLabel: string;
    startingBalanceLabel: RegExp;
    startingBalance: string;
    creditLimit?: string;
    statementDay?: string;
    paymentDueDay?: string;
    rollupGroup?: string;
  }
): Promise<void> {
  // Retry the first click until hydration has attached handlers on cold starts.
  await expect(async () => {
    const nameField = visibleAccountField(page, 'input[aria-label="Account name"]');
    if (!(await nameField.isVisible())) {
      await page.getByRole('button', { name: /Add Account/i }).filter({ visible: true }).click();
    }
    await expect(nameField).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15000 });

  await visibleAccountField(page, 'input[aria-label="Account name"]').fill(input.name);
  await visibleAccountField(page, 'select[aria-label="Account Type"]').selectOption({
    label: input.accountTypeLabel,
  });
  await page
    .getByLabel(input.startingBalanceLabel)
    .filter({ visible: true })
    .last()
    .fill(input.startingBalance);

  if (input.creditLimit !== undefined) {
    await visibleAccountField(page, 'input[aria-label="Credit Limit (₱)"]').fill(input.creditLimit);
  }
  if (input.statementDay !== undefined) {
    await visibleAccountField(page, 'input[aria-label="Statement Day (1–28)"]').fill(input.statementDay);
  }
  if (input.paymentDueDay !== undefined) {
    await visibleAccountField(page, 'input[aria-label="Payment Due Day (1–28)"]').fill(
      input.paymentDueDay
    );
  }
  if (input.rollupGroup !== undefined) {
    await visibleAccountField(page, 'input[aria-label="Rollup Group"]').fill(input.rollupGroup);
  }

  await page.getByRole('button', { name: /^Save$/ }).filter({ visible: true }).click();
  await expect(
    page.getByText(input.name, { exact: true }).filter({ visible: true }).first()
  ).toBeVisible();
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

const TYPED_SEED_ACCOUNTS: TypedSeedAccount[] = [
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
    id: 'acct-custodial',
    name: 'Shared Bucket',
    startingBalance: 10000,
    accountClass: 'asset',
    accountType: 'custodial',
    includeInSpendableTotal: false,
    creditLimit: null,
    statementDay: null,
    paymentDueDay: null,
    rollupGroup: 'Combined Bank',
  },
  {
    id: 'acct-savings',
    name: 'Maya Savings',
    startingBalance: 15000,
    accountClass: 'asset',
    accountType: 'savings',
    includeInSpendableTotal: false,
    creditLimit: null,
    statementDay: null,
    paymentDueDay: null,
    rollupGroup: null,
  },
];

const TYPED_SEED_CATEGORIES: SeedCategory[] = [
  { id: 'cat-dining', name: 'Dining', type: 'expense' },
  { id: 'cat-card-payment', name: 'Card Payment', type: 'transaction' },
];

// ============================================================
// Journey 1 — Settings Typed Account Creation
// ============================================================

for (const viewport of VIEWPORTS) {
  test(`Journey 1 (${viewport.name}): Settings creates typed credit card and custodial accounts`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await openSettingsAccounts(page);

    await addTypedAccount(page, {
      name: 'BPI Visa',
      accountTypeLabel: 'Credit Card',
      startingBalanceLabel: /^Starting Amount Owed \(₱\)$/,
      startingBalance: '5000',
      creditLimit: '50000',
      statementDay: '5',
      paymentDueDay: '25',
    });

    await expectStoredAccount(page, 'BPI Visa', {
      startingBalance: -5000,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 50000,
      statementDay: 5,
      paymentDueDay: 25,
      rollupGroup: null,
    });

    await addTypedAccount(page, {
      name: 'Shared Bucket',
      accountTypeLabel: 'Custodial / Shared',
      startingBalanceLabel: /^Starting balance$/,
      startingBalance: '10000',
      rollupGroup: 'Bank + Shared',
    });

    await expectStoredAccount(page, 'Shared Bucket', {
      startingBalance: 10000,
      accountClass: 'asset',
      accountType: 'custodial',
      includeInSpendableTotal: false,
      rollupGroup: 'Bank + Shared',
    });
  });
}

// ============================================================
// Journey 2 — Credit Card Purchase & 1-Tap Pay Card
// ============================================================

for (const viewport of VIEWPORTS) {
  test(`Journey 2 (${viewport.name}): Overview balance sheet and 1-tap Pay Card transfer`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await seedTypedIndexedDB(page, {
      accounts: TYPED_SEED_ACCOUNTS,
      categories: TYPED_SEED_CATEGORIES,
      transactions: [
        {
          amount: 850,
          date: currentMonthDate(15),
          type: 'expense',
          category: 'Dining',
          fromAccount: 'acct-card',
          toAccount: null,
          description: 'Team dinner',
        },
      ],
    });

    // Overview balance-sheet totals before paying the card.
    await expectLabeledAmount(page, /^Spendable Cash$/, '₱20,000.00');
    await expectLabeledAmount(page, /^Credit (?:Owed|& Payables)$/, '₱2,850.00');
    await expectLabeledAmount(page, /^Net Worth$/, '₱32,150.00');
    await expectLabeledAmount(page, /^Expenses$/, '₱850.00');

    // Accounts hub -> Pay Card -> prefilled transfer.
    await page.goto('/accounts');
    await expect(
      page.getByRole('heading', { name: 'Credit Cards & Payables', exact: true })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Pay Card', exact: true }).click();

    const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Amount').fill('2850');
    await dialog
      .getByRole('group', { name: 'From Account' })
      .getByRole('button', { name: 'BPI Checking', exact: true })
      .click();
    await expect(
      dialog
        .getByRole('group', { name: 'To Account' })
        .getByRole('button', { name: 'BPI Visa', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');
    await dialog.getByRole('button', { name: 'Save Transfer' }).click();
    await expect(dialog).toBeHidden();

    // Bank reduced by payment; card owed cleared.
    const checkingCard = page
      .locator('article')
      .filter({ has: page.getByRole('heading', { name: 'BPI Checking', exact: true }) })
      .first();
    await expect(checkingCard).toContainText('₱17,150.00');
    const visaCard = page
      .locator('article')
      .filter({ has: page.getByRole('heading', { name: 'BPI Visa', exact: true }) })
      .first();
    await expect(visaCard).toContainText('₱0.00');

    // Monthly Expenses stays at the original charge (zero double-count).
    await page.goto('/');
    await expectLabeledAmount(page, /^Expenses$/, '₱850.00');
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
          return transactions.some(
            (tx) =>
              tx.type === 'transaction' &&
              tx.fromAccount === 'acct-bank' &&
              tx.toAccount === 'acct-card' &&
              tx.amount === 2850
          );
        })
      )
      .toBe(true);
  });
}

// ============================================================
// Journey 3 — Credit Card Passbook Detail (desktop statement headers)
// ============================================================

const JOURNEY3_SEED: TypedSeedData = {
  accounts: [TYPED_SEED_ACCOUNTS[0], TYPED_SEED_ACCOUNTS[1]],
  categories: TYPED_SEED_CATEGORIES,
  transactions: [
    {
      amount: 850,
      date: currentMonthDate(10),
      type: 'expense',
      category: 'Dining',
      fromAccount: 'acct-card',
      toAccount: null,
      description: 'Dinner',
    },
    {
      amount: 500,
      date: currentMonthDate(15),
      type: 'transaction',
      category: 'Card Payment',
      fromAccount: 'acct-bank',
      toAccount: 'acct-card',
      description: 'Pay BPI Visa',
    },
  ],
};

test('Journey 3 (desktop): Credit card passbook consumer and accounting headers', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await seedTypedIndexedDB(page, JOURNEY3_SEED);

  await page.goto('/accounts/detail/?id=acct-card');

  // Consumer liability headers and positive Amount Owed running balances.
  await expect(page.getByRole('columnheader', { name: 'Charge', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Payment', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Owed', exact: true })).toBeVisible();

  const chargeRow = page.locator('tbody tr').filter({ hasText: 'Dinner' }).first();
  await expect(chargeRow).toContainText('₱2,850.00');
  const paymentRow = page.locator('tbody tr').filter({ hasText: 'Pay BPI Visa' }).first();
  await expect(paymentRow).toContainText('₱2,350.00');
  await expect(page.getByText('-₱2,850.00')).toHaveCount(0);
  await expect(page.getByText('-₱2,350.00')).toHaveCount(0);

  // Accounting mode: Credit (Charge) / Debit (Pay) / Owed + liability legend.
  await page
    .getByRole('group', { name: 'Column label mode' })
    .getByRole('button', { name: 'Debit / Credit' })
    .click();
  await expect(
    page.getByRole('columnheader', { name: 'Credit (Charge)', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('columnheader', { name: 'Debit (Pay)', exact: true })
  ).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Owed', exact: true })).toBeVisible();
  await expect(
    page.getByText(/Liability account: Credit increases amount owed, Debit decreases amount owed/i)
  ).toBeVisible();
});

test('Journey 3 (mobile): Credit card passbook shows positive owed balances and liability legend', async ({
  page,
}) => {
  await page.setViewportSize(MOBILE);
  await seedTypedIndexedDB(page, JOURNEY3_SEED);

  await page.goto('/accounts/detail/?id=acct-card');

  await expect(page.getByText('Opening Owed').first()).toBeVisible();
  await expect(page.getByText('Closing Owed').first()).toBeVisible();
  await expect(page.getByText('Bal: ₱2,850.00').first()).toBeVisible();
  await expect(page.getByText('Bal: ₱2,350.00').first()).toBeVisible();
  await expect(page.getByText('-₱2,850.00')).toHaveCount(0);
  await expect(page.getByText('-₱2,350.00')).toHaveCount(0);

  await page
    .getByRole('group', { name: 'Column label mode' })
    .getByRole('button', { name: 'Debit / Credit' })
    .click();
  await expect(
    page.getByText(/Liability account: Credit increases amount owed, Debit decreases amount owed/i)
  ).toBeVisible();
});

// ============================================================
// v0.32.0 Design Checker — KPI wrapping, reconciliation siblings
// ============================================================

const LARGE_BALANCE_ACCOUNTS: TypedSeedAccount[] = [
  {
    id: 'acct-bank',
    name: 'BPI Checking',
    startingBalance: 157250,
    accountClass: 'asset',
    accountType: 'bank',
    includeInSpendableTotal: true,
    creditLimit: null,
    statementDay: null,
    paymentDueDay: null,
    rollupGroup: null,
  },
  {
    id: 'acct-card',
    name: 'BPI Credit Card',
    startingBalance: -38000,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    creditLimit: 100000,
    statementDay: 5,
    paymentDueDay: 25,
    rollupGroup: null,
  },
];

async function expectSingleLineNoOverflow(locator: import('@playwright/test').Locator) {
  const metrics = await locator.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = Array.from(range.getClientRects()).filter(
      (rect) => rect.width > 0 && rect.height > 0
    );
    const top = rects.length ? Math.min(...rects.map((rect) => rect.top)) : 0;
    const bottom = rects.length ? Math.max(...rects.map((rect) => rect.bottom)) : 0;
    const style = getComputedStyle(el);
    const lineHeight =
      parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
    return {
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      contentHeight: bottom - top,
      lineHeight,
    };
  });
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
  expect(metrics.contentHeight).toBeLessThanOrEqual(metrics.lineHeight * 1.5 + 2);
}

test('Accounts KPI and passbook Statement Summary figures stay single-line and unclipped at 320 and 390', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await seedTypedIndexedDB(page, {
    accounts: LARGE_BALANCE_ACCOUNTS,
    categories: [],
    transactions: [],
  });
  for (const width of [320, 390] as const) {
    await page.setViewportSize({ width, height: 800 });

    await page.goto('/accounts');
    await expect(page.getByRole('heading', { name: 'Credit Cards & Payables' })).toBeVisible();
    for (const label of ['Spendable Cash', 'Credit Owed', 'Savings & Goals', 'Net Worth']) {
      const value = page.getByText(label, { exact: true }).locator('xpath=following-sibling::p[1]');
      await expect(value).toBeVisible();
      await expectSingleLineNoOverflow(value);
    }
    let overflow = await page.evaluate(() => ({
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
    }));
    expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);

    await page.goto('/accounts/detail/?id=acct-bank');
    for (const label of ['Opening Balance', 'Inflow', 'Outflow', 'Closing Balance']) {
      const value = page
        .getByText(label, { exact: true })
        .filter({ visible: true })
        .first()
        .locator('xpath=following-sibling::p[1]');
      await expect(value).toBeVisible();
      await expectSingleLineNoOverflow(value);
    }
    overflow = await page.evaluate(() => ({
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
    }));
    expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);

    await page.goto('/accounts/detail/?id=acct-card');
    for (const label of ['Opening Owed', 'Closing Owed']) {
      const value = page
        .getByText(label, { exact: true })
        .filter({ visible: true })
        .first()
        .locator('xpath=following-sibling::p[1]');
      await expect(value).toBeVisible();
      await expect(value).toContainText('₱38,000.00');
      await expectSingleLineNoOverflow(value);
    }
  }
});

test('Reconcile tab list and drawer keep pristine rows neutral and show positive liability expected/current', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedTypedIndexedDB(page, {
    accounts: LARGE_BALANCE_ACCOUNTS,
    categories: [],
    transactions: [],
  });

  await page.goto('/accounts?tab=reconcile');
  await expect(page.getByTestId('reconcile-row-acct-card')).toBeVisible();

  // Pristine asset row: neutral — difference/status, no fabricated shortage.
  const bankRow = page.getByTestId('reconcile-row-acct-bank');
  await expect(bankRow).toContainText('Expected: ₱157,250.00');
  await expect(bankRow).toContainText('Current: —');
  await expect(page.getByTestId('reconcile-diff-acct-bank')).toHaveText('—');
  await expect(page.getByTestId('reconcile-status-acct-bank')).toHaveText('—');
  await expect(bankRow).not.toContainText('shortage');

  // Liability row displays positive Expected Owed, never raw negative expected,
  // and stays neutral until entered (no green surplus).
  const cardRow = page.getByTestId('reconcile-row-acct-card');
  await expect(cardRow).toContainText('Expected Owed: ₱38,000.00');
  await expect(cardRow).not.toContainText('-₱38,000.00');
  await expect(cardRow).toContainText('Current: —');
  await expect(page.getByTestId('reconcile-diff-acct-card')).toHaveText('—');
  await expect(cardRow).not.toContainText('surplus');

  // Drawer for the pristine selected account shows neutral current/difference
  // and hides Post Adjustment until valid entry.
  const drawer = page.locator('section[aria-label="Reconcile BPI Checking"]');
  await expect(drawer).toBeVisible();
  const input = drawer.getByLabel('Current balance for BPI Checking');
  await expect(input).toHaveAttribute('placeholder', 'Enter balance');
  await expect(input).toHaveValue('');
  await expect(drawer.getByTestId('reconcile-current-value')).toHaveText('—');
  await expect(drawer.getByTestId('reconcile-difference-value')).toHaveText('—');
  await expect(drawer.getByTestId('btn-post-adjustment')).toHaveCount(0);

  await input.fill('150000');
  await expect(drawer.getByTestId('reconcile-difference-value')).toHaveText('-₱7,250.00');
  await expect(drawer.getByTestId('btn-post-adjustment')).toBeVisible();

  // Selecting the liability row uses owed-positive placeholder and writes canonical sign.
  await cardRow.click();
  const cardDrawer = page.locator('section[aria-label="Reconcile BPI Credit Card"]');
  await expect(cardDrawer).toBeVisible();
  const cardInput = cardDrawer.getByLabel('Current owed for BPI Credit Card');
  await expect(cardInput).toHaveAttribute('placeholder', 'Enter owed');
  await cardInput.fill('39000');
  await expect(cardDrawer.getByTestId('reconcile-difference-value')).toHaveText('-₱1,000.00');
  await expect.poll(async () =>
    page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('expense-tracker-db');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise<number | null>((resolve, reject) => {
          const tx = db.transaction('balanceSnapshots', 'readonly');
          const request = tx.objectStore('balanceSnapshots').get('acct-card');
          request.onsuccess = () => resolve((request.result as { value?: number } | undefined)?.value ?? null);
          request.onerror = () => reject(request.error);
        });
      } finally {
        db.close();
      }
    })
  ).toBe(-39000);
});

test('overpaid liability detail aligns KPI Credit badge left and keeps it single-line/no-overflow at 320/390/768/1280', async ({
  page,
}) => {
  const OVERPAID_CARD: TypedSeedAccount[] = [
    {
      id: 'acct-overpaid',
      name: 'BPI Rewards Card',
      startingBalance: 1250,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 50000,
      statementDay: 5,
      paymentDueDay: 25,
      rollupGroup: null,
    },
  ];
  await seedTypedIndexedDB(page, {
    accounts: OVERPAID_CARD,
    categories: [],
    transactions: [],
  });

  for (const viewport of [
    { width: 320, height: 640 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1280, height: 900 },
  ] as const) {
    await page.setViewportSize(viewport);
    await page.goto('/accounts/detail/?id=acct-overpaid');

    for (const label of ['Opening Owed', 'Closing Owed']) {
      const labelEl = page
        .getByText(label, { exact: true })
        .filter({ visible: true })
        .first();
      await expect(labelEl).toBeVisible();
      const value = labelEl.locator('xpath=following-sibling::p[1]');
      await expect(value).toBeVisible();
      await expect(value).toContainText('₱0.00');
      await expect(value).toContainText('Credit ₱1,250.00');
      await expectSingleLineNoOverflow(value);
      const badgeMetrics = await value.evaluate((el) => {
        const outer = el.querySelector('span.inline-flex') as HTMLElement | null;
        const badges = Array.from(el.querySelectorAll('span')).filter((span) =>
          span.textContent?.trim().startsWith('Credit ₱1,250.00'),
        );
        const badge = badges[badges.length - 1] as HTMLElement | undefined;
        return {
          justify: outer ? getComputedStyle(outer).justifyContent : '',
          badgeHeight: badge ? badge.getBoundingClientRect().height : 0,
          outerLeft: outer ? outer.getBoundingClientRect().left : -1,
          valueLeft: el.getBoundingClientRect().left,
        };
      });
      expect(badgeMetrics.justify).toBe('flex-start');
      expect(badgeMetrics.badgeHeight).toBeGreaterThan(0);
      expect(badgeMetrics.badgeHeight).toBeLessThanOrEqual(24);
      expect(badgeMetrics.outerLeft - badgeMetrics.valueLeft).toBeLessThanOrEqual(2);
      const overflow = await page.evaluate(() => ({
        docScroll: document.documentElement.scrollWidth,
        docClient: document.documentElement.clientWidth,
      }));
      expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);
    }
  }
});
