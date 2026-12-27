import { inferCategoryType, parseCsv, checkStorageQuota, type CsvRow } from './csv-import';

describe('inferCategoryType', () => {
  const mockRow = (
    category: string,
    fromAccount: string,
    toAccount: string,
    type: string,
  ): CsvRow => ({
    date: '2023-01-01',
    amount: 100,
    description: 'test',
    type,
    category,
    fromAccount,
    toAccount,
    rowNum: 1,
  });

  it('should return "transaction" when Type column is Transfer (named categories)', () => {
    const rows = [mockRow('Savings Transfer', 'A', 'B', 'Transfer')];
    expect(inferCategoryType(rows)).toBe('transaction');
  });

  it('should return "transaction" when Type column is Transfer (Cash In)', () => {
    const rows = [mockRow('Cash In', 'A', 'B', 'Transfer')];
    expect(inferCategoryType(rows)).toBe('transaction');
  });

  it('should return "transaction" when Type column is Transfer (Cash Out)', () => {
    const rows = [mockRow('Cash Out', 'A', 'B', 'Transfer')];
    expect(inferCategoryType(rows)).toBe('transaction');
  });

  it('should return "transaction" for all rows with Type=Transfer', () => {
    const rows = [
      mockRow('Transfer', 'A', 'B', 'Transfer'),
      mockRow('Withdrawal', 'C', 'D', 'Transfer'),
    ];
    expect(inferCategoryType(rows)).toBe('transaction');
  });

  it('should return "income" for all rows with Type=Income', () => {
    const rows = [
      mockRow('Salary', '', 'A', 'Income'),
      mockRow('Interest', '', 'B', 'Income'),
    ];
    expect(inferCategoryType(rows)).toBe('income');
  });

  it('should return "expense" for all rows with Type=Expense', () => {
    const rows = [
      mockRow('Food', 'A', '', 'Expense'),
      mockRow('Groceries', 'B', '', 'Expense'),
    ];
    expect(inferCategoryType(rows)).toBe('expense');
  });

  it('should fallback to account-pattern heuristic for mixed Type values', () => {
    const rows = [
      mockRow('Adjustments', '', 'A', 'Income'),   // income pattern
      mockRow('Adjustments', 'B', '', 'Expense'),    // expense pattern
    ];
    expect(inferCategoryType(rows)).toBe('expense');
  });

  it('should fallback: income wins when mixed Income + Transfer rows', () => {
    const rows = [
      mockRow('Mixed', '', 'A', 'Income'),        // income pattern
      mockRow('Mixed', 'B', 'C', 'Transfer'),     // transfer pattern
    ];
    expect(inferCategoryType(rows)).toBe('income');
  });

  it('should fallback: expense wins when mixed Expense + Transfer rows', () => {
    const rows = [
      mockRow('Mixed', 'A', '', 'Expense'),       // expense pattern
      mockRow('Mixed', 'B', 'C', 'Transfer'),     // transfer pattern
    ];
    expect(inferCategoryType(rows)).toBe('expense');
  });

  it('should return "expense" for an empty array', () => {
    const rows: CsvRow[] = [];
    expect(inferCategoryType(rows)).toBe('expense');
  });

  it('should return "transaction" for a single row with Type=Transfer', () => {
    const rows = [mockRow('Transfer', 'A', 'B', 'Transfer')];
    expect(inferCategoryType(rows)).toBe('transaction');
  });
});

