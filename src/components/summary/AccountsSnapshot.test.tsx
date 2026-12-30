import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AccountsSnapshot } from './AccountsSnapshot';
import type { BalanceSheetSummary } from '@/lib/aggregations';
import type { Account, AccountBalanceRow } from '@/types';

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

const BALANCE_SHEET: BalanceSheetSummary = {
  spendableCash: 0,
  savingsAndGoals: 0,
  custodialTotal: 0,
  creditOwed: 0,
  creditOwedWithLimit: 0,
  creditLimitTotal: 0,
  creditOverpayment: 0,
  netWorth: 0,
  grossTotalWithCustodial: 0,
  rollups: [],
  monthlySaved: 0,
  internalTransfersTotal: 0,
};

function account(overrides: Partial<Account> & Pick<Account, 'id' | 'name'>): Account {
  return {
    startingBalance: 0,
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function row(
  accountId: string,
  accountName: string,
  endingBalance: number
): AccountBalanceRow {
  return {
    accountId,
    accountName,
    startingBalance: endingBalance,
    inflow: 0,
    outflow: 0,
    endingBalance,
  };
}

afterEach(cleanup);

test('renders compact Pay action only for active owed liabilities with accessible names', () => {
  const creditCard = account({
    id: 'card-1',
    name: 'BPI Visa',
    accountClass: 'liability',
    accountType: 'credit_card',
  });
  const bnpl = account({
    id: 'bnpl-1',
    name: 'Shopee PayLater',
    accountClass: 'liability',
    accountType: 'bnpl',
  });
  const archivedCard = account({
    id: 'card-archived',
    name: 'Old Card',
    accountClass: 'liability',
    accountType: 'credit_card',
    archived: true,
  });
  const overpaidCard = account({
    id: 'card-overpaid',
    name: 'Overpaid Card',
    accountClass: 'liability',
    accountType: 'credit_card',
  });
  const paidOffCard = account({
    id: 'card-zero',
    name: 'Paid Card',
    accountClass: 'liability',
    accountType: 'credit_card',
  });
  const cash = account({
    id: 'cash',
    name: 'Cash Wallet',
    accountClass: 'asset',
    accountType: 'cash',
  });
  const onPayLiability = jest.fn();

  render(
    <AccountsSnapshot
      rows={[
        row('card-1', 'BPI Visa', -1200),
        row('bnpl-1', 'Shopee PayLater', -300),
        row('card-archived', 'Old Card', -500),
        row('card-overpaid', 'Overpaid Card', 250),
        row('card-zero', 'Paid Card', 0),
        row('cash', 'Cash Wallet', 2000),
        row('_orphaned', 'Deleted accounts', -50),
        row('TOTAL', 'TOTAL', 100),
      ]}
      accounts={[creditCard, bnpl, archivedCard, overpaidCard, paidOffCard, cash]}
      balanceSheet={{
        ...BALANCE_SHEET,
        rollups: [
          {
            groupName: 'Card Total',
            accountIds: ['card-1'],
            startingBalance: -1200,
            inflow: 0,
            outflow: 0,
            endingBalance: -1200,
          },
        ],
      }}
      onPayLiability={onPayLiability}
    />,
  );

  const creditButton = screen.getByRole('button', { name: 'Pay Card for BPI Visa' });
  expect(creditButton.textContent).toBe('Pay Card');
  expect(creditButton.getAttribute('aria-label')).toBe('Pay Card for BPI Visa');
  expect(creditButton.className).toContain('min-h-11');
  expect(creditButton.className).toContain('lg:min-h-9');
  fireEvent.click(creditButton);
  expect(onPayLiability).toHaveBeenCalledWith(creditCard);

  const bnplButton = screen.getByRole('button', { name: 'Pay BNPL for Shopee PayLater' });
  expect(bnplButton.textContent).toBe('Pay BNPL');
  expect(bnplButton.getAttribute('aria-label')).toBe('Pay BNPL for Shopee PayLater');
  fireEvent.click(bnplButton);
  expect(onPayLiability).toHaveBeenLastCalledWith(bnpl);

  expect(within(screen.getByTestId('account-snapshot-row-card-archived')).queryByRole('button')).toBeNull();
  expect(within(screen.getByTestId('account-snapshot-row-card-overpaid')).queryByRole('button')).toBeNull();
  expect(within(screen.getByTestId('account-snapshot-row-card-zero')).queryByRole('button')).toBeNull();
  expect(within(screen.getByTestId('account-snapshot-row-cash')).queryByRole('button')).toBeNull();
  expect(within(screen.getByTestId('account-snapshot-row-_orphaned')).queryByRole('button')).toBeNull();
  expect(within(screen.getByTestId('account-snapshot-rollup-Card Total')).queryByRole('button')).toBeNull();
  expect(within(screen.getByTestId('account-snapshot-total')).queryByRole('button')).toBeNull();
});

test('does not render a Pay button without an onPayLiability handler', () => {
  const card = account({
    id: 'card-1',
    name: 'BPI Visa',
    accountClass: 'liability',
    accountType: 'credit_card',
  });
  render(
    <AccountsSnapshot
      rows={[row('card-1', 'BPI Visa', -1200)]}
      accounts={[card]}
      balanceSheet={BALANCE_SHEET}
    />,
  );
  expect(screen.queryByRole('button', { name: /^Pay / })).toBeNull();
});
