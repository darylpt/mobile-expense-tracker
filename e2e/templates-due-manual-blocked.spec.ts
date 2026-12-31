// ============================================================
// E2E: Templates & Due Suggestions authenticated/sync edge states
//
// Uses the synthetic Supabase route mock in fixtures.ts only; zero live
// services. Covers offline-pending, ownership-locked read-only, and a
// duplicate occurrence resolved by a concurrent sync pull while the
// QuickAddSheet is open.
// ============================================================

import { test, expect, type Page } from '@playwright/test';
import {
  FIXTURE_ACCOUNT_ID,
  FIXTURE_CATEGORY_ID,
  FIXTURE_TEMPLATE_ID,
  FIXTURE_TRANSACTION_ID,
  OTHER_USER_ID,
  fixtureOccurrenceKeyForTemplate,
  seedOccurrenceResolutionRecord,
  seedSyncScenario,
} from './fixtures';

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

function dueTemplate(id: string, name = 'Due Test Bill') {
  const now = Date.now();
  return {
    id,
    name,
    type: 'expense',
    entryKind: 'standard',
    amount: 120,
    category: 'Food',
    categoryId: FIXTURE_CATEGORY_ID,
    fromAccount: FIXTURE_ACCOUNT_ID,
    toAccount: null,
    description: 'Synthetic due template',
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
    createdAt: now - 86_400_000,
    updatedAt: now - 3_600_000,
  };
}

async function readCounts(page: Page): Promise<{
  transactions: number;
  templates: number;
  resolutions: Record<string, unknown>[];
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
        'transactions',
        'transactionTemplates',
        'occurrenceResolutions',
        'syncQueue',
      ];
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(stores, 'readonly');
        const requests = stores.map((store) => tx.objectStore(store).getAll());
        tx.oncomplete = () =>
          resolve({
            transactions: (requests[0].result as unknown[]).length,
            templates: (requests[1].result as unknown[]).length,
            resolutions: requests[2].result as Record<string, unknown>[],
            syncQueue: requests[3].result as Record<string, unknown>[],
          });
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });
}

test('offline-pending: confirming a due item persists locally and leaves a pending transaction outbox entry', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const template = dueTemplate('offline-due-template', 'Offline Due Bill');
  await seedSyncScenario(page, 'offline-pending', {
    url: '/',
    transactionTemplates: [template],
  });
  // The offline-pending fixture seeds stores after boot without reloading.
  await page.evaluate(() => window.dispatchEvent(new Event('sync-complete')));
  const row = page.getByTestId(
    `due-suggestion-row-template:${template.id}:${TODAY}`,
  );
  await expect(row).toBeVisible({ timeout: 15_000 });
  const before = await readCounts(page);

  await page
    .getByTestId(`btn-review-due-template:${template.id}:${TODAY}`)
    .click();
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog.getByTestId('quick-add-due-banner')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save Expense', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toHaveCount(0);

  const after = await readCounts(page);
  expect(after.transactions).toBe(before.transactions + 1);
  expect(after.resolutions).toHaveLength(1);
  expect(after.resolutions[0]).toMatchObject({
    occurrenceKey: `template:${template.id}:${TODAY}`,
    status: 'logged',
  });
  const transactionOutbox = after.syncQueue.filter(
    (entry) => entry.storeName === 'transactions' && entry.operation === 'create',
  );
  expect(transactionOutbox.length).toBeGreaterThanOrEqual(1);
  const resolutionOutbox = after.syncQueue.filter(
    (entry) => entry.storeName === 'occurrenceResolutions',
  );
  expect(resolutionOutbox.length).toBeGreaterThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('ownership-locked: templates section shows read-only banner and disables every mutating control', async ({
  page,
}) => {
  const template = dueTemplate('locked-template', 'Locked Template');
  await seedSyncScenario(page, 'ownership-locked', {
    url: '/',
    transactionTemplates: [template],
  });
  // Point the persisted local-cache owner marker at another account so the
  // authenticated scope fails closed (isScopeVerified=false).
  await page.addInitScript((otherUserId) => {
    try {
      localStorage.setItem('lastUserId', otherUserId);
    } catch {
      // ignored on about:blank
    }
  }, OTHER_USER_ID);
  await page.goto('/settings?section=templates');
  const section = page.getByTestId('templates-section');
  await expect(section).toBeVisible({ timeout: 15_000 });
  await expect(section.getByTestId('templates-readonly-banner')).toContainText(
    'Read-only: local data is locked to another account.',
  );
  const newButtonLocator = section.getByTestId('btn-new-template');
  await expect(newButtonLocator).toBeDisabled();
  await expect(newButtonLocator).toHaveClass(/disabled:bg-\[var\(--surface-disabled\)\]/);
  await expect(newButtonLocator).toHaveClass(/disabled:text-\[var\(--ink-disabled\)\]/);
  for (const button of await section
    .locator('button')
    .filter({ visible: true })
    .all()) {
    const text = (await button.textContent()) ?? '';
    if (/New Template|Use in Quick Add|Edit|Delete|Move/.test(text)) {
      await expect(button).toBeDisabled();
    }
  }
});

test('duplicate-synced-occurrence: a concurrent sync pull blocks duplicate save and creates zero extra transactions', async ({
  page,
}) => {
  const occurrenceKey = fixtureOccurrenceKeyForTemplate(FIXTURE_TEMPLATE_ID);
  await seedSyncScenario(page, 'duplicate-synced-occurrence', { url: '/' });
  const row = page.getByTestId(
    `due-suggestion-row-${occurrenceKey}`,
  );
  await expect(row).toBeVisible({ timeout: 15_000 });
  await page
    .getByTestId(`btn-review-due-${occurrenceKey}`)
    .click();
  const dialog = page.getByRole('dialog', { name: 'Quick Add Transaction' });
  await expect(dialog.getByTestId('quick-add-due-banner')).toBeVisible();

  // Simulate another device's sync pull landing a logged resolution mid-edit.
  const now = Date.now();
  await seedOccurrenceResolutionRecord(page, {
    id: '99999999-0000-4000-8000-000000000001',
    occurrenceKey,
    sourceKind: 'template',
    sourceId: FIXTURE_TEMPLATE_ID,
    dueDate: TODAY,
    status: 'logged',
    transactionId: FIXTURE_TRANSACTION_ID,
    resolvedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  const before = await readCounts(page);

  await dialog.getByRole('button', { name: 'Save Expense', exact: true }).click();
  const alert = dialog.getByRole('alert');
  await expect(alert).toBeVisible();
  await expect(alert).toHaveText(
    'This occurrence was already logged. Detach to save as a separate transaction.',
  );
  await expect(dialog).toBeVisible();
  const after = await readCounts(page);
  expect(after.transactions).toBe(before.transactions);
  expect(after.resolutions).toHaveLength(1);
  expect(after.resolutions[0]).toMatchObject({
    occurrenceKey,
    status: 'logged',
    transactionId: FIXTURE_TRANSACTION_ID,
  });
  expect(
    after.syncQueue.filter(
      (entry) => entry.storeName === 'transactions' && entry.operation === 'create',
    ),
  ).toHaveLength(
    before.syncQueue.filter(
      (entry) => entry.storeName === 'transactions' && entry.operation === 'create',
    ).length,
  );
});
