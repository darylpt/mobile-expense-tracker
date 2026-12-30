import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within, type RenderResult } from '@testing-library/react';
import { TransactionList } from './TransactionList';
import { QuickAddProvider, useQuickAdd } from '@/context/QuickAddContext';
import { QuickAddSheet } from '@/components/forms/QuickAddSheet';
import { FILTERS_STORAGE_KEY } from '@/lib/transaction-filters';
import { PASSBOOK_MODE_STORAGE_KEY } from '@/hooks/usePassbookMode';
import { getCurrentMonthYear, getToday } from '@/lib/utils';
import type { Transaction } from '@/types';

const mockUseTransactionContext = jest.fn();
const mockUseAuth = jest.fn();
let mockSearchParams = new URLSearchParams();
let mockSearchFromLocation = false;

beforeEach(() => {
  mockSearchParams = new URLSearchParams();
  mockSearchFromLocation = false;
  mockUseTransactionContext.mockReset();
  mockUseAuth.mockReset();
  mockUseAuth.mockReturnValue({ state: 'disabled' });
  localStorage.clear();
  window.history.replaceState(null, '', '/transactions');
});

afterEach(() => {
  jest.restoreAllMocks();
});

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => mockUseTransactionContext(),
  formatAmount: (amount: number) => `₱${amount.toFixed(2)}`,
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: 'a',
}));

jest.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchFromLocation
    ? new URLSearchParams(window.location.search)
    : mockSearchParams,
}));

jest.mock('@/hooks/useTransactions', () => ({
  useTransactions: () => ({ addTransaction: jest.fn(), updateTransaction: jest.fn() }),
}));

jest.mock('@/hooks/useCategories', () => ({
  useCategories: () => ({ categories: [], getCategoriesByType: () => [] }),
}));

jest.mock('@/hooks/useAccounts', () => ({
  useAccounts: () => ({ accounts: [] }),
}));

function currentMonthDate(day: number): string {
  const { year, month } = getCurrentMonthYear();
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function makeTransactions(count: number): Transaction[] {
  return Array.from({ length: count }, (_, i): Transaction => ({
    id: `tx-${i}`,
    amount: 10 + i,
    date: currentMonthDate(15),
    type: 'expense',
    category: 'Food',
    fromAccount: 'acc-1',
    toAccount: null,
    description: `Row ${i}`,
    createdAt: i,
    updatedAt: i,
  }));
}

function flushZeroDelayTimer(): Promise<void> {
  return new Promise<void>(resolve => setTimeout(resolve, 0));
}

function contextValue(transactions: Transaction[]) {
  return {
    transactions,
    accounts: [{ id: 'acc-1', name: 'Cash', startingBalance: 0, createdAt: 0, updatedAt: 0 }],
    categories: [],
    isLoading: false,
    isScopeVerified: true,
    error: null,
    monthYear: getCurrentMonthYear(),
    setMonthYear: jest.fn(),
    addTransaction: jest.fn(),
    updateTransaction: jest.fn(),
    deleteTransaction: jest.fn(),
    refreshTransactions: jest.fn(),
    hideAmounts: false,
    toggleHideAmounts: jest.fn(),
  };
}

describe('TransactionList Add controls', () => {
  test('opening and closing both Add controls opens QuickAddSheet without re-rendering TransactionList', () => {
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(50)));
    let listRenderCount = 0;
    const onListRender = () => {
      listRenderCount += 1;
    };
    render(
      <QuickAddProvider>
        <React.Profiler id="TransactionList" onRender={onListRender}>
          <TransactionList />
        </React.Profiler>
        <QuickAddSheet />
      </QuickAddProvider>
    );

    expect(screen.getByText('Showing 50 of 50 transactions')).toBeTruthy();
    expect(listRenderCount).toBe(1);

    const addButtons = screen.getAllByRole('button', { name: '+ Add' });
    expect(addButtons).toHaveLength(2);

    for (const addButton of addButtons) {
      fireEvent.click(addButton);
      expect(screen.getByRole('dialog', { name: 'Quick Add Transaction' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog')).toBeNull();
    }

    expect(listRenderCount).toBe(1);
  });
});

describe('TransactionList type chip dots', () => {
  test('keeps distinct semantic and accent dot colors active or inactive', () => {
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
    render(<TransactionList />);

    const expectations = [
      ['Income', 'bg-[var(--semantic-positive)]'],
      ['Expense', 'bg-[var(--semantic-danger)]'],
      ['Transfer', 'bg-[var(--accent-primary)]'],
    ] as const;

    const assertDots = (inactiveName?: string) => {
      for (const [name, expectedClass] of expectations) {
        const chips = screen.getAllByRole('button', { name });
        expect(chips.length).toBeGreaterThan(0);
        for (const chip of chips) {
          const dot = chip.querySelector('span');
          expect(dot?.className).toContain(expectedClass);
          if (name === inactiveName) {
            expect(dot?.className).toContain('opacity-65');
          } else {
            expect(dot?.className).not.toContain('opacity-65');
          }
        }
      }
    };

    assertDots();
    fireEvent.click(screen.getAllByRole('button', { name: 'Expense' })[0]);
    assertDots('Expense');
  });
});

describe('TransactionList search draft sync', () => {
  function inputValues(): string[] {
    return screen.getAllByLabelText('Search transactions').map(input => {
      if (!(input instanceof HTMLInputElement)) {
        throw new Error('Expected the "Search transactions" control to be an input element');
      }
      return input.value;
    });
  }

  test('starts from URL q, keeps typing local, and resets when q changes externally', () => {
    const navigate = window.history.replaceState.bind(window.history);
    const replaceState = jest.spyOn(window.history, 'replaceState');
    navigate(null, '', '/transactions?q=food');
    mockSearchParams = new URLSearchParams('q=food');
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
    const { rerender } = render(<TransactionList />);

    expect(inputValues()).toEqual(['food', 'food']);

    const [mobileInput] = screen.getAllByLabelText('Search transactions');
    fireEvent.change(mobileInput, { target: { value: 'coffee' } });

    expect(inputValues()).toEqual(['coffee', 'coffee']);
    expect(replaceState).not.toHaveBeenCalled();

    fireEvent.keyDown(mobileInput, { key: 'Enter' });
    expect(replaceState).toHaveBeenCalledWith(null, '', '?q=coffee');
    expect(inputValues()).toEqual(['coffee', 'coffee']);

    replaceState.mockClear();
    navigate(null, '', '/transactions?q=rent');
    mockSearchParams = new URLSearchParams('q=rent');
    rerender(<TransactionList />);

    expect(inputValues()).toEqual(['rent', 'rent']);
    expect(replaceState).not.toHaveBeenCalled();

    navigate(null, '', '/transactions');
    mockSearchParams = new URLSearchParams();
    rerender(<TransactionList />);

    expect(inputValues()).toEqual(['', '']);

    const [emptyInput] = screen.getAllByLabelText('Search transactions');
    fireEvent.change(emptyInput, { target: { value: 'taxi' } });
    expect(inputValues()).toEqual(['taxi', 'taxi']);
    expect(replaceState).not.toHaveBeenCalled();

    fireEvent.blur(emptyInput, { target: { value: 'taxi' } });
    expect(replaceState).toHaveBeenCalledWith(null, '', '?q=taxi');
  });
});

function HistorySyncHarness({ children }: { children: React.ReactNode }) {
  const [, forceRender] = React.useReducer((n: number) => n + 1, 0);

  React.useLayoutEffect(() => {
    const original = window.history.replaceState;
    const patched: History['replaceState'] = (data, unused, url) => {
      original.call(window.history, data, unused, url);
      forceRender();
    };
    window.history.replaceState = patched;
    return () => {
      window.history.replaceState = original;
    };
  }, []);

  return <>{children}</>;
}

describe('TransactionList filter restore under StrictMode', () => {
  function inputValues(): string[] {
    return screen.getAllByLabelText('Search transactions').map(input => {
      if (!(input instanceof HTMLInputElement)) {
        throw new Error('Expected the "Search transactions" control to be an input element');
      }
      return input.value;
    });
  }

  test('restores the saved query, mirror, and search draft after history sync', async () => {
    const saved = 'type=expense&q=row';
    localStorage.setItem(FILTERS_STORAGE_KEY, saved);
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
    mockSearchFromLocation = true;

    const view = render(
      <React.StrictMode>
        <HistorySyncHarness>
          <TransactionList />
        </HistorySyncHarness>
      </React.StrictMode>
    );

    await waitFor(() => {
      expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(saved);
      expect(inputValues()).toEqual(['row', 'row']);
    });
    expect(window.location.search).toBe(`?${saved}`);
    expect(screen.getByText('Showing 3 of 3 transactions')).toBeTruthy();

    view.unmount();
  });

  test('reflects the saved filter in the controls while router params are still stale', async () => {
    const saved = 'type=income%2Ctransaction';
    localStorage.setItem(FILTERS_STORAGE_KEY, saved);
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));

    render(
      <React.StrictMode>
        <TransactionList />
      </React.StrictMode>
    );

    await waitFor(() => {
      const expected = { Expense: 'false', Income: 'true', Transfer: 'true' };
      for (const [name, pressed] of Object.entries(expected)) {
        for (const chip of screen.getAllByRole('button', { name })) {
          expect(chip.getAttribute('aria-pressed')).toBe(pressed);
        }
      }
    });
    expect(window.location.search).toBe(`?${saved}`);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(saved);
  });
});

