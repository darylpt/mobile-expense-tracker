import type { Account, AccountClass, AccountType } from '@/types';
import {
  ACCOUNT_TYPE_LABELS,
  ALL_ACCOUNT_TYPES,
  ASSET_ACCOUNT_TYPES,
  LIABILITY_ACCOUNT_TYPES,
  getAccountClassForType,
  getAccountPickerAccounts,
  getAccountPickerLabel,
  getDefaultIncludeInSpendable,
  isArchivedAccount,
  isCustodialAccount,
  isLiabilityAccount,
  isSavingsOrGoalAccount,
  normalizeAccountMetadata,
  resolveActiveAccountId,
  validateAccountMetadata,
} from './account-types';

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acct-1',
    name: 'Test Account',
    startingBalance: 1000,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('account-types constants and labels', () => {
  it('partitions ALL_ACCOUNT_TYPES cleanly into assets and liabilities', () => {
    expect(ASSET_ACCOUNT_TYPES).toEqual([
      'cash',
      'bank',
      'ewallet',
      'savings',
      'investment',
      'receivable',
      'custodial',
      'other',
    ]);
    expect(LIABILITY_ACCOUNT_TYPES).toEqual(['credit_card', 'bnpl', 'loan']);
    expect(ALL_ACCOUNT_TYPES).toEqual([...ASSET_ACCOUNT_TYPES, ...LIABILITY_ACCOUNT_TYPES]);
  });

  it('defines human labels for every AccountType', () => {
    for (const type of ALL_ACCOUNT_TYPES) {
      expect(typeof ACCOUNT_TYPE_LABELS[type]).toBe('string');
      expect(ACCOUNT_TYPE_LABELS[type].length).toBeGreaterThan(0);
    }
    expect(ACCOUNT_TYPE_LABELS.custodial).toBe('Custodial / Shared');
    expect(ACCOUNT_TYPE_LABELS.ewallet).toBe('E-Wallet');
    expect(ACCOUNT_TYPE_LABELS.credit_card).toBe('Credit Card');
    expect(ACCOUNT_TYPE_LABELS.bnpl).toBe('BNPL');
  });
});

describe('getAccountClassForType and getDefaultIncludeInSpendable', () => {
  it('maps asset types to asset and liability types to liability', () => {
    for (const type of ASSET_ACCOUNT_TYPES) {
      expect(getAccountClassForType(type)).toBe('asset');
    }
    for (const type of LIABILITY_ACCOUNT_TYPES) {
      expect(getAccountClassForType(type)).toBe('liability');
    }
  });

  it('defaults includeInSpendableTotal to true only for cash/bank/ewallet/other assets', () => {
    const spendable: AccountType[] = ['cash', 'bank', 'ewallet', 'other'];
    const nonSpendableAssets: AccountType[] = ['savings', 'investment', 'receivable', 'custodial'];

    for (const type of spendable) {
      expect(getDefaultIncludeInSpendable('asset', type)).toBe(true);
      expect(getDefaultIncludeInSpendable('liability', type)).toBe(false);
    }
    for (const type of nonSpendableAssets) {
      expect(getDefaultIncludeInSpendable('asset', type)).toBe(false);
    }
    for (const type of LIABILITY_ACCOUNT_TYPES) {
      expect(getDefaultIncludeInSpendable('liability', type)).toBe(false);
      expect(getDefaultIncludeInSpendable('asset', type)).toBe(false);
    }
  });
});

