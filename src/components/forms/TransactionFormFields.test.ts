import {
  validateTransactionForm,
  validateTransactionFormWithField,
  type FormState,
} from './TransactionFormFields';

function baseForm(overrides: Partial<FormState> = {}): FormState {
  return {
    amount: '10',
    date: '2026-12-31',
    type: 'expense',
    category: 'Food',
    fromAccount: 'acc-cash',
    toAccount: '',
    description: '',
    entryKind: 'standard',
    feeAmount: '',
    feeCategory: 'Bank Fees',
    feeEnabled: 'false',
    ...overrides,
  };
}

describe('validateTransactionFormWithField', () => {
  test('maps every validation message to its field without changing copy', () => {
    expect(validateTransactionFormWithField(baseForm({ amount: '' }))).toEqual({
      message: 'Please enter a valid positive amount.',
      field: 'amount',
    });
    expect(validateTransactionFormWithField(baseForm({ amount: '0' }))).toEqual({
      message: 'Please enter a valid positive amount.',
      field: 'amount',
    });
    expect(validateTransactionFormWithField(baseForm({ date: '' }))).toEqual({
      message: 'Please select a date.',
      field: 'date',
    });
    expect(validateTransactionFormWithField(baseForm({ category: '' }))).toEqual({
      message: 'Please select a category.',
      field: 'category',
    });
    expect(validateTransactionFormWithField(baseForm({ fromAccount: '' }))).toEqual({
      message: 'Please select a source account (From Account).',
      field: 'fromAccount',
    });
    expect(
      validateTransactionFormWithField(
        baseForm({ type: 'income', category: 'Salary', toAccount: '' }),
      ),
    ).toEqual({
      message: 'Please select a destination account (To Account).',
      field: 'toAccount',
    });
    expect(
      validateTransactionFormWithField(
        baseForm({ type: 'expense', entryKind: 'refund', fromAccount: '', toAccount: '' }),
      ),
    ).toEqual({
      message: 'Please select a refund destination account (Refund To Account).',
      field: 'refundToAccount',
    });
    expect(
      validateTransactionFormWithField(
        baseForm({
          type: 'transaction',
          category: 'Transfer',
          fromAccount: '',
          toAccount: '',
        }),
      ),
    ).toEqual({
      message: 'Please select both From Account and To Account.',
      field: 'bothAccounts',
    });
    expect(
      validateTransactionFormWithField(
        baseForm({
          type: 'transaction',
          category: 'Transfer',
          fromAccount: 'acc-cash',
          toAccount: 'acc-cash',
        }),
      ),
    ).toEqual({
      message: 'From Account and To Account must be different.',
      field: 'sameAccount',
    });
    expect(
      validateTransactionFormWithField(
        baseForm({
          type: 'transaction',
          category: 'Transfer',
          fromAccount: 'acc-cash',
          toAccount: 'acc-bpi',
          feeEnabled: 'true',
          feeAmount: '',
        }),
      ),
    ).toEqual({
      message: 'Please enter a valid fee amount (0 or greater).',
      field: 'feeAmount',
    });
  });

  test('returns null for valid standard forms and reconciliation adjustments', () => {
    expect(validateTransactionFormWithField(baseForm())).toBeNull();
    expect(
      validateTransactionFormWithField(
        baseForm({
          type: 'transaction',
          category: 'Transfer',
          fromAccount: 'acc-cash',
          toAccount: 'acc-bpi',
          feeEnabled: 'true',
          feeAmount: '0',
        }),
      ),
    ).toBeNull();
    expect(
      validateTransactionFormWithField(
        baseForm({
          type: 'expense',
          entryKind: 'reconciliation_adjustment',
          fromAccount: '',
        }),
      ),
    ).toBeNull();
  });

  test('validateTransactionForm keeps the string API/messages for existing callers', () => {
    expect(validateTransactionForm(baseForm())).toBeNull();
    expect(validateTransactionForm(baseForm({ amount: '' }))).toBe(
      'Please enter a valid positive amount.',
    );
    expect(
      validateTransactionForm(
        baseForm({
          type: 'transaction',
          category: 'Transfer',
          fromAccount: 'acc-cash',
          toAccount: 'acc-cash',
        }),
      ),
    ).toBe('From Account and To Account must be different.');
  });
});
