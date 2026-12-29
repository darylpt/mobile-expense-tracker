// ============================================================
// E2E: Sync & conflict hardening UX acceptance (Design Checker matrix)
//
// Deterministic fixtures only: the 9 authenticated states use the synthetic
// Supabase shell + route mock in fixtures.ts; local-only uses the blank-env
// static export (`out/`) served on a loopback port. No live service is
// contacted; every non-loopback non-synthetic request is aborted and asserted.
// ============================================================

import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  seedSyncScenario,
  type SyncScenarioName,
} from './fixtures';

const AUTHENTICATED_SCENARIOS: SyncScenarioName[] = [
  'synced',
  'offline-pending',
  'paused',
  'revision-conflict-edit',
  'blocked-local-delete',
  'manual-conflict',
  'remote-tombstone-archive',
  'dataset-conflict',
  'ownership-locked',
  'upgrade-required',
];

function expectedViewport(projectName: string): { width: number; height: number } {
  return projectName === 'mobile'
    ? { width: 390, height: 844 }
    : { width: 1280, height: 900 };
}

function trackProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  return problems;
}

async function assertNoOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => {
    const doc = document.documentElement;
    const body = document.body;
    const card = document.getElementById('cloud-sync');
    return {
      doc: doc.scrollWidth - window.innerWidth,
      body: body.scrollWidth - window.innerWidth,
      card: card ? card.scrollWidth - card.clientWidth : 0,
      viewport: window.innerWidth,
    };
  });
  expect(metrics.doc, `document overflow at ${metrics.viewport}px`).toBeLessThanOrEqual(1);
  expect(metrics.body, `body overflow at ${metrics.viewport}px`).toBeLessThanOrEqual(1);
  expect(metrics.card, `Cloud Sync card overflow at ${metrics.viewport}px`).toBeLessThanOrEqual(1);
}

async function assertTokenAndAriaHygiene(page: Page): Promise<void> {
  const violations = await page.evaluate(() => {
    const issues: string[] = [];
    const rawPalette =
      /\b(?:bg|text|border|ring|from|to|via)-(?:blue|indigo|purple|violet|green|emerald|teal|red|rose|amber|yellow|orange|slate|gray|zinc|neutral|stone)-\d/;
    const roots = [
      document.querySelector('header'),
      document.getElementById('cloud-sync'),
      document.querySelector('[role="alert"]'),
    ].filter(Boolean) as Element[];
    for (const root of roots) {
      for (const element of [root, ...Array.from(root.querySelectorAll('*'))]) {
        const className = element.getAttribute('class') ?? '';
        if (rawPalette.test(className)) {
          issues.push(`raw palette class: ${className}`);
        }
        if (
          element.closest('#cloud-sync') &&
          className
            .split(/\s+/)
            .some((token) => /^opacity-(?!100$)(?:[1-9]?\d)$/.test(token))
        ) {
          issues.push(`wrapper opacity class: ${className}`);
        }
      }
    }
    for (const svg of Array.from(document.querySelectorAll('header svg, #cloud-sync svg'))) {
      if (svg.getAttribute('aria-hidden') !== 'true') {
        issues.push(`decorative svg missing aria-hidden: ${svg.outerHTML.slice(0, 80)}`);
      }
    }
    return [...new Set(issues)];
  });
  expect(violations).toEqual([]);
}