describe('normalizeAccountMetadata', () => {
  it('defaults legacy accounts missing typed fields to asset / other / spendable', () => {
    expect(normalizeAccountMetadata(makeAccount())).toEqual({
      accountClass: 'asset',
      accountType: 'other',
      includeInSpendableTotal: true,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
      archived: false,
    });
  });

  it('materializes archived as a strict boolean, preserving only true', () => {
    expect(normalizeAccountMetadata(makeAccount()).archived).toBe(false);
    expect(normalizeAccountMetadata(makeAccount({ archived: false })).archived).toBe(false);
    expect(normalizeAccountMetadata(makeAccount({ archived: true })).archived).toBe(true);
    for (const malformed of ['true', 'false', 1, 0, null, undefined, {}, []]) {
      expect(
        normalizeAccountMetadata(
          makeAccount({ archived: malformed as unknown as boolean })
        ).archived
      ).toBe(false);
    }
  });

  it('respects explicit asset subtype defaults when includeInSpendableTotal is omitted', () => {
    expect(normalizeAccountMetadata(makeAccount({ accountType: 'savings' }))).toMatchObject({
      accountClass: 'asset',
      accountType: 'savings',
      includeInSpendableTotal: false,
    });
    expect(normalizeAccountMetadata(makeAccount({ accountType: 'custodial' }))).toMatchObject({
      accountClass: 'asset',
      accountType: 'custodial',
      includeInSpendableTotal: false,
    });
    expect(normalizeAccountMetadata(makeAccount({ accountType: 'bank' }))).toMatchObject({
      accountClass: 'asset',
      accountType: 'bank',
      includeInSpendableTotal: true,
    });
  });

  it('preserves explicit includeInSpendableTotal overrides on asset accounts', () => {
    expect(
      normalizeAccountMetadata(
        makeAccount({ accountType: 'savings', includeInSpendableTotal: true })
      )
    ).toMatchObject({
      accountClass: 'asset',
      accountType: 'savings',
      includeInSpendableTotal: true,
    });
    expect(
      normalizeAccountMetadata(
        makeAccount({ accountType: 'bank', includeInSpendableTotal: false })
      )
    ).toMatchObject({
      accountClass: 'asset',
      accountType: 'bank',
      includeInSpendableTotal: false,
    });
  });

  it('forces custodial accounts out of spendable totals even when explicitly requested', () => {
    expect(
      normalizeAccountMetadata(
        makeAccount({
          accountType: 'custodial',
          includeInSpendableTotal: true,
        })
      )
    ).toMatchObject({
      accountClass: 'asset',
      accountType: 'custodial',
      includeInSpendableTotal: false,
    });
  });

  it('always enforces accountClass=liability and includeInSpendableTotal=false for liability accounts', () => {
    expect(
      normalizeAccountMetadata(
        makeAccount({
          accountClass: 'asset',
          accountType: 'credit_card',
          includeInSpendableTotal: true,
          creditLimit: 50000,
          statementDay: 15,
          paymentDueDay: 5,
        })
      )
    ).toEqual({
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 50000,
      statementDay: 15,
      paymentDueDay: 5,
      rollupGroup: null,
      archived: false,
    });

    expect(
      normalizeAccountMetadata(
        makeAccount({
          accountClass: 'liability',
          includeInSpendableTotal: true,
        })
      )
    ).toMatchObject({
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
    });
  });

  it('normalizes invalid creditLimit, statementDay, paymentDueDay, and trims/caps rollupGroup', () => {
    expect(
      normalizeAccountMetadata(
        makeAccount({
          creditLimit: 0,
          statementDay: 29,
          paymentDueDay: 0,
          rollupGroup: '   ',
        })
      )
    ).toMatchObject({
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
    });

    expect(
      normalizeAccountMetadata(
        makeAccount({
          creditLimit: -100,
          statementDay: 12.5,
          paymentDueDay: Number.NaN,
          rollupGroup: '  BPI 1145 total  ',
        })
      )
    ).toMatchObject({
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: 'BPI 1145 total',
    });

    const overlong = 'A'.repeat(80);
    expect(
      normalizeAccountMetadata(makeAccount({ rollupGroup: `  ${overlong}  ` })).rollupGroup
    ).toBe('A'.repeat(64));
  });
});

describe('classification predicates', () => {
  it('identifies liability, savings/goal, and custodial accounts', () => {
    expect(isLiabilityAccount({ accountClass: 'liability', accountType: 'credit_card' })).toBe(true);
    expect(isLiabilityAccount({ accountType: 'bnpl' })).toBe(true);
    expect(isLiabilityAccount({ accountType: 'loan' })).toBe(true);
    expect(isLiabilityAccount({ accountClass: 'asset', accountType: 'bank' })).toBe(false);
    expect(isLiabilityAccount({})).toBe(false);

    expect(isSavingsOrGoalAccount({ accountType: 'savings' })).toBe(true);
    expect(isSavingsOrGoalAccount({ accountType: 'investment' })).toBe(true);
    expect(isSavingsOrGoalAccount({ accountType: 'receivable' })).toBe(true);
    expect(isSavingsOrGoalAccount({ accountType: 'bank' })).toBe(false);
    expect(isSavingsOrGoalAccount({ accountType: 'custodial' })).toBe(false);
    expect(isSavingsOrGoalAccount({ accountClass: 'liability', accountType: 'savings' })).toBe(false);

    expect(isCustodialAccount({ accountType: 'custodial' })).toBe(true);
    expect(isCustodialAccount({ accountClass: 'asset', accountType: 'custodial' })).toBe(true);
    expect(isCustodialAccount({ accountType: 'bank' })).toBe(false);
    expect(isCustodialAccount({ accountClass: 'liability', accountType: 'custodial' })).toBe(false);
  });
});

