// ============================================================
// E2E: QuickAdd UX Pass (v0.38.2)
//
// Isolated synthetic IndexedDB data only; blank-env local-only app.
// Covers compact first-paint geometry, keypad disclosure ARIA,
// active hideAmounts editing/remasking/prefix/preview, validation
// targeting/ARIA, neutral guidance focus behavior, and Light/Twilight
// contrast + overflow.
// ============================================================

import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  seedIndexedDB,
  type SeedAccount,
  type SeedCategory,
  type SeedTransaction,
} from './fixtures';

const THEME_KEY = 'expense_tracker_theme_v1';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function isoToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function currentMonthDate(day: number): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(Math.min(day, 28))}`;
}

const ACCOUNTS: SeedAccount[] = [
  {
    id: 'acct-bank',
    name: 'Bank A',
    startingBalance: 10000,
    archived: false,
    accountClass: 'asset',
    accountType: 'bank',
    includeInSpendableTotal: true,
  },
  {
    id: 'acct-bank2',
    name: 'Bank B',
    startingBalance: 5000,
    archived: false,
    accountClass: 'asset',
    accountType: 'bank',
    includeInSpendableTotal: true,
  },
  {
    id: 'acct-cash',
    name: 'Cash',
    startingBalance: 2000,
    archived: false,
    accountClass: 'asset',
    accountType: 'cash',
    includeInSpendableTotal: true,
  },
  {
    id: 'acct-gcash',
    name: 'GCash',
    startingBalance: 0,
    archived: false,
    accountClass: 'asset',
    accountType: 'bank',
    includeInSpendableTotal: true,
  },
];

const CATEGORIES: SeedCategory[] = [
  { id: 'cat-food', name: 'Food', type: 'expense' },
  { id: 'cat-transport', name: 'Transport', type: 'expense' },
  { id: 'cat-salary', name: 'Salary', type: 'income' },
  { id: 'cat-transfer', name: 'Transfer', type: 'transaction' },
];

async function seedStore(
  page: Page,
  store: string,
  records: Record<string, unknown>[],
): Promise<void> {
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

async function openQuickAdd(page: Page): Promise<Locator> {
  const width = page.viewportSize()?.width ?? 0;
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
      return {
        scrollWidth: body.scrollWidth,
        clientWidth: body.clientWidth,
      };
    });
    if (inner) expect(inner.scrollWidth).toBeLessThanOrEqual(inner.clientWidth + 1);
  }
}

async function expectMaskedAmount(
  page: Page,
  input: Locator,
  raw?: string,
): Promise<void> {
  await expect(input).toHaveValue('');
  await expect(input).toHaveAttribute('placeholder', '****');
  const state = await input.evaluate((el) => {
    const card = el.parentElement?.parentElement ?? el.parentElement;
    return {
      value: (el as HTMLInputElement).value,
      valueAttr: el.getAttribute('value') ?? '',
      outer: el.outerHTML,
      cardText: card?.textContent ?? '',
    };
  });
  expect(state.value).toBe('');
  expect(state.valueAttr).toBe('');
  expect(state.cardText).not.toContain('₱');
  if (raw !== undefined) {
    expect(state.outer).not.toContain(raw);
    expect(state.cardText).not.toContain(raw);
  }
  // No raw value should leak into DOM attributes anywhere in the dialog.
  if (raw !== undefined) {
    const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    const attributes = await dialog.evaluate((root) =>
      Array.from(root.querySelectorAll('*')).flatMap((el) =>
        Array.from(el.attributes).map((attr) => attr.value),
      ),
    );
    for (const value of attributes) {
      expect(value).not.toContain(raw);
    }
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
        'h2, p, span, label, button:not(:disabled), a[href], [role="alert"]',
      ),
    ).filter((element) => {
      const rect = element.getBoundingClientRect();
      return (
        rect.width > 1 &&
        rect.height > 1 &&
        (element.textContent?.trim().length ?? 0) > 0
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

type RectBox = {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
};

async function dialogGeometry(dialog: Locator): Promise<{
  body: RectBox & { scrollTop: number; scrollWidth: number; clientWidth: number };
  amount: RectBox;
  from: RectBox;
  category: RectBox;
  categoryHeading: RectBox | null;
  footer: RectBox;
  submit: RectBox;
}> {
  return dialog.evaluate((root) => {
    const box = (el: Element | null) => {
      const rect = (el ?? document.body).getBoundingClientRect();
      return {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
      };
    };
    const body = root.querySelector<HTMLElement>('[data-testid="quick-add-scroll-body"]');
    const amount = root.querySelector('input[aria-label="Amount"]');
    const from = root.querySelector('[role="group"][aria-label="From Account"]');
    const category = root.querySelector('[role="group"][aria-label="Category"]');
    const categoryHeading = category?.parentElement?.previousElementSibling ?? null;
    const footer = root.querySelector('[data-testid="quick-add-sticky-footer"]');
    const submit = footer?.querySelector('button[type="submit"]') ?? null;
    return {
      body: {
        ...box(body),
        scrollTop: body?.scrollTop ?? 0,
        scrollWidth: body?.scrollWidth ?? 0,
        clientWidth: body?.clientWidth ?? 0,
      },
      amount: box(amount),
      from: box(from),
      category: box(category),
      categoryHeading: categoryHeading ? box(categoryHeading) : null,
      footer: box(footer),
      submit: box(submit),
    };
  });
}

test.describe('QuickAdd UX pass geometry and disclosure', () => {
  test('desktop 1280x900 preserves expanded keypad, Amount initial focus, valid aria-controls, and neutral Done', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seedIndexedDB(page, { accounts: ACCOUNTS, categories: CATEGORIES, transactions: [] });
    await page.goto('/');
    const dialog = await openQuickAdd(page);

    await expect(dialog.getByLabel('Amount', { exact: true })).toBeFocused();
    const keypad = dialog.getByRole('group', { name: 'Numeric keypad' });
    await expect(keypad).toBeVisible();
    const toggle = dialog.getByRole('button', { name: 'Hide pad' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toHaveAttribute('aria-controls', 'quick-add-keypad');
    expect(await page.locator('#quick-add-keypad').count()).toBe(1);
    expect(await page.locator('#quick-add-keypad [role="group"]').count()).toBe(1);

    const done = dialog.getByRole('button', { name: 'Done' });
    const doneClass = (await done.getAttribute('class')) ?? '';
    expect(doneClass).not.toContain('var(--accent-primary)');
    expect(doneClass).toContain('var(--surface-subtle)');
    const submitClass =
      (await dialog.getByRole('button', { name: 'Save Outflow' }).getAttribute('class')) ?? '';
    expect(submitClass).toContain('var(--accent-primary)');

    // Done collapses the keyboard and moves focus to the Keypad toggle inside dialog.
    await done.click();
    await expect(dialog.getByRole('group', { name: 'Numeric keypad' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Keypad' })).toBeFocused();

    await expectNoOverflow(page, dialog);
  });

  test('390x844 and 320x640 first-paint hierarchy, keypad expand, touch targets, and no overflow', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    await seedIndexedDB(page, { accounts: ACCOUNTS, categories: CATEGORIES, transactions: [] });

    for (const viewport of [
      { width: 390, height: 844 },
      { width: 320, height: 640 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto('/');
      const dialog = await openQuickAdd(page);

      // Compact default: keypad collapsed, toggle label Keypad, no dangling IDREF.
      expect(await dialog.getByRole('group', { name: 'Numeric keypad' }).count()).toBe(0);
      expect(await page.locator('#quick-add-keypad').count()).toBe(0);
      const toggle = dialog.getByRole('button', { name: /^(Keypad|Hide pad)$/ });
      await expect(toggle).toHaveText('Keypad');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(toggle).not.toHaveAttribute('aria-controls', /.*/);
      await expect(dialog.getByRole('heading', { name: 'Quick Add' })).toBeFocused();
      await expect(dialog.getByLabel('Amount', { exact: true })).not.toBeFocused();

      const initial = await dialogGeometry(dialog);
      const body = initial.body;
      // Amount and From Account rail fully visible on first paint.
      expect(initial.amount.top).toBeGreaterThanOrEqual(body.top - 1);
      expect(initial.amount.bottom).toBeLessThanOrEqual(body.bottom + 1);
      expect(initial.from.top).toBeGreaterThanOrEqual(body.top - 1);
      expect(initial.from.bottom).toBeLessThanOrEqual(body.bottom + 1);
      // Sticky Save visible inside viewport; body starts at top.
      expect(initial.submit.bottom).toBeLessThanOrEqual(viewport.height + 1);
      expect(initial.footer.bottom).toBeLessThanOrEqual(viewport.height + 1);
      expect(body.scrollTop).toBe(0);
      expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth + 1);

      if (viewport.width === 390) {
        // 390: Category rail fully visible without scrolling.
        expect(initial.category.top).toBeGreaterThanOrEqual(body.top - 1);
        expect(initial.category.bottom).toBeLessThanOrEqual(body.bottom + 1);
      } else {
        // 320: Category heading/rail begins within the body viewport.
        expect(initial.categoryHeading).toBeTruthy();
        if (initial.categoryHeading) {
          expect(initial.categoryHeading.top).toBeGreaterThanOrEqual(body.top - 1);
          expect(initial.categoryHeading.top).toBeLessThan(body.bottom);
        }
        expect(initial.category.top).toBeLessThan(body.bottom);
      }

      // Expand keypad: fully visible/unclipped after scrollIntoView.
      await toggle.click();
      const keypadGroup = dialog.getByRole('group', { name: 'Numeric keypad' });
      await expect(keypadGroup).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-controls', 'quick-add-keypad');
      expect(await page.locator('#quick-add-keypad').count()).toBe(1);
      expect(await page.locator('#quick-add-keypad [role="group"]').count()).toBe(1);

      await expect
        .poll(async () => {
          const keypadBox = await page.locator('#quick-add-keypad').boundingBox();
          const bodyBox = await dialog
            .getByTestId('quick-add-scroll-body')
            .boundingBox();
          if (!keypadBox || !bodyBox) return false;
          return (
            keypadBox.y >= bodyBox.y - 1 &&
            keypadBox.y + keypadBox.height <= bodyBox.y + bodyBox.height + 1
          );
        })
        .toBe(true);

      const opened = await dialogGeometry(dialog);
      expect(opened.submit.bottom).toBeLessThanOrEqual(viewport.height + 1);
      await expectNoOverflow(page, dialog);

      // Keypad buttons remain h-12/touchable and inside body/viewport.
      const buttons = keypadGroup.getByRole('button');
      const buttonCount = await buttons.count();
      expect(buttonCount).toBe(16);
      for (let index = 0; index < buttonCount; index += 1) {
        const button = buttons.nth(index);
        const box = await button.boundingBox();
        expect(box).toBeTruthy();
        if (!box) continue;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
      }

      // Keypad toggle + footer Save + chips meet >=44px touch targets.
      for (const control of [
        toggle,
        dialog.getByRole('button', { name: 'Save Outflow' }),
        dialog.getByRole('group', { name: 'Category' }).getByRole('button').first(),
        dialog.getByRole('button', { name: 'Done' }),
      ]) {
        const box = await control.boundingBox();
        expect(box).toBeTruthy();
        if (box) expect(box.height).toBeGreaterThanOrEqual(44);
      }
      const closeBox = await dialog.getByRole('button', { name: 'Close' }).boundingBox();
      expect(closeBox).toBeTruthy();
      if (closeBox) {
        expect(closeBox.width).toBeGreaterThanOrEqual(44);
        expect(closeBox.height).toBeGreaterThanOrEqual(44);
      }

      // Done keeps focus inside the dialog on the Keypad toggle.
      await dialog.getByRole('button', { name: 'Done' }).click();
      await expect(dialog.getByRole('group', { name: 'Numeric keypad' })).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Keypad' })).toBeFocused();

      // Reopen keypad, then focusing native Amount collapses custom keypad (touch).
      await dialog.getByRole('button', { name: 'Keypad' }).click();
      await expect(keypadGroup).toBeVisible();
      const amountInput = dialog.getByLabel('Amount', { exact: true });
      await amountInput.focus();
      await expect(dialog.getByRole('group', { name: 'Numeric keypad' })).toHaveCount(0);
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(toggle).not.toHaveAttribute('aria-controls', /.*/);
      await expect(amountInput).toBeFocused();
      await expect(toggle).not.toBeFocused();

      await expectNoOverflow(page, dialog);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }

    expect(consoleErrors).toEqual([]);
  });

  test('broken template chip never widens the scroll body at 320/390/1280', async ({ page }) => {
    await seedIndexedDB(page, {
      accounts: [
        ...ACCOUNTS,
        {
          id: 'acct-archived',
          name: 'Old Wallet',
          startingBalance: 100,
          archived: true,
          accountClass: 'asset',
          accountType: 'bank',
        },
      ],
      categories: CATEGORIES,
      transactions: [],
      transactionTemplates: [
        {
          id: 'tpl-broken',
          name: 'Archived Wallet Test',
          type: 'expense',
          entryKind: 'standard',
          amount: 55,
          category: 'Food',
          categoryId: 'cat-food',
          fromAccount: 'acct-archived',
          toAccount: null,
          description: '',
          feeAmount: 0,
          feeCategory: null,
          feeCategoryId: null,
          schedule: null,
          sortOrder: 0,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });

    for (const viewport of [
      { width: 320, height: 640 },
      { width: 390, height: 844 },
      { width: 1280, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto('/');
      const dialog = await openQuickAdd(page);
      await expect(
        dialog.getByTestId('template-chip-warning-tpl-broken'),
      ).toBeVisible();
      await expect(dialog.getByTestId('template-chip-tpl-broken')).toHaveAttribute(
        'aria-label',
        /Needs template update/,
      );
      const body = dialog.getByTestId('quick-add-scroll-body');
      const metrics = await body.evaluate((el) => {
        const before = {
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        };
        el.scrollLeft = 100;
        return { ...before, scrollLeft: el.scrollLeft };
      });
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(metrics.scrollLeft).toBe(0);
      await expectNoOverflow(page, dialog);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
  });
});

test.describe('QuickAdd hideAmounts active editing', () => {
  test('Repeat prefill stays masked; keypad editing reveals/re-masks and preview/prefix/fee/template masking stay intact', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    await page.setViewportSize({ width: 1280, height: 900 });
    const seededTx: SeedTransaction = {
      id: 'tx-repeat',
      amount: 125,
      date: currentMonthDate(new Date().getDate()),
      type: 'expense',
      category: 'Food',
      categoryId: 'cat-food',
      fromAccount: 'acct-cash',
      toAccount: null,
      description: 'Coffee run',
    };
    await seedIndexedDB(page, {
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      transactions: [seededTx],
      transactionTemplates: [
        {
          id: 'tpl-fixed',
          name: 'Internet Bill',
          type: 'expense',
          entryKind: 'standard',
          amount: 180,
          category: 'Food',
          categoryId: 'cat-food',
          fromAccount: 'acct-cash',
          toAccount: null,
          description: 'Internet',
          feeAmount: 0,
          feeCategory: null,
          feeCategoryId: null,
          schedule: null,
          sortOrder: 0,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    await page.goto('/');
    await ensureHideAmounts(page);
    await page.goto('/transactions');
    const row = page.locator('tbody tr').filter({ hasText: 'Coffee run' }).first();
    await row.getByRole('button', { name: 'Repeat transaction' }).click();
    const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(dialog).toBeVisible();

    // Repeat prefill is masked on open with focus on the heading (not Amount).
    const amountInput = dialog.getByLabel('Amount', { exact: true });
    await expect(dialog.getByRole('heading', { name: 'Quick Add' })).toBeFocused();
    await expectMaskedAmount(page, amountInput, '125');

    // Keypad editing reveals raw draft + ₱ prefix while preview stays masked.
    await dialog.getByRole('button', { name: 'Add' }).click();
    await dialog.getByRole('button', { name: '5' }).click();
    await expect(amountInput).toHaveValue('125+5');
    const amountCard = amountInput.locator('xpath=../..');
    await expect(amountCard).toContainText('₱');
    await expect(dialog.getByTestId('amount-evaluated-preview')).toHaveText('= ****');

    // Done evaluates, collapses, re-masks + hides prefix, and keeps focus on Keypad toggle.
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog.getByRole('group', { name: 'Numeric keypad' })).toHaveCount(0);
    await expectMaskedAmount(page, amountInput, '130');
    await expect(dialog.getByRole('button', { name: 'Keypad' })).toBeFocused();

    // Native focus reveals raw result; Hide pad re-masks.
    await amountInput.focus();
    await expect(amountInput).toHaveValue('130');
    await expect(amountCard).toContainText('₱');
    await dialog.getByRole('button', { name: 'Keypad' }).click();
    await expect(dialog.getByRole('button', { name: 'Hide pad' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Hide pad' }).click();
    await expectMaskedAmount(page, amountInput, '130');

    // Outside focus/selection re-masks the active reveal.
    await amountInput.focus();
    await expect(amountInput).toHaveValue('130');
    await dialog
      .getByRole('group', { name: 'From Account' })
      .getByRole('button', { name: 'Bank A' })
      .click();
    await expectMaskedAmount(page, amountInput, '130');

    // Outside pointerdown (no focus move; Safari/touch) on Date remasks.
    await amountInput.focus();
    await expect(amountInput).toHaveValue('130');
    await dialog.getByLabel('Date', { exact: true }).dispatchEvent('pointerdown');
    await expectMaskedAmount(page, amountInput, '130');

    // Clicking Note remasks; move focus off Amount first since the synthetic
    // pointerdown above intentionally did not blur it.
    await dialog.getByLabel('Note').click();
    await expectMaskedAmount(page, amountInput, '130');
    await amountInput.focus();
    await expect(amountInput).toHaveValue('130');
    await dialog.getByLabel('Note').click();
    await expectMaskedAmount(page, amountInput, '130');

    // Closing clears the session; reopening does not leak the previous amount.
    await amountInput.focus();
    await expect(amountInput).toHaveValue('130');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();

    const reopened = await openQuickAdd(page);
    const reopenedAmount = reopened.getByLabel('Amount', { exact: true });
    await expect(reopened.getByRole('heading', { name: 'Quick Add' })).toBeFocused();
    await expect(reopenedAmount).toHaveValue('');
    const reopenedHtml = await reopened.evaluate((root) => root.innerHTML);
    expect(reopenedHtml).not.toContain('130');
    await expectMaskedAmount(page, reopenedAmount);

    // Template chips stay masked; selecting one keeps the amount masked.
    const templateChip = reopened.getByTestId('template-chip-tpl-fixed');
    await expect(templateChip).toContainText('****');
    await expect(templateChip).not.toContainText(/₱\s?\d/);
    await templateChip.click();
    await expectMaskedAmount(page, reopenedAmount, '180');

    // Template Save-as-template control remasks an active reveal.
    await reopenedAmount.focus();
    await expect(reopenedAmount).toHaveValue('180');
    await reopened.getByTestId('btn-open-save-template').click();
    await expectMaskedAmount(page, reopenedAmount, '180');

    // Fee masking/preview remains intact on transfers.
    await reopened
      .getByRole('group', { name: 'Transaction type' })
      .getByRole('button', { name: 'Transfer' })
      .click();
    await reopened.getByTestId('toggle-transfer-fee').click();
    const feeInput = reopened.getByTestId('input-transfer-fee');
    await expect(feeInput).toHaveValue('');
    await expect(feeInput).toHaveAttribute('placeholder', '****');
    await feeInput.focus();
    await feeInput.fill('15');
    await feeInput.blur();
    await expect(feeInput).toHaveValue('');
    await expect(feeInput).toHaveAttribute('placeholder', '****');
    const preview = reopened.getByTestId('transfer-fee-preview');
    await expect(preview).toContainText('****');
    await expect(preview).not.toContainText(/₱\s?\d/);

    expect(consoleErrors).toEqual([]);
  });

  test('compact masked template prefill: Keypad then Done with zero keypad keys remasks and focuses the toggle', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await seedIndexedDB(page, {
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      transactions: [],
      transactionTemplates: [
        {
          id: 'tpl-fixed',
          name: 'Internet Bill',
          type: 'expense',
          entryKind: 'standard',
          amount: 180,
          category: 'Food',
          categoryId: 'cat-food',
          fromAccount: 'acct-cash',
          toAccount: null,
          description: 'Internet',
          feeAmount: 0,
          feeCategory: null,
          feeCategoryId: null,
          schedule: null,
          sortOrder: 0,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    await page.goto('/');
    await ensureHideAmounts(page);
    const dialog = await openQuickAdd(page);
    const amountInput = dialog.getByLabel('Amount', { exact: true });
    await expect(dialog.getByRole('heading', { name: 'Quick Add' })).toBeFocused();
    await expectMaskedAmount(page, amountInput);

    await dialog.getByTestId('template-chip-tpl-fixed').click();
    await expectMaskedAmount(page, amountInput, '180');
    await dialog.getByRole('button', { name: 'Keypad' }).click();
    await expect(dialog.getByRole('group', { name: 'Numeric keypad' })).toBeVisible();
    // Opening the keypad alone does not reveal the masked prefill.
    await expectMaskedAmount(page, amountInput, '180');

    // Zero keypad-key interactions before Done must leave the amount masked.
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog.getByRole('group', { name: 'Numeric keypad' })).toHaveCount(0);
    await expectMaskedAmount(page, amountInput, '180');
    const toggle = dialog.getByRole('button', { name: 'Keypad' });
    await expect(toggle).toBeFocused();
    expect(await dialog.evaluate((root) => root.contains(document.activeElement))).toBe(true);

    // After Done, reopening the keypad then focusing Amount collapses the pad
    // and keeps focus on Amount (no focus steal to toggle) with active reveal.
    await toggle.click();
    await expect(dialog.getByRole('group', { name: 'Numeric keypad' })).toBeVisible();
    await amountInput.focus();
    await expect(dialog.getByRole('group', { name: 'Numeric keypad' })).toHaveCount(0);
    await expect(amountInput).toBeFocused();
    await expect(toggle).not.toBeFocused();
    await expect(amountInput).toHaveValue('180');
    const amountCard = amountInput.locator('xpath=../..');
    await expect(amountCard).toContainText('₱');
  });
});

test.describe('QuickAdd validation targeting and ARIA', () => {
  test('amount, category, From, both-accounts, and same-account errors focus/scroll the target and wire ARIA', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seedIndexedDB(page, { accounts: ACCOUNTS, categories: CATEGORIES, transactions: [] });
    await page.goto('/');
    const dialog = await openQuickAdd(page);
    const submit = dialog.getByRole('button', { name: 'Save Outflow' });
    const amountInput = dialog.getByLabel('Amount', { exact: true });
    const alert = dialog.locator('#quick-add-error');

    // Amount
    await submit.click();
    await expect(dialog.getByRole('alert')).toHaveText('Please enter a valid positive amount.');
    await expect(alert).toHaveAttribute('id', 'quick-add-error');
    await expect(amountInput).toBeFocused();
    await expect(amountInput).toHaveAttribute('aria-invalid', 'true');
    await expect(amountInput).toHaveAttribute('aria-describedby', 'quick-add-error');

    // Date
    await amountInput.fill('10');
    const dateInput = dialog.getByLabel('Date', { exact: true });
    await dateInput.fill('');
    await submit.click();
    await expect(dialog.getByRole('alert')).toHaveText('Please select a date.');
    await expect(dateInput).toHaveAttribute('aria-invalid', 'true');
    await expect(dateInput).toHaveAttribute('aria-describedby', 'quick-add-error');
    await expect(dateInput).toBeFocused();
    await dateInput.fill(isoToday());

    // Category
    await submit.click();
    await expect(dialog.getByRole('alert')).toHaveText('Please select a category.');
    const categoryGroup = dialog.getByRole('group', { name: 'Category' });
    await expect(categoryGroup).toHaveAttribute('aria-describedby', 'quick-add-error');
    const firstCategoryChip = categoryGroup.getByRole('button', { name: 'Food' });
    await expect(firstCategoryChip).toBeFocused();
    await expect(firstCategoryChip).not.toHaveAttribute('aria-invalid', 'true');

    // From Account
    await firstCategoryChip.click();
    await submit.click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'Please select a source account (From Account).',
    );
    const fromGroup = dialog.getByRole('group', { name: 'From Account' });
    await expect(fromGroup).toHaveAttribute('aria-describedby', 'quick-add-error');
    const firstFromChip = fromGroup.getByRole('button', { name: 'Bank A' });
    await expect(firstFromChip).toBeFocused();

    // Both accounts (transfer) -> From rail
    await firstFromChip.click();
    await dialog
      .getByRole('group', { name: 'Transaction type' })
      .getByRole('button', { name: 'Transfer' })
      .click();
    const submitTransfer = dialog.getByRole('button', { name: 'Save Transfer' });
    await submitTransfer.click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'Please select both From Account and To Account.',
    );
    await expect(fromGroup).toHaveAttribute('aria-describedby', 'quick-add-error');
    await expect(fromGroup.getByRole('button', { name: 'Bank A' })).toBeFocused();
    const toGroup = dialog.getByRole('group', { name: 'To Account' });
    await expect(toGroup).not.toHaveAttribute('aria-describedby', /.*/);

    // Same account -> To Account rail selected chip
    await toGroup.getByRole('button', { name: 'Bank A' }).click();
    await submitTransfer.click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'From Account and To Account must be different.',
    );
    await expect(toGroup).toHaveAttribute('aria-describedby', 'quick-add-error');
    await expect(fromGroup).not.toHaveAttribute('aria-describedby', /.*/);
    await expect(toGroup.getByRole('button', { name: 'Bank A' })).toBeFocused();
  });

  test('income destination, refund destination, and fee errors focus their controls with ARIA', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seedIndexedDB(page, { accounts: ACCOUNTS, categories: CATEGORIES, transactions: [] });
    await page.goto('/');
    const dialog = await openQuickAdd(page);
    const typeGroup = dialog.getByRole('group', { name: 'Transaction type' });
    const amountInput = dialog.getByLabel('Amount', { exact: true });
    await amountInput.fill('10');

    // Inflow destination
    await typeGroup.getByRole('button', { name: 'Inflow' }).click();
    await dialog.getByRole('button', { name: 'Save Inflow' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'Please select a destination account (To Account).',
    );
    const toGroup = dialog.getByRole('group', { name: 'To Account' });
    await expect(toGroup).toHaveAttribute('aria-describedby', 'quick-add-error');
    await expect(toGroup.getByRole('button', { name: 'Bank A' })).toBeFocused();

    // Refund destination
    await typeGroup.getByRole('button', { name: 'Outflow' }).click();
    await dialog.getByTestId('toggle-refund-mode').click();
    await dialog.getByRole('button', { name: 'Save Outflow' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'Please select a refund destination account (Refund To Account).',
    );
    const refundGroup = dialog.getByRole('group', { name: 'Refund To Account' });
    await expect(refundGroup).toHaveAttribute('aria-describedby', 'quick-add-error');
    await expect(refundGroup.getByRole('button', { name: 'Bank A' })).toBeFocused();

    // Fee validation
    await typeGroup.getByRole('button', { name: 'Transfer' }).click();
    const fromGroup = dialog.getByRole('group', { name: 'From Account' });
    const transferToGroup = dialog.getByRole('group', { name: 'To Account' });
    await fromGroup.getByRole('button', { name: 'Bank A' }).click();
    await transferToGroup.getByRole('button', { name: 'Cash', exact: true }).click();
    await dialog.getByTestId('toggle-transfer-fee').click();
    await dialog.getByRole('button', { name: 'Save Transfer' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'Please enter a valid fee amount (0 or greater).',
    );
    const feeInput = dialog.getByTestId('input-transfer-fee');
    await expect(feeInput).toHaveAttribute('aria-invalid', 'true');
    await expect(feeInput).toHaveAttribute('aria-describedby', 'quick-add-error');
    await expect(feeInput).toBeFocused();
  });

  test('320 compact validation scrolls the invalid target into the body viewport; neutral guidance does not steal focus', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await seedIndexedDB(page, { accounts: ACCOUNTS, categories: CATEGORIES, transactions: [] });
    await page.goto('/');
    let dialog = await openQuickAdd(page);
    const amountInput = dialog.getByLabel('Amount', { exact: true });
    // Prior Done then reopen Keypad: invalid submit must focus Amount, not the toggle.
    const compactToggle = dialog.getByRole('button', { name: /^(Keypad|Hide pad)$/ });
    await compactToggle.click();
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog.getByRole('button', { name: 'Keypad' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Keypad' }).click();
    await expect(dialog.getByRole('group', { name: 'Numeric keypad' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Save Outflow' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Please enter a valid positive amount.');
    await expect(amountInput).toBeFocused();
    await expect(dialog.getByRole('button', { name: 'Keypad' })).not.toBeFocused();
    await expect(dialog.getByRole('group', { name: 'Numeric keypad' })).toHaveCount(0);
    await amountInput.fill('10');
    await dialog.getByRole('button', { name: 'Save Outflow' }).click();
    const categoryChip = dialog
      .getByRole('group', { name: 'Category' })
      .getByRole('button', { name: 'Food' });
    await expect(categoryChip).toBeFocused();
    const body = dialog.getByTestId('quick-add-scroll-body');
    await expect
      .poll(async () => {
        const chipBox = await categoryChip.boundingBox();
        const bodyBox = await body.boundingBox();
        if (!chipBox || !bodyBox) return false;
        return (
          chipBox.y >= bodyBox.y - 1 &&
          chipBox.y + chipBox.height <= bodyBox.y + bodyBox.height + 1
        );
      })
      .toBe(true);
    await expectNoOverflow(page, dialog);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Neutral liability-bill source guidance must not steal focus or set aria-invalid.
    await page.setViewportSize({ width: 1280, height: 900 });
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
      accounts: [card, ACCOUNTS[2]],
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
    dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
    await expect(dialog.getByTestId('quick-add-guidance')).toHaveText(
      'Choose a source account to continue.',
    );
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await expect(dialog.getByLabel('Amount', { exact: true })).toBeFocused();
    await expect(dialog.getByLabel('Amount', { exact: true })).not.toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(dialog.getByTestId('quick-add-guidance')).not.toBeFocused();
  });

  test('empty-rail validation focuses the setup notice fallback', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seedIndexedDB(page, { accounts: [], categories: [], transactions: [] });
    await page.goto('/');
    const dialog = await openQuickAdd(page);
    await dialog.getByLabel('Amount', { exact: true }).fill('10');
    await dialog.getByRole('button', { name: 'Save Outflow' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Please select a category.');
    await expect(dialog.getByRole('alert')).toContainText('Add one in Settings');
    await expect(dialog.getByTestId('quick-add-setup-notice')).toBeFocused();
  });

  test('Light/Twilight contrast and overflow hold at 320, 390, and 1280', async ({ page }) => {
    test.setTimeout(180_000);
    await seedIndexedDB(page, { accounts: ACCOUNTS, categories: CATEGORIES, transactions: [] });
    await page.goto('/');
    const viewports = [
      { width: 320, height: 640 },
      { width: 390, height: 844 },
      { width: 1280, height: 900 },
    ];
    for (const theme of ['light', 'twilight'] as const) {
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await page.evaluate(
          ({ themeKey, nextTheme }) => localStorage.setItem(themeKey, nextTheme),
          { themeKey: THEME_KEY, nextTheme: theme },
        );
        await page.reload();
        await expect(page.locator('header')).toBeVisible();
        const dialog = await openQuickAdd(page);
        if (viewport.width < 768) {
          await dialog.getByRole('button', { name: 'Keypad' }).click();
          await expect(dialog.getByRole('group', { name: 'Numeric keypad' })).toBeVisible();
        } else {
          await expect(dialog.getByRole('group', { name: 'Numeric keypad' })).toBeVisible();
        }
        await expectNoOverflow(page, dialog);
        await expectDialogContrast(dialog);

        await dialog.getByRole('button', { name: 'Save Outflow' }).click();
        await expect(dialog.getByRole('alert')).toBeVisible();
        await expectNoOverflow(page, dialog);
        await expectDialogContrast(dialog);

        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      }
    }
  });
});