describe('TransactionList filter mirror auth gate', () => {
  test.each(['loading', 'unauthenticated'] as const)(
    '%s filter clicks update the URL without touching the mirror',
    (state) => {
      localStorage.setItem(FILTERS_STORAGE_KEY, 'q=private');
      mockUseAuth.mockReturnValue({ state });
      mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
      render(<TransactionList />);

      const [expenseChip] = screen.getAllByRole('button', { name: 'Expense' });
      fireEvent.click(expenseChip);

      expect(window.location.search).toBe('?type=income%2Ctransaction');
      expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('q=private');
    }
  );

  test('an auth transition to unauthenticated does not write the current query back', () => {
    window.history.replaceState(null, '', '/transactions?q=private');
    mockSearchParams = new URLSearchParams('q=private');
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
    mockUseAuth.mockReturnValue({ state: 'disabled' });
    const view = render(<TransactionList />);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('q=private');

    localStorage.removeItem(FILTERS_STORAGE_KEY);
    mockUseAuth.mockReturnValue({ state: 'unauthenticated' });
    view.rerender(<TransactionList />);

    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBeNull();
    expect(window.location.search).toBe('?q=private');
  });
});

describe('TransactionList filter mirror identity switch', () => {
  const restored = 'q=row';

  function renderAsUserA() {
    localStorage.setItem(FILTERS_STORAGE_KEY, restored);
    mockUseAuth.mockReturnValue({ state: 'authenticated', user: { id: 'user-a' } });
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
    return render(<TransactionList />);
  }

  function switchToUserB() {
    localStorage.removeItem(FILTERS_STORAGE_KEY);
    mockUseAuth.mockReturnValue({ state: 'authenticated', user: { id: 'user-b' } });
    mockSearchParams = new URLSearchParams(restored);
  }

  test('a restored query is not written back when the identity switches as the router catches up', () => {
    const view = renderAsUserA();
    expect(window.location.search).toBe(`?${restored}`);

    switchToUserB();
    view.rerender(<TransactionList />);

    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBeNull();
    expect(window.location.search).toBe(`?${restored}`);
  });

  test('a settled restore is not written back when the identity switches afterwards', () => {
    const view = renderAsUserA();

    mockSearchParams = new URLSearchParams(restored);
    view.rerender(<TransactionList />);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(restored);

    switchToUserB();
    view.rerender(<TransactionList />);

    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBeNull();
  });

  test('a new explicit URL after the identity switch becomes the new user\'s mirror', () => {
    const view = renderAsUserA();

    switchToUserB();
    view.rerender(<TransactionList />);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBeNull();

    mockSearchParams = new URLSearchParams('q=coffee');
    window.history.replaceState(null, '', '/transactions?q=coffee');
    view.rerender(<TransactionList />);

    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('q=coffee');
  });

  test('a filter action after the identity switch becomes the new user\'s mirror', () => {
    mockSearchFromLocation = true;
    const view = renderAsUserA();
    expect(window.location.search).toBe(`?${restored}`);

    switchToUserB();
    view.rerender(<TransactionList />);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBeNull();

    const [expenseChip] = screen.getAllByRole('button', { name: 'Expense' });
    fireEvent.click(expenseChip);

    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('type=income%2Ctransaction&q=row');
    expect(window.location.search).toBe('?q=row&type=income%2Ctransaction');
  });
});