describe('archived account helpers', () => {
  const active = makeAccount({ id: 'active', name: 'Cash', archived: false });
  const omitted = makeAccount({ id: 'omitted', name: 'Legacy' });
  const archived = makeAccount({ id: 'archived', name: 'GoTyme', archived: true });
  const malformed = makeAccount({
    id: 'malformed',
    name: 'Odd',
    archived: 'true' as unknown as boolean,
  });
  const accounts = [active, omitted, archived, malformed];

  it('treats only archived === true as archived', () => {
    expect(isArchivedAccount(active)).toBe(false);
    expect(isArchivedAccount(omitted)).toBe(false);
    expect(isArchivedAccount(archived)).toBe(true);
    expect(isArchivedAccount(malformed)).toBe(false);
  });

  it('keeps active accounts plus explicitly preserved archived accounts in input order', () => {
    const picker = getAccountPickerAccounts(accounts);
    expect(picker.map((a) => a.id)).toEqual(['active', 'omitted', 'malformed']);
    expect(accounts.map((a) => a.id)).toEqual(['active', 'omitted', 'archived', 'malformed']);

    const preserved = getAccountPickerAccounts(accounts, ['archived', 'unknown']);
    expect(preserved.map((a) => a.id)).toEqual([
      'active',
      'omitted',
      'archived',
      'malformed',
    ]);
  });

  it('appends (Archived) only for archived accounts', () => {
    expect(getAccountPickerLabel(active)).toBe('Cash');
    expect(getAccountPickerLabel(omitted)).toBe('Legacy');
    expect(getAccountPickerLabel(archived)).toBe('GoTyme (Archived)');
  });

  it('resolves only active account ids and clears archived or unknown ids', () => {
    expect(resolveActiveAccountId(accounts, 'active')).toBe('active');
    expect(resolveActiveAccountId(accounts, 'omitted')).toBe('omitted');
    expect(resolveActiveAccountId(accounts, 'archived')).toBe('');
    expect(resolveActiveAccountId(accounts, 'missing')).toBe('');
    expect(resolveActiveAccountId(accounts, '')).toBe('');
  });
});

describe('validateAccountMetadata', () => {
  it('returns null for valid asset and liability inputs', () => {
    expect(validateAccountMetadata({})).toBeNull();
    expect(validateAccountMetadata({ archived: true })).toBeNull();
    expect(validateAccountMetadata({ archived: false })).toBeNull();
    expect(
      validateAccountMetadata({ archived: 'malformed' as unknown as boolean })
    ).toBeNull();
    expect(
      validateAccountMetadata({
        accountClass: 'asset',
        accountType: 'bank',
        includeInSpendableTotal: true,
        creditLimit: null,
        statementDay: null,
        paymentDueDay: null,
        rollupGroup: 'BPI 1145 total',
      })
    ).toBeNull();
    expect(
      validateAccountMetadata({
        accountClass: 'liability',
        accountType: 'credit_card',
        includeInSpendableTotal: false,
        creditLimit: 120000,
        statementDay: 1,
        paymentDueDay: 28,
      })
    ).toBeNull();
  });

  it('rejects mismatched accountClass and accountType', () => {
    expect(
      validateAccountMetadata({ accountClass: 'asset', accountType: 'credit_card' })
    ).not.toBeNull();
    expect(
      validateAccountMetadata({ accountClass: 'liability', accountType: 'cash' })
    ).not.toBeNull();
  });

  it('rejects invalid accountClass or accountType values', () => {
    expect(
      validateAccountMetadata({ accountClass: 'equity' as unknown as AccountClass })
    ).not.toBeNull();
    expect(
      validateAccountMetadata({ accountType: 'crypto' as unknown as AccountType })
    ).not.toBeNull();
  });

  it('rejects custodial accounts marked as spendable', () => {
    expect(
      validateAccountMetadata({
        accountClass: 'asset',
        accountType: 'custodial',
        includeInSpendableTotal: true,
      })
    ).toBe('Custodial accounts cannot be included in spendable total.');
    expect(
      validateAccountMetadata({
        accountClass: 'asset',
        accountType: 'custodial',
        includeInSpendableTotal: false,
      })
    ).toBeNull();
    expect(validateAccountMetadata({ accountType: 'custodial' })).toBeNull();
  });

  it('rejects non-positive or non-finite creditLimit', () => {
    expect(validateAccountMetadata({ creditLimit: 0 })).not.toBeNull();
    expect(validateAccountMetadata({ creditLimit: -500 })).not.toBeNull();
    expect(validateAccountMetadata({ creditLimit: Number.NaN })).not.toBeNull();
    expect(validateAccountMetadata({ creditLimit: Number.POSITIVE_INFINITY })).not.toBeNull();
  });

  it('rejects statementDay and paymentDueDay outside integer 1..28', () => {
    expect(validateAccountMetadata({ statementDay: 0 })).not.toBeNull();
    expect(validateAccountMetadata({ statementDay: 29 })).not.toBeNull();
    expect(validateAccountMetadata({ statementDay: 15.5 })).not.toBeNull();
    expect(validateAccountMetadata({ paymentDueDay: -1 })).not.toBeNull();
    expect(validateAccountMetadata({ paymentDueDay: 30 })).not.toBeNull();
    expect(validateAccountMetadata({ paymentDueDay: 10.2 })).not.toBeNull();
  });
});
