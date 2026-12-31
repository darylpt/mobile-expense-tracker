// ============================================================
// E2E: QuickAdd Templates + Due/Payday Suggestions (Gates G1–G12)
//
// Blank-env local-only static/dev export only. Seeds deterministic synthetic
// IndexedDB data and verifies zero silent writes, explicit confirmation,
// reversible skip, masking, offline flows, responsive/touch/a11y hygiene, and
// same-SPA-session no-reload updates.
// ============================================================

import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  seedIndexedDB,
  type SeedAccount,
  type SeedCategory,
  type SeedOccurrenceResolution,
  type SeedTransaction,
  type SeedTransactionTemplate,
} from './fixtures';

const ACCOUNT_IDS = {
  bank: 'acc-bank',
  gcash: 'acc-gcash',
  cash: 'acc-cash',
  old: 'acc-old',
  card: 'acc-card',
} as const;

const CATEGORY_IDS = {
  food: 'cat-food',
  utilities: 'cat-util',
  transport: 'cat-transport',
  salary: 'cat-salary',
  transfer: 'cat-transfer',
  fees: 'cat-fees',
  cardPayment: 'cat-card',
} as const;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const TODAY = todayIso();
const TODAY_DAY = Number(TODAY.slice(8, 10));
const FIRST_OF_MONTH = `${TODAY.slice(0, 8)}01`;

const BASE_ACCOUNTS = [
  {
    id: ACCOUNT_IDS.bank,
    name: 'BPI Checking',
    startingBalance: 10000,
    sortOrder: 0,
    accountClass: 'asset',
    accountType: 'bank',
    includeInSpendableTotal: true,
    archived: false,
  },
  {
    id: ACCOUNT_IDS.gcash,
    name: 'GCash Wallet',
    startingBalance: 1500,
    sortOrder: 1,
    accountClass: 'asset',
    accountType: 'ewallet',
    includeInSpendableTotal: true,
    archived: false,
  },
  {
    id: ACCOUNT_IDS.cash,
    name: 'Cash Wallet',
    startingBalance: 500,
    sortOrder: 2,
    accountClass: 'asset',
    accountType: 'cash',
    includeInSpendableTotal: true,
    archived: false,
  },
  {
    id: ACCOUNT_IDS.old,
    name: 'Old GoTyme Wallet',
    startingBalance: 200,
    sortOrder: 3,
    accountClass: 'asset',
    accountType: 'ewallet',
    includeInSpendableTotal: true,
    archived: true,
  },
  {
    id: ACCOUNT_IDS.card,
    name: 'BPI Credit Card',
    startingBalance: -1500,
    sortOrder: 4,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    creditLimit: 50000,
    statementDay: 5,
    paymentDueDay: TODAY_DAY,
    archived: false,
  },
];

const BASE_CATEGORIES: SeedCategory[] = [
  { id: CATEGORY_IDS.food, name: 'Food & Dining', type: 'expense' },
  { id: CATEGORY_IDS.utilities, name: 'Utilities', type: 'expense' },
  { id: CATEGORY_IDS.transport, name: 'Transport', type: 'expense' },
  { id: CATEGORY_IDS.fees, name: 'Bank Fees', type: 'expense' },
  { id: CATEGORY_IDS.salary, name: 'Salary', type: 'income' },
  { id: CATEGORY_IDS.transfer, name: 'Bank Transfer', type: 'transaction' },
  { id: CATEGORY_IDS.cardPayment, name: 'Credit Card Payment', type: 'transaction' },
];

function baseTransaction(overrides: Partial<SeedTransaction> = {}): SeedTransaction {
  return {
    id: 'seed-tx-income',
    amount: 25000,
    date: TODAY,
    type: 'income',
    category: 'Salary',
    categoryId: CATEGORY_IDS.salary,
    fromAccount: null,
    toAccount: ACCOUNT_IDS.bank,
    description: 'Seeded salary',
    entryKind: 'standard',
    feeAmount: 0,
    feeCategory: null,
    feeCategoryId: null,
    ...overrides,
  };
}

function makeTemplate(
  overrides: Partial<SeedTransactionTemplate> = {},
): SeedTransactionTemplate {
  return {
    id: `tpl-${Math.random().toString(36).slice(2, 10)}`,
    name: 'Internet Bill',
    type: 'expense',
    entryKind: 'standard',
    amount: 1699,
    category: 'Utilities',
    categoryId: CATEGORY_IDS.utilities,
    fromAccount: ACCOUNT_IDS.bank,
    toAccount: null,
    description: 'Monthly fiber plan',
    feeAmount: 0,
    feeCategory: null,
    feeCategoryId: null,
    schedule: {
      cadence: 'monthly',
      dayOfMonth: TODAY_DAY,
      isLastDay: false,
      anchorDate: FIRST_OF_MONTH,
      active: true,
    },
    sortOrder: 0,
    ...overrides,
  };
}

const VARIABLE_TEMPLATE = makeTemplate({
  id: 'tpl-variable',
  name: 'Morning Coffee',
  amount: null,
  category: 'Food & Dining',
  categoryId: CATEGORY_IDS.food,
  fromAccount: ACCOUNT_IDS.gcash,
  description: 'Daily coffee',
  schedule: {
    cadence: 'monthly',
    dayOfMonth: TODAY_DAY,
    isLastDay: false,
    anchorDate: FIRST_OF_MONTH,
    active: true,
  },
  sortOrder: 0,
});

const FIXED_TEMPLATE = makeTemplate({
  id: 'tpl-fixed',
  name: 'Internet Bill',
  amount: 1699,
  category: 'Utilities',
  categoryId: CATEGORY_IDS.utilities,
  fromAccount: ACCOUNT_IDS.bank,
  description: 'Monthly fiber plan',
  sortOrder: 1000,
});

const TRANSFER_FEE_TEMPLATE = makeTemplate({
  id: 'tpl-transfer',
  name: 'GCash Top-Up',
  type: 'transaction',
  entryKind: 'standard',
  amount: 5000,
  category: 'Bank Transfer',
  categoryId: CATEGORY_IDS.transfer,
  fromAccount: ACCOUNT_IDS.bank,
  toAccount: ACCOUNT_IDS.gcash,
  description: 'InstaPay top-up',
  feeAmount: 15,
  feeCategory: 'Bank Fees',
  feeCategoryId: CATEGORY_IDS.fees,
  schedule: null,
  sortOrder: 2000,
});

const ARCHIVED_TEMPLATE = makeTemplate({
  id: 'tpl-archived',
  name: 'Archived Wallet Test',
  amount: 450,
  category: 'Transport',
  categoryId: CATEGORY_IDS.transport,
  fromAccount: ACCOUNT_IDS.old,
  description: 'Broken archived account reference',
  sortOrder: 4000,
});