async function assertTouchTargets(page: Page): Promise<void> {
  const width = await page.evaluate(() => window.innerWidth);
  if (width >= 1024) return;
  const issues = await page.evaluate(() => {
    const failures: string[] = [];
    const roots = [
      document.querySelector('header'),
      document.getElementById('cloud-sync'),
      document.querySelector('[role="alert"]'),
      document.querySelector('[role="alertdialog"]'),
    ].filter(Boolean) as Element[];
    const seen = new Set<Element>();
    for (const root of roots) {
      const controls = [
        ...(root.matches('button, a[href], summary, [role="button"]') ? [root] : []),
        ...Array.from(root.querySelectorAll('button, a[href], summary, [role="button"]')),
      ];
      for (const control of controls) {
        if (seen.has(control)) continue;
        seen.add(control);
        const style = window.getComputedStyle(control);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const rect = control.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;
        const label =
          (control as HTMLElement).getAttribute('aria-label') ||
          control.textContent?.trim().slice(0, 40) ||
          control.tagName;
        if (rect.height < 43.5) {
          failures.push(`short touch target (${rect.width.toFixed(1)}x${rect.height.toFixed(1)}): ${label}`);
        }
        if (rect.width < 43.5) {
          failures.push(`narrow touch target (${rect.width.toFixed(1)}x${rect.height.toFixed(1)}): ${label}`);
        }
      }
    }
    // Adjacent controls in the same flex/grid row or column need >=8px gaps.
    const parents = new Set<Element>();
    for (const control of seen) {
      if (control.parentElement) parents.add(control.parentElement);
    }
    for (const parent of parents) {
      const children = Array.from(parent.children).filter((child): child is HTMLElement => {
        if (!(child instanceof HTMLElement)) return false;
        if (!child.matches('button, a[href], summary, [role="button"]')) return false;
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
              failures.push(`horizontal gap ${gap.toFixed(1)}px between controls: ${children[i].textContent?.trim().slice(0, 20)} / ${children[j].textContent?.trim().slice(0, 20)}`);
            }
          } else if (xOverlap > 1) {
            const gap = a.top < b.top ? b.top - a.bottom : a.top - b.bottom;
            if (gap < 7.5) {
              failures.push(`vertical gap ${gap.toFixed(1)}px between controls: ${children[i].textContent?.trim().slice(0, 20)} / ${children[j].textContent?.trim().slice(0, 20)}`);
            }
          }
        }
      }
    }
    return failures;
  });
  expect(issues).toEqual([]);
}

async function assertContrast(page: Page): Promise<void> {
  await page.waitForTimeout(200);
  const failures = await page.evaluate(() => {
    function parseColor(value: string): [number, number, number, number] {
      const match = value.match(/rgba?\(([^)]+)\)/);
      if (!match) return [0, 0, 0, 0];
      const parts = match[1].split(/[,\s/]+/).map((part) => parseFloat(part));
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
    }
    function blend(top: [number, number, number, number], bottom: [number, number, number, number]) {
      const alpha = top[3] + bottom[3] * (1 - top[3]);
      if (alpha === 0) return [0, 0, 0, 1] as [number, number, number, number];
      return [
        (top[0] * top[3] + bottom[0] * bottom[3] * (1 - top[3])) / alpha,
        (top[1] * top[3] + bottom[1] * bottom[3] * (1 - top[3])) / alpha,
        (top[2] * top[3] + bottom[2] * bottom[3] * (1 - top[3])) / alpha,
        1,
      ] as [number, number, number, number];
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
      document.querySelectorAll(
        '#cloud-sync h2, #cloud-sync h3, #cloud-sync p, #cloud-sync dt, #cloud-sync dd, #cloud-sync span, #cloud-sync summary, #cloud-sync button:not(:disabled), #cloud-sync a[href], header a[href], header button:not(:disabled), [role="alert"] span, [role="alert"] p, [role="alert"] a[href], [role="alert"] button:not(:disabled)',
      ),
    ).filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 1 && rect.height > 1 && (element.textContent?.trim().length ?? 0) > 0;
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
          `contrast ${ratio.toFixed(2)} < 4.5 for ${element.tagName} "${element.textContent?.trim().slice(0, 40)}" fg=${JSON.stringify(fg)} bg=${JSON.stringify(bg)} styleColor=${style.color}`,
        );
      }
    }
    return issues;
  });
  expect(failures).toEqual([]);
}

async function assertState(page: Page, state: string, expectedText?: RegExp): Promise<void> {
  const badge = page.getByTestId('cloud-sync-state');
  await expect(badge).toHaveAttribute('data-state', state);
  if (expectedText) {
    await expect(page.locator('#cloud-sync')).toContainText(expectedText);
  }
}

async function assertNoLeaks(requests: string[]): Promise<void> {
  expect(requests.filter((entry) => entry.startsWith('ABORTED'))).toEqual([]);
}

async function waitForStaticServer(child: ChildProcess): Promise<void> {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new Error('Static server did not start in time')), 15_000);
    const onData = (chunk: Buffer) => {
      if (chunk.toString().includes('Static export serving')) {
        clearTimeout(timer);
        child.stdout?.off('data', onData);
        resolvePromise();
      }
    };
    child.stdout?.on('data', onData);
    child.once('exit', (code) => {
      clearTimeout(timer);
      rejectPromise(new Error(`Static server exited early with code ${code}`));
    });
  });
}


