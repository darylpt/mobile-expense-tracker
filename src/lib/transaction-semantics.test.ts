// ============================================================
// transaction-semantics.test.ts — Pure Phase 3 ledger semantics
// ============================================================

import {
  buildReconciliationAdjustmentDraft,
  getTransactionEntryKind,
  getTransferFeeAmount,
  getTransferFeeCategory,
  isReconciliationAdjustment,
  isRefundTransaction,
  normalizeTransactionSemantics,
  resolveCategoryDisplayName,
  validateTransactionSemantics,
} from './transaction-semantics';
import {
  DEFAULT_TRANSFER_FEE_CATEGORY,
  RECONCILIATION_ADJUSTMENT_CATEGORY,
} from './constants';
import type { Category, Transaction } from '@/types';

function base(
  overrides: Partial<Transaction> & Pick<Transaction, 'type' | 'amount'>
): Transaction {
  return {
    id: 'tx-1',
    date: '2026-12-01',
    category: 'Food',
    fromAccount: null,
    toAccount: null,
    description: '',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('entry kind helpers', () => {
  it('defaults omitted or invalid entryKind to standard', () => {
    expect(getTransactionEntryKind({})).toBe('standard');
    expect(getTransactionEntryKind({ entryKind: undefined })).toBe('standard');
    expect(
      getTransactionEntryKind({ entryKind: 'bogus' as Transaction['entryKind'] })
    ).toBe('standard');
    expect(getTransactionEntryKind({ entryKind: 'refund' })).toBe('refund');
    expect(
      getTransactionEntryKind({ entryKind: 'reconciliation_adjustment' })
    ).toBe('reconciliation_adjustment');
  });

  it('detects refunds only for expense transactions with refund entryKind', () => {
    expect(isRefundTransaction({ type: 'expense', entryKind: 'refund' })).toBe(true);
    expect(isRefundTransaction({ type: 'income', entryKind: 'refund' })).toBe(false);
    expect(isRefundTransaction({ type: 'expense', entryKind: 'standard' })).toBe(false);
    expect(isRefundTransaction({ type: 'expense' })).toBe(false);
  });

  it('detects reconciliation adjustments', () => {
    expect(
      isReconciliationAdjustment({ entryKind: 'reconciliation_adjustment' })
    ).toBe(true);
    expect(isReconciliationAdjustment({ entryKind: 'standard' })).toBe(false);
    expect(isReconciliationAdjustment({})).toBe(false);
  });
});

describe('getTransferFeeAmount / getTransferFeeCategory', () => {
  it('returns centavo-quantized fee only on standard transfers', () => {
    expect(
      getTransferFeeAmount({
        type: 'transaction',
        entryKind: 'standard',
        feeAmount: 15.005,
      })
    ).toBe(15.01);
    expect(
      getTransferFeeAmount({
        type: 'transaction',
        entryKind: undefined,
        feeAmount: 25,
      })
    ).toBe(25);
    expect(
      getTransferFeeAmount({
        type: 'transaction',
        entryKind: 'refund',
        feeAmount: 25,
      })
    ).toBe(0);
    expect(
      getTransferFeeAmount({
        type: 'transaction',
        entryKind: 'reconciliation_adjustment',
        feeAmount: 25,
      })
    ).toBe(0);
    expect(
      getTransferFeeAmount({ type: 'expense', feeAmount: 25 })
    ).toBe(0);
    expect(
      getTransferFeeAmount({ type: 'income', feeAmount: 25 })
    ).toBe(0);
    expect(
      getTransferFeeAmount({
        type: 'transaction',
        entryKind: 'standard',
        feeAmount: 0,
      })
    ).toBe(0);
    expect(
      getTransferFeeAmount({
        type: 'transaction',
        entryKind: 'standard',
        feeAmount: -5,
      })
    ).toBe(0);
    expect(
      getTransferFeeAmount({
        type: 'transaction',
        entryKind: 'standard',
        feeAmount: Number.NaN,
      })
    ).toBe(0);
    expect(
      getTransferFeeAmount({
        type: 'transaction',
        entryKind: 'standard',
        feeAmount: Number.POSITIVE_INFINITY,
      })
    ).toBe(0);
    expect(
      getTransferFeeAmount({
        type: 'transaction',
        entryKind: 'standard',
        feeAmount: 0.001,
      })
    ).toBe(0);
  });

  it('returns trimmed fee category or the default', () => {
    expect(getTransferFeeCategory({ feeCategory: '  Bank Fees  ' })).toBe(
      'Bank Fees'
    );
    expect(getTransferFeeCategory({ feeCategory: null })).toBe(
      DEFAULT_TRANSFER_FEE_CATEGORY
    );
    expect(getTransferFeeCategory({ feeCategory: '   ' })).toBe(
      DEFAULT_TRANSFER_FEE_CATEGORY
    );
    expect(getTransferFeeCategory({})).toBe(DEFAULT_TRANSFER_FEE_CATEGORY);
  });
});

describe('normalizeTransactionSemantics', () => {
  it('fills defaults for legacy records', () => {
    expect(normalizeTransactionSemantics(base({ type: 'expense', amount: 10 }))).toMatchObject({
      entryKind: 'standard',
      feeAmount: 0,
      feeCategory: null,
      categoryId: null,
      feeCategoryId: null,
    });
  });

  it('keeps a valid fee and resolves/trims fee category on standard transfers', () => {
    const record = base({
      type: 'transaction',
      entryKind: 'standard',
      amount: 100,
      fromAccount: 'a1',
      toAccount: 'a2',
      feeAmount: 15.5,
      feeCategory: '  Bank Fees ',
      categoryId: 'cat-1',
      feeCategoryId: 'cat-fee',
    });
    expect(normalizeTransactionSemantics(record)).toMatchObject({
      entryKind: 'standard',
      feeAmount: 15.5,
      feeCategory: 'Bank Fees',
      categoryId: 'cat-1',
      feeCategoryId: 'cat-fee',
    });
  });

  it('clears fee metadata when the record is not a positive-fee standard transfer', () => {
    expect(
      normalizeTransactionSemantics(
        base({
          type: 'transaction',
          amount: 100,
          fromAccount: 'a1',
          toAccount: 'a2',
          feeAmount: 0,
          feeCategory: 'Bank Fees',
          feeCategoryId: 'cat-fee',
        })
      )
    ).toMatchObject({
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
    });

    expect(
      normalizeTransactionSemantics(
        base({
          type: 'expense',
          entryKind: 'refund',
          amount: 100,
          toAccount: 'a1',
          feeAmount: 5,
          feeCategory: 'Bank Fees',
        })
      )
    ).toMatchObject({
      entryKind: 'refund',
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
    });
  });

  it('defaults feeCategory when a positive fee omits the label', () => {
    expect(
      normalizeTransactionSemantics(
        base({
          type: 'transaction',
          amount: 100,
          fromAccount: 'a1',
          toAccount: 'a2',
          feeAmount: 5,
        })
      ).feeCategory
    ).toBe(DEFAULT_TRANSFER_FEE_CATEGORY);
  });
});

describe('validateTransactionSemantics', () => {
  const valid = (
    overrides: Partial<Parameters<typeof validateTransactionSemantics>[0]>
  ): Parameters<typeof validateTransactionSemantics>[0] => ({
    type: 'expense',
    amount: 100,
    fromAccount: 'a1',
    toAccount: null,
    entryKind: 'standard',
    feeAmount: 0,
    feeCategory: null,
    ...overrides,
  });

  it('enforces a positive finite amount', () => {
    expect(validateTransactionSemantics(valid({ amount: 0 }))).toContain('amount');
    expect(validateTransactionSemantics(valid({ amount: -1 }))).toContain('amount');
    expect(validateTransactionSemantics(valid({ amount: Number.NaN }))).toContain('amount');
    expect(validateTransactionSemantics(valid({ amount: Number.POSITIVE_INFINITY }))).toContain('amount');
    expect(validateTransactionSemantics(valid({ amount: 0.01 }))).toBeNull();
  });

  it('validates standard income, expense, and transfer rows', () => {
    expect(
      validateTransactionSemantics(
        valid({ type: 'income', fromAccount: null, toAccount: 'a1' })
      )
    ).toBeNull();
    expect(
      validateTransactionSemantics(
        valid({ type: 'income', fromAccount: 'a1', toAccount: 'a2' })
      )
    ).toMatch(/source account/i);
    expect(
      validateTransactionSemantics(
        valid({ type: 'income', fromAccount: null, toAccount: 'a1', feeAmount: 1 })
      )
    ).toMatch(/fee/i);
    expect(
      validateTransactionSemantics(valid({ type: 'expense', fromAccount: null }))
    ).toMatch(/source account/i);
    expect(
      validateTransactionSemantics(valid({ type: 'expense', feeAmount: 1 }))
    ).toMatch(/fee/i);
    expect(
      validateTransactionSemantics(
        valid({ type: 'transaction', fromAccount: 'a1', toAccount: 'a2', feeAmount: 12.5 })
      )
    ).toBeNull();
    expect(
      validateTransactionSemantics(
        valid({ type: 'transaction', fromAccount: 'a1', toAccount: 'a1' })
      )
    ).toMatch(/differ/i);
    expect(
      validateTransactionSemantics(
        valid({ type: 'transaction', fromAccount: 'a1', toAccount: 'a2', feeAmount: -1 })
      )
    ).toMatch(/fee/i);
    expect(
      validateTransactionSemantics(
        valid({ type: 'transaction', fromAccount: 'a1', toAccount: 'a2', feeAmount: Number.NaN })
      )
    ).toMatch(/fee/i);
  });

  it('validates refund rows', () => {
    expect(
      validateTransactionSemantics(
        valid({
          type: 'expense',
          entryKind: 'refund',
          fromAccount: null,
          toAccount: 'a1',
        })
      )
    ).toBeNull();
    expect(
      validateTransactionSemantics(
        valid({ type: 'income', entryKind: 'refund', fromAccount: null, toAccount: 'a1' })
      )
    ).toMatch(/expense/i);
    expect(
      validateTransactionSemantics(
        valid({ type: 'expense', entryKind: 'refund', fromAccount: 'a2', toAccount: 'a1' })
      )
    ).toMatch(/source account/i);
    expect(
      validateTransactionSemantics(
        valid({ type: 'expense', entryKind: 'refund', fromAccount: null, toAccount: null })
      )
    ).toMatch(/destination account/i);
    expect(
      validateTransactionSemantics(
        valid({
          type: 'expense',
          entryKind: 'refund',
          fromAccount: null,
          toAccount: 'a1',
          feeAmount: 1,
        })
      )
    ).toMatch(/fee/i);
  });

  it('validates reconciliation adjustment rows', () => {
    expect(
      validateTransactionSemantics(
        valid({
          type: 'income',
          entryKind: 'reconciliation_adjustment',
          fromAccount: null,
          toAccount: 'a1',
        })
      )
    ).toBeNull();
    expect(
      validateTransactionSemantics(
        valid({
          type: 'expense',
          entryKind: 'reconciliation_adjustment',
          fromAccount: 'a1',
          toAccount: null,
        })
      )
    ).toBeNull();
    expect(
      validateTransactionSemantics(
        valid({
          type: 'expense',
          entryKind: 'reconciliation_adjustment',
          fromAccount: 'a1',
          toAccount: 'a2',
        })
      )
    ).toMatch(/adjustments/i);
    expect(
      validateTransactionSemantics(
        valid({
          type: 'transaction',
          entryKind: 'reconciliation_adjustment',
          fromAccount: 'a1',
          toAccount: 'a2',
        })
      )
    ).toMatch(/adjustments/i);
    expect(
      validateTransactionSemantics(
        valid({
          type: 'income',
          entryKind: 'reconciliation_adjustment',
          fromAccount: null,
          toAccount: 'a1',
          feeAmount: 5,
        })
      )
    ).toMatch(/fee/i);
  });

  it('rejects unknown entry kinds when explicitly provided', () => {
    expect(
      validateTransactionSemantics(
        valid({ entryKind: 'unknown' as Transaction['entryKind'] })
      )
    ).toMatch(/entry kind/i);
  });
});

describe('buildReconciliationAdjustmentDraft', () => {
  it('builds a surplus income adjustment for a positive difference', () => {
    expect(buildReconciliationAdjustmentDraft('acct-1', 100.5, '2026-12-31')).toEqual({
      type: 'income',
      entryKind: 'reconciliation_adjustment',
      amount: 100.5,
      fromAccount: null,
      toAccount: 'acct-1',
      category: RECONCILIATION_ADJUSTMENT_CATEGORY,
      categoryId: null,
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
      date: '2026-12-31',
      description: 'Balance reconciliation adjustment',
    });
  });

  it('builds a shortage expense adjustment for a negative difference and quantizes', () => {
    expect(
      buildReconciliationAdjustmentDraft('acct-1', -50.006, '2026-12-31', 'Bank fee gap')
    ).toEqual({
      type: 'expense',
      entryKind: 'reconciliation_adjustment',
      amount: 50.01,
      fromAccount: 'acct-1',
      toAccount: null,
      category: RECONCILIATION_ADJUSTMENT_CATEGORY,
      categoryId: null,
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
      date: '2026-12-31',
      description: 'Bank fee gap',
    });
  });

  it('rejects zero, sub-cent and non-finite differences', () => {
    expect(() => buildReconciliationAdjustmentDraft('a', 0, '2026-12-31')).toThrow(/nonzero/i);
    expect(() => buildReconciliationAdjustmentDraft('a', 0.001, '2026-12-31')).toThrow(/nonzero/i);
    expect(() => buildReconciliationAdjustmentDraft('a', Number.NaN, '2026-12-31')).toThrow(/finite/i);
    expect(() => buildReconciliationAdjustmentDraft('a', Number.POSITIVE_INFINITY, '2026-12-31')).toThrow(/finite/i);
  });

  it('produces drafts that pass semantic validation', () => {
    const surplus = buildReconciliationAdjustmentDraft('acct-1', 25, '2026-12-31');
    const shortage = buildReconciliationAdjustmentDraft('acct-1', -25, '2026-12-31');
    for (const draft of [surplus, shortage]) {
      expect(
        validateTransactionSemantics({
          type: draft.type,
          amount: draft.amount,
          fromAccount: draft.fromAccount,
          toAccount: draft.toAccount,
          entryKind: draft.entryKind,
          feeAmount: draft.feeAmount,
          feeCategory: draft.feeCategory,
        })
      ).toBeNull();
    }
  });
});

describe('resolveCategoryDisplayName', () => {
  const categories: Pick<Category, 'id' | 'name'>[] = [
    { id: 'cat-1', name: 'Dining' },
    { id: 'cat-2', name: 'Transport' },
  ];

  it('resolves the current category name by id first', () => {
    expect(resolveCategoryDisplayName('Old Food', 'cat-1', categories)).toBe('Dining');
  });

  it('falls back to the stored label when id is missing or unmatched', () => {
    expect(resolveCategoryDisplayName('Old Food', null, categories)).toBe('Old Food');
    expect(resolveCategoryDisplayName('Old Food', 'missing', categories)).toBe('Old Food');
    expect(resolveCategoryDisplayName('Old Food', undefined, categories)).toBe('Old Food');
  });
});
