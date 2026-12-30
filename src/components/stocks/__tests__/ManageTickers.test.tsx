import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ManageTickers } from '@/components/stocks/ManageTickers';
import type { Stock } from '@/types';

const STOCKS: Stock[] = [
  {
    id: 'stock-a',
    ticker: 'BDO',
    name: 'BDO Unibank',
    currentPrice: 150,
    priceUpdatedAt: 1,
    sortOrder: 0,
    type: 'stock',
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'stock-b',
    ticker: 'BPI',
    name: 'Bank of the Philippine Islands',
    currentPrice: null,
    priceUpdatedAt: null,
    sortOrder: 1,
    type: 'stock',
    createdAt: 1,
    updatedAt: 1,
  },
];

describe('ManageTickers', () => {
  beforeEach(() => {
    window.localStorage.setItem(
      'pse_stocks_cache',
      JSON.stringify({ data: [], ts: Date.now() }),
    );
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    document.body.style.overflow = '';
    jest.clearAllMocks();
  });

  test('confirms ticker deletion through ConfirmDialog with Cancel focused first', async () => {
    const onDelete = jest.fn().mockResolvedValue(undefined);
    render(
      <ManageTickers
        stocks={STOCKS}
        onAdd={jest.fn().mockResolvedValue('new')}
        onUpdate={jest.fn().mockResolvedValue(undefined)}
        onDelete={onDelete}
        onMoveTo={jest.fn().mockResolvedValue(undefined)}
      />,
    );

    const deleteButton = screen.getByRole('button', { name: 'Delete BDO' });
    expect(deleteButton.className).toContain('text-[var(--semantic-danger)]');
    fireEvent.click(deleteButton);

    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('Delete Ticker');
    expect(dialog.textContent).toContain(
      'Delete "BDO" and all its transactions and dividends?',
    );
    expect(document.activeElement).toBe(screen.getByTestId('confirm-dialog-cancel'));

    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(deleteButton);
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith('stock-a'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  test('+ Add Ticker opens focused form with valid aria-expanded/controls, returns focus on Cancel/Save, and exposes radio/label touch targets', async () => {
    const onAdd = jest.fn().mockResolvedValue('new');
    render(
      <ManageTickers
        stocks={STOCKS}
        onAdd={onAdd}
        onUpdate={jest.fn().mockResolvedValue(undefined)}
        onDelete={jest.fn().mockResolvedValue(undefined)}
        onMoveTo={jest.fn().mockResolvedValue(undefined)}
      />,
    );

    const addButton = screen.getByRole('button', { name: '+ Add Ticker' }) as HTMLButtonElement;
    expect(addButton.getAttribute('aria-expanded')).toBe('false');
    expect(addButton.getAttribute('aria-controls')).toBeNull();

    fireEvent.click(addButton);
    expect(addButton.getAttribute('aria-expanded')).toBe('true');
    const formId = addButton.getAttribute('aria-controls');
    expect(formId).toBeTruthy();
    expect(document.getElementById(formId!)).toBeTruthy();

    const tickerInput = screen.getByPlaceholderText(
      'Ticker (e.g. BDO)',
    ) as HTMLInputElement;
    expect(document.activeElement).toBe(tickerInput);
    expect(screen.getByLabelText('Ticker')).toBe(tickerInput);
    expect(screen.getByLabelText('Name')).toBeTruthy();

    for (const label of ['Stock', 'Fund']) {
      const radioLabel = screen
        .getAllByText(label, { selector: 'span' })
        .map((el) => el.closest('label'))
        .find((el) => el?.className.includes('min-h-11'));
      expect(radioLabel?.className).toContain('min-h-11');
      expect(radioLabel?.className).toContain('lg:min-h-9');
    }

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByPlaceholderText('Ticker (e.g. BDO)')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(addButton));

    // Expanded disclosure button toggles closed on activation.
    fireEvent.click(addButton);
    expect(screen.getByPlaceholderText('Ticker (e.g. BDO)')).toBeTruthy();
    fireEvent.click(addButton);
    expect(screen.queryByPlaceholderText('Ticker (e.g. BDO)')).toBeNull();
    await waitFor(() => expect(addButton.getAttribute('aria-expanded')).toBe('false'));

    // Save also returns focus to + Add Ticker.
    fireEvent.click(addButton);
    fireEvent.change(screen.getByPlaceholderText('Ticker (e.g. BDO)'), {
      target: { value: 'JFC' },
    });
    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Jollibee' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalled());
    await waitFor(() => expect(document.activeElement).toBe(addButton));
  });

  test('reorders tickers with keyboard Move up/down buttons beside drag handles', () => {
    const onMoveTo = jest.fn().mockResolvedValue(undefined);
    render(
      <ManageTickers
        stocks={STOCKS}
        onAdd={jest.fn().mockResolvedValue('new')}
        onUpdate={jest.fn().mockResolvedValue(undefined)}
        onDelete={jest.fn().mockResolvedValue(undefined)}
        onMoveTo={onMoveTo}
      />,
    );

    const bdoUp = screen.getByRole('button', { name: 'Move BDO up' }) as HTMLButtonElement;
    const bdoDown = screen.getByRole('button', { name: 'Move BDO down' }) as HTMLButtonElement;
    const bpiUp = screen.getByRole('button', { name: 'Move BPI up' }) as HTMLButtonElement;
    const bpiDown = screen.getByRole('button', { name: 'Move BPI down' }) as HTMLButtonElement;

    expect(bdoUp.disabled).toBe(true);
    expect(bpiDown.disabled).toBe(true);
    expect(bdoDown.disabled).toBe(false);
    expect(bpiUp.disabled).toBe(false);
    expect(bdoDown.getAttribute('type')).toBe('button');
    expect(bdoDown.className).toContain('h-11 w-11');
    expect(bdoDown.className).toContain('focus-visible:ring-2');

    fireEvent.click(bdoDown);
    expect(onMoveTo).toHaveBeenCalledWith('stock-a', 1);
    fireEvent.click(bpiUp);
    expect(onMoveTo).toHaveBeenCalledWith('stock-b', 0);

    expect(screen.getByText('₱150.00').className).toContain('tabular-money');
  });
});

describe('ManageTickers lazy offline ticker catalog', () => {
  const originalFetch = global.fetch;
  const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalOnLine) {
      Object.defineProperty(window.navigator, 'onLine', originalOnLine);
    } else {
      Object.defineProperty(window.navigator, 'onLine', {
        configurable: true,
        value: true,
      });
    }
    cleanup();
    window.localStorage.clear();
    jest.clearAllMocks();
  });

  function renderTickers() {
    return render(
      <ManageTickers
        stocks={STOCKS}
        onAdd={jest.fn().mockResolvedValue('new')}
        onUpdate={jest.fn().mockResolvedValue(undefined)}
        onDelete={jest.fn().mockResolvedValue(undefined)}
        onMoveTo={jest.fn().mockResolvedValue(undefined)}
      />,
    );
  }

  test('makes zero fetch requests on mount and stays offline when navigator.onLine is false', () => {
    window.localStorage.clear();
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: false,
    });

    renderTickers();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '+ Add Ticker' }));
    const tickerInput = screen.getByPlaceholderText('Ticker (e.g. BDO)');
    fireEvent.focus(tickerInput);
    fireEvent.change(tickerInput, { target: { value: 'BDO' } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect((tickerInput as HTMLInputElement).value).toBe('BDO');
  });

  test('lazy-fetches once when Add mode opens and focuses the Stock ticker input online', async () => {
    window.localStorage.clear();
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        stock: [
          { symbol: 'BDO', name: 'BDO Unibank' },
          { symbol: 'BPI', name: 'Bank of the Philippine Islands' },
        ],
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const view = renderTickers();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '+ Add Ticker' }));
    const tickerInput = screen.getByPlaceholderText('Ticker (e.g. BDO)');
    expect(document.activeElement).toBe(tickerInput);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://phisix-api3.appspot.com/stocks.json',
      expect.objectContaining({ signal: expect.anything() }),
    );

    fireEvent.focus(tickerInput);
    fireEvent.change(tickerInput, { target: { value: 'b' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(screen.getByText('BDO')).toBeTruthy();
    });

    view.unmount();
  });


  test('cancelling Add mode mid-fetch resets the attempt so reopening retries the catalog', async () => {
    window.localStorage.clear();
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    const signals: AbortSignal[] = [];
    let resolveSecond: (value: unknown) => void = () => {};
    const fetchMock = jest.fn().mockImplementation((_url: string, init?: RequestInit) => {
      signals.push(init?.signal as AbortSignal);
      if (signals.length === 1) return new Promise(() => {});
      return new Promise((resolve) => {
        resolveSecond = resolve;
      });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    renderTickers();
    fireEvent.click(screen.getByRole('button', { name: '+ Add Ticker' }));
    fireEvent.focus(screen.getByPlaceholderText('Ticker (e.g. BDO)'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(signals[0].aborted).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(signals[0].aborted).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '+ Add Ticker' }));
    const tickerInput = screen.getByPlaceholderText('Ticker (e.g. BDO)');
    fireEvent.focus(tickerInput);
    fireEvent.change(tickerInput, { target: { value: 'b' } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(signals[1].aborted).toBe(false);

    resolveSecond({
      ok: true,
      json: async () => ({
        stock: [{ symbol: 'BDO', name: 'BDO Unibank' }],
      }),
    });
    await waitFor(() => expect(screen.getByText('BDO')).toBeTruthy());
  });

  test('aborts the lazy catalog fetch when Add mode closes or on unmount', () => {
    window.localStorage.clear();
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    const captured: { signal: AbortSignal | null } = { signal: null };
    const currentSignal = () => captured.signal;
    const fetchMock = jest.fn().mockImplementation((_url: string, init?: RequestInit) => {
      captured.signal = init?.signal ?? null;
      return new Promise(() => {});
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const first = renderTickers();
    fireEvent.click(screen.getByRole('button', { name: '+ Add Ticker' }));
    fireEvent.focus(screen.getByPlaceholderText('Ticker (e.g. BDO)'));
    expect(currentSignal()).not.toBeNull();
    expect(currentSignal()?.aborted).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(currentSignal()?.aborted).toBe(true);
    first.unmount();

    captured.signal = null;
    const second = renderTickers();
    fireEvent.click(screen.getByRole('button', { name: '+ Add Ticker' }));
    fireEvent.focus(screen.getByPlaceholderText('Ticker (e.g. BDO)'));
    expect(currentSignal()).not.toBeNull();
    expect(currentSignal()?.aborted).toBe(false);
    second.unmount();
    expect(currentSignal()?.aborted).toBe(true);
  });
});

describe('ManageTickers hideAmounts', () => {
  test('masks displayed prices while keeping edit controls usable', () => {
    const { container } = render(
      <ManageTickers
        stocks={STOCKS}
        hideAmounts
        onAdd={jest.fn().mockResolvedValue('new')}
        onUpdate={jest.fn().mockResolvedValue(undefined)}
        onDelete={jest.fn().mockResolvedValue(undefined)}
        onMoveTo={jest.fn().mockResolvedValue(undefined)}
      />,
    );
    expect(container.textContent).not.toContain('₱');
    expect(screen.getAllByText('****').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    expect((screen.getByDisplayValue('BDO') as HTMLInputElement).value).toBe('BDO');
  });
});
