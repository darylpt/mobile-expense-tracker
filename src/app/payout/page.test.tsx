import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import PayoutPage from './page';

let mockHideAmounts = false;

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => ({ hideAmounts: mockHideAmounts }),
}));

jest.mock('@/components/layout/Header', () => ({
  Header: () => null,
}));

jest.mock('@/lib/idb', () => ({
  addPayout: jest.fn().mockResolvedValue(undefined),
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

afterEach(() => {
  cleanup();
  mockHideAmounts = false;
});

test('hideAmounts masks summary, output rows, sub-splits and mobile totals while inputs stay editable', () => {
  mockHideAmounts = true;
  render(<PayoutPage />);

  const totalInput = screen.getByLabelText('Total Amount') as HTMLInputElement;
  fireEvent.change(totalInput, { target: { value: '1000' } });
  expect(totalInput.value).toBe('1000');

  // Row labels derive from the current row name/index (no off-by-one Person N).
  expect(screen.getByLabelText('Savings name')).toBeTruthy();
  expect(screen.getByLabelText('Person 1 name')).toBeTruthy();
  expect(screen.queryByLabelText('Person 2 name')).toBeTruthy(); // index 2 -> Person 2
  expect(screen.queryByLabelText('Person 5 name')).toBeNull();

  const savingsPct = screen.getByLabelText('Savings percentage') as HTMLInputElement;
  expect(savingsPct.value).toBe('');
  fireEvent.change(savingsPct, { target: { value: '50' } });
  expect(savingsPct.value).toBe('50');

  const splitModeGroup = screen.getByRole('group', { name: 'Split Mode' });
  const percentButton = within(splitModeGroup).getByRole('button', {
    name: 'By Percentage',
  });
  const amountButton = within(splitModeGroup).getByRole('button', {
    name: 'By Amount',
  });
  expect(percentButton.getAttribute('aria-pressed')).toBe('true');
  expect(amountButton.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(amountButton);
  expect(amountButton.getAttribute('aria-pressed')).toBe('true');
  expect(percentButton.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(percentButton);

  const toggle = screen.getByRole('button', {
    name: 'Enable sub-split for Savings',
  });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  expect(
    screen.getByRole('button', { name: 'Disable sub-split for Savings' }),
  ).toBe(toggle);
  fireEvent.click(screen.getByRole('button', { name: /Savings Sub-Split/ }));

  const output = screen
    .getByRole('heading', { name: 'Output' })
    .closest('section') as HTMLElement;
  expect(output.textContent).toContain('****');
  expect(output.textContent).not.toContain('₱');

  // Summary bar totals are masked too.
  expect(screen.queryByText('₱1,000.00')).toBeNull();
  expect(screen.getAllByText('****').length).toBeGreaterThan(1);

  // Editable inputs remain raw even while hidden.
  expect((screen.getByLabelText('Total Amount') as HTMLInputElement).value).toBe('1000');
  expect((screen.getByLabelText('Savings percentage') as HTMLInputElement).value).toBe('50');
});

test('allocation mismatch warning masks currency amounts while keeping the diagnostic text', () => {
  mockHideAmounts = true;
  render(<PayoutPage />);
  fireEvent.change(screen.getByLabelText('Total Amount'), { target: { value: '1000' } });
  fireEvent.click(screen.getByRole('button', { name: 'By Amount' }));

  const warning = screen
    .getByRole('status')
    .textContent ?? '';
  expect(warning).toContain('Allocated (****) ≠ Total (****)');
  expect(warning).not.toContain('₱');
});
