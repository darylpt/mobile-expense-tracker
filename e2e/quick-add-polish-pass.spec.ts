// ============================================================
// E2E: QuickAdd Deferred Polish Pass (v0.39.0)
//
// Isolated synthetic IndexedDB data only; blank-env local-only app.
// Covers W1 terminology, W2 template picker focus/close/Escape,
// W3 masked title/truncation, W4 searchable account/category rails
// (threshold/filter/select/no-match/Escape/one-open/ARIA/validation),
// W5 setup-notice touch links, and Light/Twilight 320/390/1280 hygiene.
// ============================================================

import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  seedIndexedDB,
  type SeedAccount,
  type SeedCategory,
  type SeedData,
  type SeedTransactionTemplate,
} from './fixtures';

const THEME_KEY = 'expense_tracker_theme_v1';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function isoToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const BASE_ACCOUNTS: SeedAccount[] = [
  { id: 'acct-bank', name: 'Bank A', startingBalance: 10000, accountClass: 'asset', accountType: 'bank', includeInSpendableTotal: true },
  { id: 'acct-bank2', name: 'Bank B', startingBalance: 5000, accountClass: 'asset', accountType: 'bank', includeInSpendableTotal: true },
  { id: 'acct-cash', name: 'Cash', startingBalance: 2000, accountClass: 'asset', accountType: 'cash', includeInSpendableTotal: true },
  { id: 'acct-gcash', name: 'GCash', startingBalance: 0, accountClass: 'asset', accountType: 'bank', includeInSpendableTotal: true },
];

const STRESS_ACCOUNTS: SeedAccount[] = [
  ...Array.from({ length: 12 }, (_, index) => ({
    id: `acct-${index + 1}`,
    name: `Account ${String(index + 1).padStart(2, '0')}`,
    startingBalance: index * 100,
    accountClass: 'asset',
    accountType: index % 2 === 0 ? 'bank' : 'cash',
    includeInSpendableTotal: true,
  })),
  {
    id: 'acct-archived',
    name: 'Archived Wallet',
    startingBalance: 50,
    archived: true,
    accountClass: 'asset',
    accountType: 'bank',
  },
];

const BASE_CATEGORIES: SeedCategory[] = [
  { id: 'cat-food', name: 'Food', type: 'expense' },
  { id: 'cat-transport', name: 'Transport', type: 'expense' },
  { id: 'cat-salary', name: 'Salary', type: 'income' },
  { id: 'cat-transfer', name: 'Transfer', type: 'transaction' },
];

const STRESS_CATEGORIES: SeedCategory[] = [
  ...Array.from({ length: 12 }, (_, index) => ({
    id: `cat-expense-${index + 1}`,
    name: `Expense Category ${String(index + 1).padStart(2, '0')}`,
    type: 'expense',
  })),
  { id: 'cat-income-1', name: 'Salary', type: 'income' },
  { id: 'cat-income-2', name: 'Bonus', type: 'income' },
  { id: 'cat-transfer-1', name: 'Bank Transfer', type: 'transaction' },
  { id: 'cat-transfer-2', name: 'Card Payment', type: 'transaction' },
];

function makeStressTemplates(): SeedTransactionTemplate[] {
  return Array.from({ length: 12 }, (_, index) => {
    const n = index + 1;
    return {
      id: `tpl-polish-${n}`,
      name:
        n === 1
          ? 'A Thirty-Six Character Template Name for Truncation'
          : n === 2
            ? 'Variable Amount Template'
            : n === 3
              ? 'Broken Archived Wallet Template'
              : `Polish Template ${String(n).padStart(2, '0')}`,
      type: 'expense',
      entryKind: 'standard',
      amount: n === 2 ? null : n === 1 ? 125000 : 125 + n,
      category: 'Expense Category 01',
      categoryId: 'cat-expense-1',
      fromAccount: n === 3 ? 'acct-archived' : 'acct-1',
      toAccount: null,
      description: '',
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
      schedule: null,
      sortOrder: n * 1000,
      createdAt: 1,
      updatedAt: 1,
    };
  });
}