describe('parseCsv', () => {
  it('should error when From Account and To Account are the same', () => {
    const csv = [
      'Date,Amount,Description,Type,Category,From Account,To Account',
      '1/5/2026,₱100.00,Test,Transfer,Transfer,Cash,Cash',
    ].join('\n');
    const result = parseCsv(csv);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain('Transfer must use different From and To accounts');
    expect(result.transactions).toHaveLength(0);
  });

  it('should pass when From Account and To Account differ', () => {
    const csv = [
      'Date,Amount,Description,Type,Category,From Account,To Account',
      '1/5/2026,₱100.00,Test,Transfer,Transfer,Cash,GoTyme',
    ].join('\n');
    const result = parseCsv(csv);
    expect(result.errors).toHaveLength(0);
    expect(result.transactions).toHaveLength(1);
  });

  it('should be case-insensitive for account-equal check', () => {
    const csv = [
      'Date,Amount,Description,Type,Category,From Account,To Account',
      '1/5/2026,₱100.00,Test,Transfer,Transfer,cash,Cash',
    ].join('\n');
    const result = parseCsv(csv);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain('Transfer must use different From and To accounts');
  });

  it('should not truncate a 2,200-row CSV import', () => {
    const rows = ['Date,Amount,Description,Type,Category,From Account,To Account'];
    for (let i = 0; i < 2200; i++) {
      const month = (i % 12) + 1;
      const day = (i % 28) + 1;
      rows.push(`${month}/${day}/2026,₱10.00,Item ${i},Expense,Food,Cash,`);
    }
    const result = parseCsv(rows.join('\n'));
    expect(result.errors).toHaveLength(0);
    expect(result.summary.truncated).toBe(false);
    expect(result.summary.totalRows).toBe(2200);
    expect(result.transactions).toHaveLength(2200);
  });

  it('should preserve the first mid-year Carry over per account while skipping subsequent monthly carry-overs', () => {
    const csv = [
      'Date,Amount,Description,Type,Category,From Account,To Account',
      // January carry-over for Cash
      '1/1/2026,₱500.00,Opening,Income,Carry over,,Cash',
      '1/5/2026,₱100.00,Lunch,Expense,Food,Cash,',
      // February carry-over for Cash (should be skipped; January 500 stays)
      '2/1/2026,₱400.00,Feb Opening,Income,Carry over,,Cash',
      // Mid-year account (GoTyme) first appears with a June carry-over (should be preserved!)
      '6/1/2026,₱12500.50,GoTyme Opening,Income,Carry over,,GoTyme',
      '6/10/2026,₱500.00,Groceries,Expense,Food,GoTyme,',
      // July carry-over for GoTyme (should be skipped; June 12500.50 stays)
      '7/1/2026,₱12000.50,Jul Opening,Income,Carry over,,GoTyme',
      // Subsequent carry-over for Cash (should also be skipped)
      '7/1/2026,₱999.00,Jul Cash,Income,Carry over,,Cash',
    ].join('\n');

    const result = parseCsv(csv);
    expect(result.errors).toHaveLength(0);
    expect(result.summary.carryOverCount).toBe(5);
    expect(result.transactions).toHaveLength(2);
    expect(result.accounts).toHaveLength(2);

    const cash = result.accounts.find((a) => a.name === 'Cash');
    const gotyme = result.accounts.find((a) => a.name === 'GoTyme');
    expect(cash?.startingBalance).toBe(500);
    expect(gotyme?.startingBalance).toBe(12500.5);
    expect(cash).toMatchObject({
      accountClass: 'asset',
      accountType: 'other',
      includeInSpendableTotal: true,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
      archived: false,
    });
    expect(result.accounts.every((account) => account.archived === false)).toBe(true);
  });

  it('should not double-count a mid-year account funded by transfers before its first Carry over row', () => {
    const csv = [
      'Date,Amount,Description,Type,Category,From Account,To Account',
      '2026-01-01,10000,Opening,Transfer,Carry over,GoTyme,',
      '2026-02-14,2095,Fund bucket,Transfer,Bank transfer,GoTyme,For Doggos',
      '2026-02-27,2095,Fund bucket 2,Transfer,Bank transfer,GoTyme,For Doggos',
      // March 1 Carry over reflects Feb funding (4190) — must NOT become startingBalance!
      '2026-03-01,4190,Carry over,Transfer,Carry over,For Doggos,',
    ].join('\n');

    const result = parseCsv(csv);
    expect(result.errors).toHaveLength(0);
    const gotyme = result.accounts.find((a) => a.name === 'GoTyme');
    const doggos = result.accounts.find((a) => a.name === 'For Doggos');
    expect(gotyme?.startingBalance).toBe(10000);
    expect(doggos?.startingBalance).toBe(0);
  });

  it('should support ISO YYYY-MM-DD dates, signed Carry over balances, and centavo quantization', () => {
    const csv = [
      'Date,Amount,Description,Type,Category,From Account,To Account',
      '2026-01-01,-1062.75,CC opening owed,Transfer,Carry over,BPI Credit Card,',
      '2026-01-01,0,Zero opening,Transfer,Carry over,GoTyme,',
      '2026-01-05,1248.497333,Split transfer,Transfer,Bank transfer,GoTyme,BPI Credit Card',
      '2026-01-06,-50,Invalid negative expense,Expense,Food,GoTyme,',
      '2026-01-07,0.004,Sub-half-cent expense,Expense,Food,GoTyme,',
    ].join('\n');

    const result = parseCsv(csv);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0].message).toContain('Invalid amount: "-50"');
    expect(result.errors[1].message).toContain('Invalid amount: "0.004"');
    const cc = result.accounts.find((a) => a.name === 'BPI Credit Card');
    expect(cc?.startingBalance).toBe(-1062.75);
    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0].date).toBe('2026-01-05');
    expect(result.transactions[0].amount).toBe(1248.5);
  });
});

describe('checkStorageQuota', () => {
  const originalStorage = navigator.storage;

  afterEach(() => {
    Object.defineProperty(navigator, 'storage', { value: originalStorage, configurable: true });
  });

  it('should return null when storage is available and usage is low', async () => {
    Object.defineProperty(navigator, 'storage', {
      value: {
        estimate: jest.fn().mockResolvedValue({ usage: 1_000_000, quota: 100_000_000 }),
      },
      configurable: true,
    });
    const warning = await checkStorageQuota(100);
    expect(warning).toBeNull();
  });

  it('should return warning when projected usage exceeds 80%', async () => {
    Object.defineProperty(navigator, 'storage', {
      value: {
        estimate: jest.fn().mockResolvedValue({ usage: 79_000_000, quota: 100_000_000 }),
      },
      configurable: true,
    });
    // 5000 records × 500 bytes = 2.5MB → 79MB + 2.5MB = 81.5% > 80%
    const warning = await checkStorageQuota(5000);
    expect(warning).toContain('nearly full');
  });

  it('should return null when navigator.storage is undefined', async () => {
    Object.defineProperty(navigator, 'storage', {
      value: undefined,
      configurable: true,
    });
    const warning = await checkStorageQuota(100);
    expect(warning).toBeNull();
  });

  it('should return null when estimate throws', async () => {
    Object.defineProperty(navigator, 'storage', {
      value: {
        estimate: jest.fn().mockRejectedValue(new Error('not supported')),
      },
      configurable: true,
    });
    const warning = await checkStorageQuota(100);
    expect(warning).toBeNull();
  });
});