describe('TransactionList saved filters during hydration', () => {
  test('restores saved selection before the hydration effects can clear its mirror', () => {
    const { renderToString } = jest.requireActual('react-dom/server.node');
    const saved = 'type=income%2Ctransaction';
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
    const container = document.createElement('div');
    container.innerHTML = renderToString(<TransactionList />);
    document.body.appendChild(container);
    localStorage.setItem(FILTERS_STORAGE_KEY, saved);

    render(<TransactionList />, { container, hydrate: true });

    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(saved);
    expect(window.location.search).toBe(`?${saved}`);
    for (const chip of screen.getAllByRole('button', { name: 'Expense' })) {
      expect(chip.getAttribute('aria-pressed')).toBe('false');
    }
  });
});

describe('TransactionList filter mirror with a stale router query', () => {
  function renderWithQuery(query: string) {
    window.history.replaceState(null, '', `/transactions?${query}`);
    mockSearchParams = new URLSearchParams(query);
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
    return render(<TransactionList />);
  }

  // `useSearchParams` can lag the URL past an explicit write. A new params
  // instance models that projection re-rendering with the query it had before.
  function rerenderWithStaleQuery(view: RenderResult, query: string) {
    mockSearchParams = new URLSearchParams(query);
    view.rerender(<TransactionList />);
  }

  test('a cleared query is not restored from router params that still report it', () => {
    const view = renderWithQuery('q=food');
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('q=food');

    const [clearSearch] = screen.getAllByRole('button', { name: 'Remove search filter' });
    fireEvent.click(clearSearch);

    expect(window.location.search).toBe('');
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBeNull();

    rerenderWithStaleQuery(view, 'q=food');

    expect(window.location.search).toBe('');
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBeNull();
  });

  test('a new filter update survives router params that still report the old query', () => {
    const view = renderWithQuery('q=food');

    const [expenseChip] = screen.getAllByRole('button', { name: 'Expense' });
    fireEvent.click(expenseChip);

    const updated = 'type=income%2Ctransaction&q=food';
    expect(window.location.search).toBe('?q=food&type=income%2Ctransaction');
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(updated);

    rerenderWithStaleQuery(view, 'q=food');

    expect(window.location.search).toBe('?q=food&type=income%2Ctransaction');
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(updated);
  });
});

