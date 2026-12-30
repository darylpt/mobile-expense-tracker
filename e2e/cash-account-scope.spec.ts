// ============================================================
// E2E: Per-account cash denomination scope (v0.38.0, DD-124)
//
// Two cash accounts on the same date keep independent denomination
// breakdowns; a plain-total save clears only that account's breakdown;
// legacy null rows are ignored; archived cash keeps its own scope; no
// horizontal overflow at 320/390 in Light/Twilight.
// ============================================================

import { test, expect, type Page } from '@playwright/test';
import { seedIndexedDB, type SeedAccount } from './fixtures';

const CASH_A: SeedAccount = {
  id: 'acct-cash-a',
  name: 'Main Wallet',
  startingBalance: 500,
  accountClass: 'asset',
  accountType: 'cash',
  includeInSpendableTotal: true,
};
const CASH_B: SeedAccount = {
  id: 'acct-cash-b',
  name: 'Petty Cash',
  startingBalance: 200,
  accountClass: 'asset',
  accountType: 'cash',
  includeInSpendableTotal: true,
};
const ARCHIVED_CASH: SeedAccount = {
  id: 'acct-cash-old',
  name: 'Old Wallet',
  startingBalance: 100,
  accountClass: 'asset',
  accountType: 'cash',
  includeInSpendableTotal: true,
  archived: true,
};
const CATEGORIES = [
  { id: 'cat-food', name: 'Food', type: 'expense' },
  { id: 'cat-transfer', name: 'Transfer', type: 'transaction' },
];

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

async function readCashStore(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const tx = db.transaction('cashDenominations', 'readonly');
        const request = tx.objectStore('cashDenominations').getAll();
        request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
}

async function readBalanceSnapshots(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const tx = db.transaction('balanceSnapshots', 'readonly');
        const request = tx.objectStore('balanceSnapshots').getAll();
        request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client + 1);
}

