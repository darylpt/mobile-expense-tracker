import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { maskCsvErrorMessage, CsvImportPreview } from './CsvImportPreview';
import type { ParsedCsv } from '@/lib/csv-import';

afterEach(() => {
  cleanup();
});

describe('maskCsvErrorMessage', () => {
  test('masks only quoted amount payloads and preserves structural diagnostics', () => {
    expect(maskCsvErrorMessage('Invalid amount: "₱1489.00"', true)).toBe(
      'Invalid amount: "****"'
    );
    expect(maskCsvErrorMessage('Invalid amount: "₱1489.00"', true)).not.toContain('₱');
    expect(maskCsvErrorMessage('Invalid amount: "₱1489.00"', false)).toBe(
      'Invalid amount: "₱1489.00"'
    );

    const columns = maskCsvErrorMessage(
      'Expected 7 columns, got 3: "a,₱1,489.00,b"',
      true
    );
    expect(columns).toBe('Expected 7 columns, got 3: "a,****,b"');
    expect(columns).toContain('Expected 7 columns, got 3');
    expect(columns).not.toContain('1,489');

    expect(
      maskCsvErrorMessage(
        'Expected 7 columns, got 3: "1/6/2026,₱250.00,Too few"',
        true
      )
    ).toBe('Expected 7 columns, got 3: "1/6/2026,****,Too few"');
    expect(
      maskCsvErrorMessage(
        'Expected 7 columns, got 3: "2026-01-15,₱250.00,Too few"',
        true
      )
    ).toBe('Expected 7 columns, got 3: "2026-01-15,****,Too few"');

    expect(maskCsvErrorMessage('Invalid date: "13/45/2026"', true)).toBe(
      'Invalid date: "13/45/2026"'
    );
    expect(maskCsvErrorMessage('Missing category', true)).toBe('Missing category');
    expect(
      maskCsvErrorMessage('Both From Account and To Account are empty', true)
    ).toBe('Both From Account and To Account are empty');
    expect(
      maskCsvErrorMessage(
        'Expected 7 columns, got 3: "a,₱1,489.00,b"',
        false
      )
    ).toBe('Expected 7 columns, got 3: "a,₱1,489.00,b"');
  });
});

describe('CsvImportPreview account name resolution', () => {
  const parsed: ParsedCsv = {
    accounts: [
      {
        id: 'uuid-account-a',
        name: 'GoTyme',
        startingBalance: 0,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'uuid-account-b',
        name: 'Cash Wallet',
        startingBalance: 0,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    categories: [
      { id: 'cat-food', name: 'Food', type: 'expense', createdAt: 1, updatedAt: 1 },
    ],
    transactions: [
      {
        id: 't1',
        date: '2026-04-02',
        amount: 250,
        type: 'transaction',
        category: 'Food',
        fromAccount: 'uuid-account-a',
        toAccount: 'uuid-account-b',
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    errors: [
      { row: 2, message: 'Expected 7 columns, got 3: "a,₱1,489.00,b"' },
      { row: 3, message: 'Invalid date: "13/45/2026"' },
    ],
    summary: {
      totalRows: 3,
      validRows: 1,
      errorRows: 2,
      accountCount: 2,
      categoryCount: 1,
      incomeCount: 0,
      expenseCount: 0,
      transferCount: 1,
      carryOverCount: 0,
      totalAmount: 250,
      truncated: false,
    },
  };

  test('shows resolved account names, never internal UUIDs, and keeps error diagnostics readable', () => {
    const { container } = render(
      <CsvImportPreview
        parsed={parsed}
        onImport={jest.fn()}
        onCancel={jest.fn()}
        isImporting={false}
        hideAmounts
      />
    );
    const text = container.textContent ?? '';
    expect(text).toContain('GoTyme → Cash Wallet');
    expect(text).not.toContain('uuid-account-a');
    expect(text).not.toContain('uuid-account-b');
    expect(text).toContain('Expected 7 columns, got 3: "a,****,b"');
    expect(text).toContain('Invalid date: "13/45/2026"');
  });
});