describe('TransactionList filter restore settlement', () => {
  const saved = 'q=row';
  const stale = 'q=stale';

  function searchValues(): string[] {
    return screen.getAllByLabelText('Search transactions').map(input => {
      if (!(input instanceof HTMLInputElement)) {
        throw new Error('Expected the "Search transactions" control to be an input element');
      }
      return input.value;
    });
  }

  function renderRestoreWithStaleRouterQuery() {
    localStorage.setItem(FILTERS_STORAGE_KEY, saved);
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
    mockSearchParams = new URLSearchParams(stale);
    return render(<TransactionList />);
  }

  test('a stale nonempty router query does not settle the restore onto stale filters', () => {
    const view = renderRestoreWithStaleRouterQuery();

    expect(searchValues()).toEqual(['row', 'row']);
    expect(window.location.search).toBe(`?${saved}`);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(saved);

    view.rerender(<TransactionList />);

    expect(searchValues()).toEqual(['row', 'row']);
    expect(window.location.search).toBe(`?${saved}`);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(saved);

    mockSearchParams = new URLSearchParams(saved);
    view.rerender(<TransactionList />);

    expect(searchValues()).toEqual(['row', 'row']);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(saved);
  });

  test('a stale router query that matches the saved filters does not settle before the publish lands', () => {
    localStorage.setItem(FILTERS_STORAGE_KEY, saved);
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
    // The router projects the saved filters plus a view-only page from before,
    // while the browser URL still has no query of its own.
    mockSearchParams = new URLSearchParams(`${saved}&page=3`);
    const view = render(<TransactionList />);

    expect(window.location.search).toBe(`?${saved}`);
    expect(searchValues()).toEqual(['row', 'row']);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(saved);

    view.rerender(<TransactionList />);

    expect(searchValues()).toEqual(['row', 'row']);
    expect(window.location.search).toBe(`?${saved}`);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(saved);
  });

  test('a newer explicit URL replaces the restore instead of being overridden by it', async () => {
    const view = renderRestoreWithStaleRouterQuery();
    expect(searchValues()).toEqual(['row', 'row']);

    window.history.replaceState(null, '', '/transactions?q=coffee');
    mockSearchParams = new URLSearchParams('q=coffee');
    view.rerender(<TransactionList />);

    expect(searchValues()).toEqual(['coffee', 'coffee']);
    expect(window.location.search).toBe('?q=coffee');
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('q=coffee');

    await flushZeroDelayTimer();

    expect(searchValues()).toEqual(['coffee', 'coffee']);
    expect(window.location.search).toBe('?q=coffee');
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('q=coffee');
  });

  test('a newer explicit browser URL backs the controls while router params stay stale', async () => {
    const view = renderRestoreWithStaleRouterQuery();
    expect(searchValues()).toEqual(['row', 'row']);

    window.history.replaceState(null, '', '/transactions?q=coffee');
    mockSearchParams = new URLSearchParams(stale);
    view.rerender(<TransactionList />);

    expect(searchValues()).toEqual(['coffee', 'coffee']);
    expect(window.location.search).toBe('?q=coffee');
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('q=coffee');

    await flushZeroDelayTimer();

    expect(searchValues()).toEqual(['coffee', 'coffee']);
    expect(window.location.search).toBe('?q=coffee');
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('q=coffee');
  });

  test('a view-only browser URL supersedes the restore and drops its filters', async () => {
    const view = renderRestoreWithStaleRouterQuery();
    expect(searchValues()).toEqual(['row', 'row']);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(saved);

    window.history.replaceState(null, '', '/transactions?group=date&page=3');
    mockSearchParams = new URLSearchParams(stale);
    view.rerender(<TransactionList />);

    expect(searchValues()).toEqual(['', '']);
    expect(screen.getAllByRole('button', { name: 'Grouped' }).length).toBeGreaterThan(0);
    expect(window.location.search).toBe('?group=date&page=3');
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBeNull();

    await flushZeroDelayTimer();

    expect(searchValues()).toEqual(['', '']);
    expect(window.location.search).toBe('?group=date&page=3');
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBeNull();
  });

  test('a filter update after a view-only URL settles keeps its group param and drops stale router filters', () => {
    localStorage.setItem(FILTERS_STORAGE_KEY, saved);
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
    mockSearchParams = new URLSearchParams(stale);
    const view = render(<TransactionList />);
    expect(window.location.search).toBe(`?${saved}`);

    window.history.replaceState(null, '', '/transactions?group=date&page=3');
    view.rerender(<TransactionList />);
    expect(window.location.search).toBe('?group=date&page=3');

    // The router catches up to the query the restore published, not the one
    // the URL now carries.
    mockSearchParams = new URLSearchParams(saved);
    view.rerender(<TransactionList />);

    const [accountFilter] = screen.getAllByLabelText('Filter by account');
    fireEvent.change(accountFilter, { target: { value: 'acc-1' } });

    const params = new URLSearchParams(window.location.search);
    expect(params.has('q')).toBe(false);
    expect(params.get('group')).toBe('date');
    expect(params.get('account')).toBe('acc-1');
    expect(params.has('page')).toBe(false);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('account=acc-1');
  });

  test('consecutive updates keep the newer browser query after the restore drops to idle', () => {
    const view = renderRestoreWithStaleRouterQuery();
    window.history.replaceState(null, '', '/transactions?q=coffee&group=date');
    mockSearchParams = new URLSearchParams(stale);
    view.rerender(<TransactionList />);

    expect(searchValues()).toEqual(['coffee', 'coffee']);
    expect(window.location.search).toBe('?q=coffee&group=date');

    const [accountFilter] = screen.getAllByLabelText('Filter by account');
    fireEvent.change(accountFilter, { target: { value: 'acc-1' } });
    expect(searchValues()).toEqual(['coffee', 'coffee']);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('account=acc-1&q=coffee');

    const [categoryFilter] = screen.getAllByLabelText('Filter by category');
    fireEvent.change(categoryFilter, { target: { value: 'Food' } });

    const params = new URLSearchParams(window.location.search);
    expect(params.get('q')).toBe('coffee');
    expect(params.get('group')).toBe('date');
    expect(params.get('account')).toBe('acc-1');
    expect(params.get('cat')).toBe('Food');
    expect(searchValues()).toEqual(['coffee', 'coffee']);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('account=acc-1&cat=Food&q=coffee');
  });

  test('consecutive updates from idle keep the browser URL over a stale router', () => {
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
    mockSearchParams = new URLSearchParams(stale);
    window.history.replaceState(null, '', '/transactions?group=date');
    render(<TransactionList />);

    expect(searchValues()).toEqual(['', '']);

    const [accountFilter] = screen.getAllByLabelText('Filter by account');
    fireEvent.change(accountFilter, { target: { value: 'acc-1' } });
    expect((screen.getAllByLabelText('Filter by account')[0] as HTMLSelectElement).value).toBe('acc-1');

    const [categoryFilter] = screen.getAllByLabelText('Filter by category');
    fireEvent.change(categoryFilter, { target: { value: 'Food' } });

    const params = new URLSearchParams(window.location.search);
    expect(params.get('group')).toBe('date');
    expect(params.get('account')).toBe('acc-1');
    expect(params.get('cat')).toBe('Food');
    expect(params.has('q')).toBe(false);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe('account=acc-1&cat=Food');
  });

  test('a stale router page does not strip the URL of a pending restore', () => {
    localStorage.setItem(FILTERS_STORAGE_KEY, saved);
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(3)));
    // The router still projects a page param the published restore never had.
    mockSearchParams = new URLSearchParams('page=3');
    render(<TransactionList />);

    expect(window.location.search).toBe(`?${saved}`);
    expect(searchValues()).toEqual(['row', 'row']);
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBe(saved);
  });
});