async function assertHeaderLayout(
  page: Page,
  pillLabel: 'issue' | 'offline',
): Promise<void> {
  const result = await page.evaluate((label) => {
    const header = document.querySelector('header');
    const h1 = header?.querySelector('h1');
    const version = Array.from(header?.querySelectorAll('span') ?? []).find((span) =>
      /^v\d+\.\d+\.\d+$/.test(span.textContent?.trim() ?? ''),
    );
    const pill =
      label === 'issue'
        ? header?.querySelector('a[href*="section=preferences#cloud-sync"]')
        : header?.querySelector('[aria-label="Offline"]');
    if (!header || !h1 || !pill) {
      return { error: `missing header element (${label})` };
    }
    const h1Rect = h1.getBoundingClientRect();
    const pillRect = pill.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    const nav = header.querySelector('nav[aria-label="Main navigation"]');
    const navVisible = nav && getComputedStyle(nav).display !== 'none'
      ? nav.getBoundingClientRect()
      : null;
    const overlap = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const versionDisplay = version ? getComputedStyle(version).display : 'none';
    const labelSpan = Array.from(pill.querySelectorAll('span')).find(
      (span) => (span.textContent ?? '').trim().length > 2,
    );
    const pillLabelDisplay = labelSpan ? getComputedStyle(labelSpan).display : 'none';
    return {
      h1Width: h1Rect.width,
      h1OverlapsPill: overlap(h1Rect, pillRect),
      h1OverlapsNav: navVisible ? overlap(h1Rect, navVisible) : false,
      versionDisplay,
      pillLabelDisplay,
      pillWidth: pillRect.width,
      pillHeight: pillRect.height,
      viewport: window.innerWidth,
      h1WithinHeader: h1Rect.left >= headerRect.left - 1 && h1Rect.right <= headerRect.right + 1,
    };
  }, pillLabel);
  expect(result.error).toBeUndefined();
  const width = result.viewport!;
  expect(result.h1Width!).toBeGreaterThanOrEqual(71.5);
  expect(result.h1OverlapsPill).toBe(false);
  expect(result.h1OverlapsNav).toBe(false);
  expect(result.h1WithinHeader).toBe(true);
  if (width < 1024) {
    expect(result.pillWidth!).toBeGreaterThanOrEqual(43.5);
    expect(result.pillHeight!).toBeGreaterThanOrEqual(43.5);
    expect(result.versionDisplay).toBe('none');
    expect(result.pillLabelDisplay).toBe('none');
  } else {
    expect(result.pillWidth!).toBeGreaterThanOrEqual(35.5);
    expect(result.pillHeight!).toBeGreaterThanOrEqual(35.5);
    expect(result.versionDisplay).not.toBe('none');
  }
}