async function openQuickAdd(page: Page): Promise<Locator> {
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

async function ensureHideAmounts(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Toggle hide amounts' });
  await expect(toggle).toBeVisible();
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if ((await toggle.getAttribute('aria-pressed')) === 'true') return;
    await toggle.click();
    await page.waitForTimeout(100);
  }
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
}

async function expectNoOverflow(page: Page, dialog?: Locator): Promise<void> {
  const overflow = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    docClient: document.documentElement.clientWidth,
    bodyScroll: document.body.scrollWidth,
    bodyClient: document.body.clientWidth,
  }));
  expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);
  expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.bodyClient + 1);
  if (dialog) {
    const inner = await dialog.evaluate((root) => {
      const body = root.querySelector('[data-testid="quick-add-scroll-body"]');
      if (!body) return null;
      return { scrollWidth: body.scrollWidth, clientWidth: body.clientWidth };
    });
    if (inner) expect(inner.scrollWidth).toBeLessThanOrEqual(inner.clientWidth + 1);
  }
}

async function expectDialogContrast(dialog: Locator): Promise<void> {
  const failures = await dialog.evaluate((root) => {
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
      let result: [number, number, number, number] =
        rootBg[3] > 0 ? rootBg : parseColor(getComputedStyle(document.body).backgroundColor);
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
        'h2, p, span, label, button:not(:disabled), a[href], input, [role="alert"], [role="status"]',
      ),
    ).filter((element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) return false;
      if (element instanceof HTMLInputElement && (element.value === '' || element.type === 'search')) {
        return element.placeholder.length > 0;
      }
      return (element.textContent?.trim().length ?? 0) > 0;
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
          `contrast ${ratio.toFixed(2)} < 4.5 for ${element.tagName} "${element.textContent
            ?.trim()
            .slice(0, 40)}" fg=${JSON.stringify(fg)} bg=${JSON.stringify(bg)}`,
        );
      }
    }
    return issues;
  });
  expect(failures).toEqual([]);
}

async function expectTouchTarget(locator: Locator, min = 44): Promise<void> {
  const box = await locator.boundingBox();
  expect(box).toBeTruthy();
  if (!box) return;
  expect(box.width).toBeGreaterThanOrEqual(min);
  expect(box.height).toBeGreaterThanOrEqual(min);
}