describe('TransactionList KPI signed net and calm semantics', () => {
  test('preserves leading minus sign on negative Net summary and avoids alarm red on Expenses KPI', () => {
    const txs: Transaction[] = [
      {
        id: 'inc-1',
        amount: 500,
        date: currentMonthDate(10),
        type: 'income',
        category: 'Salary',
        fromAccount: null,
        toAccount: 'acc-1',
        description: 'Part-time',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'exp-1',
        amount: 1250.5,
        date: currentMonthDate(12),
        type: 'expense',
        category: 'Groceries',
        fromAccount: 'acc-1',
        toAccount: null,
        description: 'Weekly market',
        createdAt: 2,
        updatedAt: 2,
      },
    ];
    mockUseTransactionContext.mockReturnValue(contextValue(txs));
    render(<TransactionList />);

    const netLabel = screen.getByText('Net');
    const netValue = netLabel.nextElementSibling;
    expect(netValue?.textContent).toBe('-₱750.50');
    expect(netValue?.className).toContain('text-semantic-danger');
    expect(netValue?.className).toContain('tabular-money');

    const expensesLabel = screen.getByText('Expenses');
    const expensesValue = expensesLabel.nextElementSibling;
    expect(expensesValue?.textContent).toBe('₱1,250.50');
    expect(expensesValue?.className).toContain('ink-primary');
    expect(expensesValue?.className).not.toContain('text-red-');
  });

  test('prefixes positive Net summary with plus sign and positive color', () => {
    const txs: Transaction[] = [
      {
        id: 'inc-1',
        amount: 2000,
        date: currentMonthDate(5),
        type: 'income',
        category: 'Salary',
        fromAccount: null,
        toAccount: 'acc-1',
        description: 'Paycheck',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'exp-1',
        amount: 450.25,
        date: currentMonthDate(6),
        type: 'expense',
        category: 'Food',
        fromAccount: 'acc-1',
        toAccount: null,
        description: 'Lunch',
        createdAt: 2,
        updatedAt: 2,
      },
    ];
    mockUseTransactionContext.mockReturnValue(contextValue(txs));
    render(<TransactionList />);

    const netValue = screen.getByText('Net').nextElementSibling;
    expect(netValue?.textContent).toBe('+₱1,549.75');
    expect(netValue?.className).toContain('text-semantic-positive');
  });
});