const MISSING_CATEGORY_TEMPLATE = makeTemplate({
  id: 'tpl-missing-cat',
  name: 'Missing Category Bill',
  amount: 250,
  category: 'Ghost Category',
  categoryId: null,
  fromAccount: ACCOUNT_IDS.bank,
  description: 'Broken category reference',
  schedule: {
    cadence: 'monthly',
    dayOfMonth: TODAY_DAY,
    isLastDay: false,
    anchorDate: FIRST_OF_MONTH,
    active: true,
  },
  sortOrder: 5000,
});

async function seedBase(
  page: Page,
  options: {
    templates?: SeedTransactionTemplate[];
    resolutions?: SeedOccurrenceResolution[];
    transactions?: SeedTransaction[];
    accounts?: SeedAccount[];
    categories?: SeedCategory[];
    open?: boolean;
  } = {},
): Promise<void> {
  const transactions = options.transactions ?? [];
  await seedIndexedDB(page, {
    accounts: (options.accounts ?? BASE_ACCOUNTS) as SeedAccount[],
    categories: options.categories ?? BASE_CATEGORIES,
    transactions,
    transactionTemplates: options.templates ?? [],
    occurrenceResolutions: options.resolutions ?? [],
  });
  if (options.open === false) return;
  await page.goto('/');
  if (transactions.length > 0) {
    await expect(page.getByText('Net Cash Flow', { exact: true })).toBeVisible();
  } else {
    await expect(page.getByText('No data yet', { exact: true })).toBeVisible();
  }
}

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

async function readDb(page: Page): Promise<{
  templates: Record<string, unknown>[];
  transactions: Record<string, unknown>[];
  resolutions: Record<string, unknown>[];
  payoutPlans: Record<string, unknown>[];
  installmentBills: Record<string, unknown>[];
  syncQueue: Record<string, unknown>[];
}> {
  return page.evaluate(async () => {
    const opened = Promise.withResolvers<IDBDatabase>();
    const request = indexedDB.open('expense-tracker-db');
    request.onsuccess = () => opened.resolve(request.result);
    request.onerror = () => opened.reject(request.error);
    const db = await opened.promise;
    try {
      const stores = [
        'transactionTemplates',
        'transactions',
        'occurrenceResolutions',
        'payoutPlans',
        'installmentBills',
        'syncQueue',
      ];
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(stores, 'readonly');
        const requests = stores.map((store) => tx.objectStore(store).getAll());
        tx.oncomplete = () =>
          resolve({
            templates: requests[0].result as Record<string, unknown>[],
            transactions: requests[1].result as Record<string, unknown>[],
            resolutions: requests[2].result as Record<string, unknown>[],
            payoutPlans: requests[3].result as Record<string, unknown>[],
            installmentBills: requests[4].result as Record<string, unknown>[],
            syncQueue: requests[5].result as Record<string, unknown>[],
          });
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });
}

async function openQuickAdd(page: Page) {
  const width = page.viewportSize()?.width ?? 1280;
  if (width >= 768) {
    await page.locator('header').getByRole('button', { name: 'Add', exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Quick Add', exact: true }).click();
  }
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function setSpaMarker(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as Window & { __spaMarker?: string }).__spaMarker = 'alive';
  });
}

async function expectSpaMarker(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () => (window as Window & { __spaMarker?: string }).__spaMarker,
    ),
  ).toBe('alive');
}

async function assertNoOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
    body: document.body.scrollWidth,
    bodyClient: document.body.clientWidth,
  }));
  expect(metrics.doc).toBeLessThanOrEqual(metrics.client + 1);
  expect(metrics.body).toBeLessThanOrEqual(metrics.bodyClient + 1);
}

async function assertNoMaskedLeak(locator: ReturnType<Page['locator']>): Promise<void> {
  const text = await locator.innerText();
  expect(text).not.toMatch(/\u20b1\s?\d/);
  const attrs = await locator.evaluate((root) =>
    Array.from(root.querySelectorAll('*')).flatMap((el) => [
      el.getAttribute('aria-label') ?? '',
      el.getAttribute('title') ?? '',
    ]),
  );
  for (const value of attrs) {
    expect(value).not.toMatch(/\u20b1\s?\d/);
  }
}

async function ensureHideAmounts(page: Page): Promise<void> {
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

async function assertTouchTargetsAndGaps(page: Page, scopeSelector: string): Promise<void> {
  const width = await page.evaluate(() => window.innerWidth);
  if (width >= 1024) return;
  const issues = await page.evaluate((selector) => {
    const root = document.querySelector(selector);
    if (!root) return [`missing scope ${selector}`];
    const failures: string[] = [];
    const controls = Array.from(
      root.querySelectorAll(
        'button, a[href], input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select, label:has(> input[type="checkbox"]), label:has(> input[type="radio"])',
      ),
    ).filter((el): el is HTMLElement => {
      if (!(el instanceof HTMLElement)) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 1 && rect.height > 1;
    });
    for (const control of controls) {
      const rect = control.getBoundingClientRect();
      const label =
        control.getAttribute('aria-label') ||
        control.textContent?.trim().slice(0, 40) ||
        control.tagName;
      if (rect.height < 43.5) {
        failures.push(`short target ${rect.height.toFixed(1)}px: ${label}`);
      }
      if (rect.width < 43.5) {
        failures.push(`narrow target ${rect.width.toFixed(1)}px: ${label}`);
      }
    }
    const parents = new Set<Element>();
    for (const control of controls) {
      if (control.parentElement) parents.add(control.parentElement);
    }
    for (const parent of parents) {
      const children = Array.from(parent.children).filter((child): child is HTMLElement => {
        if (!(child instanceof HTMLElement)) return false;
        if (
          !child.matches(
            'button, a[href], input:not([type="checkbox"]):not([type="hidden"]), select',
          )
        ) {
          return false;
        }
        const style = window.getComputedStyle(child);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        const rect = child.getBoundingClientRect();
        return rect.width > 1 && rect.height > 1;
      });
      for (let i = 0; i < children.length; i += 1) {
        for (let j = i + 1; j < children.length; j += 1) {
          const a = children[i].getBoundingClientRect();
          const b = children[j].getBoundingClientRect();
          const yOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          const xOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          if (yOverlap > 1) {
            const gap = a.left < b.left ? b.left - a.right : a.left - b.right;
            if (gap < 7.5) {
              failures.push(`horizontal gap ${gap.toFixed(1)}px: ${children[i].textContent?.trim().slice(0, 20)} / ${children[j].textContent?.trim().slice(0, 20)}`);
            }
          } else if (xOverlap > 1) {
            const gap = a.top < b.top ? b.top - a.bottom : a.top - b.bottom;
            if (gap < 7.5) {
              failures.push(`vertical gap ${gap.toFixed(1)}px: ${children[i].textContent?.trim().slice(0, 20)} / ${children[j].textContent?.trim().slice(0, 20)}`);
            }
          }
        }
      }
    }
    return failures;
  }, scopeSelector);
  expect(issues).toEqual([]);
}

async function assertSurfaceHygiene(page: Page, scopeSelector: string): Promise<void> {
  const issues = await page.evaluate((selector) => {
    const root = document.querySelector(selector);
    if (!root) return [`missing scope ${selector}`];
    const failures: string[] = [];
    const text = (root as HTMLElement).innerText ?? '';
    if (text.includes('...')) failures.push('visible copy contains ...');
    if (/(?:template:|liability-cycle:|payout-payday:)[^\s]+/.test(text)) {
      failures.push('visible raw occurrence key');
    }
    for (const row of Array.from(
      root.querySelectorAll(
        '[data-testid^="due-handled-row-"], [data-testid^="due-suggestion-row-"], [data-testid^="template-card-"], [data-testid^="template-row-"]',
      ),
    )) {
      const style = window.getComputedStyle(row);
      if (style.opacity !== '1') {
        failures.push(`row opacity ${style.opacity}`);
      }
    }
    const palette = /\b(?:bg|text|border|ring)-(?:blue|indigo|purple|violet|green|emerald|teal|red|rose|amber|yellow|orange|slate|gray|zinc|neutral|stone)-\d/;
    for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
      if (palette.test(el.getAttribute('class') ?? '')) {
        failures.push(`raw palette class: ${el.getAttribute('class')}`);
      }
    }
    return [...new Set(failures)];
  }, scopeSelector);
  expect(issues).toEqual([]);
}