test('two cash accounts keep independent same-date breakdowns, plain clear, reload persistence, legacy null ignore, archived scope', async ({
  page,
}) => {
  const today = todayIso();
  await seedIndexedDB(page, {
    accounts: [CASH_A, CASH_B, ARCHIVED_CASH],
    categories: CATEGORIES,
    transactions: [],
    cashDenominations: [
      {
        id: 'legacy-null',
        accountId: null,
        date: today,
        denomination: 100,
        count: 9,
      },
    ],
  });

  // 390 mobile view with Twilight theme for the primary journey.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/available-balance');

  const toggleA = page.locator('[data-testid="cash-mode-toggle-acct-cash-a"]').filter({ visible: true }).first();
  const toggleB = page.locator('[data-testid="cash-mode-toggle-acct-cash-b"]').filter({ visible: true }).first();
  const toggleArchived = page.locator('[data-testid="cash-mode-toggle-acct-cash-old"]').filter({ visible: true }).first();
  await expect(toggleA).toBeVisible();
  await expect(toggleB).toBeVisible();
  await expect(toggleArchived).toBeVisible();

  // Legacy null rows never auto-open or render any account's picker/region.
  await expect(page.locator('[data-testid^="cash-denomination-region-"]')).toHaveCount(0);

  // Save a 5 x ₱100 = ₱500 breakdown for Main Wallet.
  await toggleA.click();
  const regionA = page.locator('[data-testid="cash-denomination-region-acct-cash-a"]').filter({ visible: true }).first();
  await expect(regionA).toBeVisible();
  await expect(page.locator('[data-testid="cash-denomination-region-acct-cash-b"]')).toHaveCount(0);
  await regionA.getByLabel('₱100', { exact: true }).fill('5');
  await regionA.getByRole('button', { name: 'Save Breakdown' }).click();
  await expect.poll(async () =>
    (await readCashStore(page))
      .filter((r) => r.accountId === 'acct-cash-a' && r.date === today)
      .map((r) => `${r.denomination}x${r.count}`),
  ).toEqual(['100x5']);

  // Save a distinct 2 x ₱100 = ₱200 breakdown for Petty Cash.
  await toggleB.click();
  const regionB = page.locator('[data-testid="cash-denomination-region-acct-cash-b"]').filter({ visible: true }).first();
  await expect(regionB).toBeVisible();
  await expect(page.locator('[data-testid="cash-denomination-region-acct-cash-a"]').filter({ visible: true })).toHaveCount(1);
  await regionB.getByLabel('₱100', { exact: true }).fill('2');
  await regionB.getByRole('button', { name: 'Save Breakdown' }).click();
  await expect.poll(async () =>
    (await readCashStore(page))
      .filter((r) => r.accountId === 'acct-cash-b' && r.date === today)
      .map((r) => `${r.denomination}x${r.count}`),
  ).toEqual(['100x2']);
  await expect.poll(async () =>
    (await readCashStore(page))
      .filter((r) => r.accountId === 'acct-cash-a' && r.date === today)
      .map((r) => `${r.denomination}x${r.count}`),
  ).toEqual(['100x5']);
  const snapshotsAfterBoth = await readBalanceSnapshots(page);
  expect(snapshotsAfterBoth.find((s) => s.accountId === 'acct-cash-a')?.value).toBe(500);
  expect(snapshotsAfterBoth.find((s) => s.accountId === 'acct-cash-b')?.value).toBe(200);
  // Legacy null row remains stored untouched and is never attributed/shown.
  const legacyAfterBoth = (await readCashStore(page)).find((r) => r.id === 'legacy-null');
  expect(legacyAfterBoth).toMatchObject({ accountId: null, count: 9 });
  await expect(
    page.locator('[data-testid="cash-denomination-region-legacy-null"]'),
  ).toHaveCount(0);

  // Archived cash account still has its own scoped picker and save.
  await toggleArchived.click();
  const regionArchived = page
    .locator('[data-testid="cash-denomination-region-acct-cash-old"]')
    .filter({ visible: true })
    .first();
  await expect(regionArchived).toBeVisible();
  await regionArchived.getByLabel('₱50', { exact: true }).fill('4');
  await regionArchived.getByRole('button', { name: 'Save Breakdown' }).click();
  await expect.poll(async () =>
    (await readCashStore(page))
      .filter((r) => r.accountId === 'acct-cash-old' && r.date === today)
      .map((r) => `${r.denomination}x${r.count}`),
  ).toEqual(['50x4']);
  // Archived save stayed in its own scope and did not overwrite other accounts.
  await expect.poll(async () =>
    (await readCashStore(page))
      .filter((r) => r.accountId === 'acct-cash-a')
      .map((r) => `${r.denomination}x${r.count}`),
  ).toEqual(['100x5']);
  await expect.poll(async () =>
    (await readCashStore(page))
      .filter((r) => r.accountId === 'acct-cash-b')
      .map((r) => `${r.denomination}x${r.count}`),
  ).toEqual(['100x2']);

  // Plain-total save on Main Wallet clears ONLY Main Wallet's breakdown.
  const rowA = page.locator('[data-testid="cash-mode-toggle-acct-cash-a"]').filter({ visible: true }).first();
  await rowA.click(); // Enter total instead
  const inputA = page.getByLabel('Current balance for Main Wallet').filter({ visible: true }).first();
  await inputA.fill('1234');
  await expect.poll(async () =>
    (await readCashStore(page)).filter((r) => r.accountId === 'acct-cash-a').length,
  ).toBe(0);
  await expect.poll(async () =>
    (await readCashStore(page))
      .filter((r) => r.accountId === 'acct-cash-b')
      .map((r) => `${r.denomination}x${r.count}`),
  ).toEqual(['100x2']);
  await expect.poll(async () =>
    (await readCashStore(page))
      .filter((r) => r.accountId === 'acct-cash-old')
      .map((r) => `${r.denomination}x${r.count}`),
  ).toEqual(['50x4']);
  await expect.poll(async () =>
    (await readCashStore(page)).filter((r) => r.id === 'legacy-null').map((r) => r.count),
  ).toEqual([9]);

  // Reload persistence: Main Wallet plain total stays authoritative; Petty Cash
  // auto-opens its own existing breakdown; archived breakdown stays scoped.
  await page.reload();
  await expect(page.getByLabel('Current balance for Main Wallet').filter({ visible: true }).first()).toHaveValue('1234');
  await expect(page.locator('[data-testid="cash-denomination-region-acct-cash-b"]').filter({ visible: true })).toHaveCount(1);
  await expect(page.locator('[data-testid="cash-denomination-region-acct-cash-old"]').filter({ visible: true })).toHaveCount(1);
  await expect(page.locator('[data-testid="cash-denomination-region-acct-cash-a"]')).toHaveCount(0);
  const regionBReload = page.locator('[data-testid="cash-denomination-region-acct-cash-b"]').filter({ visible: true }).first();
  await expect(regionBReload.getByLabel('₱100', { exact: true })).toHaveValue('2');
  expect((await readCashStore(page)).find((r) => r.id === 'legacy-null')).toMatchObject({
    accountId: null,
    count: 9,
  });
  await expectNoOverflow(page);

  // 320 mobile overflow + Light theme.
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.reload();
  await expect(page.getByLabel('Current balance for Main Wallet').filter({ visible: true }).first()).toBeVisible();
  await expectNoOverflow(page);

  // Desktop 1280 table keeps scoped rows and can toggle each independently.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  const desktopRowA = page.locator('table tbody tr').filter({ hasText: 'Main Wallet' }).first();
  await expect(desktopRowA.getByRole('button', { name: 'Use denominations' })).toBeVisible();
  await desktopRowA.getByRole('button', { name: 'Use denominations' }).click();
  const desktopRegionA = page.locator('[data-testid="cash-denomination-region-acct-cash-a"]').filter({ visible: true }).first();
  await expect(desktopRegionA).toBeVisible();
  await expect(desktopRegionA.getByTestId('cash-denomination-fallback-note')).toBeVisible();
  await expect(desktopRegionA).toContainText('₱1,234.00');
  await expectNoOverflow(page);
});

test('hidden amounts masks monetary totals in the scoped breakdown while counts stay visible', async ({
  page,
}) => {
  const today = todayIso();
  await page.addInitScript(() => {
    try {
      localStorage.setItem('expense_tracker_hide_amounts_v1', 'true');
    } catch {}
  });
  await seedIndexedDB(page, {
    accounts: [CASH_A, CASH_B],
    categories: CATEGORIES,
    transactions: [],
    cashDenominations: [
      { id: 'cd-a', accountId: 'acct-cash-a', date: today, denomination: 100, count: 3 },
    ],
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/available-balance');
  const regionA = page.locator('[data-testid="cash-denomination-region-acct-cash-a"]').filter({ visible: true }).first();
  await expect(regionA).toBeVisible();
  await expect(regionA.getByLabel('₱100', { exact: true })).toHaveValue('3');
  await expect(regionA).toContainText('****');
  await expect(regionA).not.toContainText('₱300.00');
  expect(await readCashStore(page)).toHaveLength(1);
});
