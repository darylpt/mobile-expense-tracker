// ============================================================
// E2E (production static export): Offline app-shell service worker +
// Add-to-Home-Screen install hint (v0.38.0, DD-125)
//
// Runs against the blank-env `out/` static export served by
// e2e/serve-static.mjs under playwright.prod.config.ts.
// ============================================================

import { test, expect, type Page, type ConsoleMessage } from '@playwright/test';
import { seedIndexedDB, type SeedAccount, type SeedTransaction } from './fixtures';

function currentMonthDate(day: number): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const ACCOUNTS: SeedAccount[] = [
  {
    id: 'cash-offline',
    name: 'Cash Wallet',
    startingBalance: 1500,
    accountClass: 'asset',
    accountType: 'cash',
    includeInSpendableTotal: true,
  },
  {
    id: 'bank-offline',
    name: 'BPI Checking',
    startingBalance: 5000,
    accountClass: 'asset',
    accountType: 'bank',
    includeInSpendableTotal: true,
  },
];

const CATEGORIES = [
  { id: 'cat-food', name: 'Food', type: 'expense' },
  { id: 'cat-transfer', name: 'Bank Transfer', type: 'transaction' },
];

const TRANSACTIONS: SeedTransaction[] = [
  {
    amount: 250,
    date: currentMonthDate(1),
    type: 'expense',
    category: 'Food',
    fromAccount: 'cash-offline',
    toAccount: null,
    description: 'Offline seed groceries',
  },
  {
    amount: 1200,
    date: currentMonthDate(2),
    type: 'transaction',
    category: 'Bank Transfer',
    fromAccount: 'bank-offline',
    toAccount: 'cash-offline',
    description: 'Offline seed transfer',
  },
];

async function waitForServiceWorkerControl(page: Page): Promise<void> {
  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) throw new Error('serviceWorker unsupported');
    await navigator.serviceWorker.ready;
  });
  const controlled = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
  if (!controlled) {
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
  }
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
}

