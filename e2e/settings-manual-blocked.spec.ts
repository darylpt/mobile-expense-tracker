// ============================================================
// E2E: manual-blocked sync review and explicit discard
//
// The app is rendered against a synthetic Supabase session so the
// authenticated Settings screen is visible. Every request to the synthetic
// origin is aborted; the queue is seeded directly in IndexedDB with
// synthetic entries. The test proves:
//   * the manual count and both action paths are visible;
//   * dismissing the discard confirmation retains manual work;
//   * accepting it discards only manual work and leaves revision work;
//   * the Header badge follows the queue state.
// ============================================================

import { test, expect, type Page } from '@playwright/test';
import { seedIndexedDB, DEFAULT_SEED } from './fixtures';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const SUPABASE_ORIGIN = 'https://synthetic.supabase.co';
const AUTH_STORAGE_KEY = 'sb-synthetic-auth-token';

async function seedBlockedQueue(page: Page): Promise<void> {
  await page.evaluate(async ({ userId }) => {
    const opened = Promise.withResolvers<IDBDatabase>();
    const openRequest = indexedDB.open('expense-tracker-db');
    openRequest.onsuccess = () => opened.resolve(openRequest.result);
    openRequest.onerror = () => opened.reject(openRequest.error);
    const db = await opened.promise;

    const written = Promise.withResolvers<void>();
    const tx = db.transaction('syncQueue', 'readwrite');
    const queue = tx.objectStore('syncQueue');
    const now = Date.now();
    queue.put({
      id: 'manual-synthetic-1',
      storeName: 'stocks',
      recordId: 'synthetic-stock-manual',
      operation: 'create',
      payload: {
        id: 'synthetic-stock-manual',
        ticker: 'SYN',
        name: 'Synthetic manual',
        userId,
      },
      timestamp: now,
      retryCount: 0,
      ownerId: userId,
      state: 'blocked',
      blockReason: 'manual',
      lastError: 'Legacy receipt requires manual reconciliation.',
    });
    queue.put({
      id: 'revision-synthetic-1',
      storeName: 'stocks',
      recordId: 'synthetic-stock-revision',
      operation: 'create',
      payload: {
        id: 'synthetic-stock-revision',
        ticker: 'SYN2',
        name: 'Synthetic revision',
        userId,
      },
      timestamp: now,
      retryCount: 0,
      ownerId: userId,
      state: 'blocked',
      blockReason: 'revision',
      lastError: 'Server revision conflict.',
    });
    tx.oncomplete = () => {
      db.close();
      written.resolve();
    };
    tx.onerror = () => {
      db.close();
      written.reject(tx.error);
    };
    await written.promise;
  }, { userId: USER_ID });
}

async function readBlockedQueue(page: Page): Promise<Array<{ id: string; blockReason?: string }>> {
  return page.evaluate(async () => {
    const opened = Promise.withResolvers<IDBDatabase>();
    const openRequest = indexedDB.open('expense-tracker-db');
    openRequest.onsuccess = () => opened.resolve(openRequest.result);
    openRequest.onerror = () => opened.reject(openRequest.error);
    const db = await opened.promise;

    const read = Promise.withResolvers<Array<{ id: string; blockReason?: string }>>();
    const tx = db.transaction('syncQueue', 'readonly');
    const request = tx.objectStore('syncQueue').getAll();
    request.onsuccess = () => {
      db.close();
      read.resolve(request.result.map((entry) => ({
        id: entry.id as string,
        blockReason: entry.blockReason as string | undefined,
      })));
    };
    request.onerror = () => {
      db.close();
      read.reject(request.error);
    };
    return read.promise;
  });
}

async function openSyncSection(page: Page): Promise<void> {
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: /^Settings/ })).toBeVisible();

  const preferences = page
    .getByRole('button', { name: 'Preferences & Sync', exact: true })
    .or(page.getByRole('button', { name: 'Preferences & Cloud Sync', exact: true }))
    .filter({ visible: true });
  await expect(preferences).toBeVisible();
  await preferences.click();
  await expect(page.getByText(/need manual reconciliation/)).toBeVisible();
}

function visibleStuckBadge(page: Page) {
  return page
    .locator('button[title*="need manual reconciliation"]')
    .filter({ visible: true });
}

