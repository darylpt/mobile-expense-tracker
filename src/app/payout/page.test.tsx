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

test('hideAmounts masks summary, output rows, sub-splits and unfocused monetary inputs while percentages stay visible', () => {
  mockHideAmounts = true;
  render(<PayoutPage />);

  const totalInput = screen.getByLabelText('Total Amount') as HTMLInputElement;
  expect(totalInput.value).toBe('');
  expect(totalInput.placeholder).toBe('****');
  fireEvent.focus(totalInput);
  expect(totalInput.placeholder).toBe('0.00');
  fireEvent.change(totalInput, { target: { value: '1000' } });
  expect(totalInput.value).toBe('1000');
  fireEvent.blur(totalInput);
  expect(totalInput.value).toBe('');
  expect(totalInput.placeholder).toBe('****');

  // Row labels derive from the current row name/index (no off-by-one Person N).
  expect(screen.getByLabelText('Savings name')).toBeTruthy();
  expect(screen.getByLabelText('Person 1 name')).toBeTruthy();
  expect(screen.queryByLabelText('Person 2 name')).toBeTruthy(); // index 2 -> Person 2
  expect(screen.queryByLabelText('Person 5 name')).toBeNull();

  // Percentage inputs are non-monetary and stay visible/usable.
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

  // Amount-mode row inputs are monetary and masked until focus.
  const rowAmount = screen.getByLabelText('Savings amount') as HTMLInputElement;
  expect(rowAmount.value).toBe('');
  expect(rowAmount.placeholder).toBe('****');
  fireEvent.focus(rowAmount);
  expect(rowAmount.value).toBe('50');
  fireEvent.change(rowAmount, { target: { value: '1000' } });
  expect(rowAmount.value).toBe('1000');
  fireEvent.blur(rowAmount);
  expect(rowAmount.value).toBe('');
  expect(rowAmount.placeholder).toBe('****');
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

  // Editable percentage fields remain raw (the row draft is shared across
  // modes); the monetary total field is masked while unfocused.
  expect((screen.getByLabelText('Total Amount') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('Savings percentage') as HTMLInputElement).value).toBe('1000');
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
