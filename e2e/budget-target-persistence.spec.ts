import { test, expect } from '@playwright/test';
import { seedIndexedDB, DEFAULT_SEED } from './fixtures';

test.beforeEach(async ({ page }) => {
  await seedIndexedDB(page, DEFAULT_SEED);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Edit Budgets' })).toBeVisible();
});

test('budget target persists after page reload', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit Budgets' }).click();
  const budgetHeading = page.getByRole('heading', { name: 'Budget Targets' });
  await expect(budgetHeading).toBeVisible();
  await expect(budgetHeading).toBeInViewport();
  await expect(budgetHeading).toBeFocused();
  await expect(page.getByRole('button', { name: 'This month' })).toHaveAttribute('aria-pressed', 'true');
  // The shared editor replaces the Monthly Budget watchlist in the same slot.
  await expect(page.getByRole('region', { name: 'Monthly Budget' })).toHaveCount(0);

  const budgetInput = page.getByLabel('Food budget target');
  await budgetInput.fill('5000');

  await page.getByRole('button', { name: 'Save Budgets' }).click();
  await expect(page.getByRole('button', { name: 'Edit Budgets' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /Saved 1 budget target/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Budgets' })).toBeFocused();

  await page.reload();
  await expect(page.getByRole('button', { name: 'Edit Budgets' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit Budgets' }).click();
  await expect(page.getByRole('heading', { name: 'Budget Targets' })).toBeVisible();

  await expect(page.getByLabel('Food budget target')).toHaveValue('5000');
});
