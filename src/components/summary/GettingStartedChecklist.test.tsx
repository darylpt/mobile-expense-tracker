import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { GettingStartedChecklist } from './GettingStartedChecklist';
import type { Account, Category } from '@/types';

const mockOpenQuickAdd = jest.fn();
jest.mock('@/context/QuickAddContext', () => ({
  useQuickAdd: () => ({ openQuickAdd: mockOpenQuickAdd }),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    children,
    href,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const ACCOUNT: Account = {
  id: 'cash',
  name: 'Cash',
  startingBalance: 0,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
};
const CATEGORY: Category = {
  id: 'cat-food',
  name: 'Food',
  type: 'expense',
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
};

beforeEach(() => {
  mockOpenQuickAdd.mockReset();
});

test('shows to-do steps and deep links without a primary CTA when prerequisites are missing', () => {
  render(<GettingStartedChecklist accounts={[]} categories={[]} />);
  expect(screen.getByRole('heading', { name: 'Getting started' })).toBeTruthy();
  expect(screen.getByTestId('getting-started-status-account').textContent).toContain('To do');
  expect(screen.getByTestId('getting-started-status-categories').textContent).toContain('To do');
  expect(screen.getByRole('link', { name: 'Add an account' }).getAttribute('href')).toBe('/settings?section=accounts');
  expect(screen.getByRole('link', { name: 'Add categories' }).getAttribute('href')).toBe('/settings?section=categories');
  expect(screen.getByRole('link', { name: 'Import a spreadsheet' }).getAttribute('href')).toBe('/settings?section=data');
  expect(screen.getByRole('link', { name: 'Set a monthly budget' }).getAttribute('href')).toBe('/plan?tab=budgets');
  expect(screen.queryByTestId('getting-started-primary-cta')).toBeNull();
  expect(screen.getByText(/Add an account and an expense category first/)).toBeTruthy();
  expect(screen.getByText('0 of 3 setup steps done')).toBeTruthy();
});

test('marks completed steps with text and icon, and primary CTA opens QuickAdd when eligible', () => {
  render(<GettingStartedChecklist accounts={[ACCOUNT]} categories={[CATEGORY]} />);
  expect(screen.getByTestId('getting-started-status-account').textContent).toContain('Done');
  expect(screen.getByTestId('getting-started-status-categories').textContent).toContain('Done');
  expect(screen.getByText('2 of 3 setup steps done')).toBeTruthy();
  const cta = screen.getByTestId('getting-started-primary-cta');
  expect(cta.className).toContain('min-h-11');
  fireEvent.click(cta);
  expect(mockOpenQuickAdd).toHaveBeenCalledTimes(1);
  expect(within(screen.getByTestId('getting-started-step-categories')).getByText(/Manage categories/)).toBeTruthy();
});

test('ignores archived accounts for step one completion', () => {
  render(
    <GettingStartedChecklist
      accounts={[{ ...ACCOUNT, archived: true }]}
      categories={[]}
    />,
  );
  expect(screen.getByTestId('getting-started-status-account').textContent).toContain('To do');
});
