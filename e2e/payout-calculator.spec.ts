import { test, expect, type Page } from '@playwright/test';
import { seedIndexedDB, DEFAULT_SEED } from './fixtures';

test.beforeEach(async ({ page }) => {
  await seedIndexedDB(page, DEFAULT_SEED);
  await page.goto('/payout');
  await page.waitForSelector('text=Total Amount');
});

async function setPersonPct(page: Page, name: string, pct: string) {
  const rows = page
    .locator('div.divide-y > div')
    .filter({ has: page.locator('input[placeholder="Name"]') });
  const names = await rows
    .locator('input[placeholder="Name"]')
    .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
  const index = names.findIndex((value) => value.toLowerCase() === name.toLowerCase());
  if (index === -1) {
    throw new Error(`No split row named "${name}". Rows: ${names.join(', ')}`);
  }
  await rows.nth(index).locator('input[placeholder="0"]').fill(pct);
}

test('uses generic default split names with aria-labeled inputs and gates warnings until interaction', async ({
  page,
}) => {
  // Generic defaults replace former personal names; labels derive from row identity.
  await expect(page.getByLabel('Savings name')).toHaveValue('Savings');
  await expect(page.getByLabel('Person 1 name')).toHaveValue('Person 1');
  await expect(page.getByLabel('Person 2 name')).toHaveValue('Person 2');
  await expect(page.getByLabel('Person 3 name')).toHaveValue('Person 3');
  await expect(page.getByLabel('Person 4 name')).toHaveValue('Person 4');
  await expect(page.getByLabel('Savings percentage')).toBeVisible();
  for (let i = 1; i <= 4; i += 1) {
    await expect(page.getByLabel(`Person ${i} percentage`)).toBeVisible();
  }

  // Invalid defaults are not surfaced as warnings and Save is disabled until interaction.
  await expect(page.getByText('should be 100%')).toHaveCount(0);
  const savePayout = page.getByRole('button', { name: 'Save Payout' });
  await expect(savePayout).toBeDisabled();

  await page.getByLabel('Total Amount').fill('10000');
  const warningSection = page.locator('section.rounded-xl').filter({ hasText: 'Total:' });
  await expect(warningSection).toContainText('0.0%');
  await expect(warningSection).toContainText('should be 100%');
  await expect(savePayout).toBeDisabled();
});

test('shows warning when percentages do not sum to 100%', async ({ page }) => {
  await page.getByLabel('Total Amount').fill('10000');

  await setPersonPct(page, 'Savings', '50');
  await setPersonPct(page, 'Person 1', '20');
  await setPersonPct(page, 'Person 2', '10');
  await setPersonPct(page, 'Person 3', '5');
  await setPersonPct(page, 'Person 4', '5');

  const warningSection = page.locator('section.rounded-xl').filter({ hasText: 'Total:' });
  await expect(warningSection).toContainText('90.0%');
  await expect(warningSection).toContainText('should be 100%');
  await expect(warningSection.getByText('should be 100%')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save Payout' })).toBeDisabled();
});

test('warning clears and output table shows correct amounts when corrected', async ({ page }) => {
  await page.getByLabel('Total Amount').fill('10000');

  await setPersonPct(page, 'Savings', '50');
  await setPersonPct(page, 'Person 1', '25');
  await setPersonPct(page, 'Person 2', '10');
  await setPersonPct(page, 'Person 3', '5');
  await setPersonPct(page, 'Person 4', '5');

  await setPersonPct(page, 'Person 4', '10');

  const warningSection = page.locator('section.rounded-xl').filter({ hasText: 'Total:' });
  await expect(warningSection.getByText('should be 100%')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save Payout' })).toBeEnabled();

  const outputSection = page
    .locator('section.rounded-xl')
    .filter({ has: page.getByRole('heading', { name: 'Output', exact: true }) });
  const outputTable = outputSection.locator('table');
  await expect(outputTable.locator('caption')).toContainText('Payout split output');
  const outputHeaders = outputTable.locator('thead th');
  expect(await outputHeaders.evaluateAll((cells) => cells.map((cell) => cell.getAttribute('scope')))).toEqual([
    'col',
    'col',
  ]);
  const outputRows = (await outputTable.isVisible())
    ? outputTable.locator('tbody tr')
    : outputSection.locator('div.divide-y > div').filter({ visible: true });

  const expected = [
    ['Savings', '₱5,000.00'],
    ['Person 1', '₱2,500.00'],
    ['Person 2', '₱1,000.00'],
    ['Person 3', '₱500.00'],
    ['Person 4', '₱1,000.00'],
  ] as const;

  for (const [person, amount] of expected) {
    const row = outputRows.filter({ hasText: person });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(person);
    await expect(row).toContainText(amount);
  }
});

test('payout persists after page reload', async ({ page }) => {
  await page.getByLabel('Total Amount').fill('10000');
  await setPersonPct(page, 'Savings', '50');
  await setPersonPct(page, 'Person 1', '25');
  await setPersonPct(page, 'Person 2', '10');
  await setPersonPct(page, 'Person 3', '5');
  await setPersonPct(page, 'Person 4', '10');

  await page.getByRole('button', { name: 'Save Payout' }).click();
  await expect(page.getByText('✓ Saved!')).toBeVisible();

  await page.reload();
  await page.waitForSelector('text=Total Amount');

  const payouts = await page.evaluate(() => {
    return new Promise<unknown[]>((resolve, reject) => {
      const req = indexedDB.open('expense-tracker-db');
      req.onsuccess = (ev) => {
        const db = (ev.target as IDBOpenDBRequest).result;
        const tx = db.transaction('payouts', 'readonly');
        const store = tx.objectStore('payouts');
        const getAll = store.getAll();
        getAll.onsuccess = () => {
          db.close();
          resolve(getAll.result);
        };
        getAll.onerror = () => reject(getAll.error);
      };
      req.onerror = () => reject(req.error);
    });
  });

  expect(payouts).toHaveLength(1);
  const payout = payouts[0] as { totalAmount: number; splits: Array<{ person: string; value: number }> };
  expect(payout.totalAmount).toBe(10000);

  const savingsSplit = payout.splits.find((s: { person: string }) => s.person === 'Savings');
  expect(savingsSplit?.value).toBe(50);
});

test('legacy payout rows keep a readable full-width name input at 390 and 320 with zero overflow', async ({
  page,
}) => {
  for (const width of [390, 320] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/payout');
    await page.waitForSelector('text=Total Amount');
    const nameInput = page.getByLabel('Savings name');
    await expect(nameInput).toBeVisible();
    const box = await nameInput.boundingBox();
    expect(box).toBeTruthy();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(180);
    const overflow = await page.evaluate(() => ({
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
      bodyScroll: document.body.scrollWidth,
      bodyClient: document.body.clientWidth,
    }));
    expect(overflow.docScroll).toBeLessThanOrEqual(overflow.docClient + 1);
    expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.bodyClient + 1);
  }
});
