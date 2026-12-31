import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Account, MonthYear, Transaction } from '@/types';
import { PASSBOOK_MODE_STORAGE_KEY } from '@/hooks/usePassbookMode';
import { AccountPassbookTable } from './AccountPassbookTable';

// ---------------------------------------------------------------------------
// Boundary doubles
// ---------------------------------------------------------------------------

const mockSetMonthYear = jest.fn();
let mockContextTransactions: Transaction[] = [];
let mockContextAccounts: Account[] = [];
let mockContextMonthYear: MonthYear = { month: 11, year: 2026 }; // Dec 2026
let mockHideAmounts = false;

jest.mock('@/hooks/useTransactions', () => ({
  useTransactions: () => ({
    transactions: mockContextTransactions,
    monthYear: mockContextMonthYear,
    setMonthYear: mockSetMonthYear,
  }),
}));

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => ({
    transactions: mockContextTransactions,
    accounts: mockContextAccounts,
    hideAmounts: mockHideAmounts,
  }),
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

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const BPI_ACCOUNT: Account = {
  id: 'acct-bpi',
  name: 'BPI Savings',
  startingBalance: 1000,
  sortOrder: 0,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

const GCASH_ACCOUNT: Account = {
  id: 'acct-gcash',
  name: 'GCash',
  startingBalance: 500,
  sortOrder: 1,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

const CREDIT_CARD_ACCOUNT: Account = {
  id: 'acct-card',
  name: 'BPI Credit Card',
  startingBalance: -1000,
  sortOrder: 2,
  accountClass: 'liability',
  accountType: 'credit_card',
  includeInSpendableTotal: false,
  creditLimit: 10000,
  statementDay: 14,
  paymentDueDay: 4,
  rollupGroup: null,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

const SAMPLE_TRANSACTIONS: Transaction[] = [
  // Out of chronological order intentionally to prove chronological running balance sort
  {
    id: 'tx-dec-10-b',
    amount: 100,
    date: '2026-12-10',
    type: 'transaction',
    category: 'Transfer',
    fromAccount: BPI_ACCOUNT.id,
    toAccount: GCASH_ACCOUNT.id,
    description: 'Top up wallet',
    createdAt: 2000,
    updatedAt: 2000,
  },
  {
    id: 'tx-dec-10-a',
    amount: 300,
    date: '2026-12-10',
    type: 'expense',
    category: 'Groceries',
    fromAccount: BPI_ACCOUNT.id,
    toAccount: null,
    description: '', // empty description -> must display category "Groceries"
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'tx-nov-20',
    amount: 500,
    date: '2026-11-20',
    type: 'income',
    category: 'Paycheck',
    fromAccount: null,
    toAccount: BPI_ACCOUNT.id,
    description: 'November bonus',
    createdAt: 500,
    updatedAt: 500,
  },
  {
    id: 'tx-dec-05',
    amount: 200,
    date: '2026-12-05',
    type: 'income',
    category: 'Side Hustle',
    fromAccount: null,
    toAccount: BPI_ACCOUNT.id,
    description: '   ', // whitespace-only -> must display category "Side Hustle"
    createdAt: 800,
    updatedAt: 800,
  },
];

describe('AccountPassbookTable', () => {
  beforeEach(() => {
    window.localStorage.removeItem(PASSBOOK_MODE_STORAGE_KEY);
    mockSetMonthYear.mockReset();
    mockContextTransactions = SAMPLE_TRANSACTIONS;
    mockContextAccounts = [BPI_ACCOUNT, GCASH_ACCOUNT];
    mockContextMonthYear = { month: 11, year: 2026 }; // December 2026
    mockHideAmounts = false;
  });

  afterEach(() => {
    cleanup();
    window.localStorage.removeItem(PASSBOOK_MODE_STORAGE_KEY);
  });

  it('renders opening balance and chronological running balances for Selected Month and All Time', () => {
    render(<AccountPassbookTable account={BPI_ACCOUNT} />);

    // Selected Month (Dec 2026):
    // Opening = 1000 + 500 (Nov income) = 1500
    // Inflow = 200, Outflow = 300 + 100 = 400, Closing = 1300
    const table = screen.getByRole('table');
    const tbody = table.querySelector('tbody')!;
    const tfoot = table.querySelector('tfoot')!;
    const dataRows = within(tbody).getAllByRole('row');

    // 3 December rows rendered newest-first
    expect(dataRows).toHaveLength(3);

    // Row 0 (newest): 2026-12-10 createdAt 2000 -> Top up wallet (-100) -> running bal ₱1,300.00
    expect(dataRows[0].textContent).toContain('Top up wallet');
    expect(dataRows[0].textContent).toContain('→ GCash');
    expect(dataRows[0].textContent).toContain('₱1,300.00');

    // Row 1: 2026-12-10 createdAt 1000 -> Groceries (-300) -> running bal ₱1,400.00
    expect(dataRows[1].textContent).toContain('Groceries');
    expect(dataRows[1].textContent).toContain('₱1,400.00');

    // Row 2 (oldest in Dec): 2026-12-05 -> Side Hustle (+200) -> running bal ₱1,700.00
    expect(dataRows[2].textContent).toContain('Side Hustle');
    expect(dataRows[2].textContent).toContain('+₱200.00');
    expect(dataRows[2].textContent).toContain('₱1,700.00');

    // Explicit Opening Balance footer row at chronological start
    expect(tfoot.textContent).toContain('Opening Balance');
    expect(tfoot.textContent).toContain('₱1,500.00');

    // Switch to All Time -> includes Nov 20 row and Opening Balance resets to startingBalance (₱1,000.00)
    fireEvent.click(screen.getByRole('button', { name: 'All Time' }));

    const allTimeRows = within(table.querySelector('tbody')!).getAllByRole('row');
    expect(allTimeRows).toHaveLength(4);
    expect(allTimeRows[3].textContent).toContain('November bonus');
    expect(allTimeRows[3].textContent).toContain('₱1,500.00');
    expect(table.querySelector('tfoot')!.textContent).toContain('₱1,000.00');
  });

  it('toggles OUT (-) / IN (+) <-> Debit (In) / Credit (Out) with explicit legend', () => {
    render(<AccountPassbookTable account={BPI_ACCOUNT} />);

    const table = screen.getByRole('table');
    // Default consumer mode
    expect(within(table).getByRole('columnheader', { name: 'OUT (-)' })).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: 'IN (+)' })).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: 'Balance' })).toBeTruthy();
    expect(screen.queryByRole('note')).toBeNull();

    // Switch to accounting mode
    fireEvent.click(screen.getByRole('button', { name: 'Debit / Credit' }));

    expect(within(table).getByRole('columnheader', { name: 'Credit (Out)' })).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: 'Debit (In)' })).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain(
      'Asset account: Debit increases balance, Credit decreases balance.'
    );
    expect(window.localStorage.getItem(PASSBOOK_MODE_STORAGE_KEY)).toBe('accounting');

    // Toggle back to consumer mode
    fireEvent.click(screen.getByRole('button', { name: 'OUT / IN' }));
    expect(within(table).getByRole('columnheader', { name: 'OUT (-)' })).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: 'IN (+)' })).toBeTruthy();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('renders liability accounting headers and legend when isLiability is true', () => {
    window.localStorage.setItem(PASSBOOK_MODE_STORAGE_KEY, 'accounting');
    render(<AccountPassbookTable account={BPI_ACCOUNT} isLiability />);

    const table = screen.getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Credit (Charge)' })).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: 'Debit (Pay)' })).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: 'Owed' })).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain(
      'Liability account: Credit increases amount owed, Debit decreases amount owed.'
    );
  });

  it('renders Charge | Payment | Owed headers and positive Amount Owed for liability accounts', () => {
    mockContextAccounts = [BPI_ACCOUNT, GCASH_ACCOUNT, CREDIT_CARD_ACCOUNT];
    mockContextTransactions = [
      {
        id: 'tx-charge',
        amount: 500,
        date: '2026-12-05',
        type: 'expense',
        category: 'Dining',
        fromAccount: CREDIT_CARD_ACCOUNT.id,
        toAccount: null,
        description: 'Dinner',
        createdAt: 100,
        updatedAt: 100,
      },
      {
        id: 'tx-pay',
        amount: 200,
        date: '2026-12-10',
        type: 'transaction',
        category: 'Transfer',
        fromAccount: BPI_ACCOUNT.id,
        toAccount: CREDIT_CARD_ACCOUNT.id,
        description: 'Pay card',
        createdAt: 200,
        updatedAt: 200,
      },
    ];

    render(<AccountPassbookTable account={CREDIT_CARD_ACCOUNT} />);

    const table = screen.getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Charge' })).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: 'Payment' })).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: 'Owed' })).toBeTruthy();
    expect(within(table).queryByRole('columnheader', { name: 'OUT (-)' })).toBeNull();

    // Starting owed 1000 -> +500 charge = 1500 owed -> -200 payment = 1300 owed
    expect(screen.getAllByText('₱1,500.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₱1,300.00').length).toBeGreaterThan(0);
    expect(screen.queryByText('-₱1,300.00')).toBeNull();

    // Accounting mode uses the liability-specific combined headers + legend
    fireEvent.click(screen.getByRole('button', { name: 'Debit / Credit' }));
    expect(within(table).getByRole('columnheader', { name: 'Credit (Charge)' })).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: 'Debit (Pay)' })).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain('Liability account');
  });

  it('shows a Credit pill when a liability account is overpaid', () => {
    mockContextAccounts = [BPI_ACCOUNT, GCASH_ACCOUNT, CREDIT_CARD_ACCOUNT];
    mockContextTransactions = [
      {
        id: 'tx-overpay',
        amount: 1500,
        date: '2026-12-10',
        type: 'transaction',
        category: 'Transfer',
        fromAccount: BPI_ACCOUNT.id,
        toAccount: CREDIT_CARD_ACCOUNT.id,
        description: 'Overpay card',
        createdAt: 200,
        updatedAt: 200,
      },
    ];

    render(<AccountPassbookTable account={CREDIT_CARD_ACCOUNT} />);

    // Starting owed 1000, paid 1500 -> overpaid 500 -> owed 0 with inline Credit badge
    const badges = screen.getAllByText('Credit ₱500.00');
    expect(badges.length).toBeGreaterThan(0);
    expect(screen.getAllByText('₱0.00').length).toBeGreaterThan(0);
    for (const badge of badges) {
      expect(badge.className).toContain('text-xs');
      expect(badge.className).not.toContain('text-[10px]');
    }

    // Left-aligned KPI cards align owed/Credit values to the start.
    for (const label of ['Opening Owed', 'Closing Owed']) {
      const labelEl = screen
        .getAllByText(label)
        .find((el) => el.tagName === 'P') as HTMLElement;
      const value = labelEl.nextElementSibling as HTMLElement;
      const outer = value.querySelector('span.inline-flex') as HTMLElement | null;
      expect(outer?.className).toContain('justify-start');
      expect(outer?.className).not.toContain('justify-end');
    }
    const closingLabel = screen
      .getAllByText('Closing Owed')
      .find((el) => el.tagName === 'P') as HTMLElement;
    const closingValue = closingLabel.nextElementSibling as HTMLElement;
    expect(within(closingValue).getByText('Credit ₱500.00')).toBeTruthy();
    // Passbook table cells stay right-aligned.
    const tableBadges = within(screen.getByRole('table')).getAllByText('Credit ₱500.00');
    expect(tableBadges.length).toBeGreaterThan(0);
    for (const badge of tableBadges) {
      expect(badge.parentElement?.className).toContain('justify-end');
    }
  });

  it('renders Category name for empty, whitespace, or undefined descriptions and never "No description"', () => {
    mockContextTransactions = [
      {
        id: 'tx-empty',
        amount: 120,
        date: '2026-12-01',
        type: 'expense',
        category: 'Groceries',
        fromAccount: BPI_ACCOUNT.id,
        toAccount: null,
        description: '',
        createdAt: 100,
        updatedAt: 100,
      },
      {
        id: 'tx-spaces',
        amount: 80,
        date: '2026-12-02',
        type: 'expense',
        category: 'Transport',
        fromAccount: BPI_ACCOUNT.id,
        toAccount: null,
        description: '   ',
        createdAt: 200,
        updatedAt: 200,
      },
      {
        id: 'tx-undef',
        amount: 250,
        date: '2026-12-03',
        type: 'expense',
        category: 'Utilities',
        fromAccount: BPI_ACCOUNT.id,
        toAccount: null,
        createdAt: 300,
        updatedAt: 300,
      },
    ];

    render(<AccountPassbookTable account={BPI_ACCOUNT} />);

    expect(screen.getAllByText('Groceries').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Transport').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Utilities').length).toBeGreaterThan(0);
    expect(screen.queryByText(/no description/i)).toBeNull();
  });

  it('preserves negative sign on overdrawn balances and invokes onRowClick cleanly', () => {
    const onRowClick = jest.fn();
    mockContextTransactions = [
      {
        id: 'tx-overdraft',
        amount: 1500,
        date: '2026-12-04',
        type: 'expense',
        category: 'Emergency',
        fromAccount: BPI_ACCOUNT.id,
        toAccount: null,
        description: 'Car repair',
        createdAt: 400,
        updatedAt: 400,
      },
    ];

    render(<AccountPassbookTable account={BPI_ACCOUNT} onRowClick={onRowClick} />);

    // Starting 1000 - 1500 = -500 -> must preserve '-₱500.00'
    expect(screen.getAllByText('-₱500.00').length).toBeGreaterThan(0);

    const table = screen.getByRole('table');
    const row = within(table.querySelector('tbody')!).getAllByRole('row')[0];
    fireEvent.click(row);

    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick.mock.calls[0][0].id).toBe('tx-overdraft');
    expect(screen.getAllByText('View in Ledger →').length).toBeGreaterThan(0);
  });

  it('renders Refund, Adjustment, and transfer fee pills on passbook rows', () => {
    mockContextAccounts = [BPI_ACCOUNT, GCASH_ACCOUNT];
    mockContextTransactions = [
      {
        id: 'tx-refund',
        amount: 150,
        date: '2026-12-06',
        type: 'expense',
        entryKind: 'refund',
        category: 'Groceries',
        fromAccount: null,
        toAccount: BPI_ACCOUNT.id,
        description: 'Returned item',
        createdAt: 600,
        updatedAt: 600,
      },
      {
        id: 'tx-adjust',
        amount: 50,
        date: '2026-12-07',
        type: 'income',
        entryKind: 'reconciliation_adjustment',
        category: 'Reconciliation Adjustment',
        fromAccount: null,
        toAccount: BPI_ACCOUNT.id,
        description: 'Balance fix',
        createdAt: 700,
        updatedAt: 700,
      },
      {
        id: 'tx-fee',
        amount: 200,
        date: '2026-12-08',
        type: 'transaction',
        entryKind: 'standard',
        category: 'Transfer',
        fromAccount: BPI_ACCOUNT.id,
        toAccount: GCASH_ACCOUNT.id,
        feeAmount: 15,
        feeCategory: 'Bank Fees',
        description: 'Send money',
        createdAt: 800,
        updatedAt: 800,
      },
    ];

    render(<AccountPassbookTable account={BPI_ACCOUNT} />);

    expect(screen.getAllByText('Refund').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Adjustment').length).toBeGreaterThan(0);
    expect(screen.getAllByText('incl. ₱15.00 fee').length).toBeGreaterThan(0);
    // Refund credits the account (inflow +₱150.00, positive)
    const refundAmount = screen.getAllByText('+₱150.00');
    expect(refundAmount.length).toBeGreaterThan(0);
    expect(refundAmount.some((el) => el.className.includes('text-semantic-positive'))).toBe(true);
  });

  it('resolves renamed category labels by UUID when categories are passed', () => {
    mockContextTransactions = [
      {
        id: 'tx-renamed',
        amount: 120,
        date: '2026-12-03',
        type: 'expense',
        category: 'Food',
        categoryId: 'cat-food',
        fromAccount: BPI_ACCOUNT.id,
        toAccount: null,
        description: 'Lunch',
        createdAt: 300,
        updatedAt: 300,
      },
    ];

    render(
      <AccountPassbookTable
        account={BPI_ACCOUNT}
        categories={[{ id: 'cat-food', name: 'Food & Dining' }]}
      />
    );

    expect(screen.getAllByText('Food & Dining').length).toBeGreaterThan(0);
  });

  it('uses a real button aria-expanded trigger for row details with no tabindex on table rows', () => {
    render(<AccountPassbookTable account={BPI_ACCOUNT} />);

    const table = screen.getByRole('table');
    expect(table.querySelector('tbody tr[tabindex]')).toBeNull();
    expect(table.querySelector('caption')?.textContent).toContain('BPI Savings passbook statement');

    const toggle = within(table).getByRole('button', {
      name: 'Toggle details for Top up wallet',
    }) as HTMLButtonElement;
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.getAttribute('type')).toBe('button');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const detailsId = toggle.getAttribute('aria-controls');
    expect(detailsId).toBeTruthy();
    const collapsedDetails = document.getElementById(detailsId!);
    expect(collapsedDetails).toBeTruthy();
    expect(collapsedDetails?.hidden).toBe(true);
    expect(collapsedDetails?.textContent).not.toContain('View in Ledger');

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const details = document.getElementById(detailsId!);
    expect(details).toBeTruthy();
    expect(details?.hidden).toBe(false);
    expect(details?.textContent).toContain('View in Ledger');

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(detailsId!)?.hidden).toBe(true);
  });

  it('mobile cards use a real toggle button with aria-controls, no nested interactive role=button, and keep the Ledger link outside the button', () => {
    render(<AccountPassbookTable account={BPI_ACCOUNT} />);

    const mobileCards = document.querySelectorAll('.passbook-card');
    expect(mobileCards.length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[role="button"][aria-expanded]')).toHaveLength(0);

    const toggles = screen.getAllByRole('button', { name: /Toggle details for/ });
    const toggle = toggles[toggles.length - 1] as HTMLButtonElement;
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.getAttribute('type')).toBe('button');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.className).toContain('min-h-11');
    expect(toggle.querySelector('a')).toBeNull();
    const controlsId = toggle.getAttribute('aria-controls');
    expect(controlsId).toBeTruthy();
    expect(document.getElementById(controlsId!)).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const details = document.getElementById(controlsId!);
    expect(details).toBeTruthy();
    const link = within(details as HTMLElement).getByRole('link', {
      name: 'View in Ledger →',
    });
    expect(toggle.contains(link)).toBe(false);

    // Second click collapses the details again.
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });
  it('desktop expanded row shows Edit, calls onEditTransaction once without collapsing, and links filtered Ledger', () => {
    const onEditTransaction = jest.fn();
    render(
      <AccountPassbookTable
        account={BPI_ACCOUNT}
        onEditTransaction={onEditTransaction}
      />,
    );

    const table = screen.getByRole('table');
    const editButtons = within(table).queryAllByRole('button', { name: 'Edit' });
    expect(editButtons).toHaveLength(0);

    const toggle = within(table).getByRole('button', {
      name: 'Toggle details for Top up wallet',
    });
    fireEvent.click(toggle);
    const edit = within(table).getByTestId('passbook-edit-tx-dec-10-b');
    expect(edit.textContent).toBe('Edit');
    fireEvent.click(edit);

    expect(onEditTransaction).toHaveBeenCalledTimes(1);
    expect(onEditTransaction.mock.calls[0][0].id).toBe('tx-dec-10-b');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toBeTruthy();

    const links = within(table).getAllByRole('link', { name: /View in Ledger/ });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link.getAttribute('href')).toBe(
        `/transactions?account=${encodeURIComponent(BPI_ACCOUNT.id)}&month=all`,
      );
    }
  });

  it('hides Edit when onEditTransaction is absent and still uses the filtered Ledger deep link', () => {
    render(<AccountPassbookTable account={BPI_ACCOUNT} />);
    const table = screen.getByRole('table');
    fireEvent.click(
      within(table).getByRole('button', { name: 'Toggle details for Top up wallet' }),
    );
    expect(within(table).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(
      within(table).getByRole('link', { name: /View in Ledger/ }).getAttribute('href'),
    ).toBe(`/transactions?account=${encodeURIComponent(BPI_ACCOUNT.id)}&month=all`);
  });

  it('mobile card is not role=button, has a real expand button, no nested controls, and accessible Edit/View actions', () => {
    const onEditTransaction = jest.fn();
    render(
      <AccountPassbookTable
        account={BPI_ACCOUNT}
        onEditTransaction={onEditTransaction}
      />,
    );

    const card = screen.getByTestId('passbook-mobile-card-tx-dec-10-b');
    expect(card.getAttribute('role')).toBeNull();
    expect(card.getAttribute('tabindex')).toBeNull();

    const summary = within(card).getByTestId('passbook-mobile-toggle-tx-dec-10-b');
    expect(summary.tagName).toBe('BUTTON');
    expect(summary.getAttribute('type')).toBe('button');
    // Keep the visible row details in the accessible name instead of
    // overriding them with an aria-label that would hide date/amount/balance.
    expect(summary.getAttribute('aria-label')).toBeNull();
    // Accessible name keeps visible date/headline/amount/balance text and adds
    // the toggle instruction without overriding descendant text.
    const namedSummary = within(card).getByRole('button', {
      name: /Toggle details for Dec 10, 2026.*Top up wallet.*₱1,300\.00/,
    });
    expect(namedSummary).toBe(summary);
    expect(summary.getAttribute('aria-expanded')).toBe('false');
    const detailsId = summary.getAttribute('aria-controls');
    expect(detailsId).toBeTruthy();
    expect(document.getElementById(detailsId!)).toBeNull();
    expect(summary.className).toContain('min-h-11');
    expect(summary.className).toContain('focus-visible:ring-2');
    // No interactive elements nested inside the summary button.
    expect(summary.querySelector('a, button, input, select, textarea')).toBeNull();

    fireEvent.click(summary);
    expect(summary.getAttribute('aria-expanded')).toBe('true');
    const details = document.getElementById(detailsId!);
    expect(details).toBeTruthy();
    expect(details?.contains(summary)).toBe(false);

    const mobileEdit = within(card).getByTestId('passbook-mobile-edit-tx-dec-10-b');
    expect(mobileEdit.textContent).toBe('Edit');
    expect(mobileEdit.className).toContain('min-h-11');
    expect(mobileEdit.className).toContain('lg:min-h-9');
    fireEvent.click(mobileEdit);
    expect(onEditTransaction).toHaveBeenCalledTimes(1);
    expect(onEditTransaction.mock.calls[0][0].id).toBe('tx-dec-10-b');
    expect(summary.getAttribute('aria-expanded')).toBe('true');

    const mobileLink = within(card).getByRole('link', { name: /View in Ledger/ });
    expect(mobileLink.getAttribute('href')).toBe(
      `/transactions?account=${encodeURIComponent(BPI_ACCOUNT.id)}&month=all`,
    );
    expect(mobileLink.className).toContain('min-h-11');

    fireEvent.click(summary);
    expect(summary.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(detailsId!)).toBeNull();
  });

  it('keeps statement summary values nowrap with single-column 320px layout and 44px expand toggles below lg', () => {
    render(<AccountPassbookTable account={BPI_ACCOUNT} />);
    for (const label of ['Opening Balance', 'Inflow', 'Outflow', 'Closing Balance']) {
      const labelEl = screen
        .getAllByText(label)
        .find((el) => el.tagName === 'P') as HTMLElement;
      const value = labelEl.nextElementSibling as HTMLElement;
      expect(value.className).toContain('tabular-money');
      expect(value.className).toContain('whitespace-nowrap');
    }
    expect(document.querySelector('.grid.min-\\[420px\\]\\:grid-cols-2')).toBeTruthy();
    const expandButtons = screen.getAllByRole('button', { name: /Toggle details for/ });
    expect(expandButtons.length).toBeGreaterThan(0);
    expect(expandButtons[0].className).toContain('h-11 w-11');
    expect(expandButtons[0].className).toContain('lg:h-9 lg:w-9');
  });

});