test('service worker precaches exported routes/assets, never caches cross-origin/API, and serves offline reloads/navigation', async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  const failedRequests: Array<{ url: string; errorText: string }> = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message: ConsoleMessage) => {
    if (
      message.type() === 'error' &&
      !/Failed to load resource: net::ERR_(INTERNET_DISCONNECTED|FAILED|BLOCKED_BY_CLIENT|ABORTED)/.test(
        message.text(),
      )
    ) {
      errors.push(`console: ${message.text()}`);
    }
  });
  page.on('requestfailed', (request) => {
    const errorText = request.failure()?.errorText ?? 'unknown';
    // Requests cancelled by an in-flight navigation (e.g. Next route
    // prefetches) are not offline cache failures.
    if (errorText === 'net::ERR_ABORTED') return;
    failedRequests.push({ url: request.url(), errorText });
  });

  // Confirm the static server serves the generated service worker and parse
  // the exact emitted precache manifest for cache completeness assertions.
  const swResponse = await page.request.get('/sw.js');
  expect(swResponse.status()).toBe(200);
  const swText = await swResponse.text();
  expect(swText).toContain("CACHE_PREFIX = 'expense-tracker-shell-'");
  expect(swText).toContain('const PRECACHE_URLS');
  expect(swText).toContain('"/transactions/"');
  expect(swText).toContain('"/plan/"');
  expect(swText).toContain('"/manifest.json"');
  const precacheMatch = /const PRECACHE_URLS = (\[[\s\S]*?\]);/.exec(swText);
  expect(precacheMatch).not.toBeNull();
  const expectedPrecacheUrls = JSON.parse(precacheMatch![1]) as string[];
  expect(expectedPrecacheUrls.length).toBeGreaterThan(20);
  expect(expectedPrecacheUrls).toContain('/');

  // Seed a stale shell cache before any service worker registration/activation;
  // the new worker's activate handler must delete it.
  await page.goto('/manifest.json');
  await page.evaluate(async () => {
    const stale = await caches.open('expense-tracker-shell-0.0.0-deadbeef');
    await stale.put(
      '/stale-cache-probe',
      new Response('stale', { headers: { 'Content-Type': 'text/plain' } }),
    );
  });

  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    transactions: TRANSACTIONS,
  });
  await page.reload();
  await expect(page.getByText('Net Cash Flow')).toBeVisible();
  await waitForServiceWorkerControl(page);

  // Cache contains EVERY emitted precache URL plus all routes/icons/static
  // assets, nothing from another origin/RSC/API, and the stale cache is gone.
  const cacheState = await page.evaluate(async () => {
    const names = await caches.keys();
    const shellName = names.find((name) => name.startsWith('expense-tracker-shell-'));
    if (!shellName) throw new Error('shell cache missing');
    const cache = await caches.open(shellName);
    const requests = await cache.keys();
    const urls = requests.map((request) => request.url);
    return {
      names,
      shellName,
      urls,
      origins: Array.from(new Set(urls.map((url) => new URL(url).origin))),
      locationOrigin: window.location.origin,
    };
  });
  expect(cacheState.names).not.toContain('expense-tracker-shell-0.0.0-deadbeef');
  expect(cacheState.names).toEqual([cacheState.shellName]);
  expect(cacheState.shellName).toMatch(/^expense-tracker-shell-\d+\.\d+\.\d+-[0-9a-f]{16}$/);
  expect(cacheState.origins).toEqual([cacheState.locationOrigin]);
  const paths = cacheState.urls.map((url) => new URL(url).pathname);
  const missingPrecache = expectedPrecacheUrls.filter((url) => !paths.includes(url));
  expect(missingPrecache).toEqual([]);
  for (const route of [
    '/',
    '/transactions/',
    '/accounts/',
    '/accounts/detail/',
    '/plan/',
    '/settings/',
    '/available-balance/',
    '/stocks/',
    '/payout/',
    '/login/',
    '/404.html',
    '/manifest.json',
  ]) {
    expect(paths).toContain(route);
  }
  expect(paths.some((path) => path.startsWith('/icons/'))).toBe(true);
  expect(paths.some((path) => path.startsWith('/_next/static/'))).toBe(true);
  expect(paths.some((path) => path.startsWith('/api/'))).toBe(false);
  expect(paths.some((path) => path.includes('_rsc') || path.endsWith('.txt'))).toBe(false);

  // Prime local data after reload and verify offline shell behavior.
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Net Cash Flow')).toBeVisible();
  await expect(page.getByText('Cash Wallet').first()).toBeVisible();
  await expect(page.getByTestId('account-snapshot-row-cash-offline')).toBeVisible();

  // Navigate/reload another precached route while offline; local IDB data renders.
  await page.goto('/transactions/', { waitUntil: 'domcontentloaded' });
  await expect(
    page.getByText('Offline seed groceries').filter({ visible: true }).first(),
  ).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(
    page.getByText('Offline seed transfer').filter({ visible: true }).first(),
  ).toBeVisible();

  await page.goto('/plan/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('tab', { name: 'Budgets' })).toBeVisible();
  await expect(page.getByText('Monthly Budget')).toBeVisible();

  // Cross-origin and RSC/API requests are not served from/inserted into the cache.
  const afterOffline = await page.evaluate(async () => {
    const names = await caches.keys();
    const shellName = names.find((name) => name.startsWith('expense-tracker-shell-'))!;
    const cache = await caches.open(shellName);
    const urls = (await cache.keys()).map((request) => request.url);
    try {
      await fetch('https://example.invalid/offline-probe', { mode: 'no-cors' });
    } catch {
      // Offline fetch failure is expected.
    }
    const afterUrls = (await cache.keys()).map((request) => request.url);
    return { urls, afterUrls };
  });
  // Cache iteration order is not part of the contract.
  expect([...afterOffline.afterUrls].sort()).toEqual([...afterOffline.urls].sort());
  expect(
    afterOffline.afterUrls.every((url) => new URL(url).origin === cacheState.locationOrigin),
  ).toBe(true);

  await context.setOffline(false);
  expect(errors).toEqual([]);
  // Offline, Next.js may still attempt network-only RSC route prefetches and
  // the deliberate cross-origin probe; those are expected. No precached static
  // asset, manifest, icon, or service worker request may fail.
  const failedStaticAssets = failedRequests.filter(({ url }) => {
    const parsed = new URL(url);
    if (parsed.origin !== cacheState.locationOrigin) return false;
    return (
      parsed.pathname.startsWith('/_next/static/') ||
      parsed.pathname.startsWith('/icons/') ||
      parsed.pathname === '/manifest.json' ||
      parsed.pathname === '/favicon.ico' ||
      parsed.pathname === '/sw.js'
    );
  });
  expect(failedStaticAssets).toEqual([]);
});

test('taking control of a new service worker does not auto-reload the open page', async ({
  page,
}) => {
  await page.goto('/');
  await waitForServiceWorkerControl(page);

  await page.evaluate(() => {
    const debugWindow = window as unknown as Record<string, unknown>;
    debugWindow.__swNoAutoReloadMarker = 'kept';
    debugWindow.__swControllerChanges = 0;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      debugWindow.__swControllerChanges =
        Number(debugWindow.__swControllerChanges ?? 0) + 1;
    });
  });

  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.unregister();
    await navigator.serviceWorker.register('/sw.js?v=no-auto-reload-check', {
      scope: '/',
    });
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(
    () =>
      Boolean(
        navigator.serviceWorker.controller?.scriptURL.includes('no-auto-reload-check'),
      ),
    undefined,
    { timeout: 30_000 },
  );
  await page.waitForTimeout(300);

  expect(
    await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__swNoAutoReloadMarker,
    ),
  ).toBe('kept');
  expect(
    await page.evaluate(
      () => Number((window as unknown as Record<string, unknown>).__swControllerChanges ?? 0),
    ),
  ).toBeGreaterThan(0);
});

async function dispatchInstallPrompt(page: Page): Promise<void> {
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
    };
    event.prompt = async () => {
      (window as unknown as Record<string, unknown>).__installPromptCalled = true;
    };
    event.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
    window.dispatchEvent(event);
  });
}