describe('TransactionList mobile headline fix', () => {
  test('renders Category as primary headline when description is empty or whitespace and never renders "No description"', () => {
    const txs: Transaction[] = [
      {
        id: 'tx-empty',
        amount: 120,
        date: currentMonthDate(15),
        type: 'expense',
        category: 'Transport',
        fromAccount: 'acc-1',
        toAccount: null,
        description: '',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'tx-spaces',
        amount: 85,
        date: currentMonthDate(14),
        type: 'expense',
        category: 'Coffee',
        fromAccount: 'acc-1',
        toAccount: null,
        description: '   ',
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: 'tx-undef',
        amount: 500,
        date: currentMonthDate(13),
        type: 'income',
        category: 'Bonus',
        fromAccount: null,
        toAccount: 'acc-1',
        createdAt: 3,
        updatedAt: 3,
      },
    ];
    mockUseTransactionContext.mockReturnValue(contextValue(txs));
    const { container } = render(<TransactionList />);

    expect(screen.queryByText(/No description/i)).toBeNull();

    // Mobile list is rendered inside the lg:hidden container before the desktop table
    const mobileList = container.querySelector('.lg\\:hidden.divide-y');
    expect(mobileList).not.toBeNull();
    const mobileScope = within(mobileList as HTMLElement);

    // Each category appears ONCE inside the mobile list (as primary headline, not duplicated below)
    expect(mobileScope.getAllByText('Transport')).toHaveLength(1);
    expect(mobileScope.getAllByText('Coffee')).toHaveLength(1);
    expect(mobileScope.getAllByText('Bonus')).toHaveLength(1);
    expect(mobileScope.getByText('Transport').className).toContain('font-semibold');
  });

  test('grouped mobile view also omits "No description" and duplicate category', () => {
    window.history.replaceState(null, '', '/transactions?group=date');
    mockSearchParams = new URLSearchParams('group=date');
    const txs: Transaction[] = [
      {
        id: 'tx-empty',
        amount: 300,
        date: currentMonthDate(15),
        type: 'expense',
        category: 'Utilities',
        fromAccount: 'acc-1',
        toAccount: null,
        description: '   ',
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    mockUseTransactionContext.mockReturnValue(contextValue(txs));
    const { container } = render(<TransactionList />);

    expect(screen.queryByText(/No description/i)).toBeNull();
    const mobileGroupedList = container.querySelector('.lg\\:hidden .divide-y');
    expect(mobileGroupedList).not.toBeNull();
    expect(within(mobileGroupedList as HTMLElement).getAllByText('Utilities')).toHaveLength(1);
  });
});

describe('TransactionList desktop passbook columns and accounting mode toggle', () => {
  function passbookContext() {
    const txs: Transaction[] = [
      {
        id: 'tx-exp',
        amount: 250,
        date: currentMonthDate(15),
        type: 'expense',
        category: 'Food',
        fromAccount: 'acc-1',
        toAccount: null,
        description: 'Dinner',
        createdAt: 3,
        updatedAt: 3,
      },
      {
        id: 'tx-inc',
        amount: 1500,
        date: currentMonthDate(14),
        type: 'income',
        category: 'Salary',
        fromAccount: null,
        toAccount: 'acc-2',
        description: 'Payout',
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: 'tx-trf',
        amount: 400,
        date: currentMonthDate(13),
        type: 'transaction',
        category: 'Transfer',
        fromAccount: 'acc-2',
        toAccount: 'acc-1',
        description: 'ATM Withdrawal',
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    return {
      ...contextValue(txs),
      accounts: [
        { id: 'acc-1', name: 'Cash Wallet', startingBalance: 0, createdAt: 0, updatedAt: 0 },
        { id: 'acc-2', name: 'BPI Savings', startingBalance: 0, createdAt: 0, updatedAt: 0 },
      ],
    };
  }

  test('splits OUT (-) and IN (+) columns, styles expense calmly, avoids transfer double-count, and links accounts', () => {
    mockUseTransactionContext.mockReturnValue(passbookContext());
    render(<TransactionList />);

    const table = screen.getByRole('table');
    const tableScope = within(table);

    // Consumer mode headers by default
    expect(tableScope.getByRole('columnheader', { name: 'OUT (-)' })).toBeTruthy();
    expect(tableScope.getByRole('columnheader', { name: 'IN (+)' })).toBeTruthy();
    expect(screen.queryByRole('note')).toBeNull();

    const rows = tableScope.getAllByRole('row');
    // Row 0 is header, Row 1 = expense (day 15), Row 2 = income (day 14), Row 3 = transfer (day 13)
    const expCells = within(rows[1]).getAllByRole('cell');
    expect(expCells[5].textContent).toBe('₱250.00');
    expect(expCells[5].className).toContain('ink-primary');
    expect(expCells[5].className).not.toContain('text-red-');
    expect(expCells[6].textContent).toBe('—');

    const incCells = within(rows[2]).getAllByRole('cell');
    expect(incCells[5].textContent).toBe('—');
    expect(incCells[6].textContent).toBe('₱1,500.00');
    expect(incCells[6].className).toContain('text-semantic-positive');

    // Transfer row shows From → To clickable links and single colSpan=2 neutral transfer amount
    const trfRow = rows[3];
    const trfLinks = within(trfRow).getAllByRole('link');
    expect(trfLinks.map(l => l.getAttribute('href'))).toEqual([
      '/accounts/detail/?id=acc-2',
      '/accounts/detail/?id=acc-1',
    ]);
    for (const link of trfLinks) {
      expect(link.className).toContain('min-h-11');
      expect(link.className).toContain('lg:min-h-6');
    }
    expect(trfLinks[0].parentElement?.className).toContain('gap-x-2');
    expect(within(trfRow).getAllByText('₱400.00')).toHaveLength(1);
    expect(within(trfRow).getAllByText('Transfer').length).toBeGreaterThanOrEqual(1);
  });

  test('toggles between OUT (-) / IN (+) and Credit (Out) / Debit (In) with accounting legend', () => {
    mockUseTransactionContext.mockReturnValue(passbookContext());
    render(<TransactionList />);

    const table = screen.getByRole('table');
    const tableScope = within(table);

    expect(tableScope.getByRole('columnheader', { name: 'OUT (-)' })).toBeTruthy();
    expect(tableScope.getByRole('columnheader', { name: 'IN (+)' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Debit / Credit' }));

    expect(tableScope.getByRole('columnheader', { name: 'Credit (Out)' })).toBeTruthy();
    expect(tableScope.getByRole('columnheader', { name: 'Debit (In)' })).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain('Debit increases balance');
    expect(localStorage.getItem(PASSBOOK_MODE_STORAGE_KEY)).toBe('accounting');

    fireEvent.click(screen.getByRole('button', { name: 'OUT / IN' }));

    expect(tableScope.getByRole('columnheader', { name: 'OUT (-)' })).toBeTruthy();
    expect(tableScope.getByRole('columnheader', { name: 'IN (+)' })).toBeTruthy();
    expect(screen.queryByRole('note')).toBeNull();
    expect(localStorage.getItem(PASSBOOK_MODE_STORAGE_KEY)).toBe('consumer');
  });
});

describe('TransactionList shared month sync', () => {
  test('syncs with TransactionContext.monthYear when no explicit month param is set without polluting URL', () => {
    const txs: Transaction[] = [
      {
        id: 'may-tx',
        amount: 320,
        date: '2026-05-10',
        type: 'expense',
        category: 'Food',
        fromAccount: 'acc-1',
        toAccount: null,
        description: 'May lunch',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'jun-tx',
        amount: 450,
        date: '2026-06-10',
        type: 'expense',
        category: 'Food',
        fromAccount: 'acc-1',
        toAccount: null,
        description: 'June lunch',
        createdAt: 2,
        updatedAt: 2,
      },
    ];
    mockUseTransactionContext.mockReturnValue({
      ...contextValue(txs),
      monthYear: { year: 2026, month: 4 }, // May 2026
    });
    render(<TransactionList />);

    expect(window.location.search).toBe('');
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBeNull();
    expect(screen.getAllByText('May 2026').length).toBeGreaterThan(0);
    expect(screen.getAllByText('May lunch').length).toBeGreaterThan(0);
    expect(screen.queryByText('June lunch')).toBeNull();
    expect(screen.getByText('Shared Month')).toBeTruthy();
  });

  test('offers a quick-sync button when URL month overrides shared monthYear', () => {
    window.history.replaceState(null, '', '/transactions?month=2026-06');
    mockSearchParams = new URLSearchParams('month=2026-06');
    mockUseTransactionContext.mockReturnValue({
      ...contextValue([
        {
          id: 'may-tx',
          amount: 100,
          date: '2026-05-10',
          type: 'expense',
          category: 'Food',
          fromAccount: 'acc-1',
          toAccount: null,
          description: 'May lunch',
          createdAt: 1,
          updatedAt: 1,
        },
      ]),
      monthYear: { year: 2026, month: 4 }, // May 2026
    });
    render(<TransactionList />);

    const [syncBtn] = screen.getAllByRole('button', { name: 'Sync to May 2026' });
    fireEvent.click(syncBtn);

    expect(window.location.search).toBe('');
    expect(screen.getAllByText('May lunch').length).toBeGreaterThan(0);
  });
});

describe('TransactionList Phase 3 badges and KPI semantics', () => {
  test('renders Refund, Adjustment, and + fee labels and nets/excludes them in KPIs', () => {
    const txs: Transaction[] = [
      {
        id: 'inc-1',
        amount: 1000,
        date: currentMonthDate(10),
        type: 'income',
        category: 'Salary',
        fromAccount: null,
        toAccount: 'acc-1',
        description: 'Paycheck',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'exp-1',
        amount: 300,
        date: currentMonthDate(11),
        type: 'expense',
        category: 'Food',
        fromAccount: 'acc-1',
        toAccount: null,
        description: 'Groceries',
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: 'ref-1',
        amount: 100,
        date: currentMonthDate(12),
        type: 'expense',
        entryKind: 'refund',
        category: 'Food',
        fromAccount: null,
        toAccount: 'acc-1',
        description: 'Returned item',
        createdAt: 3,
        updatedAt: 3,
      },
      {
        id: 'adj-1',
        amount: 500,
        date: currentMonthDate(13),
        type: 'income',
        entryKind: 'reconciliation_adjustment',
        category: 'Reconciliation Adjustment',
        fromAccount: null,
        toAccount: 'acc-1',
        description: 'Balance fix',
        createdAt: 4,
        updatedAt: 4,
      },
      {
        id: 'trf-1',
        amount: 200,
        date: currentMonthDate(14),
        type: 'transaction',
        entryKind: 'standard',
        category: 'Transfer',
        fromAccount: 'acc-1',
        toAccount: 'acc-2',
        feeAmount: 15,
        feeCategory: 'Bank Fees',
        description: 'Send money',
        createdAt: 5,
        updatedAt: 5,
      },
    ];
    mockUseTransactionContext.mockReturnValue({
      ...contextValue(txs),
      accounts: [
        { id: 'acc-1', name: 'Cash Wallet', startingBalance: 0, createdAt: 0, updatedAt: 0 },
        { id: 'acc-2', name: 'BPI Savings', startingBalance: 0, createdAt: 0, updatedAt: 0 },
      ],
    });
    render(<TransactionList />);

    expect(screen.getAllByText('Refund').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Adjustment').length).toBeGreaterThan(0);
    expect(screen.getAllByText('+ ₱15.00 fee').length).toBeGreaterThan(0);

    const refundAmounts = screen.getAllByText('+₱100.00');
    expect(refundAmounts.length).toBeGreaterThan(0);
    expect(
      refundAmounts.some((el) => el.className.includes('text-semantic-positive'))
    ).toBe(true);

    const expectedDotClasses: [string, string][] = [
      ['Paycheck', 'bg-[var(--semantic-positive)]'],
      ['Groceries', 'bg-[var(--semantic-danger)]'],
      ['Returned item', 'bg-[var(--semantic-positive)]'],
      ['Balance fix', 'bg-[var(--semantic-warning)]'],
      ['Send money', 'bg-[var(--accent-primary)]'],
    ];

    for (const [description, expectedClass] of expectedDotClasses) {
      const nodes = screen.getAllByText(description);
      expect(nodes.length).toBeGreaterThan(0);
      for (const node of nodes) {
        const dot =
          node.closest('tr')?.querySelector('span.rounded-full') ??
          node.parentElement?.querySelector('span.rounded-full');
        expect(dot?.className).toContain(expectedClass);
      }
    }

    expect(
      screen
        .getAllByText('Income')
        .some((el) => el.nextElementSibling?.textContent === '₱1,000.00')
    ).toBe(true);
    expect(screen.getByText('Expenses').nextElementSibling?.textContent).toBe('₱215.00');
    expect(screen.getByText('Net').nextElementSibling?.textContent).toBe('+₱785.00');
    expect(screen.getByText('Transfers').nextElementSibling?.textContent).toBe('₱200.00');
  });
});


describe('TransactionList accessible desktop table and mobile action menu', () => {
  test('wraps the desktop table in an overflow-x-auto container with sr-only caption and scoped headers', () => {
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(2)));
    render(<TransactionList />);

    const table = screen.getByRole('table');
    expect(table.querySelector('caption')?.textContent).toBe('Transactions list');
    expect(table.parentElement?.className).toContain('overflow-x-auto');
    const headers = within(table).getAllByRole('columnheader');
    expect(headers.length).toBeGreaterThan(0);
    for (const header of headers) {
      expect(header.getAttribute('scope')).toBe('col');
    }
  });

  test('mobile action menu follows menu ARIA, supports arrow/Home/End keys, Escape/Tab focus restore, and outside pointer dismissal', () => {
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(2)));
    render(<TransactionList />);

    const trigger = screen.getAllByRole('button', { name: 'Transaction actions' })[0];
    expect(trigger.getAttribute('type')).toBe('button');
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    const controlsId = trigger.getAttribute('aria-controls');
    expect(controlsId).toBeTruthy();
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const menu = screen.getByRole('menu', { name: 'Transaction actions' });
    expect(menu.getAttribute('id')).toBe(controlsId);
    const editItem = within(menu).getByRole('menuitem', { name: 'Edit' });
    const repeatItem = within(menu).getByRole('menuitem', { name: 'Repeat' });
    const deleteItem = within(menu).getByRole('menuitem', { name: 'Delete' });
    expect(document.activeElement).toBe(editItem);

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(repeatItem);
    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(deleteItem);
    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(editItem);
    fireEvent.keyDown(document, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(deleteItem);
    fireEvent.keyDown(document, { key: 'Home' });
    expect(document.activeElement).toBe(editItem);
    fireEvent.keyDown(document, { key: 'End' });
    expect(document.activeElement).toBe(deleteItem);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  test('row-menu Edit and Delete restore focus to the Transaction actions trigger on Escape/Cancel', () => {
    mockUseTransactionContext.mockReturnValue(contextValue(makeTransactions(1)));
    render(<TransactionList />);

    const trigger = screen.getByRole('button', { name: 'Transaction actions' });
    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Edit' }));
    expect(screen.getByRole('dialog', { name: 'Edit Transaction' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Delete' }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Delete' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test('Delete opens the themed ConfirmDialog with Cancel focused; cancel aborts and confirm deletes', async () => {
    const ctx = contextValue(makeTransactions(1));
    mockUseTransactionContext.mockReturnValue(ctx);
    render(<TransactionList />);

    const openMenu = () => {
      const trigger = screen.getByRole('button', { name: 'Transaction actions' });
      fireEvent.click(trigger);
      fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Delete' }));
    };

    openMenu();
    const alertDialog = screen.getByRole('alertdialog');
    expect(alertDialog.textContent).toContain('Delete Transaction');
    expect(document.activeElement).toBe(screen.getByTestId('confirm-dialog-cancel'));
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(ctx.deleteTransaction).not.toHaveBeenCalled();

    openMenu();
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(ctx.deleteTransaction).toHaveBeenCalledWith('tx-0'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });
});

describe('TransactionList mobile/tablet KPI summary', () => {
  test('renders all four KPI StatCards at every width with responsive grid classes and nowrap values', () => {
    const txs: Transaction[] = [
      {
        id: 'inc-kpi',
        amount: 1234.5,
        date: currentMonthDate(10),
        type: 'income',
        category: 'Salary',
        fromAccount: null,
        toAccount: 'acc-1',
        description: 'Paycheck',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'exp-kpi',
        amount: 500,
        date: currentMonthDate(11),
        type: 'expense',
        category: 'Food',
        fromAccount: 'acc-1',
        toAccount: null,
        description: 'Lunch',
        createdAt: 2,
        updatedAt: 2,
      },
    ];
    mockUseTransactionContext.mockReturnValue(contextValue(txs));
    const { container } = render(<TransactionList />);

    const grid = container.querySelector('div.mb-4.grid.grid-cols-2') as HTMLElement | null;
    expect(grid).toBeTruthy();
    expect(grid?.className).not.toMatch(/\bhidden\b/);
    expect(grid?.className).toContain('grid-cols-2');
    expect(grid?.className).toContain('gap-2.5');
    expect(grid?.className).toContain('lg:grid-cols-4');
    expect(grid?.className).toContain('lg:gap-4');

    const gridScope = within(grid as HTMLElement);
    for (const label of ['Income', 'Expenses', 'Net', 'Transfers']) {
      const cardLabel = gridScope.getByText(label);
      const card = cardLabel.parentElement as HTMLElement;
      expect(card.className).toContain('min-w-0');
      const value = cardLabel.nextElementSibling as HTMLElement;
      expect(value.className).toContain('tabular-money');
      expect(value.className).toContain('whitespace-nowrap');
      expect(value.className).toMatch(/text-sm/);
    }
    expect(gridScope.getByText('Income').nextElementSibling?.textContent).toBe('₱1,234.50');
    expect(gridScope.getByText('Expenses').nextElementSibling?.textContent).toBe('₱500.00');
    expect(gridScope.getByText('Net').nextElementSibling?.textContent).toBe('+₱734.50');
    expect(container.querySelector('.hidden.lg\\:grid')).toBeNull();
  });
});

function QuickAddProbe() {
  const { isOpen, prefill, closeQuickAdd } = useQuickAdd();
  return (
    <div>
      <span data-testid="qa-open-state">{isOpen ? 'open' : 'closed'}</span>
      <pre data-testid="qa-prefill">{JSON.stringify(prefill)}</pre>
      <button type="button" onClick={closeQuickAdd}>close-probe</button>
    </div>
  );
}

describe('TransactionList Repeat and month continuity additions', () => {
  test('Repeat menu/desktop action prefills QuickAdd from a row with today date and no writes; adjustments excluded', () => {
    const txs: Transaction[] = [
      {
        id: 'tx-food',
        amount: 125.5,
        date: currentMonthDate(15),
        type: 'expense',
        category: 'Food',
        categoryId: 'cat-food',
        fromAccount: 'acc-1',
        toAccount: null,
        description: 'Team lunch',
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const ctx = contextValue(txs);
    mockUseTransactionContext.mockReturnValue(ctx);
    render(
      <QuickAddProvider>
        <TransactionList />
        <QuickAddProbe />
      </QuickAddProvider>
    );
    const trigger = screen.getAllByRole('button', { name: 'Transaction actions' })[0];
    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Repeat' }));
    expect(screen.getByTestId('qa-open-state').textContent).toBe('open');
    const prefill = JSON.parse(screen.getByTestId('qa-prefill').textContent as string);
    expect(prefill).toEqual(
      expect.objectContaining({
        type: 'expense',
        category: 'Food',
        fromAccount: 'acc-1',
        toAccount: '',
        amount: '125.5',
        description: 'Team lunch',
        date: getToday(),
      })
    );
    expect(screen.queryByRole('menu')).toBeNull();
    expect(ctx.addTransaction).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'close-probe' }));

    // Desktop Repeat button opens the same prefill
    fireEvent.click(screen.getByRole('button', { name: 'Repeat transaction' }));
    expect(screen.getByTestId('qa-open-state').textContent).toBe('open');
    expect(JSON.parse(screen.getByTestId('qa-prefill').textContent as string).amount).toBe('125.5');
    fireEvent.click(screen.getByRole('button', { name: 'close-probe' }));
    cleanup();

    mockUseTransactionContext.mockReturnValue(
      contextValue([
        {
          ...txs[0],
          id: 'tx-adj',
          entryKind: 'reconciliation_adjustment',
          description: 'Balance fix',
        },
      ])
    );
    render(
      <QuickAddProvider>
        <TransactionList />
        <QuickAddProbe />
      </QuickAddProvider>
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Transaction actions' })[0]);
    expect(within(screen.getByRole('menu')).queryByRole('menuitem', { name: 'Repeat' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Repeat transaction' })).toBeNull();
  });

  test('mobile Ledger exposes month controls without opening Filters and This month resets old months', () => {
    const current = getCurrentMonthYear();
    const ctx = {
      ...contextValue([]),
      monthYear: { year: current.year, month: current.month === 0 ? 11 : current.month - 1 },
    };
    mockUseTransactionContext.mockReturnValue(ctx);
    render(<TransactionList />);
    const controls = screen.getByTestId('ledger-mobile-month-controls');
    expect(within(controls).getByRole('button', { name: 'Previous month' })).toBeTruthy();
    expect(within(controls).getByRole('button', { name: 'Next month' })).toBeTruthy();
    expect(within(controls).getByRole('button', { name: 'All time' })).toBeTruthy();
    fireEvent.click(within(controls).getByRole('button', { name: 'This month' }));
    const params = new URLSearchParams(window.location.search);
    expect(params.get('month')).toBe(
      `${current.year}-${String(current.month + 1).padStart(2, '0')}`
    );
    expect(ctx.setMonthYear).toHaveBeenCalledWith(current);
  });
});