test.describe('Sync & conflict hardening UX', () => {
  test('local-only read-only Cloud Sync card renders from the blank-env static export', async ({ page }, testInfo) => {
    const outIndex = resolve(process.cwd(), 'out/index.html');
    expect(existsSync(outIndex), 'Run the blank-env build first so out/ exists').toBe(true);
    const port = testInfo.project.name === 'mobile' ? 4191 : 4190;
    const server = spawn(process.execPath, ['e2e/serve-static.mjs'], {
      cwd: process.cwd(),
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
      await waitForStaticServer(server);
      const viewport = expectedViewport(testInfo.project.name);
      await page.setViewportSize(viewport);
      const problems = trackProblems(page);
      const handle = await seedSyncScenario(page, 'local-only', {
        url: `http://127.0.0.1:${port}/settings?section=preferences#cloud-sync`,
      });
      await assertState(page, 'local-only', /Local-only mode — saved on this device/);
      await expect(page.getByText(/Cloud sync is not configured/)).toBeVisible();
      await expect(page.locator('#cloud-sync').getByRole('button')).toHaveCount(0);
      await assertNoOverflow(page);
      await assertTokenAndAriaHygiene(page);
      await assertTouchTargets(page);
      await assertNoLeaks(handle.requests);
      expect(problems).toEqual([]);
    } finally {
      server.kill('SIGTERM');
    }
  });

  for (const scenario of AUTHENTICATED_SCENARIOS) {
    test(`${scenario} renders its deterministic Cloud Sync state`, async ({ page }, testInfo) => {
      const viewport = expectedViewport(testInfo.project.name);
      await page.setViewportSize(viewport);
      const problems = trackProblems(page);
      const handle = await seedSyncScenario(page, scenario);

      switch (scenario) {
        case 'synced':
          await assertState(page, 'synced', /All caught up/);
          await expect(page.getByText(/Last synced/)).toBeVisible();
          await expect(page.locator('#cloud-sync').getByRole('button', { name: 'Sync now' })).toBeVisible();
          await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
          break;
        case 'offline-pending':
          await assertState(page, 'offline', /Offline/);
          await expect(page.getByText(/2 changes saved on this device/)).toBeVisible();
          await expect(page.locator('#cloud-sync').getByRole('button', { name: 'Sync now' })).toBeDisabled();
          await expect(page.getByLabel('Offline')).toBeVisible();
          const originalViewport = page.viewportSize();
          await page.setViewportSize({ width: 320, height: 640 });
          await assertHeaderLayout(page, 'offline');
          await page.setViewportSize({ width: 768, height: 1024 });
          await assertHeaderLayout(page, 'offline');
          if (originalViewport) await page.setViewportSize(originalViewport);
          await page.context().setOffline(false);
          await page.evaluate(() => window.dispatchEvent(new Event('online')));
          await expect(page.getByTestId('cloud-sync-state')).not.toHaveAttribute('data-state', 'offline');
          await page.waitForLoadState('networkidle');
          await page.waitForTimeout(300);
          break;
        case 'paused':
          await assertState(page, 'paused', /2 changes paused after connection errors/);
          await expect(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible();
          await expect(page.getByRole('button', { name: 'Try all 2 paused again' })).toBeVisible();
          await expect(page.locator('header a[href*="section=preferences#cloud-sync"]')).toHaveAttribute(
            'aria-label',
            '2 sync issues need attention — open Cloud Sync',
          );
          break;
        case 'revision-conflict-edit':
          await assertState(page, 'needs-review', /1 change conflicts with updates from another device/);
          await expect(page.getByText(/Installment Bill · MacBook Pro · ₱4,500\.00\/mo/)).toBeVisible();
          await expect(page.locator('#cloud-sync').getByText('On this device')).toBeVisible();
          await expect(page.locator('#cloud-sync').getByText('In the cloud')).toBeVisible();
          await expect(page.locator('#cloud-sync').getByText(/₱5,200\.00/)).toBeVisible();
          await page.getByRole('button', { name: "Keep this device's edit" }).click();
          const dialog = page.getByRole('alertdialog');
          await expect(dialog).toContainText('Overwrite Cloud Copy?');
          await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused();
          await assertTouchTargets(page);
          await assertNoOverflow(page);
          await page.getByTestId('confirm-dialog-cancel').click();
          await expect(dialog).toBeHidden();
          await page.getByRole('button', { name: 'Use cloud copy' }).click();
          await expect(dialog).toContainText('Discard Local Change?');
          await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused();
          await page.getByTestId('confirm-dialog-cancel').click();
          await expect(page.getByRole('button', { name: "Keep this device's edit" })).toBeVisible();
          break;
        case 'blocked-local-delete':
          await assertState(page, 'needs-review', /Deleted on this device/);
          await expect(page.getByText('Stock · BPI', { exact: true })).toBeVisible();
          await expect(page.locator('#cloud-sync')).not.toContainText('Stock · BPI · BPI');
          await expect(page.locator('#cloud-sync li').getByText('Deleted', { exact: true })).toHaveCount(0);
          await expect(page.getByText(/₱125\.50|₱130\.00/).first()).toBeVisible();
          await expect(page.getByRole('button', { name: 'Restore item' })).toBeVisible();
          await expect(page.getByRole('button', { name: 'Delete from cloud' })).toBeVisible();
          await page.getByRole('button', { name: 'Restore item' }).click();
          await expect(page.getByText('Restored the latest cloud copy.')).toBeVisible();
          await expect(page.getByTestId('cloud-sync-state')).toHaveAttribute('data-state', 'synced');
          await expect(page.locator('#cloud-sync-heading')).toBeFocused();
          break;
        case 'manual-conflict':
          await assertState(page, 'needs-manual', /couldn’t be matched automatically/);
          await expect(page.getByRole('heading', { name: 'Needs your decision' })).toBeVisible();
          await expect(page.getByRole('button', { name: 'Discard local change' })).toBeVisible();
          await expect(page.getByRole('button', { name: "Keep this device's edit" })).toBeVisible();
          await page.getByRole('button', { name: 'Discard local change' }).click();
          await expect(page.getByRole('alertdialog')).toContainText('Discard Local Change?');
          await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused();
          await page.getByTestId('confirm-dialog-cancel').click();
          await page.getByRole('button', { name: 'Discard local change' }).click();
          await page.getByTestId('confirm-dialog-confirm').click();
          await expect(page.getByText(/Restored the cloud copy|Discarded 1 local change/)).toBeVisible();
          await expect(page.getByRole('button', { name: "Keep this device's edit" })).toBeVisible();
          await expect(page.getByRole('button', { name: 'Discard local change' })).toHaveCount(0);
          break;
        case 'remote-tombstone-archive':
          await assertState(page, 'synced', /All caught up/);
          const toggle = page.getByRole('button', { name: /Recently removed by sync \(2\)/ });
          await expect(toggle).toHaveAttribute('aria-expanded', 'false');
          await toggle.click();
          await expect(toggle).toHaveAttribute('aria-expanded', 'true');
          await expect(page.getByText('Deleted on another device')).toBeVisible();
          await expect(page.getByText('Replaced by newer import')).toBeVisible();
          await expect(page.getByRole('button', { name: 'Restore as new copy' }).first()).toBeVisible();
          await page.getByRole('button', { name: 'Dismiss archive entry' }).first().click();
          await expect(page.getByRole('alertdialog')).toContainText('Dismiss Archived Item?');
          await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused();
          await page.getByTestId('confirm-dialog-cancel').click();
          await page.getByRole('button', { name: 'Restore as new copy' }).first().click();
          await expect(page.getByText(/Restored Stock/)).toBeVisible();
          await expect(page.getByRole('button', { name: /Recently removed by sync \(1\)/ })).toBeVisible();
          break;
        case 'dataset-conflict':
          await assertState(page, 'dataset-conflict', /Cloud replacement conflict/);
          await expect(page.locator('#cloud-sync')).toContainText(
            'Another device replaced your cloud data with a newer import.',
          );
          await expect(page.locator('#cloud-sync')).not.toContainText(/generation \d+/i);
          const review = page.locator('#cloud-sync').getByRole('link', { name: 'Review import conflict' });
          await expect(review).toHaveAttribute('href', /\/settings\/?\?section=data#cloud-replacement/);
          await review.click();
          await page.waitForURL(/\/settings\/?\?section=data/);
          const replacement = page.locator('#cloud-replacement');
          await expect(replacement).toBeVisible();
          await expect(replacement).toHaveClass(/scroll-mt-24/);
          await expect(replacement).toBeInViewport();
          const replacementTop = await replacement.evaluate(
            (el) => el.getBoundingClientRect().top,
          );
          expect(replacementTop).toBeGreaterThanOrEqual(56);
          break;
        case 'ownership-locked':
          await assertState(page, 'ownership-locked', /Different account/);
          await expect(page.getByText(/belongs? to another account/)).toBeVisible();
          await expect(page.locator('#cloud-sync').getByRole('button')).toHaveCount(0);
          await expect(page.getByRole('heading', { name: 'Needs your decision' })).toHaveCount(0);
          break;
        case 'upgrade-required':
          await assertState(page, 'upgrade-required', /refresh or update the app before syncing again/);
          await expect(page.getByRole('button', { name: 'Refresh app' })).toBeVisible();
          await expect(page.getByRole('link', { name: 'Export backup' }).first()).toBeVisible();
          await expect(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible();
          await expect(page.locator('[role="alert"]').filter({ hasText: /refresh or update the app before syncing again/ }).first()).toBeVisible();
          break;
      }

      await assertNoOverflow(page);
      await assertTokenAndAriaHygiene(page);
      await assertTouchTargets(page);
      await assertContrast(page);
      await assertNoLeaks(handle.requests);
      expect(problems).toEqual([]);
    });
  }

  test('header issue pill deep-links to Cloud Sync with scroll margin', async ({ page }, testInfo) => {
    await page.setViewportSize(expectedViewport(testInfo.project.name));
    const handle = await seedSyncScenario(page, 'revision-conflict-edit', { url: '/' });
    const pill = page.locator('header a[href*="section=preferences#cloud-sync"]');
    await expect(pill).toHaveAttribute(
      'aria-label',
      '1 sync issue needs attention — open Cloud Sync',
    );
    await pill.click();
    await page.waitForURL(/\/settings\/?\?section=preferences#cloud-sync/);
    const cloud = page.locator('#cloud-sync');
    await expect(cloud).toBeVisible();
    await expect(cloud).toHaveClass(/scroll-mt-24/);
    await expect(page.getByTestId('cloud-sync-state')).toHaveAttribute('data-state', 'needs-review');
    await expect(cloud.getByRole('heading', { name: 'Needs your decision' })).toBeVisible();
    await assertNoLeaks(handle.requests);
  });

  test('responsive matrix: no overflow, >=44px touch targets and gaps across all viewports', async ({ page }, testInfo) => {
    await page.setViewportSize(expectedViewport(testInfo.project.name));
    const problems = trackProblems(page);
    const handle = await seedSyncScenario(page, 'revision-conflict-edit');
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 320, height: 640 },
    ]) {
      await page.setViewportSize(viewport);
      await assertHeaderLayout(page, 'issue');
      await assertNoOverflow(page);
      await assertTouchTargets(page);
      await assertTokenAndAriaHygiene(page);
    }
    // Privacy masking toggle masks every monetary figure in the comparison.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Toggle hide amounts' }).click();
    await expect(page.locator('#cloud-sync').getByText('****').first()).toBeVisible();
    await expect(page.locator('#cloud-sync')).not.toContainText('₱4,500');
    await expect(page.locator('#cloud-sync')).not.toContainText('₱5,200');
    await page.getByRole('button', { name: 'Toggle hide amounts' }).click();

    // Confirm dialog fits and is operable at 320×640 with Cancel focused first.
    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByRole('button', { name: "Keep this device's edit" }).click();
    await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused();
    await assertNoOverflow(page);
    await assertTouchTargets(page);
    await page.getByTestId('confirm-dialog-cancel').click();

    await assertNoLeaks(handle.requests);
    expect(problems).toEqual([]);
  });


  test('ConfirmDialog stays open and locked while an async resolution is in flight', async ({ page }, testInfo) => {
    await page.setViewportSize(expectedViewport(testInfo.project.name));
    const handle = await seedSyncScenario(page, 'revision-conflict-edit', {
      deferRpc: true,
    });
    await expect(page.getByTestId('cloud-sync-state')).toHaveAttribute('data-state', 'needs-review');
    await page.getByRole('button', { name: "Keep this device's edit" }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused();
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByTestId('confirm-dialog-confirm')).toBeDisabled();
    handle.releaseRpc();
    await expect(dialog).toBeHidden({ timeout: 15_000 });
    await assertNoLeaks(handle.requests);
  });

  test('themes Light/Twilight/System and reduced motion preserve contrast and hydration', async ({
    browser,
    baseURL,
  }) => {
    expect(baseURL).toBeTruthy();
    const origin = baseURL!;
    const combos: Array<{
      name: string;
      theme: 'light' | 'twilight' | 'system';
      systemDark: boolean;
      reducedMotion: boolean;
      resolved: string;
    }> = [
      { name: 'Light', theme: 'light', systemDark: false, reducedMotion: false, resolved: 'light' },
      { name: 'Twilight', theme: 'twilight', systemDark: false, reducedMotion: false, resolved: 'twilight' },
      { name: 'System dark', theme: 'system', systemDark: true, reducedMotion: false, resolved: 'twilight' },
      { name: 'System light reduced motion', theme: 'system', systemDark: false, reducedMotion: true, resolved: 'light' },
    ];
    for (const combo of combos) {
      const context = await browser.newContext({ baseURL: origin });
      const page = await context.newPage();
      try {
        await page.setViewportSize({ width: 390, height: 844 });
        const problems = trackProblems(page);
        const handle = await seedSyncScenario(page, 'revision-conflict-edit', {
          url: `${origin}/settings?section=preferences#cloud-sync`,
          theme: combo.theme,
          systemDark: combo.systemDark,
          reducedMotion: combo.reducedMotion,
        });
        await expect(page.locator('html')).toHaveAttribute('data-theme', combo.resolved);
        if (combo.resolved === 'twilight') {
          await expect(page.locator('html')).toHaveClass(/dark/);
        } else {
          await expect(page.locator('html')).not.toHaveClass(/dark/);
        }
        if (combo.reducedMotion) {
          expect(await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches))
            .toBe(true);
        }
        await assertNoOverflow(page);
        await assertContrast(page);
        await assertTokenAndAriaHygiene(page);
        await assertNoLeaks(handle.requests);
        expect(problems, combo.name).toEqual([]);
      } finally {
        await context.close();
      }
    }
  });
});