test.beforeEach(async ({ page, context }) => {
  await context.route(`${SUPABASE_ORIGIN}/**`, (route) => route.abort());
  await page.addInitScript(({ userId, storageKey }) => {
    try {
      const now = Math.floor(Date.now() / 1000);
      localStorage.setItem(storageKey, JSON.stringify({
        access_token: 'synthetic-access-token',
        refresh_token: 'synthetic-refresh-token',
        expires_at: now + 3600,
        expires_in: 3600,
        token_type: 'bearer',
        user: {
          id: userId,
          aud: 'authenticated',
          role: 'authenticated',
          email: 'synthetic@example.invalid',
          app_metadata: {},
          user_metadata: {},
          created_at: '2026-01-01T00:00:00Z',
        },
      }));
      localStorage.setItem('lastUserId', userId);
    } catch {
      // about:blank has no storage; the app navigation gets the synthetic session.
    }
  }, { userId: USER_ID, storageKey: AUTH_STORAGE_KEY });

  await seedIndexedDB(page, DEFAULT_SEED);
  await seedBlockedQueue(page);
});

test('manual-blocked sync work requires confirmation and preserves revision work', async ({ page }) => {
  const nativeDialogs: string[] = [];
  page.on('dialog', async (dialog) => {
    nativeDialogs.push(dialog.message());
    await dialog.dismiss();
  });

  await openSyncSection(page);

  await expect(page.getByText(/1 upload need manual reconciliation/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Discard 1 manual', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Resolve 1 blocked', exact: true })).toBeVisible();
  await expect(visibleStuckBadge(page)).toHaveAttribute('title', /1 need manual reconciliation/);
  await expect(visibleStuckBadge(page)).toContainText('2');

  // Cancel through the themed alertdialog: local manual work stays queued.
  await page.getByRole('button', { name: 'Discard 1 manual', exact: true }).click();
  const confirmDialog = page.getByRole('alertdialog');
  await expect(confirmDialog).toBeVisible();
  await expect(page.getByTestId('confirm-dialog')).toBeVisible();
  await expect(confirmDialog).toContainText('Discard Manual Uploads');
  await expect(confirmDialog).toContainText('Discard 1 upload');
  await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused();
  await page.getByTestId('confirm-dialog-cancel').click();
  await expect(confirmDialog).toBeHidden();

  await expect(page.getByText(/1 upload need manual reconciliation/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Discard 1 manual', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Resolve 1 blocked', exact: true })).toBeVisible();
  await expect(visibleStuckBadge(page)).toHaveAttribute('title', /1 need manual reconciliation/);
  await expect(visibleStuckBadge(page)).toContainText('2');
  expect((await readBlockedQueue(page)).filter((entry) => entry.blockReason === 'manual'))
    .toHaveLength(1);

  // Confirm through the alertdialog: only manual work is discarded.
  await page.getByRole('button', { name: 'Discard 1 manual', exact: true }).click();
  await expect(confirmDialog).toBeVisible();
  await expect(page.getByTestId('confirm-dialog-confirm')).toContainText('Discard Manual Uploads');
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(confirmDialog).toBeHidden();

  await expect(page.getByText('Discarded 1 manual upload.')).toBeVisible();
  await expect(page.getByText(/need manual reconciliation/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Discard 1 manual', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Resolve 1 blocked', exact: true })).toBeVisible();
  await expect(visibleStuckBadge(page)).toHaveAttribute('title', /0 need manual reconciliation/);
  await expect(visibleStuckBadge(page)).toContainText('1');

  const queue = await readBlockedQueue(page);
  expect(queue).toHaveLength(1);
  expect(queue[0].blockReason).toBe('revision');
  expect(nativeDialogs).toEqual([]);
});

test('login screen uses Expense Tracker branding, primary Google CTA, secondary magic link and Sending… copy', async ({
  browser,
  page,
}) => {
  const origin = new URL(page.url()).origin;
  const releaseRequest = Promise.withResolvers<void>();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    await context.route(`${SUPABASE_ORIGIN}/**`, async (route) => {
      await releaseRequest.promise;
      await route.abort();
    });
    const login = await context.newPage();
    await login.goto(`${origin}/login`);

    await expect(login.getByRole('heading', { level: 1, name: 'Expense Tracker' })).toBeVisible();
    await expect(
      login.getByText('Sign in to sync your local ledger across devices.')
    ).toBeVisible();

    const google = login.getByRole('button', { name: /Continue with Google/ });
    const magic = login.getByRole('button', { name: 'Send magic link', exact: true });
    await expect(google).toBeVisible();
    await expect(magic).toBeVisible();
    await expect(google).toHaveClass(/accent-primary/);
    await expect(magic).toHaveClass(/surface-subtle/);

    await login.getByLabel('Email address').fill('synthetic@example.invalid');
    await magic.click();
    await expect(login.getByRole('button', { name: /Sending…/ })).toBeVisible();
    await expect(login.getByLabel('Email address')).toBeDisabled();

    releaseRequest.resolve();
    await expect(login.getByRole('button', { name: 'Send magic link', exact: true })).toBeVisible();
  } finally {
    releaseRequest.resolve();
    await context.close();
  }
});