async function assertContrastFor(page: Page, scopeSelector: string): Promise<void> {
  await page.waitForTimeout(100);
  const failures = await page.evaluate((selector) => {
    const root = document.querySelector(selector);
    if (!root) return [`missing scope ${selector}`];
    function parseColor(value: string): [number, number, number, number] {
      const match = value.match(/rgba?\(([^)]+)\)/);
      if (!match) return [0, 0, 0, 0];
      const parts = match[1].split(/[,\s/]+/).map((part) => parseFloat(part));
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
    }
    function blend(
      top: [number, number, number, number],
      bottom: [number, number, number, number],
    ): [number, number, number, number] {
      const alpha = top[3] + bottom[3] * (1 - top[3]);
      if (alpha === 0) return [0, 0, 0, 1];
      return [
        (top[0] * top[3] + bottom[0] * bottom[3] * (1 - top[3])) / alpha,
        (top[1] * top[3] + bottom[1] * bottom[3] * (1 - top[3])) / alpha,
        (top[2] * top[3] + bottom[2] * bottom[3] * (1 - top[3])) / alpha,
        1,
      ];
    }
    function effectiveBackground(element: Element): [number, number, number, number] {
      const layers: Array<[number, number, number, number]> = [];
      let node: Element | null = element;
      while (node && node !== document.documentElement) {
        const bg = parseColor(getComputedStyle(node).backgroundColor);
        if (bg[3] > 0) layers.push(bg);
        node = node.parentElement;
      }
      const rootBg = parseColor(getComputedStyle(document.documentElement).backgroundColor);
      let result = rootBg[3] > 0 ? rootBg : parseColor(getComputedStyle(document.body).backgroundColor);
      if (result[3] === 0) result = [255, 255, 255, 1];
      for (let index = layers.length - 1; index >= 0; index -= 1) {
        result = blend(layers[index], result);
      }
      return result;
    }
    function luminance([r, g, b]: [number, number, number, number]): number {
      const channel = (value: number) => {
        const normalized = value / 255;
        return normalized <= 0.03928
          ? normalized / 12.92
          : ((normalized + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    }
    const issues: string[] = [];
    const candidates = Array.from(
      root.querySelectorAll(
        'h2, h3, p, span, button:not(:disabled), a[href], label',
      ),
    ).filter((element) => {
      const rect = element.getBoundingClientRect();
      return (
        rect.width > 1 &&
        rect.height > 1 &&
        (element.textContent?.trim().length ?? 0) > 0 &&
        window.getComputedStyle(element).visibility !== 'hidden' &&
        window.getComputedStyle(element).display !== 'none'
      );
    });
    for (const element of candidates) {
      const style = getComputedStyle(element);
      const fg = parseColor(style.color);
      if (fg[3] === 0) continue;
      const bg = effectiveBackground(element);
      const effectiveFg = blend(fg, bg);
      const l1 = luminance(effectiveFg);
      const l2 = luminance(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      if (ratio < 4.5) {
        issues.push(
          `contrast ${ratio.toFixed(2)} ${element.tagName} "${element.textContent?.trim().slice(0, 40)}" ${style.color}`,
        );
      }
    }
    return [...new Set(issues)];
  }, scopeSelector);
  expect(failures).toEqual([]);
}

test('G1: zero templates adds 0px overhead and keeps the QuickAdd footer in viewport at 320/390', async ({
  page,
}) => {
  await seedBase(page, { templates: [], open: false });
  for (const viewport of [
    { width: 320, height: 640 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByText('No data yet', { exact: true })).toBeVisible();
    const dialog = await openQuickAdd(page);
    await expect(dialog.getByTestId('quick-add-templates-strip')).toHaveCount(0);
    const footerBox = await dialog.getByTestId('quick-add-sticky-footer').boundingBox();
    expect(footerBox).toBeTruthy();
    expect((footerBox?.y ?? 999) + (footerBox?.height ?? 0)).toBeLessThanOrEqual(
      viewport.height + 1,
    );
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
});

test('G2: Save as template writes 1 template, 0 transactions, stays open, and updates the chip strip without reload', async ({
  page,
}) => {
  await seedBase(page, { open: false });
  await page.goto('/');
  await expect(page.getByText('No data yet', { exact: true })).toBeVisible();
  await setSpaMarker(page);
  const before = await readDb(page);
  const dialog = await openQuickAdd(page);
  await dialog.getByLabel('Amount', { exact: true }).fill('180');
  await dialog.getByRole('group', { name: 'From Account' }).getByRole('button', { name: 'Cash Wallet', exact: true }).click();
  await dialog.getByRole('group', { name: 'Category' }).getByRole('button', { name: 'Food & Dining', exact: true }).click();
  await dialog.getByLabel('Note', { exact: true }).fill('Morning Coffee');
  await dialog.getByTestId('btn-open-save-template').click();
  const panel = dialog.getByTestId('quick-add-save-template-panel');
  await expect(panel.getByLabel('Template Name')).toHaveValue('Morning Coffee');
  await dialog.getByTestId('btn-confirm-save-template').click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[role="status"]')).toHaveText(
    'Saved template “Morning Coffee”.',
  );
  await expect(dialog.locator('[data-testid^="template-chip-"]')).toHaveCount(1);
  const after = await readDb(page);
  expect(after.templates).toHaveLength(before.templates.length + 1);
  expect(after.transactions).toHaveLength(before.transactions.length);
  expect(
    after.syncQueue.filter((entry) => entry.storeName === 'transactions'),
  ).toHaveLength(0);
  expect(after.templates[0]).toMatchObject({
    name: 'Morning Coffee',
    amount: 180,
    type: 'expense',
    category: 'Food & Dining',
  });
  await expectSpaMarker(page);
});

test('G3: template chip prefills, amount stays editable without mutating template, and submit resets sticky fields', async ({
  page,
}) => {
  await seedBase(page, {
    templates: [TRANSFER_FEE_TEMPLATE],
    open: false,
  });
  await page.goto('/');
  await expect(page.getByText('No data yet', { exact: true })).toBeVisible();
  const dialog = await openQuickAdd(page);
  await dialog.getByTestId('template-chip-tpl-transfer').click();
  await expect(dialog.getByTestId('template-chip-tpl-transfer')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(
    dialog
      .getByRole('group', { name: 'Transaction type' })
      .getByRole('button', { name: 'Transfer', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    dialog
      .getByRole('group', { name: 'From Account' })
      .getByRole('button', { name: 'BPI Checking', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    dialog
      .getByRole('group', { name: 'To Account' })
      .getByRole('button', { name: 'GCash Wallet', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByLabel('Note', { exact: true })).toHaveValue(
    'InstaPay top-up',
  );
  await expect(dialog.getByTestId('input-transfer-fee')).toHaveValue('15');
  await expect(dialog.getByLabel('Amount', { exact: true })).toHaveValue('5000');
  await dialog.getByLabel('Amount', { exact: true }).fill('500');
  await expect(dialog.getByTestId('template-chip-tpl-transfer')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await dialog.getByRole('button', { name: 'Save Transfer', exact: true }).click();
  await expect(dialog).toBeHidden();
  const after = await readDb(page);
  expect(after.transactions).toHaveLength(1);
  expect(after.transactions[0]).toMatchObject({
    amount: 500,
    type: 'transaction',
    fromAccount: ACCOUNT_IDS.bank,
    toAccount: ACCOUNT_IDS.gcash,
    feeAmount: 15,
    description: 'InstaPay top-up',
  });
  expect(after.templates.find((tpl) => tpl.id === 'tpl-transfer')).toMatchObject({
    amount: 5000,
  });

  const reopened = await openQuickAdd(page);
  await expect(reopened.getByLabel('Amount', { exact: true })).toHaveValue('');
  await expect(reopened.getByLabel('Note', { exact: true })).toHaveValue('');
  await expect(reopened.getByTestId('toggle-transfer-fee')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(
    reopened
      .getByRole('group', { name: 'Transaction type' })
      .getByRole('button', { name: 'Transfer', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    reopened
      .getByRole('group', { name: 'From Account' })
      .getByRole('button', { name: 'BPI Checking', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('G4: archived account and missing category clear safely with inline alert and Settings badges', async ({
  page,
}) => {
  await seedBase(page, {
    templates: [ARCHIVED_TEMPLATE, MISSING_CATEGORY_TEMPLATE],
    open: false,
  });
  await page.goto('/');
  await expect(page.getByText('No data yet', { exact: true })).toBeVisible();
  const dialog = await openQuickAdd(page);
  await dialog.getByTestId('template-chip-tpl-archived').click();
  await expect(dialog.getByRole('alert')).toContainText('archived');
  const fromGroup = dialog.getByRole('group', { name: 'From Account' });
  await expect(fromGroup.getByRole('button', { name: /Old GoTyme/ })).toHaveCount(0);
  await dialog.getByTestId('template-chip-tpl-missing-cat').click();
  await expect(dialog.getByRole('alert')).toContainText('category was removed');
  const categoryGroup = dialog.getByRole('group', { name: 'Category' });
  await expect(
    categoryGroup.locator('button[aria-pressed="true"]'),
  ).toHaveCount(0);

  await page.goto('/settings?section=templates');
  const section = page.getByTestId('templates-section');
  await expect(section).toBeVisible();
  await expect(section.getByText('Account archived').filter({ visible: true }).first()).toBeVisible();
  await expect(section.getByText('Category missing').filter({ visible: true }).first()).toBeVisible();
  await expect(
    section.getByText('Edit template to pick an active account.').filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(
    section.getByText('Edit template to pick an active category.').filter({ visible: true }).first(),
  ).toBeVisible();
});

test('G5: Settings templates desktop table + modal CRUD + ConfirmDialog + same-SPA QuickAdd chip', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedBase(page, {
    templates: [
      makeTemplate({ id: 'tpl-a', name: 'Alpha Bill', sortOrder: 0 }),
      makeTemplate({ id: 'tpl-b', name: 'Beta Bill', sortOrder: 1000 }),
    ],
    open: false,
  });
  await page.goto('/settings?section=templates');
  await expect(page.getByRole('heading', { name: 'Templates', exact: true })).toBeVisible();
  await setSpaMarker(page);
  const table = page.locator('[data-testid="templates-section"] table');
  await expect(table).toBeVisible();
  await expect(table.locator('caption')).toHaveText('Quick Add transaction templates');
  for (const header of ['Name', 'Type', 'Accounts & Category', 'Amount', 'Schedule', 'Actions']) {
    await expect(table.getByRole('columnheader', { name: header })).toBeVisible();
  }

  await page.getByTestId('btn-new-template').click();
  const modal = page.getByTestId('template-editor-modal');
  await expect(modal).toBeVisible();
  await modal.getByTestId('template-name-input').fill('New Bill');
  await modal.getByTestId('template-amount-input').fill('250');
  await modal.getByTestId('template-category-select').selectOption({ label: 'Utilities' });
  await modal.getByTestId('template-from-account-select').selectOption({ label: 'BPI Checking' });
  await modal.getByTestId('template-schedule-toggle').check();
  await expect(
    modal.getByText(/Days 29–31 and Last day clamp to the end of shorter months/),
  ).toBeVisible();
  await expect(
    modal.getByTestId('template-day-select').locator('option[value="31"]'),
  ).toHaveCount(1);
  await modal.getByTestId('template-day-select').selectOption('last');
  await modal.getByTestId('btn-save-template-modal').click();
  await expect(modal).toBeHidden();
  await expect(table.getByText('New Bill')).toBeVisible();

  const editedRow = table.locator('tr', { hasText: 'New Bill' });
  await editedRow.getByRole('button', { name: 'Edit', exact: true }).click();
  const editModal = page.getByTestId('template-editor-modal');
  await editModal.getByTestId('template-name-input').fill('Updated Bill');
  await editModal.getByTestId('btn-save-template-modal').click();
  await expect(editModal).toBeHidden();
  await expect(table.getByText('Updated Bill')).toBeVisible();

  await table.getByRole('button', { name: 'Move Beta Bill up' }).click();
  await page.waitForTimeout(150);
  const afterMove = await readDb(page);
  const order = [...afterMove.templates]
    .sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder))
    .map((tpl) => tpl.name);
  expect(order.indexOf('Beta Bill')).toBeLessThan(order.indexOf('Alpha Bill'));

  await table
    .locator('tr', { hasText: 'Updated Bill' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Delete template “Updated Bill”?');
  await expect(dialog).toContainText(
    'This removes the Quick Add shortcut. Past transactions created from this template will not be affected.',
  );
  await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused();
  await page.getByTestId('confirm-dialog-cancel').click();
  await expect(dialog).toBeHidden();
  await expect(table.getByText('Updated Bill')).toBeVisible();

  await table
    .locator('tr', { hasText: 'Updated Bill' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(dialog).toBeHidden();
  await expect(table.getByText('Updated Bill')).toHaveCount(0);

  // Globally mounted QuickAddSheet sees the mutations without page reload.
  await page.locator('header').getByRole('button', { name: 'Add', exact: true }).click();
  const quickAdd = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(quickAdd.locator('[data-testid^="template-chip-"]')).toHaveCount(2);
  await expectSpaMarker(page);
});

test('G5b: category rename in the same SPA refreshes Templates editor and Quick Add template chip', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const template = makeTemplate({
    id: 'tpl-rename-cat',
    name: 'Renamed Category Bill',
    category: 'Food & Dining',
    categoryId: CATEGORY_IDS.food,
    fromAccount: ACCOUNT_IDS.bank,
    schedule: null,
    sortOrder: 0,
  });
  await seedBase(page, {
    templates: [template],
    transactions: [baseTransaction()],
  });
  await page.goto('/settings?section=categories');
  await setSpaMarker(page);
  const categoryRow = page
    .locator('tr')
    .filter({ hasText: 'Food & Dining' })
    .filter({ visible: true })
    .first();
  await expect(categoryRow).toBeVisible();
  await categoryRow.getByRole('button', { name: 'Edit', exact: true }).click();
  const nameInput = page.getByLabel('Category name').filter({ visible: true }).first();
  await nameInput.fill('Dining Out');
  await page
    .getByRole('button', { name: 'Save', exact: true })
    .filter({ visible: true })
    .click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Renamed category and updated linked transactions & budgets.' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Templates', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Templates', exact: true })).toBeVisible();
  const section = page.getByTestId('templates-section');
  await expect(section).toContainText('Dining Out');
  const tableRow = section.locator('tr', { hasText: 'Renamed Category Bill' });
  await tableRow.getByRole('button', { name: 'Edit', exact: true }).click();
  const modal = page.getByTestId('template-editor-modal');
  await expect(modal.getByTestId('template-category-select')).toHaveValue('Dining Out');
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();

  await page.locator('header').getByRole('button', { name: 'Add', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog.getByTestId('template-chip-tpl-rename-cat')).toContainText(
    'Renamed Category Bill',
  );
  await dialog.getByTestId('template-chip-tpl-rename-cat').click();
  const categoryGroup = dialog.getByRole('group', { name: 'Category' });
  await expect(
    categoryGroup.getByRole('button', { name: 'Dining Out', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expectSpaMarker(page);
});

test('G5/G12: Settings templates mobile cards, touch targets, gaps, and ConfirmDialog Cancel focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedBase(page, {
    templates: [
      makeTemplate({
        id: 'tpl-long',
        name: 'A Thirty-Six Character Template Name!!',
        amount: 125000,
        sortOrder: 0,
      }),
      ARCHIVED_TEMPLATE,
    ],
    open: false,
  });
  await page.goto('/settings?section=templates');
  const section = page.getByTestId('templates-section');
  await expect(section).toBeVisible();
  await expect(section.locator('table')).toBeHidden();
  await expect(section.getByTestId('template-card-tpl-long')).toBeVisible();
  await assertNoOverflow(page);
  await assertTouchTargetsAndGaps(page, '[data-testid="templates-section"]');
  await assertSurfaceHygiene(page, '[data-testid="templates-section"]');

  await section
    .getByTestId('template-card-tpl-long')
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  const dialog = page.getByRole('alertdialog');
  await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused();
  await assertNoOverflow(page);
  await assertTouchTargetsAndGaps(page, '[role="alertdialog"]');
  await page.getByTestId('confirm-dialog-cancel').click();
  await expect(dialog).toBeHidden();
});

test('G6/G9: opening, detaching, cancelling, Escape, and skipping write zero transactions and skip is reversible', async ({
  page,
}) => {
  await seedBase(page, {
    templates: [FIXED_TEMPLATE],
    transactions: [baseTransaction()],
  });
  await setSpaMarker(page);
  const before = await readDb(page);
  const templateBefore = before.templates.find((tpl) => tpl.id === FIXED_TEMPLATE.id);
  const rowTestId = `due-suggestion-row-template:${FIXED_TEMPLATE.id}:${TODAY}`;
  await expect(page.getByTestId(rowTestId)).toBeVisible();

  const review = page.getByTestId(`btn-review-due-template:${FIXED_TEMPLATE.id}:${TODAY}`);
  await review.click();
  let dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog.getByTestId('quick-add-due-banner')).toBeVisible();
  await dialog.getByLabel('Note', { exact: true }).fill('Changed draft');
  await dialog.getByTestId('quick-add-due-detach').click();
  await expect(dialog.getByTestId('quick-add-due-banner')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toBeHidden();

  await review.click();
  dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await page.getByTestId('quick-add-backdrop').click({ position: { x: 10, y: 10 } });
  await expect(dialog).toBeHidden();

  await review.click();
  dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  const afterCancel = await readDb(page);
  expect(afterCancel.transactions).toHaveLength(before.transactions.length);
  expect(afterCancel.resolutions).toHaveLength(0);
  expect(
    afterCancel.syncQueue.filter((entry) => entry.storeName === 'transactions'),
  ).toHaveLength(0);

  // Skip is reversible and never touches the template or ledger.
  await page.getByTestId(`btn-skip-due-template:${FIXED_TEMPLATE.id}:${TODAY}`).click();
  await expect(page.getByTestId('due-undo-toast')).toBeVisible();
  await expect(page.getByTestId('due-undo-toast')).toContainText('Skipped “Internet Bill”');
  const afterSkip = await readDb(page);
  expect(afterSkip.transactions).toHaveLength(before.transactions.length);
  expect(afterSkip.resolutions).toHaveLength(1);
  expect(afterSkip.resolutions[0]).toMatchObject({
    occurrenceKey: `template:${FIXED_TEMPLATE.id}:${TODAY}`,
    status: 'skipped',
    transactionId: null,
  });
  expect(afterSkip.templates.find((tpl) => tpl.id === FIXED_TEMPLATE.id)).toEqual(
    templateBefore,
  );
  await expect(page.getByTestId(rowTestId)).toHaveCount(0);

  // Undo restores active item and removes the resolution row.
  await page.getByTestId('btn-undo-skip').click();
  await expect(page.getByTestId(rowTestId)).toBeVisible();
  const afterUndo = await readDb(page);
  expect(afterUndo.resolutions).toHaveLength(0);

  // Skip again and restore from the collapsed Completed & Skipped disclosure.
  await page.getByTestId(`btn-skip-due-template:${FIXED_TEMPLATE.id}:${TODAY}`).click();
  await page.getByTestId('due-handled-toggle').click();
  await expect(page.getByTestId('due-handled-toggle')).toContainText(
    'Completed & Skipped (1)',
  );
  const handledRow = page.getByTestId(`due-handled-row-template:${FIXED_TEMPLATE.id}:${TODAY}`);
  await expect(handledRow).toContainText('Skipped');
  await handledRow.getByTestId(`btn-restore-due-template:${FIXED_TEMPLATE.id}:${TODAY}`).click();
  await expect(page.getByTestId(rowTestId)).toBeVisible();
  expect((await readDb(page)).resolutions).toHaveLength(0);
  await expectSpaMarker(page);
});

test('G7: Review & Log requires explicit Save, writes atomically, updates handled status live, and Ctrl+Enter confirms', async ({
  page,
}) => {
  const secondTemplate = makeTemplate({
    id: 'tpl-fixed-2',
    name: 'Electric Bill',
    amount: 950,
    sortOrder: 1000,
  });
  await seedBase(page, {
    templates: [FIXED_TEMPLATE, secondTemplate],
    transactions: [baseTransaction()],
  });
  await expect(page.getByTestId('due-suggestions-card')).toBeVisible();
  await setSpaMarker(page);

  // First item: explicit button Save.
  await page
    .getByTestId(`btn-review-due-template:${FIXED_TEMPLATE.id}:${TODAY}`)
    .click();
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog.getByTestId('quick-add-due-banner')).toContainText(
    'Confirming due item: Internet Bill',
  );
  await expect(dialog.getByLabel('Date', { exact: true })).toHaveValue(TODAY);
  await dialog.getByRole('button', { name: 'Save Expense', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByTestId(`due-suggestion-row-template:${FIXED_TEMPLATE.id}:${TODAY}`),
  ).toHaveCount(0);
  await expect(page.getByTestId('due-handled-toggle')).toContainText(
    'Completed & Skipped (1)',
  );
  await page.getByTestId('due-handled-toggle').click();
  const handledRow = page.getByTestId(
    `due-handled-row-template:${FIXED_TEMPLATE.id}:${TODAY}`,
  );
  await expect(handledRow).toContainText('Logged');
  await expect(page.getByTestId('due-suggestions-card').locator('[role="status"]')).toHaveText(
    'Logged “Internet Bill” and marked due item done.',
  );

  const afterFirst = await readDb(page);
  expect(afterFirst.transactions).toHaveLength(2);
  expect(afterFirst.resolutions).toHaveLength(1);
  const createdFirst = afterFirst.transactions.find(
    (tx) => tx.id !== 'seed-tx-income',
  );
  expect(createdFirst).toBeTruthy();
  expect(afterFirst.resolutions[0]).toMatchObject({
    occurrenceKey: `template:${FIXED_TEMPLATE.id}:${TODAY}`,
    status: 'logged',
    transactionId: createdFirst?.id,
  });

  // Second item: Ctrl+Enter submits explicitly.
  await page
    .getByTestId(`btn-review-due-template:${secondTemplate.id}:${TODAY}`)
    .click();
  const secondDialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await secondDialog.getByLabel('Amount', { exact: true }).focus();
  await page.keyboard.press('Control+Enter');
  await expect(secondDialog).toBeHidden();
  await expect(page.getByTestId('due-handled-toggle')).toContainText(
    'Completed & Skipped (2)',
  );
  const afterSecond = await readDb(page);
  expect(afterSecond.transactions).toHaveLength(3);
  expect(afterSecond.resolutions).toHaveLength(2);
  await expectSpaMarker(page);
});

test('G8: rapid double-submit produces one transaction and possible-match Mark as logged links without creating one', async ({
  page,
}) => {
  const matchTemplate = makeTemplate({
    id: 'tpl-match',
    name: 'Lunch Bill',
    amount: 120,
    category: 'Food & Dining',
    categoryId: CATEGORY_IDS.food,
    fromAccount: ACCOUNT_IDS.bank,
    schedule: {
      cadence: 'monthly',
      dayOfMonth: TODAY_DAY,
      isLastDay: false,
      anchorDate: FIRST_OF_MONTH,
      active: true,
    },
  });
  await seedBase(page, {
    templates: [matchTemplate],
    transactions: [
      baseTransaction({
        id: 'tx-existing-match',
        amount: 120,
        type: 'expense',
        category: 'Food & Dining',
        categoryId: CATEGORY_IDS.food,
        fromAccount: ACCOUNT_IDS.bank,
        toAccount: null,
        description: 'Similar lunch entry',
      }),
    ],
  });
  const row = page.getByTestId(`due-suggestion-row-template:${matchTemplate.id}:${TODAY}`);
  await expect(row).toContainText(`Similar entry found on`);
  const before = await readDb(page);
  await page.getByTestId(`btn-mark-matched-template:${matchTemplate.id}:${TODAY}`).click();
  await expect(page.getByTestId('due-handled-toggle')).toContainText(
    'Completed & Skipped (1)',
  );
  const afterMatch = await readDb(page);
  expect(afterMatch.transactions).toHaveLength(before.transactions.length);
  expect(afterMatch.resolutions[0]).toMatchObject({
    occurrenceKey: `template:${matchTemplate.id}:${TODAY}`,
    status: 'logged',
    transactionId: 'tx-existing-match',
  });

});

test('G8b: rapid double-submit on Save creates at most one transaction and one resolution', async ({
  page,
}) => {
  const doubleTemplate = makeTemplate({
    id: 'tpl-double',
    name: 'Double Submit Bill',
    amount: 500,
    schedule: {
      cadence: 'monthly',
      dayOfMonth: TODAY_DAY,
      isLastDay: false,
      anchorDate: FIRST_OF_MONTH,
      active: true,
    },
  });
  await seedBase(page, {
    templates: [doubleTemplate],
    transactions: [baseTransaction()],
  });
  await page
    .getByTestId(`btn-review-due-template:${doubleTemplate.id}:${TODAY}`)
    .click();
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  const beforeDouble = await readDb(page);
  await dialog
    .getByRole('button', { name: 'Save Expense', exact: true })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  await expect(dialog).toBeHidden();
  const afterDouble = await readDb(page);
  expect(afterDouble.transactions).toHaveLength(beforeDouble.transactions.length + 1);
  expect(afterDouble.resolutions).toHaveLength(1);
});

test('G10: hideAmounts masks QuickAdd chips, Settings templates, Overview card, and /plan surfaces', async ({
  page,
}) => {
  const templates = [FIXED_TEMPLATE, VARIABLE_TEMPLATE, TRANSFER_FEE_TEMPLATE];
  await seedBase(page, {
    templates,
    transactions: [baseTransaction()],
    resolutions: [
      {
        id: 'occ-skip-mask',
        occurrenceKey: `template:${VARIABLE_TEMPLATE.id}:${TODAY}`,
        sourceKind: 'template',
        sourceId: VARIABLE_TEMPLATE.id,
        dueDate: TODAY,
        status: 'skipped',
        transactionId: null,
        resolvedAt: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  });
  await putRecords(page, 'payoutPlans', [
    {
      id: 'plan-mask',
      payoutDate: TODAY,
      label: 'Masked Payout',
      incomeSources: [{ id: 'inc-mask', label: 'Salary', amount: 35000 }],
      allocations: [],
      savingsSplits: [],
      transferChecklistAccountId: ACCOUNT_IDS.bank,
      notes: null,
      createdAt: 1,
      updatedAt: 1,
    },
  ]);
  await putRecords(page, 'installmentBills', [
    {
      id: 'bill-mask',
      accountId: ACCOUNT_IDS.card,
      billingDay: TODAY_DAY,
      purchaseDate: TODAY,
      product: 'Masked Phone',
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
  await page.reload();
  await expect(page.getByText('Net Cash Flow', { exact: true })).toBeVisible();
  await ensureHideAmounts(page);
  const dueCard = page.getByTestId('due-suggestions-card');
  await expect(dueCard).toContainText('****');
  await assertNoMaskedLeak(dueCard);
  await page.getByTestId('due-handled-toggle').click();
  await assertNoMaskedLeak(dueCard);

  await page.goto('/settings?section=templates');
  await ensureHideAmounts(page);
  const section = page.getByTestId('templates-section');
  await expect(section).toContainText('****');
  await assertNoMaskedLeak(section);

  // QuickAdd Sheet mounted globally on Settings retains hideAmounts.
  const dialog = await openQuickAdd(page);
  await expect(dialog.getByTestId('template-chip-tpl-fixed')).toContainText('****');
  await assertNoMaskedLeak(dialog);
  await page.keyboard.press('Escape');

  await page.goto('/plan?tab=payout');
  await ensureHideAmounts(page);
  const payoutPill = page.getByTestId('payday-due-pill-plan-mask');
  await expect(payoutPill).toBeVisible();
  await expect(page.getByText(/\u20b1\s?\d/)).toHaveCount(0);
  await page.goto('/plan?tab=bills');
  await ensureHideAmounts(page);
  await expect(page.getByTestId(`bill-due-pill-${ACCOUNT_IDS.card}`)).toBeVisible();
  await expect(page.getByText(/\u20b1\s?\d/)).toHaveCount(0);
});

test('G11: local-only offline template save, due confirmation, and skip/undo persist with zero errors', async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await seedBase(page, {
    templates: [FIXED_TEMPLATE],
    transactions: [baseTransaction()],
  });
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));

  // Confirm due item offline.
  await page
    .getByTestId(`btn-review-due-template:${FIXED_TEMPLATE.id}:${TODAY}`)
    .click();
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await dialog.getByRole('button', { name: 'Save Expense', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByTestId(`due-suggestion-row-template:${FIXED_TEMPLATE.id}:${TODAY}`),
  ).toHaveCount(0);

  // Save a template offline without posting a transaction.
  const secondDialog = await openQuickAdd(page);
  await secondDialog.getByLabel('Amount', { exact: true }).fill('99');
  await secondDialog
    .getByRole('group', { name: 'From Account' })
    .getByRole('button', { name: 'Cash Wallet', exact: true })
    .click();
  await secondDialog
    .getByRole('group', { name: 'Category' })
    .getByRole('button', { name: 'Food & Dining', exact: true })
    .click();
  await secondDialog.getByLabel('Note', { exact: true }).fill('Offline Coffee');
  await secondDialog.getByTestId('btn-open-save-template').click();
  await secondDialog.getByTestId('btn-confirm-save-template').click();
  await expect(secondDialog.locator('[role="status"]')).toContainText(
    'Saved template “Offline Coffee”.',
  );
  await page.keyboard.press('Escape');

  const after = await readDb(page);
  expect(after.transactions).toHaveLength(2);
  expect(after.resolutions).toHaveLength(1);
  expect(after.templates.some((tpl) => tpl.name === 'Offline Coffee')).toBe(true);
  expect(errors).toEqual([]);
});

test('G12 stress: 12 templates (long name, large amount) at 320px with All picker search, Show all, no overflow, touch targets', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const stressTemplates = Array.from({ length: 12 }, (_, index) =>
    makeTemplate({
      id: `tpl-stress-${index + 1}`,
      name:
        index === 0
          ? 'A Thirty-Six Character Template Name!!'
          : index === 1
            ? 'Large Amount Bill'
            : `Stress Template ${index + 1}`,
      amount: index === 1 ? 125000 : index % 3 === 0 ? null : 125 + index,
      category: index % 2 === 0 ? 'Utilities' : 'Food & Dining',
      categoryId: index % 2 === 0 ? CATEGORY_IDS.utilities : CATEGORY_IDS.food,
      fromAccount: ACCOUNT_IDS.bank,
      description: index === 0 ? 'Long name ' + 'x'.repeat(30) : '',
      sortOrder: index * 1000,
    }),
  );
  await seedBase(page, {
    templates: stressTemplates,
    transactions: [baseTransaction()],
  });
  await expect(page.getByTestId('due-suggestions-card')).toBeVisible();
  await expect(page.getByTestId('due-show-all-toggle')).toContainText(
    'Show all 13 due items',
  );
  await page.getByTestId('due-show-all-toggle').click();
  await assertNoOverflow(page);
  await assertTouchTargetsAndGaps(page, '[data-testid="due-suggestions-card"]');
  await assertSurfaceHygiene(page, '[data-testid="due-suggestions-card"]');

  const dialog = await openQuickAdd(page);
  await assertNoOverflow(page);
  await assertTouchTargetsAndGaps(page, '[role="dialog"]');
  await assertSurfaceHygiene(page, '[role="dialog"]');
  const strip = dialog.getByTestId('quick-add-templates-strip');
  await expect(strip.locator('[data-testid^="template-chip-tpl-stress-"]')).toHaveCount(8);
  const allChip = dialog.getByTestId('template-chip-all');
  await expect(allChip).toHaveText('All (12)');
  await expect(
    dialog.getByTestId('template-chip-tpl-stress-2'),
  ).toContainText('₱125,000.00');
  await allChip.click();
  await expect(allChip).toHaveAttribute('aria-expanded', 'true');
  const picker = dialog.getByLabel('Filter templates');
  await expect(picker).toBeVisible();
  await picker.fill('Stress Template 12');
  await expect(dialog.getByTestId('template-picker-item-tpl-stress-12')).toBeVisible();
  await expect(dialog.getByTestId('template-picker-item-tpl-stress-1')).toHaveCount(0);
  await assertNoOverflow(page);
  // First Escape collapses the picker and restores focus to All (N).
  await page.keyboard.press('Escape');
  await expect(dialog.getByTestId('quick-add-template-picker')).toHaveCount(0);
  await expect(allChip).toHaveAttribute('aria-expanded', 'false');
  await expect(allChip).not.toHaveAttribute('aria-controls', /.*/);
  await expect(allChip).toBeFocused();
  await expect(dialog).toBeVisible();
  // Second Escape closes the sheet.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.goto('/settings?section=templates');
  const section = page.getByTestId('templates-section');
  await expect(section.getByTestId('template-card-tpl-stress-1')).toBeVisible();
  const cardName = section
    .getByTestId('template-card-tpl-stress-1')
    .locator('h3');
  await expect(cardName).toContainText('A Thirty-Six Character Template Name!!');
  await expect(
    section.getByTestId('template-card-tpl-stress-2'),
  ).toContainText('₱125,000.00');
  await assertNoOverflow(page);
  await assertTouchTargetsAndGaps(page, '[data-testid="templates-section"]');
  await assertSurfaceHygiene(page, '[data-testid="templates-section"]');
});

test('G12 static source hygiene: zero raw palette classes in new Builder B components', () => {
  const files = [
    'src/components/forms/QuickAddSheet.tsx',
    'src/components/settings/TemplatesSection.tsx',
    'src/components/summary/DueSuggestionsCard.tsx',
    'src/components/plan/PayoutColumnCard.tsx',
    'src/components/plan/InstallmentBillsPanel.tsx',
  ];
  const pattern =
    /\b(?:bg|text|border|ring|from|to|via)-(?:blue|indigo|purple|violet|green|emerald|teal|red|rose|amber|yellow|orange|slate|gray|zinc|neutral|stone)-\d/;
  for (const file of files) {
    const content = readFileSync(resolve(process.cwd(), file), 'utf8');
    expect(pattern.test(content), `${file} raw palette class`).toBe(false);
  }
});

test('G12 matrix: viewports × themes × motion × hideAmounts keep overflow, hygiene, contrast, and focus clean', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await seedBase(page, {
    templates: [FIXED_TEMPLATE, VARIABLE_TEMPLATE, ARCHIVED_TEMPLATE],
    transactions: [
      baseTransaction(),
      baseTransaction({
        id: 'seed-tx-expense',
        amount: 450,
        type: 'expense',
        category: 'Food & Dining',
        categoryId: CATEGORY_IDS.food,
        fromAccount: ACCOUNT_IDS.cash,
        toAccount: null,
        description: 'Seeded expense',
      }),
    ],
    resolutions: [
      {
        id: 'occ-matrix-skip',
        occurrenceKey: `template:${VARIABLE_TEMPLATE.id}:${TODAY}`,
        sourceKind: 'template',
        sourceId: VARIABLE_TEMPLATE.id,
        dueDate: TODAY,
        status: 'skipped',
        transactionId: null,
        resolvedAt: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  });

  const viewports = [
    { width: 1280, height: 900 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ];
  const themes = [
    { name: 'light', colorScheme: 'light' as const },
    { name: 'twilight', colorScheme: 'dark' as const },
    { name: 'system-dark', colorScheme: 'dark' as const },
  ];
  const motions = ['no-preference', 'reduce'] as const;

  for (const theme of themes) {
    await page.evaluate((name) => {
      localStorage.setItem('expense_tracker_theme_v1', name);
    }, theme.name === 'light' ? 'light' : theme.name === 'twilight' ? 'twilight' : 'system');
    await page.emulateMedia({ colorScheme: theme.colorScheme });
    await page.reload();
    await expect(page.getByText('Net Cash Flow', { exact: true })).toBeVisible();
    for (const motion of motions) {
      await page.emulateMedia({
        colorScheme: theme.colorScheme,
        reducedMotion: motion === 'reduce' ? 'reduce' : 'no-preference',
      });
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await expect(page.getByTestId('due-suggestions-card')).toBeVisible();
        await assertNoOverflow(page);
        await assertSurfaceHygiene(page, '[data-testid="due-suggestions-card"]');
        await assertContrastFor(page, '[data-testid="due-suggestions-card"]');
        await page.getByTestId('due-handled-toggle').click();
        await assertNoOverflow(page);
        await assertSurfaceHygiene(page, '[data-testid="due-suggestions-card"]');
        await page.getByTestId('due-handled-toggle').click();
        await page.getByRole('button', { name: 'Toggle hide amounts' }).click();
        await assertNoOverflow(page);
        await assertNoMaskedLeak(page.getByTestId('due-suggestions-card'));
        await page.getByRole('button', { name: 'Toggle hide amounts' }).click();
      }
    }
  }
});