async function captureContentBoxes(page: Page) {
  const main = await page.locator('#main-content').boundingBox();
  const hero = await page.getByRole('region', { name: 'Monthly overview' }).boundingBox();
  expect(main && hero).toBeTruthy();
  return { main: main!, hero: hero! };
}

function expectBoxesUnchanged(
  before: Awaited<ReturnType<typeof captureContentBoxes>>,
  after: Awaited<ReturnType<typeof captureContentBoxes>>,
) {
  for (const key of ['main', 'hero'] as const) {
    expect(after[key].x).toBe(before[key].x);
    expect(after[key].y).toBe(before[key].y);
    expect(after[key].width).toBe(before[key].width);
    expect(after[key].height).toBe(before[key].height);
  }
}

test('install hint is floating/non-displacing at 320/390/1280, installable/dismissible, persists dismissal, and suppresses in standalone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedIndexedDB(page, {
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    transactions: TRANSACTIONS,
  });

  const matrix = [
    { width: 1280, height: 900, colorScheme: 'light' as const },
    { width: 390, height: 844, colorScheme: 'dark' as const },
    { width: 320, height: 640, colorScheme: 'light' as const },
  ];

  for (const viewport of matrix) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.emulateMedia({ colorScheme: viewport.colorScheme });
    await page.evaluate(() => {
      localStorage.removeItem('expense_tracker_install_hint_dismissed_v1');
    });
    await page.reload();
    await expect(page.getByText('Net Cash Flow')).toBeVisible();
    // Empty/absent prompt on non-Safari: no hint yet.
    await expect(page.getByTestId('install-hint')).toHaveCount(0);
    const before = await captureContentBoxes(page);

    await dispatchInstallPrompt(page);
    const hint = page.getByTestId('install-hint');
    await expect(hint).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Install app' }).getByText(
        'Install Expense Tracker for faster access',
      ),
    ).toBeVisible();
    await expect(hint.getByRole('button', { name: 'Install' })).toBeVisible();
    const dismiss = hint.getByRole('button', { name: 'Dismiss' });
    const dismissBox = await dismiss.boundingBox();
    expect(dismissBox?.height ?? 0).toBeGreaterThanOrEqual(
      viewport.width < 1024 ? 44 : 36,
    );

    // Floating hint must not displace main/hero content when it appears.
    const afterShow = await captureContentBoxes(page);
    expectBoxesUnchanged(before, afterShow);

    const overflow = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(overflow.scroll).toBeLessThanOrEqual(overflow.client + 1);

    // On mobile the toast sits above the fixed BottomNav and does not cover it.
    if (viewport.width < 768) {
      const nav = page.getByRole('navigation', { name: 'Primary navigation' });
      const hintBox = await hint.boundingBox();
      const navBox = await nav.boundingBox();
      expect(hintBox && navBox).toBeTruthy();
      expect((hintBox!.y ?? 0) + (hintBox!.height ?? 0)).toBeLessThanOrEqual(
        (navBox!.y ?? 0) + 1,
      );
    }

    // Dismiss hides the hint, persists device-locally, and leaves content put.
    await dismiss.click();
    await expect(page.getByTestId('install-hint')).toHaveCount(0);
    const afterDismiss = await captureContentBoxes(page);
    expectBoxesUnchanged(before, afterDismiss);
    expect(
      await page.evaluate(() =>
        localStorage.getItem('expense_tracker_install_hint_dismissed_v1'),
      ),
    ).toBe('1');

    await page.reload();
    await expect(page.getByText('Net Cash Flow')).toBeVisible();
    await expect(page.getByTestId('install-hint')).toHaveCount(0);
  }

  // Prompt path remains installable (calls prompt once and hides the hint).
  await page.evaluate(() => {
    localStorage.removeItem('expense_tracker_install_hint_dismissed_v1');
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.reload();
  await expect(page.getByText('Net Cash Flow')).toBeVisible();
  const beforeInstall = await captureContentBoxes(page);
  await dispatchInstallPrompt(page);
  const hint = page.getByTestId('install-hint');
  await expect(hint).toBeVisible();
  await hint.getByRole('button', { name: 'Install' }).click();
  await expect.poll(() =>
    page.evaluate(
      () => (window as unknown as Record<string, unknown>).__installPromptCalled,
    ),
  ).toBe(true);
  await expect(page.getByTestId('install-hint')).toHaveCount(0);
  expectBoxesUnchanged(beforeInstall, await captureContentBoxes(page));

  // Standalone display suppresses the hint even after dismissal is cleared and
  // a prompt event is dispatched.
  await page.evaluate(() => {
    localStorage.removeItem('expense_tracker_install_hint_dismissed_v1');
  });
  await page.addInitScript(() => {
    const originalMatchMedia = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      if (query === '(display-mode: standalone)') {
        return {
          matches: true,
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        } as MediaQueryList;
      }
      return originalMatchMedia(query);
    };
  });
  await page.reload();
  await expect(page.getByText('Net Cash Flow')).toBeVisible();
  await dispatchInstallPrompt(page);
  await expect(page.getByTestId('install-hint')).toHaveCount(0);
});