test.describe('QuickAdd polish pass W1 terminology', () => {
  test('entry surfaces use Expense/Income/Transfer + Save labels while account metrics keep Inflow/Outflow', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    await page.setViewportSize({ width: 1280, height: 900 });
    await seedIndexedDB(page, {
      accounts: BASE_ACCOUNTS,
      categories: BASE_CATEGORIES,
      transactions: [
        {
          amount: 120,
          date: isoToday(),
          type: 'expense',
          category: 'Food',
          categoryId: 'cat-food',
          fromAccount: 'acct-cash',
          toAccount: null,
        },
      ],
    });
    await page.goto('/');
    const dialog = await openQuickAdd(page);
    const typeGroup = dialog.getByRole('group', { name: 'Transaction type' });
    for (const label of ['Expense', 'Income', 'Transfer']) {
      await expect(typeGroup.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
    await expect(typeGroup.getByRole('button', { name: /Outflow|Inflow/ })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Save Expense', exact: true })).toBeVisible();
    await typeGroup.getByRole('button', { name: 'Income', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Save Income', exact: true })).toBeVisible();
    await typeGroup.getByRole('button', { name: 'Transfer', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Save Transfer', exact: true })).toBeVisible();
    await typeGroup.getByRole('button', { name: 'Expense', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Save Expense', exact: true })).toBeVisible();
    await expect(dialog).not.toContainText('Save Outflow');
    await expect(dialog).not.toContainText('Save Inflow');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Account-flow metrics remain Inflow/Outflow on the Accounts hub.
    await page.goto('/accounts');
    const main = page.locator('main');
    await expect(main.getByText('Inflow', { exact: true }).first()).toBeVisible();
    await expect(main.getByText('Outflow', { exact: true }).first()).toBeVisible();

    // Settings Templates uses Expense/Income/Transfer + Refund badge/options.
    await page.goto('/settings?section=templates');
    const section = page.getByTestId('templates-section');
    await expect(section.getByTestId('btn-new-template')).toBeVisible();
    await section.getByTestId('btn-new-template').click();
    const modal = page.getByRole('dialog');
    const modalTypeGroup = modal.getByRole('group', { name: 'Template type' });
    for (const label of ['Expense', 'Income', 'Transfer']) {
      await expect(modalTypeGroup.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
    await expect(modalTypeGroup.getByRole('button', { name: /Outflow|Inflow/ })).toHaveCount(0);
    await modal.getByRole('button', { name: 'Close' }).click();
    expect(consoleErrors).toEqual([]);
  });
});

test.describe('QuickAdd polish pass W2/W3 templates', () => {
  const templateFixture: SeedData = {
    accounts: [
      ...BASE_ACCOUNTS,
      {
        id: 'acct-archived',
        name: 'Old Wallet',
        startingBalance: 100,
        archived: true,
        accountClass: 'asset',
        accountType: 'bank',
      },
    ],
    categories: STRESS_CATEGORIES,
    transactions: [],
    transactionTemplates: makeStressTemplates(),
  };

  test('picker selection/close/focus/search/Escape/status and chip titles across desktop and compact', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    await page.setViewportSize({ width: 1280, height: 900 });
    await seedIndexedDB(page, templateFixture);
    await page.goto('/');
    let dialog = await openQuickAdd(page);
    await expect(dialog.getByTestId('quick-add-templates-strip').locator('[data-testid^="template-chip-tpl-polish-"]')).toHaveCount(8);
    const allChip = dialog.getByTestId('template-chip-all');
    await expect(allChip).toHaveText('All (12)');
    await expect(allChip).toHaveAttribute('aria-expanded', 'false');
    await expect(allChip).not.toHaveAttribute('aria-controls', /.*/);

    // W3: truncation retained, title matches accessible label, broken warning.
    const longChip = dialog.getByTestId('template-chip-tpl-polish-1');
    await expect(longChip).toHaveAttribute('title', await longChip.getAttribute('aria-label') ?? '');
    const longChipClass = (await longChip.getAttribute('class')) ?? '';
    expect(longChipClass).toContain('max-w-[240px]');
    expect(longChipClass).not.toContain('line-clamp');
    const longTitle = (await longChip.getAttribute('title')) ?? '';
    expect(longTitle).toContain('A Thirty-Six Character Template Name for Truncation');
    expect(longTitle).toContain('₱125,000.00');
    const brokenChip = dialog.getByTestId('template-chip-tpl-polish-3');
    expect(await brokenChip.getAttribute('title')).toBe(await brokenChip.getAttribute('aria-label'));
    expect((await brokenChip.getAttribute('title')) ?? '').toContain('Needs template update: Account archived');

    // Open picker: desktop focuses search; select fixed item closes/unmounts/announces and focuses All.
    await allChip.click();
    await expect(allChip).toHaveAttribute('aria-expanded', 'true');
    await expect(allChip).toHaveAttribute('aria-controls', 'quick-add-template-picker');
    const search = dialog.getByLabel('Filter templates');
    await expect(search).toBeFocused();
    await search.fill('Polish Template 12');
    await expect(dialog.getByTestId('template-picker-item-tpl-polish-12')).toBeVisible();
    await expect(dialog.getByTestId('template-picker-item-tpl-polish-1')).toHaveCount(0);
    const list = dialog.getByTestId('quick-add-template-picker').locator('.max-h-52');
    await list.evaluate((el) => {
      (el as HTMLElement).scrollTop = 80;
    });
    await dialog.getByTestId('template-picker-item-tpl-polish-12').click();
    await expect(dialog.getByTestId('quick-add-template-picker')).toHaveCount(0);
    await expect(allChip).toHaveAttribute('aria-expanded', 'false');
    await expect(allChip).not.toHaveAttribute('aria-controls', /.*/);
    await expect(allChip).toBeFocused();
    await expect(dialog.getByRole('status')).toHaveText('Selected template “Polish Template 12”.');
    await allChip.click();
    await expect(dialog.getByLabel('Filter templates')).toHaveValue('');
    const reopenedList = dialog.getByTestId('quick-add-template-picker').locator('.max-h-52');
    expect(await reopenedList.evaluate((el) => (el as HTMLElement).scrollTop)).toBe(0);

    // Manual toggle-off closes/clears and restores trigger focus.
    await dialog.getByLabel('Filter templates').fill('Polish');
    await allChip.click();
    await expect(dialog.getByTestId('quick-add-template-picker')).toHaveCount(0);
    await expect(allChip).toBeFocused();

    // Variable selection on desktop focuses Amount.
    await allChip.click();
    await dialog.getByTestId('template-picker-item-tpl-polish-2').click();
    await expect(dialog.getByLabel('Amount', { exact: true })).toBeFocused();
    await expect(dialog.getByTestId('quick-add-template-picker')).toHaveCount(0);

    // Escape closes picker first, second Escape closes sheet.
    await allChip.click();
    await dialog.getByLabel('Filter templates').fill('Polish');
    await page.keyboard.press('Escape');
    await expect(dialog.getByTestId('quick-add-template-picker')).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(allChip).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Compact/coarse: open focuses picker panel (not search); variable selection focuses All.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    dialog = await openQuickAdd(page);
    const compactAll = dialog.getByTestId('template-chip-all');
    await expectTouchTarget(compactAll);
    await compactAll.click();
    const panel = dialog.getByRole('region', { name: 'Template picker' });
    await expect(panel).toBeFocused();
    await expect(dialog.getByLabel('Filter templates')).not.toBeFocused();
    await expectTouchTarget(dialog.getByTestId('template-picker-item-tpl-polish-2'));
    await dialog.getByTestId('template-picker-item-tpl-polish-2').click();
    await expect(compactAll).toBeFocused();
    await expect(dialog.getByTestId('quick-add-template-picker')).toHaveCount(0);
    await expectNoOverflow(page, dialog);
    await page.keyboard.press('Escape');

    expect(consoleErrors).toEqual([]);
  });

  test('hideAmounts masks chip/picker titles with no raw amount leak', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedIndexedDB(page, templateFixture);
    await page.goto('/');
    await ensureHideAmounts(page);
    const dialog = await openQuickAdd(page);
    const chip = dialog.getByTestId('template-chip-tpl-polish-1');
    const title = (await chip.getAttribute('title')) ?? '';
    expect(title).toBe(await chip.getAttribute('aria-label'));
    expect(title).toContain('****');
    expect(title).not.toMatch(/₱\s?\d/);
    expect(title).not.toContain('125000');
    await dialog.getByTestId('template-chip-all').click();
    const item = dialog.getByTestId('template-picker-item-tpl-polish-1');
    const itemTitle = (await item.getAttribute('title')) ?? '';
    expect(itemTitle).toBe(await item.getAttribute('aria-label'));
    expect(itemTitle).toContain('****');
    expect(itemTitle).not.toMatch(/₱\s?\d/);
    const attrLeak = await dialog.evaluate((root) =>
      Array.from(root.querySelectorAll('*')).flatMap((el) => [
        el.getAttribute('title') ?? '',
        el.getAttribute('aria-label') ?? '',
      ]),
    );
    for (const value of attrLeak) {
      expect(value).not.toMatch(/₱\s?\d/);
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  });
});

test.describe('QuickAdd polish pass W4 rail search', () => {
  const stressFixture: SeedData = {
    accounts: STRESS_ACCOUNTS,
    categories: STRESS_CATEGORIES,
    transactions: [],
    transactionTemplates: makeStressTemplates(),
  };

  test('12 accounts + 12 expense categories: trigger/filter/no-match/archived/select/focus/ARIA/one-open/Escape/type reset/validation', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    await page.setViewportSize({ width: 1280, height: 900 });
    await seedIndexedDB(page, stressFixture);
    await page.goto('/');
    const dialog = await openQuickAdd(page);
    const fromGroup = dialog.getByRole('group', { name: 'From Account' });
    const categoryGroup = dialog.getByRole('group', { name: 'Category' });
    const fromTrigger = dialog.getByTestId('from-account-search-trigger');
    const categoryTrigger = dialog.getByTestId('category-search-trigger');
    await expect(fromTrigger).toBeVisible();
    await expect(categoryTrigger).toBeVisible();
    await expect(fromTrigger).toHaveAttribute('data-picker-trigger', 'true');
    await expect(fromTrigger).toHaveAttribute('aria-label', 'Search accounts');
    await expect(fromTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect(fromTrigger).not.toHaveAttribute('aria-controls', /.*/);
    await expect(fromTrigger).not.toHaveAttribute('data-chip-selected', /.*/);
    const fromTriggerBox = await fromTrigger.boundingBox();
    const firstChipBox = await fromGroup.getByRole('button', { name: 'Account 01', exact: true }).boundingBox();
    if (fromTriggerBox && firstChipBox) {
      expect(fromTriggerBox.x).toBeLessThanOrEqual(firstChipBox.x);
    }

    await fromTrigger.click();
    await expect(fromTrigger).toHaveAttribute('aria-expanded', 'true');
    await expect(fromTrigger).toHaveAttribute('aria-controls', 'quick-add-from-account-search-panel');
    const fromPanel = dialog.getByTestId('from-account-search-panel');
    await expect(fromPanel).toHaveAttribute('id', 'quick-add-from-account-search-panel');
    const filter = dialog.getByLabel('Filter accounts');
    await expect(filter).toBeFocused();
    await expect(dialog.getByTestId('from-account-search-item-acct-archived')).toHaveCount(0);
    await filter.fill('  ACCOUNT 12 ');
    await expect(dialog.getByTestId('from-account-search-item-acct-12')).toBeVisible();
    await expect(dialog.getByTestId('from-account-search-item-acct-1')).toHaveCount(0);
    await filter.fill('no-such-account');
    await expect(fromPanel.getByRole('status')).toHaveText('No accounts match your search.');
    await filter.fill('Account 12');
    await expect(dialog.getByTestId('from-account-search-item-acct-12')).toHaveAttribute('aria-pressed', 'false');
    await dialog.getByTestId('from-account-search-item-acct-12').click();
    await expect(dialog.getByTestId('from-account-search-panel')).toHaveCount(0);
    await expect(fromTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect(fromTrigger).not.toHaveAttribute('aria-controls', /.*/);
    const selectedAccountChip = fromGroup.getByRole('button', { name: 'Account 12', exact: true });
    await expect(selectedAccountChip).toHaveAttribute('aria-pressed', 'true');
    await expect(selectedAccountChip).toBeFocused();

    // Toggle off clears query and restores trigger focus.
    await fromTrigger.click();
    await expect(dialog.getByLabel('Filter accounts')).toHaveValue('');
    await dialog.getByLabel('Filter accounts').fill('Account');
    await fromTrigger.click();
    await expect(dialog.getByTestId('from-account-search-panel')).toHaveCount(0);
    await expect(fromTrigger).toBeFocused();
    await fromTrigger.click();
    await expect(dialog.getByLabel('Filter accounts')).toHaveValue('');

    // One panel at a time: opening category closes From; opening template picker closes category.
    await categoryTrigger.click();
    await expect(dialog.getByTestId('from-account-search-panel')).toHaveCount(0);
    await expect(fromTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect(categoryTrigger).toHaveAttribute('aria-controls', 'quick-add-category-search-panel');
    const categoryPanel = dialog.getByTestId('category-search-panel');
    const categoryFilter = dialog.getByLabel('Filter categories');
    await expect(categoryFilter).toBeFocused();
    await categoryFilter.fill('no-such-category');
    await expect(categoryPanel.getByRole('status')).toHaveText('No categories match your search.');
    await categoryFilter.fill('EXPENSE CATEGORY 03');
    await expect(dialog.getByTestId('category-search-item-cat-expense-3')).toBeVisible();
    const allChip = dialog.getByTestId('template-chip-all');
    await allChip.click();
    await expect(dialog.getByTestId('category-search-panel')).toHaveCount(0);
    await expect(categoryTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect(categoryTrigger).not.toHaveAttribute('aria-controls', /.*/);
    await expect(dialog.getByTestId('quick-add-template-picker')).toBeVisible();
    await categoryTrigger.click();
    await expect(dialog.getByTestId('quick-add-template-picker')).toHaveCount(0);
    await expect(dialog.getByTestId('category-search-panel')).toBeVisible();
    await categoryFilter.fill('Expense Category 03');
    await dialog.getByTestId('category-search-item-cat-expense-3').click();
    const selectedCategoryChip = categoryGroup.getByRole('button', { name: 'Expense Category 03', exact: true });
    await expect(selectedCategoryChip).toHaveAttribute('aria-pressed', 'true');
    await expect(selectedCategoryChip).toBeFocused();
    await expect(dialog.getByTestId('category-search-panel')).toHaveCount(0);

    // Escape hierarchy: first closes panel and restores trigger focus, second closes sheet.
    await fromTrigger.click();
    await dialog.getByLabel('Filter accounts').fill('Account 02');
    await page.keyboard.press('Escape');
    await expect(dialog.getByTestId('from-account-search-panel')).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(fromTrigger).toBeFocused();
    await fromTrigger.click();
    await expect(dialog.getByLabel('Filter accounts')).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(dialog.getByTestId('from-account-search-panel')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.evaluate(() => localStorage.removeItem('expense_tracker_quick_add_defaults_v1'));

    // Type switch closes/unmounts panel and clears query; Transfer shows To search.
    const reopened = await openQuickAdd(page);
    const reopenedCategoryTrigger = reopened.getByTestId('category-search-trigger');
    await reopenedCategoryTrigger.click();
    await reopened.getByLabel('Filter categories').fill('Expense Category 02');
    const typeGroup = reopened.getByRole('group', { name: 'Transaction type' });
    await typeGroup.getByRole('button', { name: 'Transfer', exact: true }).click();
    await expect(reopened.getByTestId('category-search-panel')).toHaveCount(0);
    await expect(reopened.getByTestId('category-search-trigger')).toHaveCount(0);
    await expect(reopened.getByTestId('to-account-search-trigger')).toBeVisible();
    await typeGroup.getByRole('button', { name: 'Expense', exact: true }).click();
    await expect(reopened.getByTestId('category-search-trigger')).toBeVisible();
    await reopened.getByTestId('category-search-trigger').click();
    await expect(reopened.getByLabel('Filter categories')).toHaveValue('');

    // Validation fallback targets first option chip, never the Search trigger.
    await reopened.getByRole('group', { name: 'Category' }).getByRole('button', { name: 'Expense Category 01', exact: true }).click();
    await reopened.getByLabel('Amount', { exact: true }).fill('25');
    await reopened.getByTestId('from-account-search-trigger').click();
    await reopened.getByLabel('Filter accounts').fill('Account 05');
    await reopened.getByRole('button', { name: 'Save Expense', exact: true }).click();
    await expect(reopened.getByTestId('from-account-search-panel')).toHaveCount(0);
    await expect(
      reopened.getByRole('group', { name: 'From Account' }).getByRole('button', { name: 'Account 01', exact: true }),
    ).toBeFocused();
    await expect(reopened.getByTestId('from-account-search-trigger')).not.toBeFocused();
    await expectNoOverflow(page, reopened);
    await page.keyboard.press('Escape');
    await expectNoOverflow(page);

    expect(consoleErrors).toEqual([]);
  });

  test('geometry fixture 4 accounts / 2 categories keeps no search trigger and first-paint hierarchy', async ({
    page,
  }) => {
    await seedIndexedDB(page, {
      accounts: BASE_ACCOUNTS,
      categories: BASE_CATEGORIES.slice(0, 2),
      transactions: [],
    });
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 320, height: 640 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto('/');
      const dialog = await openQuickAdd(page);
      await expect(dialog.getByTestId('from-account-search-trigger')).toHaveCount(0);
      await expect(dialog.getByTestId('category-search-trigger')).toHaveCount(0);
      const geometry = await dialog.evaluate((root) => {
        const box = (el: Element | null) => {
          const rect = (el ?? document.body).getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom };
        };
        const body = root.querySelector<HTMLElement>('[data-testid="quick-add-scroll-body"]');
        const amount = root.querySelector('input[aria-label="Amount"]');
        const from = root.querySelector('[role="group"][aria-label="From Account"]');
        const category = root.querySelector('[role="group"][aria-label="Category"]');
        const submit = root.querySelector('[data-testid="quick-add-sticky-footer"] button[type="submit"]');
        return {
          body: { ...box(body), scrollTop: body?.scrollTop ?? 0 },
          amount: box(amount),
          from: box(from),
          category: box(category),
          submit: box(submit),
        };
      });
      expect(geometry.amount.top).toBeGreaterThanOrEqual(geometry.body.top - 1);
      expect(geometry.amount.bottom).toBeLessThanOrEqual(geometry.body.bottom + 1);
      expect(geometry.from.top).toBeGreaterThanOrEqual(geometry.body.top - 1);
      expect(geometry.from.bottom).toBeLessThanOrEqual(geometry.body.bottom + 1);
      if (viewport.width === 390) {
        expect(geometry.category.top).toBeGreaterThanOrEqual(geometry.body.top - 1);
        expect(geometry.category.bottom).toBeLessThanOrEqual(geometry.body.bottom + 1);
      } else {
        expect(geometry.category.top).toBeLessThan(geometry.body.bottom);
      }
      expect(geometry.submit.bottom).toBeLessThanOrEqual(viewport.height + 1);
      expect(geometry.body.scrollTop).toBe(0);
      await expectNoOverflow(page, dialog);
      await page.keyboard.press('Escape');
    }
  });
});

test.describe('QuickAdd polish pass W5 setup notice', () => {
  test('empty setup links are >=44px rows with >=8px gap, exact copy/hrefs, no overflow, sticky Save, and validation fallback', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    await seedIndexedDB(page, { accounts: [], categories: [], transactions: [] });
    for (const viewport of [
      { width: 320, height: 640 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto('/');
      const dialog = await openQuickAdd(page);
      const notice = dialog.getByTestId('quick-add-setup-notice');
      await expect(notice).toBeVisible();
      await expect(notice).toHaveAttribute('tabindex', '-1');
      const accountLink = notice.getByRole('link', { name: 'Add an account in Settings', exact: true });
      const categoryLink = notice.getByRole('link', { name: 'Add categories in Settings', exact: true });
      await expect(accountLink).toHaveAttribute('href', /^\/settings\/?\?section=accounts$/);
      await expect(categoryLink).toHaveAttribute('href', /^\/settings\/?\?section=categories$/);
      await expectTouchTarget(accountLink);
      await expectTouchTarget(categoryLink);
      const geometry = await notice.evaluate((root) => {
        const items = Array.from(root.querySelectorAll('li'));
        return items.map((item) => {
          const rect = item.getBoundingClientRect();
          const link = item.querySelector('a');
          const linkRect = link?.getBoundingClientRect();
          return {
            top: rect.top,
            bottom: rect.bottom,
            linkTop: linkRect?.top ?? 0,
            linkBottom: linkRect?.bottom ?? 0,
            linkHeight: linkRect?.height ?? 0,
            linkWidth: linkRect?.width ?? 0,
            wraps: getComputedStyle(item).flexWrap,
          };
        });
      });
      expect(geometry.length).toBeGreaterThanOrEqual(2);
      for (const row of geometry) {
        expect(row.wraps).toBe('wrap');
        expect(row.linkHeight).toBeGreaterThanOrEqual(44);
        expect(row.linkWidth).toBeGreaterThanOrEqual(44);
        expect(row.linkHeight).toBeLessThanOrEqual(48);
      }
      for (let index = 1; index < geometry.length; index += 1) {
        expect(geometry[index].top - geometry[index - 1].bottom).toBeGreaterThanOrEqual(8);
      }
      await expectNoOverflow(page, dialog);
      const footer = dialog.getByTestId('quick-add-sticky-footer');
      const submit = dialog.getByRole('button', { name: 'Save Expense', exact: true });
      await expect(submit).toBeVisible();
      const submitBox = await submit.boundingBox();
      expect(submitBox).toBeTruthy();
      if (submitBox) expect(submitBox.y + submitBox.height).toBeLessThanOrEqual(viewport.height + 1);
      await expect(footer).toBeVisible();

      await dialog.getByLabel('Amount', { exact: true }).fill('10');
      await submit.click();
      const alert = dialog.getByRole('alert');
      await expect(alert).toContainText('Add one in Settings');
      await expect(notice).toBeFocused();
      const noticeClass = (await notice.getAttribute('class')) ?? '';
      expect(noticeClass).toContain('focus:ring-2');
      await expectNoOverflow(page, dialog);
      await page.keyboard.press('Escape');
    }
    expect(consoleErrors).toEqual([]);
  });
});

test.describe('QuickAdd polish pass theme/viewport matrix', () => {
  test('320/390/1280 Light/Twilight: picker, rail search, setup notice surfaces stay overflow-free and readable', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    await seedIndexedDB(page, {
      accounts: STRESS_ACCOUNTS,
      categories: STRESS_CATEGORIES,
      transactions: [],
      transactionTemplates: makeStressTemplates(),
    });
    await page.goto('/');
    const viewports = [
      { width: 320, height: 640 },
      { width: 390, height: 844 },
      { width: 1280, height: 900 },
    ];
    for (const theme of ['light', 'twilight'] as const) {
      await page.evaluate(
        ({ themeKey, nextTheme }) => localStorage.setItem(themeKey, nextTheme),
        { themeKey: THEME_KEY, nextTheme: theme },
      );
      await page.reload();
      await expect(page.locator('header')).toBeVisible();
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        const dialog = await openQuickAdd(page);
        await expectNoOverflow(page, dialog);
        await expectDialogContrast(dialog);
        if (viewport.width < 1024) {
          await expectTouchTarget(dialog.getByTestId('from-account-search-trigger'));
          await expectTouchTarget(dialog.getByTestId('category-search-trigger'));
          await expectTouchTarget(dialog.getByTestId('template-chip-all'));
        }
        await dialog.getByTestId('template-chip-all').click();
        await expect(dialog.getByTestId('quick-add-template-picker')).toBeVisible();
        await expectNoOverflow(page, dialog);
        await expectDialogContrast(dialog);
        await page.keyboard.press('Escape');
        await expect(dialog.getByTestId('quick-add-template-picker')).toHaveCount(0);
        await dialog.getByTestId('category-search-trigger').click();
        await expect(dialog.getByTestId('category-search-panel')).toBeVisible();
        await dialog.getByLabel('Filter categories').fill('Expense Category 01');
        await expectNoOverflow(page, dialog);
        await expectDialogContrast(dialog);
        await page.keyboard.press('Escape');
        await expect(dialog.getByTestId('category-search-panel')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      }
    }
    expect(consoleErrors).toEqual([]);
  });
});
